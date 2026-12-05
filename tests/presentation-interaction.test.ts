import { describe, expect, it } from 'vitest';
import { createEdge, createNode } from '../src/document/factory';
import type { DraftEdge, DraftNode } from '../src/document/types';
import { holdsWork, MAX_WAIT, messagingOf, SIGNALS, signalFor, technologiesOf, waitsOf } from '../src/presentation/interaction';
import { technologyStart } from '../src/document/technologyKind';

/**
 * The one signal a step's connector is told with says what kind of interaction is drawn, from what
 * the connector already says: nothing is read from a name, and a connector that says nothing gets
 * the plain trace. Motion follows meaning that is there; it never adds any.
 */
const node = (id: string, type: DraftNode['type'], extra: Partial<DraftNode> = {}): DraftNode => ({ ...createNode({ id, type, x: 0, y: 0, text: id }), ...extra });
const edge = (extra: Partial<DraftEdge> = {}): DraftEdge => ({ ...createEdge({ id: 'e', source: 'a', target: 'b' }), ...extra });

const web = node('web', 'service');
const api = node('api', 'service');
const orders = node('orders', 'database');
const topic = node('topic', 'queue');
const note = node('note', 'note');
const junction = node('j', 'ellipse', { link: 'j_1' });

describe('signalFor', () => {
  it('a call between two services is a request', () => {
    expect(signalFor(edge({ semantic: 'http' }), web, api)).toBe('request');
    expect(signalFor(edge({ semantic: 'calls' }), web, api)).toBe('request');
  });

  it('the reply half of a connector drawn with a response is a response, and only of one that has one', () => {
    expect(signalFor(edge({ semantic: 'http', hasResponse: true }), web, api, { replying: true })).toBe('response');
    expect(signalFor(edge({ semantic: 'http', hasResponse: true }), web, api)).toBe('request');
    expect(signalFor(edge({ semantic: 'http' }), web, api, { replying: true })).toBe('request');
  });

  it('what is published, delivered or marked asynchronous is an event', () => {
    expect(signalFor(edge({ semantic: 'publishes' }), api, topic)).toBe('event');
    expect(signalFor(edge({ semantic: 'consumes' }), topic, api)).toBe('event');
    expect(signalFor(edge({ semantic: 'calls', async: true }), web, api)).toBe('event');
    expect(signalFor(edge({ semantic: 'calls', kind: 'event' }), web, api)).toBe('event');
    expect(signalFor(edge({ semantic: 'calls', kind: 'async' }), web, api)).toBe('event');
  });

  it('a write to a store is a write; reading one is a request for what it holds', () => {
    expect(signalFor(edge({ semantic: 'writes' }), api, orders)).toBe('write');
    expect(signalFor(edge({ semantic: 'readsWrites' }), api, orders)).toBe('write');
    expect(signalFor(edge({ semantic: 'reads' }), api, orders)).toBe('request');
  });

  it('into or out of a Junction is a handoff, whatever the line says', () => {
    expect(signalFor(edge({ semantic: 'http' }), api, junction)).toBe('handoff');
    expect(signalFor(edge(), junction, api)).toBe('handoff');
  });

  it('a connector that says nothing known is traced: no protocol is guessed', () => {
    expect(signalFor(edge({ directed: false }), web, api)).toBe('trace');
    expect(signalFor(edge({ semantic: 'dependsOn' }), web, api)).toBe('trace');
    expect(signalFor(edge(), web, note)).toBe('trace');
    // A name is not a meaning.
    const kafka = node('Kafka', 'note');
    expect(signalFor(edge(), web, kafka)).toBe('trace');
  });

  it('what is only proposed is never shown working', () => {
    for (const semantic of ['http', 'publishes', 'writes'] as const) {
      expect(signalFor(edge({ semantic }), api, semantic === 'publishes' ? topic : semantic === 'writes' ? orders : web, { proposed: true })).toBe('trace');
    }
    expect(signalFor(edge({ semantic: 'http', hasResponse: true }), web, api, { proposed: true, replying: true })).toBe('trace');
  });

  it('an end that is gone is traced', () => {
    expect(signalFor(edge({ semantic: 'http' }), web, undefined)).toBe('trace');
    expect(signalFor(edge({ semantic: 'http' }), undefined, api)).toBe('trace');
  });

  it('answers with one of the kinds it names', () => {
    expect(SIGNALS).toContain(signalFor(edge(), web, api));
  });
});

/**
 * A technology is read one way only: as the kind it gave the shape it was assigned to. So a Queue
 * made as Kafka says it is a stream, and the step that takes from it is told as a read of a log;
 * a shape that is merely called Kafka says nothing.
 */
