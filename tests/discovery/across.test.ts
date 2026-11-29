// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compose } from '../../src/agent/compile';
import { validateToolInput } from '../../src/agent/contract';
import { projectAcross, shapeIdFor, withConfirmed, type AcrossChoice } from '../../src/agent/discovered';
import { applyUpdate } from '../../src/agent/patch';
import { roomsOf } from '../../src/depth/tree';
import { acrossDecisionOf, candidatesAcross, candidateWords, decisionFor, keyWords, MAX_PAIRS, withDecisions, type AcrossDecision, type Candidate } from '../../src/discovery/across';
import { discover, factId, linkId, memoryReader, PROVIDERS, SPRING_READER, type Fact, type Link, type Snapshot } from '../../src/discovery';
import { withoutSourceReferences, withSources } from '../../src/document/sources';
import type { DraftDocument, DraftEdge } from '../../src/document/types';
import { parseDocument } from '../../src/document/validate';
import { deserializeDocument, serializeDocument } from '../../src/export/project';
import { ticking } from './support';

/**
 * Candidates across sources: the representative system (an online store in six repositories),
 * the five ways two sources look joined and are not, what a decision does over a refresh, what
 * confirming draws, and the work, held to the size of what was read.
 */

const ROOT = join(import.meta.dirname, '..', 'fixtures', 'sources', 'across');
const SYSTEM = ['orders', 'payments', 'notifications', 'platform', 'contracts', 'shared-lib'] as const;

/** A repository of the fixture system, as a reader over memory takes it, with changes laid over it. */
function repository(name: string, changes: Record<string, string | null> = {}): Record<string, string> {
  const root = join(ROOT, name);
  const files: Record<string, string> = {};
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) files[relative(root, join(entry.parentPath, entry.name)).split(sep).join('/')] = readFileSync(join(entry.parentPath, entry.name), 'utf8');
  }
  for (const [path, text] of Object.entries(changes)) {
    if (text === null) delete files[path];
    else files[path] = text;
  }
  return files;
}

const read = (name: string, files: Record<string, string> = repository(name), id = `src_${name}`): Promise<Snapshot> => discover(memoryReader(files), { source: { id, name }, providers: PROVIDERS, now: ticking() });
const system = (): Promise<Snapshot[]> => Promise.all(SYSTEM.map((name) => read(name)));
/** A candidate as one line: what it says, its key, and the sources of its ends. */
const said = (candidates: readonly Candidate[]): string[] => candidates.map((candidate) => `${candidateWords(candidate)} | ${keyWords(candidate.key)} | ${candidate.from.source} -> ${candidate.to.source}`).sort();

describe('the representative system', () => {
  it('offers exactly what an explicit key shared by two sources says, and nothing else', async () => {
    const reading = candidatesAcross(await system());
    expect(reading.partial).toBe(false);
    expect(reading.notes).toEqual([]);
    expect(said(reading.candidates)).toEqual([
      // A specification repository's document listing the one server host the payments repository's document lists.
      // (The order events' document is titled what the orders code calls itself: a name, and no key.)
      'The payments specification describes payments-service | same server host payments.internal:8080 | src_contracts -> src_payments',
      // The Feign client's address is the host the payments specification is served at.
      'orders-api calls payments-service | same host payments.internal:8080 | src_orders -> src_payments',
      // The same topic, on brokers both sources' files settle to the same hosts (written in another order).
      'orders-api publishes orders.created.v1, notifications consumes it | same topic on kafka-1.internal | src_orders -> src_notifications',
    ]);
    const calls = reading.candidates.find((candidate) => candidate.kind === 'calls')!;
    expect(calls.why).toBe('A declared client is set to the host payments.internal, and a specification in the other source lists that host among its servers.');
    expect(calls.evidence).toEqual({
      from: [
        { path: 'src/main/java/com/shop/orders/payments/PaymentsClient.java', line: 8, symbol: 'PaymentsClient' },
        { path: 'src/main/resources/application.yml', line: 8, symbol: 'payments.base-url' },
      ],
      to: [{ path: 'openapi.yaml', line: 3, symbol: 'payments-service' }],
    });
    const event = reading.candidates.find((candidate) => candidate.kind === 'publishes-consumes')!;
    expect(event.why).toBe('Both name the channel orders.created.v1 on the same brokers, kafka-1.internal among them, as each default configuration sets them.');
    for (const candidate of reading.candidates) {
      expect(candidate.id).toMatch(/^c_[0-9a-f]{16}$/);
      // Never a word that rates or guesses.
      expect(`${candidateWords(candidate)} ${keyWords(candidate.key)} ${candidate.why}`).not.toMatch(/likely|probabl|score|confiden|%|match/i);
    }
  });

  it('is the same whatever order the sources are handed in, and on every read of the same files', async () => {
    const snapshots = await system();
    const once = candidatesAcross(snapshots);
    expect(candidatesAcross([...snapshots].reverse())).toEqual(once);
    expect(candidatesAcross([snapshots[3]!, snapshots[0]!, snapshots[5]!, snapshots[2]!, snapshots[4]!, snapshots[1]!])).toEqual(once);
    expect(candidatesAcross(await system()).candidates.map((candidate) => candidate.id)).toEqual(once.candidates.map((candidate) => candidate.id));
  });

  it('reads only sources the diagram lists, and nothing of one source alone', async () => {
    const snapshots = await system();
    expect(said(candidatesAcross(snapshots, { listed: ['src_orders', 'src_notifications'] }).candidates)).toEqual(['orders-api publishes orders.created.v1, notifications consumes it | same topic on kafka-1.internal | src_orders -> src_notifications']);
    expect(candidatesAcross([snapshots[0]!]).candidates).toEqual([]);
    // Two snapshots of one source are one source.
    expect(candidatesAcross([snapshots[0]!, snapshots[0]!]).candidates).toEqual([]);
  });
});

