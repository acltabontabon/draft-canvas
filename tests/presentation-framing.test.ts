import { describe, expect, it } from 'vitest';
import {
  composeStep,
  coveredBy,
  ESTABLISH_LEAST_ZOOM,
  establishingBox,
  establishingMaxZoom,
  fitFrame,
  frameEstablishing,
  frameManualStep,
  frameOverview,
  frameStep,
  NARROWEST_VIEW_BESIDE,
  OVERVIEW_MAX_ZOOM,
  READABLE_ZOOM,
  screenRectOf,
  shownRect,
  STEP_MAX_ZOOM,
} from '../src/presentation/framing';

/**
 * The directed camera: stay when the interaction already reads, slide the least that brings it
 * in, and only recompose when it has to — never closer than two shapes filling the screen, as wide
 * as a long handoff needs.
 */
const view = { width: 1200, height: 800 };
const insets = { top: 56, right: 40, bottom: 120, left: 40 };

describe('frameStep', () => {
  it('holds still when the interaction already sits comfortably on screen', () => {
    const camera = { x: 100, y: 100, zoom: 1 };
    const box = { x: 200, y: 150, width: 400, height: 200 };
    expect(frameStep(box, camera, view, insets)).toEqual({ camera, kind: 'stay' });
  });

  it('slides the least that brings a step just off the edge back in, keeping the zoom', () => {
    const camera = { x: 0, y: 0, zoom: 1 };
    // Right edge at 1250 — 90px past the safe area's right margin (1160 − 28).
    const box = { x: 850, y: 300, width: 400, height: 100 };
    const frame = frameStep(box, camera, view, insets);
    expect(frame.kind).toBe('nudge');
    expect(frame.camera.zoom).toBe(1);
    expect(frame.camera.y).toBe(0);
    expect(frame.camera.x).toBeCloseTo(1160 - 28 - 1250);
    // …and it now reads as comfortably visible, so a second press would hold still.
    expect(frameStep(box, frame.camera, view, insets).kind).toBe('stay');
  });

  it('cuts to a new composition rather than panning across the whole canvas', () => {
    const camera = { x: 0, y: 0, zoom: 1 };
    const box = { x: 3000, y: 2400, width: 400, height: 100 };
    const frame = frameStep(box, camera, view, insets);
    expect(frame.kind).toBe('fit');
    const rect = screenRectOf(box, frame.camera);
    // Centred in the safe area, at the zoom the audience already had (close enough to ideal).
    expect(rect.x + rect.width / 2).toBeCloseTo(insets.left + (view.width - insets.left - insets.right) / 2);
    expect(rect.y + rect.height / 2).toBeCloseTo(insets.top + (view.height - insets.top - insets.bottom) / 2);
  });

  it('never zooms closer than the step limit on two adjacent shapes', () => {
    const camera = { x: 0, y: 0, zoom: 0.2 };
    const box = { x: 100, y: 100, width: 180, height: 60 };
    const frame = frameStep(box, camera, view, insets);
    expect(frame.kind).toBe('fit');
    expect(frame.camera.zoom).toBe(STEP_MAX_ZOOM);
  });

  it('goes as wide as a long handoff needs', () => {
    const camera = { x: 0, y: 0, zoom: 1 };
    const box = { x: 0, y: 0, width: 4000, height: 300 };
    const frame = frameStep(box, camera, view, insets);
    expect(frame.kind).toBe('fit');
    const rect = screenRectOf(box, frame.camera);
    expect(rect.width).toBeLessThanOrEqual(view.width - insets.left - insets.right);
    expect(frame.camera.zoom).toBeLessThan(0.3);
  });

  it('reframes a step that is on screen but too small to read', () => {
    const camera = { x: 300, y: 200, zoom: 0.3 };
    const box = { x: 100, y: 100, width: 400, height: 200 };
    const frame = frameStep(box, camera, view, insets);
    expect(frame.kind).toBe('fit');
    expect(frame.camera.zoom).toBeGreaterThan(0.3);
  });

  it('answers stay against a view that has not been measured yet', () => {
    const camera = { x: 0, y: 0, zoom: 1 };
    expect(frameStep({ x: 0, y: 0, width: 100, height: 100 }, camera, { width: 0, height: 0 }, insets).kind).toBe('stay');
  });
});

