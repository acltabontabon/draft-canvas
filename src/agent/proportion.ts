import { categoryOf } from '../document/connectorSemantics';
import { dataStoreScale, familyKindOf, isGlyphShape } from '../document/dataStoreGeometry';
import { defaultSizeFor } from '../document/factory';
import { bandWords } from '../document/queueGeometry';
import type { DraftDocument, DraftEdge, DraftNode } from '../document/types';
import { connectorCaptionText } from '../edges/captionText';
import { connectorRoutes } from '../edges/connectorRoutes';
import { routedLabel } from '../edges/edgeRoutes';
import { labelGroupPlan } from '../edges/labelGroups';
import { fittedConnectorCaption, layoutEdgeLabel } from '../edges/labelLayout';
import { nameLineCount, type DescribeContext } from '../nodes/describe';
import { crowdedCaptions } from './captions';
import { arrangedSize } from './place';
import { checkFit, renderedBoundsOf, smallestFontPresent } from './quality';

/**
 * Whether a diagram explains itself, beyond whether its lines are clean.
 *
 * `quality.ts` and `legibility.ts` judge geometry: overlaps, lines through shapes, crossings. A view
 * can pass all of that and still be hard to read, in the ways this measures:
 *
 * - `stacked-name`: a name wrapped into a column of short lines, where a wider box holds it in fewer;
 * - `hidden-caption`: a connector's label or relationship caption cut short or left out, because the
 *   line it sits on is too short for it;
 * - `crowded-caption`: a connector's words drawn under a shape, on another connector's words, or with
 *   another connector's line or arrowhead through them (`captions.ts`, what Tidy up repairs);
 * - `large-glyph`: a shape drawn as a glyph, clearly larger than its kind is in the box a new one
 *   gets, so that it reads as a bigger thing than the one of its kind beside it;
 * - `column-card`: a card nearly as tall as it is wide, holding its words as a column of short lines;
 * - `deep-fan`: one shape's targets, six or more of them, standing in a single file: a list down
 *   the view, not a picture of it;
 * - `heavy-header`: a boundary whose header band is most of it, its contents a strip at the bottom;
 * - `sparse`: so much space between shapes that the whole view, fitted to a screen, draws its
 *   smallest text too small to read.
 *
 * Measures, not errors: nothing here refuses or repairs a layout. They exist to be compared across a
 * proposed arrangement (`resolvedBy`), so a person is told only about problems the proposal fixes.
 */
export type ProportionKind = 'stacked-name' | 'hidden-caption' | 'crowded-caption' | 'large-glyph' | 'column-card' | 'deep-fan' | 'heavy-header' | 'sparse';

export interface ProportionFinding {
  kind: ProportionKind;
  /** The shape, connector or boundary concerned; empty for `sparse`, which is about the whole view. */
  id: string;
  /** `sparse` only: the scale the view is drawn at when fitted to the screen. */
  scale?: number;
}

/** The screen a view is judged against when none is given: a laptop's (`compile.ts`'s `SCREEN`). */
export const OVERVIEW_SCREEN: readonly [number, number] = [1440, 900];

const isNoteLike = (node: DraftNode) => node.type === 'note' || node.type === 'text' || node.type === 'code' || node.type === 'sequence';

/** How a shape is drawn, for comparing like with like: a card around its words, a glyph with its
 *  words beneath, a figure, a tube. Anything else (a note, a boundary, a junction) is not compared. */
export type Form = 'card' | 'glyph' | 'actor' | 'queue';

export function formOf(node: DraftNode): Form | undefined {
  if (node.type === 'database' || node.type === 'artifact' || isGlyphShape(node)) return 'glyph';
  if (node.type === 'service' || node.type === 'component') return 'card';
  if (node.type === 'actor') return 'actor';
  if (node.type === 'queue') return 'queue';
  return undefined;
}