describe('what looks joined and is not: no candidate', () => {
  it('two applications called the same thing in unrelated projects', async () => {
    const app = (pkg: string) => `package com.${pkg};\nimport org.springframework.boot.autoconfigure.SpringBootApplication;\n@SpringBootApplication\npublic class App {}\n`;
    const a = await read('a', { 'settings.gradle.kts': 'rootProject.name = "a"', 'src/main/resources/application.properties': 'spring.application.name=orders\n', 'src/main/java/com/a/App.java': app('a') });
    const b = await read('b', { 'settings.gradle.kts': 'rootProject.name = "b"', 'src/main/resources/application.properties': 'spring.application.name=orders\n', 'src/main/java/com/b/App.java': app('b') });
    expect(a.facts.some((fact) => fact.kind === 'application' && fact.name === 'orders')).toBe(true);
    expect(b.facts.some((fact) => fact.kind === 'application' && fact.name === 'orders')).toBe(true);
    expect(candidatesAcross([a, b]).candidates).toEqual([]);
    // And two specifications titled the same, in two repositories of specifications.
    const spec = 'openapi: 3.0.0\ninfo:\n  title: orders\n';
    expect(candidatesAcross([await read('c', { 'openapi.yaml': spec }), await read('d', { 'openapi.yaml': spec })]).candidates).toEqual([]);
  });

  it('the same topic name on different brokers', async () => {
    const elsewhere = repository('notifications', { 'src/main/resources/application.properties': 'spring.application.name=notifications\nspring.kafka.bootstrap-servers=kafka.eu.internal:9092\n' });
    const snapshots = [await read('orders'), await read('notifications', elsewhere)];
    expect(snapshots[1]!.facts.some((fact) => fact.kind === 'channel' && fact.name === 'orders.created.v1')).toBe(true);
    expect(candidatesAcross(snapshots).candidates).toEqual([]);
    // One host of the set differs: another set, another broker.
    const partly = repository('notifications', { 'src/main/resources/application.properties': 'spring.application.name=notifications\nspring.kafka.bootstrap-servers=kafka-1.internal:9092\n' });
    expect(candidatesAcross([snapshots[0]!, await read('notifications', partly)]).candidates).toEqual([]);
    // No brokers set at all: not known to be the same ones.
    const unset = repository('notifications', { 'src/main/resources/application.properties': 'spring.application.name=notifications\n' });
    expect(candidatesAcross([snapshots[0]!, await read('notifications', unset)]).candidates).toEqual([]);
    // The same words for brokers that are a different machine wherever they are read: `localhost`, or a one-label name a Compose network resolves.
    for (const servers of ['localhost:9092', 'kafka:9092', '127.0.0.1:9092']) {
      const local = (name: string, file: string, text: string) => read(name, repository(name, { [file]: text }));
      const orders = await local('orders', 'src/main/resources/application.yml', `spring:\n  application:\n    name: orders-api\n  kafka:\n    bootstrap-servers: ${servers}\n`);
      const notifications = await local('notifications', 'src/main/resources/application.properties', `spring.application.name=notifications\nspring.kafka.bootstrap-servers=${servers}\n`);
      expect(notifications.facts.some((fact) => fact.kind === 'broker'), servers).toBe(true);
      expect(candidatesAcross([orders, notifications]).candidates, servers).toEqual([]);
    }
  });

  it('the same endpoint path on another host', async () => {
    const moved = repository('payments', { 'openapi.yaml': repository('payments')['openapi.yaml']!.replace('http://payments.internal:8080', 'http://payments.eu.internal:8080') });
    const snapshots = [await read('orders'), await read('payments', moved)];
    // Both say POST /payments/{orderId}: a path is not an address.
    expect(snapshots[1]!.facts.some((fact) => fact.name === 'POST /payments/{orderId}')).toBe(true);
    expect(candidatesAcross(snapshots).candidates).toEqual([]);
    // Nor the same host on another port.
    const port = repository('payments', { 'openapi.yaml': repository('payments')['openapi.yaml']!.replace('payments.internal:8080', 'payments.internal:9090') });
    expect(candidatesAcross([snapshots[0]!, await read('payments', port)]).candidates).toEqual([]);
    // Nor a host that is a different machine wherever it is read.
    for (const host of ['localhost:8080', 'payments:8080']) {
      const client = repository('orders', { 'src/main/resources/application.yml': `spring:\n  application:\n    name: orders-api\npayments:\n  base-url: http://${host}\n` });
      const served = repository('payments', { 'openapi.yaml': repository('payments')['openapi.yaml']!.replace('payments.internal:8080', host) });
      expect(candidatesAcross([await read('orders', client), await read('payments', served)]).candidates, host).toEqual([]);
    }
  });

  it('a placeholder the files do not settle, used as a host, a topic or the brokers', async () => {
    const open = repository('orders', {
      'src/main/resources/application.yml': 'spring:\n  application:\n    name: orders-api\n  kafka:\n    bootstrap-servers: ${KAFKA_SERVERS}\npayments:\n  base-url: ${PAYMENTS_URL}\n',
      'src/main/java/com/shop/orders/events/OrderEvents.java': repository('orders')['src/main/java/com/shop/orders/events/OrderEvents.java']!.replace('"orders.created.v1"', '"${ORDERS_TOPIC}"'),
    });
    const orders = await read('orders', open);
    expect(orders.facts.filter((fact) => fact.resolution === 'unresolved').map((fact) => fact.name).sort()).toEqual(expect.arrayContaining(['payments']));
    expect(candidatesAcross([orders, await read('payments'), await read('notifications')]).candidates).toEqual([]);
    // Set only for a profile: what holds then is no key either.
    const profiled = repository('orders', {
      'src/main/resources/application.yml': 'spring:\n  application:\n    name: orders-api\n',
      'src/main/resources/application-prod.yml': 'spring:\n  kafka:\n    bootstrap-servers: kafka-1.internal:9092,kafka-2.internal:9092\npayments:\n  base-url: http://payments.internal:8080\n',
    });
    expect(said(candidatesAcross([await read('orders', profiled), await read('payments'), await read('notifications')]).candidates)).toEqual([]);
  });

  it('a shared library that is not a deployed application', async () => {
    const library = await read('shared-lib');
    // It declares a client to the payments host and sends on the orders topic, against the same brokers: and no application is built from it.
    expect(library.facts.filter((fact) => fact.kind === 'application')).toEqual([]);
    expect(candidatesAcross([library, await read('payments'), await read('notifications')]).candidates).toEqual([]);
  });

  it('a read that did not reach the end of a file under one end', async () => {
    // Read, with something in it not followed or not kept (`unresolved`): what the file says is not settled.
    const orders = await read('orders');
    const cut: Snapshot = { ...orders, units: orders.units.map((unit) => (unit.path.endsWith('PaymentsClient.java') ? { ...unit, state: 'unresolved' as const } : unit)) };
    expect(said(candidatesAcross([orders, await read('payments')]).candidates)).toHaveLength(1);
    expect(candidatesAcross([cut, await read('payments')]).candidates).toEqual([]);
    // And the same of the other end: a specification not read to its end lists no server to call.
    const payments = await read('payments');
    const unread: Snapshot = { ...payments, units: payments.units.map((unit) => (unit.path === 'openapi.yaml' ? { ...unit, state: 'unresolved' as const } : unit)) };
    expect(candidatesAcross([orders, unread]).candidates).toEqual([]);
  });
});

