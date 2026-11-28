import { describe, expect, it } from 'vitest';
import {
  EMPTY_PLACES,
  PLACES_LIMIT,
  canGoBack,
  canGoForward,
  currentStop,
  holdsJump,
  keeping,
  lastAt,
  peekStop,
  standingAt,
  step,
  stepBackFrom,
  travel,
  withoutStop,
  type Stop,
  type StopKind,
} from '../../src/depth/history';

const stop = (label: string, path: string[] = [], camera = { x: 0, y: 0, zoom: 1 }, focusId?: string, kind: StopKind = 'jump'): Stop => ({ path, camera, kind, label, ...(focusId ? { focusId } : {}) });
const room = (label: string, path: string[] = [], camera = { x: 0, y: 0, zoom: 1 }): Stop => stop(label, path, camera, undefined, 'room');

describe('the history of where you have been', () => {
  it('goes back to where a junction was followed from, and forward again', () => {
    const here = stop('Initiation', [], { x: 1, y: 2, zoom: 0.8 }, 'a1');
    const there = stop('Execution', [], { x: -900, y: -40, zoom: 1 }, 'a2');
    const places = travel(EMPTY_PLACES, 'doc', here, there);
    expect(places.stops).toEqual([here, there]);
    expect(canGoBack(places, 'doc')).toBe(true);
    expect(canGoForward(places, 'doc')).toBe(false);
    expect(peekStop(places, 'doc', -1)).toEqual(here);

    const wandered = { path: [] as string[], camera: { x: -950, y: 10, zoom: 1.4 } };
    const back = step(places, 'doc', -1, wandered)!;
    expect(back.stop).toEqual(here);
    expect(canGoForward(back.places, 'doc')).toBe(true);
    // Forward returns to exactly where the camera was when Back was pressed.
    const forward = step(back.places, 'doc', 1, { path: [], camera: here.camera })!;
    expect(forward.stop.camera).toEqual(wandered.camera);
    expect(forward.stop.focusId).toBe('a2');
    expect(step(forward.places, 'doc', 1, wandered)).toBeNull();
    expect(step(back.places, 'doc', -1, wandered)).toBeNull();
  });

  it('drops what was ahead when a new journey starts from the middle', () => {
    const a = stop('A');
    const b = stop('B');
    const c = stop('C');
    const d = stop('D');
    const two = travel(travel(EMPTY_PLACES, 'doc', a, b), 'doc', b, c);
    expect(two.stops.map((entry) => entry.label)).toEqual(['A', 'B', 'C']);
    const back = step(two, 'doc', -1, { path: [], camera: c.camera })!;
    const branched = travel(back.places, 'doc', b, d);
    expect(branched.stops.map((entry) => entry.label)).toEqual(['A', 'B', 'D']);
    expect(canGoForward(branched, 'doc')).toBe(false);
  });

  it('remembers a place wandered to in another room as its own stop', () => {
    const top = stop('Top', []);
    const inside = stop('Inside', ['orders']);
    const first = travel(EMPTY_PLACES, 'doc', top, inside);
    // Left that room by hand, then followed a junction from the top level.
    const next = travel(first, 'doc', stop('Top again', []), stop('Elsewhere', []));
    expect(next.stops.map((entry) => entry.label)).toEqual(['Top', 'Inside', 'Top again', 'Elsewhere']);
    // Stepping back from a different room does not write this room's camera onto that stop.
    const back = step(next, 'doc', -1, { path: ['orders'], camera: { x: 9, y: 9, zoom: 9 } })!;
    expect(back.places.stops[3]!.camera).toEqual({ x: 0, y: 0, zoom: 1 });
  });

  it('is bounded, forgetting the oldest places first', () => {
    let places = EMPTY_PLACES;
    for (let i = 0; i < PLACES_LIMIT * 3; i += 1) places = travel(places, 'doc', stop(`from ${i}`), stop(`to ${i}`));
    expect(places.stops).toHaveLength(PLACES_LIMIT);
    expect(places.index).toBe(PLACES_LIMIT - 1);
    expect(places.stops[PLACES_LIMIT - 1]!.label).toBe(`to ${PLACES_LIMIT * 3 - 1}`);
  });

  it('belongs to one diagram: another diagram starts with none, and never reads this one’s', () => {
    const places = travel(EMPTY_PLACES, 'doc', stop('A'), stop('B'));
    expect(canGoBack(places, 'other')).toBe(false);
    expect(peekStop(places, 'other', -1)).toBeUndefined();
    expect(step(places, 'other', -1, { path: [], camera: { x: 0, y: 0, zoom: 1 } })).toBeNull();
    const fresh = travel(places, 'other', stop('X'), stop('Y'));
    expect(fresh.documentId).toBe('other');
    expect(fresh.stops.map((entry) => entry.label)).toEqual(['X', 'Y']);
  });

  it('forgets a place that is gone and still knows where you are', () => {
    const a = stop('A');
    const b = stop('B', ['deleted']);
    const c = stop('C');
    const places = travel(travel(EMPTY_PLACES, 'doc', a, b), 'doc', b, c);
    const without = withoutStop(places, places.stops[1]!);
    expect(without.stops.map((entry) => entry.label)).toEqual(['A', 'C']);
    expect(without.stops[without.index]!.label).toBe('C');
    expect(withoutStop(without, b)).toBe(without);
    expect(withoutStop(travel(EMPTY_PLACES, 'doc', a, c), a).index).toBe(0);
  });
});