/**
 * Looking ahead: a camera that has to recompose anyway takes the next step into the frame, so the
 * story's next move is already on screen when it is told and the camera holds still for it. Two
 * steps a screen apart used to be two cuts, each to a frame with the next one just out of it.
 */
describe('frameStep, with the step after', () => {
  const camera = { x: 0, y: 0, zoom: 1 };
  const box = { x: 3000, y: 2400, width: 400, height: 100 };

  it('composes a step with the one after it, and then holds still for that one', () => {
    const ahead = { x: 3520, y: 2600, width: 400, height: 100 };
    const frame = frameStep(box, camera, view, insets, ahead);
    expect(frame.kind).toBe('fit');
    // Both are inside the safe area…
    for (const subject of [box, ahead]) {
      const rect = screenRectOf(subject, frame.camera);
      expect(rect.x).toBeGreaterThanOrEqual(insets.left);
      expect(rect.x + rect.width).toBeLessThanOrEqual(view.width - insets.right);
      expect(rect.y).toBeGreaterThanOrEqual(insets.top);
      expect(rect.y + rect.height).toBeLessThanOrEqual(view.height - insets.bottom);
    }
    // …at a zoom names still read at, so the next press moves nothing.
    expect(frame.camera.zoom).toBeGreaterThanOrEqual(READABLE_ZOOM);
    expect(frameStep(ahead, frame.camera, view, insets).kind).toBe('stay');
  });

  it('frames the step alone when the two cannot be read together', () => {
    const far = { x: 9000, y: 2400, width: 400, height: 100 };
    expect(frameStep(box, camera, view, insets, far)).toEqual(frameStep(box, camera, view, insets));
  });

  it('never moves a camera that already shows the step, for the sake of the next', () => {
    const seen = { x: 200, y: 150, width: 400, height: 200 };
    const offScreen = { x: 1500, y: 150, width: 400, height: 200 };
    expect(frameStep(seen, camera, view, insets, offScreen)).toEqual({ camera, kind: 'stay' });
    // A slide stays the least slide: the same one it would be with nothing after.
    const edge = { x: 850, y: 300, width: 400, height: 100 };
    expect(frameStep(edge, camera, view, insets, offScreen)).toEqual(frameStep(edge, camera, view, insets));
    expect(frameStep(edge, camera, view, insets, offScreen).kind).toBe('nudge');
  });

  it('is told nothing by a step after that is nowhere', () => {
    expect(frameStep(box, camera, view, insets, null)).toEqual(frameStep(box, camera, view, insets));
  });
});

describe('composeStep', () => {
  it('is the frame a step gets from nothing — centred, never closer than the step limit', () => {
    const box = { x: 100, y: 100, width: 400, height: 200 };
    const fresh = composeStep(box, view, insets);
    expect(fresh.zoom).toBe(STEP_MAX_ZOOM);
    const rect = screenRectOf(box, fresh);
    expect(rect.x + rect.width / 2).toBeCloseTo(insets.left + (view.width - insets.left - insets.right) / 2);
    // Re-centre lands here even when the camera it replaces already showed the step well enough.
    expect(frameStep(box, fresh, view, insets).kind).toBe('stay');
    expect(frameStep(box, { x: fresh.x + 60, y: fresh.y + 60, zoom: fresh.zoom }, view, insets).kind).toBe('stay');
  });
});

describe('frameOverview', () => {
  it('fits the whole flow in the safe area, never closer than the overview limit', () => {
    const box = { x: 0, y: 0, width: 300, height: 120 };
    const camera = frameOverview(box, view, insets);
    expect(camera.zoom).toBe(OVERVIEW_MAX_ZOOM);
    const rect = screenRectOf(box, camera);
    expect(rect.x + rect.width / 2).toBeCloseTo(insets.left + (view.width - insets.left - insets.right) / 2);
  });

  it('zooms out for a large flow', () => {
    const box = { x: -1000, y: -500, width: 5000, height: 2000 };
    const camera = frameOverview(box, view, insets);
    const rect = screenRectOf(box, camera);
    expect(rect.x).toBeGreaterThanOrEqual(insets.left);
    expect(rect.y).toBeGreaterThanOrEqual(insets.top);
    expect(rect.x + rect.width).toBeLessThanOrEqual(view.width - insets.right);
    expect(rect.y + rect.height).toBeLessThanOrEqual(view.height - insets.bottom);
  });
});

