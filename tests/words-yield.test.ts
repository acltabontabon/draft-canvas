import { describe, expect, it } from 'vitest';
import { HANDLE_REACH_MAX, wordsYield, wordsYieldStyle } from '../src/canvas/wordsYield';

/**
 * A connector's words are drawn above every shape and take the pointer. Where they lie within a
 * handle's reach of a shape their connector joins, they give way, or the handle under them can
 * be neither hovered nor pressed (`canvas/wordsYield.ts`).
 */

const orders = { x: 300, y: 300, width: 170, height: 64 };
const events = { x: 590, y: 300, width: 170, height: 64 };

describe('where a connector’s words give way to handles', () => {
  it('measures the gap to each shape the words sit beside', () => {
    // "sends command", fitted to the 120 units between two shapes side by side: it starts on the
    // edge of one and stops short of the other.
    const caption = { x: 470, y: 309, width: 92, height: 16 };
    expect(wordsYield(caption, [orders, events])).toEqual({ left: 0, right: 28 });
    // Hung under a line between a shape and the one below it.
    const billing = { x: 300, y: 460, width: 170, height: 64 };
    expect(wordsYield({ x: 392, y: 370, width: 60, height: 16 }, [orders, billing])).toEqual({ top: 6 });
    // 74 units from the shape below: further than any handle reaches.
    expect(74).toBeGreaterThan(HANDLE_REACH_MAX);
  });

  it('is nothing for words out of every handle’s reach', () => {
    expect(wordsYield({ x: 560, y: 309, width: 60, height: 16 }, [orders, { ...events, x: 800 }])).toBeNull();
    // Level with neither shape's sides: no handle faces them.
    expect(wordsYield({ x: 480, y: 200, width: 60, height: 16 }, [orders, events])).toBeNull();
    expect(wordsYield({ x: 0, y: 0, width: 60, height: 16 }, [undefined, null])).toBeNull();
  });

  it('keeps the nearer of two shapes on the same side, and overlaps as a gap below nothing', () => {
    const near = { x: 100, y: 300, width: 100, height: 64 };
    const nearer = { x: 100, y: 300, width: 112, height: 64 };
    expect(wordsYield({ x: 208, y: 320, width: 50, height: 16 }, [near, nearer])).toEqual({ left: -4 });
  });

  it('leaves words inside a shape alone: a boundary’s handles are on its frame', () => {
    const boundary = { x: 0, y: 0, width: 900, height: 600 };
    expect(wordsYield({ x: 400, y: 280, width: 80, height: 16 }, [boundary, null])).toBeNull();
  });

  it('hands the stylesheet one number a side', () => {
    expect(wordsYieldStyle(null)).toBeUndefined();
    expect(wordsYieldStyle({ left: 0.26, right: 27.96 })).toEqual({ '--dc-yield-left': 0.3, '--dc-yield-right': 28 });
  });
});
