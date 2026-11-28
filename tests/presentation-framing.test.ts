import { describe, expect, it } from 'vitest';
import {
  captionCornerFor,
  composeStep,
  coveredBy,
  fitFrame,
  frameManualStep,
  frameOverview,
  frameStep,
  NARROWEST_VIEW_BESIDE,
  OVERVIEW_MAX_ZOOM,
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

describe('captionCornerFor', () => {
  const size = { width: 340, height: 120 };

  it('prefers the bottom-left, and keeps it with nothing framed', () => {
    expect(captionCornerFor(null, view, insets, size)).toBe('bottom-left');
    expect(captionCornerFor({ x: 600, y: 100, width: 200, height: 100 }, view, insets, size)).toBe('bottom-left');
  });

  it('moves out of the way of an interaction framed over it', () => {
    // Sitting exactly where the bottom-left caption would go.
    expect(captionCornerFor({ x: 40, y: 560, width: 300, height: 100 }, view, insets, size)).toBe('bottom-right');
    // Spanning the whole bottom: up it goes.
    expect(captionCornerFor({ x: 40, y: 560, width: 1100, height: 100 }, view, insets, size)).toBe('top-left');
  });

  it('settles for the least covered corner when every corner is under the interaction', () => {
    const everywhere = { x: -100, y: -100, width: 1400, height: 1000 };
    expect(captionCornerFor(everywhere, view, insets, size)).toBe('bottom-left');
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

  it('keeps clear of the step’s caption: beside it on a wide window, above it on a tall one, whichever leaves the picture larger', () => {
    const caption = { width: 360, height: 132 };
    const captionBox = (window: { width: number; height: number }) => ({ x: chrome.left, y: window.height - chrome.bottom - caption.height, width: caption.width, height: caption.height });
    const overlaps = (a: { x: number; y: number; width: number; height: number }, b: typeof a) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
    for (const window of Object.values(windows)) {
      const camera = fitFrame(frame, window, chrome, caption);
      expect(overlaps(screenRectOf(frame, camera), captionBox(window))).toBe(false);
      expect(camera.zoom).toBeLessThanOrEqual(fitFrame(frame, window, chrome).zoom);
    }
    // A landscape picture on a tall window goes above the caption; a tall picture on a wide one, beside it.
    const tall = fitFrame(frame, windows['narrow and tall'], chrome, caption);
    expect(screenRectOf(frame, tall).y + screenRectOf(frame, tall).height).toBeLessThanOrEqual(captionBox(windows['narrow and tall']).y);
    const column = { x: 0, y: 0, width: 400, height: 1200 };
    const beside = fitFrame(column, windows['16:9'], chrome, caption);
    expect(screenRectOf(column, beside).x).toBeGreaterThanOrEqual(chrome.left + caption.width);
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