describe('rooms and jumps on one history', () => {
  it('asks for controls only once there has been a jump', () => {
    // Into a shape and back out: a history, and nothing to show for it.
    const inAndOut = travel(travel(EMPTY_PLACES, 'doc', room('the top level'), room('inside Orders', ['orders'])), 'doc', room('inside Orders', ['orders']), room('the top level'));
    expect(inAndOut.stops.map((entry) => entry.kind)).toEqual(['room', 'room', 'room']);
    expect(canGoBack(inAndOut, 'doc')).toBe(true);
    expect(holdsJump(inAndOut, 'doc')).toBe(false);
    // One journey that ⌘↑ alone would not undo, and the way back is offered.
    const jumped = travel(inAndOut, 'doc', stop('Where you were'), stop('Validator · inside Orders', ['orders'], undefined, 'validator'));
    expect(holdsJump(jumped, 'doc')).toBe(true);
    expect(holdsJump(jumped, 'other')).toBe(false);
    expect(holdsJump(EMPTY_PLACES, 'doc')).toBe(false);
  });

  it('goes back and forward through rooms and jumps alike', () => {
    const top = room('the top level', [], { x: 5, y: 6, zoom: 0.7 });
    const inside = room('inside Orders', ['orders']);
    const far = stop('A · Payment Execution', [], { x: -900, y: 0, zoom: 1 }, 'a2');
    const places = travel(travel(EMPTY_PLACES, 'doc', top, inside), 'doc', stop('Where you were', ['orders']), far);
    expect(places.stops.map((entry) => entry.kind)).toEqual(['room', 'jump', 'jump']);
    const back = step(places, 'doc', -1, { path: [], camera: far.camera })!;
    expect(back.stop.path).toEqual(['orders']);
    const again = step(back.places, 'doc', -1, { path: ['orders'], camera: { x: 1, y: 1, zoom: 1 } })!;
    expect(again.stop).toEqual(top);
    expect(step(again.places, 'doc', -1, { path: [], camera: top.camera })).toBeNull();
  });

  it('remembers the view a room was last left with, looking back from where you are', () => {
    const top = room('the top level', [], { x: 40, y: -20, zoom: 0.8 });
    const orders = room('inside Orders', ['orders'], { x: 3, y: 3, zoom: 1.2 });
    const deeper = room('inside Validator', ['orders', 'validator']);
    const places = travel(travel(EMPTY_PLACES, 'doc', top, orders), 'doc', orders, deeper);
    expect(lastAt(places, 'doc', ['orders'])).toEqual(orders);
    expect(lastAt(places, 'doc', [])).toEqual(top);
    expect(lastAt(places, 'doc', ['billing'])).toBeUndefined();
    expect(lastAt(places, 'other', [])).toBeUndefined();
    // The nearest time, not the first: back at the top with another camera, that is the one kept.
    const later = travel(places, 'doc', deeper, room('the top level', [], { x: 900, y: 0, zoom: 1 }));
    const inAgain = travel(later, 'doc', room('the top level', [], { x: 77, y: 0, zoom: 1 }), room('inside Orders', ['orders']));
    expect(lastAt(inAgain, 'doc', [])!.camera).toEqual({ x: 77, y: 0, zoom: 1 });
    // Never a place ahead: that is somewhere you went back from.
    const back = step(inAgain, 'doc', -1, { path: ['orders'], camera: { x: 0, y: 0, zoom: 1 } })!;
    expect(lastAt(back.places, 'doc', ['orders'])).toEqual(orders);
  });

  it('knows the place you are at, in this diagram only', () => {
    const places = travel(EMPTY_PLACES, 'doc', stop('A'), stop('B', [], undefined, 'b'));
    expect(currentStop(places, 'doc')!.focusId).toBe('b');
    expect(currentStop(places, 'other')).toBeUndefined();
    expect(currentStop(EMPTY_PLACES, 'doc')).toBeUndefined();
  });
});

