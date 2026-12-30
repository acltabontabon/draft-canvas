/**
 * The small print of a step's words: what its connector means, what it is tied to and how many of
 * the step's connectors are told together. Pure, so the words can be held to in a test without a
 * canvas; `ui/Editor/story/StoryNarrative.tsx` sets them as type.
 *
 * Every chip is something the drawing says. None weighs it: a technology is the word the person
 * assigned, a source reading is the reference's own, and "proposed" is how the connector is drawn.
 */
import type { DraftEdge, DraftNode } from '../document/types';
import { BOUNDARY_READINGS } from '../nodes/readings';
import { citedOf, citedWords } from './evidence';
import { waitsOf } from './interaction';

/** What the step's connector is known by beyond its own semantics: said as it is written, never weighed. */
export interface Standing {
  /** Drawn as proposed: designed, not there (`document/proposed.ts`). */
  proposed: boolean;
  /** The technology assigned to a store or messaging shape at either end, as the person wrote it. */
  technologies: readonly string[];
  /** What the step takes down, by name: the scenario everything else in it is read under. */
  down?: readonly string[];
}

/**
 * How many of a step's connectors are told at the same moment. All of them, unless one waits for
 * another to land on a queue, a topic or a stream first (`waitsOf`): then the most that go together.
 */
export function parallelOf(edges: readonly DraftEdge[], nodes: ReadonlyMap<string, DraftNode>): number {
  const waits = waitsOf(edges, nodes);
  if (!waits) return edges.length;
  const together = new Map<number, number>();
  for (const edge of edges) together.set(waits.get(edge.id) ?? 0, (together.get(waits.get(edge.id) ?? 0) ?? 0) + 1);
  return Math.max(...together.values());
}

/** The connector's own semantics, as chips — shown, never inferred beyond what the edge says. */
export function chipsFor(edge: DraftEdge | undefined, parallel: number, crossed: DraftNode[], standing?: Standing): { key: string; text: string; tone?: 'warn' }[] {
  const chips: { key: string; text: string; tone?: 'warn' }[] = [];
  // First of all: a scenario the author set, said as that. "If", never "is": nothing is down.
  if (standing?.down && standing.down.length > 0) chips.push({ key: 'down', text: `if ${listNames(standing.down)} ${standing.down.length === 1 ? 'is' : 'are'} down`, tone: 'warn' });
  if (!edge) return chips;
  // First, because it changes how everything after it is read: this is designed, not there.
  if (standing?.proposed) chips.push({ key: 'proposed', text: 'proposed' });
  if (edge.condition) chips.push({ key: 'condition', text: `[${edge.condition}]` });
  if (edge.async || edge.kind === 'async' || edge.kind === 'event') chips.push({ key: 'async', text: edge.kind === 'event' ? 'event' : 'async' });
  if (edge.kind && edge.kind !== 'sync' && edge.kind !== 'async' && edge.kind !== 'event') {
    chips.push({ key: 'kind', text: edge.kind, tone: edge.kind === 'failure' ? 'warn' : undefined });
  }
  if (edge.hasResponse) chips.push({ key: 'response', text: edge.response ? `↩ ${edge.response}` : '↩ reply' });
  for (const technology of standing?.technologies ?? []) chips.push({ key: `technology:${technology}`, text: technology });
  // What its source references say, in the words the connector's own list uses, and no more:
  // not that the place is still there, and not that anything ran.
  const cited = citedOf(edge);
  if (cited) chips.push({ key: 'cited', text: citedWords(cited) });
  for (const boundary of crossed) chips.push({ key: `crosses:${boundary.id}`, text: `crosses ${boundaryName(boundary)}` });
  if (parallel > 1) chips.push({ key: 'parallel', text: `${parallel} in parallel` });
  return chips;
}

/** A boundary by its name — or, unnamed, by what kind of boundary it is ("the deployment boundary"). */
function boundaryName(boundary: DraftNode): string {
  const name = boundary.text?.trim();
  if (name) return name;
  const reading = BOUNDARY_READINGS[boundary.boundaryPreset ?? 'boundary'];
  return reading === 'boundary' ? 'a boundary' : `the ${reading}`;
}

/** What `PresentationState.detail` holds for a step whose detail is open. */
export function stepDetailKey(flowId: string, step: number): string {
  return `${flowId}:${step}`;
}

/** "A", "A and B", "A, B and 2 more": a few names as a phrase. */
function listNames(names: readonly string[]): string {
  if (names.length <= 2) return names.join(' and ');
  return `${names[0]}, ${names[1]} and ${names.length - 2} more`;
}
