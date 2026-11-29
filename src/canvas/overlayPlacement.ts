/**
 * Where a canvas editor sits — pure, screen-space placement for the contextual popovers that edit
 * what's selected (a connector's options, and the editors that follow its lead).
 *
 * Every box the placer is given belongs to one class, and the classes are the whole rule:
 *
 * - `protected` — what the person may reach for next: a selected connector's ends and bend handles,
 *   its label and chips, and while a drag runs, the pointer and the shape it's about to drop on.
 *   An editor placed here never covers one, whatever else gives way.
 * - `exclusions` — the editor's own chrome over the canvas (the Depth chip, the Flows panel…). Never
 *   covered either.
 * - `soft` — diagram content. Covered as little as possible, weighted by how much it matters.
 *
 * When nothing fits as it is, the editor gives ground in one fixed order, never by covering a
 * protected box: full size, then its companion folded inline, then a scrolling (compact) body, then
 * docked in a corner of the canvas, then retracted to its header, then tucked to a small tab — and
 * when even that has nowhere to go, `away` (the caller hands it to the status bar). Within a tier,
 * the least diagram covered wins, then the shortest reach from the anchor, then the order the caller
 * prefers sides in: the same inputs give the same answer on any machine, whatever order they came in.
 *
 * Stability: a placement already shown is kept while it stays valid and no other spot in its tier
 * uncovers noticeably more (`SOFT_TOLERANCE`); a newcomer must also be clear with a margin to spare,
 * so a box drifting a pixel at a boundary never flips the editor back and forth. Leaving a fallback
 * tier (docked, retracted, tucked) for a better one takes two passes that agree (`confirm`).
 */
import { clamp, inflate, overlapArea, type Box } from '../lib/math';

export type { Box };

export type OverlaySide = 'above' | 'below' | 'right' | 'left' | 'above-right' | 'above-left' | 'below-right' | 'below-left';
export type OverlayName = OverlaySide | 'manual' | 'docked' | 'retracted' | 'tucked' | 'away';
export type OverlayPresentation = 'full' | 'compact' | 'retracted' | 'tucked' | 'away';
export type CompanionSide = 'right' | 'left' | 'inline';

export interface WeightedBox {
  box: Box;
  weight: number;
}

export interface OverlaySize {
  width: number;
  height: number;
}

export interface OverlayCompanion extends OverlaySize {
  /** Where it lines up with the panel: its top, measured from the panel's top. */
  top: number;
  gap: number;
}

export interface OverlayPlacementInput {
  /** What the editor belongs to: a connector's label, a shape's box. */
  anchor: Box;
  /** The panel's natural size — never the size a previous placement clamped it to. */
  size: OverlaySize;
  /** The retracted header strip, and the tucked tab. */
  header: OverlaySize;
  tab: OverlaySize;
  /** The least a compact body may be cut to and still be worth showing. */
  minHeight: number;
  companion?: OverlayCompanion | null;
  protected: readonly Box[];
  exclusions: readonly Box[];
  soft: readonly WeightedBox[];
  /** The canvas, already inset by its margin and clear of the toolbar. */
  bounds: Box;
  gap: number;
  /** The sides to try, most preferred first. */
  order: readonly OverlaySide[];
  current?: OverlayPlacementResult | null;
  /** Where the person moved the panel to: its top-left, as an offset from the anchor's centre. */
  preferred?: { dx: number; dy: number } | null;
  /** A drag is under way near the panel: give it the canvas, keeping only the header. */
  retract?: boolean;
}

export interface OverlayPlacementResult {
  name: OverlayName;
  presentation: OverlayPresentation;
  tier: number;
  /** The panel's top-left. */
  x: number;
  y: number;
  /** Present when the body must scroll to fit (compact, docked). */
  maxHeight?: number;
  companionSide: CompanionSide;
  /** The companion's top, from the panel's top; and how tall it may be. */
  companionTop: number;
  companionMaxHeight?: number;
  /** The small pointer toward the anchor: only for a side placement at full or compact size. */
  caret: { edge: 'top' | 'bottom' | 'left' | 'right'; offset: number } | null;
  /** Everything the editor covers, companion included. */
  footprint: Box;
  /** The anchor is outside the canvas: keep the panel where it was, unshown. */
  hidden: boolean;
  /** A better tier was found while in a fallback tier: one more agreeing pass moves there. */
  confirm?: number;
}

