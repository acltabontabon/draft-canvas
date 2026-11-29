import { beforeAll, describe, expect, it } from 'vitest';
import type { Fact, Snapshot } from '../../src/discovery/contract';
import type { DraftNode } from '../../src/document/types';
import {
  addedWords,
  attachFor,
  childrenShown,
  coverageOf,
  coverageSentences,
  differenceParts,
  everyWords,
  foldersOf,
  GROUPS,
  labelOf,
  mayBe,
  mayGoInside,
  readLine,
  referencesNaming,
  rowsOf,
  selectable,
  selectionFor,
} from '../../src/ui/Editor/sources/model';
import { COMMIT, pinnedShop, SHOP_COMPOSE, SHOP_FILES, shopDocument, shopRead, snapshotOf } from './panel-support';

/**
 * The words the Sources panel says, held to: how a fact is known, what was not read, how two reads
 * differ. None of them rates anything, and what is unknown is said to be unknown.
 */

const SOURCE = { id: 'src_shop', name: 'shop' };
const listed = () => ({ ...shopDocument(), sources: [SOURCE] });
const cited = (node: DraftNode, path: string, symbol?: string): DraftNode => ({ ...node, evidence: [{ path, basis: 'observed', source: SOURCE.id, ...(symbol ? { symbol } : {}) }] });

let first: Snapshot;

beforeAll(async () => {
  first = await snapshotOf(SOURCE);
});