describe('decisions', () => {
  const decide = (candidate: Candidate, decided: AcrossDecision['decided'], at = 1_700_000_000_000): [string, AcrossDecision] => [candidate.id, decisionFor(candidate, decided, at)];

  it('survive a refresh: the same files read again give the same candidate, and it stays decided', async () => {
    const first = candidatesAcross(await system()).candidates;
    const decisions = new Map([decide(first[0]!, 'confirmed'), decide(first[1]!, 'ignored')]);
    const again = withDecisions(candidatesAcross(await system()).candidates, decisions);
    expect(again.open.map((candidate) => candidate.id)).toEqual(first.slice(2).map((candidate) => candidate.id));
    expect(again.decided.map((entry) => [entry.id, entry.decision.decided, entry.candidate?.id])).toEqual(
      expect.arrayContaining([
        [first[0]!.id, 'confirmed', first[0]!.id],
        [first[1]!.id, 'ignored', first[1]!.id],
      ]),
    );
  });

  it('whose candidate is no longer offered after a source changed are kept, and said to be no longer offered', async () => {
    const before = candidatesAcross(await system()).candidates;
    const event = before.find((candidate) => candidate.kind === 'publishes-consumes')!;
    const decisions = new Map([decide(event, 'confirmed')]);
    const renamed = repository('notifications', { 'src/main/java/com/shop/notifications/email/OrderEmails.java': repository('notifications')['src/main/java/com/shop/notifications/email/OrderEmails.java']!.replace('orders.created.v1', 'orders.placed.v2') });
    const after = withDecisions(candidatesAcross([await read('orders'), await read('notifications', renamed)]).candidates, decisions);
    expect(after.open).toEqual([]);
    // Never dropped, never applied: the decision, with what it was about, and no candidate.
    expect(after.decided).toEqual([{ id: event.id, decision: decisions.get(event.id)! }]);
    expect(candidateWords(after.decided[0]!.decision)).toBe('orders-api publishes orders.created.v1, notifications consumes it');
  });

  it('are held to their shape when read back, and anything else is no decision', async () => {
    const candidate = candidatesAcross(await system()).candidates[0]!;
    const kept = decisionFor(candidate, 'chosen', Date.UTC(2026, 10, 29), { fact: candidate.to.fact, name: 'payments-service' });
    expect(acrossDecisionOf(JSON.parse(JSON.stringify(kept)), candidate.id)).toEqual(kept);
    // A date no person made here (one past what a date can be formatted as broke the panel).
    for (const broken of [null, 'confirmed', { ...kept, decided: 'maybe' }, { ...kept, at: -1 }, { ...kept, at: 1e20 }, { ...kept, at: 5 }, { ...kept, kind: 'joins' }, { ...kept, from: { ...kept.from, fact: '../x' } }, { ...kept, chosen: undefined }, { ...kept, key: { kind: 'host', value: 'x'.repeat(400) } }, { ...kept, to: { ...kept.to, name: 'a‮b' } }]) {
      expect(acrossDecisionOf(broken, candidate.id)).toBeNull();
    }
    // A body stored under another candidate's id is not that candidate's decision.
    const other = candidatesAcross(await system()).candidates[1]!;
    expect(acrossDecisionOf(JSON.parse(JSON.stringify(kept)), other.id)).toBeNull();
    // Nor one whose end was renamed since: the id is made of the names too.
    expect(acrossDecisionOf({ ...JSON.parse(JSON.stringify(kept)), to: { ...kept.to, name: 'billing' } }, candidate.id)).toBeNull();
  });
});

