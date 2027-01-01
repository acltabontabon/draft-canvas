import * as fc from 'fast-check';
import { proxiesFor } from '../../src/document/databaseProxy';
import { clusterEnd, resourcesIn } from '../../src/document/destinations';
import { createDocument } from '../../src/document/factory';
import { isFolded } from '../../src/document/folding';
import type { DraftDocument, DraftNodeType } from '../../src/document/types';
import { roomsOf } from '../../src/depth/tree';
import { __resetClipboardSync, __resetInteraction, fileOf, useEditorStore } from '../../src/store/editorStore';
import { sequenceActions } from '../../src/store/sequenceActions';
import { useUiStore } from '../../src/store/uiStore';

/** The editor's own actions as data, for the random sessions in this folder. */
const store = useEditorStore;

export type Op =
  | { t: 'add'; type: DraftNodeType; x: number; y: number }
  | { t: 'connect'; a: number; b: number }
  | { t: 'select'; nodes: number[]; edges: number[] }
  | { t: 'delete' }
  | { t: 'duplicate' }
  | { t: 'copy' }
  | { t: 'cut' }
  | { t: 'paste'; x: number; y: number }
  | { t: 'group' }
  | { t: 'ungroup' }
  | { t: 'move'; dx: number; dy: number }
  | { t: 'nudge'; dx: number; dy: number }
  | { t: 'resize'; n: number; w: number; h: number }
  | { t: 'hold'; held: boolean }
  | { t: 'enter'; n: number }
  | { t: 'exit' }
  | { t: 'point'; n: number; edge: boolean }
  | { t: 'removePoint'; n: number }
  | { t: 'flow' }
  | { t: 'step'; f: number; e: number }
  | { t: 'scene'; f: number; n: number }
  | { t: 'enterStep'; f: number; n: number }
  | { t: 'deleteFlow'; f: number }
  | { t: 'text'; n: number; text: string }
  | { t: 'convert'; type: 'service' | 'database' | 'queue' | 'actor' | 'component' }
  | { t: 'drawAgain'; n: number; x: number; y: number }
  | { t: 'link' }
  | { t: 'attach'; n: number; host: number }
  | { t: 'detach'; n: number }
  | { t: 'splice'; n: number; e: number }
  | { t: 'worker'; e: number }
  | { t: 'dlq'; n: number }
  | { t: 'reverse'; e: number }
  | { t: 'reconnect'; e: number; n: number; end: 'source' | 'target' }
  | { t: 'compensate'; e: number }
  | { t: 'separate'; n: number }
  | { t: 'drag'; dx: number; dy: number; twice: boolean; end: 'end' | 'abandon' }
  | { t: 'heal' }
  | { t: 'camera'; x: number; y: number }
  | { t: 'level'; level: 'context' | 'container' | 'component' | 'none' | null }
  | { t: 'emptyText' }
  | { t: 'replace'; find: string; replace: string }
  | { t: 'seqFromShapes' }
  | { t: 'seqFromFlow'; f: number }
  | { t: 'seqParticipant'; n: number }
  | { t: 'seqConnect'; a: number; b: number; pa: number; pb: number }
  | { t: 'seqRemoveParticipant'; n: number; p: number }
  | { t: 'seqMoveShapeIn'; n: number; shape: number }
  | { t: 'seqLink'; n: number; p: number; shape: number }
  | { t: 'cluster'; x: number; y: number }
  | { t: 'addInside'; n: number; type: 'service' | 'queue' | 'group' }
  | { t: 'putIn'; n: number }
  | { t: 'takeOut' }
  | { t: 'fit' }
  | { t: 'collapse'; n: number; collapsed: boolean }
  | { t: 'land'; e: number; n: number }
  | { t: 'pooler'; way: 'database' | 'line' | 'through'; n: number }
  | { t: 'classify'; n: number; dimension: string; value: string | null }
  | { t: 'renameClass'; dimension: string; value: string | null; name: string }
  | { t: 'removeClass'; dimension: string; value: string | null }
  | { t: 'rename'; title: string }
  | { t: 'tick'; ms: number }
  | { t: 'undo' }
  | { t: 'redo' };

