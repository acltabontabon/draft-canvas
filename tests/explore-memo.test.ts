import { beforeEach, describe, expect, it, vi } from 'vitest';
import { reachScope, type ReachWay } from '../src/checks/impact';
import { isArchitecture } from '../src/document/architectureShapes';
import type { DraftDocument } from '../src/document/types';
import * as model from '../src/model/model';
import { checksOf } from '../src/store/checks';
import { fileOf, useEditorStore } from '../src/store/editorStore';
import { answerOf, exploreOf } from '../src/store/explore';
import { useUiStore } from '../src/store/uiStore';
import { line, room, shape, titled } from './fixtures/drawnAgain';

// The real model, with its one door counted: a pure move must not come through it.
vi.mock('../src/model/model', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/model/model')>();
  return { ...actual, modelOf: vi.fn(actual.modelOf) };
});

const editor = () => useEditorStore.getState();
const modelOf = vi.mocked(model.modelOf);
const at = (x: number, y: number) => ({ x, y });

/**
 * A → J at the top; inside Owner, J's counterpart → B → C. X → Y by a bent connector, Y → Zone (a
 * Boundary holding Z). The two Junctions start unlinked: J is a dead end.
 */
function drawing(id = 'memo'): DraftDocument {
  const file = titled('Memo', [
    shape('a', 'service', 'A', at(0, 0)),
    shape('j1', 'ellipse', 'J', at(300, 0)),
    shape('owner', 'service', 'Owner', {
      ...at(600, 0),
      inside: room([shape('j2', 'ellipse', 'J', { ...at(0, 0), link: 'L' }), shape('b', 'service', 'B', at(300, 0)), shape('c', 'service', 'C', at(600, 0))], [line('j2-b', 'j2', 'b'), line('b-c', 'b', 'c')]),
    }),
    shape('x', 'service', 'X', at(0, 400)),
    shape('y', 'service', 'Y', at(400, 400)),
    shape('zone', 'group', 'Zone', { ...at(800, 300), width: 400, height: 300 }),
    shape('z', 'service', 'Z', { ...at(900, 400), parentId: 'zone' }),
  ], [line('a-j1', 'a', 'j1'), line('x-y', 'x', 'y', 'calls', { waypoints: [{ x: 200, y: 300 }, { x: 300, y: 300 }] }), line('y-zone', 'y', 'zone')]);
  return { ...file, metadata: { ...file.metadata, id } };
}

const WAYS: ReachWay[] = ['reaches', 'reachedBy'];
/** Few enough to stay remembered between two checks: an answer asked afresh every time proves nothing. */
const ASKED: [string, ReachWay][] = [['a', 'reaches'], ['a', 'around'], ['x', 'reaches'], ['y', 'reachedBy'], ['b', 'reachedBy'], ['c', 'around']];

function freshAnswer(nodeId: string, ask: ReachWay) {
  const state = editor();
  const scope = reachScope(fileOf(state), state.path, nodeId, ask);
  return scope.total === 0 ? null : { nodeIds: scope.nodeIds, edgeIds: scope.edgeIds, parts: scope.parts, boundaries: scope.boundaries, away: scope.away };
}

/** One direction of the line, worked out here from the relations themselves and a fresh walk. */
function freshWay(nodeId: string, way: 'reaches' | 'reachedBy') {
  const state = editor();
  const file = fileOf(state);
  const read = model.modelOf(file);
  const key = model.partOf(read, nodeId)!.id;
  const neighbours = new Set<string>();
  for (const relation of read.relations) {
    const [near, far] = way === 'reaches' ? [relation.from, relation.to] : [relation.to, relation.from];
    if (near === key) neighbours.add(far);
    if (!relation.directed && far === key) neighbours.add(near);
  }
  const scope = reachScope(file, state.path, nodeId, way, read);
  return { parts: scope.parts, boundaries: scope.boundaries, beyond: scope.total > neighbours.size || scope.away.length > 0 };
}

/** What the memo hands out, against the drawing read afresh, for every part in the view on screen. */
function agrees(after: string) {
  const here = new Set(editor().document.nodes.map((node) => node.id));
  for (const [nodeId, ask] of ASKED) {
    if (!here.has(nodeId)) continue;
    expect(answerOf(editor(), { ask, nodeId }), `${after}: ${ask} of ${nodeId}`).toEqual(freshAnswer(nodeId, ask));
  }
  for (const node of editor().document.nodes.filter(isArchitecture)) {
    const reading = exploreOf(editor(), node.id);
    const [reaches, reachedBy] = WAYS.map((way) => freshWay(node.id, way as 'reaches' | 'reachedBy'));
    if (reading === null) expect(reaches!.parts + reaches!.boundaries + reachedBy!.parts + reachedBy!.boundaries, `${after}: ${node.id} says nothing`).toBe(0);
    else expect({ reaches: reading.reaches, reachedBy: reading.reachedBy }, `${after}: the line of ${node.id}`).toEqual({ reaches, reachedBy });
  }
}

