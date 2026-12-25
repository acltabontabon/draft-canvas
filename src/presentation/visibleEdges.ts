
import { playbackFlowOf } from '../document/sequenceFlow';
import { asDrawn, isCollapsedCompensation, visibleEdges } from '../document/compensation';
import type { DraftDocument, DraftEdge } from '../document/types';
import { NO_CROSSINGS, type Crossing } from '../edges/crossings';
import type { FlowPlaybackState } from '../store/editorStore';
import type { BuildUp } from './buildUp';
import { resolveFlowSteps } from './steps';

const cache = new WeakMap<DraftDocument, WeakMap<FlowPlaybackState, readonly DraftEdge[]>>();

/** A folded recovery action joins the drawing only while its presentation step is being told. */
export function visibleEdgesForPlayback(document: DraftDocument, playback: FlowPlaybackState): readonly DraftEdge[] {
  let byPlayback = cache.get(document);
  if (!byPlayback) cache.set(document, (byPlayback = new WeakMap()));
  const known = byPlayback.get(playback);
  if (known) return known;

  let result = visibleEdges(document.edges);
  if (playback.active && playback.flowId && !playback.stage && playback.step >= 1) {
    const flow = playbackFlowOf(document, playback.flowId, playback.sequenceNodeId, playback.walk);
    const step = flow ? resolveFlowSteps(flow, document.edges, document.nodes)[playback.step - 1] : undefined;
    const hiddenIds = new Set(step?.edges.filter(isCollapsedCompensation).map((edge) => edge.id));
    if (hiddenIds.size > 0) result = asDrawn(document.edges.filter((edge) => !isCollapsedCompensation(edge) || hiddenIds.has(edge.id)));
  }

  byPlayback.set(playback, result);
  return result;
}

const seen = new WeakMap<readonly Crossing[], WeakMap<ReadonlySet<string>, readonly Crossing[]>>();

/**
 * A connector's line jumps, less the ones over connectors a built-up telling has not reached: an
 * arc over a line that is not there is a bump in a straight run.
 *
 * Taken out of what is drawn, not out of the plan. The plan is the room's, made from every
 * connector, and so are the routes, lanes, spreads and labels it was made with: planning again
 * without the unseen ones would move lines as the picture filled in. Kept per (list, what is
 * unseen), because every crossed connector asks on every store update: the plan's own list when
 * nothing is dropped, and one answer per step when something is.
 */
export function seenCrossings(crossings: readonly Crossing[], built: BuildUp | null): readonly Crossing[] {
  if (!built || crossings.length === 0 || built.unseenEdges.size === 0) return crossings;
  const unseen = built.unseenEdges;
  let byUnseen = seen.get(crossings);
  if (!byUnseen) seen.set(crossings, (byUnseen = new WeakMap()));
  const known = byUnseen.get(unseen);
  if (known) return known;
  // Where a bundle's members share the run crossed, the arc stands while any of them is there.
  const kept = crossings.filter((crossing) => crossing.over.some((id) => !unseen.has(id)));
  const result = kept.length === crossings.length ? crossings : kept.length === 0 ? NO_CROSSINGS : kept;
  byUnseen.set(unseen, result);
  return result;
}