describe('frameEstablishing: what a presentation opens on and returns to', () => {
  /** The presentation's own chrome: the same room taken either side. */
  const chrome = { top: 64, right: 40, bottom: 128, left: 40 };
  const windows = {
    laptop: { width: 1366, height: 768 },
    desktop: { width: 1920, height: 1080 },
    projector: { width: 3840, height: 2160 },
    'narrow and tall': { width: 480, height: 900 },
    'short and wide': { width: 1600, height: 500 },
  };
  const diagram = { x: -200, y: 100, width: 2400, height: 1300 };
  const safeOf = (window: { width: number; height: number }) => ({
    x: chrome.left,
    y: chrome.top,
    width: window.width - chrome.left - chrome.right,
    height: window.height - chrome.top - chrome.bottom,
  });

  for (const [name, window] of Object.entries(windows)) {
    it(`puts the diagram in the middle of what the chrome leaves, with no side kept empty, at ${name}`, () => {
      const rect = screenRectOf(diagram, frameEstablishing(diagram, window, chrome));
      const safe = safeOf(window);
      // The gutter this replaced: 500px held clear down the left of a wide window.
      const left = rect.x - safe.x;
      const right = safe.x + safe.width - (rect.x + rect.width);
      expect(left).toBeCloseTo(right, 3);
      expect(rect.y - safe.y).toBeCloseTo(safe.y + safe.height - (rect.y + rect.height), 3);
      // All of it is in view, and it is as large as the air round it allows: one pair of edges
      // is that air away from the safe area's, between 24 and 72px.
      const air = Math.min(left, rect.y - safe.y);
      expect(air).toBeGreaterThanOrEqual(24 - 0.001);
      expect(air).toBeLessThanOrEqual(72 + 0.001);
    });
  }

  it('gives the picture a share of the window, not a fixed border: less air on a small window, never more than a margin on a wall', () => {
    const airAt = (window: { width: number; height: number }) => {
      const rect = screenRectOf(diagram, frameEstablishing(diagram, window, chrome));
      return Math.min(rect.x - chrome.left, rect.y - chrome.top);
    };
    expect(airAt(windows['short and wide'])).toBeCloseTo(24, 3);
    expect(airAt(windows.projector)).toBeCloseTo(72, 3);
    expect(airAt(windows.desktop)).toBeGreaterThan(airAt(windows.laptop));
  });

  it('draws a small diagram at life size on a desk and larger on a wall, where life size would be a postage stamp', () => {
    const small = { x: 0, y: 0, width: 600, height: 240 };
    expect(frameEstablishing(small, windows.laptop, chrome).zoom).toBe(OVERVIEW_MAX_ZOOM);
    expect(establishingMaxZoom(windows.laptop)).toBe(1);
    expect(establishingMaxZoom(windows.desktop)).toBeCloseTo(1.2, 5);
    // Never past twice life size, however large the wall.
    expect(establishingMaxZoom(windows.projector)).toBe(2);
    expect(frameEstablishing(small, windows.projector, chrome).zoom).toBe(2);
    // The same share of the window on both, near enough: that is the point of the limit growing.
    const share = (window: { width: number; height: number }) => (small.width * frameEstablishing(small, window, chrome).zoom) / window.width;
    expect(share(windows.desktop)).toBeCloseTo(share(windows.laptop) * (1.2 * 1366) / 1920, 5);
    expect(share(windows.desktop)).toBeGreaterThan(0.35);
  });

  it('still answers with no window to fit', () => {
    expect(Number.isFinite(frameEstablishing(diagram, { width: 0, height: 0 }, chrome).zoom)).toBe(true);
  });
});