/** A glyph drawn this many times its kind's usual size reads as a different, bigger thing. */
export const LARGE_GLYPH = 1.35;
/** A card taller than this share of its width holds its words as a column, not as a caption. */
export const COLUMN_CARD = 0.85;

/** This many of one shape's targets in a single file is a list, not a picture. */
export const DEEP_FAN = 6;

/**
 * The shapes with `DEEP_FAN` or more of their targets standing in one file: in a column or in a row,
 * whichever way the view reads. Targets are in one file when they all share a stretch along the
 * other axis.
 */
function deepFans(view: { nodes: readonly DraftNode[]; edges: readonly DraftEdge[] }, byId: ReadonlyMap<string, DraftNode>): string[] {
  const targets = new Map<string, DraftNode[]>();
  for (const edge of view.edges) {
    const target = byId.get(edge.target);
    if (!target || edge.source === edge.target || !formOf(target)) continue;
    const list = targets.get(edge.source) ?? [];
    if (!list.includes(target)) list.push(target);
    targets.set(edge.source, list);
  }
  const longest = (nodes: DraftNode[], start: (n: DraftNode) => number, size: (n: DraftNode) => number) => {
    let most = 0;
    let run = 0;
    let reach = -Infinity;
    for (const node of [...nodes].sort((a, b) => start(a) - start(b) || a.id.localeCompare(b.id))) {
      // In one file when it shares a stretch with every one before it, not just with the last:
      // staggered in two files, each overlaps the next and none overlaps them all.
      run = start(node) < reach ? run + 1 : 1;
      reach = run === 1 ? start(node) + size(node) : Math.min(reach, start(node) + size(node));
      most = Math.max(most, run);
    }
    return most;
  };
  const out: string[] = [];
  for (const [source, list] of targets) {
    if (list.length < DEEP_FAN) continue;
    const column = longest(list, (n) => n.x, (n) => n.width);
    const row = longest(list, (n) => n.y, (n) => n.height);
    if (Math.max(column, row) >= DEEP_FAN) out.push(source);
  }
  return out;
}

/** The scale a glyph of this kind is drawn at in the box a new one gets. */
function usualScale(node: DraftNode): number {
  const size = defaultSizeFor(node.type, familyKindOf(node));
  return dataStoreScale({ type: node.type, ...bandWords({ ...node, text: 'Name', technology: undefined, description: undefined }), ...size });
}

/** A header band this much of its boundary's height, or more, outweighs what the boundary holds. */
const HEAVY_HEADER_SHARE = 0.45;
/** …but only past the room a title and its caption take anyway (`BOUNDARY_HEADER`), with slack. */
const HEAVY_HEADER_MIN = 96;
/** An arrangement has to draw the view this much larger for `sparse` to count as fixed. */
const CLEARLY_LARGER = 1.1;