describe('what a read found, as rows', () => {
  it('lists what is part of nothing under a heading that is true of it, in the order the headings are shown, by name', () => {
    expect(GROUPS.map((group) => group.title)).toEqual(['Applications', 'Stores', 'Brokers and channels', 'Outside systems', 'Projects in the folder', 'Other']);
    const rows = rowsOf(listed(), SOURCE.id, first);
    expect(rows.roots.applications.map((row) => row.fact.name)).toEqual(['catalog', 'orders', 'storefront']);
    expect(rows.roots.stores.map((row) => row.fact.name)).toEqual(['catalog-cache', 'orders-db']);
    expect(rows.roots.channels.map((row) => row.fact.name)).toEqual(['events']);
    expect(rows.roots.outside).toEqual([]);
    // A project folder that is part of nothing is a project in the folder, never a part of something.
    expect(rows.rows.every((row) => row.parent === undefined && row.level === 1)).toBe(true);
    expect(rows.roots.projects.map((row) => [row.fact.name, row.label])).toEqual([
      ['orders', 'a Node package'],
      ['storefront', 'a Node package'],
    ]);
  });

  it('puts a fact under what it is part of only when a reader said so, as a tree', () => {
    const app = first.facts.find((fact) => fact.kind === 'application' && fact.name === 'storefront')!;
    const parted: Snapshot = { ...first, facts: first.facts.map((fact) => (fact.kind === 'module' ? { ...fact, within: app.id } : fact)) };
    const rows = rowsOf(listed(), SOURCE.id, parted);
    expect(rows.roots.projects).toEqual([]);
    const storefront = rows.byId.get(app.id)!;
    expect(storefront.children.map((row) => [row.parent?.name, row.fact.name, row.level])).toEqual([
      ['storefront', 'orders', 2],
      ['storefront', 'storefront', 2],
    ]);
    // It holds something of the overview, so it is open to begin with.
    expect(rows.opened).toEqual([app.id]);
    // A parent the read does not hold is no parent: the fact is listed for what it is.
    const orphan: Snapshot = { ...first, facts: first.facts.map((fact) => (fact.kind === 'module' ? { ...fact, within: 'f_nowhere' } : fact)) };
    expect(rowsOf(listed(), SOURCE.id, orphan).roots.projects).toHaveLength(2);
  });

  it('says how a fact is known only when that carries information', () => {
    const rows = rowsOf(listed(), SOURCE.id, first);
    // Found in source and resolved is the plain case: the row says nothing about it.
    expect(rows.roots.applications.every((row) => row.said === undefined && row.known === 'found in source')).toBe(true);
    expect(rows.roots.stores.every((row) => row.said === 'inferred')).toBe(true);
    for (const row of rows.rows) expect(`${row.label} ${row.said ?? ''} ${row.state ?? ''}`).not.toMatch(/confidence|score|%|violation|drift|error/i);
  });

  it('says what a row is: the kind, and the one thing that tells it from another of the same name', () => {
    const fact = (kind: Fact['kind'], attrs?: Fact['attrs'], name = 'x'): Fact => ({ id: `f_${kind}`, kind, name, origin: 'found', resolution: 'resolved', by: 'spring', refs: [{ path: 'A.java' }], ...(attrs ? { attrs } : {}) });
    expect(labelOf(fact('client', { via: 'feign', host: 'payments.example.internal', port: 8443 }))).toBe('client · Feign · payments.example.internal');
    expect(labelOf(fact('client', { via: 'rest-template' }))).toBe('client · RestTemplate');
    expect(labelOf(fact('producer', { via: 'kafka' }))).toBe('producer · Kafka');
    expect(labelOf(fact('consumer', { via: 'rabbit' }))).toBe('consumer · RabbitMQ');
    expect(labelOf(fact('consumer', { via: 'application-event', event: 'OrderPlaced' }))).toBe('consumer · application event OrderPlaced');
    expect(labelOf(fact('channel', { via: 'kafka' }))).toBe('channel · Kafka');
    expect(labelOf(fact('store', { technology: 'PostgreSQL', migrations: 'flyway' }))).toBe('store · PostgreSQL');
    expect(labelOf(fact('broker', { technology: 'Kafka' }))).toBe('broker · Kafka');
    expect(labelOf(fact('component', { stereotype: 'repository', entity: 'Order' }))).toBe('component · repository of Order');
    expect(labelOf(fact('component', { stereotype: 'bean', type: 'Clock' }))).toBe('component · bean of type Clock');
    expect(labelOf(fact('component', { stereotype: 'service', transactional: true }))).toBe('component · service');
    expect(labelOf(fact('component', { stereotype: 'component' }))).toBe('component');
    expect(labelOf(fact('entry-point', { stereotype: 'rest-controller' }, 'OrdersController'))).toBe('entry point · REST controller');
    // An endpoint is named by its method and path already: the kind is all there is to add.
    expect(labelOf(fact('entry-point', undefined, 'GET /api/orders/{id}'))).toBe('entry point');
    // A trigger is said only when it reads as one; the kind of trigger alone does not.
    expect(labelOf(fact('schedule', { trigger: 'cron' }))).toBe('schedule');
    expect(labelOf(fact('schedule', { trigger: 'cron', cron: '0 0 3 * * *' }))).toBe('schedule · cron 0 0 3 * * *');
    expect(labelOf(fact('schedule', { trigger: 'fixed-rate', everyMs: 300_000 }))).toBe('schedule · every 5 minutes');
    // In the largest unit it is a whole number of: never rounded, never left in milliseconds that read as minutes.
    expect([15_000, 60_000, 900_000, 3_600_000, 5_400_000, 86_400_000, 172_800_000, 1_500, 1, 90_000].map(everyWords)).toEqual([
      'every 15 seconds',
      'every minute',
      'every 15 minutes',
      'every hour',
      'every 90 minutes',
      'every day',
      'every 2 days',
      'every 1500 milliseconds',
      'every millisecond',
      'every 90 seconds',
    ]);
    expect([0, -5, 1.5, Number.NaN].map(everyWords)).toEqual([undefined, undefined, undefined, undefined]);
    expect(labelOf(fact('module', { project: 'gradle' }))).toBe('a Gradle project');
    expect(labelOf(fact('module'))).toBe('module');
    expect(labelOf(fact('application', { basePackage: 'com.shop' }))).toBe('application');
    expect(labelOf(fact('external'))).toBe('outside system');
    // Something a reader named that this has no word for is said as the reader said it, never dropped for a guess.
    expect(labelOf(fact('channel', { via: 'pulsar' }))).toBe('channel · pulsar');
  });

  it('says what kind of project a folder holds, in plain words, where the reader said', async () => {
    const mixed = await snapshotOf(SOURCE, { 'a/pom.xml': '<project/>', 'b/build.gradle': 'plugins {}', 'c/go.mod': 'module c', 'd/Cargo.toml': '[package]', 'e/package.json': '{}' });
    expect(rowsOf(listed(), SOURCE.id, mixed).roots.projects.map((row) => row.label)).toEqual(['a Maven project', 'a Gradle project', 'a Go module', 'a Rust crate', 'a Node package']);
  });

  it('shows an application and a project as one row only when both were read from one folder and nothing else was', async () => {
    // One application declared in the folder's own Compose file, and the folder's own build file.
    const one = await snapshotOf(SOURCE, { 'compose.yml': 'services:\n  shop:\n    image: shop/shop\n', 'package.json': '{}' });
    const rows = rowsOf(listed(), SOURCE.id, one);
    expect(rows.roots.projects).toEqual([]);
    expect(rows.roots.applications).toHaveLength(1);
    expect(rows.roots.applications[0]!.also).toEqual([{ how: 'project', fact: expect.objectContaining({ kind: 'module', refs: [{ path: 'package.json' }] }) }]);
    // The same names in different folders are two rows: a name alone decides nothing.
    const store = rowsOf(listed(), SOURCE.id, first);
    expect(store.roots.applications.find((row) => row.fact.name === 'orders')!.also).toEqual([]);
    expect(store.roots.projects.map((row) => row.fact.name)).toContain('orders');
    // Two applications declared in the one file: which of them the folder's project is cannot be told.
    const two = await snapshotOf(SOURCE, { 'compose.yml': 'services:\n  shop:\n    image: shop/shop\n  jobs:\n    image: shop/jobs\n', 'package.json': '{}' });
    const apart = rowsOf(listed(), SOURCE.id, two);
    expect(apart.roots.applications.every((row) => row.also.length === 0)).toBe(true);
    expect(apart.roots.projects).toHaveLength(1);
  });

  it('puts a fact that is not resolved in words', () => {
    const odd: Snapshot = { ...first, facts: first.facts.map((fact, index) => ({ ...fact, resolution: (['unresolved', 'ambiguous', 'conditional'] as const)[index % 3]! })) };
    expect(new Set(rowsOf(listed(), SOURCE.id, odd).rows.map((row) => row.state))).toEqual(new Set(['not resolved', 'more than one fits', 'only under a condition']));
  });

  it('knows a fact as drawn only by a shape that cites it from this source, and such a row cannot be chosen', () => {
    const file = listed();
    const drawn = { ...file, nodes: file.nodes.map((node) => (node.id === 'orders' ? cited(node, 'docker-compose.yml', 'orders') : node)) };
    const rows = rowsOf(drawn, SOURCE.id, first);
    const orders = rows.roots.applications.find((row) => row.fact.name === 'orders')!;
    expect(rows.drawn.get(orders.id)).toEqual({ id: 'orders', path: [] });
    expect(selectable(rows, orders)).toBe(false);
    // The same name, with nothing cited, is not the fact: nothing is matched by a label or an id.
    expect(rowsOf(file, SOURCE.id, first).drawn.size).toBe(0);
    // And a reference that names another source is another source's.
    const other = { ...file, nodes: file.nodes.map((node) => (node.id === 'orders' ? { ...node, evidence: [{ path: 'docker-compose.yml', symbol: 'orders', basis: 'observed' as const, source: 'src_other' }] } : node)) };
    expect(rowsOf(other, SOURCE.id, first).drawn.size).toBe(0);
    expect(referencesNaming(drawn, SOURCE.id)).toBe(1);
    expect(referencesNaming(other, SOURCE.id)).toBe(0);
    // What a snapshot alone decides is worked out once: an edit to the diagram reads only what is drawn.
    expect(rowsOf(file, SOURCE.id, first).rows).toBe(rows.rows);
  });
});

