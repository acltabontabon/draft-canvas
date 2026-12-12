import { describe, expect, it } from 'vitest';
import { getViewportForBounds } from '@xyflow/system';
import { LANDING_MAX_ZOOM } from '../src/camera/view';
import { cameraEntering, cameraLeaving, CHIP_CLEARANCE, DEPTH_MAX_ZOOM, fitCamera, landingCamera } from '../src/canvas/depthCamera';
import { SHEET_NAME_RISE, sheetOf } from '../src/canvas/roomSheet';
import { boundsOf } from '../src/document/geometry';
import { fitPadding } from '../src/lib/fitPadding';

/** Stepping between rooms: lands where Fit to view would, and sets off from the shape the move is about. */

const pane = { width: 1000, height: 700 };
const room = [
  { x: 2000, y: 1500, width: 160, height: 70 },
  { x: 2400, y: 1700, width: 172, height: 102 },
];
const onScreen = (camera: { x: number; y: number; zoom: number }, box: { x: number; y: number; width: number; height: number }) => ({
  x: box.x * camera.zoom + camera.x,
  y: box.y * camera.zoom + camera.y,
  width: box.width * camera.zoom,
  height: box.height * camera.zoom,
});

describe('depth camera', () => {
  it('lands with the room centred, the way Fit to view frames it', () => {
    const landing = fitCamera(room, pane)!;
    const bounds = onScreen(landing, { x: 2000, y: 1500, width: 572, height: 302 });
    expect(bounds.x + bounds.width / 2).toBeCloseTo(500);
    expect(bounds.y + bounds.height / 2).toBeCloseTo(350);
    expect(bounds.width).toBeLessThan(1000);
    expect(fitCamera([], pane)).toBeNull();
  });

  it('starts the room small inside the shape it belongs to', () => {
    const entrance = { x: 300, y: 200, width: 200, height: 100 };
    const start = cameraEntering(room, entrance)!;
    const bounds = onScreen(start, { x: 2000, y: 1500, width: 572, height: 302 });
    expect(bounds.x).toBeGreaterThan(entrance.x);
    expect(bounds.y).toBeGreaterThanOrEqual(entrance.y);
    expect(bounds.x + bounds.width).toBeLessThan(entrance.x + entrance.width);
    expect(bounds.x + bounds.width / 2).toBeCloseTo(400);
    expect(bounds.y + bounds.height / 2).toBeCloseTo(250);
  });

  it('starts the climb with the shape around where the room’s shapes were', () => {
    const owner = { x: 100, y: 100, width: 160, height: 70 };
    const content = { x: 140, y: 100, width: 720, height: 500 };
    const start = cameraLeaving(owner, content);
    const shape = onScreen(start, owner);
    expect(shape.x + shape.width / 2).toBeCloseTo(500);
    expect(shape.y + shape.height / 2).toBeCloseTo(350);
    // Just outside them, as they sat just inside it going in; past the zoom limit a fit stops at.
    expect(shape.x).toBeLessThan(content.x);
    expect(shape.x + shape.width).toBeGreaterThan(content.x + content.width);
    expect(shape.y).toBeLessThan(content.y);
    expect(shape.y + shape.height).toBeGreaterThan(content.y + content.height);
    expect(start.zoom).toBeGreaterThan(4);
  });
});

/**
 * A landing asked for in place of Fit to view: the view a room was left with, or the frame of what a
 * jump is going to. Used only while it still shows what it is for.
 */
