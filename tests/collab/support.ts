/**
 * Shared by the collaboration tests: a seeded random editor that changes a file the way the app's
 * own operations do — in any room, nesting shapes, wiring them, telling flows over them, raising open
 * points, reordering, renaming — and a way to compare two files the way collaborators share them.
 */
import { HAND_PRESETS } from '../../src/document/style';
import { embed, roomsOf, viewOf, type DepthPath } from '../../src/depth/tree';
import { addFlow, addSceneStep, addStepToFlow, createFlow, pruneFlowSteps, setFlowBuildUp, setStepEnter, setStepFrame, updateFlowStepNote } from '../../src/document/flow';
import { addOpenPoint, addOpenPointReply, createOpenPoint, editOpenPointReply, removeOpenPoint, removeOpenPointReply } from '../../src/document/openPoints';
import { addEdges, addNodes, insideHeight, removeElements, setParent, setSettings, setStyle, setTitle, updateEdge, updateNode } from '../../src/document/operations';
import { createDocument, createEdge, createNode } from '../../src/document/factory';
import { LIMITS } from '../../src/document/limits';
import { addParticipant, createMessage, insertItem, updateSequence, wrapItems } from '../../src/document/sequenceOps';
import { addInk, inkOf, removeInk, translateInk, withInk } from '../../src/document/ink';
import type { DraftDocument, DraftInside, DraftNode, DraftSequence, ViewLevel } from '../../src/document/types';
import { canHoldInside } from '../../src/collab/apply';
import { junctionIndex, linkJunctions, renameJunctionGroup, unlinkJunctions } from '../../src/junctions/groups';
import type { CollabTransport, TransportState } from '../../src/collab/transport/types';

export type Rng = () => number;

/** mulberry32 — small, fast and the same everywhere, so a failing seed replays exactly. */
export function rngFrom(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rng: Rng, items: readonly T[]): T | undefined {
  return items.length === 0 ? undefined : items[Math.floor(rng() * items.length)];
}

const TYPES = ['service', 'component', 'database', 'queue', 'note', 'group', 'actor', 'sequence'] as const;
const LEVELS: ViewLevel[] = ['context', 'container', 'component', 'none'];
/** A few groups, so linked Junctions land in the same one often enough to matter. */
const JUNCTION_GROUPS = [
  { link: 'j_alpha', label: 'A' },
  { link: 'j_beta', label: 'B' },
  { link: 'j_gamma', label: 'A' },
] as const;

/** Mostly a room that has shapes to work with; sometimes an empty one inside a shape that could hold one. */
function chooseRoom(file: DraftDocument, rng: Rng): DepthPath {
  const rooms = roomsOf(file);
  if (rng() < 0.75) return pick(rng, rooms.filter((room) => room.graph.nodes.length > 0).map((room) => room.path)) ?? [];
  const candidates: DepthPath[] = [];
  for (const room of rooms) {
    if (room.path.length >= LIMITS.maxInsideDepth) continue;
    for (const node of room.graph.nodes) if (!node.inside && canHoldInside(node)) candidates.push([...room.path, node.id]);
  }
  return pick(rng, candidates) ?? [];
}

function inRoom(file: DraftDocument, path: DepthPath, fn: (room: DraftDocument) => DraftDocument): DraftDocument {
  const view = viewOf(file, path);
  if (!view) return file;
  const next = fn(view);
  return next === view ? file : embed(file, path, next);
}

let counter = 0;

function growSequence(sequence: DraftSequence, n: number): DraftSequence {
  if (sequence.participants.length < 3) {
    return addParticipant(sequence, { id: `sp_${n}`, name: `Participant ${n}`, type: 'service', serviceKind: 'generic' });
  }
  const from = sequence.participants[n % sequence.participants.length]!.id;
  const to = sequence.participants[(n + 1) % sequence.participants.length]!.id;
  const message = createMessage({ id: `sm_${n}`, from, to, label: `call ${n}` });
  const grown = insertItem(sequence, message, { operandId: null, index: sequence.items.length });
  return n % 4 === 0 ? wrapItems(grown, [message.id], { id: `sf_${n}`, operator: 'opt', guard: `case ${n}` }) : grown;
}

