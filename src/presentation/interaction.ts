/**
 * What kind of interaction a step's connector shows, for the one signal that travels along it.
 *
 * Read from what the connector already says and nothing else: its relationship (typed, or the one
 * its two ends give it, the same words the canvas labels it with), its behaviour, whether it is
 * marked asynchronous, and what stands at its ends. Nothing is guessed from a name or a caption: a
 * connector that says nothing gets the plain trace, which claims only a direction.
 *
 * A technology is read in one way only: as the kind it gave the shape it was assigned to
 * (`document/technologyKind.ts`: Kafka on a Queue is a stream, SNS a topic, RabbitMQ a queue).
 * That is the shape saying what it is, and `messagingOf` reads it there. No product name is
 * matched here, and none is looked for in a label.
 *
 * A signal is an illustration of what is drawn, never a trace of what ran: it says no rate, no
 * latency and no delivery. And a proposed connector is never shown as traffic at all.
 */
import { clusterHolds } from '../document/boundaryKinds';
import { capabilityFor, categoryOf } from '../document/connectorSemantics';
import { MESSAGING_CATEGORIES, STORE_CATEGORIES } from '../document/edgeSemantics';
import type { DraftEdge, DraftNode, EdgeSemantic } from '../document/types';
import { isJunction } from '../junctions/groups';
import { classifyConnector } from '../traffic/classify';

export type Signal =
  /** A call made and waited on: one stroke that travels to the far end. */
  | 'request'
  /** The reply half of a connector drawn with a response, back along its own line. */
  | 'response'
  /** Something let go of: published, delivered, or marked asynchronous. A short packet. */
  | 'event'
  /** Data put into a store: a stroke, and the store answers as it lands. */
  | 'write'
  /** Into or out of a Junction: the line carries on somewhere else, and nothing arrives here. */
  | 'handoff'
  /** Nothing known but the direction, or nothing that should read as traffic. */
  | 'trace';

export const SIGNALS: readonly Signal[] = ['request', 'response', 'event', 'write', 'handoff', 'trace'];

/**
 * What a signal does where it lands. A call or its answer makes the shape it reaches swell once,
 * as it always has; something let go of or put into a store lands harder; and a line that goes
 * into a Junction, or claims nothing but a direction, does not land at all. (One that comes out of
 * a Junction onto a shape does land: `stepSignal.ts`'s `arrivalFor` knows which end is which.)
 */
export type Arrival = 'swell' | 'pulse' | 'none';

export function arrivalOf(signal: Signal): Arrival {
  if (signal === 'event' || signal === 'write') return 'pulse';
  if (signal === 'handoff' || signal === 'trace') return 'none';
  return 'swell';
}

/**
 * What an event passes through, where one of the connector's ends is a messaging shape, and which
 * way: let go of into it, or taken from it.
 *
 *   `queue`   held until something takes it. A dead-letter queue is one.
 *   `topic`   handed to whoever subscribes.
 *   `stream`  a log that keeps what is appended; whoever reads it reads at their own place in it.
 *
 * The kind is the shape's own (`queueKind`), which an assigned technology fixes. Taking from a
 * stream is told as a read of the log (a longer, lighter stroke) and not as a packet handed over,
 * because that is what the shape says it is: nothing is delivered and nothing is used up.
 */
export type Channel = 'queue' | 'topic' | 'stream';

export interface Messaging {
  channel: Channel;
  leg: 'publish' | 'deliver';
}

/** Whether work arriving at `node` waits there for something to take it: a queue, a topic or a stream. */
export function holdsWork(node: DraftNode | undefined): boolean {
  return !!node && MESSAGING_CATEGORIES.has(categoryOf(node));
}

/** The messaging shape `edge` publishes to or delivers from, as that shape says what it is. */
export function messagingOf(edge: DraftEdge, source: DraftNode | undefined, target: DraftNode | undefined): Messaging | null {
  if (!source || !target) return null;
  const traffic = classifyConnector(edge, source, target);
  if (traffic.class !== 'publish' && traffic.class !== 'deliver') return null;
  const at = traffic.class === 'publish' ? traffic.to : traffic.from;
  const shape = at === source.id ? source : at === target.id ? target : undefined;
  if (!shape) return null;
  const category = categoryOf(shape);
  if (!MESSAGING_CATEGORIES.has(category)) return null;
  return { channel: category === 'topic' ? 'topic' : category === 'stream' || clusterHolds(shape) === 'stream' ? 'stream' : 'queue', leg: traffic.class };
}

