import { describe, expect, it } from 'vitest';
import { segmentBoxes } from '../src/lib/math';
import { CAPTION_SIZE, establishInsets, narrativeFootprint, narrativeScale, PRESENTATION_INSETS, SCENE_CAPTION_SIZE } from '../src/presentation/insets';
import { LOWER_THIRD_HEIGHT, NARRATIVE_REGIONS, placeNarrative, regionFor, type NarrativeInput } from '../src/presentation/narrativePlacement';

/**
 * Where a step's words sit: in whatever part of the picture the step leaves empty. No column is
 * kept for them (the 500px one down the left is what pushed the diagram off centre), they do not
 * cover what is being told, and they do not hop about from one press to the next.
 */
const view = { width: 1440, height: 900 };
const insets = { top: 64, right: 40, bottom: 128, left: 40 };
const size = { width: 360, height: 200 };
const base: NarrativeInput = { view, insets, size, shapes: [] };

const overlaps = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

describe('placeNarrative', () => {
  it('prefers the bottom-left, inside what the chrome leaves, with nothing to keep clear of', () => {
    const placed = placeNarrative(base);
    expect(placed.region).toBe('bottom-left');
    expect(placed.box).toEqual({ x: 40, y: 900 - 128 - 200, width: 360, height: 200 });
    expect(placed.covered).toBe(0);
  });

  it('every place is inside the safe area, on any window it has corners in', () => {
    for (const window of [view, { width: 1024, height: 640 }, { width: 2560, height: 1440 }, { width: 3840, height: 2160 }]) {
      for (const region of NARRATIVE_REGIONS) {
        // Hold each place in turn: with nothing to avoid, the one held is the one kept.
        const { box } = placeNarrative({ ...base, view: window, current: region });
        expect(box.x, region).toBeGreaterThanOrEqual(insets.left);
        expect(box.x + box.width, region).toBeLessThanOrEqual(window.width - insets.right);
        expect(box.y, region).toBeGreaterThanOrEqual(insets.top);
        expect(box.y + box.height, region).toBeLessThanOrEqual(window.height - insets.bottom);
      }
    }
  });

  it('moves off a shape of the step', () => {
    const shape = { x: 120, y: 620, width: 176, height: 68 };
    const placed = placeNarrative({ ...base, shapes: [shape] });
    expect(placed.region).toBe('bottom-right');
    expect(overlaps(placed.box, shape)).toBe(false);
  });

  it('keeps off the line being told, and the words on it, even where the shapes are clear', () => {
    // Two shapes left and right of centre, joined by a line that dips through the bottom corners.
    const shapes = [
      { x: 500, y: 300, width: 176, height: 68 },
      { x: 800, y: 300, width: 176, height: 68 },
    ];
    const route = segmentBoxes([{ x: 588, y: 368 }, { x: 200, y: 700 }, { x: 1300, y: 700 }, { x: 888, y: 368 }], 12);
    const placed = placeNarrative({ ...base, shapes, route });
    expect(placed.region.startsWith('top')).toBe(true);
    for (const segment of route) expect(overlaps(placed.box, segment)).toBe(false);

    const label = { x: 60, y: 600, width: 120, height: 24 };
    expect(placeNarrative({ ...base, shapes, labels: [label] }).region).toBe('bottom-right');
  });

  it('stays where it was while that still reads, and does not go back when the first choice clears', () => {
    const inTheWay = { x: 120, y: 620, width: 176, height: 68 };
    const first = placeNarrative({ ...base, shapes: [inTheWay] });
    expect(first.region).toBe('bottom-right');
    // The next step is nowhere near either corner: the words stay put.
    const next = placeNarrative({ ...base, shapes: [{ x: 600, y: 200, width: 176, height: 68 }], current: first.region });
    expect(next.region).toBe('bottom-right');
    // A sliver of a shape under them is not worth a move…
    const sliver = { x: 1040 - 20, y: 572 - 20, width: 30, height: 30 };
    expect(placeNarrative({ ...base, shapes: [sliver], current: 'bottom-right' }).region).toBe('bottom-right');
    // …a participant under them is.
    const under = { x: 1100, y: 620, width: 176, height: 68 };
    expect(placeNarrative({ ...base, shapes: [under], current: 'bottom-right' }).region).toBe('bottom-left');
  });

  it('becomes a strip across the bottom when nowhere is clear, and leaves it only once somewhere properly is', () => {
    // A step that fills the picture: every place is over one of its shapes.
    const everywhere = [
      { x: 40, y: 64, width: 1360, height: 250 },
      { x: 40, y: 500, width: 1360, height: 272 },
    ];
    const strip = placeNarrative({ ...base, shapes: everywhere });
    expect(strip.region).toBe('lower-third');
    expect(strip.box).toEqual({ x: 40, y: 900 - 128 - LOWER_THIRD_HEIGHT, width: 1360, height: LOWER_THIRD_HEIGHT });

    // A step on the edge of crowded: a corner covers a little, under the line that sends it to the strip.
    const little = [
      { x: 40, y: 572, width: 1360, height: 8 },
      { x: 40, y: 64, width: 1360, height: 8 },
    ];
    expect(placeNarrative({ ...base, shapes: little }).region).not.toBe('lower-third');
    // From the strip the same step does not flick back to a corner.
    expect(placeNarrative({ ...base, shapes: little, current: 'lower-third' }).region).toBe('lower-third');
    // A clear picture does.
    expect(placeNarrative({ ...base, current: 'lower-third' }).region).toBe('bottom-left');
  });

  it('is the strip on a window too narrow to have corners, and still answers with no window at all', () => {
    const narrow = placeNarrative({ ...base, view: { width: 560, height: 800 } });
    expect(narrow.region).toBe('lower-third');
    expect(narrow.box.width).toBe(560 - 80);
    const none = placeNarrative({ ...base, view: { width: 0, height: 0 } });
    expect(none.region).toBe('lower-third');
    expect(Number.isFinite(none.box.x) && Number.isFinite(none.box.y)).toBe(true);
  });

  it('gives the same answer for the same step: nothing depends on the order shapes are listed in', () => {
    const shapes = [
      { x: 120, y: 620, width: 176, height: 68 },
      { x: 1100, y: 100, width: 176, height: 68 },
    ];
    expect(placeNarrative({ ...base, shapes })).toEqual(placeNarrative({ ...base, shapes: [...shapes].reverse() }));
  });
});