/**
 * A write no operation of the document's own makes, but an editor can: a flag turned off as `false`
 * where a load keeps it only while it is true, text with a space left on the end of it, details
 * emptied without being removed. Each is a value a load would change or leave off.
 */
function untidyEdit(file: DraftDocument, path: DepthPath, rng: Rng): DraftDocument {
  const room = viewOf(file, path)!;
  const node = pick(rng, room.nodes);
  const edge = pick(rng, room.edges);
  const flag = rng() < 0.5;
  const nodeWrites: Partial<DraftNode>[] = [{ textBold: flag }, { textItalic: flag }, { held: flag }, { textBold: false, textItalic: false }];
  const edgeWrites: Partial<DraftDocument['edges'][number]>[] = [
    { async: flag },
    { hasResponse: flag },
    { portal: flag },
    { condition: flag ? `when ${counter} ` : '' },
    { cadence: ` every ${counter}` },
    { response: flag ? ' ok ' : '' },
    { label: ` label ${counter} ` },
    { details: { language: 'json', code: flag ? '{}' : '' } },
    { async: false, hasResponse: false, condition: ' ' },
  ];
  if (edge && (!node || rng() < 0.6)) {
    const write = pick(rng, edgeWrites)!;
    return inRoom(file, path, (view) => ({ ...view, edges: view.edges.map((item) => (item.id === edge.id ? { ...item, ...write } : item)) }));
  }
  if (!node) return file;
  const write = pick(rng, nodeWrites)!;
  return inRoom(file, path, (view) => ({ ...view, nodes: view.nodes.map((item) => (item.id === node.id ? { ...item, ...write } : item)) }));
}

export interface RandomEditOptions {
  /** Now and then, write something a load would not keep as written (`untidyEdit`). */
  untidy?: boolean;
}

