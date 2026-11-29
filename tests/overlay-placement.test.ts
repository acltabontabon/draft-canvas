import { describe, expect, it } from 'vitest';
import { coversAny, placeOverlay, TIERS, type Box, type OverlayPlacementInput, type OverlayPlacementResult } from '../src/canvas/overlayPlacement';
import { overlapArea } from '../src/lib/math';

const BOUNDS: Box = { x: 12, y: 60, width: 1200, height: 760 };
const box = (x: number, y: number, width: number, height: number): Box => ({ x, y, width, height });
const ring = (x: number, y: number, size = 32): Box => box(x - size / 2, y - size / 2, size, size);
/** Controls in a cross through the anchor, the width and height of the canvas: only its corners are free. */
const CROSS = [box(12, 300, 1200, 240), box(500, 60, 200, 760)];
/** A wide canvas whose only free room is in its far corners, beyond any spot near the anchor. */
const WIDE = box(0, 0, 2400, 1600);
const WIDE_ANCHOR = box(1190, 790, 20, 20);
const WIDE_CROSS = [box(0, 400, 2400, 800), box(700, 0, 1000, 1600)];

function input(overrides: Partial<OverlayPlacementInput> = {}): OverlayPlacementInput {
  return {
    anchor: box(590, 420, 40, 18),
    size: { width: 320, height: 260 },
    header: { width: 220, height: 36 },
    tab: { width: 36, height: 28 },
    minHeight: 160,
    protected: [],
    exclusions: [],
    soft: [],
    bounds: BOUNDS,
    gap: 14,
    order: ['above', 'below', 'right', 'left', 'above-right', 'above-left', 'below-right', 'below-left'],
    ...overrides,
  };
}

const panelOf = (r: OverlayPlacementResult, i: OverlayPlacementInput): Box =>
  box(r.x, r.y, i.size.width, r.maxHeight ?? i.size.height);

function expectClear(result: OverlayPlacementResult, i: OverlayPlacementInput) {
  expect(result.presentation).not.toBe('away');
  expect(coversAny(result.footprint, i.protected)).toBe(false);
  expect(coversAny(result.footprint, i.exclusions)).toBe(false);
  expect(result.footprint.x).toBeGreaterThanOrEqual(i.bounds.x - 0.5);
  expect(result.footprint.y).toBeGreaterThanOrEqual(i.bounds.y - 0.5);
  expect(result.footprint.x + result.footprint.width).toBeLessThanOrEqual(i.bounds.x + i.bounds.width + 0.5);
  expect(result.footprint.y + result.footprint.height).toBeLessThanOrEqual(i.bounds.y + i.bounds.height + 0.5);
}

/** Connector fixtures: an anchor (its label), and the controls a person reaches for. */
const FIXTURES: Record<string, Partial<OverlayPlacementInput>> = {
  'short connector between close shapes': {
    anchor: box(600, 410, 30, 16),
    protected: [ring(560, 418), ring(660, 418), box(598, 404, 34, 20)],
    soft: [{ box: box(420, 360, 140, 110), weight: 4 }, { box: box(660, 360, 140, 110), weight: 4 }],
  },
  'vertical connector': {
    anchor: box(612, 420, 50, 16),
    protected: [ring(600, 240), ring(600, 600), ring(600, 420, 28)],
    soft: [{ box: box(594, 240, 12, 360), weight: 2 }],
  },
  'stepped connector with three runs': {
    anchor: box(520, 400, 46, 16),
    protected: [ring(400, 300), ring(800, 520), ring(520, 300, 28), ring(600, 410, 28), ring(700, 520, 28)],
    soft: [{ box: box(400, 294, 200, 12), weight: 2 }, { box: box(594, 300, 12, 220), weight: 2 }, { box: box(600, 514, 200, 12), weight: 2 }],
  },
  'label just under the toolbar': {
    anchor: box(600, 80, 40, 16),
    protected: [ring(420, 88), ring(820, 88)],
  },
  'beside the flows panel': {
    anchor: box(1080, 300, 40, 16),
    protected: [ring(980, 308), ring(1180, 308)],
    exclusions: [box(888, 72, 312, 560)],
  },
};