/** Square pixels of extra coverage a placement accepts before leaving one it already holds. */
export const SOFT_TOLERANCE = 600;
/** How much clear room a newcomer needs beyond its own box to replace the placement shown. */
const CHALLENGER_MARGIN = 6;
/** What losing the caret is worth, in square pixels of diagram covered. Only side placements at full
 *  or compact size are weighed: the fallbacks are ranked among themselves, where none has one. */
const CARETLESS_COST = 2400;
/** Slots along each canvas edge for a header or tab that has nowhere better to go. */
const EDGE_SLOTS = 8;

const SIDE_OF_PRESENTATION = { full: 0, compact: 2 } as const;
/** Tiers, in the one order the editor gives ground in. */
export const TIERS = {
  fullBeside: 0,
  fullInline: 1,
  compactBeside: 2,
  compactInline: 3,
  docked: 4,
  retracted: 5,
  tucked: 6,
  away: 7,
} as const;

interface Candidate {
  name: OverlayName;
  presentation: OverlayPresentation;
  tier: number;
  x: number;
  y: number;
  width: number;
  height: number;
  maxHeight?: number;
  companionSide: CompanionSide;
  companionTop: number;
  companionMaxHeight?: number;
  companionBox: Box | null;
  index: number;
}

interface Scored extends Candidate {
  footprint: Box;
  hard: number;
  soft: number;
  distance: number;
}

const right = (box: Box) => box.x + box.width;
const bottom = (box: Box) => box.y + box.height;
const centreX = (box: Box) => box.x + box.width / 2;
const centreY = (box: Box) => box.y + box.height / 2;

function union(a: Box, b: Box | null): Box {
  if (!b) return a;
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, width: Math.max(right(a), right(b)) - x, height: Math.max(bottom(a), bottom(b)) - y };
}

/** Integer overlap with every hard box, summed — the same total in any input order. */
function hardOverlap(box: Box, hard: readonly Box[]): number {
  let total = 0;
  for (const other of hard) total += Math.round(overlapArea(box, other));
  return total;
}

function softCost(box: Box, soft: readonly WeightedBox[]): number {
  let total = 0;
  for (const { box: other, weight } of soft) total += Math.round(overlapArea(box, other) * weight);
  return total;
}

/** The gap between the anchor and the nearest edge of `box`, 0 when they touch or overlap. */
function reach(anchor: Box, box: Box): number {
  const dx = Math.max(0, box.x - right(anchor), anchor.x - right(box));
  const dy = Math.max(0, box.y - bottom(anchor), anchor.y - bottom(box));
  return Math.hypot(dx, dy);
}

/** The room a side leaves for the panel's height, between the anchor and the canvas edge. */
function roomFor(side: OverlaySide, anchor: Box, bounds: Box, gap: number): number {
  if (side.startsWith('above')) return anchor.y - gap - bounds.y;
  if (side.startsWith('below')) return bottom(bounds) - bottom(anchor) - gap;
  return bounds.height;
}

/** The panel's top-left on a side of the anchor, before sliding or clamping. */
function originFor(side: OverlaySide, anchor: Box, width: number, height: number, gap: number): { x: number; y: number } {
  switch (side) {
    case 'above':
      return { x: centreX(anchor) - width / 2, y: anchor.y - gap - height };
    case 'below':
      return { x: centreX(anchor) - width / 2, y: bottom(anchor) + gap };
    case 'right':
      return { x: right(anchor) + gap, y: centreY(anchor) - height / 2 };
    case 'left':
      return { x: anchor.x - gap - width, y: centreY(anchor) - height / 2 };
    case 'above-right':
      return { x: right(anchor) + gap, y: anchor.y - gap - height };
    case 'above-left':
      return { x: anchor.x - gap - width, y: anchor.y - gap - height };
    case 'below-right':
      return { x: right(anchor) + gap, y: bottom(anchor) + gap };
    case 'below-left':
      return { x: anchor.x - gap - width, y: bottom(anchor) + gap };
  }
}