describe('what a Spring Boot read found', () => {
  let shop: Snapshot;
  let all: Snapshot;
  beforeAll(async () => {
    shop = pinnedShop();
    all = await shopRead();
  });
  const named = (rows: ReturnType<typeof rowsOf>, kind: string, name: string) => rows.rows.find((row) => row.fact.kind === kind && row.fact.name === name)!;

  it('is a tree: an application holds its modules, a module its parts, a controller its endpoints', () => {
    const rows = rowsOf(listed(), SOURCE.id, shop);
    expect(rows.roots.applications.map((row) => row.fact.name)).toEqual(['notifications', 'orders-api', 'payments-service']);
    const orders = named(rows, 'application', 'orders-api');
    // Its modules, then the channel that is its own: one whose broker the files settle for no other application.
    expect(orders.children.map((row) => [row.fact.name, row.label])).toEqual([
      ['config', 'module'],
      ['domain', 'module'],
      ['messaging', 'module'],
      ['payments', 'module'],
      ['service', 'module'],
      ['web', 'module'],
      ['shop.topics.refunds', 'channel · Kafka'],
    ]);
    expect(orders.children.at(-1)).toMatchObject({ level: 2, overview: true, drawable: true, state: 'not resolved' });
    const web = orders.children.find((row) => row.fact.name === 'web')!;
    expect(web.children.map((row) => [row.fact.name, row.level])).toEqual([
      ['CatalogController', 3],
      ['OrdersController', 3],
    ]);
    const controller = web.children.find((row) => row.fact.name === 'OrdersController')!;
    expect(controller.children).toHaveLength(7);
    expect(controller.children.every((row) => row.level === 4 && row.parent?.name === 'OrdersController')).toBe(true);
    // Nothing is left over in a flat heap: every row is under a heading or under its parent.
    expect(rows.roots.other).toEqual([]);
    // A channel more than one application may use stays under its own heading.
    expect(rows.roots.channels.map((row) => row.fact.name)).toEqual(['kafka-1.internal', 'orders.cancelled.v1', 'orders.created.v1', 'payments.settled', 'rabbit.internal']);
    expect(rows.rows.filter((row) => !row.parent)).toHaveLength(11);
  });

  it('opens on the overview: what holds something of it is open, and its detail waits to be asked for', () => {
    const rows = rowsOf(listed(), SOURCE.id, shop);
    const open = new Set(rows.opened);
    const web = named(rows, 'module', 'web');
    const bank = named(rows, 'module', 'bank');
    const service = named(rows, 'module', 'service');
    const controller = named(rows, 'entry-point', 'OrdersController');
    expect(open.has(named(rows, 'application', 'orders-api').id)).toBe(true);
    // A module that holds a controller or a client shows it; one that holds only detail is closed.
    expect([open.has(web.id), open.has(bank.id), open.has(service.id), open.has(controller.id)]).toEqual([true, true, false, false]);
    // What is shown inside an open module is its part of the overview; the rest is one ask away.
    expect(childrenShown(bank, false)).toEqual({ shown: [expect.objectContaining({ label: 'client · RestClient · api.bank.example' }), expect.objectContaining({ label: 'client · HTTP interface · rates.bank.example' })], held: 3 });
    expect(childrenShown(bank, true).shown.map((row) => row.fact.kind)).toEqual(['client', 'client', 'component', 'component', 'component']);
    // A row that holds nothing of the overview shows what it has once the person opens it.
    expect(childrenShown(service, false)).toMatchObject({ held: 0 });
    expect(childrenShown(service, false).shown).toHaveLength(5);
    expect(childrenShown(controller, false).shown).toHaveLength(7);
  });

  it('offers no tick for what is never a shape of its own', () => {
    const rows = rowsOf(listed(), SOURCE.id, shop);
    for (const row of rows.rows) {
      const detail = ['producer', 'consumer', 'schedule'].includes(row.fact.kind) || (row.fact.kind === 'entry-point' && row.parent !== undefined && rows.byId.get(row.parent.id)!.fact.kind === 'entry-point');
      expect(selectable(rows, row), `${row.fact.kind} ${row.fact.name}`).toBe(!detail);
    }
    expect(selectable(rows, named(rows, 'entry-point', 'OrdersController'))).toBe(true);
    expect(selectable(rows, named(rows, 'entry-point', 'GET /api/v1/orders'))).toBe(false);
  });

  it('tells two rows of one name apart by what they are', () => {
    const rows = rowsOf(listed(), SOURCE.id, shop);
    const same = (name: string) => rows.rows.filter((row) => row.fact.name === name).map((row) => row.label).sort();
    expect(same('BankClient')).toEqual(['client · RestClient · api.bank.example', 'component']);
    expect(same('ChargeService.charge')).toEqual(['producer · Kafka', 'producer · RabbitMQ']);
    expect(same('Reconciliation')).toEqual(['client · RestTemplate', 'component']);
    expect(named(rows, 'component', 'OrderRepository').label).toBe('component · repository of Order');
    expect(named(rows, 'store', 'spring.datasource.url')).toMatchObject({ label: 'store · PostgreSQL', said: 'inferred', state: 'not resolved' });
    expect(named(rows, 'schedule', 'LoyaltyPoints.expire').label).toBe('schedule · cron 0 0 3 * * *');
    expect(named(rows, 'schedule', 'Reconciliation.run').label).toBe('schedule · every 15 minutes');
  });

  it('shows a build module two readers read as one row, with each reader’s places', () => {
    const rows = rowsOf(listed(), SOURCE.id, all);
    // The reader of project kinds and the Spring Boot reader both report every build module.
    expect(all.facts.filter((fact) => fact.kind === 'module' && fact.attrs?.project !== undefined)).toHaveLength(12);
    const modules = rows.rows.filter((row) => row.label === 'a Gradle project');
    expect(modules.map((row) => row.fact.name).sort()).toEqual(['common', 'notifications', 'orders-api', 'orders-domain', 'payments-service', 'shop']);
    for (const row of modules) {
      expect(row.also.map((entry) => entry.how)).toEqual(['reader']);
      expect(new Set([row.fact.by, row.also[0]!.fact.by])).toEqual(new Set(['manifest', 'spring']));
    }
    expect(rows.rows).toHaveLength(all.facts.length - 6);
    expect(rows.roots.projects.map((row) => row.fact.name)).toEqual(['shop']);
    expect(rows.roots.projects[0]!.children.map((row) => row.fact.name)).toEqual(['common', 'notifications', 'orders-api', 'orders-domain', 'payments-service']);
    // Never on a name: the application called orders-api and the build module called orders-api are two rows.
    expect(rows.rows.filter((row) => row.fact.name === 'orders-api').map((row) => row.label).sort()).toEqual(['a Gradle project', 'application']);
  });

  it('does not fold two things one reader reports from one place, or two readers’ things that share only a name', () => {
    const one = (id: string, by: string, path: string): Fact => ({ id, kind: 'module', name: 'core', origin: 'found', resolution: 'resolved', by, refs: [{ path }] });
    const units = [{ path: 'a/pom.xml', provider: 'manifest', state: 'scanned' as const }];
    const base = { ...first, links: [], units };
    const apart = rowsOf(listed(), SOURCE.id, { ...base, facts: [one('f_1', 'manifest', 'a/pom.xml'), one('f_2', 'spring', 'b/pom.xml')] });
    expect(apart.rows).toHaveLength(2);
    const own = rowsOf(listed(), SOURCE.id, { ...base, facts: [one('f_1', 'spring', 'a/pom.xml'), one('f_2', 'spring', 'a/pom.xml')] });
    expect(own.rows).toHaveLength(2);
    const doubt = rowsOf(listed(), SOURCE.id, { ...base, facts: [one('f_1', 'manifest', 'a/pom.xml'), one('f_2', 'spring', 'a/pom.xml'), one('f_3', 'spring', 'a/pom.xml')] });
    expect(doubt.rows).toHaveLength(3);
    const same = rowsOf(listed(), SOURCE.id, { ...base, facts: [one('f_1', 'manifest', 'a/pom.xml'), one('f_2', 'spring', 'a/pom.xml')] });
    expect(same.rows).toHaveLength(1);
  });
});

