/**
 * How much of Home fits the window it is in: one pure answer from the space the stage has and what
 * there is to show, so the page composes itself to a single view instead of scrolling.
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
}

export interface HomeFit {
  /** Where the shelves sit: side by side, one over the other (a narrow window), or none yet. */
  layout: 'split' | 'stack' | 'bare';
  /** The hero's scale: 1 is the drawing as designed, less where room is short, more where it is spare. */
  hero: number;
  /** The words around the headline, kept while there is room for them. */
  eyebrow: boolean;
  subtitle: boolean;
  note: boolean;
  /** Width of one diagram tile and one project card, and the height of the sheet each is drawn on. */
  tile: number;
  card: number;
  sheet: number;
  /** How many of each the shelf shows. */
  workCount: number;
  projectCount: number;
  /** The width of the column the first shelf has: all there is for projects when they are all there is. */
  column: number;
  /** Spare height handed to the spaces between things, so a roomy window breathes. */
  air: number;
  /** The leanest composition still did not fit: the page scrolls. */
  scrolls: boolean;
}

/** The stage never stretches past this, so an ultrawide window gets margin, not width. */
export const STAGE_MAX = 1040;
/** Margins the stage keeps to the window's sides. */
const SIDE = 24;
/** Space between tiles in a row, and between the two shelves. */
const ROW_GAP = 18;
const SHELF_GAP = 44;
/** The least a tile or a card is drawn at. */
const TILE_MIN = 148;
const CARD_MIN = 140;
const TILE_MAX = 224;
/** The widest a row may be: more than this is a library, not a glance. */
const WORK_MAX = 4;
const PROJECT_MAX = 3;
/** The hero's scale, at its leanest and at its most generous. */
export const HERO_MIN = 0.62;
const HERO_MAX = 1;
const HERO_SPARE = 1.16;
const HERO_ALONE = 1.3;
/** The sheet a diagram is drawn on, at its leanest and fullest, as a share of the tile's width. */
const SHEET_MIN = 76;
const SHEET_MAX = 132;
const SHEET_RATIO = 0.6;
/** Below this stage width the shelves stack. */
const SPLIT_FROM = 640;

/** What the pieces cost in height, by the hero's scale `k` and the sheet's height. */
function heights(k: number, sheet: number, words: { eyebrow: boolean; subtitle: boolean }, shelves: 0 | 1 | 2) {
  const lead = Math.round(4 + 12 * k);
  const eyebrow = words.eyebrow ? 12 + Math.round(14 * k) : 0;
  const headline = Math.round(headlineSize(k) * 1.15);
  const subtitle = words.subtitle ? 20 + Math.round(12 * k) : 0;
  const map = Math.round(MAP * k) + Math.round(14 * k);
  const toShelf = Math.round(16 + 12 * k);
  const shelf = shelves === 0 ? 0 : toShelf + shelves * (SHELF_CHROME + sheet) + (shelves - 1) * 22;
  const foot = Math.round(16 + 10 * k);
  return lead + eyebrow + headline + subtitle + map + shelf + foot;
}

/** The hero scene's own height at scale 1, in px (`living-canvas.css`'s `--map`). */
export const MAP = 270;
/** What a shelf costs besides its sheet: header, the gap under it, the name and the line under that. */
export const SHELF_CHROME = 92;

/** The headline's size at hero scale `k` (the stylesheet reads the same number through `--hero`). */
export function headlineSize(k: number): number {
  return Math.round(30 + 28 * Math.min(k, 1.3));
}

export function fitHome({ width, height, work, projects }: HomeInput): HomeFit {
  const stage = Math.max(320, Math.min(STAGE_MAX, width - SIDE * 2));
  const something = work + projects > 0;
  const split = stage >= SPLIT_FROM;
  const layout: HomeFit['layout'] = !something ? 'bare' : split ? 'split' : 'stack';

  // Rows: how many tiles and cards the width holds, and how wide each is drawn.
  const workWidth = layout === 'split' ? Math.floor((stage - SHELF_GAP) * 0.62) : stage;
  const projectWidth = layout === 'split' ? stage - SHELF_GAP - workWidth : stage;
  const across = (room: number, least: number, most: number) => Math.max(1, Math.min(most, Math.floor((room + ROW_GAP) / (least + ROW_GAP))));
  const workAcross = across(workWidth, TILE_MIN, WORK_MAX);
  const projectAcross = across(projectWidth, CARD_MIN, PROJECT_MAX);
  const spread = (room: number, n: number, most: number) => Math.min(most, Math.floor((room - ROW_GAP * (n - 1)) / n));
  const tile = spread(workWidth, workAcross, TILE_MAX);
  const card = spread(projectWidth, projectAcross, TILE_MAX);
  const wanted = Math.max(SHEET_MIN, Math.min(SHEET_MAX, Math.round(tile * SHEET_RATIO)));

  const shelves: 0 | 1 | 2 = layout === 'bare' ? 0 : layout === 'split' ? 1 : (work > 0 ? 1 : 0) + (projects > 0 ? 1 : 0) === 2 ? 2 : 1;
  const top = layout === 'bare' ? HERO_ALONE : something && work + projects <= 2 ? HERO_SPARE : HERO_MAX;
  // Projects with no diagrams beside them take the wide column, and are drawn as large as diagrams are.
  const alone = layout !== 'bare' && work === 0 && projects > 0;
  const base = {
    layout,
    tile,
    card: alone ? tile : card,
    workCount: Math.min(work, workAcross),
    projectCount: Math.min(projects, alone ? workAcross : projectAcross),
    column: workWidth,
  };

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
  // Richest first: the hero as large as it may be with every word, then smaller, then without the
  // words. The previews keep their leanest height while the hero is looked for, and are given what
  // is left over afterward.
  for (const words of wordings) {
    for (const k of steps(top)) {
      if (heights(k, SHEET_MIN, words, shelves) > room) continue;
      let sheet = SHEET_MIN;
      while (sheet < wanted && heights(k, sheet + 1, words, shelves) <= room) sheet += 1;
      const spare = room - heights(k, sheet, words, shelves);
      return { ...base, hero: k, ...words, note: k >= 0.8, sheet, air: Math.max(0, Math.min(28, Math.floor(spare / 6))), scrolls: false };
    }
  }
  return { ...base, hero: HERO_MIN, eyebrow: false, subtitle: false, note: false, sheet: SHEET_MIN, air: 0, scrolls: true };
}
