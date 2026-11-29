/**
 * How a source's facts and links are drawn, and how a drawing is known to be one of them: the one
 * answer, shared by the projection that draws them (`agent/discovered.ts`) and by the comparison
 * that says what a drawing would become (`living/drift.ts`). Pure, and free of the agent pipeline.
 */

import type { SourceEvidence } from '../document/types';
import { shortHash, type Fact, type FactKind, type Link, type LinkKind, type Ref, type Snapshot } from '../discovery/contract';

/** The element type a fact is drawn as, at the top of a diagram and inside a shape; `undefined` for a kind that is not a shape. */
export const SHAPE_OF: Readonly<Record<FactKind, { top: string; inside: string } | undefined>> = {
  application: { top: 'service', inside: 'component' },
  module: { top: 'service', inside: 'module' },
  component: { top: 'component', inside: 'component' },
  store: { top: 'database', inside: 'database' },
  // A named topic or queue is a Queue. What carries them is a service that runs, drawn as one with
  // its technology: a broker is never drawn as a Queue.
  channel: { top: 'queue', inside: 'queue' },
  broker: { top: 'service', inside: 'service' },
  external: { top: 'external-system', inside: 'external-system' },
  // What serves requests (a controller) is a part of its application. One of its endpoints is a
  // detail of it and never a shape: `endpointOf` decides.
  'entry-point': { top: 'component', inside: 'component' },
  // A declared client: beside the application it is what the application talks to, inside it the
  // part that does the talking.
  client: { top: 'external-system', inside: 'component' },
  producer: undefined,
  consumer: undefined,
  schedule: undefined,
};

/** What a link is drawn as. `contains` is where a shape is, never a connector. */
export const SEMANTIC_OF: Readonly<Record<LinkKind, string | undefined>> = {
  contains: undefined,
  calls: 'calls',
  publishes: 'publishes',
  consumes: 'consumes',
  reads: 'reads',
  writes: 'writes',
  depends: 'dependsOn',
};

/** The kinds a person is shown first: what there is and what it talks to, never the parts inside the parts. */
export const OVERVIEW: readonly FactKind[] = ['application', 'module', 'entry-point', 'client', 'channel', 'broker', 'store', 'external'];

/**
 * Whether a fact is one endpoint of what serves it (`GET /orders/{id}`): named by a path, or part of
 * another entry point. A detail of that one, listed under it and never drawn as a shape.
 */
export function endpointOf(fact: Fact, facts: ReadonlyMap<string, Fact>): boolean {
  return fact.kind === 'entry-point' && (fact.name.includes('/') || (fact.within !== undefined && facts.get(fact.within)?.kind === 'entry-point'));
}

/**
 * Whether choosing `fact` draws a shape: its kind is one, and it is not a single endpoint. For
 * whoever lists facts to choose from, so nothing is offered that would only be skipped.
 */
export function drawnAsShape(fact: Fact, facts: Snapshot | ReadonlyMap<string, Fact>): boolean {
  if (SHAPE_OF[fact.kind] === undefined) return false;
  if (fact.kind !== 'entry-point') return true;
  // Whoever lists many facts hands over the facts by id, and each answer is one lookup; a snapshot is looked through once.
  const parent = fact.within === undefined ? undefined : 'get' in facts ? facts.get(fact.within) : facts.facts.find((entry) => entry.id === fact.within);
  return !endpointOf(fact, new Map(parent ? [[parent.id, parent]] : []));
}

/**
 * The overview of a snapshot: its applications, how each is organised, where requests come in, what
 * it talks to, its channels and its stores, in id order. Components, producers, consumers,
 * schedules and single endpoints are detail: offered under what they are part of, and never part
 * of this. Whoever shows a snapshot starts from here; it chooses nothing by itself.
 */
export function overviewOf(snapshot: Snapshot): string[] {
  const facts = new Map(snapshot.facts.map((fact) => [fact.id, fact]));
  return snapshot.facts
    .filter((fact) => OVERVIEW.includes(fact.kind) && !endpointOf(fact, facts))
    .map((fact) => fact.id)
    .sort();
}

/**
 * The id a fact's shape is given. The source is part of it: the same fact id read from two sources
 * is two shapes, because two connections are two sources whatever they hold.
 */
export function shapeIdFor(source: string, fact: string): string {
  return `s_${shortHash('shape', source, fact)}`;
}

export function relationshipIdFor(source: string, link: string): string {
  return `r_${shortHash('relationship', source, link)}`;
}

/** A place in a source as a key: the file, and the name in it. Lines are no part of it. */
export const placeOf = (ref: Pick<Ref, 'path' | 'symbol'>): string => `${ref.path}\u0000${ref.symbol ?? ''}`;

/** Whether `element` already cites `item` from this source: a reference of the source to a place the item was read. */
export function cites(element: { evidence?: SourceEvidence[] } | undefined, source: string, item: Fact | Link): boolean {
  return (element?.evidence ?? []).some((entry) => entry.source === source && item.refs.some((ref) => ref.path === entry.path && (ref.symbol ?? '') === (entry.symbol ?? '')));
}

/** The same place of the same source: the file, and the name in it. */
export const samePlace = (a: SourceEvidence, b: SourceEvidence): boolean => a.source !== undefined && a.source === b.source && a.path === b.path && (a.symbol ?? '') === (b.symbol ?? '');