describe('what was not read', () => {
  it('says nothing when every chosen file was read under a full listing', () => {
    expect(coverageOf(first)).toBeNull();
  });

  it('counts unread files by why, once, and says a listing that stopped early is not everything', () => {
    const units = [
      ...first.units,
      ...Array.from({ length: 9 }, (_, index) => ({ path: `big/${index}.yml`, provider: 'compose', state: 'skipped' as const })),
      ...Array.from({ length: 3 }, (_, index) => ({ path: `odd/${index}.xml`, provider: 'manifest', state: 'unsupported' as const })),
      { path: 'half/compose.yml', provider: 'compose', state: 'unresolved' as const },
      { path: 'gone/compose.yml', provider: 'compose', state: 'absent' as const },
    ];
    const coverage = coverageOf({ ...first, units, listing: { ...first.listing, complete: false } })!;
    expect(coverageSentences(coverage)).toEqual(['12 files were not read: 9 skipped, 3 not supported.', '1 file was not read to the end.', 'The listing stopped early, so this is not everything.']);
    // A file that is gone is no gap in this read.
    expect(coverage.files.map((file) => file.path)).not.toContain('gone/compose.yml');
    expect(coverageSentences(coverageOf({ ...first, units: [{ path: 'a.yml', provider: 'compose', state: 'failed' }] })!)).toEqual(['1 file was not read: 1 could not be read.']);
  });

  it('does not say a reason that only repeats what the row already says', () => {
    // Found in the desktop app: "… could not be read  It could not be read."
    const unreadable = coverageOf({ ...first, units: [{ path: 'a.java', provider: 'spring', state: 'failed', reason: 'It could not be read.' as never }] })!;
    expect(unreadable.files).toEqual([{ path: 'a.java', words: 'could not be read' }]);
    const tooLarge = coverageOf({ ...first, units: [{ path: 'b.java', provider: 'spring', state: 'failed', reason: 'It is larger than a file that is read.' as never }] })!;
    expect(tooLarge.files).toEqual([{ path: 'b.java', words: 'could not be read', reason: 'It is larger than a file that is read.' }]);
  });

  it('counts files, never units: a file two readers chose is one file', () => {
    const twice = (path: string, a: Snapshot['units'][number]['state'], b: Snapshot['units'][number]['state']) => [
      { path, provider: 'manifest', state: a },
      { path, provider: 'spring', state: b },
    ];
    // Neither reader read it: one file, said once, as near to read as the nearer of them got.
    const neither = coverageOf({ ...first, units: [...first.units, ...twice('big/pom.xml', 'unsupported', 'skipped')] })!;
    expect(coverageSentences(neither)).toEqual(['1 file was not read: 1 skipped.']);
    expect(neither.files).toEqual([{ path: 'big/pom.xml', words: 'skipped' }]);
    // One of them read it: it was read, and is no gap.
    expect(coverageOf({ ...first, units: [...first.units, ...twice('pom.xml', 'scanned', 'failed')] })).toBeNull();
    // One read part of it and the other none: it was not read to the end.
    const part = coverageOf({ ...first, units: [...first.units, ...twice('pom.xml', 'unresolved', 'failed')] })!;
    expect(coverageSentences(part)).toEqual(['1 file was not read to the end.']);
    expect(part.files).toHaveLength(1);
    // Two files stay two files.
    const two = coverageOf({ ...first, units: [...first.units, ...twice('a/pom.xml', 'skipped', 'skipped'), ...twice('b/pom.xml', 'budget', 'cancelled')] })!;
    expect(coverageSentences(two)).toEqual(['2 files were not read: 1 skipped, 1 not reached.']);
  });
});