describe('establishingBox: the room when it reads, the flow when the room would be a thumbnail', () => {
  const chrome = { top: 64, right: 40, bottom: 128, left: 40 };
  const window = { width: 1440, height: 900 };
  const flow = { x: 100, y: 100, width: 900, height: 400 };

  it('opens on the whole room while everything in it can still be told apart', () => {
    const room = { x: 0, y: 0, width: 2400, height: 1300 };
    expect(establishingBox(room, flow, window, chrome)).toBe(room);
    expect(frameEstablishing(room, window, chrome).zoom).toBeGreaterThanOrEqual(ESTABLISH_LEAST_ZOOM);
  });

  it('opens on the flow’s own part of a room too large to read whole', () => {
    const vast = { x: -4000, y: -3000, width: 8000, height: 5000 };
    expect(frameEstablishing(vast, window, chrome).zoom).toBeLessThan(ESTABLISH_LEAST_ZOOM);
    expect(establishingBox(vast, flow, window, chrome)).toBe(flow);
    // …which a larger window may be able to show whole after all.
    expect(establishingBox(vast, flow, { width: 5120, height: 2880 }, chrome)).toBe(vast);
  });

  it('takes whichever there is, and nothing when there is neither', () => {
    expect(establishingBox(null, flow, window, chrome)).toBe(flow);
    expect(establishingBox(flow, null, window, chrome)).toBe(flow);
    expect(establishingBox(null, null, window, chrome)).toBeNull();
  });
});

describe('frameManualStep', () => {
  it('leaves a zoomed-out camera alone while the step is still on screen', () => {
    // The bug: below READABLE_ZOOM, frameStep recomposes anything — a presenter who zoomed out to
    // 0.6 pressed → and the camera snapped back.
    const camera = { x: 0, y: 0, zoom: 0.6 };
    const box = { x: 200, y: 150, width: 400, height: 200 };
    expect(frameStep(box, camera, view, insets).kind).not.toBe('stay');
    expect(frameManualStep(box, camera, view, insets)).toEqual({ camera, kind: 'stay' });
  });

  it('leaves a step near the edge, or partly off it, where the presenter put it', () => {
    const camera = { x: 0, y: 0, zoom: 1 };
    const partlyOff = { x: 1100, y: 300, width: 400, height: 100 };
    expect(frameStep(partlyOff, camera, view, insets).kind).not.toBe('stay');
    expect(frameManualStep(partlyOff, camera, view, insets).kind).toBe('stay');
    // Under the control strip still counts as on screen.
    const underStrip = { x: 200, y: 720, width: 200, height: 60 };
    expect(frameManualStep(underStrip, camera, view, insets).kind).toBe('stay');
  });

  it('moves only for a step that has left the view entirely, as frameStep would', () => {
    const camera = { x: 0, y: 0, zoom: 0.6 };
    for (const box of [
      { x: 2100, y: 300, width: 200, height: 100 }, // right of the view (screen x 1260)
      { x: -600, y: 300, width: 200, height: 100 }, // left (ends at screen x −240)
      { x: 200, y: -400, width: 200, height: 100 }, // above
      { x: 200, y: 1400, width: 200, height: 100 }, // below (screen y 840)
    ]) {
      const frame = frameManualStep(box, camera, view, insets);
      expect(frame).toEqual(frameStep(box, camera, view, insets));
      expect(frame.kind).not.toBe('stay');
    }
  });

  it('treats a step exactly touching the edge as gone — no pixel of it shows', () => {
    const camera = { x: 0, y: 0, zoom: 1 };
    expect(frameManualStep({ x: 1200, y: 300, width: 100, height: 100 }, camera, view, insets).kind).not.toBe('stay');
    expect(frameManualStep({ x: 1199, y: 300, width: 100, height: 100 }, camera, view, insets).kind).toBe('stay');
  });
});