describe('confirming', () => {
  const diagram = (sources: readonly Snapshot[]): DraftDocument => {
    const parsed = deserializeDocument(compose({ title: 'Store', nodes: [{ id: 'web', type: 'service', label: 'Storefront' }] }, 'd_across0001').text);
    if (!parsed.ok) throw new Error(parsed.error);
    return withSources(parsed.document, sources.map((snapshot) => ({ id: snapshot.source.id, name: snapshot.source.name })));
  };
  const applied = (file: DraftDocument, from: Snapshot, to: Snapshot, choice: AcrossChoice): DraftDocument => {
    const projection = projectAcross(file, from, to, choice);
    let next = file;
    for (const [index, request] of projection.requests.entries()) {
      validateToolInput('update_diagram', { requestId: `r${index}`, diagramId: 'd', expectedRevision: 'f:1', ops: request.ops, ...(request.view.length ? { view: { inside: request.view } } : {}) }, { deferUpdateSet: true });
      next = applyUpdate(next, request.view, request.ops, undefined).file;
    }
    return projection.confirm ? withConfirmed(next, projection.confirm) : next;
  };
  const everyEdge = (file: DraftDocument): DraftEdge[] => roomsOf(file).flatMap((room) => room.graph.edges);

  it('draws the two ends and ONE connector carrying both sides\' references and the person\'s join, and nothing else', async () => {
    const [orders, payments] = [await read('orders'), await read('payments')];
    const candidate = candidatesAcross([orders, payments]).candidates[0]!;
    const file = diagram([orders, payments]);
    const next = applied(file, orders, payments, { candidate });
    const names = next.nodes.map((node) => node.text).sort();
    expect(names).toEqual(['Storefront', 'orders-api', 'payments-service']);
    const edges = everyEdge(next);
    expect(edges).toHaveLength(1);
    const edge = edges[0]!;
    expect(edge).toMatchObject({ source: shapeIdFor('src_orders', candidate.from.fact), target: shapeIdFor('src_payments', candidate.to.fact), semantic: 'calls', confirmed: true });
    // Each side's references as its reader wrote them: two sources, neither stronger for the other.
    expect(edge.evidence!.map((entry) => [entry.source, entry.path, entry.basis, entry.via])).toEqual([
      ['src_orders', 'src/main/java/com/shop/orders/payments/PaymentsClient.java', 'observed', 'spring/2'],
      ['src_orders', 'src/main/resources/application.yml', 'observed', 'spring/2'],
      ['src_payments', 'openapi.yaml', 'observed', 'openapi/1'],
    ]);
    // It is kept when the file is saved and read again, and goes wherever references do not.
    const reopened = parseDocument(serializeDocument(next));
    expect(reopened.ok && everyEdge(reopened.document)[0]!.confirmed).toBe(true);
    expect(everyEdge(withoutSourceReferences(next))[0]).not.toHaveProperty('confirmed');
    // A join is of two sources: without them it is not kept.
    const one = parseDocument(serializeDocument({ ...next, edges: next.edges.map((entry) => ({ ...entry, evidence: entry.evidence!.filter((ref) => ref.source === 'src_orders') })) }));
    expect(one.ok && everyEdge(one.document)[0]!.confirmed).toBeUndefined();
  });

  it('cites a connector already joining the two, in place of drawing a second', async () => {
    const [orders, notifications] = [await read('orders'), await read('notifications')];
    const candidate = candidatesAcross([orders, notifications]).candidates[0]!;
    const drawn = applied(diagram([orders, notifications]), orders, notifications, { candidate });
    const edge = everyEdge(drawn)[0]!;
    expect(edge).toMatchObject({ semantic: 'event', label: 'orders.created.v1', confirmed: true });
    // Confirmed again (after a reconsider, say): the same one connector, citing the same references.
    const again = applied(drawn, orders, notifications, { candidate });
    expect(everyEdge(again)).toHaveLength(1);
    expect(everyEdge(again)[0]!.evidence).toEqual(edge.evidence);
    // One the person drew between the two shapes themselves, saying the same kind of thing, is cited, and marked.
    const own: DraftDocument = { ...drawn, edges: [{ ...edge, id: 'mine', evidence: undefined, confirmed: undefined, label: 'events', semantic: 'publishes' }] };
    const cited = applied(own, orders, notifications, { candidate });
    expect(everyEdge(cited).map((entry) => [entry.id, entry.label, entry.semantic, entry.confirmed, entry.evidence?.length])).toEqual([['mine', 'events', 'publishes', true, 2]]);
    // So is one that says nothing of what it is, or that inference gave a meaning of the same kind.
    for (const said of [{ semantic: undefined }, { semantic: 'publishes' as const, semanticsOrigin: 'inferred' as const }]) {
      const plain: DraftDocument = { ...drawn, edges: [{ ...edge, id: 'mine', evidence: undefined, confirmed: undefined, ...said }] };
      expect(everyEdge(applied(plain, orders, notifications, { candidate }))[0]).toMatchObject({ id: 'mine', confirmed: true, ...said });
    }
    // Inferred or not, a meaning of another kind is left as it is.
    const replicates: DraftDocument = { ...drawn, edges: [{ ...edge, id: 'mine', evidence: undefined, confirmed: undefined, semantic: 'replicates', semanticsOrigin: 'inferred' }] };
    expect(applied(replicates, orders, notifications, { candidate })).toBe(replicates);
    // A connector already holding as many references as one holds has no room for both sides: nothing is joined.
    const full: DraftDocument = { ...drawn, edges: [{ ...edge, id: 'mine', confirmed: undefined, evidence: Array.from({ length: 8 }, (_unused, index) => ({ path: `doc/${index}.md`, basis: 'observed' as const })) }] };
    const crowded = projectAcross(full, orders, notifications, { candidate });
    expect(crowded.confirm).toBeUndefined();
    expect(crowded.skipped).toEqual([{ id: candidate.id, reason: "The connector between them already holds 8 references, so there is no room for both sides'. Nothing was joined." }]);
  });

  it('never relabels or cites a connector the person drew saying something else', async () => {
    const [orders, payments] = [await read('orders'), await read('payments')];
    const candidate = candidatesAcross([orders, payments]).candidates[0]!;
    const drawn = applied(diagram([orders, payments]), orders, payments, { candidate });
    const edge = everyEdge(drawn)[0]!;
    const reads: DraftDocument = { ...drawn, edges: [{ ...edge, id: 'mine', evidence: undefined, confirmed: undefined, semantic: 'reads', semanticsOrigin: 'explicit' }] };
    const projection = projectAcross(reads, orders, payments, { candidate });
    // Left exactly as it is, and said: a second ordinary connector the same way round is not one a diagram takes.
    expect(projection.requests).toEqual([]);
    expect(projection.confirm).toBeUndefined();
    expect(projection.skipped).toEqual([{ id: candidate.id, reason: 'orders-api and payments-service are already joined by "reads"; it is left as it is, so nothing is drawn.' }]);
    expect(applied(reads, orders, payments, { candidate })).toBe(reads);
  });

  it('points the end at the fact the person chose instead', async () => {
    const [orders, payments] = [await read('orders'), await read('payments')];
    const candidate = candidatesAcross([orders, payments]).candidates[0]!;
    const spring = payments.facts.find((fact) => fact.kind === 'application' && fact.by === 'spring')!;
    const next = applied(diagram([orders, payments]), orders, payments, { candidate, to: spring.id });
    expect(everyEdge(next)[0]).toMatchObject({ target: shapeIdFor('src_payments', spring.id), confirmed: true });
    expect(everyEdge(next)[0]!.evidence!.filter((entry) => entry.source === 'src_payments').map((entry) => entry.via)).toEqual(['spring/2', 'spring/2']);
  });

  it('puts a specification\'s references on the shape of what it describes, and draws no connector', async () => {
    const [contracts, payments] = [await read('contracts'), await read('payments')];
    const candidate = candidatesAcross([contracts, payments]).candidates.find((entry) => entry.kind === 'same-thing')!;
    const projection = projectAcross(diagram([contracts, payments]), contracts, payments, { candidate });
    expect(projection.confirm).toBeUndefined();
    const next = applied(diagram([contracts, payments]), contracts, payments, { candidate });
    expect(everyEdge(next)).toEqual([]);
    const shape = next.nodes.find((node) => node.text === 'payments-service')!;
    expect(new Set(shape.evidence!.map((entry) => entry.source))).toEqual(new Set(['src_payments', 'src_contracts']));
  });

  it('refuses a diagram not connected to both sources, and a later read never edits what it drew', async () => {
    const [orders, payments] = [await read('orders'), await read('payments')];
    const candidate = candidatesAcross([orders, payments]).candidates[0]!;
    expect(projectAcross(diagram([orders]), orders, payments, { candidate })).toEqual({ requests: [], skipped: [{ id: candidate.id, reason: 'The diagram is not connected to both sources.' }] });
    const drawn = applied(diagram([orders, payments]), orders, payments, { candidate });
    // The source changes; the candidate is no longer offered; nothing reaches the connector.
    const moved = await read('payments', repository('payments', { 'openapi.yaml': repository('payments')['openapi.yaml']!.replace('payments.internal', 'payments.eu.internal') }));
    expect(candidatesAcross([orders, moved]).candidates).toEqual([]);
    expect(everyEdge(drawn)[0]!.confirmed).toBe(true);
  });
});