/**
 * The technology a person assigned to a store or a messaging shape at one of the connector's ends,
 * as they wrote it: what the step's words name beside the connector's own meaning. Only those two
 * kinds of shape, because there the technology is what the interaction goes through; what a
 * service is built with is on the service.
 */
export function technologiesOf(source: DraftNode | undefined, target: DraftNode | undefined): string[] {
  const named: string[] = [];
  for (const node of [source, target]) {
    const technology = node?.technology?.trim();
    if (!node || !technology || named.includes(technology)) continue;
    const category = categoryOf(node);
    if (MESSAGING_CATEGORIES.has(category) || STORE_CATEGORIES.has(category)) named.push(technology);
  }
  return named;
}

/**
 * Which of a step's connectors wait for another of the same step, and for how many before them.
 *
 * A step may light several connectors. They are told at once, as explicitly parallel, except where
 * one leaves a messaging shape another of them arrives at: what is published has to be there
 * before it can be taken, so the second waits for the first to land, and the shape between them
 * answers in the pause. Only through a queue, a topic or a stream, which hold what arrives; a
 * service between two connectors of one step says nothing about which came first.
 *
 * `null` when nothing waits (every step with one connector, and most with several). Bounded: a
 * chain is followed `MAX_WAIT` deep, so a loop drawn through two topics ends.
 */
export const MAX_WAIT = 3;

export function waitsOf(edges: readonly DraftEdge[], nodes: ReadonlyMap<string, DraftNode>): ReadonlyMap<string, number> | null {
  if (edges.length < 2) return null;
  const held = new Set<string>();
  for (const edge of edges) if (edge.source !== edge.target && holdsWork(nodes.get(edge.target))) held.add(edge.target);
  if (held.size === 0 || !edges.some((edge) => held.has(edge.source))) return null;
  let waits = new Map<string, number>();
  for (let pass = 0; pass < MAX_WAIT; pass += 1) {
    const next = new Map<string, number>();
    for (const edge of edges) {
      if (!held.has(edge.source)) continue;
      let before = -1;
      for (const other of edges) {
        if (other === edge || other.target !== edge.source || other.source === other.target) continue;
        before = Math.max(before, waits.get(other.id) ?? 0);
      }
      if (before >= 0) next.set(edge.id, Math.min(MAX_WAIT, before + 1));
    }
    waits = next;
  }
  return waits.size > 0 ? waits : null;
}

/** Which end of a connector between `source` and `target` is a Junction, where one is. */
export function junctionEnd(source: DraftNode | undefined, target: DraftNode | undefined): 'source' | 'target' | 'both' | null {
  const from = !!source && isJunction(source);
  const to = !!target && isJunction(target);
  return from && to ? 'both' : from ? 'source' : to ? 'target' : null;
}

/** The relationships that put something into a store. Reading one, or watching it, is not a write. */
const WRITES: ReadonlySet<EdgeSemantic> = new Set<EdgeSemantic>(['writes', 'readsWrites', 'indexes', 'ingests']);

export interface SignalContext {
  /** The step is in its reply half (`FlowPlaybackState.phase`). */
  replying?: boolean;
  /** The connector is drawn as proposed (`document/proposed.ts`): designed, not there. */
  proposed?: boolean;
}

/** The signal `edge` is told with, between the two shapes it joins as drawn. */
export function signalFor(edge: DraftEdge, source: DraftNode | undefined, target: DraftNode | undefined, context: SignalContext = {}): Signal {
  // What is only proposed is traced, never shown working.
  if (context.proposed || !source || !target) return 'trace';
  if (context.replying && edge.hasResponse) return 'response';
  if (isJunction(source) || isJunction(target)) return 'handoff';
  const traffic = classifyConnector(edge, source, target);
  if (traffic.class === 'publish' || traffic.class === 'deliver') return 'event';
  // The same rule the dashed line is drawn by: marked asynchronous, or an event by its behaviour.
  if (edge.async === true || edge.kind === 'event' || edge.kind === 'async') return 'event';
  if (traffic.class === 'data') {
    const semantic = edge.semantic ?? capabilityFor(categoryOf(source), categoryOf(target))?.defaultRelation;
    return semantic && WRITES.has(semantic) ? 'write' : 'request';
  }
  if (traffic.class === 'request' || traffic.class === 'retry' || traffic.class === 'callback') return 'request';
  return 'trace';
}