const coordinate = fc.integer({ min: -400, max: 1600 });
const pick = fc.nat({ max: 40 });
const dimension = fc.constantFrom('Security zone', 'Compliance scope');
const declared = fc.constantFrom('CDE', 'NCDE', 'In scope', null);
const nodeType = fc.constantFrom<DraftNodeType>('service', 'service', 'database', 'queue', 'group', 'group', 'note', 'ellipse', 'component', 'actor', 'text', 'code');

export const op: fc.Arbitrary<Op> = fc.oneof(
  { weight: 10, arbitrary: fc.record({ t: fc.constant('add' as const), type: nodeType, x: coordinate, y: coordinate }) },
  { weight: 8, arbitrary: fc.record({ t: fc.constant('connect' as const), a: pick, b: pick }) },
  { weight: 10, arbitrary: fc.record({ t: fc.constant('select' as const), nodes: fc.array(pick, { maxLength: 4 }), edges: fc.array(pick, { maxLength: 2 }) }) },
  { weight: 4, arbitrary: fc.constant<Op>({ t: 'delete' }) },
  { weight: 3, arbitrary: fc.constant<Op>({ t: 'duplicate' }) },
  { weight: 3, arbitrary: fc.constant<Op>({ t: 'copy' }) },
  { weight: 3, arbitrary: fc.constant<Op>({ t: 'cut' }) },
  { weight: 4, arbitrary: fc.record({ t: fc.constant('paste' as const), x: coordinate, y: coordinate }) },
  { weight: 4, arbitrary: fc.constant<Op>({ t: 'group' }) },
  { weight: 3, arbitrary: fc.constant<Op>({ t: 'ungroup' }) },
  { weight: 5, arbitrary: fc.record({ t: fc.constant('move' as const), dx: fc.integer({ min: -900, max: 900 }), dy: fc.integer({ min: -900, max: 900 }) }) },
  { weight: 2, arbitrary: fc.record({ t: fc.constant('nudge' as const), dx: fc.integer({ min: -8, max: 8 }), dy: fc.integer({ min: -8, max: 8 }) }) },
  { weight: 3, arbitrary: fc.record({ t: fc.constant('resize' as const), n: pick, w: fc.integer({ min: 10, max: 2000 }), h: fc.integer({ min: 10, max: 2000 }) }) },
  { weight: 3, arbitrary: fc.record({ t: fc.constant('hold' as const), held: fc.boolean() }) },
  { weight: 5, arbitrary: fc.record({ t: fc.constant('enter' as const), n: pick }) },
  { weight: 4, arbitrary: fc.constant<Op>({ t: 'exit' }) },
  { weight: 3, arbitrary: fc.record({ t: fc.constant('point' as const), n: pick, edge: fc.boolean() }) },
  { weight: 1, arbitrary: fc.record({ t: fc.constant('removePoint' as const), n: pick }) },
  { weight: 2, arbitrary: fc.constant<Op>({ t: 'flow' }) },
  { weight: 3, arbitrary: fc.record({ t: fc.constant('step' as const), f: pick, e: pick }) },
  { weight: 2, arbitrary: fc.record({ t: fc.constant('scene' as const), f: pick, n: pick }) },
  { weight: 2, arbitrary: fc.record({ t: fc.constant('enterStep' as const), f: pick, n: pick }) },
  { weight: 1, arbitrary: fc.record({ t: fc.constant('deleteFlow' as const), f: pick }) },
  { weight: 4, arbitrary: fc.record({ t: fc.constant('text' as const), n: pick, text: fc.constantFrom('', 'Orders', 'Billing API', ' padded ', 'a\nb') }) },
  { weight: 2, arbitrary: fc.record({ t: fc.constant('convert' as const), type: fc.constantFrom('service' as const, 'database' as const, 'queue' as const, 'actor' as const, 'component' as const) }) },
  { weight: 3, arbitrary: fc.record({ t: fc.constant('drawAgain' as const), n: pick, x: coordinate, y: coordinate }) },
  { weight: 2, arbitrary: fc.constant<Op>({ t: 'link' }) },
  { weight: 2, arbitrary: fc.record({ t: fc.constant('attach' as const), n: pick, host: pick }) },
  { weight: 1, arbitrary: fc.record({ t: fc.constant('detach' as const), n: pick }) },
  { weight: 2, arbitrary: fc.record({ t: fc.constant('splice' as const), n: pick, e: pick }) },
  { weight: 1, arbitrary: fc.record({ t: fc.constant('worker' as const), e: pick }) },
  { weight: 1, arbitrary: fc.record({ t: fc.constant('dlq' as const), n: pick }) },
  { weight: 1, arbitrary: fc.record({ t: fc.constant('reverse' as const), e: pick }) },
  { weight: 2, arbitrary: fc.record({ t: fc.constant('reconnect' as const), e: pick, n: pick, end: fc.constantFrom('source' as const, 'target' as const) }) },
  { weight: 1, arbitrary: fc.record({ t: fc.constant('compensate' as const), e: pick }) },
  { weight: 1, arbitrary: fc.record({ t: fc.constant('rename' as const), title: fc.constantFrom('One', 'Two', '') }) },
  { weight: 1, arbitrary: fc.record({ t: fc.constant('separate' as const), n: pick }) },
  { weight: 2, arbitrary: fc.constant<Op>({ t: 'seqFromShapes' }) },
  { weight: 1, arbitrary: fc.record({ t: fc.constant('seqFromFlow' as const), f: pick }) },
  { weight: 2, arbitrary: fc.record({ t: fc.constant('seqParticipant' as const), n: pick }) },
  { weight: 3, arbitrary: fc.record({ t: fc.constant('seqConnect' as const), a: pick, b: pick, pa: pick, pb: pick }) },
  { weight: 2, arbitrary: fc.record({ t: fc.constant('seqRemoveParticipant' as const), n: pick, p: pick }) },
  { weight: 2, arbitrary: fc.record({ t: fc.constant('seqMoveShapeIn' as const), n: pick, shape: pick }) },
  { weight: 1, arbitrary: fc.record({ t: fc.constant('seqLink' as const), n: pick, p: pick, shape: pick }) },
  {
    weight: 4,
    arbitrary: fc.record({
      t: fc.constant('drag' as const),
      dx: fc.integer({ min: -900, max: 900 }),
      dy: fc.integer({ min: -900, max: 900 }),
      twice: fc.boolean(),
      end: fc.constantFrom('end' as const, 'end' as const, 'abandon' as const),
    }),
  },
  { weight: 2, arbitrary: fc.record({ t: fc.constant('cluster' as const), x: coordinate, y: coordinate }) },
  { weight: 3, arbitrary: fc.record({ t: fc.constant('addInside' as const), n: pick, type: fc.constantFrom('service' as const, 'queue' as const, 'queue' as const, 'group' as const) }) },
  { weight: 3, arbitrary: fc.record({ t: fc.constant('putIn' as const), n: pick }) },
  { weight: 1, arbitrary: fc.constant<Op>({ t: 'takeOut' }) },
  { weight: 1, arbitrary: fc.constant<Op>({ t: 'fit' }) },
  { weight: 5, arbitrary: fc.record({ t: fc.constant('collapse' as const), n: pick, collapsed: fc.constantFrom(true, true, false) }) },
  { weight: 3, arbitrary: fc.record({ t: fc.constant('land' as const), e: pick, n: pick }) },
  { weight: 2, arbitrary: fc.record({ t: fc.constant('pooler' as const), way: fc.constantFrom('database' as const, 'line' as const, 'through' as const), n: pick }) },
  { weight: 2, arbitrary: fc.record({ t: fc.constant('classify' as const), n: pick, dimension, value: declared }) },
  { weight: 1, arbitrary: fc.record({ t: fc.constant('renameClass' as const), dimension, value: declared, name: fc.constantFrom('CDE', 'Trusted', 'Scope') }) },
  { weight: 1, arbitrary: fc.record({ t: fc.constant('removeClass' as const), dimension, value: declared }) },
  { weight: 2, arbitrary: fc.constant<Op>({ t: 'heal' }) },
  { weight: 2, arbitrary: fc.record({ t: fc.constant('camera' as const), x: coordinate, y: coordinate }) },
  { weight: 2, arbitrary: fc.record({ t: fc.constant('level' as const), level: fc.constantFrom('context' as const, 'container' as const, 'component' as const, 'none' as const, null) }) },
  { weight: 1, arbitrary: fc.constant<Op>({ t: 'emptyText' }) },
  { weight: 1, arbitrary: fc.record({ t: fc.constant('replace' as const), find: fc.constantFrom('Orders', 'Service', 'a'), replace: fc.constantFrom('Billing', '', 'Queue') }) },
  { weight: 4, arbitrary: fc.record({ t: fc.constant('tick' as const), ms: fc.constantFrom(10, 2000) }) },
  { weight: 6, arbitrary: fc.constant<Op>({ t: 'undo' }) },
  { weight: 4, arbitrary: fc.constant<Op>({ t: 'redo' }) },
);