describe('work in proportion to what was read', () => {
  /** A source of `apps` applications: each serves a host, calls the next source's, and sends and receives on one channel, all against one set of brokers. */
  function synthetic(index: number, apps: number, topic: (app: number) => string): Snapshot {
    const source = { id: `src_s${String(index).padStart(3, '0')}`, name: `s${index}` };
    const facts: Fact[] = [];
    const links: Link[] = [];
    const units = new Set<string>();
    const named = SPRING_READER.say('namedByConfig', [])!;
    const broker = factId('spring', 'broker', 'broker:kafka:kafka-1.internal:9092');
    facts.push({ id: broker, kind: 'broker', name: 'kafka-1.internal', origin: 'found', resolution: 'resolved', by: 'spring', refs: [{ path: 'application.properties' }], attrs: { via: 'kafka', hostsAreKeys: true } });
    units.add('application.properties spring');
    for (let app = 0; app < apps; app += 1) {
      const path = `app${app}/App.java`;
      const spec = `app${app}/openapi.yaml`;
      units.add(`${path} spring`).add(`${spec} openapi`);
      const id = factId('spring', 'application', `${index}:${app}`);
      facts.push({ id, kind: 'application', name: `s${index}-app${app}`, origin: 'found', resolution: 'resolved', by: 'spring', refs: [{ path }], why: named });
      facts.push({ id: factId('openapi', 'application', `${index}:${app}`), kind: 'application', name: `s${index}-api${app}`, origin: 'found', resolution: 'resolved', by: 'openapi', refs: [{ path: spec }], attrs: { host: `s${index}-app${app}.internal`, port: 443, serversComplete: true } });
      facts.push({ id: factId('spring', 'client', `${index}:${app}`), kind: 'client', name: `client${app}`, origin: 'found', resolution: 'resolved', by: 'spring', within: id, refs: [{ path }], attrs: { via: 'feign', host: `s${index + 1}-app${app}.internal`, port: 443 } });
      const channel = factId('spring', 'channel', `${index}:${app}`);
      facts.push({ id: channel, kind: 'channel', name: topic(app), origin: 'found', resolution: 'resolved', by: 'spring', within: id, refs: [{ path }], attrs: { via: 'kafka' } });
      const producer = factId('spring', 'producer', `${index}:${app}`);
      const consumer = factId('spring', 'consumer', `${index}:${app}`);
      facts.push({ id: producer, kind: 'producer', name: `send${app}`, origin: 'found', resolution: 'resolved', by: 'spring', within: id, refs: [{ path }] });
      facts.push({ id: consumer, kind: 'consumer', name: `receive${app}`, origin: 'found', resolution: 'resolved', by: 'spring', within: id, refs: [{ path }] });
      links.push({ id: linkId('spring', 'depends', id, broker), kind: 'depends', from: id, to: broker, origin: 'inferred', resolution: 'resolved', by: 'spring', refs: [{ path }] });
      links.push({ id: linkId('spring', 'publishes', producer, channel), kind: 'publishes', from: producer, to: channel, origin: 'found', resolution: 'resolved', by: 'spring', refs: [{ path }] });
      links.push({ id: linkId('spring', 'consumes', consumer, channel), kind: 'consumes', from: consumer, to: channel, origin: 'found', resolution: 'resolved', by: 'spring', refs: [{ path }] });
    }
    return {
      schema: 'draftcanvas.discovery/1',
      source,
      scope: '',
      providers: [{ id: 'openapi', version: 1 }, { id: 'spring', version: 2 }],
      revision: { content: index.toString(16).padStart(64, '0') },
      listing: { complete: true, files: units.size },
      units: [...units].map((entry) => ({ path: entry.split(' ')[0]!, provider: entry.split(' ')[1]!, state: 'scanned' as const })),
      facts,
      links,
      taken: { at: '2026-01-01T00:00:00.000Z', ms: 0 },
    };
  }
  const sources = (count: number, apps: number, topic: (app: number) => string) => Array.from({ length: count }, (_unused, index) => synthetic(index, apps, topic));

  it('grows with the facts, not with their pairs', () => {
    const work = (count: number) => candidatesAcross(sources(count, 50, (app) => `topic.${app}`)).work;
    const once = work(8);
    const four = work(32);
    expect(four).toBeLessThan(once * 4.6 + 2_000);
    // Each application of a source calls the next source's, and shares one topic with every other source.
    const reading = candidatesAcross(sources(8, 50, (app) => `topic.${app}`));
    // A source of several applications describes each host with a document of its own: the end is that document.
    expect(reading.candidates.filter((candidate) => candidate.kind === 'calls')).toHaveLength(7 * 50);
    expect(reading.candidates.find((candidate) => candidate.kind === 'calls')!.to.specification).toBe(true);
  });

  it('pairs no more than a bound on one key, however many share it', () => {
    const crowded = candidatesAcross(sources(40, 20, () => 'everyone'));
    const events = crowded.candidates.filter((candidate) => candidate.kind === 'publishes-consumes');
    expect(events.length).toBeGreaterThan(0);
    expect(events.length).toBeLessThanOrEqual(MAX_PAIRS);
    // Cut at the bound, and said: never cut without a word.
    expect(crowded.notes).toContain(`everyone has more senders and receivers than are paired; only the first ${MAX_PAIRS} pairs are offered.`);
    const twice = candidatesAcross(sources(80, 20, () => 'everyone'));
    expect(twice.work).toBeLessThan(crowded.work * 2.3 + 2_000);
  });

  it('stops at its budget, and says it did', async () => {
    const reading = candidatesAcross(await system(), { budget: 40 });
    expect(reading.partial).toBe(true);
    expect(reading.work).toBeLessThanOrEqual(41);
  });
});