const reached = (nodeId: string) => answerOf(editor(), { ask: 'reaches', nodeId });

beforeEach(() => {
  useUiStore.setState({ readOnly: null, toasts: [] });
  editor().setDocument(drawing());
  useEditorStore.setState({ mode: 'edit', selection: { nodes: [], edges: [] } });
});

describe('what is remembered about a part is what the drawing says, after every kind of edit', () => {
  it('follows a Junction being linked and unlinked, by hand, by undo and redo, and by someone else', () => {
    agrees('as opened');
    expect(reached('a')).toBeNull();
    expect(exploreOf(editor(), 'a')).toBeNull();

    // Linked: A's connector carries on from the counterpart inside Owner, to B and on to C.
    expect(editor().linkJunctions(['j1'], 'L')).toBe('L');
    agrees('linked');
    expect(reached('a')).toMatchObject({ parts: 2, away: ['b', 'c'] });
    expect(exploreOf(editor(), 'a')!.reaches).toEqual({ parts: 2, boundaries: 0, beyond: true });

    expect(editor().unlinkJunctions(['j1'])).toBe(true);
    agrees('unlinked');
    expect(reached('a')).toBeNull();
    expect(exploreOf(editor(), 'a')).toBeNull();
    expect(editor().askAbout('a', 'reaches')).toBe(false);

    editor().undo();
    agrees('unlink undone');
    expect(reached('a')).toMatchObject({ parts: 2 });
    editor().redo();
    agrees('unlink redone');
    expect(reached('a')).toBeNull();
    editor().undo();
    editor().undo();
    agrees('link undone');
    expect(reached('a')).toBeNull();

    // Somebody else links it, then takes the link away again.
    const mine = fileOf(editor());
    const linked = { ...mine, nodes: mine.nodes.map((entry) => (entry.id === 'j1' ? { ...entry, link: 'L' } : entry)) };
    expect(editor().applyRemote(linked)).toBe(true);
    agrees('linked by a collaborator');
    expect(reached('a')).toMatchObject({ parts: 2 });
    expect(editor().applyRemote(mine)).toBe(true);
    agrees('unlinked by a collaborator');
    expect(reached('a')).toBeNull();
  });

  it('keeps the checks true to a link too', () => {
    const dead = checksOf(fileOf(editor())).findings.length;
    editor().linkJunctions(['j1'], 'L');
    const linked = checksOf(fileOf(editor()));
    expect(linked.findings).toEqual(checksOf(structuredClone(fileOf(editor()))).findings);
    expect(linked.findings.length).not.toBe(dead);
    editor().unlinkJunctions(['j1']);
    expect(checksOf(fileOf(editor())).findings).toHaveLength(dead);
  });

  it('follows a connector re-pointed and a line losing its arrow', () => {
    agrees('as opened');
    editor().reconnectEdge('a-j1', 'target', 'x', undefined);
    agrees('re-pointed at X');
    // A → X → Y → Zone: two parts and the Boundary, which holds Z and is not said to reach it.
    expect(reached('a')).toMatchObject({ parts: 2, boundaries: 1, away: [] });
    expect(reached('a')!.nodeIds).not.toContain('z');
    editor().updateEdgeById('x-y', { directed: false });
    agrees('X and Y joined by a plain line');
    expect(answerOf(editor(), { ask: 'reaches', nodeId: 'y' })!.parts).toBe(1);
    editor().undo();
    agrees('arrow back');
    expect(answerOf(editor(), { ask: 'reaches', nodeId: 'y' })).toMatchObject({ parts: 0, boundaries: 1 });
  });

  it('follows a part drawn again in another view, and made its own thing again', () => {
    editor().linkJunctions(['j1'], 'L');
    expect(editor().enterInside('owner')).toBe(true);
    agrees('inside Owner');
    // X, drawn again inside Owner, with C leading to it: C now leads to Y and the Zone too.
    const again = editor().drawAgain('x', at(900, 0))!;
    expect(again).toBeTruthy();
    editor().connect('c', again);
    agrees('X drawn again, C → X');
    expect(reached('c')).toMatchObject({ parts: 2, boundaries: 1 });
    editor().exitTo(0);
    agrees('back at the top');
    expect(reached('a')).toMatchObject({ parts: 4, boundaries: 1 });
    expect(answerOf(editor(), { ask: 'reachedBy', nodeId: 'y' })!.parts).toBe(4);

    editor().enterInside('owner');
    expect(editor().separateDrawing(again)).toBe(true);
    agrees('its own thing again');
    expect(reached('c')).toMatchObject({ parts: 1, boundaries: 0 });
    editor().exitTo(0);
    agrees('back at the top, apart');
    expect(reached('a')).toMatchObject({ parts: 3, boundaries: 0 });
    editor().undo();
    agrees('separation undone');
    expect(reached('a')).toMatchObject({ parts: 4, boundaries: 1 });
  });

  it('follows a shape moved from one view into another', () => {
    editor().setSelection({ nodes: ['y'], edges: [] });
    expect(editor().cutSelection()).not.toBeNull();
    agrees('Y cut');
    expect(reached('x')).toBeNull();
    editor().enterInside('owner');
    editor().paste();
    agrees('Y pasted inside Owner');
    expect(editor().document.nodes.some((entry) => entry.text === 'Y')).toBe(true);
    editor().exitTo(0);
    agrees('back at the top');
    editor().undo();
    agrees('paste undone');
  });

  it('reads no model while shapes are only moved, a bent connector carried along included', () => {
    editor().reconnectEdge('a-j1', 'target', 'x', undefined);
    // X and Y move together, so the connector between them is rewritten with its bends every frame.
    editor().setSelection({ nodes: ['x', 'y'], edges: [] });
    editor().askAbout('x', 'reaches');
    const question = editor().focus.question;
    const answer = answerOf(editor(), question);
    const reading = exploreOf(editor(), 'x');
    const edges = editor().document.edges;
    modelOf.mockClear();
    for (let frame = 0; frame < 30; frame += 1) {
      editor().nudgeSelection(4, 3);
      expect(answerOf(editor(), question)).toBe(answer);
      expect(exploreOf(editor(), 'x')).toBe(reading);
    }
    expect(modelOf).toHaveBeenCalledTimes(0);
    // The move did rewrite the connectors: this is not the easy case.
    expect(editor().document.edges).not.toBe(edges);
    expect(editor().document.edges.find((edge) => edge.id === 'x-y')!.waypoints![0]).toEqual({ x: 320, y: 390 });
    // One shape moved on its own, and a restyle: still nothing to read.
    editor().setSelection({ nodes: ['a'], edges: [] });
    for (let frame = 0; frame < 30; frame += 1) editor().nudgeSelection(1, 1);
    editor().updateNodeById('y', { accent: 'blue' }, 'Recolour');
    expect(answerOf(editor(), question)).toBe(answer);
    expect(exploreOf(editor(), 'x')).toBe(reading);
    expect(modelOf).toHaveBeenCalledTimes(0);
    agrees('after the moves');
    // And an edit that does change the answer is still seen after all of them.
    editor().setSelection({ nodes: [], edges: ['x-y'] });
    editor().deleteSelection();
    agrees('X → Y deleted');
    expect(answerOf(editor(), question)).toBeNull();
  });

  it('starts again when another diagram opens, the same ids in it or not', () => {
    editor().linkJunctions(['j1'], 'L');
    expect(reached('a')).toMatchObject({ parts: 2 });
    // The same shapes under the same ids, joined another way.
    const other = drawing('another');
    editor().setDocument({ ...other, edges: [line('a-j1', 'a', 'x'), line('x-y', 'y', 'x')] });
    agrees('another diagram, the same ids');
    expect(reached('a')).toMatchObject({ parts: 1, nodeIds: ['a', 'x'] });
    expect(exploreOf(editor(), 'x')!.reachedBy).toEqual({ parts: 2, boundaries: 0, beyond: false });
    // And back to one that says exactly what the first did.
    editor().setDocument(drawing('a third'));
    agrees('a third, drawn as the first was');
    expect(reached('a')).toBeNull();
  });

  it('lets go of a diagram when another opens, before anything is asked about the new one', () => {
    const first = drawing();
    editor().setDocument(first);
    const reading = exploreOf(editor(), 'x');
    expect(reading).not.toBeNull();
    expect(exploreOf(editor(), 'x')).toBe(reading);
    // Another diagram opens and nothing in it is selected: the first is no longer held on to, so
    // opened again it is read again, where a kept reading would have come back as the same object.
    editor().setDocument(drawing('another'));
    editor().setDocument(first);
    expect(exploreOf(editor(), 'x')).toEqual(reading);
    expect(exploreOf(editor(), 'x')).not.toBe(reading);
  });
});
