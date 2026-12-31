import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fc from 'fast-check';
import { fileOf, useEditorStore } from '../../src/store/editorStore';
import { shownNodes } from '../../src/document/folding';
import { boundariesSession, clock, op, reset, run } from './fuzz-ops';
import { brokenDrawing, brokenInvariants, contentOf, reloadDifferences } from './support';

/**
 * Random sequences of the editor's own actions, held to four things after every step:
 *
 *  1. the file is structurally whole, in every room (`brokenInvariants`);
 *  2. what is drawn of it leaves no connector out and leads none to a shape that is not there to see
 *     (`brokenDrawing`), whatever is collapsed;
 *  3. saving it and opening it again changes nothing and reports no repair (`reloadDifferences`);
 *  4. undo all the way back gives the file it started as, and redo all the way gives the file it
 *     ended as, with every stop on the way a file that was really on screen.
 */
const store = useEditorStore;

/** The selection names only what the room on screen shows: nothing inside a collapsed Boundary. */
function strandedSelection(): string[] {
  const { document, selection } = store.getState();
  const nodes = new Set(shownNodes(document.nodes).map((node) => node.id));
  const edges = new Set(document.edges.map((edge) => edge.id));
  return [...selection.nodes.filter((id) => !nodes.has(id)), ...selection.edges.filter((id) => !edges.has(id))];
}

/** A session that starts by drawing something, so the steps after it have something to act on. */
const session = fc
  .tuple(
    fc.array(op.filter((step) => step.t === 'add'), { minLength: 4, maxLength: 9, size: 'max' }),
    fc.array(op.filter((step) => step.t === 'connect'), { minLength: 3, maxLength: 8, size: 'max' }),
    fc.array(op, { minLength: 30, maxLength: 110, size: 'max' }),
  )
  .map(([shapes, connectors, rest]) => [...shapes, ...connectors, ...rest]);

/**
 * The same, kept to what one part drawn in several views goes through: rooms, drawing a part again,
 * deleting the drawing that held its inside, renaming, converting, cutting and pasting between rooms.
 */
const PARTS = new Set(['add', 'enter', 'exit', 'drawAgain', 'separate', 'select', 'delete', 'cut', 'copy', 'paste', 'duplicate', 'text', 'convert', 'connect', 'point', 'flow', 'step', 'enterStep', 'undo', 'redo', 'tick', 'replace', 'group', 'heal']);
const parts = op.filter((step) => PARTS.has(step.t) && (step.t !== 'add' || step.type === 'service' || step.type === 'component' || step.type === 'database'));
const partsSession = fc
  .tuple(
    fc.array(parts.filter((step) => step.t === 'add'), { minLength: 3, maxLength: 5, size: 'max' }),
    fc.array(fc.oneof({ weight: 3, arbitrary: parts }, { weight: 2, arbitrary: op.filter((step) => step.t === 'drawAgain' || step.t === 'enter' || step.t === 'exit') }), { minLength: 30, maxLength: 120, size: 'max' }),
  )
  .map(([shapes, rest]) => [...shapes, ...rest]);

describe('random editing sessions', () => {
  beforeEach(() => {
    clock.now = 1_800_000_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => clock.now);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ['any actions', session],
    ['parts drawn in several views', partsSession],
    ['boundaries opened and collapsed', boundariesSession],
  ])('keeps the file whole, reloadable and undoable through %s', async (_name, sessions) => {
    await fc.assert(
      fc.property(sessions, (steps) => {
        const started = contentOf(reset());
        const seen = new Set<string>([started]);
        for (const [index, step] of steps.entries()) {
          clock.now += 1;
          run(step);
          const file = fileOf(store.getState());
          const where = `after step ${index} (${JSON.stringify(step)})`;
          expect(brokenInvariants(file), `invariants ${where}`).toEqual([]);
          expect(brokenDrawing(file), `drawing ${where}`).toEqual([]);
          expect(reloadDifferences(file), `reload ${where}`).toEqual([]);
          expect(strandedSelection(), `selection ${where}`).toEqual([]);
          seen.add(contentOf(file));
        }
        const ended = contentOf(fileOf(store.getState()));
        // All the way back: every stop is a file that was on screen, and the last is the first.
        let guard = 0;
        while (store.getState().canUndo() && guard < 400) {
          store.getState().undo();
          guard += 1;
          const file = fileOf(store.getState());
          expect(brokenInvariants(file), `invariants after undo ${guard}`).toEqual([]);
          expect(seen.has(contentOf(file)), `undo ${guard} landed on a file that never was`).toBe(true);
        }
        expect(contentOf(fileOf(store.getState()))).toBe(started);
        guard = 0;
        while (store.getState().canRedo() && guard < 400) {
          store.getState().redo();
          guard += 1;
          expect(seen.has(contentOf(fileOf(store.getState()))), `redo ${guard} landed on a file that never was`).toBe(true);
        }
        // Redo only reaches the end when the session did not itself end part-way through an undo.
        if (!steps.some((step) => step.t === 'undo')) expect(contentOf(fileOf(store.getState()))).toBe(ended);
      }),
      { seed: Number(process.env.FUZZ_SEED ?? 20261209), numRuns: Number(process.env.FUZZ_RUNS ?? 300) },
    );
  }, 120_000);
});