/** One random edit, made with the document's own operations. Returns the file unchanged when the dice pick something impossible. */
export function randomEdit(file: DraftDocument, rng: Rng, options: RandomEditOptions = {}): DraftDocument {
  const path = chooseRoom(file, rng);
  // Asked for before the dice below are thrown, and only when asked: every other seed plays as it did.
  if (options.untidy && rng() < 0.25) {
    counter += 1;
    return untidyEdit(file, path, rng);
  }
  const room = viewOf(file, path)!;
  const node = pick(rng, room.nodes);
  const other = room.nodes.length > 1 ? room.nodes.filter((candidate) => candidate !== node)[Math.floor(rng() * (room.nodes.length - 1))] : undefined;
  const edge = pick(rng, room.edges);
  const flow = pick(rng, room.flows);
  counter += 1;

  const stroke = pick(rng, inkOf(room));
  switch (Math.floor(rng() * 24)) {
    // A walkthrough's own fields: a flow built up as it is told, a scene that shows a part of the
    // room, a presenter's note, a pinned picture, and a step that goes inside a shape (one that can
    // hold an inside, as the editor offers) to play a flow of the view in there when it has one.
    case 23: {
      if (!flow) return file;
      const step = pick(rng, flow.steps);
      const dice = rng();
      const frame = { x: Math.round(rng() * 800) - 400, y: Math.round(rng() * 600) - 300, width: 200 + Math.round(rng() * 1000), height: 150 + Math.round(rng() * 700) };
      if (dice < 0.2) return inRoom(file, path, (view) => setFlowBuildUp(view, flow.id, flow.buildUp !== true));
      if (dice < 0.4) return inRoom(file, path, (view) => addSceneStep(view, flow.id, { frame, extraNodeIds: node ? [node.id] : [] }));
      if (!step) return file;
      if (dice < 0.6) return inRoom(file, path, (view) => updateFlowStepNote(view, flow.id, step.id, step.note && rng() < 0.3 ? '' : `Say ${counter}.\nThen go on.`));
      if (dice < 0.8) return inRoom(file, path, (view) => setStepFrame(view, flow.id, step.id, step.frame && rng() < 0.3 ? undefined : frame));
      const holder = pick(rng, room.nodes.filter(canHoldInside));
      if (step.enter || !holder) return inRoom(file, path, (view) => setStepEnter(view, flow.id, step.id, undefined));
      const told = pick(rng, holder.inside?.flows ?? []);
      return inRoom(file, path, (view) => setStepEnter(view, flow.id, step.id, told ? { nodeId: holder.id, flowId: told.id } : { nodeId: holder.id }));
    }
    // Linked Junctions: drawn into one of a few groups, in whichever room the edit lands in, then
    // renamed as a group, taken out of it or joined to another — the edits that touch several
    // Junctions, in several rooms, in one step.
    case 21: {
      const group = pick(rng, JUNCTION_GROUPS)!;
      const created = { ...createNode({ type: 'ellipse', text: group.label, x: Math.round(rng() * 800), y: Math.round(rng() * 600) }), link: group.link };
      return inRoom(file, path, (view) => addNodes(view, [created]));
    }
    case 22: {
      const junctions = [...junctionIndex(file).byId.values()];
      const chosen = pick(rng, junctions);
      if (!chosen) return file;
      const dice = rng();
      if (dice < 0.34 && chosen.node.link) return renameJunctionGroup(file, chosen.node.link, `G${counter}`);
      if (dice < 0.67) return chosen.node.link ? unlinkJunctions(file, [chosen.node.id]) : linkJunctions(file, [chosen.node.id], pick(rng, JUNCTION_GROUPS)!.link).file;
      const second = pick(rng, junctions)!;
      return linkJunctions(file, [chosen.node.id, second.node.id]).file;
    }
    // Sketches: drawn, moved, erased and restacked, in whichever room the edit lands in. A room with
    // no shapes holds no sketches (it does not exist), so nothing is drawn there.
    case 18: {
      if (path.length > 0 && room.nodes.length === 0) return file;
      const drawn = { id: `k_${counter}_${Math.floor(rng() * 1e6)}`, tool: 'pen' as const, color: 'red' as const, size: 3, x: Math.round(rng() * 800), y: Math.round(rng() * 600), points: [0, 0, 10, 4, 22, 9] };
      return inRoom(file, path, (view) => addInk(view, [drawn]));
    }
    case 19:
      if (!stroke) return file;
      return rng() < 0.5 ? inRoom(file, path, (view) => translateInk(view, [stroke.id], 12, -7)) : inRoom(file, path, (view) => removeInk(view, [stroke.id]));
    case 20:
      return inkOf(room).length > 1 ? inRoom(file, path, (view) => withInk(view, [...inkOf(view)].reverse())) : file;
    case 16:
    case 17:
      if (!node || !other) return file;
      return inRoom(file, path, (view) => addEdges(view, [createEdge({ source: node.id, target: other.id, label: `call ${counter}` })]));
    case 0:
    case 1: {
      const type = pick(rng, TYPES)!;
      const created = createNode({ type, text: `${type} ${counter}`, x: Math.round(rng() * 800), y: Math.round(rng() * 600) });
      return inRoom(file, path, (view) => addNodes(view, [created]));
    }
    case 2:
      // A sequence is edited the way it is on the canvas: a lifeline, then messages between them.
      if (node?.type === 'sequence') return inRoom(file, path, (view) => updateSequence(view, node.id, (sequence) => growSequence(sequence, counter)));
      return node ? inRoom(file, path, (view) => updateNode(view, node.id, { text: `renamed ${counter}` })) : file;
    case 3:
      return node ? inRoom(file, path, (view) => updateNode(view, node.id, { x: node.x + 10, y: node.y - 5 })) : file;
    case 4:
      return node ? inRoom(file, path, (view) => removeElements(view, [node.id])) : file;
    case 5: {
      // A flow told over a fresh connector, so stories exist to collide with.
      if (!node || !other) return file;
      const created = createEdge({ source: node.id, target: other.id });
      const story = createFlow({ title: `Story ${counter}` });
      return inRoom(file, path, (view) => addStepToFlow(addFlow(addEdges(view, [created]), story), story.id, created.id));
    }
    case 6:
      return edge ? inRoom(file, path, (view) => updateEdge(view, edge.id, { label: `label ${counter}` })) : file;
    case 7:
      return edge ? inRoom(file, path, (view) => removeElements(view, [], [edge.id])) : file;
    case 8: {
      if (!edge) return file;
      const created = createFlow({ title: `Flow ${counter}` });
      return inRoom(file, path, (view) => addStepToFlow(addFlow(view, created), created.id, edge.id));
    }
    case 9:
      return flow && edge ? inRoom(file, path, (view) => addStepToFlow(view, flow.id, edge.id)) : file;
    case 10:
      // Reorders a room's flows or connectors, which only array position records.
      if (room.flows.length > 1 && rng() < 0.5) return inRoom(file, path, (view) => ({ ...view, flows: [...view.flows].reverse() }));
      return room.edges.length > 1 ? inRoom(file, path, (view) => ({ ...view, edges: [...view.edges].reverse() })) : file;
    case 11: {
      if (!node && !edge) return file;
      const target = node ? { kind: 'node' as const, id: node.id } : { kind: 'edge' as const, id: edge!.id };
      const point = createOpenPoint(pick(rng, ['tentative', 'awaiting', 'parked'] as const)!, [target], `point ${counter}`);
      if (point && rng() < 0.2 && file.openPoints.length > 0) return removeOpenPoint(file, file.openPoints[0]!.id);
      // Replies are told one by one: write one, reword one, or take one back.
      const answered = file.openPoints.length > 0 && rng() < 0.3 ? pick(rng, file.openPoints)! : undefined;
      if (answered) {
        const last = answered.replies?.at(-1);
        if (last && rng() < 0.3) return rng() < 0.5 ? editOpenPointReply(file, answered.id, last.id, `reworded ${counter}`) : removeOpenPointReply(file, answered.id, last.id);
        return addOpenPointReply(file, answered.id, { id: `rp_t_${counter}`, text: `reply ${counter}`, at: Date.UTC(2026, 0, 1) + counter * 1000 });
      }
      return point ? addOpenPoint(file, point) : file;
    }
    case 12:
      if (rng() < 0.3) return setStyle(file, rng() < 0.25 ? undefined : { v: 1, hand: { base: pick(rng, HAND_PRESETS)! }, general: { weight: rng() < 0.5 ? 'bold' : 'fine' } });
      return rng() < 0.5 ? setTitle(file, `Title ${counter}`) : setSettings(file, { grid: rng() < 0.5 ? 'lines' : 'dots' });
    case 13:
      return room.nodes.length > 0 ? inRoom(file, path, (view) => ({ ...view, level: pick(rng, LEVELS)! })) : file;
    case 14: {
      const group = room.nodes.find((candidate) => candidate.type === 'group');
      return group && node ? inRoom(file, path, (view) => setParent(view, [node.id], group.id)) : file;
    }
    default:
      return moveIntoSibling(file, path, node, other);
  }
}

