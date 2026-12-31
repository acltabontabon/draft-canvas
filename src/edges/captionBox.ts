import type { NodeCategory } from '../document/connectorSemantics';
import type { DraftEdge } from '../document/types';
import type { TextAlign } from '../render/displayList';
import { baselineOf, type TextLayout } from '../render/text/layout';
import { getMeasurer, type TextMeasurer } from '../render/text/measure';
import { connectorCaptionText } from './captionText';
import { compensationLabelParts } from './compensationMarker';
import { conditionChipRect, conditionChipSize, edgeMetaText } from './conditionChip';
import { connectorMarkRow, markRowAttachmentsWidth } from './connectorMarks';
import { routedLabel, type EdgeRoutes } from './edgeRoutes';
import { labelChipBox, type LabelGroup } from './labelGroups';
import { CAPTION_PADDING_X, CAPTION_PADDING_Y, fittedConnectorCaption, labelChipSize, layoutEdgeLabel, layoutRecoveryLabel } from './labelLayout';
import {
  LABEL_LINE_GAP,
  captionAnchor as captionBaseline,
  captionAwayForLane,
  labelChipSide,
  labelLaneOffset,
  labelSideAwayFromResponse,
  responseAwayAt,
  saidByTrunk,
  type Rect,
  type Side,
} from './routing';

/**
 * Where a connector's words are drawn — its label chip, or its relationship caption — as one box,
 * worked out by the very functions the canvas (`DraftEdgeView.tsx`) and the export
 * (`edges/describe.ts`) place them with. Anything that judges whether the words are readable (Tidy
 * up, Check layout, an agent's layout checks in `agent/route.ts`) reads this, so it judges the words
 * people actually see, not an approximation of them.
 */

/**
 * The caption's text box: derived from `routing.ts`'s `captionAnchor` — the baseline the canvas
 * draws at — so the canvas and the export can't disagree. They used to be two formulas (a baseline
 * 14 off the line on screen, a box 6 off it in the export), and a caption above its line exported
 * several pixels lower than it showed. A vertical line's caption sits beside it, centred on the point.
 */
export function captionAnchor(
  side: Side,
  x: number,
  y: number,
  layout: TextLayout,
  responseAway = 0,
): { x: number; y: number; align: TextAlign } {
  const height = layout.height;
  const at = labelSideAwayFromResponse(side, responseAway);
  if (at === 'right') return { x: x + LABEL_LINE_GAP, y: y - height / 2, align: 'start' };
  if (at === 'left') return { x: x - LABEL_LINE_GAP, y: y - height / 2, align: 'end' };
  const baseline = captionBaseline(side, x, y, responseAway).y;
  return { x, y: baseline - baselineOf(layout, 0), align: 'middle' };
}

export interface ConnectorWords {
  /** The box the words take on the canvas: a label's chip, or a caption with its mask. */
  box: Rect;
  /** A label of the connector's own, rather than a relationship caption. */
  label: boolean;
  /** A relationship caption drawn once on a shared trunk for every member of a bundle. */
  collapsed: boolean;
}

export interface WordsContext {
  lane: number;
  source?: NodeCategory;
  target?: NodeCategory;
  /** The label group it is in, if any: only the group's first member draws the shared label. */
  group?: LabelGroup;
  measurer?: TextMeasurer;
}

/**
 * The connector's words at rest — no step badge, nothing being edited or dragged — or `null` when
 * it draws none: a follower in a label group, or a caption with no room on its line, which both
 * renderers leave out (`fittedConnectorCaption`).
 */