/** The companion's box beside a panel at `x, y`, kept inside the canvas. */
function companionBeside(
  side: 'right' | 'left',
  x: number,
  y: number,
  width: number,
  companion: OverlayCompanion,
  bounds: Box,
  alignTop: boolean,
): { box: Box; top: number; maxHeight?: number } {
  const height = Math.min(companion.height, bounds.height);
  const wanted = y + (alignTop ? 0 : companion.top);
  const top = clamp(wanted, bounds.y, bottom(bounds) - height);
  const cx = side === 'right' ? x + width + companion.gap : x - companion.gap - companion.width;
  return {
    box: { x: cx, y: top, width: companion.width, height },
    top: top - y,
    ...(height < companion.height ? { maxHeight: height } : {}),
  };
}

/** A footprint's left edge for a panel at `x` — a companion on the left reaches further out. */
const footprintOffset = (companionSide: CompanionSide, companion: OverlayCompanion | null | undefined) =>
  companionSide === 'left' && companion ? companion.width + companion.gap : 0;

/**
 * Slides a side placement along its cross axis to the nearest spot clear of every hard box, then,
 * if none is, steps it past them in its own direction. Positions derived from the hard boxes are
 * sorted before choosing, so input order never changes the answer.
 */
function settle(
  side: OverlaySide,
  start: { x: number; y: number },
  footWidth: number,
  footHeight: number,
  offset: number,
  hard: readonly Box[],
  bounds: Box,
  gap: number,
): { x: number; y: number } {
  const clampX = (x: number) => clamp(x, bounds.x + offset, Math.max(bounds.x + offset, right(bounds) - footWidth + offset));
  const clampY = (y: number) => clamp(y, bounds.y, Math.max(bounds.y, bottom(bounds) - footHeight));
  const boxAt = (x: number, y: number): Box => ({ x: x - offset, y, width: footWidth, height: footHeight });
  const clear = (x: number, y: number) => hardOverlap(boxAt(x, y), hard) === 0;
  const across = side === 'above' || side === 'below';
  const along = side === 'left' || side === 'right';
  let x = clampX(start.x);
  let y = clampY(start.y);
  if (clear(x, y)) return { x, y };
  if (across || along) {
    const options: number[] = [];
    for (const box of hard) {
      if (across && (bottom(box) <= y || box.y >= y + footHeight)) continue;
      if (along && (right(box) <= x - offset || box.x >= x - offset + footWidth)) continue;
      if (across) options.push(clampX(box.x - gap - footWidth + offset), clampX(right(box) + gap + offset));
      else options.push(clampY(box.y - gap - footHeight), clampY(bottom(box) + gap));
    }
    const ideal = across ? x : y;
    options.sort((a, b) => Math.abs(a - ideal) - Math.abs(b - ideal) || a - b);
    for (const option of options) {
      if (across ? clear(option, y) : clear(x, option)) return across ? { x: option, y } : { x, y: option };
    }
  }
  // Step past whatever is in the way, in the side's own direction — the box reaching furthest that
  // way first, so the order boxes arrived in doesn't matter. Bounded by the number of boxes.
  for (let pass = 0; pass <= hard.length; pass++) {
    const blocking = hard.filter((box) => overlapArea(boxAt(x, y), box) > 0);
    if (blocking.length === 0) break;
    if (side.startsWith('above')) y = Math.min(...blocking.map((box) => box.y)) - gap - footHeight;
    else if (side.startsWith('below')) y = Math.max(...blocking.map(bottom)) + gap;
    else if (side.endsWith('left') || side === 'left') x = Math.min(...blocking.map((box) => box.x)) - gap - footWidth + offset;
    else x = Math.max(...blocking.map(right)) + gap + offset;
  }
  return { x: clampX(x), y: clampY(y) };
}

/**
 * A side placement slid along its own edge to the nearest spot that covers no diagram at all and no
 * hard box, keeping the anchor's centre within its span so its caret still points there. Candidate
 * positions come from the soft boxes' edges, sorted, so input order never matters. Null if none.
 */
