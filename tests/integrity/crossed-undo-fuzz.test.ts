import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fc from 'fast-check';
import { mapRooms, roomsOf } from '../../src/depth/tree';
import { createNode } from '../../src/document/factory';
import { addNodes, removeElements, updateNode } from '../../src/document/operations';
import type { DraftDocument } from '../../src/document/types';
import { fileOf, useEditorStore } from '../../src/store/editorStore';
import { boundariesSession, clock, op, reset, run, type Op } from './fuzz-ops';
import { brokenDrawing, brokenInvariants, reloadDifferences } from './support';

/**
 * Somebody else's edits landing between a person's own, and the person then undoing and redoing
 * through them. Undo is selective from the first such edit on (`collab/selective.ts`): whatever it
 * takes back, the file must stay whole and must be the file a save and an open give back.
 */
type Remote = { t: 'remote'; kind: 'remove' | 'rename' | 'move' | 'add' | 'unparent'; room: number; n: number };
const remote: fc.Arbitrary<Remote> = fc.record({
  t: fc.constant('remote' as const),
  kind: fc.constantFrom('remove' as const, 'remove' as const, 'rename' as const, 'move' as const, 'add' as const, 'unparent' as const),
  room: fc.nat({ max: 10 }),
  n: fc.nat({ max: 40 }),
});

/** The file as another person's copy would send it back after one edit of theirs, in any room. */
function editedElsewhere(file: DraftDocument, step: Remote): DraftDocument {
  const rooms = roomsOf(file);
  const target = rooms[step.room % rooms.length]!;
  const key = target.path.join('/');
  const picked = target.graph.nodes.length === 0 ? undefined : target.graph.nodes[step.n % target.graph.nodes.length];
  // Root-only fields ride on the file; a room is edited as the graph it is.
  let openPoints = file.openPoints;
  const next = mapRooms(file, (graph, path) => {
    if (path.join('/') !== key) return graph;
    const view = { ...file, ...graph, openPoints } as DraftDocument;
    let edited = view;
    if (step.kind === 'add') edited = addNodes(view, [createNode({ type: 'service', x: 40, y: 40, text: 'Theirs' })]);
    else if (!picked) return graph;
    else if (step.kind === 'remove') edited = removeElements(view, [picked.id]);
    else if (step.kind === 'rename') edited = updateNode(view, picked.id, { text: 'Renamed elsewhere' });
    else if (step.kind === 'move') edited = updateNode(view, picked.id, { x: picked.x + 300, y: picked.y - 200 });
    else if (step.kind === 'unparent' && picked.parentId) edited = { ...view, nodes: view.nodes.map((node) => (node.id === picked.id ? (({ parentId: _gone, ...rest }) => rest)(node) : node)) };
    if (edited === view) return graph;
    openPoints = edited.openPoints;
    // A room that lost its last shape is no room (`depth/tree.ts`); the owner loses it below.
    return { ...graph, nodes: edited.nodes, edges: edited.edges, flows: edited.flows };
  });
  const dropEmpty = (nodes: DraftDocument['nodes']): DraftDocument['nodes'] =>
    nodes.map((node) => {
      if (!node.inside) return node;
      if (node.inside.nodes.length === 0) {
        const { inside: _empty, ...rest } = node;
        return rest;
      }
      return { ...node, inside: { ...node.inside, nodes: dropEmpty(node.inside.nodes) } };
    });
  return { ...next, nodes: dropEmpty(next.nodes), openPoints };
}

const mixed: fc.Arbitrary<Op | Remote> = fc.oneof({ weight: 12, arbitrary: op as fc.Arbitrary<Op | Remote> }, { weight: 1, arbitrary: remote }, { weight: 2, arbitrary: fc.constant<Op>({ t: 'undo' }) }, { weight: 1, arbitrary: fc.constant<Op>({ t: 'redo' }) });
const session: fc.Arbitrary<(Op | Remote)[]> = fc
  .tuple(
    fc.array(op.filter((step) => step.t === 'add'), { minLength: 4, maxLength: 9, size: 'max' }),
    fc.array(op.filter((step) => step.t === 'connect'), { minLength: 3, maxLength: 8, size: 'max' }),
    fc.array(mixed, { minLength: 30, maxLength: 110, size: 'max' }),
  )
  .map(([shapes, connectors, rest]) => [...shapes, ...connectors, ...rest]);

/** What Boundaries go through, with somebody else emptying, moving and naming what is inside a collapsed one. */
const between: fc.Arbitrary<Op | Remote> = fc.oneof({ weight: 3, arbitrary: remote as fc.Arbitrary<Op | Remote> }, { weight: 2, arbitrary: fc.constant<Op>({ t: 'undo' }) }, { weight: 1, arbitrary: fc.constant<Op>({ t: 'redo' }) });
const inBoundaries: fc.Arbitrary<(Op | Remote)[]> = fc
  .tuple(boundariesSession, fc.array(fc.tuple(fc.integer({ min: 16, max: 120 }), between), { minLength: 6, maxLength: 24, size: 'max' }))
  .map(([steps, edits]) => edits.reduce<(Op | Remote)[]>((all, [at, edit]) => [...all.slice(0, at), edit, ...all.slice(at)], steps));

describe('undo through somebody else’s edits', () => {
  beforeEach(() => {
    clock.now = 1_800_000_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => clock.now);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ['any actions', session],
    ['boundaries opened and collapsed', inBoundaries],
  ])('keeps the file whole and reloadable, whatever is taken back through %s', async (_name, sessions) => {
    await fc.assert(
      fc.property(sessions, (steps) => {
        reset();
        const check = (where: string) => {
          const file = fileOf(useEditorStore.getState());
          expect(brokenInvariants(file), `invariants ${where}`).toEqual([]);
          expect(brokenDrawing(file), `drawing ${where}`).toEqual([]);
          expect(reloadDifferences(file), `reload ${where}`).toEqual([]);
        };
        for (const [index, step] of steps.entries()) {
          clock.now += 1;
          if (step.t === 'remote') {
            const theirs = editedElsewhere(fileOf(useEditorStore.getState()), step);
            // What arrives is sound by itself: the test is of what undo does with it afterwards.
            expect(brokenInvariants(theirs), 'the remote edit itself').toEqual([]);
            useEditorStore.getState().applyRemote(theirs);
          } else {
            run(step);
          }
          check(`after step ${index} (${JSON.stringify(step)})`);
        }
        for (let guard = 0; useEditorStore.getState().canUndo() && guard < 300; guard += 1) {
          useEditorStore.getState().undo();
          check(`after final undo ${guard + 1}`);
        }
        for (let guard = 0; useEditorStore.getState().canRedo() && guard < 300; guard += 1) {
          useEditorStore.getState().redo();
          check(`after final redo ${guard + 1}`);
        }
      }),
      { seed: Number(process.env.FUZZ_SEED ?? 20261209), numRuns: Number(process.env.FUZZ_RUNS ?? 300) },
    );
  }, 180_000);
});
