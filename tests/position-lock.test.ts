import { describe, expect, it } from 'vitest';
import { keepHeldEverywhere } from '../src/depth/held';
import { embed, viewOf } from '../src/depth/tree';
import { createDocument, createNode } from '../src/document/factory';
import { classOfField, sameArchitecture } from '../src/document/fieldClasses';
import { keepHeld } from '../src/document/held';
import { makeRoom } from '../src/document/makeRoom';
import {
  addNodes,
  alignConflict,
  alignNodes,
  carryDescendants,
  distributeBlocked,
  distributeNodes,
  extractFragment,
  freeDescendants,
  matchNodeSizes,
  moveNodes,
  pasteFragment,
  settleMove,
  updateNode,
} from '../src/document/operations';
import type { DraftDocument, DraftNode } from '../src/document/types';
import { parseDocument } from '../src/document/validate';
import { projectNodes } from '../src/canvas/projection';

type Spec = { id: string; x: number; y: number; w?: number; h?: number; held?: boolean; type?: DraftNode['type']; parent?: string };

function shape({ id, x, y, w, h, held, type = 'service', parent }: Spec): DraftNode {
  const node = createNode({ id, type, x, y, text: id.toUpperCase(), ...(w ? { width: w } : {}), ...(h ? { height: h } : {}) });
  return { ...node, ...(held ? { held: true } : {}), ...(parent ? { parentId: parent } : {}) };
}

const diagram = (...specs: Spec[]): DraftDocument => addNodes(createDocument('Locks'), specs.map(shape));
const at = (doc: DraftDocument, id: string) => {
  const node = doc.nodes.find((candidate) => candidate.id === id)!;
  return { x: node.x, y: node.y, width: node.width, height: node.height };
};
const nodeOf = (doc: DraftDocument, id: string) => doc.nodes.find((candidate) => candidate.id === id)!;

describe('a position lock, kept over a whole edit', () => {
  it('puts a locked shape back where and as big as it was, and nothing else', () => {
    const before = diagram({ id: 'a', x: 0, y: 0, held: true }, { id: 'b', x: 300, y: 0 });
    const after = { ...before, nodes: before.nodes.map((node) => ({ ...node, x: node.x + 40, width: node.width + 20, text: 'Renamed' })) };
    const kept = keepHeld(before, after);
    expect(at(kept, 'a')).toEqual(at(before, 'a'));
    // What the edit said about it otherwise stands.
    expect(nodeOf(kept, 'a').text).toBe('Renamed');
    expect(at(kept, 'b')).toEqual(at(after, 'b'));
    // The free shape is the very object the edit made.
    expect(nodeOf(kept, 'b')).toBe(nodeOf(after, 'b'));
  });

  it('is the same object when no locked shape changed, so an ordinary edit costs nothing more', () => {
    const before = diagram({ id: 'a', x: 0, y: 0, held: true }, { id: 'b', x: 300, y: 0 });
    const moved = moveNodes(before, new Map([['b', { x: 500, y: 20 }]]));
    expect(keepHeld(before, moved)).toBe(moved);
    expect(keepHeld(before, before)).toBe(before);
    const free = diagram({ id: 'a', x: 0, y: 0 });
    const freeMoved = { ...free, nodes: free.nodes.map((node) => ({ ...node, x: 90 })) };
    expect(keepHeld(free, freeMoved)).toBe(freeMoved);
  });

  it('leaves an edit that locks or unlocks a shape free to place it', () => {
    const locked = diagram({ id: 'a', x: 0, y: 0, held: true });
    const unlockedAndMoved = { ...locked, nodes: locked.nodes.map(({ held: _held, ...node }) => ({ ...node, x: 200 })) };
    expect(keepHeld(locked, unlockedAndMoved)).toBe(unlockedAndMoved);
    const free = diagram({ id: 'a', x: 0, y: 0 });
    const lockedAndMoved = { ...free, nodes: free.nodes.map((node) => ({ ...node, x: 200, held: true })) };
    expect(keepHeld(free, lockedAndMoved)).toBe(lockedAndMoved);
  });

  it('finds a locked shape by id when the edit reordered the list, and ignores one that is new', () => {
    const before = diagram({ id: 'a', x: 0, y: 0, held: true }, { id: 'b', x: 300, y: 0 });
    const added = shape({ id: 'c', x: 900, y: 900, held: true });
    const after = { ...before, nodes: [added, ...[...before.nodes].reverse().map((node) => (node.id === 'a' ? { ...node, y: 77 } : node))] };
    const kept = keepHeld(before, after);
    expect(at(kept, 'a')).toEqual(at(before, 'a'));
    expect(nodeOf(kept, 'c')).toBe(added);
  });

  it('keeps a sequence where it is and lets it grow to what it says', () => {
    const before = diagram({ id: 's', x: 10, y: 10, type: 'sequence', held: true });
    const grown = { ...before, nodes: before.nodes.map((node) => ({ ...node, x: 99, width: node.width + 200, height: node.height + 80 })) };
    const kept = keepHeld(before, grown);
    expect(at(kept, 's')).toEqual({ x: 10, y: 10, width: nodeOf(grown, 's').width, height: nodeOf(grown, 's').height });
  });

  it('holds in every room of a file, each against its own', () => {
    const inner = diagram({ id: 'in', x: 5, y: 5, held: true }, { id: 'other', x: 200, y: 5 });
    const root = diagram({ id: 'owner', x: 0, y: 0 });
    const file = embed(root, ['owner'], inner);
    const edited = embed(file, ['owner'], { ...inner, nodes: inner.nodes.map((node) => ({ ...node, x: node.x + 30 })) });
    const kept = keepHeldEverywhere(file, edited);
    const room = viewOf(kept, ['owner'])!;
    expect(at(room, 'in')).toEqual(at(inner, 'in'));
    expect(at(room, 'other').x).toBe(230);
    expect(keepHeldEverywhere(file, file)).toBe(file);
  });
});