describe('messagingOf', () => {
  const made = (id: string, technology: string): DraftNode => ({ ...node(id, 'queue'), ...technologyStart('queue', technology) });
  const kafka = made('events', 'Kafka');
  const sns = made('alerts', 'Amazon SNS');
  const rabbit = made('jobs', 'RabbitMQ');
  const from = (source: DraftNode, target: DraftNode, extra: Partial<DraftEdge> = {}) => messagingOf({ ...edge(extra), source: source.id, target: target.id }, source, target);

  it('reads the kind a technology gave the shape: a stream, a topic, a queue', () => {
    expect(kafka.queueKind).toBe('stream');
    expect(from(api, kafka, { semantic: 'publishes' })).toEqual({ channel: 'stream', leg: 'publish' });
    expect(from(kafka, api, { semantic: 'consumes' })).toEqual({ channel: 'stream', leg: 'deliver' });
    expect(from(api, sns, { semantic: 'publishes' })).toEqual({ channel: 'topic', leg: 'publish' });
    expect(from(rabbit, api, { semantic: 'consumes' })).toEqual({ channel: 'queue', leg: 'deliver' });
  });

  it('reads the same kind chosen by hand, with no technology at all', () => {
    const log = node('log', 'queue', { queueKind: 'stream' });
    expect(from(log, api, { semantic: 'consumes' })).toEqual({ channel: 'stream', leg: 'deliver' });
    expect(from(api, topic, { semantic: 'publishes' })).toEqual({ channel: 'queue', leg: 'publish' });
  });

  it('takes a dead-letter queue for the queue it is', () => {
    const dead = node('dead', 'queue', { deliveryRole: 'dead-letter' });
    expect(from(dead, api, { semantic: 'consumes' })).toEqual({ channel: 'queue', leg: 'deliver' });
  });

  it('says nothing where no messaging shape is at either end, whatever anything is called', () => {
    expect(from(web, api, { semantic: 'calls', async: true })).toBeNull();
    expect(from(web, node('Kafka', 'service'), { semantic: 'calls' })).toBeNull();
    expect(from(api, orders, { semantic: 'writes' })).toBeNull();
    expect(messagingOf(edge({ semantic: 'publishes' }), api, undefined)).toBeNull();
  });
});

describe('technologiesOf', () => {
  it('names what a person assigned to a store or a messaging shape, as they wrote it', () => {
    const kafka = node('events', 'queue', { technology: ' Kafka 3.7 ' });
    const postgres = node('orders', 'database', { technology: 'PostgreSQL 16' });
    expect(technologiesOf(api, kafka)).toEqual(['Kafka 3.7']);
    expect(technologiesOf(kafka, postgres)).toEqual(['Kafka 3.7', 'PostgreSQL 16']);
  });

  it('leaves what a service is built with on the service, and says each name once', () => {
    const go = node('api', 'service', { technology: 'Go' });
    expect(technologiesOf(go, web)).toEqual([]);
    const a = node('a', 'database', { technology: 'Redis' });
    const b = node('b', 'database', { technology: 'Redis' });
    expect(technologiesOf(a, b)).toEqual(['Redis']);
    expect(technologiesOf(undefined, node('q', 'queue', { technology: '  ' }))).toEqual([]);
  });
});

/**
 * A step may light several connectors. They go at once, except where one leaves a queue, a topic
 * or a stream that another of them arrives at: that one waits for the first to land.
 */
describe('waitsOf', () => {
  const nodes = new Map<string, DraftNode>([web, api, orders, topic, node('worker', 'service'), node('mailer', 'service'), node('retry', 'queue')].map((each) => [each.id, each]));
  const line = (id: string, source: string, target: string): DraftEdge => createEdge({ id, source, target });

  it('holds work only at a messaging shape', () => {
    expect(holdsWork(topic)).toBe(true);
    expect(holdsWork(api)).toBe(false);
    expect(holdsWork(orders)).toBe(false);
    expect(holdsWork(undefined)).toBe(false);
  });

  it('has nothing wait in a step of one connector, or of connectors that only share a start', () => {
    expect(waitsOf([line('a', 'api', 'topic')], nodes)).toBeNull();
    expect(waitsOf([line('a', 'api', 'topic'), line('b', 'api', 'orders')], nodes)).toBeNull();
  });

  it('has what leaves a topic wait for what arrives at it', () => {
    const waits = waitsOf([line('out', 'topic', 'worker'), line('in', 'api', 'topic'), line('also', 'topic', 'mailer')], nodes);
    expect(waits && [...waits]).toEqual([['out', 1], ['also', 1]]);
  });

  it('does not order two connectors that meet at a service: the drawing does not say which came first', () => {
    expect(waitsOf([line('a', 'web', 'api'), line('b', 'api', 'orders')], nodes)).toBeNull();
  });

  it('follows a chain through two queues, one after another', () => {
    const waits = waitsOf([line('a', 'api', 'topic'), line('b', 'topic', 'retry'), line('c', 'retry', 'worker')], nodes);
    expect(waits?.get('b')).toBe(1);
    expect(waits?.get('c')).toBe(2);
  });

  it('ends on a loop drawn through two queues', () => {
    const waits = waitsOf([line('a', 'topic', 'retry'), line('b', 'retry', 'topic')], nodes);
    expect(waits?.get('a')).toBe(MAX_WAIT);
    expect(waits?.get('b')).toBe(MAX_WAIT);
  });

  it('has nothing wait for a connector from a queue to itself', () => {
    expect(waitsOf([line('a', 'topic', 'topic'), line('b', 'topic', 'worker')], nodes)).toBeNull();
  });
});