export function proportionFindings(
  view: { nodes: readonly DraftNode[]; edges: readonly DraftEdge[] },
  ctx: DescribeContext,
  screen: readonly [number, number] = OVERVIEW_SCREEN,
): ProportionFinding[] {
  const findings: ProportionFinding[] = [];
  const byId = new Map(view.nodes.map((node) => [node.id, node]));

  for (const node of view.nodes) {
    if (node.type === 'group' || isNoteLike(node) || !node.text?.trim()) continue;
    // `arrangedSize`'s own trigger, so the check and Arrange's fix agree: more than two lines, and a
    // balanced box that takes fewer.
    const lines = nameLineCount(node, ctx);
    if (lines <= 2) continue;
    const sized = arrangedSize(node, ctx);
    if (nameLineCount({ ...node, ...sized }, ctx) < lines) findings.push({ kind: 'stacked-name', id: node.id });
  }

  for (const node of view.nodes) {
    const form = formOf(node);
    if (form === 'glyph' && dataStoreScale(node) > usualScale(node) * LARGE_GLYPH) findings.push({ kind: 'large-glyph', id: node.id });
    if (form === 'card' && node.height > node.width * COLUMN_CARD) findings.push({ kind: 'column-card', id: node.id });
  }

  for (const id of deepFans(view, byId)) findings.push({ kind: 'deep-fan', id });

  const groups = labelGroupPlan(view.nodes, view.edges, 'transient');
  for (const edge of view.edges) {
    // A fan's members share one caption on the trunk and hide their own on purpose.
    if (groups.groupFor(edge.id)) continue;
    const source = byId.get(edge.source);
    const target = byId.get(edge.target);
    if (!source || !target) continue;
    const route = connectorRoutes(edge, view, 'transient', byId)?.request;
    // No room at all is a bundled member, whose caption is drawn once on the shared trunk.
    if (!route || route.labelRoom === 0) continue;
    // What its chip shows (`routedLabel`): a named recovery action's name is drawn as a label, on up
    // to two lines, and was judged as a one-line caption and reported cut where the chip showed it whole.
    const label = routedLabel(edge)?.trim();
    if (label) {
      if (layoutEdgeLabel(label, ctx.measurer, route.labelRoom).truncated) findings.push({ kind: 'hidden-caption', id: edge.id });
      continue;
    }
    const caption = connectorCaptionText(edge, categoryOf(source), categoryOf(target));
    if (!caption) continue;
    const fitted = fittedConnectorCaption(caption.text, ctx.measurer, route.labelRoom);
    if (!fitted || fitted.truncated) findings.push({ kind: 'hidden-caption', id: edge.id });
  }

  // One finding per connector: words cut short are already reported, and saying they are crowded too
  // would count one problem twice.
  const cut = new Set(findings.filter((finding) => finding.kind === 'hidden-caption').map((finding) => finding.id));
  for (const id of crowdedCaptions(view as DraftDocument)) if (!cut.has(id)) findings.push({ kind: 'crowded-caption', id });

  for (const group of view.nodes) {
    if (group.type !== 'group') continue;
    const members = view.nodes.filter((node) => node.parentId === group.id);
    if (!members.length) continue;
    const band = Math.min(...members.map((node) => node.y)) - group.y;
    if (band >= HEAVY_HEADER_MIN && band >= group.height * HEAVY_HEADER_SHARE) findings.push({ kind: 'heavy-header', id: group.id });
  }

  if (view.nodes.length > 1) {
    const fit = checkFit(renderedBoundsOf(view.nodes, view.edges, ctx), smallestFontPresent(view.nodes, view.edges), screen);
    if (!fit.readable) findings.push({ kind: 'sparse', id: '', scale: fit.scale });
  }
  return findings;
}

/**
 * The findings of `before` that `after` no longer has: what a proposed arrangement actually fixes.
 * A small overview counts as fixed when the view becomes readable, or is drawn clearly larger.
 */
export function resolvedBy(before: readonly ProportionFinding[], after: readonly ProportionFinding[]): ProportionFinding[] {
  const still = new Set(after.map((finding) => `${finding.kind}:${finding.id}`));
  const sparseAfter = after.find((finding) => finding.kind === 'sparse');
  return before.filter((finding) => {
    if (finding.kind !== 'sparse') return !still.has(`${finding.kind}:${finding.id}`);
    return !sparseAfter || (sparseAfter.scale ?? 0) >= (finding.scale ?? 0) * CLEARLY_LARGER;
  });
}

