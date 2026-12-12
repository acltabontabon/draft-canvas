/**
 * How much of Home fits the window it is in: one pure answer from the space the stage has and what
 * there is to show, so the page composes itself to a single view instead of scrolling.
 *
 * Home is a hero and, beneath it, one shelf: the diagrams to come back to and the projects, each
 * group only as wide as what is in it, the two centred together. A tile is one size whatever the
 * window; a larger window gets more of them (up to a glance, never a library) and more air, not
 * larger tiles.
 *
 * Nothing here reads the DOM or a device. The caller measures the room (the window less its own
 * header and notice) and sets what comes back as custom properties; zoom, an unusual window and a
 * cramped one all arrive as the same two numbers. When even the leanest composition does not fit,
 * `scrolls` says so and the page scrolls, as it always could: nothing is hidden to make it fit.
 *
 * Priority when room runs out: Quick Draft and the other ways to begin, then the diagrams to come
 * back to, then projects, then what only decorates. So the hero shrinks before the previews do,
 * the previews before the words around them, and the words go last.
 */

export interface HomeInput {
  /** The window's width in px. */
  width: number;
  /** Height the stage may use: the window less Home's own header and any notice above it. */
  height: number;
  /** Diagrams there are to continue with, and projects. */
  work: number;
  projects: number;
  /** Lines today's headline is set in: one, or two for a long one. */
  lines?: number;
}

export interface HomeFit {
  /** A shelf under the hero, or the hero on its own while there is nothing to come back to. */
  layout: 'shelf' | 'bare';
  /** The hero's scale: 1 is the drawing as designed, less where room is short, more where it is spare. */
  hero: number;
  /** The words around the headline, kept while there is room for them. */
  eyebrow: boolean;
  subtitle: boolean;
  note: boolean;
  /** Width of one tile on the shelf, and the height of the sheet it is drawn on. */
  tile: number;
  sheet: number;
  /** How many of each the shelf shows. */
  workCount: number;
  projectCount: number;
  /** Spare height handed to the spaces between things, so a roomy window breathes. */
  air: number;
  /** The leanest composition still did not fit: the page scrolls. */
  scrolls: boolean;
}

/** The stage never stretches past this, so an ultrawide window gets margin, not width. */
export const STAGE_MAX = 1040;
/** Margins the stage keeps to the window's sides. */
const SIDE = 24;
/** A tile's width, and the least it is drawn at in a window too narrow for two of them. */
export const TILE = 172;
const TILE_MIN = 136;
/** Space between tiles of one group, and between the two groups (where the hairline sits). */
export const TILE_GAP = 18;
export const GROUP_GAP = 57;
/** The most of each the shelf shows: more than this is a library, not a glance. */
const WORK_MAX = 4;
const PROJECT_MAX = 3;
/** The hero's scale, at its leanest and at its most generous. */
export const HERO_MIN = 0.62;
const HERO_MAX = 1.08;
const HERO_ALONE = 1.3;
/** The sheet a diagram is drawn on, at its leanest and fullest. */
const SHEET_MIN = 74;
const SHEET_MAX = 96;
/** The hero scene's own height at scale 1, in px (`living-canvas.css`). */
export const MAP = 270;
/** What the shelf costs besides its sheets: a group's label, a tile's name and the line under it. */
export const SHELF_CHROME = 78;

/** The headline's size at hero scale `k` (the stylesheet reads the same number through `--hero`). */
export function headlineSize(k: number): number {
  return Math.round(30 + 28 * Math.min(k, 1.3));
}

/** What the pieces cost in height, by the hero's scale `k` and the sheet's height. */
function heights(k: number, sheet: number, words: { eyebrow: boolean; subtitle: boolean }, shelf: boolean, lines: number) {
  const lead = Math.round(4 + 12 * k);
  const eyebrow = words.eyebrow ? 12 + Math.round(14 * k) : 0;
  const headline = lines * Math.round(headlineSize(k) * 1.15);
  const subtitle = words.subtitle ? 20 + Math.round(20 * k) : 0;
  const map = Math.round(MAP * k) + Math.round(14 * k);
  const below = shelf ? Math.round(10 + 14 * k) + SHELF_CHROME + sheet : 0;
  const foot = Math.round(16 + 10 * k);
  return lead + eyebrow + headline + subtitle + map + below + foot;
}