/**
 * A session kept to what Boundaries go through: things put into them and taken out, the topics connectors are
 * led to, collapsing and opening in the middle of all of it, and what is declared of them. It starts from a
 * cluster with topics and a frame with services in it, since two connectors into one card are what makes a
 * collapsed drawing hard, and shapes strewn at random are seldom in anything.
 */
const SCENE: Op[] = [
  { t: 'cluster', x: 600, y: 0 },
  ...[0, 1, 2].map((): Op => ({ t: 'addInside', n: 0, type: 'queue' })),
  { t: 'add', type: 'service', x: 0, y: 0 },
  { t: 'add', type: 'service', x: 0, y: 260 },
  { t: 'add', type: 'database', x: 0, y: 520 },
  { t: 'add', type: 'group', x: 600, y: 700 },
  ...[0, 1].map((): Op => ({ t: 'addInside', n: 1, type: 'service' })),
];
const IN_BOUNDARIES = new Set<Op['t']>(['add', 'connect', 'select', 'delete', 'heal', 'cut', 'copy', 'paste', 'duplicate', 'group', 'ungroup', 'move', 'drag', 'nudge', 'resize', 'hold', 'enter', 'exit', 'drawAgain', 'point', 'flow', 'step', 'reconnect', 'splice', 'worker', 'cluster', 'addInside', 'putIn', 'takeOut', 'fit', 'collapse', 'land', 'pooler', 'classify', 'renameClass', 'removeClass', 'text', 'tick', 'undo', 'redo']);
const OF_BOUNDARIES = new Set<Op['t']>(['collapse', 'putIn', 'takeOut', 'fit', 'land', 'pooler', 'classify']);
export const boundariesSession: fc.Arbitrary<Op[]> = fc
  .tuple(
    fc.array(op.filter((step) => step.t === 'connect'), { minLength: 6, maxLength: 14, size: 'max' }),
    fc.array(fc.oneof({ weight: 3, arbitrary: op.filter((step) => IN_BOUNDARIES.has(step.t)) }, { weight: 2, arbitrary: op.filter((step) => OF_BOUNDARIES.has(step.t)) }), { minLength: 30, maxLength: 110, size: 'max' }),
  )
  .map(([connectors, rest]) => [...SCENE, ...connectors, ...rest]);