/** What a receipt says of these findings, by id, beside the legibility counts; nothing when clean. */
export function proportionReceipt(findings: readonly ProportionFinding[]) {
  const ids = (kind: ProportionKind) => findings.filter((finding) => finding.kind === kind).map((finding) => finding.id).slice(0, 10);
  const stacked = ids('stacked-name');
  const hidden = ids('hidden-caption');
  const heavy = ids('heavy-header');
  const large = ids('large-glyph');
  const columns = ids('column-card');
  const fans = ids('deep-fan');
  const sparse = findings.find((finding) => finding.kind === 'sparse');
  return {
    ...(fans.length ? { deepFans: fans } : {}),
    ...(large.length ? { largeGlyphs: large } : {}),
    ...(columns.length ? { columnCards: columns } : {}),
    ...(stacked.length ? { stackedNames: stacked } : {}),
    ...(hidden.length ? { hiddenCaptions: hidden } : {}),
    ...(heavy.length ? { heavyHeaders: heavy } : {}),
    ...(sparse ? { smallOverview: { scale: Math.round((sparse.scale ?? 0) * 100) / 100, screen: [...OVERVIEW_SCREEN] } } : {}),
  };
}

const quoted = (ids: readonly string[]) => ids.map((id) => `"${id}"`).join(', ');

/**
 * What to change for each finding, with the op that does it — for a receipt's advisories. `mine`
 * narrows it to what an edit touched (an edit is not told to fix what it never went near); `sparse`
 * is left out by a caller that knows the view was already that small before the edit.
 */
export function proportionAdvice(findings: readonly ProportionFinding[], mine: (id: string) => boolean = () => true, sparse = true): string[] {
  const of = (kind: ProportionKind) => findings.filter((finding) => finding.kind === kind && mine(finding.id)).map((finding) => finding.id).slice(0, 3);
  const out: string[] = [];
  const stacked = of('stacked-name');
  if (stacked.length) out.push(`${quoted(stacked)} ${stacked.length > 1 ? 'wrap their names' : 'wraps its name'} into a tall column: ${JSON.stringify({ op: 'arrange' })} gives a long name a wider box, or shorten the name.`);
  const hidden = of('hidden-caption');
  if (hidden.length) out.push(`The words on ${quoted(hidden)} have no room on ${hidden.length > 1 ? 'their lines and are' : 'its line and is'} cut short or left out: ${JSON.stringify({ op: 'arrange' })} makes the gap as long as the caption needs, or shorten the label.`);
  const large = of('large-glyph');
  if (large.length) out.push(`${quoted(large)} ${large.length > 1 ? 'are' : 'is'} drawn clearly larger than ${large.length > 1 ? 'their kind' : 'its kind'}, in a box with room to spare: ${JSON.stringify({ op: 'arrange' })} gives ${large.length > 1 ? 'each' : 'it'} the box ${large.length > 1 ? 'their' : 'its'} words need, or shorten the description.`);
  const columns = of('column-card');
  if (columns.length) out.push(`${quoted(columns)} ${columns.length > 1 ? 'hold their words' : 'holds its words'} as a column of short lines: shorten the description (a sentence of about 90 characters reads best), or move the detail into a note.`);
  const fans = of('deep-fan');
  if (fans.length) out.push(`${quoted(fans)} ${fans.length > 1 ? 'each call' : 'calls'} six or more shapes that stand in one file, a list down the view. Group the ones that belong together in a boundary, or keep the few that matter here and move the rest into ${fans.length > 1 ? 'an' : 'its'} inside view.`);
  const heavy = of('heavy-header');
  if (heavy.length) out.push(`${heavy.length > 1 ? 'Boundaries' : 'Boundary'} ${quoted(heavy)} ${heavy.length > 1 ? 'are' : 'is'} mostly header, with ${heavy.length > 1 ? 'their' : 'its'} contents a strip at the bottom: ${JSON.stringify({ op: 'arrange', scope: { group: heavy[0] } })} fits it to what it holds.`);
  const small = sparse ? findings.find((finding) => finding.kind === 'sparse') : undefined;
  if (small) out.push(`Fitted to a ${OVERVIEW_SCREEN[0]}×${OVERVIEW_SCREEN[1]} screen this view is drawn at ${Math.round((small.scale ?? 0) * 100)}%, its smallest text too small to read: ${JSON.stringify({ op: 'arrange', spacing: 'compact' })} sets it tighter, or move detail into an element's inside view.`);
  return out;
}
