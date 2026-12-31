import { walkGraphs } from '../../src/depth/tree';
import { visibleEdges } from '../../src/document/compensation';
import { drawnEdges, drawnFor, edgesBehind, shownNodes } from '../../src/document/folding';
import { LIMITS } from '../../src/document/limits';
import type { DraftDocument, DraftNode } from '../../src/document/types';
import { CAN_HOLD_INSIDE, parseDocument, realRepairs } from '../../src/document/validate';
import { serializeDocument } from '../../src/export/project';

/**
 * Structural invariants of a whole file, every room included. Each string returned is one broken
 * invariant; an empty list means the file is consistent.
 */
export function brokenInvariants(file: DraftDocument): string[] {
  const broken: string[] = [];
  const nodeIds = new Set<string>();
  const edgeIds = new Set<string>();
  const flowIds = new Set<string>();
  const inkIds = new Set<string>();
  const say = (path: readonly string[], message: string) => broken.push(`[${path.join('/') || 'root'}] ${message}`);

  walkGraphs(file, (graph, path) => {
    const here = new Map<string, DraftNode>(graph.nodes.map((node) => [node.id, node]));
    const edgesHere = new Set(graph.edges.map((edge) => edge.id));
    const flowsHere = new Set(graph.flows.map((flow) => flow.id));
    for (const node of graph.nodes) {
      if (nodeIds.has(node.id)) say(path, `node id ${node.id} is used twice in the file`);
      nodeIds.add(node.id);
      for (const value of [node.x, node.y, node.width, node.height, node.z]) {
        if (!Number.isFinite(value)) say(path, `node ${node.id} has a number that is not finite`);
      }
      if (Math.abs(node.x) > LIMITS.maxCoordinate || Math.abs(node.y) > LIMITS.maxCoordinate) say(path, `node ${node.id} is off the canvas`);
      if (node.parentId !== undefined) {
        const parent = here.get(node.parentId);
        if (!parent) say(path, `node ${node.id} has a parent ${node.parentId} that is not in its room`);
        else if (parent.type !== 'group') say(path, `node ${node.id} has a parent that is not a boundary`);
        const seen = new Set<string>([node.id]);
        for (let at = parent; at; at = at.parentId ? here.get(at.parentId) : undefined) {
          if (seen.has(at.id)) {
            say(path, `node ${node.id} sits on a parent cycle`);
            break;
          }
          seen.add(at.id);
        }
      }
      if (node.inside !== undefined) {
        if (node.inside.nodes.length === 0) say(path, `node ${node.id} holds an empty room`);
        if (!CAN_HOLD_INSIDE.includes(node.type)) say(path, `node ${node.id} (${node.type}) holds a room a load drops`);
        if (path.length + 1 > LIMITS.maxInsideDepth) say(path, `node ${node.id} holds a room deeper than a load keeps`);
      }
      const attachmentIds = new Set<string>();
      for (const attachment of node.attachments ?? []) {
        if (attachmentIds.has(attachment.id)) say(path, `node ${node.id} has two attachments with one id`);
        attachmentIds.add(attachment.id);
      }
    }
    for (const edge of graph.edges) {
      if (edgeIds.has(edge.id)) say(path, `edge id ${edge.id} is used twice in the file`);
      edgeIds.add(edge.id);
      if (!here.has(edge.source)) say(path, `edge ${edge.id} starts at ${edge.source}, which is not in its room`);
      if (!here.has(edge.target)) say(path, `edge ${edge.id} ends at ${edge.target}, which is not in its room`);
      if (edge.source === edge.target) say(path, `edge ${edge.id} is a self loop`);
      if (edge.compensationFor !== undefined && !edgesHere.has(edge.compensationFor)) say(path, `edge ${edge.id} compensates for a connector that is gone`);
    }
    for (const flow of graph.flows) {
      if (flowIds.has(flow.id)) say(path, `flow id ${flow.id} is used twice in the file`);
      flowIds.add(flow.id);
      if (flow.variantOf !== undefined && !flowsHere.has(flow.variantOf)) say(path, `flow ${flow.id} is a variant of a flow that is gone`);
      for (const step of flow.steps) {
        if (step.edgeId !== undefined && !edgesHere.has(step.edgeId)) say(path, `flow ${flow.id} has a step on a connector that is gone`);
        for (const id of step.extraEdgeIds ?? []) if (!edgesHere.has(id)) say(path, `flow ${flow.id} has a step showing a connector that is gone`);
        for (const id of step.extraNodeIds ?? []) if (!here.has(id)) say(path, `flow ${flow.id} has a step showing a shape that is gone`);
        if (step.enter && !here.has(step.enter.nodeId)) say(path, `flow ${flow.id} has a step entering a shape that is gone`);
      }
    }
    for (const stroke of graph.ink ?? []) {
      if (inkIds.has(stroke.id)) say(path, `ink id ${stroke.id} is used twice in the file`);
      inkIds.add(stroke.id);
    }
  });

  for (const point of file.openPoints) {
    if (point.targets.length === 0) say([], `open point ${point.id} is about nothing`);
    for (const target of point.targets) {
      if (!(target.kind === 'node' ? nodeIds : edgeIds).has(target.id)) say([], `open point ${point.id} is attached to ${target.kind} ${target.id}, which is gone`);
    }
  }
  return broken;
}