describe('fitFrame: a step’s own picture, fitted to whatever window presents it', () => {
  /** What the presenter framed: a landscape rectangle of the room, somewhere off the origin. */
  const frame = { x: 400, y: 200, width: 1600, height: 900 };
  const chrome = { top: 64, right: 40, bottom: 128, left: 40 };
  const windows = {
    '16:9': { width: 1920, height: 1080 },
    '4:3': { width: 1024, height: 768 },
    'narrow and tall': { width: 480, height: 900 },
  };

  for (const [name, window] of Object.entries(windows)) {
    it(`shows all of the frame, centred in the room the chrome leaves, at ${name}`, () => {
      const camera = fitFrame(frame, window, chrome);
      const rect = screenRectOf(frame, camera);
      const safe = { x: chrome.left, y: chrome.top, width: window.width - chrome.left - chrome.right, height: window.height - chrome.top - chrome.bottom };
      // All of it is inside the safe area…
      expect(rect.x).toBeGreaterThanOrEqual(safe.x - 0.001);
      expect(rect.y).toBeGreaterThanOrEqual(safe.y - 0.001);
      expect(rect.x + rect.width).toBeLessThanOrEqual(safe.x + safe.width + 0.001);
      expect(rect.y + rect.height).toBeLessThanOrEqual(safe.y + safe.height + 0.001);
      // …as large as it goes: one pair of its edges touches the safe area's…
      const touchesAcross = Math.abs(rect.width - safe.width) < 0.001;
      const touchesDown = Math.abs(rect.height - safe.height) < 0.001;
      expect(touchesAcross || touchesDown).toBe(true);
      // …and centred in it.
      expect(rect.x + rect.width / 2).toBeCloseTo(safe.x + safe.width / 2, 3);
      expect(rect.y + rect.height / 2).toBeCloseTo(safe.y + safe.height / 2, 3);
    });
  }

  it('is the same picture on every window: only its size differs', () => {
    const cameras = Object.values(windows).map((window) => fitFrame(frame, window, chrome));
    expect(new Set(cameras.map((camera) => camera.zoom.toFixed(4))).size).toBe(3);
    expect(cameras[0]!.zoom).toBeGreaterThan(cameras[1]!.zoom);
    expect(cameras[1]!.zoom).toBeGreaterThan(cameras[2]!.zoom);
  });

  it('never goes past the canvas’s own limits: a very large diagram is centred at the widest, a tiny frame at the closest', () => {
    const window = windows['16:9'];
    const vast = { x: -50_000, y: -30_000, width: 100_000, height: 60_000 };
    const wide = fitFrame(vast, window, chrome);
    expect(wide.zoom).toBe(0.1);
    const rect = screenRectOf(vast, wide);
    expect(rect.x + rect.width / 2).toBeCloseTo(chrome.left + (window.width - chrome.left - chrome.right) / 2, 3);
    expect(rect.y + rect.height / 2).toBeCloseTo(chrome.top + (window.height - chrome.top - chrome.bottom) / 2, 3);
    expect(fitFrame({ x: 0, y: 0, width: 30, height: 30 }, window, chrome).zoom).toBe(4);
  });

  it('keeps clear of the step’s caption by sitting above the row it takes, never beside it', () => {
    const caption = { width: 360, height: 132 };
    const captionBox = (window: { width: number; height: number }) => ({ x: chrome.left, y: window.height - chrome.bottom - caption.height, width: caption.width, height: caption.height });
    const overlaps = (a: { x: number; y: number; width: number; height: number }, b: typeof a) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
    for (const window of Object.values(windows)) {
      const camera = fitFrame(frame, window, chrome, caption);
      expect(overlaps(screenRectOf(frame, camera), captionBox(window))).toBe(false);
      expect(camera.zoom).toBeLessThanOrEqual(fitFrame(frame, window, chrome).zoom);
    }
    // Above the caption on every window, and in the middle of it: a tall picture on a wide window
    // used to be fitted beside the card instead, pushed off centre by a column kept clear for it.
    const column = { x: 0, y: 0, width: 400, height: 1200 };
    for (const picture of [frame, column]) {
      for (const window of Object.values(windows)) {
        const rect = screenRectOf(picture, fitFrame(picture, window, chrome, caption));
        expect(rect.y + rect.height).toBeLessThanOrEqual(captionBox(window).y + 0.001);
        expect(rect.x + rect.width / 2).toBeCloseTo(chrome.left + (window.width - chrome.left - chrome.right) / 2, 3);
      }
    }
  });

  it('with no room at all it still answers, and with a window too small for the caption it uses what there is', () => {
    expect(Number.isFinite(fitFrame(frame, { width: 0, height: 0 }, chrome).zoom)).toBe(true);
    const cramped = { width: 300, height: 260 };
    expect(fitFrame(frame, cramped, chrome, { width: 360, height: 132 })).toEqual(fitFrame(frame, cramped, chrome));
  });
});

