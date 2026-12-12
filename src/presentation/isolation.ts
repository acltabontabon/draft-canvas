/**
 * Isolation: a flow followed with only its own parts in the picture.
 *
 * What is left out is everything no step of the flow names, less what the story cannot be read
 * without: the Boundaries round a part it names (a service shown without the system it belongs to
 * has lost half its name), and what is drawn inside a Boundary a step names whole.
 *
 * One answer for the whole telling, not one a step: what is in the story does not change as it is
 * told, so nothing appears or leaves between two steps. That is what sets it apart from a flow
 * that unfolds (`buildUp.ts`), and why stepping in it costs a lookup.
 *
 * Left out the way build-up leaves a shape out, by the same means (`buildUpOf`): unseen, never
 * hidden from layout. Nothing moves, routes again or changes size, and nothing here is stored,
 * exported or shown outside a presentation.
 */
import type { DraftEdge, DraftNode } from '../document/types';
import { ancestorsOf } from './composition';
import type { FlowPlan } from './flowPlan';
import type { Unseen } from './proposedShown';

const NONE: Unseen = { nodes: new Set(), edges: new Set() };

const cache = new WeakMap<FlowPlan, { nodes: readonly DraftNode[]; edges: readonly DraftEdge[]; unseen: Unseen }>();

/** What following `plan` in isolation leaves out of the room. The same object until the plan or the room changes. */
export function isolationOf(plan: FlowPlan, nodes: readonly DraftNode[], edges: readonly DraftEdge[]): Unseen {
  const known = cache.get(plan);
  if (known && known.nodes === nodes && known.edges === edges) return known.unseen;
  const unseen = compute(plan, nodes, edges);
  cache.set(plan, { nodes, edges, unseen });
  return unseen;
}

function compute(plan: FlowPlan, nodes: readonly DraftNode[], edges: readonly DraftEdge[]): Unseen {
  const named = plan.first.nodes;
  // A flow that names nothing in this room (every step a view of it) has nothing to isolate.
  if (named.size === 0 && plan.first.edges.size === 0) return NONE;
  const nodesById = new Map(nodes.map((node) => [node.id, node]));
  const kept = new Set<string>(named.keys());
  // Held by a Boundary a step names: part of what that step lit.
  const held = new Set<string>();
  for (const node of nodes) {
    const around = ancestorsOf(nodesById, node.id);
    if (named.has(node.id)) {
      for (const boundary of around) kept.add(boundary.id);
      continue;
    }
    if (around.some((boundary) => boundary.type === 'group' && named.has(boundary.id))) {
      kept.add(node.id);
      held.add(node.id);
    }
  }
  const unseenNodes = new Set<string>();
  for (const node of nodes) if (!kept.has(node.id)) unseenNodes.add(node.id);
  const unseenEdges = new Set<string>();
  for (const edge of edges) {
    if (plan.first.edges.has(edge.id)) continue;
    // What joins two things inside a Boundary the story names whole is that Boundary's own drawing.
    if (held.has(edge.source) && held.has(edge.target)) continue;
    unseenEdges.add(edge.id);
  }
  return unseenNodes.size === 0 && unseenEdges.size === 0 ? NONE : { nodes: unseenNodes, edges: unseenEdges };
}
