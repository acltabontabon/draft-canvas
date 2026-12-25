/**
 * The pure half of Presentation Mode's chrome (`ui/Editor/FlowBar.tsx`): how the flow list is
 * ordered, and the route a flow's opening names. No React — testable on their own, and kept out
 * of the component file so it exports components alone.
 */
import { categoryOf } from '../document/connectorSemantics';
import { effectiveConnectorText } from '../document/edgeSemantics';
import { displayNameFor } from '../document/factory';
import type { DraftEdge, DraftFlow, DraftNode } from '../document/types';
import { isJunction } from '../junctions/groups';
import { handoffAt, passedThrough, type ElsewhereMember, type Handoff, type HandoffSide } from '../junctions/narration';
import type { FlowPlaybackStep } from './steps';

/**
 * What a flow is told against, for naming what a Junction stands for (`junctions/narration.ts`):
 * the room it is told in, the flow's own steps in order (what the flow itself says comes next is
 * believed before anything the drawing suggests), and how to find a Junction's counterparts in
 * other views. Without one, a step is named by its two ends exactly as they are labelled.
 */
export interface StepVoice {
  nodes: readonly DraftNode[];
  edges: readonly DraftEdge[];
  steps: readonly FlowPlaybackStep[];
  elsewhere?: (link: string) => readonly ElsewhereMember[];
}

/** One shape a flow passes through, and whether a step leads to it from the one named before it. */
export interface RouteStop {
  name: string;
  /** Without it the two are only named one after the other: a flow that fans out from one shape to
   *  three does not go from the first of them to the second. */
  joined: boolean;
}

/**
 * The shapes a flow passes through, in the order its connectors first reach them.
 *
 * With a `voice`, a Junction the flow passes through is the way between two stops and not a stop:
 * a linked pair used to be listed as it is labelled, twice over ("A → A"), and a route that said
 * nothing of where the work went. One the flow only arrives at, or only leaves from, is still the
 * end of what is told here and keeps its place, once for the pair.
 */
export function routeOf(steps: readonly FlowPlaybackStep[], nodes: ReadonlyMap<string, DraftNode>, voice?: StepVoice): RouteStop[] {
  const seen = new Set<string>();
  const stops: { place: string; name: string }[] = [];
  const told = steps.flatMap((step) => step.edges);
  // The two ends of a pair are the same place.
  const placeOf = (id: string) => {
    const node = nodes.get(id);
    return voice && node && isJunction(node) && node.link ? `link:${node.link}` : id;
  };
  const between = new Set<string>();
  const add = (id: string) => {
    if (seen.has(id)) return;
    const node = nodes.get(id);
    if (!node) return;
    seen.add(id);
    const place = placeOf(id);
    if (voice && isJunction(node)) {
      if (passedThrough(voice.nodes, voice.edges, node, told)) {
        between.add(place);
        return;
      }
      if (place !== id) {
        if (seen.has(place)) return;
        seen.add(place);
      }
    }
    stops.push({ place, name: displayNameFor(node) });
  };
  for (const step of steps) {
    for (const edge of step.edges) {
      add(edge.source);
      add(edge.target);
    }
    for (const node of step.extraNodes) add(node.id);
  }
  const onward = new Map<string, Set<string>>();
  for (const edge of told) {
    const source = placeOf(edge.source);
    onward.set(source, (onward.get(source) ?? new Set()).add(placeOf(edge.target)));
  }
  /** Whether the told connectors lead from one place to the other, through Junctions only. */
  const leads = (from: string, to: string, passed: Set<string>): boolean =>
    [...(onward.get(from) ?? [])].some((next) => next === to || (between.has(next) && !passed.has(next) && leads(next, to, passed.add(next))));
  return stops.map(({ place, name }, index) => ({ name, joined: index > 0 && leads(stops[index - 1]!.place, place, new Set()) }));
}

/** Groups a flow with its named variant(s) (e.g. a failure path) right after it, in the picker's
 *  existing order — nothing reordered otherwise, and a variant whose base isn't in this playable
 *  list (rare — the base itself would have to not be presentable) just falls back to its own row. */
export function orderedWithVariants(flows: readonly DraftFlow[]): { flow: DraftFlow; variant: boolean }[] {
  const byId = new Map(flows.map((f) => [f.id, f]));
  const placed = new Set<string>();
  const rows: { flow: DraftFlow; variant: boolean }[] = [];
  for (const flow of flows) {
    if (placed.has(flow.id)) continue;
    if (flow.variantOf && byId.has(flow.variantOf)) continue; // placed alongside its base below
    rows.push({ flow, variant: false });
    placed.add(flow.id);
    for (const candidate of flows) {
      if (candidate.variantOf === flow.id && !placed.has(candidate.id)) {
        rows.push({ flow: candidate, variant: true });
        placed.add(candidate.id);
      }
    }
  }
  return rows;
}

export interface StepStory {
  /** "Orders API → Payments", or the spotlit shapes of a frame step. */
  headline: string;
  from?: string;
  to?: string;
  /** The step's own caption, else what the connector says on the canvas. */
  caption?: string;
  /**
   * The Junction one of the two names was read through, and which half of the way the step shows:
   * it `leaves` towards the Junction, or `arrives` from it. Said as the way, never as a participant.
   */
  via?: { label: string; leg: 'leaves' | 'arrives' };
  /**
   * What is known of a Junction whose far side cannot be named: where the line carries on, or that
   * it does not. The headline keeps the Junction's own label, and this says the rest.
   */
  continues?: string;
}