/** The time the session reads: `tick` moves it, so coalescing sees edits made apart. */
export const clock = { now: 1_800_000_000_000 };

function at<T>(list: readonly T[], index: number): T | undefined {
  return list.length === 0 ? undefined : list[index % list.length];
}

export function run(step: Op): void {
  const state = store.getState();
  const { nodes, edges, flows } = state.document;
  switch (step.t) {
    case 'add':
      state.addNode({ type: step.type, x: step.x, y: step.y });
      return;
    case 'connect': {
      const a = at(nodes, step.a);
      const b = at(nodes, step.b);
      if (a && b) state.connect(a.id, b.id);
      return;
    }
    case 'select':
      state.setSelection({
        nodes: [...new Set(step.nodes.map((index) => at(nodes, index)?.id).filter((id): id is string => id !== undefined))],
        edges: [...new Set(step.edges.map((index) => at(edges, index)?.id).filter((id): id is string => id !== undefined))],
      });
      return;
    case 'delete':
      return state.deleteSelection();
    case 'duplicate':
      return state.duplicateSelection();
    case 'copy':
      state.copySelection();
      return;
    case 'cut':
      state.cutSelection();
      return;
    case 'paste':
      return state.paste({ x: step.x, y: step.y });
    case 'group':
      return state.groupSelection();
    case 'ungroup':
      return state.ungroupSelection();
    case 'move': {
      const moved = nodes.filter((node) => state.selection.nodes.includes(node.id));
      if (moved.length === 0) return;
      state.commitMove(new Map(moved.map((node) => [node.id, { x: node.x + step.dx, y: node.y + step.dy }])), moved.map((node) => node.id));
      return;
    }
    case 'nudge':
      return state.nudgeSelection(step.dx, step.dy);
    case 'resize': {
      const node = at(nodes, step.n);
      if (node) state.resizeNode(node.id, { width: step.w, height: step.h });
      return;
    }
    case 'hold':
      state.holdSelection(step.held);
      return;
    case 'enter': {
      const node = at(nodes, step.n);
      if (node) state.enterInside(node.id);
      return;
    }
    case 'exit':
      if (state.path.length > 0) state.exitTo(state.path.length - 1);
      return;
    case 'point': {
      const target = step.edge ? at(edges, step.n) : at(nodes, step.n);
      if (target) state.addOpenPoint('awaiting', [{ kind: step.edge ? 'edge' : 'node', id: target.id }], 'Who owns this?');
      return;
    }
    case 'removePoint': {
      const point = at(state.document.openPoints, step.n);
      if (point) state.removeOpenPoint(point.id);
      return;
    }
    case 'flow':
      state.createFlow();
      return;
    case 'step': {
      const flow = at(flows, step.f);
      const edge = at(edges, step.e);
      if (flow && edge) state.addEdgeToFlow(flow.id, edge.id);
      return;
    }
    case 'scene': {
      const flow = at(flows, step.f);
      const node = at(nodes, step.n);
      if (flow && node) state.addFlowSceneStep(flow.id, { extraNodeIds: [node.id] });
      return;
    }
    case 'enterStep': {
      const flow = at(flows, step.f);
      const node = at(nodes, step.n);
      const first = flow?.steps[0];
      if (flow && node && first) state.setFlowStepEnter(flow.id, first.id, { nodeId: node.id });
      return;
    }
    case 'deleteFlow': {
      const flow = at(flows, step.f);
      if (flow) state.deleteFlow(flow.id);
      return;
    }
    case 'text': {
      const node = at(nodes, step.n);
      if (node) state.updateNodeText(node.id, step.text);
      return;
    }
    case 'convert':
      return state.convertSelection(step.type);
    case 'drawAgain': {
      // A part is drawn again in another view, so the source is any shape of the file.
      const everywhere = roomsOf(fileOf(state)).flatMap((room) => room.graph.nodes);
      const node = at(everywhere, step.n);
      if (node) state.drawAgain(node.id, { x: step.x, y: step.y });
      return;
    }
    case 'separate': {
      const node = at(nodes.filter((candidate) => candidate.same !== undefined), step.n);
      if (node) state.separateDrawing(node.id);
      return;
    }
    case 'drag': {
      const moved = nodes.filter((node) => state.selection.nodes.includes(node.id));
      if (moved.length === 0) return;
      state.beginInteraction('Move');
      const to = (factor: number) => new Map(moved.map((node) => [node.id, { x: node.x + step.dx * factor, y: node.y + step.dy * factor }]));
      state.commitPositions(to(0.5));
      if (step.twice) state.commitMove(to(1), moved.map((node) => node.id));
      if (step.end === 'end') state.endInteraction();
      else state.abandonInteraction();
      return;
    }
    case 'seqFromShapes':
      sequenceActions.createFromShapes(state.selection.nodes);
      return;
    case 'seqFromFlow': {
      const flow = at(flows, step.f);
      if (flow) sequenceActions.createFromFlow(flow.id);
      return;
    }
    case 'seqParticipant': {
      const sequence = at(nodes.filter((node) => node.type === 'sequence'), step.n);
      if (sequence) sequenceActions.addDefaultParticipant(sequence.id);
      return;
    }
    case 'seqConnect': {
      const sequences = nodes.filter((node) => node.type === 'sequence' && (node.sequence?.participants.length ?? 0) > 0);
      const a = at(sequences, step.a);
      const b = at(sequences, step.b);
      const from = a && at(a.sequence!.participants, step.pa);
      const to = b && at(b.sequence!.participants, step.pb);
      if (a && b && from && to && a.id !== b.id) {
        sequenceActions.connectParticipants({ nodeId: a.id, participantId: from.id, offset: 0.5 }, { nodeId: b.id, participantId: to.id, offset: 0.5 });
      }
      return;
    }
    case 'seqRemoveParticipant': {
      const sequence = at(nodes.filter((node) => node.type === 'sequence' && (node.sequence?.participants.length ?? 0) > 0), step.n);
      const participant = sequence && at(sequence.sequence!.participants, step.p);
      if (sequence && participant) sequenceActions.removeParticipants(sequence.id, [participant.id]);
      return;
    }
    case 'seqMoveShapeIn': {
      const sequence = at(nodes.filter((node) => node.type === 'sequence'), step.n);
      const shape = at(nodes.filter((node) => node.type === 'service' || node.type === 'database' || node.type === 'queue' || node.type === 'actor'), step.shape);
      if (!sequence || !shape) return;
      // As the canvas does it: the drop ends a drag, and the drag is the one undo step.
      state.beginInteraction('Move');
      sequenceActions.moveShapeIn(sequence.id, shape.id);
      store.getState().endInteraction('Move into sequence');
      return;
    }
    case 'seqLink': {
      const sequence = at(nodes.filter((node) => node.type === 'sequence' && (node.sequence?.participants.length ?? 0) > 0), step.n);
      const participant = sequence && at(sequence.sequence!.participants, step.p);
      const shape = at(nodes.filter((node) => node.type === 'service' || node.type === 'database'), step.shape);
      if (sequence && participant && shape) sequenceActions.linkTo(sequence.id, participant.id, shape.id);
      return;
    }
    case 'heal':
      return state.deleteSelectionKeepingLines();
    case 'camera':
      return state.persistViewport({ x: step.x, y: step.y, zoom: 1 });
    case 'level':
      return state.setViewLevel(step.level ?? undefined);
    case 'emptyText': {
      const node = state.addNode({ type: 'text', x: 0, y: 0 });
      store.getState().finishTextEdit(node.id, '');
      return;
    }
    case 'replace':
      state.findAndReplace(step.find, step.replace);
      return;
    case 'link': {
      const junctions = nodes.filter((node) => node.type === 'ellipse' && state.selection.nodes.includes(node.id)).map((node) => node.id);
      if (junctions.length > 0) state.linkJunctions(junctions);
      return;
    }
    case 'attach': {
      const card = at(nodes.filter((node) => node.type === 'note' || node.type === 'code' || node.type === 'text'), step.n);
      const host = at(nodes.filter((node) => node.type === 'service' || node.type === 'database' || node.type === 'queue'), step.host);
      if (card && host) state.attachExistingNode(card.id, host.id);
      return;
    }
    case 'detach': {
      const host = at(nodes.filter((node) => (node.attachments?.length ?? 0) > 0), step.n);
      if (host) state.detachAttachment(host.id, host.attachments![0]!.id);
      return;
    }
    case 'splice': {
      const node = at(nodes, step.n);
      const edge = at(edges, step.e);
      if (node && edge) state.spliceIntoEdge(node.id, edge.id);
      return;
    }
    case 'worker': {
      const edge = at(edges, step.e);
      if (edge) state.insertWorkerOnEdge(edge.id);
      return;
    }
    case 'dlq': {
      const queue = at(nodes.filter((node) => node.type === 'queue'), step.n);
      if (queue) state.addDeadLetterQueue(queue.id);
      return;
    }
    case 'reverse': {
      const edge = at(edges, step.e);
      if (edge) state.reverseEdge(edge.id);
      return;
    }
    case 'reconnect': {
      const edge = at(edges, step.e);
      const node = at(nodes, step.n);
      if (edge && node) state.reconnectEdge(edge.id, step.end, node.id, undefined);
      return;
    }
    case 'compensate': {
      const edge = at(edges, step.e);
      if (edge) state.addCompensation(edge.id);
      return;
    }
    case 'cluster':
      state.addNode({ type: 'group', text: 'Event cluster', boundaryPreset: 'cluster', technology: 'Apache Kafka', x: step.x, y: step.y });
      return;
    case 'addInside': {
      const boundary = at(nodes.filter((node) => node.type === 'group'), step.n);
      // What goes in a messaging cluster is a topic.
      if (boundary) state.addInside(boundary.id, { type: boundary.technology ? 'queue' : step.type }, 'Add inside');
      return;
    }
    case 'putIn': {
      const boundary = at(nodes.filter((node) => node.type === 'group'), step.n);
      if (boundary) state.putInBoundary(state.selection.nodes, boundary.id);
      return;
    }
    case 'takeOut':
      state.takeOutOfBoundary(state.selection.nodes);
      return;
    case 'fit':
      state.fitBoundaries(state.selection.nodes);
      return;
    case 'collapse': {
      const boundary = at(nodes.filter((node) => node.type === 'group' && isFolded(node) !== step.collapsed), step.n);
      if (boundary) state.collapseBoundaries([boundary.id], step.collapsed);
      return;
    }
    case 'land': {
      const found = at(edges.flatMap((edge) => {
        const end = clusterEnd(state.document, edge);
        return end ? [{ ...end, edge }] : [];
      }), step.e);
      if (!found) return;
      const to = at([undefined, found.cluster, ...resourcesIn(state.document, found.cluster.id)], step.n);
      state.landEnds([found.edge.id], found.end, to ? { id: to.id } : { inside: found.cluster.id, text: 'Payments' });
      return;
    }
    case 'pooler': {
      const database = at(nodes.filter((node) => node.type === 'database'), step.n);
      const edge = at(edges, step.n);
      if (step.way === 'database' && database) state.addPooler(database.id);
      else if (step.way === 'line' && edge) state.insertPoolerOnEdge(edge.id);
      else if (step.way === 'through') {
        const shared = edges.flatMap((candidate) => proxiesFor(state.document, candidate).map(({ proxy }) => ({ edge: candidate, proxy })));
        const chosen = at(shared, step.n);
        if (chosen) state.connectThroughProxy(chosen.edge.id, chosen.proxy.id);
      }
      return;
    }
    case 'classify': {
      const node = at(nodes, step.n);
      const about = state.selection.nodes.length > 0 ? state.selection.nodes : node ? [node.id] : [];
      state.classify(about, step.dimension, step.value);
      return;
    }
    case 'renameClass':
      state.renameClassification(step.dimension, step.value, step.name);
      return;
    case 'removeClass':
      state.removeClassification(step.dimension, step.value);
      return;
    case 'rename':
      return state.rename(step.title);
    case 'tick':
      clock.now += step.ms;
      return;
    case 'undo':
      return state.undo();
    case 'redo':
      return state.redo();
  }
}

export function reset(): DraftDocument {
  __resetInteraction();
  __resetClipboardSync();
  const document = createDocument('Fuzz');
  store.getState().setDocument(document);
  store.setState({ clipboard: null, pasteRepeat: 0 });
  useUiStore.setState({ toasts: [], readOnly: null });
  return document;
}

