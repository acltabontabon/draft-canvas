import type { NodeChange } from '@xyflow/react';
import { describe, expect, it } from 'vitest';
import { droppedPositions, streamPositions, type Streamed } from '../src/canvas/dragStream';
import type { DraftRfNode } from '../src/canvas/projection';

/**
 * A drop writes the shape where the drag's own frames last put it. It used to read where React Flow
 * said its nodes were, which is the last frame *drawn*: a release that came before the last moves
 * were drawn wrote the shape short of the pointer, or where it started, while the canvas went on to
 * show it where the pointer left it.
 */
const move = (id: string, x: number, y: number, dragging = true): NodeChange<DraftRfNode> => ({ type: 'position', id, position: { x, y }, dragging });
const NONE = new Map<string, readonly string[]>();
const nowhere = () => undefined;

describe('where a drag has put its shapes', () => {
  it('is the last frame asked for, whatever has been drawn', () => {
    const streamed: Streamed = new Map();
    const moving = new Set(['a']);
    for (let frame = 1; frame <= 15; frame += 1) streamPositions(streamed, [move('a', 410 - frame * 25, 41 - frame * 15)], moving, NONE, nowhere);
    // Nothing drawn yet: React Flow still has the shape where the drag began.
    const rendered = [{ id: 'a', position: { x: 410, y: 41 } }, { id: 'b', position: { x: 0, y: 0 } }];
    expect([...droppedPositions(rendered, moving, streamed)]).toEqual([['a', { x: 35, y: -184 }]]);
  });

  it('keeps what is known when the last frame only says the drag is over', () => {
    const streamed: Streamed = new Map();
    const moving = new Set(['a']);
    streamPositions(streamed, [move('a', 28, -184)], moving, NONE, nowhere);
    streamPositions(streamed, [{ type: 'position', id: 'a', dragging: false }], moving, NONE, nowhere);
    expect(streamed.get('a')).toEqual({ x: 28, y: -184 });
  });

  // React Flow ends a drag by repeating where the pointer was, with `dragging: false`. Snapping
  // only ever moves a frame of the drag, so that last change is the unsnapped place.
  it('keeps the snapped frame when the drag ends by repeating where the pointer was', () => {
    const streamed: Streamed = new Map();
    const moving = new Set(['a']);
    streamPositions(streamed, [move('a', 300, 304)], moving, NONE, nowhere);
    streamPositions(streamed, [move('a', 303, 301, false)], moving, NONE, nowhere);
    expect(streamed.get('a')).toEqual({ x: 300, y: 304 });
  });

  it('takes no frame for a shape the gesture is not moving', () => {
    const streamed: Streamed = new Map();
    streamPositions(streamed, [move('a', 10, 10), move('other', 99, 99)], new Set(['a']), NONE, nowhere);
    expect([...streamed.keys()]).toEqual(['a']);
  });

  it('carries what a dragged boundary holds by as much as the boundary has moved', () => {
    const streamed: Streamed = new Map();
    const committed = new Map([
      ['group', { x: 100, y: 100 }],
      ['inside', { x: 140, y: 160 }],
      ['deeper', { x: 180, y: 200 }],
    ]);
    const moving = new Set(['group', 'inside', 'deeper']);
    const swept = new Map([['group', ['inside', 'deeper']]]);
    streamPositions(streamed, [move('group', 130, 80)], moving, swept, (id) => committed.get(id));
    streamPositions(streamed, [move('group', 160, 60)], moving, swept, (id) => committed.get(id));
    expect(streamed.get('inside')).toEqual({ x: 200, y: 120 });
    expect(streamed.get('deeper')).toEqual({ x: 240, y: 160 });
    // Drawn two frames behind: the drop is still where the frames left everything.
    const rendered = [
      { id: 'group', position: { x: 100, y: 100 } },
      { id: 'inside', position: { x: 140, y: 160 } },
      { id: 'deeper', position: { x: 180, y: 200 } },
    ];
    expect(Object.fromEntries(droppedPositions(rendered, moving, streamed))).toEqual({
      group: { x: 160, y: 60 },
      inside: { x: 200, y: 120 },
      deeper: { x: 240, y: 160 },
    });
  });

  it('leaves a shape no frame moved where it is drawn', () => {
    const rendered = [{ id: 'a', position: { x: 5, y: 6 } }];
    expect([...droppedPositions(rendered, new Set(['a']), new Map())]).toEqual([['a', { x: 5, y: 6 }]]);
  });
});