describe('the operations that move and resize shapes', () => {
  it('never move a locked shape, whoever asks', () => {
    const doc = diagram({ id: 'a', x: 0, y: 0, held: true }, { id: 'b', x: 300, y: 0 });
    const moved = moveNodes(doc, new Map([['a', { x: 50, y: 50 }], ['b', { x: 350, y: 50 }]]));
    expect(at(moved, 'a')).toEqual(at(doc, 'a'));
    expect(nodeOf(moved, 'a')).toBe(nodeOf(doc, 'a'));
    expect(at(moved, 'b')).toMatchObject({ x: 350, y: 50 });
    // Only locked shapes asked: nothing changed, so no dead undo step either.
    expect(moveNodes(doc, new Map([['a', { x: 50, y: 50 }]]))).toBe(doc);
  });

  it('change what a locked shape says and how it looks, never where it is or how big', () => {
    const doc = diagram({ id: 'a', x: 0, y: 0, held: true });
    const patched = updateNode(doc, 'a', { text: 'A much longer name', accent: 'blue', x: 400, y: 400, width: 500, height: 300 });
    expect(nodeOf(patched, 'a')).toMatchObject({ text: 'A much longer name', accent: 'blue' });
    expect(at(patched, 'a')).toEqual(at(doc, 'a'));
    // A box and nothing else: nothing changes at all.
    expect(updateNode(doc, 'a', { width: 500, height: 300 })).toBe(doc);
  });

  it('take a patch that unlocks a shape whole, and leave a free shape as it always was', () => {
    const doc = diagram({ id: 'a', x: 0, y: 0, held: true }, { id: 'b', x: 300, y: 0 });
    const unlocked = updateNode(doc, 'a', { held: false, x: 80 });
    expect(nodeOf(unlocked, 'a').x).toBe(80);
    expect(at(updateNode(doc, 'b', { x: 10, width: 222 }), 'b')).toMatchObject({ x: 10, width: 222 });
  });

  it('size the others to the largest and leave a locked shape its own size', () => {
    const doc = diagram({ id: 'a', x: 0, y: 0, w: 120, held: true }, { id: 'b', x: 300, y: 0, w: 200 }, { id: 'c', x: 600, y: 0, w: 160 });
    const matched = matchNodeSizes(doc, ['a', 'b', 'c'], 'width');
    expect(nodeOf(matched, 'a').width).toBe(120);
    expect(nodeOf(matched, 'c').width).toBe(200);
  });
});