/** A shape and what is inside it, moved into a sibling's room — "Move inside", minus the layout. */
function moveIntoSibling(file: DraftDocument, path: DepthPath, node: DraftNode | undefined, owner: DraftNode | undefined): DraftDocument {
  if (!node || !owner || node.id === owner.id || !canHoldInside(owner)) return file;
  if (path.length + 1 + insideHeight(node) > LIMITS.maxInsideDepth) return file;
  return inRoom(file, path, (view) => {
    // What the editor's move does to what stays behind: the connectors to it go, flow steps and
    // boundary membership stop naming it.
    if (node.type === 'group' && view.nodes.some((candidate) => candidate.parentId === node.id)) return view;
    const attached = view.edges.filter((edge) => edge.source === node.id || edge.target === node.id).map((edge) => edge.id);
    const cleared = pruneFlowSteps(removeElements(view, [], attached), new Set(), new Set([node.id]));
    const { parentId: _parent, ...moved } = node;
    const current = cleared.nodes.find((candidate) => candidate.id === owner.id)!;
    const inside: DraftInside = current.inside
      ? { ...current.inside, nodes: [...current.inside.nodes, moved] }
      : { nodes: [moved], edges: [], flows: [], viewport: { x: 0, y: 0, zoom: 1 } };
    const nodes = cleared.nodes
      .filter((candidate) => candidate.id !== node.id)
      .map((candidate) => (candidate.id === owner.id ? { ...current, inside } : candidate));
    return { ...cleared, nodes };
  });
}

