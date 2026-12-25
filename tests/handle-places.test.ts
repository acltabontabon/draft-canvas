import { describe, expect, it, vi } from 'vitest';
import { handleLayout, measureNow, remeasure } from '../src/canvas/handlePlaces';
import { createNode } from '../src/document/factory';
import { anchorBandOf, bandWords } from '../src/document/queueGeometry';
import type { DraftNode } from '../src/document/types';
import { resolveStyle } from '../src/render/style/resolve';

/** Which of a shape's twelve dots are kept back until a connector is being drawn, by side. */
function spare(node: DraftNode): string[] {
  const { width, height, type } = node;
  const band = anchorBandOf({ ...bandWords(node), type, x: 0, y: 0, width, height });
  const ids = [...handleLayout(node, band, resolveStyle(undefined)).spare];
  return [...new Set(ids.map((id) => id.split('@')[0]!))].sort();
}

const made = (fields: Partial<DraftNode> & Pick<DraftNode, 'type'>) => createNode({ x: 0, y: 0, ...fields } as Parameters<typeof createNode>[0]);

describe('the dots a shape shows', () => {
  it('is all twelve where every side has room for three', () => {
    expect(spare(made({ type: 'service', text: 'Orders' }))).toEqual([]);
    expect(spare(made({ type: 'database', databaseKind: 'sql', text: 'Orders' }))).toEqual([]);
    expect(spare(made({ type: 'group', width: 400, height: 300 }))).toEqual([]);
  });

  it('is one on a side too short for three, which ran together over the first letter of a Text', () => {
    expect(spare(made({ type: 'text', text: 'A line' }))).toEqual(['left', 'right']);
    expect(spare(made({ type: 'queue', text: 'events' }))).toEqual(['left', 'right']);
    // Pulled down to a sliver, and back.
    expect(spare(made({ type: 'service', text: 'Orders', width: 176, height: 40 }))).toEqual(['left', 'right']);
    expect(spare(made({ type: 'service', text: 'Orders', width: 40, height: 176 }))).toEqual(['bottom', 'top']);
  });

  it('is told by where the dots stand, not by the box: a head and shoulders, not its square', () => {
    expect(spare(made({ type: 'actor', actorKind: 'human', text: 'Shopper' }))).toEqual(['left', 'right', 'top']);
  });
});

describe('having a shape measured again', () => {
  it('is one asking for every shape whose dots moved in the same turn', async () => {
    const canvas = {};
    const measure = vi.fn();
    remeasure('a', canvas, measure);
    remeasure('b', canvas, measure);
    remeasure('a', canvas, measure);
    expect(measure).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(measure.mock.calls).toEqual([[['a', 'b']]]);
    remeasure('c', canvas, measure);
    await Promise.resolve();
    expect(measure.mock.calls).toEqual([[['a', 'b']], [['c']]]);
  });

  it('is done at once when a grip is taken hold of, and only where what is known is not what is on screen', () => {
    const node = document.createElement('div');
    node.className = 'react-flow__node';
    const grip = node.appendChild(document.createElement('div'));
    Object.defineProperty(node, 'offsetWidth', { value: 200 });
    Object.defineProperty(node, 'offsetHeight', { value: 87 });
    const updateNodeInternals = vi.fn();
    const known = (height: number) => ({ getState: () => ({ nodeLookup: new Map([['a', { measured: { width: 200, height } }]]) }) });
    measureNow('a', grip, known(87), { getState: () => ({ updateNodeInternals }) });
    expect(updateNodeInternals).not.toHaveBeenCalled();
    // A paragraph has just been typed: its box is taller than the last measure of it.
    measureNow('a', grip, known(36), { getState: () => ({ updateNodeInternals }) });
    expect(updateNodeInternals).toHaveBeenCalledTimes(1);
    expect(updateNodeInternals.mock.calls[0]![0].get('a')).toEqual({ id: 'a', nodeElement: node, force: true });
  });
});