describe('when it was read', () => {
  it('says so in words, with the commit when one is known, and never that the tree was clean', async () => {
    expect(readLine(undefined)).toBe('Not read yet');
    const minutes = await snapshotOf(SOURCE, SHOP_FILES, { commit: COMMIT, at: Date.now() - 3 * 60_000 });
    expect(readLine(minutes)).toBe('Read 3 minutes ago at a1b2c3d');
    expect(readLine(await snapshotOf(SOURCE, SHOP_FILES, { at: Date.now() - 3 * 60_000 }))).toBe('Read 3 minutes ago, from the folder as it was');
    expect(readLine({ ...minutes, revision: { ...minutes.revision, dirty: true } })).toBe('Read 3 minutes ago at a1b2c3d, with changes not committed');
    expect(readLine(minutes)).not.toMatch(/clean/);
  });
});

describe('a second read, against the one before', () => {
  const NEXT = SHOP_COMPOSE.replace('  catalog:\n    image: shop/catalog\n    depends_on: [catalog-cache]\n', '  notifier:\n    image: shop/notifier\n');

  it('counts what is new and what is no longer found, lists both, and lets only what is there now be chosen', async () => {
    const second = await snapshotOf(SOURCE, { ...SHOP_FILES, 'docker-compose.yml': NEXT }, { previous: first });
    const rows = rowsOf(listed(), SOURCE.id, second, first);
    expect(differenceParts(rows.differences).map((part) => part.label)).toEqual(['1 new', '1 no longer found']);
    const catalog = rows.rows.find((row) => row.fact.name === 'catalog')!;
    expect(catalog).toMatchObject({ difference: 'gone', past: true });
    expect(selectable(rows, catalog)).toBe(false);
    expect(rows.rows.find((row) => row.fact.name === 'notifier')).toMatchObject({ difference: 'new' });
    expect(rows.readerChanged).toBe(false);
  });

  it('says "not compared" of what a stopped file leaves open, with why, and nothing else', async () => {
    const second = await snapshotOf(SOURCE, SHOP_FILES, { previous: first });
    const unread: Snapshot = { ...second, units: second.units.map((unit) => (unit.path === 'docker-compose.yml' ? { ...unit, state: 'unresolved' as const } : unit)) };
    const rows = rowsOf(listed(), SOURCE.id, unread, first);
    expect(differenceParts(rows.differences).map((part) => part.label)).toEqual(['6 not compared']);
    expect(rows.rows.find((row) => row.fact.name === 'orders-db')!.unsure).toBe('A file it was read from was not read to its end in one of the reads.');
  });

  it('says once when the reader itself changed', async () => {
    const second = await snapshotOf(SOURCE, SHOP_FILES, { previous: first });
    const newer: Snapshot = { ...second, providers: second.providers.map((provider) => (provider.id === 'compose' ? { ...provider, version: provider.version + 1 } : provider)) };
    expect(rowsOf(listed(), SOURCE.id, newer, first).readerChanged).toBe(true);
  });

  it('has nothing to say of a first read', () => {
    expect(differenceParts(rowsOf(listed(), SOURCE.id, first).differences)).toEqual([]);
  });
});