describe('aligning with locked shapes', () => {
  it('lines the others up on the one locked shape rather than on the selection', () => {
    const doc = diagram({ id: 'gateway', x: 100, y: 200, held: true }, { id: 'new', x: 400, y: 40 }, { id: 'other', x: 20, y: 500 });
    const centred = alignNodes(doc, ['gateway', 'new', 'other'], 'centerY');
    const line = at(doc, 'gateway').y + at(doc, 'gateway').height / 2;
    expect(at(centred, 'gateway')).toEqual(at(doc, 'gateway'));
    for (const id of ['new', 'other']) expect(at(centred, id).y + at(centred, id).height / 2).toBe(line);
    // Left: the locked shape's left edge, though another shape lies further left.
    const left = alignNodes(doc, ['gateway', 'new', 'other'], 'left');
    expect(at(left, 'other').x).toBe(100);
    expect(at(left, 'new').x).toBe(100);
  });

  it('uses several locked shapes that already share the line', () => {
    const doc = diagram({ id: 'a', x: 100, y: 0, held: true }, { id: 'b', x: 100, y: 200, held: true }, { id: 'c', x: 340, y: 400 });
    expect(alignConflict(doc.nodes, 'left')).toBe(false);
    expect(at(alignNodes(doc, ['a', 'b', 'c'], 'left'), 'c').x).toBe(100);
  });

  it('moves nothing when the locked shapes are on different lines, or when all are locked', () => {
    const apart = diagram({ id: 'a', x: 100, y: 0, held: true }, { id: 'b', x: 260, y: 200, held: true }, { id: 'c', x: 340, y: 400 });
    expect(alignConflict(apart.nodes, 'left')).toBe(true);
    expect(alignNodes(apart, ['a', 'b', 'c'], 'left')).toBe(apart);
    // The same two do share a row to align the third to, if their tops agree.
    expect(alignConflict(apart.nodes, 'top')).toBe(true);
    const all = diagram({ id: 'a', x: 100, y: 0, held: true }, { id: 'b', x: 260, y: 200, held: true });
    expect(alignNodes(all, ['a', 'b'], 'left')).toBe(all);
  });

  it('aligns exactly as before when nothing is locked', () => {
    const doc = diagram({ id: 'a', x: 100, y: 0 }, { id: 'b', x: 260, y: 200 }, { id: 'c', x: 40, y: 400 });
    const left = alignNodes(doc, ['a', 'b', 'c'], 'left');
    expect(['a', 'b', 'c'].map((id) => at(left, id).x)).toEqual([40, 40, 40]);
    const right = alignNodes(doc, ['a', 'b', 'c'], 'right');
    const edge = 260 + at(doc, 'b').width;
    expect(['a', 'b', 'c'].map((id) => at(right, id).x + at(right, id).width)).toEqual([edge, edge, edge]);
  });
});

