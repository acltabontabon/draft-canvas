import { describe, expect, it } from 'vitest';
import { cameraEntering, cameraLeaving, fitCamera, landingCamera } from '../src/canvas/depthCamera';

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