describe('narrativeScale and narrativeFootprint: words sized for the window they are shown in', () => {
  it('is life size on a desk and grows with a larger window, to half as large again and no further', () => {
    expect(narrativeScale({ width: 1440, height: 900 })).toBe(1);
    expect(narrativeScale({ width: 1024, height: 640 })).toBe(1);
    expect(narrativeScale({ width: 1920, height: 1080 })).toBeCloseTo(1.2, 5);
    expect(narrativeScale({ width: 3840, height: 2160 })).toBe(1.5);
    // The shorter side decides: a very wide window is no taller.
    expect(narrativeScale({ width: 3440, height: 900 })).toBe(1);
    expect(narrativeScale({ width: 0, height: 0 })).toBe(1);
  });

  it('takes the room the words take at that scale, less for a scene that has only its caption', () => {
    expect(narrativeFootprint({ width: 1440, height: 900 })).toEqual(CAPTION_SIZE);
    expect(narrativeFootprint({ width: 1440, height: 900 }, true)).toEqual(SCENE_CAPTION_SIZE);
    const wall = narrativeFootprint({ width: 3840, height: 2160 });
    expect(wall).toEqual({ width: CAPTION_SIZE.width * 1.5, height: CAPTION_SIZE.height * 1.5 });
  });
});

describe('regionFor: a step\'s parts, taken to the screen under the camera it is shown with', () => {
  const told = { shapes: [{ x: 0, y: 500, width: 176, height: 68 }], route: [], labels: [] };

  it('places against where the camera puts the step, not where it is in the diagram', () => {
    // At life size the shape is under the bottom-left corner, so the words go elsewhere.
    expect(regionFor(told, { x: 60, y: 60, zoom: 1 }, view, insets, size)).not.toBe('bottom-left');
    // Panned so the same shape is at the top right, the corner is clear again.
    expect(regionFor(told, { x: 1100, y: -400, zoom: 1 }, view, insets, size)).toBe('bottom-left');
  });

  it('keeps the place it had while that still reads', () => {
    expect(regionFor(told, { x: 1100, y: -400, zoom: 1 }, view, insets, size, 'top-left')).toBe('top-left');
  });

  it('with nothing told, stays where it was, or takes the first place there is', () => {
    expect(regionFor(null, { x: 0, y: 0, zoom: 1 }, view, insets, size, 'top-right')).toBe('top-right');
    expect(regionFor(null, { x: 0, y: 0, zoom: 1 }, view, insets, size)).toBe('bottom-left');
  });
});

describe('establishInsets: the room an opening leaves for its title', () => {
  it('is a band underneath and the same either side, so the picture is in the middle of the window', () => {
    for (const window of [view, { width: 1024, height: 640 }, { width: 2560, height: 1440 }, { width: 3840, height: 2160 }]) {
      const kept = establishInsets(window);
      // No column down the left: that was 500px of an empty third beside a picture pushed off centre.
      expect(kept.left).toBe(kept.right);
      expect(kept.left).toBe(PRESENTATION_INSETS.left);
      expect(kept.top).toBe(PRESENTATION_INSETS.top);
      expect(kept.bottom).toBeGreaterThan(PRESENTATION_INSETS.bottom);
      // Never more than a third of the window, however large the title is set.
      expect(kept.bottom).toBeLessThan(window.height / 3);
    }
  });

  it('is as tall as the title is set for that window', () => {
    expect(establishInsets({ width: 3840, height: 2160 }).bottom).toBeGreaterThan(establishInsets(view).bottom);
    expect(establishInsets({ width: 1024, height: 640 })).toEqual(establishInsets(view));
  });
});
