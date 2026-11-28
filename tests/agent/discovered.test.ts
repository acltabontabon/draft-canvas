import { describe, expect, it } from 'vitest';
import { compose } from '../../src/agent/compile';
import { validateToolInput } from '../../src/agent/contract';
import { evidenceOf, projectDiscovery, relationshipIdFor, shapeIdFor, type Projection } from '../../src/agent/discovered';
import { applyUpdate } from '../../src/agent/patch';
import { roomsOf } from '../../src/depth/tree';
import { withSources } from '../../src/document/sources';
import type { DraftDocument, DraftEdge, DraftNode, SourceEvidence } from '../../src/document/types';
import { parseDocument } from '../../src/document/validate';
import { composeProvider, discover, manifestProvider, memoryReader, type Fact, type Link, type Snapshot } from '../../src/discovery';
import { deserializeDocument, serializeDocument } from '../../src/export/project';

const SOURCE = { id: 'src_shop', name: 'shop' };
const COMPOSE = ['services:', '  orders-api:', '    image: shop/orders', '    depends_on: [db, events, mailer, audit]', '  db:', '    image: postgres:16', '  events:', '    image: bitnami/kafka', '  mailer:', '    build: ./mailer', ''].join('\n');
const FILES = { 'docker-compose.yml': COMPOSE, 'orders/pom.xml': '<project/>' };

const read = (files: Record<string, string> = FILES, source = SOURCE, revision: { commit?: string; dirty?: boolean } = { commit: 'a1b2c3d4', dirty: true }): Promise<Snapshot> =>
  discover(memoryReader(files), { source, providers: [composeProvider, manifestProvider], revision, now: () => 0 });

function build(raw: Record<string, unknown>): DraftDocument {
  const parsed = deserializeDocument(compose({ title: 'Shop', ...raw }, 'd_discovered01').text);
  if (!parsed.ok) throw new Error(parsed.error);
  return withSources(parsed.document, [SOURCE]);
}

/** What a person had drawn before connecting the source: by hand, with a look and a place of their own. */
const drawn = () =>
  build({
    nodes: [
      { id: 'web', type: 'service', label: 'Storefront' },
      { id: 'orders', type: 'service', label: 'Orders', technology: 'Spring Boot 3', color: 'teal', evidence: [{ path: 'README.md', basis: 'inferred', explanation: 'Named in the overview.' }] },
      { id: 'store', type: 'database', label: 'Orders DB' },
    ],
    relationships: [
      { id: 'browse', from: 'web', to: 'orders', label: 'POST /orders' },
      { id: 'write', from: 'orders', to: 'store', label: 'Writes' },
    ],
  });

/** Every request as the app runs it: the published schema first, then the engine, on the view it names. */
function send(file: DraftDocument, projection: Projection): DraftDocument {
  let next = file;
  for (const [index, request] of projection.requests.entries()) {
    validateToolInput('update_diagram', { requestId: `r${index}`, diagramId: 'd', expectedRevision: 'f:1', ops: request.ops, ...(request.view.length ? { view: { inside: request.view } } : {}) }, { deferUpdateSet: true });
    next = applyUpdate(next, request.view, request.ops, undefined).file;
  }
  // And what comes out is a file a load would not change.
  const parsed = parseDocument(serializeDocument(next));
  if (!parsed.ok) throw new Error(parsed.error);
  expect(parsed.repairs).toEqual([]);
  return next;
}