/** How wide a shelf of `work` and `projects` tiles is. */
export function shelfWidth(work: number, projects: number, tile = TILE): number {
  const groups = (work > 0 ? 1 : 0) + (projects > 0 ? 1 : 0);
  const tiles = work + projects;
  if (tiles === 0) return 0;
  return tiles * tile + (tiles - groups) * TILE_GAP + (groups === 2 ? GROUP_GAP : 0);
}

/**
 * How many of each the stage's width holds. Diagrams come before projects, but neither crowds the
 * other out: projects give way first down to two, then diagrams down to three, then each to one.
 */
function counts(stage: number, work: number, projects: number, tile: number): { workCount: number; projectCount: number } {
  let workCount = Math.min(work, WORK_MAX);
  let projectCount = Math.min(projects, PROJECT_MAX);
  const over = () => shelfWidth(workCount, projectCount, tile) > stage;
  while (over() && projectCount > 2) projectCount -= 1;
  while (over() && workCount > 3) workCount -= 1;
  while (over() && projectCount > 1) projectCount -= 1;
  while (over() && workCount > 1) workCount -= 1;
  return { workCount, projectCount };
}

export function fitHome({ width, height, work, projects, lines = 1 }: HomeInput): HomeFit {
  const stage = Math.max(280, Math.min(STAGE_MAX, width - SIDE * 2));
  const layout: HomeFit['layout'] = work + projects > 0 ? 'shelf' : 'bare';
  // One size of tile, but for a window so narrow that not even one of each would fit side by side.
  const tile = shelfWidth(Math.min(work, 1), Math.min(projects, 1)) > stage ? TILE_MIN : TILE;
  const base = { layout, tile, ...counts(stage, work, projects, tile) };

  const room = Math.max(0, height);
  const steps = (from: number) => {
    const found: number[] = [];
    for (let k = from; k >= HERO_MIN - 1e-9; k -= 0.02) found.push(Math.round(k * 100) / 100);
    return found;
  };
  const wordings = [
    { eyebrow: true, subtitle: true },
    { eyebrow: false, subtitle: false },
  ];
  const shelf = layout === 'shelf';
  // Richest first: the hero as large as it may be with every word, then smaller, then without the
  // words. The previews keep their leanest height while the hero is looked for, and are given what
  // is left over afterward.
  // A window with room to spare gives it to the hero, but only once the previews are at their fullest.
  for (const k of shelf ? steps(HERO_MAX).filter((step) => step > 1) : []) {
    if (heights(k, SHEET_MAX, wordings[0]!, true, lines) > room) continue;
    const spare = room - heights(k, SHEET_MAX, wordings[0]!, true, lines);
    return { ...base, hero: k, ...wordings[0]!, note: true, sheet: SHEET_MAX, air: Math.max(0, Math.min(34, Math.floor(spare / 5))), scrolls: false };
  }
  for (const words of wordings) {
    for (const k of steps(shelf ? 1 : HERO_ALONE)) {
      if (heights(k, SHEET_MIN, words, shelf, lines) > room) continue;
      let sheet = SHEET_MIN;
      while (sheet < SHEET_MAX && heights(k, sheet + 1, words, shelf, lines) <= room) sheet += 1;
      const spare = room - heights(k, sheet, words, shelf, lines);
      return { ...base, hero: k, ...words, note: k >= 0.8, sheet, air: Math.max(0, Math.min(34, Math.floor(spare / 5))), scrolls: false };
    }
  }
  return { ...base, hero: HERO_MIN, eyebrow: false, subtitle: false, note: false, sheet: SHEET_MIN, air: 0, scrolls: true };
}