/**
 * What is drawn of every room, with whatever is collapsed in it: a line only ever runs between two shapes
 * that are drawn, and each connector is told by one line exactly, or is out of sight inside one card.
 */
export function brokenDrawing(file: DraftDocument): string[] {
  const broken: string[] = [];
  walkGraphs(file, (graph, path) => {
    const say = (message: string) => broken.push(`[${path.join('/') || 'root'}] ${message}`);
    const shown = new Set(shownNodes(graph.nodes).map((node) => node.id));
    const lines = visibleEdges(graph.edges);
    const told = new Map<string, number>();
    for (const line of drawnEdges(graph.nodes, lines)) {
      if (!shown.has(line.source) || !shown.has(line.target)) say(`line ${line.id} runs to a shape that is not drawn`);
      if (line.source === line.target) say(`line ${line.id} runs from a shape to itself`);
      for (const id of edgesBehind(line)) told.set(id, (told.get(id) ?? 0) + 1);
    }
    for (const edge of lines) {
      const within = drawnFor(graph.nodes, edge.source) === drawnFor(graph.nodes, edge.target);
      const times = told.get(edge.id) ?? 0;
      if (times !== (within ? 0 : 1)) say(`connector ${edge.id} is told by ${times} lines${within ? ', and is inside one card' : ''}`);
    }
  });
  return broken;
}

/** The file as text, less what is not content: when it was last touched and where each camera is. */
export function contentOf(file: DraftDocument): string {
  const payload = JSON.parse(serializeDocument(file)) as Record<string, unknown>;
  const strip = (graph: Record<string, unknown>) => {
    delete graph.viewport;
    for (const node of (graph.nodes as Record<string, unknown>[] | undefined) ?? []) {
      if (node.inside) strip(node.inside as Record<string, unknown>);
    }
  };
  strip(payload);
  delete (payload.metadata as Record<string, unknown>).updatedAt;
  return JSON.stringify(payload);
}

/**
 * What a save followed by an open would change: the repairs a load reports, and whether the bytes
 * written again differ. Empty when the file on disk is the file on screen.
 */
export function reloadDifferences(file: DraftDocument): string[] {
  const text = serializeDocument(file);
  const parsed = parseDocument(text);
  if (!parsed.ok) return [`does not open again: ${parsed.error}`];
  const differences = realRepairs(parsed.repairs);
  if (serializeDocument(parsed.document) !== text && differences.length === 0) differences.push('opens without a repair note, but is not the file that was saved');
  return differences;
}