function slideClear(
  side: OverlaySide,
  spot: { x: number; y: number },
  footWidth: number,
  footHeight: number,
  offset: number,
  size: OverlaySize,
  anchor: Box,
  hard: readonly Box[],
  soft: readonly WeightedBox[],
  bounds: Box,
  gap: number,
): { x: number; y: number } | null {
  const across = side === 'above' || side === 'below';
  if (!across && side !== 'left' && side !== 'right') return null;
  const boxAt = (x: number, y: number): Box => ({ x: x - offset, y, width: footWidth, height: footHeight });
  const options: number[] = [];
  for (const { box } of soft) {
    if (across) options.push(box.x - gap - footWidth + offset, right(box) + gap + offset);
    else options.push(box.y - gap - footHeight, bottom(box) + gap);
  }
  const ideal = across ? spot.x : spot.y;
  options.sort((a, b) => Math.abs(a - ideal) - Math.abs(b - ideal) || a - b);
  const caretMargin = 16;
  for (const option of options) {
    const x = across ? option : spot.x;
    const y = across ? spot.y : option;
    if (x - offset < bounds.x || x - offset + footWidth > right(bounds) || y < bounds.y || y + footHeight > bottom(bounds)) continue;
    const along = across ? centreX(anchor) - x : centreY(anchor) - y;
    if (along < caretMargin || along > (across ? size.width : footHeight) - caretMargin) continue;
    const box = boxAt(x, y);
    if (hardOverlap(box, hard) === 0 && softCost(box, soft) === 0) return { x, y };
  }
  return null;
}

/** Diagram weighed this heavily is worth stepping past, not just covering less of. */
const HEAVY = 4;

function sideCandidates(input: OverlayPlacementInput, hard: readonly Box[]): Candidate[] {
  const { anchor, size, minHeight, companion, bounds, gap } = input;
  const heavy = input.soft.filter((item) => item.weight >= HEAVY).map((item) => item.box);
  const out: Candidate[] = [];
  for (const side of input.order) {
    const room = roomFor(side, anchor, bounds, gap);
    for (const presentation of ['full', 'compact'] as const) {
      const modes: CompanionSide[] = !companion
        ? ['right']
        : side.endsWith('left') ? ['left', 'right', 'inline'] : ['right', 'left', 'inline'];
      for (const companionSide of modes) {
        const inline = Boolean(companion) && companionSide === 'inline';
        const extra = inline ? companion!.height + companion!.gap : 0;
        let mainHeight = size.height;
        // A body that fits whole has nothing to scroll.
        if (presentation === 'compact' && room >= size.height + extra) continue;
        if (presentation === 'compact') {
          mainHeight = Math.min(size.height, room - extra);
          if (mainHeight < minHeight) continue;
        }
        const height = mainHeight + extra;
        const offset = footprintOffset(companionSide, companion);
        const footWidth = size.width + (companion && !inline ? companion.width + companion.gap : 0);
        const start = originFor(side, anchor, size.width, height, gap);
        // Two spots per side: right at the anchor, and stepped just past the heaviest diagram (the
        // connector's own shapes) — near enough to keep pointing at it, clear of what it joins.
        const settled = settle(side, start, footWidth, height, offset, hard, bounds, gap);
        const spots = [settled];
        if (heavy.length > 0) {
          const past = settle(side, start, footWidth, height, offset, [...hard, ...heavy], bounds, gap);
          if (past.x !== settled.x || past.y !== settled.y) spots.push(past);
        }
        // And slid along its side off the diagram altogether, while it still points at the anchor.
        for (const spot of [...spots]) {
          const clear = slideClear(side, spot, footWidth, height, offset, size, anchor, hard, input.soft, bounds, gap);
          if (clear && (clear.x !== spot.x || clear.y !== spot.y)) spots.push(clear);
        }
        for (const placed of spots) {
        const beside = companion && !inline
          ? companionBeside(companionSide as 'left' | 'right', placed.x, placed.y, size.width, companion, bounds, presentation === 'compact')
          : null;
        out.push({
          name: side,
          presentation,
          tier: SIDE_OF_PRESENTATION[presentation] + (inline ? 1 : 0),
          x: placed.x,
          y: placed.y,
          width: size.width,
          height,
          ...(presentation === 'compact' ? { maxHeight: mainHeight } : {}),
          companionSide: companion ? companionSide : 'right',
          // Folded inline, the companion hangs just under the panel's body.
          companionTop: beside ? beside.top : inline ? mainHeight + companion!.gap : 0,
          ...(beside?.maxHeight !== undefined ? { companionMaxHeight: beside.maxHeight } : {}),
          companionBox: beside ? beside.box : null,
          index: out.length,
        });
        }
      }
    }
  }
  return out;
}

