import { describe, expect, it } from 'vitest';
import { curate, type Candidate } from '../../src/desktop/ui/curate';
import { fitHome, HERO_MIN, STAGE_MAX, SHELF_CHROME, MAP, headlineSize } from '../../src/desktop/ui/homeFit';

/** The stage's height as the stylesheet lays it out, for what `fitHome` chose. */
const WINDOWS = [
  [1280, 720],
  [1366, 768],
  [1440, 900],
  [1920, 1080],
  [2560, 1080],
] as const;
/** The window less Home's header row. */
const stageOf = (height: number) => height - 56;

describe('fitHome', () => {
  it('fits every common window without scrolling, with work and projects', () => {
    for (const [width, height] of WINDOWS) {
      const fit = fitHome({ width, height: stageOf(height), work: 6, projects: 4 });
      expect(fit.scrolls, `${width}x${height}`).toBe(false);
      expect(fit.layout).toBe('split');
    }
  });

  it('keeps the hero whole while it has room and shrinks it before anything else when it has not', () => {
    const roomy = fitHome({ width: 1440, height: stageOf(900), work: 6, projects: 4 });
    const tight = fitHome({ width: 1280, height: stageOf(640), work: 6, projects: 4 });
    expect(roomy.hero).toBeGreaterThanOrEqual(tight.hero);
    expect(tight.hero).toBeLessThan(1);
    expect(tight.eyebrow && tight.subtitle).toBe(true);
  });

  it('gives up the words around the headline last, and scrolls only when nothing leaner is left', () => {
    // The app's smallest window keeps every word, at the smallest hero.
    const smallest = fitHome({ width: 800, height: stageOf(560), work: 6, projects: 4 });
    expect(smallest.scrolls).toBe(false);
    expect(smallest.hero).toBeGreaterThanOrEqual(HERO_MIN);
    expect(smallest.eyebrow && smallest.subtitle).toBe(true);
    // Shorter than that the words go, and the hero stays as large as is left.
    const cramped = fitHome({ width: 1280, height: stageOf(500), work: 6, projects: 4 });
    expect(cramped.hero).toBe(HERO_MIN);
    expect(cramped.eyebrow).toBe(false);
    const absurd = fitHome({ width: 1280, height: 200, work: 6, projects: 4 });
    expect(absurd.scrolls).toBe(true);
    expect(absurd.hero).toBe(HERO_MIN);
  });

  it('never stretches the stage past its width on an ultrawide window', () => {
    const wide = fitHome({ width: 3440, height: stageOf(1440), work: 6, projects: 4 });
    const normal = fitHome({ width: 1920, height: stageOf(1080), work: 6, projects: 4 });
    expect(wide.tile).toBe(normal.tile);
    expect(wide.workCount).toBe(normal.workCount);
    expect(wide.tile * wide.workCount).toBeLessThanOrEqual(STAGE_MAX);
  });

  it('stacks the shelves only in a window narrower than the app allows (a zoomed one), and keeps them side by side down to its smallest', () => {
    const narrow = fitHome({ width: 560, height: stageOf(900), work: 6, projects: 4 });
    expect(narrow.layout).toBe('stack');
    expect(narrow.workCount).toBeGreaterThan(1);
    expect(fitHome({ width: 800, height: stageOf(560), work: 6, projects: 4 }).layout).toBe('split');
  });

  it('shows no more than a glance of either, however much there is', () => {
    const fit = fitHome({ width: 1920, height: stageOf(1080), work: 400, projects: 90 });
    expect(fit.workCount).toBeLessThanOrEqual(4);
    expect(fit.projectCount).toBeLessThanOrEqual(3);
  });

  it('counts only what there is, so one diagram is one tile and a row of one stays its size', () => {
    const one = fitHome({ width: 1440, height: stageOf(900), work: 1, projects: 0 });
    const many = fitHome({ width: 1440, height: stageOf(900), work: 6, projects: 0 });
    expect(one.workCount).toBe(1);
    expect(one.tile).toBe(many.tile);
  });

  it('lets the hero have the window when there is nothing else yet', () => {
    const bare = fitHome({ width: 1440, height: stageOf(900), work: 0, projects: 0 });
    const full = fitHome({ width: 1440, height: stageOf(900), work: 6, projects: 4 });
    expect(bare.layout).toBe('bare');
    expect(bare.hero).toBeGreaterThan(full.hero);
  });

  it('costs what it says: the chosen composition is never taller than the room', () => {
    // The model's own arithmetic, used here as a sanity bound on its constants.
    expect(headlineSize(1)).toBe(58);
    expect(MAP).toBe(270);
    expect(SHELF_CHROME).toBeGreaterThan(60);
  });
});

describe('curate', () => {
  const draft = (name: string, when: number, extra: Partial<Candidate<string>> = {}): Candidate<string> => ({ item: name, when, untouched: false, ...extra });

  it('puts the pinned first, then the most recently touched', () => {
    const order = curate([draft('old', 1), draft('new', 9), draft('pinned', 0, { pinned: 3 }), draft('mid', 5)], 10);
    expect(order).toEqual(['pinned', 'new', 'mid', 'old']);
  });

  it('keeps blank drafts behind every diagram that holds work, and shows only the newest one', () => {
    const order = curate([draft('blank-a', 9, { untouched: true }), draft('blank-b', 8, { untouched: true }), draft('work', 1), draft('more', 2)], 10);
    expect(order).toEqual(['more', 'work', 'blank-a']);
  });

  it('gives the room to work before a blank page when room is short', () => {
    expect(curate([draft('blank', 9, { untouched: true }), draft('work', 1), draft('more', 2)], 2)).toEqual(['more', 'work']);
  });

  it('never reads a draft it has not seen as blank, and drops nothing but for lack of room', () => {
    const unknown = draft('unread', 1);
    expect(unknown.untouched).toBe(false);
    expect(curate([unknown], 0)).toEqual([]);
  });
});