const junctionLabel = (junction: DraftNode): string => junction.text?.trim() || 'a Junction';

/** What can be said of a Junction's far side when no shape can be named for it. */
function unresolved(handoff: Exclude<Handoff, { state: 'resolved' }>, side: HandoffSide): string {
  const label = junctionLabel(handoff.via);
  switch (handoff.state) {
    case 'elsewhere': {
      const where = handoff.views > 1 ? `in ${handoff.views} other views` : handoff.where === null ? 'at the top of the diagram' : handoff.where ? `in ${handoff.where}` : 'in another view';
      return side === 'after' ? `Continues at ${label} ${where}` : `Arrives from ${label} ${where}`;
    }
    case 'alone':
      return `${label} is not drawn anywhere else`;
    case 'several':
      return side === 'after' ? `Continues from ${label} to ${handoff.count} shapes` : `Arrives at ${label} from ${handoff.count} shapes`;
  }
}

/**
 * The line under a step's two names when one of them was read through a Junction, or could not be:
 * "leaves through A", "arrives through A", or what is known of where the line carries on.
 */
export function wayOf(story: Pick<StepStory, 'via' | 'continues'>): string | null {
  if (story.continues) return story.continues;
  if (story.via) return `${story.via.leg} through ${story.via.label}`;
  return null;
}

/** The step's primary connectors either side of it in the flow: what the flow says came before and comes next. */
function neighbours(step: FlowPlaybackStep, voice: StepVoice): { before?: DraftEdge; after?: DraftEdge } {
  // `step` counts from one, so the entry before it is at `step - 2` and the one after at `step`.
  return { before: voice.steps[step.step - 2]?.edge, after: voice.steps[step.step]?.edge };
}

/**
 * The words a step is told with — every one already on the canvas or in the flow. With a `voice`,
 * an end that is a Junction is named by the shape it stands for where that can be read, and what
 * cannot be read is said (`junctions/narration.ts`).
 */
export function describeFlowStep(step: FlowPlaybackStep, nodes: ReadonlyMap<string, DraftNode>, voice?: StepVoice): StepStory {
  const primary = step.edge;
  // A step of a sequence: who the message is between, in the sequence's own names.
  if (step.part) {
    const host = nodes.get(step.part.nodeId);
    const nameOf = (id: string) => host?.sequence?.participants.find((participant) => participant.id === id)?.name.trim() || 'Untitled';
    const from = nameOf(step.part.message.from);
    const to = nameOf(step.part.message.to);
    return { headline: from === to ? from : `${from} to ${to}`, from, to, caption: step.caption };
  }
  if (!primary) {
    // A scene names nothing: it is a view of the diagram, and its caption is all it says.
    if (step.scene) return { headline: 'A view of the diagram', caption: step.caption };
    const named = step.extraNodes.map((node) => displayNameFor(node)).join(', ');
    return { headline: named || 'Frame', caption: step.caption };
  }
  const source = nodes.get(primary.source);
  const target = nodes.get(primary.target);
  let from = source ? displayNameFor(source) : 'Untitled';
  let to = target ? displayNameFor(target) : 'Untitled';
  let via: StepStory['via'];
  let continues: string | undefined;
  if (voice && ((source && isJunction(source)) || (target && isJunction(target)))) {
    const { before, after } = neighbours(step, voice);
    const read = (junction: DraftNode, side: HandoffSide) =>
      handoffAt({ nodes: voice.nodes, edges: voice.edges, junction, side, hint: side === 'after' ? after : before, elsewhere: voice.elsewhere, nameOf: displayNameFor });
    // Where it carries on to matters more than where it came from: with a Junction at both ends,
    // the far one is the one named as the way.
    const ahead = target && isJunction(target) ? read(target, 'after') : null;
    const behind = source && isJunction(source) ? read(source, 'before') : null;
    if (behind?.state === 'resolved') {
      from = displayNameFor(behind.node);
      via = { label: junctionLabel(behind.via), leg: 'arrives' };
    } else if (behind) continues = unresolved(behind, 'before');
    if (ahead?.state === 'resolved') {
      to = displayNameFor(ahead.node);
      via = { label: junctionLabel(ahead.via), leg: 'leaves' };
    } else if (ahead) continues = unresolved(ahead, 'after');
  }
  // `primary.label` alone left the caption silent on every connector whose meaning comes from its
  // relationship rather than typed text — see `effectiveConnectorText`.
  const caption =
    step.caption ||
    effectiveConnectorText(primary, {
      source: source ? categoryOf(source) : undefined,
      target: target ? categoryOf(target) : undefined,
    }) ||
    undefined;
  return { headline: `${from} to ${to}`, from, to, caption, ...(via ? { via } : {}), ...(continues ? { continues } : {}) };
}

/**
 * Said in the strip when a step meant to tell a flow inside a shape and it could not be told. A
 * flow that is gone is known only by its id, so it cannot be named; one that is still there with
 * nothing to show can.
 */
export function unplayedNotice(unplayed: { title?: string }): string {
  return unplayed.title
    ? `The flow “${unplayed.title}” has no steps to show: showing the whole view`
    : 'The flow this step plays is no longer there: showing the whole view';
}