describe('the landing asked for', () => {
  const shapes = [
    { id: 'orders', x: 2000, y: 1500, width: 160, height: 70 },
    { id: 'ledger', x: 2400, y: 1700, width: 172, height: 102 },
  ];
  const fit = fitCamera(shapes, pane)!;
  /** A camera at zoom 1 with `orders` 100 pixels in from the pane's top left. */
  const onOrders = { x: 100 - 2000, y: 100 - 1500, zoom: 1 };

  it('is Fit to view when nothing was asked for', () => {
    expect(landingCamera(shapes, pane)).toEqual(fit);
    expect(landingCamera(shapes, pane, null)).toEqual(fit);
  });

  it('replaces Fit to view, exactly, while it shows the shape come back out of', () => {
    expect(landingCamera(shapes, pane, { camera: onOrders, show: 'orders' })).toBe(onOrders);
  });

  it('gives way to Fit to view once the shape come back out of is off screen, moved or gone', () => {
    // Panned aside before leaving: the shape is nowhere in that view.
    expect(landingCamera(shapes, pane, { camera: { x: 5000, y: 5000, zoom: 1 }, show: 'orders' })).toEqual(fit);
    // The other shape is in view, but it is not the one the move is about.
    const onLedger = { x: 100 - 2400, y: 100 - 1700, zoom: 4 };
    expect(landingCamera(shapes, pane, { camera: onLedger, show: 'orders' })).toEqual(fit);
    // Moved since the view was kept.
    const moved = shapes.map((shape) => (shape.id === 'orders' ? { ...shape, x: -9000 } : shape));
    expect(landingCamera(moved, pane, { camera: onOrders, show: 'orders' })).toEqual(fitCamera(moved, pane));
    // Deleted since.
    expect(landingCamera(shapes.slice(1), pane, { camera: onOrders, show: 'orders' })).toEqual(fitCamera(shapes.slice(1), pane));
  });

  it('with no shape named, is kept while it shows any of the room', () => {
    const onLedger = { x: 300 - 2400, y: 300 - 1700, zoom: 1 };
    expect(landingCamera(shapes, pane, { camera: onLedger })).toBe(onLedger);
    expect(landingCamera(shapes, pane, { camera: { x: 5000, y: 5000, zoom: 1 } })).toEqual(fit);
  });

  it('does not count a sliver at the edge as showing a shape', () => {
    // Ten pixels of a 160-pixel shape, at the right edge of the pane.
    const sliver = { x: pane.width - 10 - 2000, y: 100 - 1500, zoom: 1 };
    expect(landingCamera(shapes.slice(0, 1), pane, { camera: sliver, show: 'orders' })).toEqual(fitCamera(shapes.slice(0, 1), pane));
    // Zoomed far out a whole shape is smaller than that, and all of it on screen still counts.
    const far = { x: 400 - 2000 * 0.1, y: 300 - 1500 * 0.1, zoom: 0.1 };
    expect(landingCamera(shapes, pane, { camera: far, show: 'orders' })).toBe(far);
  });

  it('is judged against the pane as it is now, not as it was when the view was kept', () => {
    // Kept in a wide window with the shape near its right edge; the window is narrower on return.
    const nearRight = { x: 1400 - 2000, y: 100 - 1500, zoom: 1 };
    expect(landingCamera(shapes, { width: 1800, height: 700 }, { camera: nearRight, show: 'orders' })).toBe(nearRight);
    expect(landingCamera(shapes, pane, { camera: nearRight, show: 'orders' })).toEqual(fit);
  });

  it('refuses a camera that is not one: not finite, or outside the canvas’s zoom limits', () => {
    expect(landingCamera(shapes, pane, { camera: { x: Number.NaN, y: 0, zoom: 1 } })).toEqual(fit);
    expect(landingCamera(shapes, pane, { camera: { ...onOrders, zoom: 40 }, show: 'orders' })).toEqual(fit);
    expect(landingCamera(shapes, pane, { camera: { ...onOrders, zoom: 0 }, show: 'orders' })).toEqual(fit);
  });

  it('works a landing that is a fit out again for the pane it lands in', () => {
    // Asked for by a surface whose own chrome changes height with the room (the shared reader's
    // heading gains a line inside a level): the camera it worked out is for a pane that is gone.
    const taller = { width: 1000, height: 760 };
    const tight = '8%' as const;
    const asked = { camera: fitCamera(shapes, taller, tight)!, refit: { padding: tight, closest: 4 } };
    expect(landingCamera(shapes, taller, asked)).toEqual(asked.camera);
    expect(landingCamera(shapes, pane, asked)).toEqual(fitCamera(shapes, pane, tight));
    expect(landingCamera(shapes, pane, asked)).not.toEqual(asked.camera);
    // A fit of some of the room's shapes, no closer than asked.
    const onOne = { camera: fitCamera(shapes.slice(1), taller, '65%', 1)!, refit: { padding: '65%' as const, closest: 1, ids: ['ledger'] } };
    expect(landingCamera(shapes, pane, onOne)).toEqual(fitCamera(shapes.slice(1), pane, '65%', 1));
    // None of them left: the camera asked for, if it still shows anything, as for any landing.
    expect(landingCamera(shapes.slice(0, 1), pane, { ...onOne, camera: onOrders })).toBe(onOrders);
  });

  it('has nothing to land on in an empty room or a pane with no size, like Fit to view', () => {
    expect(landingCamera([], pane, { camera: onOrders })).toBeNull();
    expect(landingCamera(shapes, { width: 0, height: 0 }, { camera: onOrders })).toBeNull();
  });
});

