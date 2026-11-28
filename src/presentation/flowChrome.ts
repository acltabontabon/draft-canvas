/**
 * The pure half of Presentation Mode's chrome (`ui/Editor/FlowBar.tsx`): how the flow list is
 * ordered, and the route a flow's opening names. No React — testable on their own, and kept out
 * of the component file so it exports components alone.
 */
import { categoryOf } from '../document/connectorSemantics';
import { effectiveConnectorText } from '../document/edgeSemantics';
import { displayNameFor } from '../document/factory';
import type { DraftFlow, DraftNode } from '../document/types';
import type { FlowPlaybackStep } from './steps';

/** The shapes a flow passes through, in the order its connectors first reach them. */
export function routeOf(steps: readonly FlowPlaybackStep[], nodes: ReadonlyMap<string, DraftNode>): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  const add = (id: string) => {
    if (seen.has(id)) return;
    const node = nodes.get(id);
    if (!node) return;
    seen.add(id);
    names.push(displayNameFor(node));
  };
  for (const step of steps) {
    for (const edge of step.edges) {
      add(edge.source);
      add(edge.target);
    }
    for (const node of step.extraNodes) add(node.id);
  }
  return names;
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
}

/** The words a step is told with — every one already on the canvas or in the flow. */
export function describeFlowStep(step: FlowPlaybackStep, nodes: ReadonlyMap<string, DraftNode>): StepStory {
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
  const from = source ? displayNameFor(source) : 'Untitled';
  const to = target ? displayNameFor(target) : 'Untitled';
  // `primary.label` alone left the caption silent on every connector whose meaning comes from its
  // relationship rather than typed text — see `effectiveConnectorText`.
  const caption =
    step.caption ||
    effectiveConnectorText(primary, {
      source: source ? categoryOf(source) : undefined,
      target: target ? categoryOf(target) : undefined,
    }) ||
    undefined;
  return { headline: `${from} to ${to}`, from, to, caption };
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
