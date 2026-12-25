import type { DraftNode } from './types';

/**
 * Where an Actor's figure stands in its box: the person, the monitor, the phone, near the top of
 * the box and centred in it, with the name underneath.
 *
 * Lives in `document/` rather than beside the renderer for the reason `dataStoreGeometry.ts` does: it
 * is *placement* knowledge. An Actor is drawn without a card by default, so its box is nothing
 * anyone can see, and every connector into a person stopped at the edge of it: thirty pixels short
 * of the shoulders, and forty-six short of a phone. `anchorBandOf` reads this so they reach the
 * figure, and `nodes/describe.ts` draws from the same numbers.
 */

export type ActorFigureKind = NonNullable<DraftNode['actorKind']>;

/** The figure's top edge, from the box's top, at its normal size, and how tall every kind stands. */
export const ACTOR_FIGURE_TOP = 13;
export const ACTOR_FIGURE_HEIGHT = 41;

/**
 * How far either side of its centre each kind's figure reaches at its normal size: the bust's
 * shoulders, the monitor, the phone, the outer two of a group, the tower and wing of a third party,
 * a robot's ears.
 */
export const ACTOR_FIGURE_REACH: Record<ActorFigureKind, number> = { human: 30, system: 29, device: 13, group: 34, thirdParty: 24, agent: 26 };

/**
 * How far up and down each figure's side an end may sit, from the figure's top at its normal size: a
 * person from the brow to the foot of the shoulders, a monitor on its screen and not on the stand
 * under it, a robot on its head and not on its aerial.
 */
const ACTOR_SIDES: Record<ActorFigureKind, { first: number; last: number }> = {
  human: { first: 2, last: 40 },
  group: { first: 7, last: 40 },
  thirdParty: { first: 4, last: 40 },
  agent: { first: 13, last: 38 },
  device: { first: 2, last: 39 },
  system: { first: 2, last: 29 },
};

/** The least a figure's side points are kept apart, at its normal size. */
const ACTOR_POINTS_APART = 7;

/** One line of the words under a figure: how far either side of the box's centre it reaches, and where
 *  it is set, from the box's top. */
export interface WordLine {
  half: number;
  top: number;
  bottom: number;
}

/** How a figure stands: the scale it is drawn at, how far below its box's top it starts, and the
 *  lines of its name and description, top to bottom. */
export interface ActorStanding {
  scale: number;
  top: number;
  words: readonly WordLine[];
}

/** What of an Actor decides how its figure stands: the box, and the words that take room in it. */
export interface ActorShape {
  width: number;
  height: number;
  actorKind?: string;
  text?: string;
  technology?: string;
  description?: string;
}

let stand: ((shape: ActorShape) => ActorStanding) | null = null;
let stands = 0;
const stood = new Map<string, ActorStanding>();

/**
 * Gives this module the arrangement the drawing uses. A figure grows into the height its name and
 * description leave, and nothing in `document/` can measure a font, so the module that lays the
 * words out (`nodes/describe.ts`) hands over where it would stand the figure itself. Without it (a
 * migration, a test of the geometry alone) a one-line name is allowed for instead.
 */
export function setActorStanding(standing: ((shape: ActorShape) => ActorStanding) | null): void {
  stand = standing;
  stands += 1;
  stood.clear();
}

/** Goes up whenever figures are stood another way, as `wordsMeasured` does for the words of a glyph. */
export const actorsStood = (): number => stands;

/** The scale and the top a figure is drawn at. Asked for on every route, so kept. */
export function actorStandingOf(shape: ActorShape): ActorStanding {
  const key = `${shape.actorKind ?? ''}|${shape.width}|${shape.height}|${shape.text ?? ''}\u0000${shape.technology ?? ''}\u0000${shape.description ?? ''}`;
  let standing = stood.get(key);
  if (!standing) {
    standing = stand ? stand(shape) : { scale: 1, top: Math.max(ACTOR_FIGURE_TOP, Math.floor((shape.height - 66) / 2)), words: [] };
    // A diagram's worth and more: cleared whole when it fills, since what is in it is cheap to work out again.
    if (stood.size >= 4096) stood.clear();
    stood.set(key, standing);
  }
  return standing;
}

export interface ActorFigureBounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
  /** What the side points are spread along (`sidePoints`), and how far up and down it an end may sit. */
  sides: { from: number; to: number; first: number; last: number };
  /** From the first line of the words under it to the last, and how far either side of the box's
   *  centre the widest of them reaches, when there are any. */
  words?: { first: number; last: number; half: number };
}

/** The box an Actor's figure is drawn in, in the same coordinates as the node. */
export function actorFigureBounds(node: { x: number; y: number } & ActorShape): ActorFigureBounds {
  const kind = (node.actorKind ?? 'human') as ActorFigureKind;
  const { scale, top: down, words } = actorStandingOf(node);
  const reach = ACTOR_FIGURE_REACH[kind] * scale;
  const centre = node.x + node.width / 2;
  const top = node.y + down;
  const first = top + ACTOR_SIDES[kind].first * scale;
  const last = top + ACTOR_SIDES[kind].last * scale;
  return {
    left: centre - reach,
    right: centre + reach,
    top,
    bottom: top + ACTOR_FIGURE_HEIGHT * scale,
    sides: { ...sidePoints(node, first, last, ACTOR_POINTS_APART * scale), first, last },
    ...(words.length ? { words: { first: node.y + words[0]!.top, last: node.y + words[words.length - 1]!.bottom, half: Math.max(...words.map((line) => line.half)) } } : {}),
  };
}

/**
 * Where a figure's side points go: the quarter, the middle and the three quarters of its box, where
 * they were when its connectors stopped at the edge of it, brought onto the figure and kept apart.
 *
 * Their heights are what a person lined other shapes up with. In a box of the usual size the first
 * two are on the figure as they stand, so a line that ran level into a person still does and only
 * reaches further; a person with a description has a taller box, whose middle is under their feet,
 * and those points are the nearest the figure comes to it.
 *
 * Returned as the stretch the three are spread along evenly (`bandSpan`), which may run on past the
 * figure at the foot: an end is never placed on the part that does (`last`).
 */
function sidePoints(box: { y: number; height: number }, first: number, last: number, apart: number): { from: number; to: number } {
  const lowest = Math.min(box.y + box.height * 0.75, last);
  const middle = Math.max(first + apart, Math.min(box.y + box.height / 2, lowest - apart));
  const highest = Math.max(first, Math.min(box.y + box.height * 0.25, middle - apart));
  const step = middle - highest;
  return { from: highest - step, to: middle + step * 2 };
}

/**
 * Whether an Actor is a figure standing on the canvas, with nothing drawn round it. The other look,
 * a card with the figure on it, is what diagrams from before this one was the default still have:
 * their connectors meet the card.
 */
export function standsBare(node: { type?: string; actorFrame?: string }): boolean {
  return node.type === 'actor' && node.actorFrame === 'borderless';
}
