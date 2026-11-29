import { describe, expect, it } from 'vitest';
import { compose } from '../../src/agent/compile';
import { validateToolInput } from '../../src/agent/contract';
import { evidenceOf, projectDiscovery, projected, relationshipIdFor, shapeIdFor, type Projection } from '../../src/agent/discovered';
import { runJob } from '../../src/agent/jobs';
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
    // Read again at another commit: the reference to the same place is the newer one, in its place.
    const later = await read(FILES, SOURCE, { commit: 'ffff0000' });
    const refreshed = send(once, projectDiscovery(once, later, { facts: [id] }));
    expect(everyNode(refreshed)).toHaveLength(everyNode(once).length);
    expect(node(refreshed, shapeIdFor(SOURCE.id, id)).evidence!.map((entry) => [entry.commit, entry.dirty])).toEqual([['ffff0000', undefined]]);
    // However many commits go by, the element cites the place once.
    let current = refreshed;
    for (let commit = 1; commit <= 12; commit += 1) current = send(current, projectDiscovery(current, await read(FILES, SOURCE, { commit: `abcdef${String(commit).padStart(2, '0')}` }), { facts: [id] }));
    expect(node(current, shapeIdFor(SOURCE.id, id)).evidence).toHaveLength(1);
    expect(node(current, shapeIdFor(SOURCE.id, id)).evidence![0]!.commit).toBe('abcdef12');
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
    // Ends in two different views are never joined across them: the connector is between the shapes that hold each, where the two views meet.
    const split = send(before, projectDiscovery(before, snapshot, { facts: [fact(snapshot, 'mailer').id], inside: 'orders' }));
    const across = projectDiscovery(split, snapshot, { links: [link(snapshot, 'orders-api', 'mailer').id], drawnAs: { [fact(snapshot, 'orders-api').id]: 'web' } });
    expect(across.skipped).toEqual([]);
    expect(across.requests).toHaveLength(1);
    expect(across.requests[0]!.view).toEqual([]);
    // Those two are joined already, the same way round: that connector is the link, and gets its references.
    expect(across.requests[0]!.ops).toEqual([{ op: 'update', id: 'browse', set: { evidence: [expect.objectContaining({ path: 'docker-compose.yml', source: 'src_shop' })] } }]);
    const joined = send(split, across);
    untouched(split, joined, ['browse']);
    expect(joined.edges.filter((edge) => edge.source === 'web' && edge.target === 'orders')).toHaveLength(1);
    expect(node(joined, 'orders').inside!.edges).toEqual(node(split, 'orders').inside!.edges);
    // With no connector between them yet, one is drawn there, and only there.
    const other = projectDiscovery(split, snapshot, { links: [link(snapshot, 'orders-api', 'mailer').id], drawnAs: { [fact(snapshot, 'orders-api').id]: 'store' } });
    expect(other.requests.map((request) => [request.view, request.ops])).toEqual([[[], [{ op: 'add', relationships: [expect.objectContaining({ from: 'store', to: 'orders', semantic: 'dependsOn' })] }]]]);
    // And one end inside the other is shown by where it is: no connector, and it is said so.
    const within = projectDiscovery(split, snapshot, { links: [link(snapshot, 'orders-api', 'mailer').id], drawnAs: { [fact(snapshot, 'orders-api').id]: 'orders' } });
    expect(within).toEqual({ requests: [], skipped: [], notes: [{ id: link(snapshot, 'orders-api', 'mailer').id, note: 'One of its ends is inside the other: shown by where the shape is, not by a connector.' }] });
  });

  it('holds an element to eight references, keeping the ones it has', async () => {
    const snapshot = await read();
    const full: SourceEvidence[] = Array.from({ length: 8 }, (_unused, index) => ({ path: `docs/${index}.md`, basis: 'observed' }));
    const before = build({ nodes: [{ id: 'orders', type: 'service', label: 'Orders', evidence: full }] });
    const id = fact(snapshot, 'orders-api').id;
    const projection = projectDiscovery(before, snapshot, { drawnAs: { [id]: 'orders' }, attach: [id] });
    expect(projection).toEqual({ requests: [], skipped: [{ id, reason: '1 of its references did not fit: an element holds 8.' }] });
  });

  it('replaces a reference to the same place, and leaves every other one where it is', async () => {
    const snapshot = await read();
    const id = fact(snapshot, 'orders-api').id;
    const before = build({
      nodes: [
        {
          id: 'orders',
          type: 'service',
          label: 'Orders',
          evidence: [
            { path: 'README.md', basis: 'inferred', explanation: 'Named in the overview.' },
            // The same file and name, written by hand with no source: another reference, not this one.
            { path: 'docker-compose.yml', basis: 'observed', symbol: 'orders-api' },
            // The same place, read from this source at an older commit: this is the one that is replaced.
            { path: 'docker-compose.yml', basis: 'observed', symbol: 'orders-api', commit: '0000aaaa', line: 9 },
            { path: 'docker-compose.yml', basis: 'observed', symbol: 'another-service' },
          ],
        },
      ],
    });
    // As a file holds what an earlier projection wrote: the third entry is this source's.
    const held = { ...before, nodes: before.nodes.map((entry) => ({ ...entry, evidence: entry.evidence!.map((item, index) => (index === 2 ? { ...item, source: 'src_shop', via: 'compose/1' } : item)) })) };
    const after = send(held, projectDiscovery(held, snapshot, { drawnAs: { [id]: 'orders' }, attach: [id] }));
    expect(node(after, 'orders').evidence).toEqual([
      { path: 'README.md', basis: 'inferred', explanation: 'Named in the overview.' },
      { path: 'docker-compose.yml', basis: 'observed', symbol: 'orders-api' },
      { path: 'docker-compose.yml', basis: 'observed', symbol: 'orders-api', commit: 'a1b2c3d4', line: 2, source: 'src_shop', dirty: true, via: 'compose/1' },
      { path: 'docker-compose.yml', basis: 'observed', symbol: 'another-service' },
    ]);
  });

  it('refuses a snapshot of a source the diagram is not connected to', async () => {
    const snapshot = await read(FILES, { id: 'src_stranger', name: 'shop' });
    const before = drawn();
    const chosen = snapshot.facts.map((entry) => entry.id);
    expect(projectDiscovery(before, snapshot, { facts: chosen, links: snapshot.links.map((entry) => entry.id), drawnAs: { [chosen[0]!]: 'orders' }, attach: [chosen[0]!] })).toEqual({
      requests: [],
      skipped: [{ id: 'src_stranger', reason: 'The diagram is not connected to this source.' }],
    });
  });

  it('never takes a shape for a fact because of its id alone', async () => {
    const snapshot = await read();
    const api = fact(snapshot, 'orders-api');
    const db = fact(snapshot, 'db');
    // Someone put shapes in the file under the ids a projection would give these facts.
    const planted = build({
      nodes: [
        { id: shapeIdFor(SOURCE.id, api.id), type: 'service', label: 'Payroll' },
        { id: shapeIdFor(SOURCE.id, db.id), type: 'database', label: 'Salaries' },
      ],
    });
    const projection = projectDiscovery(planted, snapshot, { facts: [api.id, db.id], links: [link(snapshot, 'orders-api', 'db').id] });
    // Nothing is written on them, and nothing is drawn between them.
    expect(projection.requests).toEqual([]);
    expect(projection.skipped.map((entry) => entry.reason)).toEqual([
      'A shape with the id it would be given is already there, and does not cite it. Say which shape it is, or draw it elsewhere.',
      'A shape with the id it would be given is already there, and does not cite it. Say which shape it is, or draw it elsewhere.',
      'One of its ends is not drawn.',
    ]);
    expect(everyNode(planted).every((entry) => entry.evidence === undefined)).toBe(true);
    // A shape this source's projection did draw cites the fact, and is the fact.
    const drawnOnce = send(drawn(), projectDiscovery(drawn(), snapshot, { facts: [api.id, db.id] }));
    expect(projectDiscovery(drawnOnce, snapshot, { links: [link(snapshot, 'orders-api', 'db').id] }).requests[0]!.ops[0]).toMatchObject({ op: 'add' });
  });

  it('cites only what a unit of the snapshot says was read', async () => {
    const snapshot = await read();
    const api = fact(snapshot, 'orders-api');
    const unread = { ...snapshot, units: snapshot.units.map((unit) => (unit.path === 'docker-compose.yml' ? { ...unit, state: 'budget' as const } : unit)) };
    expect(projectDiscovery(drawn(), unread, { facts: [api.id] })).toEqual({ requests: [], skipped: [{ id: api.id, reason: 'The snapshot does not say the file it was read from was read.' }] });
  });

  it('never takes the same fact read from another source for the shape it drew for this one', async () => {
    const snapshot = await read();
    const other = await read(FILES, { id: 'src_other', name: 'shop' });
    const id = fact(snapshot, 'db').id;
    // The same file in two sources gives the same fact id: two connections are still two sources.
    expect(fact(other, 'db').id).toBe(id);
    expect(shapeIdFor('src_other', id)).not.toBe(shapeIdFor('src_shop', id));
    const both = withSources(drawn(), [SOURCE, { id: 'src_other', name: 'shop' }]);
    const first = send(both, projectDiscovery(both, snapshot, { facts: [id] }));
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

/**
 * `source`, `via` and `dirty` say that Draft Canvas read a reference from a connected source. An
 * agent may hand back an entry that carries them exactly as it read it, and may not write them:
 * a reference an agent made up would otherwise say a reader found it.
 */
describe('what an agent may say of where a reference came from', () => {
  const READ: SourceEvidence = { path: 'docker-compose.yml', basis: 'observed', symbol: 'orders-api', commit: 'a1b2c3d4', source: 'src_shop', via: 'compose/1' };
  const held = () => {
    const file = build({ nodes: [{ id: 'orders', type: 'service', label: 'Orders' }, { id: 'store', type: 'database', label: 'Store' }], relationships: [{ id: 'write', from: 'orders', to: 'store' }] });
    return { ...file, nodes: file.nodes.map((entry) => (entry.type === 'service' ? { ...entry, evidence: [READ] } : entry)) };
  };
  const update = (file: DraftDocument, ops: Record<string, unknown>[]) => {
    validateToolInput('update_diagram', { requestId: 'r', diagramId: 'd', expectedRevision: 'f:1', ops }, { deferUpdateSet: true });
    return applyUpdate(file, [], ops, undefined);
  };
  const DROPPED = 'Source, via and dirty say Draft Canvas read a reference from a connected source, so they were left off the references written here. An entry read_diagram returned may be sent back as it was.';

  it('keeps them on an entry handed back exactly as it was read', () => {
    const result = update(held(), [{ op: 'update', id: 'orders', set: { evidence: [READ, { path: 'docs/orders.md', basis: 'inferred' }] } }]);
    expect(node(result.file, 'orders').evidence).toEqual([READ, { path: 'docs/orders.md', basis: 'inferred' }]);
    expect(result.advisories).not.toContain(DROPPED);
  });

  it.each([
    ['a new entry that claims a source', { path: 'src/Made.java', basis: 'observed', source: 'src_shop', via: 'spring/1' }, { path: 'src/Made.java', basis: 'observed' }],
    ['a new entry that claims a reader', { path: 'src/Made.java', basis: 'observed', via: 'compose/1' }, { path: 'src/Made.java', basis: 'observed' }],
    ['a new entry that claims a dirty tree', { path: 'src/Made.java', basis: 'inferred', dirty: true }, { path: 'src/Made.java', basis: 'inferred' }],
    ['a read entry with its path changed', { ...READ, path: 'elsewhere.yml' }, { path: 'elsewhere.yml', basis: 'observed', symbol: 'orders-api', commit: 'a1b2c3d4' }],
    ['a read entry with its commit changed', { ...READ, commit: 'ffffffff' }, { path: 'docker-compose.yml', basis: 'observed', symbol: 'orders-api', commit: 'ffffffff' }],
    ['a read entry moved to another source', { ...READ, source: 'src_other' }, { path: 'docker-compose.yml', basis: 'observed', symbol: 'orders-api', commit: 'a1b2c3d4' }],
  ] as [string, SourceEvidence, SourceEvidence][])('leaves them off %s, and says so', (_name, sent, kept) => {
    const result = update(held(), [{ op: 'update', id: 'orders', set: { evidence: [sent] } }]);
    expect(node(result.file, 'orders').evidence).toEqual([kept]);
    expect(result.advisories).toContain(DROPPED);
  });

  it('leaves them off a new element, a new relationship, and an element that did not hold the entry', () => {
    const result = update(held(), [
      { op: 'add', nodes: [{ id: 'made', type: 'service', label: 'Made', evidence: [READ] }], relationships: [{ id: 'calls', from: 'made', to: 'orders', evidence: [READ] }] },
      { op: 'update', id: 'store', set: { evidence: [READ] } },
      { op: 'update', id: 'write', set: { evidence: [READ] } },
    ]);
    const plain = { path: 'docker-compose.yml', basis: 'observed', symbol: 'orders-api', commit: 'a1b2c3d4' };
    expect(node(result.file, 'made').evidence).toEqual([plain]);
    expect(node(result.file, 'store').evidence).toEqual([plain]);
    for (const edge of everyEdge(result.file)) expect(edge.evidence).toEqual([plain]);
    expect(result.advisories).toContain(DROPPED);
    // The element that did hold it still does.
    expect(node(result.file, 'orders').evidence).toEqual([READ]);
  });

  it('cannot be reached from tool input: only a projection made here carries them', async () => {
    const snapshot = await read();
    const projection = projectDiscovery(drawn(), snapshot, { facts: [fact(snapshot, 'db').id] });
    // The projection's own request, sent as it was made: every reference says where it was read.
    const trusted = applyUpdate(drawn(), [], projection.requests[0]!.ops, undefined);
    expect(node(trusted.file, shapeIdFor(SOURCE.id, fact(snapshot, 'db').id)).evidence![0]).toMatchObject({ source: 'src_shop', via: 'compose/1', dirty: true });
    // The same request as an agent would have to send it, as JSON: an equal copy, and not the one.
    const copied = applyUpdate(drawn(), [], JSON.parse(JSON.stringify(projection.requests[0]!.ops)), undefined);
    const written = node(copied.file, shapeIdFor(SOURCE.id, fact(snapshot, 'db').id)).evidence![0]!;
    expect(written).not.toHaveProperty('source');
    expect(written).not.toHaveProperty('via');
    expect(written).not.toHaveProperty('dirty');
    expect(copied.advisories).toContain(DROPPED);
    // Nor by saying so in the request.
    for (const claim of [{ trusted: true }, { trustedEvidence: true }, { projected: true }]) {
      expect(() => validateToolInput('update_diagram', { requestId: 'r', diagramId: 'd', expectedRevision: 'f:1', ops: projection.requests[0]!.ops, ...claim }, { deferUpdateSet: true })).toThrow();
    }
    // On the worker, where every job is a copy: the job says a projection made it, which only the
    // code applying one sets. A job built from a tool's arguments has no such field to carry.
    const job = structuredClone({ kind: 'update' as const, file: drawn(), path: [] as string[], ops: projection.requests[0]!.ops, layout: undefined, projected: true as const });
    const onWorker = runJob(job, Number.POSITIVE_INFINITY, () => {});
    if (onWorker.kind !== 'update') throw new Error('expected an update');
    expect(node(onWorker.file, shapeIdFor(SOURCE.id, fact(snapshot, 'db').id)).evidence![0]).toMatchObject({ source: 'src_shop', via: 'compose/1' });
    const { projected: _projected, ...asTool } = job;
    const fromTool = runJob(structuredClone(asTool), Number.POSITIVE_INFINITY, () => {});
    if (fromTool.kind !== 'update') throw new Error('expected an update');
    expect(node(fromTool.file, shapeIdFor(SOURCE.id, fact(snapshot, 'db').id)).evidence![0]).not.toHaveProperty('source');
    expect(fromTool.advisories).toContain(DROPPED);
    // After crossing a thread, where the request is a copy too, the code that made it says so again.
    const afar = structuredClone(projection.requests[0]!);
    const again = applyUpdate(drawn(), afar.view, projected(afar).ops, undefined);
    expect(node(again.file, shapeIdFor(SOURCE.id, fact(snapshot, 'db').id)).evidence![0]).toMatchObject({ source: 'src_shop', via: 'compose/1' });
  });
});
