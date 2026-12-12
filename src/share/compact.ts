import { walkGraphs } from '../depth/tree';
import type { DraftDocument } from '../document/types';
import type { ShareStart } from './link';

/**
 * A shared snapshot has its own identities. Short deterministic ids avoid carrying the author's
 * random ids repeatedly, while keeping the ordinary document format readable by existing apps.
 * Only structural references change: text, code, evidence, geometry and every room stay intact.
 * `json` is a serialized copy, so this never changes the editor's document.
 */
export function compactShareSnapshot(json: string): { document: DraftDocument; start?: ShareStart } {
  const { document, start } = JSON.parse(json) as { document: DraftDocument; start?: ShareStart };
  const nodes = new Map<string, string>();
  const edges = new Map<string, string>();
  const flows = new Map<string, string>();
  // A lifeline may still name a shape that has since been deleted (`SeqParticipant.ref` is kept even
  // when nothing answers to it). Such a name is never handed out below: sharing an editable copy of
  // a shared diagram starts from ids of this same form, and a deleted shape's `n_0` given to a
  // surviving one bound the orphaned lifeline to it, so renaming either changed the other.
  const present = new Set<string>();
  const referred = new Set<string>();
  // The flows of each shape's inside view, as the author named them: what a step that goes inside
  // the shape may ask to be played there.
  const flowsInside = new Map<string, Set<string>>();
  walkGraphs(document, (graph) => {
    for (const node of graph.nodes) {
      present.add(node.id);
      for (const participant of node.sequence?.participants ?? []) if (participant.ref) referred.add(participant.ref);
      if (node.inside) flowsInside.set(node.id, new Set(node.inside.flows.map((flow) => flow.id)));
    }
  });
  let minted = 0;
  const nextNodeId = (): string => {
    for (;;) {
      const id = `n_${(minted++).toString(36)}`;
      if (!referred.has(id) || present.has(id)) return id;
    }
  };
  walkGraphs(document, (graph) => {
    for (const node of graph.nodes) nodes.set(node.id, nextNodeId());
    for (const edge of graph.edges) edges.set(edge.id, `e_${edges.size.toString(36)}`);
    for (const flow of graph.flows) flows.set(flow.id, `f_${flows.size.toString(36)}`);
  });
  const remap = (ids: Map<string, string>, id: string) => ids.get(id) ?? id;
  let attachment = 0;
  let step = 0;
  walkGraphs(document, (graph) => {
    // Read before the shapes below are renamed: a step goes inside a shape of its own room.
    const here = new Set(graph.nodes.map((node) => node.id));
    for (const node of graph.nodes) {
      node.id = remap(nodes, node.id);
      if (node.parentId) node.parentId = remap(nodes, node.parentId);
      // A lifeline names the shape it stands for by id (`SeqParticipant.ref`). Left as it was, every
      // such link in a shared copy pointed at nothing, and an editable copy was saved that way.
      for (const participant of node.sequence?.participants ?? []) {
        if (participant.ref) participant.ref = remap(nodes, participant.ref);
      }
      for (const entry of node.attachments ?? []) entry.id = `a_${(attachment++).toString(36)}`;
    }
    for (const edge of graph.edges) {
      edge.id = remap(edges, edge.id);
      edge.source = remap(nodes, edge.source);
      edge.target = remap(nodes, edge.target);
      if (edge.compensationFor) edge.compensationFor = remap(edges, edge.compensationFor);
      for (const entry of edge.attachments ?? []) entry.id = `a_${(attachment++).toString(36)}`;
    }
    for (const flow of graph.flows) {
      flow.id = remap(flows, flow.id);
      if (flow.variantOf) flow.variantOf = remap(flows, flow.variantOf);
      for (const entry of flow.steps) {
        entry.id = `fs_${(step++).toString(36)}`;
        if (entry.edgeId) entry.edgeId = remap(edges, entry.edgeId);
        if (entry.extraNodeIds) entry.extraNodeIds = entry.extraNodeIds.map((id) => remap(nodes, id));
        if (entry.down) entry.down = entry.down.map((id) => remap(nodes, id));
        if (entry.extraEdgeIds) entry.extraEdgeIds = entry.extraEdgeIds.map((id) => remap(edges, id));
        // The shape a step goes inside, and the flow told in there. Left as they were, every such
        // step in a shared copy went inside nothing (the walkthrough lost each way in, with no
        // repair to say so), and in a copy shared again it went inside whichever shape had since
        // been handed that id. A name that answers to nothing is never carried, for the same
        // reason: the ids given out here are of the form a shared copy already holds.
        if (entry.enter) {
          const { nodeId, flowId } = entry.enter;
          if (!here.has(nodeId)) delete entry.enter;
          else entry.enter = { nodeId: remap(nodes, nodeId), ...(flowId !== undefined && flowsInside.get(nodeId)?.has(flowId) ? { flowId: remap(flows, flowId) } : {}) };
        }
      }
    }
  });
  for (const [index, point] of (document.openPoints ?? []).entries()) {
    point.id = `op_${index.toString(36)}`;
    for (const target of point.targets) target.id = remap(target.kind === 'node' ? nodes : edges, target.id);
  }
  const compactStart = start ? {
    path: start.path.map((id) => remap(nodes, id)),
    ...(start.flowId === undefined ? {} : { flowId: remap(flows, start.flowId) }),
  } : undefined;
  // Arrival already assigns fresh file metadata; the author's local identity and timestamps have
  // no meaning in a recipient's snapshot. No graph or annotation content is omitted.
  document.metadata = { ...document.metadata, id: 'd_share', createdAt: 0, updatedAt: 0 };
  return { document, ...(compactStart ? { start: compactStart } : {}) };
}

export function prepareShareData(json: string, protectedLink: boolean): { bytes: Uint8Array<ArrayBuffer>; start?: ShareStart } {
  const snapshot = compactShareSnapshot(json);
  return {
    bytes: new TextEncoder().encode(JSON.stringify(protectedLink ? snapshot : snapshot.document)),
    start: snapshot.start,
  };
}