describe('distributing around locked shapes', () => {
  const row = (...specs: Spec[]) => diagram(...specs.map((spec) => ({ w: 100, h: 60, ...spec })));

  it('spaces the free shapes evenly between each pair of anchors and keeps the order', () => {
    // Ends at 0 and 1000, a locked shape at 400: one free shape each side of it.
    const doc = row({ id: 'first', x: 0, y: 0 }, { id: 'p', x: 120, y: 0 }, { id: 'lock', x: 400, y: 0, held: true }, { id: 'q', x: 520, y: 0 }, { id: 'last', x: 1000, y: 0 });
    const spread = distributeNodes(doc, ['first', 'p', 'lock', 'q', 'last'], 'x');
    expect(at(spread, 'lock')).toEqual(at(doc, 'lock'));
    expect(at(spread, 'first').x).toBe(0);
    expect(at(spread, 'last').x).toBe(1000);
    // Between 100 and 400 there is 300 of room for a 100-wide shape: 100 either side.
    expect(at(spread, 'p').x).toBe(200);
    // Between 500 and 1000 there is 500: 200 either side.
    expect(at(spread, 'q').x).toBe(700);
  });

  it('moves nothing when a stretch between anchors is too small for what lies in it', () => {
    const doc = row({ id: 'first', x: 0, y: 0 }, { id: 'p', x: 110, y: 0 }, { id: 'q', x: 130, y: 0 }, { id: 'lock', x: 250, y: 0, held: true }, { id: 'last', x: 1000, y: 0 });
    const ids = ['first', 'p', 'q', 'lock', 'last'];
    expect(distributeBlocked(doc.nodes, 'x')).toBe(true);
    expect(distributeNodes(doc, ids, 'x')).toBe(doc);
  });

  it('distributes exactly as before when nothing is locked', () => {
    const doc = row({ id: 'a', x: 0, y: 0 }, { id: 'b', x: 150, y: 0 }, { id: 'c', x: 700, y: 0 });
    expect(distributeBlocked(doc.nodes, 'x')).toBe(false);
    const spread = distributeNodes(doc, ['a', 'b', 'c'], 'x');
    expect(['a', 'b', 'c'].map((id) => at(spread, id).x)).toEqual([0, 350, 700]);
  });
});

describe('boundaries and what they hold', () => {
  const nested = () =>
    diagram(
      { id: 'outer', x: 0, y: 0, w: 800, h: 500, type: 'group' },
      { id: 'free', x: 40, y: 60, parent: 'outer' },
      { id: 'pinned', x: 300, y: 60, parent: 'outer', held: true },
      { id: 'inner', x: 40, y: 250, w: 300, h: 200, type: 'group', parent: 'outer', held: true },
      { id: 'deep', x: 60, y: 300, parent: 'inner' },
    );

  it('a moving boundary carries its free contents and leaves what is locked, and what a locked boundary holds', () => {
    const doc = nested();
    expect(freeDescendants(doc, 'outer')).toEqual(['free']);
    const moved = carryDescendants(doc, moveNodes(doc, new Map([['outer', { x: 1000, y: 0 }]])), ['outer']);
    expect(at(moved, 'free').x).toBe(1040);
    for (const id of ['pinned', 'inner', 'deep']) expect(at(moved, id)).toEqual(at(doc, id));
  });

  it('re-homes a locked shape its boundary moved away from, so deleting the boundary cannot take it', () => {
    const doc = nested();
    const moved = settleMove(doc, carryDescendants(doc, moveNodes(doc, new Map([['outer', { x: 1000, y: 0 }]])), ['outer']), ['outer']);
    expect(nodeOf(moved, 'pinned').parentId).toBeUndefined();
    expect(nodeOf(moved, 'inner').parentId).toBeUndefined();
    // Still inside the locked boundary that stayed with it.
    expect(nodeOf(moved, 'deep').parentId).toBe('inner');
    expect(nodeOf(moved, 'free').parentId).toBe('outer');
  });

  it('a locked boundary keeps its frame while what is inside it moves freely', () => {
    const doc = diagram({ id: 'frame', x: 0, y: 0, w: 600, h: 400, type: 'group', held: true }, { id: 'in', x: 40, y: 60, parent: 'frame' });
    const moved = moveNodes(doc, new Map([['in', { x: 300, y: 200 }], ['frame', { x: 50, y: 50 }]]));
    expect(at(moved, 'in')).toMatchObject({ x: 300, y: 200 });
    expect(at(moved, 'frame')).toEqual(at(doc, 'frame'));
    expect(at(updateNode(doc, 'frame', { width: 900 }), 'frame')).toEqual(at(doc, 'frame'));
  });
});