/** The four corners of the canvas, nearest the anchor first — the docked fallback. */
function cornerOrigins(input: OverlayPlacementInput, width: number, height: number): { x: number; y: number }[] {
  const { bounds, anchor } = input;
  const corners = [
    { x: bounds.x, y: bounds.y },
    { x: right(bounds) - width, y: bounds.y },
    { x: bounds.x, y: bottom(bounds) - height },
    { x: right(bounds) - width, y: bottom(bounds) - height },
  ];
  const ax = centreX(anchor);
  const ay = centreY(anchor);
  return corners
    .map((corner, index) => ({ corner, index, distance: Math.hypot(corner.x + width / 2 - ax, corner.y + height / 2 - ay) }))
    .sort((a, b) => a.distance - b.distance || a.index - b.index)
    .map(({ corner }) => corner);
}

function dockedCandidates(input: OverlayPlacementInput): Candidate[] {
  const { size, companion, bounds, minHeight } = input;
  const extra = companion ? companion.height + companion.gap : 0;
  const mainHeight = Math.min(size.height, bounds.height - extra);
  if (mainHeight < minHeight || size.width > bounds.width) return [];
  const height = mainHeight + extra;
  return cornerOrigins(input, size.width, height).map((origin, index) => ({
    name: 'docked',
    presentation: mainHeight < size.height ? 'compact' : 'full',
    tier: TIERS.docked,
    x: origin.x,
    y: origin.y,
    width: size.width,
    height,
    ...(mainHeight < size.height ? { maxHeight: mainHeight } : {}),
    companionSide: 'inline',
    companionTop: companion ? mainHeight + companion.gap : 0,
    companionBox: null,
    index,
  }));
}

/** Small boxes (a header, a tab): beside the anchor, in a corner, or along an edge of the canvas. */
function smallCandidates(input: OverlayPlacementInput, size: OverlaySize, kind: 'retracted' | 'tucked', hard: readonly Box[]): Candidate[] {
  const { anchor, bounds, gap, current } = input;
  const origins: { x: number; y: number }[] = [];
  // Retracting during a drag: where the panel already is, first — the least movement there is.
  if (kind === 'retracted' && current && !current.hidden && current.presentation !== 'away') origins.push({ x: current.x, y: current.y });
  for (const side of input.order) origins.push(settle(side, originFor(side, anchor, size.width, size.height, gap), size.width, size.height, 0, hard, bounds, gap));
  origins.push(...cornerOrigins(input, size.width, size.height));
  const spanX = Math.max(0, bounds.width - size.width);
  const spanY = Math.max(0, bounds.height - size.height);
  for (let i = 0; i <= EDGE_SLOTS; i++) {
    const t = i / EDGE_SLOTS;
    origins.push(
      { x: bounds.x + spanX * t, y: bounds.y },
      { x: bounds.x + spanX * t, y: bottom(bounds) - size.height },
      { x: bounds.x, y: bounds.y + spanY * t },
      { x: right(bounds) - size.width, y: bounds.y + spanY * t },
    );
  }
  return origins.map((origin, index) => ({
    name: kind,
    presentation: kind,
    tier: kind === 'retracted' ? TIERS.retracted : TIERS.tucked,
    x: clamp(origin.x, bounds.x, Math.max(bounds.x, right(bounds) - size.width)),
    y: clamp(origin.y, bounds.y, Math.max(bounds.y, bottom(bounds) - size.height)),
    width: size.width,
    height: size.height,
    companionSide: 'inline',
    companionTop: 0,
    companionBox: null,
    index,
  }));
}