describe('shownRect and coveredBy: what "Add this view" keeps', () => {
  const window = { width: 1280, height: 800 };
  const none = { top: 0, right: 0, bottom: 0, left: 0 };

  it('is the part of the room on screen, and fitting it back shows the same thing', () => {
    const camera = { x: -300, y: 120, zoom: 0.8 };
    const rect = shownRect(camera, window, none);
    expect(rect).toEqual({ x: 375, y: -150, width: 1600, height: 1000 });
    const back = fitFrame(rect, window, none);
    expect(back.zoom).toBeCloseTo(camera.zoom, 6);
    expect(back.x).toBeCloseTo(camera.x, 6);
    expect(back.y).toBeCloseTo(camera.y, 6);
  });

  it('leaves out what a panel docked over the canvas covers, from whichever side it reaches', () => {
    const pane = { x: 56, y: 48, width: 1280, height: 800 };
    const onTheRight = { x: 56 + 1280 - 312, y: 60, width: 300, height: 500 };
    expect(coveredBy(pane, onTheRight)).toEqual({ ...none, right: 312 });
    expect(coveredBy(pane, { x: 68, y: 60, width: 300, height: 500 })).toEqual({ ...none, left: 312 });
    const rect = shownRect({ x: 0, y: 0, zoom: 1 }, window, coveredBy(pane, onTheRight));
    expect(rect).toEqual({ x: 0, y: 0, width: 968, height: 800 });
  });

  it('takes nothing for a panel that is not there, is elsewhere, or covers everything', () => {
    const pane = { x: 0, y: 0, width: 1000, height: 600 };
    expect(coveredBy(pane, null)).toEqual(none);
    expect(coveredBy(pane, { x: 1200, y: 0, width: 300, height: 600 })).toEqual(none);
    expect(coveredBy(pane, { x: 0, y: 700, width: 300, height: 100 })).toEqual(none);
    expect(coveredBy(pane, { x: -10, y: -10, width: 1100, height: 700 })).toEqual(none);
  });

  it('keeps the whole pane where the panel leaves only a sliver beside it', () => {
    // The Flows panel as its CSS docks it: 300px wide (less in a pane too narrow for that), 12px in from the right.
    const docked = (paneWidth: number) => {
      const width = Math.min(300, paneWidth - 24);
      return { x: paneWidth - 12 - width, y: 12, width, height: 560 };
    };
    const kept = (paneWidth: number) => {
      const pane = { x: 0, y: 0, width: paneWidth, height: 700 };
      return shownRect({ x: 0, y: 0, zoom: 1 }, pane, coveredBy(pane, docked(paneWidth))).width;
    };
    expect(NARROWEST_VIEW_BESIDE).toBe(200);
    // At the least that still reads as a view, and wider: what is beside the panel.
    expect(kept(312 + NARROWEST_VIEW_BESIDE)).toBe(NARROWEST_VIEW_BESIDE);
    expect(kept(1280)).toBe(968);
    // One pixel narrower, and all the way down: a strip 199px, 88px, 1px or 12px wide is nobody's
    // view, so the pane is taken whole.
    for (const paneWidth of [312 + NARROWEST_VIEW_BESIDE - 1, 500, 400, 313, 312, 200]) expect(kept(paneWidth)).toBe(paneWidth);
    // From the left as from the right.
    const pane = { x: 0, y: 0, width: 500, height: 700 };
    expect(coveredBy(pane, { x: 12, y: 12, width: 300, height: 560 })).toEqual(none);
    expect(coveredBy({ ...pane, width: 512 }, { x: 12, y: 12, width: 300, height: 560 })).toEqual({ ...none, left: 312 });
  });
});