describe('placeOverlay', () => {
  it('sits on the side the caller prefers when the canvas is free', () => {
    const i = input();
    const result = placeOverlay(i);
    expect(result.name).toBe('above');
    expect(result.tier).toBe(TIERS.fullBeside);
    expect(result.caret).toEqual({ edge: 'bottom', offset: 160 });
    expectClear(result, i);
  });

  for (const [name, fixture] of Object.entries(FIXTURES)) {
    it(`never covers a protected control: ${name}`, () => {
      const i = input(fixture);
      expectClear(placeOverlay(i), i);
    });
  }

  it('is the same answer whatever order its boxes arrive in', () => {
    const fixture = FIXTURES['stepped connector with three runs']!;
    const forward = placeOverlay(input(fixture));
    const reversed = placeOverlay(input({
      ...fixture,
      protected: [...fixture.protected!].reverse(),
      soft: [...fixture.soft!].reverse(),
    }));
    expect(reversed).toEqual(forward);
  });

  it('gives ground in the one order: inline companion, then compact, then docked, retracted, tucked', () => {
    const companion = { width: 300, height: 220, top: 40, gap: 6 };
    // Room for the panel and its companion side by side: full, beside.
    expect(placeOverlay(input({ companion })).tier).toBe(TIERS.fullBeside);
    // Too narrow for side by side: the companion folds under the panel before anything scrolls.
    const narrow = box(12, 60, 340, 760);
    const inline = placeOverlay(input({ companion, bounds: narrow, anchor: box(160, 600, 40, 16) }));
    expect(inline.tier).toBe(TIERS.fullInline);
    expect(inline.companionSide).toBe('inline');
    // Not tall enough for the whole of it either: the body scrolls.
    const short = box(12, 60, 340, 420);
    const compact = placeOverlay(input({ companion, bounds: short, anchor: box(160, 460, 40, 16) }));
    expect(compact.tier).toBe(TIERS.compactInline);
    expect(compact.maxHeight).toBeGreaterThanOrEqual(160);
  });

  it('uses open canvas near the anchor when every side of it is covered', () => {
    const i = input({ anchor: box(600, 420, 40, 18), protected: CROSS });
    const result = placeOverlay(i);
    expect(result.presentation).toBe('full');
    expectClear(result, i);
  });

  it('docks in a corner when nothing near the anchor is free', () => {
    const i = input({ anchor: WIDE_ANCHOR, protected: WIDE_CROSS, bounds: WIDE });
    const result = placeOverlay(i);
    expect(result.name).toBe('docked');
    expectClear(result, i);
  });

  it('retracts to its header, then tucks to a tab, never over a control', () => {
    const tight = box(12, 60, 300, 150);
    const header = placeOverlay(input({ bounds: tight, anchor: box(140, 120, 20, 12), protected: [ring(60, 126), ring(260, 126)] }));
    expect(header.presentation).toBe('retracted');
    // Only a sliver of canvas free of controls: the tab.
    const sliver = placeOverlay(input({
      bounds: tight,
      anchor: box(140, 120, 20, 12),
      protected: [box(12, 60, 300, 110), box(60, 170, 252, 40)],
    }));
    expect(sliver.presentation).toBe('tucked');
    expect(coversAny(sliver.footprint, [box(12, 60, 300, 110), box(60, 170, 252, 40)])).toBe(false);
  });

  it('leaves the canvas when not even the tab fits clear of a control', () => {
    const tight = box(12, 60, 200, 140);
    const result = placeOverlay(input({ bounds: tight, anchor: box(100, 120, 20, 12), protected: [tight] }));
    expect(result.presentation).toBe('away');
  });

  it('holds its side while panning a crowded canvas a frame at a time', () => {
    const fixture = FIXTURES['short connector between close shapes']!;
    let current: OverlayPlacementResult | null = null;
    const names = new Set<string>();
    for (let frame = 0; frame < 200; frame++) {
      const dx = Math.sin(frame / 9) * 40;
      const dy = Math.cos(frame / 13) * 30;
      const move = (b: Box) => box(b.x + dx, b.y + dy, b.width, b.height);
      current = placeOverlay(input({
        anchor: move(fixture.anchor!),
        protected: fixture.protected!.map(move),
        soft: fixture.soft!.map(({ box: b, weight }) => ({ box: move(b), weight })),
        current,
      }));
      names.add(current.name);
    }
    expect(names.size).toBe(1);
  });

  it('keeps the placement it holds unless another uncovers noticeably more', () => {
    const anchor = box(600, 420, 40, 18);
    const below = placeOverlay(input({ anchor, order: ['below', 'above'] }));
    expect(below.name).toBe('below');
    // A little diagram under it: not enough to move.
    const crowded = placeOverlay(input({ anchor, current: below, soft: [{ box: box(500, 470, 20, 20), weight: 1 }] }));
    expect(crowded.name).toBe('below');
    // A control under it: it moves off it.
    const control = box(400, 450, 400, 300);
    const blocked = placeOverlay(input({ anchor, current: below, protected: [control] }));
    expect([blocked.x, blocked.y]).not.toEqual([below.x, below.y]);
    expect(coversAny(blocked.footprint, [control])).toBe(false);
  });

  it('needs two agreeing passes to leave a fallback tier', () => {
    const anchor = WIDE_ANCHOR;
    const docked = placeOverlay(input({ anchor, protected: WIDE_CROSS, bounds: WIDE }));
    expect(docked.name).toBe('docked');
    // The walls are gone: the first pass stays and asks for confirmation…
    const first = placeOverlay(input({ anchor, current: docked, bounds: WIDE }));
    expect(first.name).toBe('docked');
    expect(first.confirm).toBe(TIERS.fullBeside);
    // …and the second, agreeing, moves.
    const second = placeOverlay(input({ anchor, current: first, bounds: WIDE }));
    expect(second.name).toBe('above');
  });

  it('keeps a moved panel where it was put while that is clear, and comes back to it', () => {
    const anchor = box(600, 420, 40, 18);
    const preferred = { dx: 80, dy: 60 };
    const moved = placeOverlay(input({ anchor, preferred }));
    expect(moved.name).toBe('manual');
    expect(moved.x).toBe(700);
    expect(moved.y).toBe(489);
    // A control lands under the preference: the panel steps aside, the preference kept by the caller.
    const control = ring(760, 560);
    const aside = placeOverlay(input({ anchor, preferred, protected: [control], current: moved }));
    expect(aside.name).not.toBe('manual');
    expect(coversAny(aside.footprint, [control])).toBe(false);
    const back = placeOverlay(input({ anchor, preferred, current: aside }));
    expect(back.name).toBe('manual');
  });

  it('retracts in place for a drag near it when the header is clear there', () => {
    const shown = placeOverlay(input());
    const retracted = placeOverlay(input({ current: shown, retract: true, protected: [ring(600, 300, 48)] }));
    expect(retracted.presentation).toBe('retracted');
    expect(retracted.x).toBe(shown.x);
    expect(retracted.y).toBe(shown.y);
  });

  it('moves the header off a drag target rather than retract over it', () => {
    const shown = placeOverlay(input());
    const target = box(shown.x - 10, shown.y - 10, 120, 80);
    const retracted = placeOverlay(input({ current: shown, retract: true, protected: [target] }));
    expect(retracted.presentation).toBe('retracted');
    expect(overlapArea(retracted.footprint, target)).toBe(0);
  });

  it('keeps the panel where it was, unshown, when its anchor is off the canvas', () => {
    const shown = placeOverlay(input());
    const off = placeOverlay(input({ anchor: box(-400, 420, 40, 18), current: shown }));
    expect(off.hidden).toBe(true);
    expect(off.x).toBe(shown.x);
  });

  it('puts the companion beside the panel, top-aligned to its row, inside the canvas', () => {
    const i = input({ companion: { width: 300, height: 200, top: 90, gap: 6 } });
    const result = placeOverlay(i);
    expect(result.companionSide).toBe('right');
    expect(result.companionTop).toBe(90);
    expect(result.footprint.width).toBe(320 + 6 + 300);
    expectClear(result, i);
  });

  it('shows no caret on a docked placement, and one only where a side faces the anchor', () => {
    expect(placeOverlay(input({ anchor: WIDE_ANCHOR, protected: WIDE_CROSS, bounds: WIDE })).caret).toBeNull();
    const above = placeOverlay(input());
    expect(above.caret?.edge).toBe('bottom');
    expect(panelOf(above, input()).y + 260).toBeLessThanOrEqual(420);
  });

  it('prefers open canvas a little further off to covering another shape', () => {
    // A shape right where the panel would go above the anchor, and open canvas beside it.
    const shape = box(440, 150, 360, 240);
    const result = placeOverlay(input({ soft: [{ box: shape, weight: 3 }], order: ['above'] }));
    expect(overlapArea(result.footprint, shape)).toBe(0);
  });
});