describe('what a repository of specifications is', () => {
  it('holds specifications and nothing built from code: a service with its own description is not one', async () => {
    const spec = 'openapi: 3.0.0\ninfo:\n  title: orders-api\nservers:\n  - url: http://payments.internal:8080\n';
    // A repository with a build file and no application of code read from it: its document describes, whatever else is there.
    const service = await read('node-orders', { 'package.json': '{ "name": "orders" }', 'openapi.yaml': spec });
    const orders = await read('orders');
    expect(said(candidatesAcross([service, orders]).candidates)).toEqual([]);
    // Alone in a repository: never called, and its title is no key to the code named so.
    const alone = await read('specs', { 'openapi.yaml': spec });
    expect(said(candidatesAcross([alone, orders]).candidates)).toEqual([]);
    // It describes the one application of code beside the document that lists the same host.
    expect(said(candidatesAcross([alone, await read('payments')]).candidates)).toEqual(['The orders-api specification describes payments-service | same server host payments.internal:8080 | src_specs -> src_payments']);
    expect(said(candidatesAcross([service, await read('payments')]).candidates)).toEqual(['The orders-api specification describes payments-service | same server host payments.internal:8080 | src_node-orders -> src_payments']);
  });
});

describe('a key that points at more than one thing: nothing offered, and said once', () => {
  const openapi = (title: string, host: string) => `openapi: 3.0.0\ninfo:\n  title: ${title}\nservers:\n  - url: http://${host}\n`;

  it('a gateway host two specifications list', async () => {
    // A repository of specifications whose two documents both list the front everything is served behind.
    const specs = await read('specs', { 'payments/openapi.yaml': openapi('payments', 'payments.internal:8080'), 'refunds/openapi.yaml': openapi('refunds', 'payments.internal:8080') });
    const reading = candidatesAcross([specs, await read('payments')]);
    expect(reading.candidates).toEqual([]);
    expect(reading.notes).toEqual(['payments.internal:8080 is listed by 2 specifications, so it does not say which one is which.']);
  });

  it('a host two deployed applications are served at', async () => {
    // Another application of code, whose own document lists the host the payments document lists: a shared front.
    const ledger = await read('ledger', { 'settings.gradle.kts': 'rootProject.name = "ledger"', 'src/main/resources/application.properties': 'spring.application.name=ledger\n', 'src/main/java/com/ledger/App.java': 'package com.ledger;\nimport org.springframework.boot.autoconfigure.SpringBootApplication;\n@SpringBootApplication\npublic class App {}\n', 'openapi.yaml': openapi('ledger', 'payments.internal:8080') });
    const reading = candidatesAcross([await read('orders'), await read('payments'), ledger]);
    expect(said(reading.candidates)).toEqual([]);
    expect(reading.notes).toEqual(['payments.internal:8080 is listed by 2 specifications, so it does not say which one is which.']);
    // And the same of a specification describing it: which of the two is not said.
    const reading2 = candidatesAcross([await read('contracts'), await read('payments'), ledger]);
    expect(reading2.candidates).toEqual([]);
    expect(reading2.notes).toEqual(['payments.internal:8080 is listed by 2 specifications, so it does not say which one is which.']);
  });

  it('a service name two applications carry', async () => {
    const app = (name: string) => ({ 'settings.gradle.kts': `rootProject.name = "${name}"`, 'src/main/resources/application.properties': 'spring.application.name=inventory\n', [`src/main/java/com/${name}/App.java`]: `package com.${name};\nimport org.springframework.boot.autoconfigure.SpringBootApplication;\n@SpringBootApplication\npublic class App {}\n` });
    const one = await read('stock', app('stock'));
    const orders = await read('orders');
    expect(said(candidatesAcross([orders, one]).candidates)).toEqual(['orders-api calls inventory | same service name inventory | src_orders -> src_stock']);
    const reading = candidatesAcross([orders, one, await read('warehouse', app('warehouse'))]);
    expect(reading.candidates).toEqual([]);
    expect(reading.notes).toEqual(['inventory is the name of 2 applications, so it does not say which one is which.']);
  });
});