const fact = (snapshot: Snapshot, name: string): Fact => snapshot.facts.find((entry) => entry.name === name && entry.by === 'compose')!;
const link = (snapshot: Snapshot, from: string, to: string): Link => snapshot.links.find((entry) => entry.from === fact(snapshot, from).id && entry.to === fact(snapshot, to)?.id)!;
const everyNode = (file: DraftDocument): DraftNode[] => roomsOf(file).flatMap((room) => room.graph.nodes);
const everyEdge = (file: DraftDocument): DraftEdge[] => roomsOf(file).flatMap((room) => room.graph.edges);
const node = (file: DraftDocument, id: string): DraftNode => everyNode(file).find((entry) => entry.id === id)!;
/** Everything about what was already there, to hold it to: nothing may move, be renamed, restyled or go. */
const untouched = (before: DraftDocument, after: DraftDocument, except: readonly string[] = []): void => {
  for (const was of everyNode(before)) {
    const now = node(after, was.id);
    expect(now, was.id).toBeDefined();
    const strip = ({ evidence: _evidence, inside: _inside, ...rest }: DraftNode) => rest;
    expect(strip(now), was.id).toEqual(strip(was));
    if (!except.includes(was.id)) expect(now.evidence, was.id).toEqual(was.evidence);
  }
  for (const was of everyEdge(before)) {
    const now = everyEdge(after).find((entry) => entry.id === was.id)!;
    const strip = ({ evidence: _evidence, ...rest }: DraftEdge) => rest;
    expect(strip(now), was.id).toEqual(strip(was));
    if (!except.includes(was.id)) expect(now.evidence, was.id).toEqual(was.evidence);
  }
};