describe('what a choice becomes', () => {
  const idOf = (name: string, kind: string) => first.facts.find((fact) => fact.name === name && fact.kind === kind)!.id;

  it('adds the facts ticked and the links between them, in the view on screen', () => {
    const rows = rowsOf(listed(), SOURCE.id, first);
    const chosen = new Set([idOf('catalog', 'application'), idOf('catalog-cache', 'store')]);
    const selection = selectionFor(first, rows, chosen, ['web']);
    expect([...selection.facts!].sort()).toEqual([...chosen].sort());
    expect(selection.links).toHaveLength(1);
    expect(selection.view).toEqual(['web']);
    expect(selection.inside).toBeUndefined();
    // One fact alone brings no connector to a shape that is not drawn.
    expect(selectionFor(first, rows, new Set([idOf('catalog', 'application')]), []).links).toEqual([]);
  });

  it('joins a new shape to one that already draws the other end', () => {
    const file = listed();
    const drawn = { ...file, nodes: file.nodes.map((node) => (node.id === 'orders' ? cited(node, 'docker-compose.yml', 'orders') : node)) };
    const selection = selectionFor(first, rowsOf(drawn, SOURCE.id, first), new Set([idOf('orders-db', 'store')]), []);
    expect(selection.facts).toEqual([idOf('orders-db', 'store')]);
    expect(selection.links).toHaveLength(1);
  });

  it('says a fact is a shape only for a shape it could be, and attaches nothing else', () => {
    const [web, , stock] = shopDocument().nodes;
    const fact = (name: string, kind: string) => first.facts.find((entry) => entry.name === name && entry.kind === kind)!;
    expect(mayBe(fact('orders', 'application'), web!)).toBe(true);
    expect(mayBe(fact('orders-db', 'store'), web!)).toBe(false);
    expect(mayBe(fact('orders-db', 'store'), stock!)).toBe(true);
    expect(attachFor('f_1', 'orders')).toEqual({ drawnAs: { f_1: 'orders' }, attach: ['f_1'] });
  });

  it('offers the inside of a shape only for parts of one thing', () => {
    const [web, , stock] = shopDocument().nodes;
    const rows = rowsOf(listed(), SOURCE.id, first);
    // Nothing here says what these projects are part of, so nothing is assumed.
    expect(mayGoInside(rows.roots.projects, web!)).toBe(false);
    const parts = rows.roots.projects.map((row) => ({ ...row, parent: { id: 'f_app', name: 'shop' } }));
    expect(mayGoInside(parts, web!)).toBe(true);
    expect(mayGoInside(parts, stock!)).toBe(false);
    expect(mayGoInside([...parts, rows.roots.stores[0]!], web!)).toBe(false);
  });

  it('leaves out a link between a thing and something inside it: where the shape is says so', () => {
    const shop = pinnedShop();
    const rows = rowsOf({ ...shopDocument(), sources: [shop.source] }, shop.source.id, shop);
    const of = (kind: string, name: string) => shop.facts.find((fact) => fact.kind === kind && fact.name === name)!;
    const app = of('application', 'orders-api');
    const within = (fact: Fact): boolean => {
      for (let above = fact.within; above !== undefined; above = shop.facts.find((entry) => entry.id === above)?.within) if (above === app.id) return true;
      return false;
    };
    const mine = shop.facts.filter((fact) => fact.id === app.id || within(fact)).map((fact) => fact.id);
    const selection = selectionFor(shop, rows, new Set(mine), []);
    const picked = new Set(selection.links);
    // The snapshot holds links from the application to parts of its own; none of them is asked for.
    const own = shop.links.filter((link) => link.kind !== 'contains' && typeof link.to === 'string' && (link.from === app.id || link.to === app.id) && mine.includes(link.from) && mine.includes(link.to));
    expect(own.length).toBeGreaterThan(0);
    for (const link of own) expect(picked.has(link.id), link.id).toBe(false);
    // Links between two of its parts still are.
    expect(selection.links!.length).toBeGreaterThan(0);
    for (const id of selection.links!) {
      const link = shop.links.find((entry) => entry.id === id)!;
      expect(link.from !== app.id && link.to !== app.id).toBe(true);
    }
  });

  it('puts what would be added in words', () => {
    // Some of it goes inside shapes: the view on screen shows only its own, so the rest is counted with where it is.
    expect(addedWords(10, 4, 0, { shapes: 9, views: 3 })).toBe('1 shape, with 9 more in 3 views inside it, and 4 connectors');
    expect(addedWords(5, 0, 0, { shapes: 3, views: 1 })).toBe('2 shapes, with 3 more in 1 view inside them');
    expect(addedWords(9, 2, 0, { shapes: 9, views: 3 })).toBe('9 shapes in 3 views inside what is drawn, and 2 connectors');
    expect(addedWords(4, 3, 0, { shapes: 0, views: 0 })).toBe('4 shapes and 3 connectors');
    expect(addedWords(4, 3, 0)).toBe('4 shapes and 3 connectors');
    expect(addedWords(1, 0, 2)).toBe('1 shape');
    expect(addedWords(0, 1, 0)).toBe('1 connector');
    expect(addedWords(0, 0, 2)).toBe('2 references');
  });

  it('completes a folder from the folders the last read saw', () => {
    expect(foldersOf(first)).toEqual(['orders', 'storefront']);
    expect(foldersOf(undefined)).toEqual([]);
  });
});