describe('what a place keeps when it is left', () => {
  it('stays the jump it was when it is stepped in from', () => {
    const arrived = travel(EMPTY_PLACES, 'doc', stop('Where you were'), stop('Orders · inside Shop', ['shop'], undefined, 'orders'));
    const steppedIn = travel(arrived, 'doc', room('inside Shop', ['shop'], { x: 9, y: 9, zoom: 1 }), room('inside Orders', ['shop', 'orders']));
    // The camera is the one it was left with; what it was about has not changed.
    expect(steppedIn.stops[1]).toEqual({ path: ['shop'], camera: { x: 9, y: 9, zoom: 1 }, kind: 'jump', focusId: 'orders', label: 'Orders · inside Shop' });
    expect(holdsJump(steppedIn, 'doc')).toBe(true);
  });

  it('keeps a jump with no shape of its own a jump, under its own name', () => {
    const arrived = travel(EMPTY_PLACES, 'doc', room('the top level'), stop('inside Billing', ['billing']));
    const left = travel(arrived, 'doc', room('inside Billing', ['billing']), room('the top level'));
    expect(left.stops.map((entry) => [entry.kind, entry.label])).toEqual([
      ['room', 'the top level'],
      ['jump', 'inside Billing'],
      ['room', 'the top level'],
    ]);
  });

  it('takes the shape a leaving names for itself: a Junction followed from where another was arrived at', () => {
    const arrived = travel(EMPTY_PLACES, 'doc', stop('A', [], undefined, 'a1'), stop('A · Payment Execution', [], undefined, 'a2'));
    const on = travel(arrived, 'doc', stop('B · Payment Execution', [], undefined, 'b1'), stop('B', [], undefined, 'b2'));
    expect(on.stops.map((entry) => entry.focusId)).toEqual(['a1', 'b1', 'b2']);
    expect(on.stops[1]!.label).toBe('B · Payment Execution');
  });

  it('leaves a room a room', () => {
    const inAndOn = travel(travel(EMPTY_PLACES, 'doc', room('the top level'), room('inside Shop', ['shop'])), 'doc', stop('Where you were', ['shop']), stop('Ledger', ['billing'], undefined, 'ledger'));
    expect(inAndOn.stops[1]).toMatchObject({ kind: 'jump', label: 'Where you were' });
  });
});

describe('a history that has lost track of where you are', () => {
  const top = room('the top level', [], { x: 1, y: 1, zoom: 1 });
  const shop = room('inside Shop', ['shop']);
  const places = travel(travel(EMPTY_PLACES, 'doc', top, shop), 'doc', shop, room('the top level', [], { x: 2, y: 2, zoom: 1 }));

  it('says where you are standing only when that is where it thinks you are', () => {
    expect(standingAt(places, 'doc', [])).toBe(places.stops[2]);
    expect(standingAt(places, 'doc', ['billing'])).toBeUndefined();
    expect(standingAt(places, 'other', [])).toBeUndefined();
    expect(standingAt(EMPTY_PLACES, 'doc', [])).toBeUndefined();
  });

  it('goes back to the place it last knew, and writes where you were taken after it', () => {
    const taken = room('inside Billing', ['billing'], { x: 7, y: 7, zoom: 2 });
    const back = stepBackFrom(places, 'doc', taken)!;
    expect(back.stop).toBe(places.stops[2]);
    expect(back.places.index).toBe(2);
    expect(back.places.stops.map((entry) => entry.label)).toEqual(['the top level', 'inside Shop', 'the top level', 'inside Billing']);
    expect(peekStop(back.places, 'doc', 1)).toBe(taken);
    expect(stepBackFrom(EMPTY_PLACES, 'doc', taken)).toBeNull();
    expect(stepBackFrom(places, 'other', taken)).toBeNull();
  });

  it('drops what was ahead, as any new place does', () => {
    const behind = step(places, 'doc', -1, { path: [], camera: { x: 2, y: 2, zoom: 1 } })!.places;
    const back = stepBackFrom(behind, 'doc', room('inside Billing', ['billing']))!;
    expect(back.places.stops.map((entry) => entry.label)).toEqual(['the top level', 'inside Shop', 'inside Billing']);
  });
});

describe('forgetting where you have been', () => {
  const a = stop('A');
  const b = stop('B', ['shop']);
  const c = stop('C', ['billing']);
  const places = travel(travel(EMPTY_PLACES, 'doc', a, b), 'doc', b, c);

  it('keeps the places asked for and the one you are at, and still knows where you are', () => {
    const kept = keeping(places, (entry) => entry === a);
    expect(kept.stops).toEqual([a, c]);
    expect(kept.index).toBe(1);
    expect(canGoBack(kept, 'doc')).toBe(true);
  });

  it('forgets everything when nothing is asked for', () => {
    expect(keeping(places, () => false)).toBe(EMPTY_PLACES);
    expect(keeping(EMPTY_PLACES, () => true)).toBe(EMPTY_PLACES);
  });
});