describe('making room', () => {
  it('opens the diagram up around a locked shape, which stays', () => {
    const doc = diagram({ id: 'near', x: 200, y: 0, w: 100 }, { id: 'lock', x: 200, y: 300, w: 100, held: true }, { id: 'far', x: 600, y: 300, w: 100 });
    const pushed = makeRoom(doc, { axis: 'x', at: 100, delta: 80 });
    expect(at(pushed, 'lock')).toEqual(at(doc, 'lock'));
    expect(at(pushed, 'near').x).toBe(280);
    expect(at(pushed, 'far').x).toBe(680);
  });

  it('stops a shape at a locked one in its row instead of pushing it over it', () => {
    const doc = diagram({ id: 'near', x: 200, y: 0, w: 100, h: 60 }, { id: 'lock', x: 340, y: 0, w: 100, h: 60, held: true });
    const pushed = makeRoom(doc, { axis: 'x', at: 100, delta: 300 });
    expect(at(pushed, 'near').x).toBe(240);
    expect(at(pushed, 'lock')).toEqual(at(doc, 'lock'));
  });

  it('makes room exactly as before when nothing is locked', () => {
    const doc = diagram({ id: 'near', x: 200, y: 0, w: 100 }, { id: 'far', x: 340, y: 0, w: 100 });
    const pushed = makeRoom(doc, { axis: 'x', at: 100, delta: 300 });
    expect([at(pushed, 'near').x, at(pushed, 'far').x]).toEqual([500, 640]);
  });
});

describe('the lock in a file', () => {
  it('is saved, reopened and kept in every room, and absent means free', () => {
    const inner = diagram({ id: 'in', x: 5, y: 5, held: true });
    const file = embed(diagram({ id: 'owner', x: 0, y: 0, held: true }, { id: 'free', x: 300, y: 0 }), ['owner'], inner);
    const reopened = parseDocument(JSON.parse(JSON.stringify(file)));
    expect(reopened.ok).toBe(true);
    if (!reopened.ok) return;
    expect(reopened.repairs).toEqual([]);
    expect(nodeOf(reopened.document, 'owner').held).toBe(true);
    expect('held' in nodeOf(reopened.document, 'free')).toBe(false);
    expect(nodeOf(viewOf(reopened.document, ['owner'])!, 'in').held).toBe(true);
  });

  it('keeps only a real lock: anything else read from a file is no lock', () => {
    const file = diagram({ id: 'a', x: 0, y: 0 });
    for (const value of ['yes', 1, false, null, {}]) {
      const raw = JSON.parse(JSON.stringify(file));
      raw.nodes[0].held = value;
      const read = parseDocument(raw);
      expect(read.ok && 'held' in read.document.nodes[0]!).toBe(false);
    }
  });

  it('is not copied: a pasted or duplicated shape starts free, and its original stays locked', () => {
    const doc = diagram({ id: 'a', x: 0, y: 0, held: true });
    const pasted = pasteFragment(doc, extractFragment(doc, ['a']), { x: 40, y: 40 });
    const copy = pasted.doc.nodes.find((node) => node.id !== 'a')!;
    expect('held' in copy).toBe(false);
    expect(nodeOf(pasted.doc, 'a').held).toBe(true);
  });

  it('is a matter of layout, never of architecture', () => {
    expect(classOfField('held')).toBe('layout');
    const [node] = diagram({ id: 'a', x: 0, y: 0 }).nodes;
    expect(sameArchitecture(node!, { ...node!, held: true })).toBe(true);
  });
});

describe('what the canvas is told', () => {
  it('a locked shape is never handed to a drag, and is still selected and connected like any other', () => {
    const doc = diagram({ id: 'a', x: 0, y: 0, held: true }, { id: 'b', x: 300, y: 0 });
    const options = { selectedNodes: new Set<string>(), selectedEdges: new Set<string>(), interactive: true };
    const projected = projectNodes(doc, [], options);
    expect(projected.map((node) => [node.id, node.draggable, node.selectable, node.connectable])).toEqual([
      ['a', false, true, true],
      ['b', true, true, true],
    ]);
    // Unchanged, the same objects come back; unlocked, the shape can be dragged again.
    expect(projectNodes(doc, projected, options)).toBe(projected);
    const unlocked = { ...doc, nodes: doc.nodes.map(({ held: _held, ...node }) => node) };
    expect(projectNodes(unlocked, projected, options).find((node) => node.id === 'a')!.draggable).toBe(true);
  });
});