describe('from what was found to a change to the diagram', () => {
  it('draws the facts a person chose as new shapes, each citing where it was read', async () => {
    const snapshot = await read();
    const before = drawn();
    const chosen = ['orders-api', 'db', 'events'].map((name) => fact(snapshot, name).id);
    const projection = projectDiscovery(before, snapshot, { facts: chosen });
    expect(projection.skipped).toEqual([]);
    expect(projection.requests).toHaveLength(1);
    expect(projection.requests[0]!.view).toEqual([]);
    const after = send(before, projection);
    untouched(before, after);
    expect(everyNode(after)).toHaveLength(everyNode(before).length + 3);

    const api = node(after, shapeIdFor(SOURCE.id, fact(snapshot, 'orders-api').id));
    expect(api).toMatchObject({ type: 'service', text: 'orders-api' });
    expect(api.evidence).toEqual([{ path: 'docker-compose.yml', basis: 'observed', symbol: 'orders-api', commit: 'a1b2c3d4', line: 2, source: 'src_shop', dirty: true, via: 'compose/1' }]);
    const db = node(after, shapeIdFor(SOURCE.id, fact(snapshot, 'db').id));
    expect(db).toMatchObject({ type: 'database', text: 'db', technology: 'PostgreSQL' });
    // An inference says so, and says what it was worked out from.
    expect(db.evidence).toEqual([{ path: 'docker-compose.yml', basis: 'inferred', symbol: 'db', commit: 'a1b2c3d4', line: 5, explanation: 'Declared as a service whose image is a PostgreSQL image.', source: 'src_shop', dirty: true, via: 'compose/1' }]);
    // A broker is a service that runs, drawn as one with its technology: never a Queue.
    const broker = node(after, shapeIdFor(SOURCE.id, fact(snapshot, 'events').id));
    expect(fact(snapshot, 'events').kind).toBe('broker');
    expect(broker).toMatchObject({ type: 'service', text: 'events', technology: 'Kafka' });
    expect(everyNode(after).some((entry) => entry.type === 'queue')).toBe(false);
  });

  it('adds a fact’s references to a shape that is already there, and changes nothing else about it', async () => {
    const snapshot = await read();
    const before = drawn();
    const id = fact(snapshot, 'orders-api').id;
    const projection = projectDiscovery(before, snapshot, { drawnAs: { [id]: 'orders' }, attach: [id] });
    expect(projection.requests).toEqual([{ view: [], ops: [{ op: 'update', id: 'orders', set: { evidence: [...node(before, 'orders').evidence!, ...evidenceOf(snapshot, fact(snapshot, 'orders-api'))] } }] }]);
    const after = send(before, projection);
    untouched(before, after, ['orders']);
    expect(everyNode(after)).toHaveLength(everyNode(before).length);
    // Beside the reference it had, never in place of it and never merged with it.
    expect(node(after, 'orders').evidence).toEqual([
      { path: 'README.md', basis: 'inferred', explanation: 'Named in the overview.' },
      { path: 'docker-compose.yml', basis: 'observed', symbol: 'orders-api', commit: 'a1b2c3d4', line: 2, source: 'src_shop', dirty: true, via: 'compose/1' },
    ]);
    // Chosen again: there is nothing new to add, so nothing is sent.
    expect(projectDiscovery(after, snapshot, { drawnAs: { [id]: 'orders' }, attach: [id] })).toEqual({ requests: [], skipped: [] });
    // Chosen as a new shape while it is said to be one already: its references, never a second shape.
    expect(projectDiscovery(before, snapshot, { facts: [id], drawnAs: { [id]: 'orders' } }).requests[0]!.ops.map((op) => op.op)).toEqual(['update']);
  });

  it('never draws a fact twice: chosen again, it is the shape it already is', async () => {
    const snapshot = await read();
    const id = fact(snapshot, 'mailer').id;
    const once = send(drawn(), projectDiscovery(drawn(), snapshot, { facts: [id] }));
    const again = projectDiscovery(once, snapshot, { facts: [id] });
    expect(again).toEqual({ requests: [], skipped: [] });
    // Read again at another commit: the new reference is added beside the old one.
    const later = await read(FILES, SOURCE, { commit: 'ffff0000' });
    const refreshed = send(once, projectDiscovery(once, later, { facts: [id] }));
    expect(everyNode(refreshed)).toHaveLength(everyNode(once).length);
    expect(node(refreshed, shapeIdFor(SOURCE.id, id)).evidence!.map((entry) => [entry.commit, entry.dirty])).toEqual([['a1b2c3d4', true], ['ffff0000', undefined]]);
  });

  it('adds one link alone between two shapes that are there', async () => {
    const snapshot = await read();
    const before = drawn();
    const chosen = link(snapshot, 'orders-api', 'events');
    // The two ends are shapes the person drew; the store is one, the queue is added first.
    const withQueue = send(before, projectDiscovery(before, snapshot, { facts: [fact(snapshot, 'events').id] }));
    const queue = shapeIdFor(SOURCE.id, fact(snapshot, 'events').id);
    const projection = projectDiscovery(withQueue, snapshot, { links: [chosen.id], drawnAs: { [fact(snapshot, 'orders-api').id]: 'orders' } });
    expect(projection.skipped).toEqual([]);
    expect(projection.requests).toEqual([{ view: [], ops: [{ op: 'add', relationships: [{ id: relationshipIdFor(SOURCE.id, chosen.id), from: 'orders', to: queue, semantic: 'dependsOn', evidence: evidenceOf(snapshot, chosen) }] }] }]);
    const after = send(withQueue, projection);
    untouched(withQueue, after);
    expect(everyEdge(after)).toHaveLength(everyEdge(withQueue).length + 1);
    const added = everyEdge(after).find((edge) => edge.id === relationshipIdFor(SOURCE.id, chosen.id))!;
    expect(added).toMatchObject({ source: 'orders', target: queue, semantic: 'dependsOn' });
    expect(added.evidence).toEqual([{ path: 'docker-compose.yml', basis: 'observed', symbol: 'orders-api', commit: 'a1b2c3d4', line: 2, source: 'src_shop', dirty: true, via: 'compose/1' }]);
    // Naming a shape as a fact's, for a link's sake, adds nothing to the shape.
    expect(node(after, 'orders').evidence).toEqual(node(before, 'orders').evidence);
  });

  it('gives a connector that already joins the two its references, never a second connector', async () => {
    const snapshot = await read();
    const before = drawn();
    const chosen = link(snapshot, 'orders-api', 'db');
    const projection = projectDiscovery(before, snapshot, { links: [chosen.id], drawnAs: { [fact(snapshot, 'orders-api').id]: 'orders', [fact(snapshot, 'db').id]: 'store' } });
    expect(projection.requests).toEqual([{ view: [], ops: [{ op: 'update', id: 'write', set: { evidence: evidenceOf(snapshot, chosen) } }] }]);
    const after = send(before, projection);
    untouched(before, after, ['write']);
    expect(everyEdge(after)).toHaveLength(everyEdge(before).length);
    expect(everyEdge(after).find((edge) => edge.id === 'write')).toMatchObject({ label: 'Writes', evidence: evidenceOf(snapshot, chosen) });
  });

  it('puts a group of facts inside a shape that is there, with the links between them', async () => {
    const snapshot = await read();
    const before = drawn();
    const facts = ['orders-api', 'db', 'mailer'].map((name) => fact(snapshot, name).id);
    const links = [link(snapshot, 'orders-api', 'db').id, link(snapshot, 'orders-api', 'mailer').id];
    const projection = projectDiscovery(before, snapshot, { facts, links, inside: 'orders' });
    expect(projection.skipped).toEqual([]);
    expect(projection.requests.map((request) => request.view)).toEqual([['orders']]);
    const after = send(before, projection);
    untouched(before, after);
    // The top view is as it was; the shape now holds a view of its own.
    expect(after.nodes.map((entry) => entry.id)).toEqual(before.nodes.map((entry) => entry.id));
    const inside = node(after, 'orders').inside!;
    expect(inside.nodes.map((entry) => [entry.type, entry.text]).sort()).toEqual([['component', 'mailer'], ['component', 'orders-api'], ['database', 'db']]);
    expect(inside.edges).toHaveLength(2);
    for (const entry of inside.nodes) expect(entry.evidence![0]).toMatchObject({ source: 'src_shop', via: 'compose/1' });
  });

  it('says what it did not write, and why, rather than writing something else', async () => {
    const snapshot = await read();
    const before = drawn();
    const unresolved = snapshot.links.find((entry) => typeof entry.to !== 'string')!;
    const cases: [string, Parameters<typeof projectDiscovery>[2], string][] = [
      ['f_0000000000000000', { facts: ['f_0000000000000000'] }, 'It is not in the snapshot.'],
      ['l_0000000000000000', { links: ['l_0000000000000000'] }, 'It is not in the snapshot.'],
      [unresolved.id, { links: [unresolved.id], drawnAs: { [fact(snapshot, 'orders-api').id]: 'orders' } }, 'Its other end was not resolved.'],
      [link(snapshot, 'orders-api', 'db').id, { links: [link(snapshot, 'orders-api', 'db').id] }, 'One of its ends is not drawn.'],
      [fact(snapshot, 'db').id, { facts: [fact(snapshot, 'db').id], inside: 'store' }, 'That shape cannot hold a view of its own.'],
      [fact(snapshot, 'db').id, { facts: [fact(snapshot, 'db').id], inside: 'nowhere' }, 'The shape to put it inside is not in that view.'],
      [fact(snapshot, 'db').id, { facts: [fact(snapshot, 'db').id], view: ['nowhere'] }, 'The view to add it to is not in the diagram.'],
      [fact(snapshot, 'db').id, { drawnAs: { [fact(snapshot, 'db').id]: 'nowhere' }, attach: [fact(snapshot, 'db').id] }, 'The shape it is said to be is not in the diagram.'],
      [fact(snapshot, 'db').id, { attach: [fact(snapshot, 'db').id] }, 'It is not a shape in the diagram, so there is nothing to add its references to.'],
    ];
    for (const [id, selection, reason] of cases) {
      const projection = projectDiscovery(before, snapshot, selection);
      expect(projection, reason).toEqual({ requests: [], skipped: [{ id, reason }] });
    }
    // Ends in two different views cannot be joined by one connector.
    const split = send(before, projectDiscovery(before, snapshot, { facts: [fact(snapshot, 'mailer').id], inside: 'orders' }));
    const across = projectDiscovery(split, snapshot, { links: [link(snapshot, 'orders-api', 'mailer').id], drawnAs: { [fact(snapshot, 'orders-api').id]: 'web' } });
    expect(across).toEqual({ requests: [], skipped: [{ id: link(snapshot, 'orders-api', 'mailer').id, reason: 'Its ends are in different views.' }] });
  });

  it('holds an element to eight references, keeping the ones it has', async () => {
    const snapshot = await read();
    const full: SourceEvidence[] = Array.from({ length: 8 }, (_unused, index) => ({ path: `docs/${index}.md`, basis: 'observed' }));
    const before = build({ nodes: [{ id: 'orders', type: 'service', label: 'Orders', evidence: full }] });
    const id = fact(snapshot, 'orders-api').id;
    const projection = projectDiscovery(before, snapshot, { drawnAs: { [id]: 'orders' }, attach: [id] });
    expect(projection).toEqual({ requests: [], skipped: [{ id, reason: '1 of its references did not fit: an element holds 8.' }] });
  });

  it('never takes the same fact read from another source for the shape it drew for this one', async () => {
    const snapshot = await read();
    const other = await read(FILES, { id: 'src_other', name: 'shop' });
    const id = fact(snapshot, 'db').id;
    // The same file in two sources gives the same fact id: two connections are still two sources.
    expect(fact(other, 'db').id).toBe(id);
    expect(shapeIdFor('src_other', id)).not.toBe(shapeIdFor('src_shop', id));
    const first = send(drawn(), projectDiscovery(drawn(), snapshot, { facts: [id] }));
    const second = send(first, projectDiscovery(first, other, { facts: [id] }));
    const stores = everyNode(second).filter((entry) => entry.text === 'db');
    expect(stores).toHaveLength(2);
    expect(stores.map((entry) => entry.evidence![0]!.source).sort()).toEqual(['src_other', 'src_shop']);
  });

  it('leaves kinds of fact that are not shapes undrawn, and carries a clean checkout as one', async () => {
    const clean = await read(FILES, SOURCE, { commit: 'a1b2c3d4' });
    const module = clean.facts.find((entry) => entry.kind === 'module')!;
    const after = send(drawn(), projectDiscovery(drawn(), clean, { facts: [module.id] }));
    const shape = node(after, shapeIdFor(SOURCE.id, module.id));
    expect(shape).toMatchObject({ type: 'service', text: 'orders' });
    expect(shape.evidence).toEqual([{ path: 'orders/pom.xml', basis: 'observed', commit: 'a1b2c3d4', source: 'src_shop', via: 'manifest/1' }]);
    const entry: Fact = { ...module, id: 'f_1111111111111111', kind: 'entry-point', name: '/orders/{id}' };
    expect(projectDiscovery(drawn(), { ...clean, facts: [...clean.facts, entry] }, { facts: [entry.id] })).toEqual({ requests: [], skipped: [{ id: entry.id, reason: 'A fact of this kind is not drawn as a shape.' }] });
  });

  it('draws a named topic or queue as a Queue, at the top and inside a shape', async () => {
    const snapshot = await read();
    const topic: Fact = { ...fact(snapshot, 'mailer'), id: 'f_2222222222222222', kind: 'channel', name: 'orders.placed' };
    const withTopic = { ...snapshot, facts: [...snapshot.facts, topic] };
    const top = send(drawn(), projectDiscovery(drawn(), withTopic, { facts: [topic.id] }));
    expect(node(top, shapeIdFor(SOURCE.id, topic.id))).toMatchObject({ type: 'queue', text: 'orders.placed' });
    const inside = send(drawn(), projectDiscovery(drawn(), withTopic, { facts: [topic.id, fact(snapshot, 'events').id], inside: 'orders' }));
    expect(node(inside, 'orders').inside!.nodes.map((entry) => [entry.type, entry.text]).sort()).toEqual([['queue', 'orders.placed'], ['service', 'events']]);
  });

  it('writes the same requests for the same choice, in whatever order it was made', async () => {
    const snapshot = await read();
    const facts = snapshot.facts.filter((entry) => entry.by === 'compose').map((entry) => entry.id);
    const links = snapshot.links.map((entry) => entry.id);
    const one = projectDiscovery(drawn(), snapshot, { facts, links });
    const two = projectDiscovery(drawn(), snapshot, { facts: [...facts].reverse(), links: [...links].reverse() });
    const stable = (projection: Projection) => JSON.stringify(projection.requests);
    // The diagrams differ only in the ids `compose` minted for them, which no request names.
    expect(stable(two)).toBe(stable(one));
    send(drawn(), one);
  });
});
