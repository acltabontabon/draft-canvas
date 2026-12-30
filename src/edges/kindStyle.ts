import { lentAccent } from '../document/boundaryKinds';
import type { DraftEdge, DraftNode } from '../document/types';
import type { StyleEdgeColour } from '../document/style';
import type { MarkerVariant } from '../render/svg/markers';
import { accentOf, type Theme } from '../render/theme/tokens';

/**
 * A connector's dash pattern, as an array of on/off lengths (SVG
 * `stroke-dasharray` units) — shared by both renderers so the flow-kind
 * vocabulary stays visually consistent between the canvas and an exported
 * file, even though how each renderer turns this array into a stroke (a
 * display-list `Shape`'s `stroke.dash` field vs a DOM element's CSS
 * `strokeDasharray` string) stays renderer-specific by design. See
 * `docs/reference/architecture.md`'s note on the two independent edge renderers.
 */
export function dashForEdge(edge: DraftEdge): number[] | undefined {
  if (edge.semantic === 'compensates' && edge.compensationFor && edge.compensationVisible !== false && (edge.kind === undefined || edge.kind === 'sync') && !edge.async) return [5, 4];
  switch (edge.kind) {
    case 'event':
      return [1, 4];
    case 'retry':
      return [7, 3, 1, 3];
    case 'fallback':
      return [2, 5];
    default:
      // sync / async / callback / conditional / failure / failover / no kind: any
      // dashing comes from the existing `async` flag — `kind` doesn't
      // override or duplicate it, it only adds a distinct pattern for the
      // kinds `async` can't already express.
      return edge.async ? [6, 4] : undefined;
  }
}

/**
 * The response line's own dash pattern — always on, independent of
 * `dashForEdge`'s kind-driven pattern, so a plain synchronous call's reply
 * line still reads as visually secondary even though the request line
 * itself is solid. Shared by both renderers (`DraftEdgeView.tsx`,
 * `edges/describe.ts`) so the two stay visually identical.
 */
export const RESPONSE_DASH = [3, 3];

/** A callback's return arrow reads as hollow, so a forward/return pair is
 *  distinct even before lane separation or direction is noticed. So does a
 *  realization (`implements` / `implementedBy`): the one connector that
 *  carries no runtime traffic at all — an adapter satisfying a port's
 *  contract — wears UML's own hollow head for exactly that, so it is told
 *  apart from the solid-headed calls beside it before its caption is read. */
export function markerVariantForEdge(edge: DraftEdge): MarkerVariant {
  // A path held in reserve wears it too: nothing arrives over it yet (`edges/reserve.ts`).
  return edge.kind === 'callback' || edge.kind === 'failover' || edge.semantic === 'implements' || edge.semantic === 'implementedBy'
    ? 'open'
    : 'closed';
}

/**
 * A connector's colour — shared by both renderers so tracing a flow from its
 * source node looks the same on screen and in an exported file.
 *
 * An explicit `edge.accent` is a deliberate override and keeps using `chip`,
 * the same vivid tone a manually-recoloured node uses. Absent that, the
 * connector borrows its source node's own accent at the softer `line`
 * intensity — connector-appropriate, not attention-grabbing — so tracing a
 * flow from a coloured node needs no configuration at all. (A Boundary in its kind's own colour
 * lends none: `lentAccent`.) A source with no
 * accent (or `neutral`, on either the edge or the node) falls back to the
 * theme's plain connector grey, exactly as an unaccented edge always has.
 */
export function resolveEdgeColor(
  edge: Pick<DraftEdge, 'accent'> & Partial<Pick<DraftEdge, 'semantic' | 'compensationFor'>>,
  sourceNode: Partial<Pick<DraftNode, 'type' | 'accent' | 'boundaryPreset'>> | undefined,
  theme: Theme,
  /** What an uncoloured connector wears: its source's colour, or with `plain` the theme's own line. */
  rule: StyleEdgeColour = 'source',
): string {
  const explicit = edge.accent;
  if (explicit === undefined && edge.semantic === 'compensates' && edge.compensationFor) return theme.accents.rose.line;
  const effective = explicit ?? (rule === 'plain' ? undefined : lentAccent(sourceNode)) ?? 'neutral';
  if (effective === 'neutral') return theme.edge;
  const palette = accentOf(theme, effective);
  return explicit !== undefined ? palette.chip : palette.line;
}