function manualCandidate(input: OverlayPlacementInput): Candidate[] {
  const { preferred, anchor, size, companion, bounds, minHeight } = input;
  if (!preferred) return [];
  const x = centreX(anchor) + preferred.dx;
  const y = centreY(anchor) + preferred.dy;
  // Where the person put it, whole if it fits there, its body scrolling if not.
  const room = bottom(bounds) - y;
  const modes: CompanionSide[] = companion ? ['right', 'left', 'inline'] : ['right'];
  const out: Candidate[] = [];
  for (const companionSide of modes) {
    const inline = Boolean(companion) && companionSide === 'inline';
    const extra = inline ? companion!.height + companion!.gap : 0;
    const mainHeight = Math.min(size.height, room - extra);
    if (mainHeight < Math.min(minHeight, size.height)) continue;
    const compact = mainHeight < size.height;
    const beside = companion && !inline ? companionBeside(companionSide as 'left' | 'right', x, y, size.width, companion, bounds, compact) : null;
    out.push({
      name: 'manual',
      presentation: compact ? 'compact' : 'full',
      tier: (compact ? TIERS.compactBeside : TIERS.fullBeside) + (inline ? 1 : 0),
      x,
      y,
      width: size.width,
      height: mainHeight + extra,
      ...(compact ? { maxHeight: mainHeight } : {}),
      companionSide: companion ? companionSide : 'right',
      companionTop: beside ? beside.top : inline ? mainHeight + companion!.gap : 0,
      ...(beside?.maxHeight !== undefined ? { companionMaxHeight: beside.maxHeight } : {}),
      companionBox: beside ? beside.box : null,
      index: -1 - out.length,
    });
  }
  return out;
}

function score(candidate: Candidate, input: OverlayPlacementInput, hard: readonly Box[]): Scored {
  const panel = { x: candidate.x, y: candidate.y, width: candidate.width, height: candidate.height };
  const footprint = union(panel, candidate.companionBox);
  const inside = footprint.x >= input.bounds.x - 0.5 && footprint.y >= input.bounds.y - 0.5 &&
    right(footprint) <= right(input.bounds) + 0.5 && bottom(footprint) <= bottom(input.bounds) + 0.5;
  return {
    ...candidate,
    footprint,
    // Outside the canvas is as bad as covering a control: the panel would be clipped.
    hard: hardOverlap(footprint, hard) + (inside ? 0 : 1),
    // A spot with no pointer back to the anchor (a diagonal, or a side slid past it) has to uncover
    // clearly more of the diagram to win over one that keeps it.
    soft: softCost(footprint, input.soft) + (pointsAt(candidate, input.anchor) ? 0 : CARETLESS_COST),
    distance: Math.round(reach(input.anchor, footprint) / 4),
  };
}

const better = (a: Scored, b: Scored) =>
  a.tier - b.tier || Math.round(a.soft / 100) - Math.round(b.soft / 100) || a.distance - b.distance || a.index - b.index;

const pointsAt = (candidate: Candidate, anchor: Box) =>
  (candidate.presentation !== 'full' && candidate.presentation !== 'compact') || candidate.name === 'manual' || candidate.name === 'docked' ||
  caretFor(candidate, anchor) !== null;

function caretFor(chosen: Candidate, anchor: Box): OverlayPlacementResult['caret'] {
  if (chosen.presentation !== 'full' && chosen.presentation !== 'compact') return null;
  const edge = chosen.name === 'above' ? 'bottom' : chosen.name === 'below' ? 'top' : chosen.name === 'right' ? 'left' : chosen.name === 'left' ? 'right' : null;
  if (!edge) return null;
  const vertical = edge === 'top' || edge === 'bottom';
  const length = vertical ? chosen.width : chosen.height;
  const along = vertical ? centreX(anchor) - chosen.x : centreY(anchor) - chosen.y;
  // A caret pointing past the panel's own end points at nothing: none, rather than a wrong one.
  if (along < 12 || along > length - 12) return null;
  return { edge, offset: Math.round(clamp(along, 16, length - 16)) };
}

function resultOf(chosen: Scored, input: OverlayPlacementInput, confirm?: number): OverlayPlacementResult {
  return {
    name: chosen.name,
    presentation: chosen.presentation,
    tier: chosen.tier,
    x: Math.round(chosen.x),
    y: Math.round(chosen.y),
    ...(chosen.maxHeight !== undefined ? { maxHeight: Math.floor(chosen.maxHeight) } : {}),
    companionSide: chosen.companionSide,
    companionTop: Math.round(chosen.companionTop),
    ...(chosen.companionMaxHeight !== undefined ? { companionMaxHeight: Math.floor(chosen.companionMaxHeight) } : {}),
    caret: caretFor(chosen, input.anchor),
    footprint: chosen.footprint,
    hidden: false,
    ...(confirm !== undefined ? { confirm } : {}),
  };
}