export function seededFile(rng: Rng, edits = 12): DraftDocument {
  let file = createDocument('Shared');
  for (let i = 0; i < edits; i += 1) file = randomEdit(file, rng);
  return file;
}

/** What collaborators share of a file: everything but cameras and bookkeeping — every room's sketches included. */
export function sharedContent(file: DraftDocument): unknown {
  const graph = (g: { nodes: DraftNode[]; edges: unknown[]; flows: unknown[]; ink?: unknown[]; level?: ViewLevel }): unknown => ({
    nodes: g.nodes.map((node) => {
      const { inside, ...own } = node;
      return inside ? { ...own, inside: graph(inside) } : own;
    }),
    edges: g.edges,
    flows: g.flows,
    ink: g.ink ?? [],
    level: g.level ?? null,
  });
  return JSON.parse(JSON.stringify({
    title: file.metadata.title,
    settings: file.settings,
    openPoints: file.openPoints,
    style: file.style ?? null,
    sources: file.sources ?? null,
    ...(graph(file) as object),
  }));
}

/* ------------------------------------------------------------- transport -- */


/**
 * Two connected ends whose messages wait until `pump` delivers them, in order — so a test decides
 * exactly when the other side hears anything, and nothing re-enters a session mid-call.
 */
export function loopbackPair(kind: CollabTransport['kind'] = 'loopback', binding?: string): { a: CollabTransport; b: CollabTransport; pump: () => number; drop: () => void; sent: { a: string[]; b: string[] } } {
  const queue: { to: 'a' | 'b'; text: string }[] = [];
  const sent = { a: [] as string[], b: [] as string[] };
  const ends = { a: makeEnd('a'), b: makeEnd('b') };

  interface End {
    state: TransportState;
    messageListeners: Set<(text: string) => void>;
    stateListeners: Set<(state: TransportState, reason?: string) => void>;
    transport: CollabTransport;
  }

  function makeEnd(name: 'a' | 'b'): End {
    const messageListeners = new Set<(text: string) => void>();
    const stateListeners = new Set<(state: TransportState, reason?: string) => void>();
    const end: End = {
      state: 'open',
      messageListeners,
      stateListeners,
      transport: {
        kind,
        ...(binding === undefined ? {} : { binding }),
        get state(): TransportState {
          return end.state;
        },
        send(text: string) {
          if (end.state === 'closed') return false;
          sent[name].push(text);
          queue.push({ to: name === 'a' ? 'b' : 'a', text });
          return true;
        },
        onMessage(listener: (text: string) => void) {
          messageListeners.add(listener);
          return () => messageListeners.delete(listener);
        },
        onState(listener: (state: TransportState, reason?: string) => void) {
          stateListeners.add(listener);
          return () => stateListeners.delete(listener);
        },
        close(reason?: string) {
          closeBoth(reason);
        },
      } satisfies CollabTransport,
    };
    return end;
  }

  function closeBoth(reason?: string) {
    for (const end of [ends.a, ends.b]) {
      if (end.state === 'closed') continue;
      end.state = 'closed';
      for (const listener of [...end.stateListeners]) listener('closed', reason);
    }
  }

  const pump = () => {
    let delivered = 0;
    while (queue.length > 0) {
      const { to, text } = queue.shift()!;
      const end = ends[to];
      if (end.state === 'closed') continue;
      delivered += 1;
      for (const listener of [...end.messageListeners]) listener(text);
    }
    return delivered;
  };

  return { a: ends.a.transport, b: ends.b.transport, pump, drop: () => closeBoth('dropped'), sent };
}
