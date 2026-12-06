import { describe, expect, it } from 'vitest';
import { curate, type Candidate } from '../../src/desktop/ui/curate';
import { fitHome, HERO_MIN, STAGE_MAX, SHELF_CHROME, MAP, TILE, headlineSize, shelfWidth } from '../../src/desktop/ui/homeFit';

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
      expect(fit.layout).toBe('shelf');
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
    // The app's smallest window keeps every word, at a smaller hero.
    const smallest = fitHome({ width: 800, height: stageOf(560), work: 6, projects: 4 });
    expect(smallest.scrolls).toBe(false);
    expect(smallest.hero).toBeGreaterThanOrEqual(HERO_MIN);
    expect(smallest.eyebrow && smallest.subtitle).toBe(true);
    // Shorter than that the words go, and the hero stays as large as is left.
    const cramped = fitHome({ width: 1280, height: stageOf(520), work: 6, projects: 4 });
    expect(cramped.eyebrow).toBe(false);
    expect(cramped.scrolls).toBe(false);
    const absurd = fitHome({ width: 1280, height: 200, work: 6, projects: 4 });
    expect(absurd.scrolls).toBe(true);
    expect(absurd.hero).toBe(HERO_MIN);
  });

  it('holds a tile at one size: a wider window is more air, never a larger tile', () => {
    const sizes = WINDOWS.map(([width, height]) => fitHome({ width, height: stageOf(height), work: 6, projects: 4 }).tile);
    expect(new Set(sizes)).toEqual(new Set([TILE]));
    const one = fitHome({ width: 1440, height: stageOf(900), work: 1, projects: 1 });
    expect(one.tile).toBe(TILE);
  });

  it('shows what there is and no more: no slot is kept for what does not exist', () => {
    expect(fitHome({ width: 1440, height: stageOf(900), work: 1, projects: 1 })).toMatchObject({ workCount: 1, projectCount: 1 });
    expect(fitHome({ width: 1440, height: stageOf(900), work: 1, projects: 0 })).toMatchObject({ workCount: 1, projectCount: 0 });
    expect(fitHome({ width: 1440, height: stageOf(900), work: 0, projects: 1 })).toMatchObject({ workCount: 0, projectCount: 1 });
  });

  it('is a glance however much there is, and always narrower than the stage', () => {
    for (const [width, height] of [...WINDOWS, [3440, 1440], [800, 560]] as const) {
      const fit = fitHome({ width, height: stageOf(height), work: 400, projects: 90 });
      expect(fit.workCount).toBeLessThanOrEqual(4);
      expect(fit.projectCount).toBeLessThanOrEqual(3);
      expect(shelfWidth(fit.workCount, fit.projectCount, fit.tile)).toBeLessThanOrEqual(Math.min(STAGE_MAX, width - 48));
    }
  });

  it('lets diagrams lead without crowding projects out', () => {
    // Room for five: three diagrams and two projects, not four and one.
    expect(fitHome({ width: 1280, height: stageOf(720), work: 9, projects: 9 })).toMatchObject({ workCount: 3, projectCount: 2 });
    // Several projects and one diagram: the projects take what the diagram leaves.
    expect(fitHome({ width: 1280, height: stageOf(720), work: 1, projects: 9 })).toMatchObject({ workCount: 1, projectCount: 3 });
    // Several diagrams and one project.
    expect(fitHome({ width: 1280, height: stageOf(720), work: 9, projects: 1 })).toMatchObject({ workCount: 4, projectCount: 1 });
    // The smallest window still shows both.
    const small = fitHome({ width: 800, height: stageOf(560), work: 9, projects: 9 });
    expect(small.workCount).toBeGreaterThanOrEqual(1);
    expect(small.projectCount).toBeGreaterThanOrEqual(1);
    expect(small.workCount).toBeGreaterThanOrEqual(small.projectCount);
  });

  it('lets the hero have the window when there is nothing else yet', () => {
    const bare = fitHome({ width: 1440, height: stageOf(900), work: 0, projects: 0 });
    const full = fitHome({ width: 1440, height: stageOf(900), work: 6, projects: 4 });
    expect(bare.layout).toBe('bare');
    expect(bare.hero).toBeGreaterThan(full.hero);
    expect(bare).toMatchObject({ workCount: 0, projectCount: 0 });
  });

  it('makes room for a headline set in two lines, still in one view', () => {
    for (const [width, height] of [...WINDOWS, [800, 560]] as const) {
      const one = fitHome({ width, height: stageOf(height), work: 6, projects: 4, lines: 1 });
      const two = fitHome({ width, height: stageOf(height), work: 6, projects: 4, lines: 2 });
      expect(two.scrolls, `${width}x${height}`).toBe(false);
      expect(two.hero).toBeLessThanOrEqual(one.hero);
      // The shelf holds the same things whatever the headline says.
      expect([two.workCount, two.projectCount, two.tile]).toEqual([one.workCount, one.projectCount, one.tile]);
    }
  });

  it('shares its numbers with the stylesheet', () => {
    expect(headlineSize(1)).toBe(58);
    expect(MAP).toBe(270);
    expect(SHELF_CHROME).toBeGreaterThan(60);
    expect(shelfWidth(0, 0)).toBe(0);
    expect(shelfWidth(1, 1)).toBe(TILE * 2 + 57);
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
