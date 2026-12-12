/**
 * A flow as it will be told in the room on screen: its steps resolved against the room, and the
 * first step that names each shape and connector.
 *
 * Worked out once per (flow, room) and kept, because where the telling is changes with every press
 * and none of this does: the steps a flow resolves to and what they name are the same at step 2 as
 * at step 9. Everything that asks "is this part of the story" (build-up, a presenter's own choice
 * of how much to show, `scene.ts`) asks here, so a press costs a lookup and not a resolution.
 *
 * Pure, and free of React, the store and the DOM. Nothing here is stored.
 */
import type { DraftEdge, DraftFlow, DraftNode } from '../document/types';
import { resolveFlowSteps, type FlowPlaybackStep } from './steps';

/** The first step (1-based, as playback counts them) that names each shape and connector. */
export interface FirstSteps {
  nodes: Map<string, number>;
  edges: Map<string, number>;
}

export interface FlowPlan {
  steps: FlowPlaybackStep[];
  /** What the steps name, by the first one to name it: the keys are everything the story touches. */
  first: FirstSteps;
}

/** The first step (1-based, as playback counts them) that names each shape and connector. */
export function firstSteps(steps: readonly FlowPlaybackStep[]): FirstSteps {
  const nodes = new Map<string, number>();
  const edges = new Map<string, number>();
  const first = (map: Map<string, number>, id: string, step: number) => {
    if (!map.has(id)) map.set(id, step);
  };
  for (const entry of steps) {
    for (const edge of entry.edges) {
      first(edges, edge.id, entry.step);
      // A connector arrives with what it joins: one end without the other is a line to nowhere.
      first(nodes, edge.source, entry.step);
      first(nodes, edge.target, entry.step);
    }
    // The shape a step goes inside is among these (`resolveFlowStep`).
    for (const node of entry.extraNodes) first(nodes, node.id, entry.step);
  }
  return { nodes, edges };
}

// One room per flow: a flow is told in one room at a time, and an edit to that room replaces the
// answer rather than adding to a pile of them.
const plans = new WeakMap<DraftFlow, { edges: readonly DraftEdge[]; nodes: readonly DraftNode[]; plan: FlowPlan }>();

/** `flow` as told against this room. The same object until the flow or the room changes. */
export function flowPlanOf(flow: DraftFlow, edges: readonly DraftEdge[], nodes: readonly DraftNode[]): FlowPlan {
  const known = plans.get(flow);
  if (known && known.edges === edges && known.nodes === nodes) return known.plan;
  const steps = resolveFlowSteps(flow, edges, nodes);
  const plan: FlowPlan = { steps, first: firstSteps(steps) };
  plans.set(flow, { edges, nodes, plan });
  return plan;
}