/**
 * A room landed by Fit is never made bigger than it is drawn. Fit to view has no upper limit short
 * of the canvas's own (400%): a room of three or four shapes landed at 133%, with its name tucked
 * under the Depth chip, and a room of one shape landed with that shape filling the window.
 */
describe('a landing never closer than drawn size', () => {
  const box = (id: string, x: number, y: number, width = 160, height = 84) => ({ id, x, y, width, height });
  /** What Fit to view (⇧1) itself chooses: the same arithmetic with the canvas's own limit. */
  const plainFit = (shapes: readonly { x: number; y: number; width: number; height: number }[]) =>
    getViewportForBounds(boundsOf(shapes)!, pane.width, pane.height, 0.1, DEPTH_MAX_ZOOM, fitPadding(0.2));
  const centreOf = (camera: { x: number; y: number; zoom: number }, shapes: readonly { x: number; y: number; width: number; height: number }[]) => {
    const shown = onScreen(camera, boundsOf(shapes)!);
    return { x: shown.x + shown.width / 2, y: shown.y + shown.height / 2 };
  };

  it('is named once: full size', () => {
    expect(LANDING_MAX_ZOOM).toBe(1);
  });

  it('shows a room of one shape at its drawn size, in the middle', () => {
    const one = [box('orders', 300, 200)];
    // Fit to view would fill the window with it.
    expect(plainFit(one).zoom).toBeGreaterThan(3);
    const landing = fitCamera(one, pane)!;
    expect(landing.zoom).toBe(1);
    expect(centreOf(landing, one).x).toBeCloseTo(500);
    expect(centreOf(landing, one).y).toBeCloseTo(350);
    expect(landingCamera(one, pane)).toEqual(landing);
  });

  it('shows a room of four shapes at its drawn size, in the middle', () => {
    const four = [box('checkout', 0, 0), box('client', 300, 0), box('provider', 560, -10, 172, 104), box('database', 20, 200, 120, 120)];
    expect(plainFit(four).zoom).toBeGreaterThan(1);
    const landing = fitCamera(four, pane)!;
    expect(landing.zoom).toBe(1);
    expect(centreOf(landing, four).x).toBeCloseTo(500);
    expect(centreOf(landing, four).y).toBeCloseTo(350);
  });

  it('still shrinks a room larger than the pane, exactly as Fit to view does', () => {
    const large = [box('a', 0, 0), box('b', 2400, 0), box('c', 1200, 1500), box('d', 3000, 1800)];
    const landing = fitCamera(large, pane)!;
    expect(landing.zoom).toBeLessThan(1);
    expect(landing).toEqual(plainFit(large));
    expect(landingCamera(large, pane)).toEqual(plainFit(large));
  });

  it('is plain Fit to view, to the pixel, wherever the cap does not bind', () => {
    // A room that fits at just under full size, and one at just over.
    const under = [box('a', 0, 0), box('b', 700, 250)];
    expect(plainFit(under).zoom).toBeLessThan(1);
    expect(fitCamera(under, pane)).toEqual(plainFit(under));
    const over = [box('a', 0, 0), box('b', 600, 230)];
    expect(plainFit(over).zoom).toBeGreaterThan(1);
    expect(fitCamera(over, pane)!.zoom).toBe(1);
    // Asked for by name, the canvas's own limit gives Fit to view back.
    expect(fitCamera(over, pane, fitPadding(0.2), DEPTH_MAX_ZOOM)).toEqual(plainFit(over));
  });

  it('caps the fit a landing falls back to, and the fit a landing is worked out again as', () => {
    const one = [box('orders', 300, 200)];
    const capped = fitCamera(one, pane)!;
    // A view that no longer shows anything: Fit, at drawn size.
    expect(landingCamera(one, pane, { camera: { x: 9000, y: 9000, zoom: 1 } })).toEqual(capped);
    // A surface that fits to its own taste and asks for a closer limit is held to this one too.
    const tight = fitPadding(0.08);
    const refitted = landingCamera(one, pane, { camera: capped, refit: { padding: tight, closest: 4 } })!;
    expect(refitted.zoom).toBe(1);
    expect(refitted).toEqual(getViewportForBounds(boundsOf(one)!, pane.width, pane.height, 0.1, 1, tight));
  });

  it('leaves a view that was asked for and still shows its shape as it is, whatever its zoom', () => {
    const one = [box('orders', 300, 200)];
    const close = { x: 100 - 300 * 2.5, y: 100 - 200 * 2.5, zoom: 2.5 };
    expect(landingCamera(one, pane, { camera: close, show: 'orders' })).toBe(close);
    expect(landingCamera(one, pane, { camera: close })).toBe(close);
  });
});