function awayResult(input: OverlayPlacementInput): OverlayPlacementResult {
  const { bounds } = input;
  return {
    name: 'away',
    presentation: 'away',
    tier: TIERS.away,
    x: Math.round(bounds.x),
    y: Math.round(bounds.y),
    companionSide: 'inline',
    companionTop: 0,
    caret: null,
    footprint: { x: bounds.x, y: bounds.y, width: 0, height: 0 },
    hidden: false,
  };
}

/** Is `box` far enough inside the canvas to be worth pointing at? */
const onCanvas = (box: Box, bounds: Box) =>
  right(box) > bounds.x && box.x < right(bounds) && bottom(box) > bounds.y && box.y < bottom(bounds);

export function placeOverlay(input: OverlayPlacementInput): OverlayPlacementResult {
  const { current } = input;
  if (!onCanvas(input.anchor, input.bounds)) {
    return current ? { ...current, hidden: true } : { ...awayResult(input), hidden: true };
  }
  // The editor never covers what it belongs to, either.
  const hard = [...input.protected, ...input.exclusions, input.anchor];
  // A drag near the panel: only the small presentations are on offer, the spot it's in first.
  const pools: Candidate[][] = input.retract
    ? [smallCandidates(input, input.header, 'retracted', hard), smallCandidates(input, input.tab, 'tucked', hard)]
    : [
        [...manualCandidate(input), ...sideCandidates(input, hard)],
        dockedCandidates(input),
        smallCandidates(input, input.header, 'retracted', hard),
        smallCandidates(input, input.tab, 'tucked', hard),
      ];

  let best: Scored | undefined;
  const valid: Scored[] = [];
  const evaluated = new Set<number>();
  const evaluate = (index: number) => {
    evaluated.add(index);
    for (const candidate of pools[index] ?? []) {
      const scored = score(candidate, input, hard);
      if (scored.hard !== 0) continue;
      valid.push(scored);
      if (!best || better(scored, best) < 0) best = scored;
    }
  };
  for (let index = 0; index < pools.length && !best; index++) evaluate(index);
  // The tier already shown is weighed too, even when a better one was found first: it may be kept.
  if (current && !current.hidden && current.presentation !== 'away') {
    const own = input.retract ? current.tier - TIERS.retracted : current.tier <= TIERS.compactInline ? 0 : current.tier - TIERS.docked + 1;
    if (own >= 0 && own < pools.length && !evaluated.has(own)) evaluate(own);
  }
  if (!best) return awayResult(input);

  // Retracting for a drag: right where the panel is, when that's clear — the least movement there is.
  if (input.retract && current) {
    const inPlace = valid.find((c) => c.name === 'retracted' && c.index === 0);
    if (inPlace) return resultOf(inPlace, input);
  }
  // A moved panel goes where it was put whenever that's clear: the person's choice, kept.
  // Whole or scrolling: the person's choice wins over any spot the placer would pick itself.
  const manual = input.retract ? undefined : valid.filter((c) => c.name === 'manual').sort(better)[0];
  const target = manual ?? best;
  const shown = current && current.presentation !== 'away' && !current.hidden ? current : null;
  // The one already shown, recomputed where it would be now.
  const held = shown
    ? valid
        .filter((c) => c.name === shown.name && c.presentation === shown.presentation && c.companionSide === shown.companionSide)
        .sort(better)[0]
    : undefined;
  // Leaving a fallback tier for a better one: only once two passes in a row agree.
  if (shown && shown.tier >= TIERS.docked && target.tier < shown.tier && !input.retract && shown.confirm !== target.tier) {
    const stay = held ?? valid.filter((c) => c.tier === shown.tier).sort(better)[0];
    if (stay) return resultOf(stay, input, target.tier);
  }
  if (manual) return resultOf(manual, input);
  if (shown) {
    if (held && held.tier <= best.tier && held.soft <= best.soft + SOFT_TOLERANCE) return resultOf(held, input);
    // A newcomer must be clear with room to spare — no flip-flop at a boundary.
    const roomy = valid
      .filter((c) => c.tier === best!.tier && hardOverlap(inflate(c.footprint, CHALLENGER_MARGIN), hard) === 0)
      .sort(better)[0];
    if (roomy) return resultOf(roomy, input);
  }
  return resultOf(best, input);
}

/** The hard boxes a placement was checked against, for callers that test against them. */
export function coversAny(box: Box, boxes: readonly Box[]): boolean {
  return hardOverlap(box, boxes) > 0;
}
