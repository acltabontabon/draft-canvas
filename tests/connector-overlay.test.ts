import { describe, expect, it, vi } from 'vitest';
import { connectorOverlayInput, connectorOverlayOf, gestureNear, shapesNear, type ConnectorRest } from '../src/canvas/connectorOverlay';
import { hitRing } from '../src/canvas/hitRings';

const rest = (overrides: Partial<ConnectorRest> = {}): ConnectorRest => ({
  key: 'k',
  edgeId: 'e1',
  doc: {},
  routing: 'straight',
  source: { x: 100, y: 100 },
  target: { x: 400, y: 100 },
  polyline: [{ x: 100, y: 100 }, { x: 400, y: 100 }],
  d: 'M100 100L400 100',
  anchor: { x: 230, y: 104, width: 40, height: 16 },
  labelSide: 'bottom',
  chips: [],
  bends: true,
  ends: [{ x: 0, y: 60, width: 100, height: 80 }, { x: 400, y: 60, width: 100, height: 80 }],
  nearby: [],
  ...overrides,
});

const frameAt = (zoom: number) => ({ zoom, toScreen: (p: { x: number; y: number }) => ({ x: p.x * zoom + 10, y: p.y * zoom + 20 }) });

describe('the connector’s part of the editor’s placement', () => {
  it('guards each end with the ring the canvas hit-tests, at any zoom', () => {
    for (const zoom of [0.25, 1, 3]) {
      const input = connectorOverlayInput(rest(), null, frameAt(zoom), zoom);
      const end = input.protected[0]!;
      expect(end.width).toBeCloseTo(hitRing('endpoint', zoom) * zoom + 12, 5);
      expect(end.x + end.width / 2).toBeCloseTo(100 * zoom + 10, 5);
    }
  });

  it('sizes the rings for the zoom the canvas last published, seen at the camera’s', () => {
    // The camera has zoomed to 2 but the rings are still sized for 1 (the variable lags it).
    const input = connectorOverlayInput(rest(), null, frameAt(2), 1);
    expect(input.protected[0]!.width).toBeCloseTo(hitRing('endpoint', 1) * 2 + 12, 5);
  });

  it('tries the side its words hang on first', () => {
    expect(connectorOverlayInput(rest({ labelSide: 'bottom' }), null, frameAt(1), 1).order[0]).toBe('below');
    expect(connectorOverlayInput(rest({ labelSide: 'top' }), null, frameAt(1), 1).order[0]).toBe('above');
    expect(connectorOverlayInput(rest({ labelSide: 'right' }), null, frameAt(1), 1).order[0]).toBe('right');
  });

  it('guards the bend handles the canvas draws, and none on a connector that shows none', () => {
    const shown = connectorOverlayInput(rest(), null, frameAt(1), 1).protected.length;
    const hidden = connectorOverlayInput(rest({ bends: false }), null, frameAt(1), 1).protected.length;
    expect(shown).toBeGreaterThan(hidden);
  });

  it('follows a drag: the dragged end goes with the pointer, and the shape it would land on is guarded', () => {
    const gesture = { edgeId: 'e1', kind: 'endpoint' as const, endpoint: 'target' as const, point: { x: 300, y: 300 }, drop: { x: 280, y: 280, width: 100, height: 60 } };
    const input = connectorOverlayInput(rest(), gesture, frameAt(1), 1);
    const at = (x: number, y: number) => input.protected.some((box) => x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height);
    expect(at(110, 120)).toBe(true); // the end that stays
    expect(at(410, 120)).toBe(false); // the end being dragged, from where it was
    expect(at(310, 320)).toBe(true); // the pointer
    expect(at(370, 330)).toBe(true); // the shape under it
  });

  it('ignores another connector’s drag', () => {
    const gesture = { edgeId: 'other', kind: 'endpoint' as const, endpoint: 'target' as const, point: { x: 300, y: 300 } };
    expect(connectorOverlayInput(rest(), gesture, frameAt(1), 1).protected).toEqual(connectorOverlayInput(rest(), null, frameAt(1), 1).protected);
  });

  it('knows when a drag comes near the editor', () => {
    const footprint = { x: 200, y: 200, width: 300, height: 200 };
    const near = { edgeId: 'e1', kind: 'bend' as const, point: { x: 170, y: 190 } };
    const far = { edgeId: 'e1', kind: 'bend' as const, point: { x: 50, y: 50 } };
    expect(gestureNear(near, frameAt(1), footprint, 1)).toBe(true);
    expect(gestureNear(far, frameAt(1), footprint, 1)).toBe(false);
  });
});

describe('the connector overlay store', () => {
  it('tells its listeners only when something changed', () => {
    const store = connectorOverlayOf({});
    const listener = vi.fn();
    store.subscribe(listener);
    const first = rest();
    store.publish(first);
    store.publish({ ...first, polyline: [...first.polyline] });
    expect(listener).toHaveBeenCalledTimes(1);
    store.publish({ ...first, key: 'moved' });
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('keeps one store per canvas', () => {
    const a = {};
    expect(connectorOverlayOf(a)).toBe(connectorOverlayOf(a));
    expect(connectorOverlayOf(a)).not.toBe(connectorOverlayOf({}));
  });

  it('forgets a snapshot or a drag only for its own connector', () => {
    const store = connectorOverlayOf({});
    store.publish(rest());
    store.clear('someone-else');
    expect(store.rest()?.edgeId).toBe('e1');
    store.clear('e1');
    expect(store.rest()).toBeNull();
    store.setGesture({ edgeId: 'e1', kind: 'bend', point: { x: 0, y: 0 } });
    store.endGesture('someone-else');
    expect(store.gesture()).not.toBeNull();
    store.endGesture('e1');
    expect(store.gesture()).toBeNull();
  });
});

describe('shapes near the editor', () => {
  it('finds the shapes in a region from a grid, leaving boundaries out', () => {
    const nodes = [
      { x: 0, y: 0, width: 100, height: 60 },
      { x: 2000, y: 2000, width: 100, height: 60 },
      { x: 50, y: 50, width: 900, height: 900, type: 'group' },
    ];
    const found = shapesNear(nodes, { x: -10, y: -10, width: 300, height: 300 });
    expect(found).toEqual([{ x: 0, y: 0, width: 100, height: 60 }]);
  });
});