/**
 * A room is a sheet with its name written above its top left corner (`RoomFrame`), and the Depth
 * chip sits over the top left of the pane. Fit to view frames the shapes and knows nothing of
 * either: a room about as tall as the pane landed with its name under the chip, or cut off by the
 * top of the pane. A room's landing keeps its name below the chip.
 */
describe('a room lands with its name clear of the Depth chip', () => {
  const box = (id: string, x: number, y: number, width = 160, height = 84) => ({ id, x, y, width, height });
  const nameTop = (camera: { x: number; y: number; zoom: number }, shapes: readonly { x: number; y: number; width: number; height: number }[]) => {
    const sheet = sheetOf(boundsOf(shapes)!);
    return (sheet.y - SHEET_NAME_RISE) * camera.zoom + camera.y;
  };
  const bottomOf = (camera: { x: number; y: number; zoom: number }, shapes: readonly { x: number; y: number; width: number; height: number }[]) => {
    const bounds = boundsOf(shapes)!;
    return (bounds.y + bounds.height) * camera.zoom + camera.y;
  };

  for (const size of [
    { width: 1280, height: 717 },
    { width: 1024, height: 637 },
  ]) {
    it(`a small room and a wide one land exactly where the fit puts them (${size.width}×${size.height})`, () => {
      // Already clear: nothing is moved for the sake of a name that is not under anything.
      const one = [box('orders', 300, 200)];
      expect(landingCamera(one, size, null, true)).toEqual(fitCamera(one, size));
      const wide = [box('a', 0, 0), box('b', 2600, 60)];
      expect(landingCamera(wide, size, null, true)).toEqual(fitCamera(wide, size));
      expect(nameTop(landingCamera(wide, size, null, true)!, wide)).toBeGreaterThanOrEqual(CHIP_CLEARANCE);
    });

    it(`a room about as tall as the pane lands lower, or a little smaller, with its name below the chip (${size.width}×${size.height})`, () => {
      const tall = [box('a', 0, 0), box('b', 300, 480), box('c', 700, 240)];
      const plain = fitCamera(tall, size)!;
      // Where the fit alone would put the name: above the chip's bottom edge.
      expect(nameTop(plain, tall)).toBeLessThan(CHIP_CLEARANCE);
      const landing = landingCamera(tall, size, null, true)!;
      expect(nameTop(landing, tall)).toBeGreaterThanOrEqual(CHIP_CLEARANCE - 0.001);
      expect(landing.zoom).toBeLessThanOrEqual(plain.zoom);
      // Still all on screen, with the air the fit leaves under it, and in the middle across.
      expect(bottomOf(landing, tall)).toBeLessThanOrEqual(size.height - (size.height * parseFloat(fitPadding(0.2))) / 100 + 0.001);
      const bounds = boundsOf(tall)!;
      expect((bounds.x + bounds.width / 2) * landing.zoom + landing.x).toBeCloseTo(size.width / 2);
    });
  }

  it('slides down without shrinking while there is room under the shapes', () => {
    // A short window: the name of a one-shape room would be under the chip at full size.
    const short = { width: 1024, height: 500 };
    const one = [box('orders', 300, 200)];
    const plain = fitCamera(one, short)!;
    expect(nameTop(plain, one)).toBeLessThan(CHIP_CLEARANCE);
    const landing = landingCamera(one, short, null, true)!;
    expect(landing.zoom).toBe(1);
    expect(landing.x).toBe(plain.x);
    expect(nameTop(landing, one)).toBeCloseTo(CHIP_CLEARANCE);
  });

  it('only for a room: the top level has no sheet and no name, and lands as the fit says', () => {
    const tall = [box('a', 0, 0), box('b', 300, 480), box('c', 700, 240)];
    expect(landingCamera(tall, pane)).toEqual(fitCamera(tall, pane));
  });

  it('never moves a view that was asked for', () => {
    const tall = [box('a', 0, 0), box('b', 300, 480)];
    const asked = { x: 10, y: -400, zoom: 1.5 };
    expect(landingCamera(tall, pane, { camera: asked }, true)).toBe(asked);
  });
});