export function connectorWords(edge: DraftEdge, routes: EdgeRoutes, ctx: WordsContext): ConnectorWords | null {
  const route = routes.request;
  const nudge = labelLaneOffset(route.source.side, route.target.side, ctx.lane);
  const labelX = route.labelX + nudge.x;
  const labelY = route.labelY + nudge.y;
  const responseAway = responseAwayAt(route, routes.response, ctx.lane);
  const label = routedLabel(edge);
  if (label) {
    const recovery = compensationLabelParts(edge);
    if (ctx.group) {
      if (ctx.group.members[0] !== edge.id) return null;
      const words = recovery ? layoutRecoveryLabel(recovery.name, recovery.operation, ctx.measurer) : layoutEdgeLabel(label, ctx.measurer);
      const size = labelChipSize(words, false);
      return { box: labelChipBox(ctx.group.side, ctx.group.x, ctx.group.y, size.width, size.height), label: true, collapsed: false };
    }
    const words = recovery ? layoutRecoveryLabel(recovery.name, recovery.operation, ctx.measurer) : layoutEdgeLabel(label, ctx.measurer, route.labelRoom);
    const size = labelChipSize(words, false);
    const side = labelChipSide(route.labelSide, responseAway);
    const chipSide = recovery && (side === 'top' || side === 'bottom') ? 'bottom' : side;
    return { box: labelChipBox(chipSide, labelX, labelY, size.width, size.height), label: true, collapsed: false };
  }
  const caption = connectorCaptionText(edge, ctx.source, ctx.target);
  if (!caption) return null;
  const collapsed = saidByTrunk(route, caption.unusual);
  const at = collapsed ? route.trunkLabel! : { x: labelX, y: labelY };
  const layout = fittedConnectorCaption(caption.text, ctx.measurer, collapsed ? route.trunkLabelRoom : route.labelRoom, caption.short);
  if (!layout) return null;
  const side = collapsed ? (route.trunkLabelSide ?? route.labelSide) : route.labelSide;
  const anchor = captionAnchor(side, at.x, at.y, layout, captionAwayForLane(collapsed ? 0 : ctx.lane, responseAway, route.captionAway));
  const left = anchor.align === 'start' ? anchor.x : anchor.align === 'end' ? anchor.x - layout.width : anchor.x - layout.width / 2;
  return {
    box: { x: left - CAPTION_PADDING_X, y: anchor.y - CAPTION_PADDING_Y, width: layout.width + CAPTION_PADDING_X * 2, height: layout.height + CAPTION_PADDING_Y * 2 },
    label: false,
    collapsed,
  };
}

/** Everything a connector shows at its label point, which goes where its words go. */
export interface ConnectorStack {
  words: ConnectorWords | null;
  /** One box each for the words, the condition under them and the chips of what is attached. A caption
   *  on a shared trunk stands at the trunk's point, so it is not among its members' own. */
  boxes: Rect[];
}

/** The connector's words with what is stacked on them, at rest as `connectorWords` has them. Its
 *  open-point tab is left out: those belong to the file, not to the connector (`openPoints/`). */
export function connectorStack(edge: DraftEdge, routes: EdgeRoutes, ctx: WordsContext, ends: { source: Rect; target: Rect }): ConnectorStack {
  const words = connectorWords(edge, routes, ctx);
  const own = words && !words.collapsed ? words.box : undefined;
  const meta = edgeMetaText(edge);
  if (!meta && !edge.attachments?.length) return { words, boxes: own ? [own] : [] };
  const route = routes.request;
  const nudge = labelLaneOffset(route.source.side, route.target.side, ctx.lane);
  const point = { x: route.labelX + nudge.x, y: route.labelY + nudge.y };
  const side = labelChipSide(route.labelSide, responseAwayAt(route, routes.response, ctx.lane));
  let condition: Rect | undefined;
  if (meta) {
    const size = conditionChipSize(meta, ctx.measurer);
    const { left, top } = conditionChipRect(side, point.x, point.y, size.width, size.height, own && { left: own.x, top: own.y, width: own.width, height: own.height });
    condition = { x: left, y: top, ...size };
  }
  const row = connectorMarkRow({
    point,
    upright: route.labelSide === 'left' || route.labelSide === 'right',
    side,
    ...(own ? { words: own } : {}),
    ...(condition ? { condition } : {}),
    attachmentsWidth: markRowAttachmentsWidth(edge.attachments, ctx.measurer ?? getMeasurer()),
    openPoint: false,
    source: ends.source,
    target: ends.target,
  });
  return { words, boxes: [own, condition, row?.box].filter((box): box is Rect => box !== undefined) };
}
