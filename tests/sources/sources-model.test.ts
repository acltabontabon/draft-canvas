import { beforeAll, describe, expect, it } from 'vitest';
import type { Snapshot } from '../../src/discovery/contract';
import type { DraftNode } from '../../src/document/types';
import {
  addedWords,
  attachFor,
  coverageOf,
  coverageSentences,
  differenceParts,
  foldersOf,
  GROUPS,
  mayBe,
  mayGoInside,
  readLine,
  referencesNaming,
  rowsOf,
  selectable,
  selectionFor,
} from '../../src/ui/Editor/sources/model';
import { COMMIT, SHOP_COMPOSE, SHOP_FILES, shopDocument, snapshotOf } from './panel-support';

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
  it('lists every fact under a heading that is true of it, in the order the headings are shown, by name', () => {
    expect(GROUPS.map((group) => group.title)).toEqual(['Applications', 'Parts inside them', 'Stores', 'Brokers and channels', 'Outside systems', 'Projects in the folder', 'Other']);
    const rows = rowsOf(listed(), SOURCE.id, first);
    expect(rows.byGroup.applications.map((row) => row.fact.name)).toEqual(['catalog', 'orders', 'storefront']);
    expect(rows.byGroup.stores.map((row) => row.fact.name)).toEqual(['catalog-cache', 'orders-db']);
    expect(rows.byGroup.channels.map((row) => row.fact.name)).toEqual(['events']);
    expect(rows.byGroup.outside).toEqual([]);
    // A project folder that is part of nothing is a project in the folder, never a part of something.
    expect(rows.byGroup.parts).toEqual([]);
    expect(rows.byGroup.projects.map((row) => [row.fact.name, row.kind])).toEqual([
      ['orders', 'a Node package'],
      ['storefront', 'a Node package'],
    ]);
  });

  it('puts a fact under what it is part of only when a reader said so, with the parent named', () => {
    const app = first.facts.find((fact) => fact.kind === 'application' && fact.name === 'storefront')!;
    const parted: Snapshot = { ...first, facts: first.facts.map((fact) => (fact.kind === 'module' ? { ...fact, within: app.id } : fact)) };
    const rows = rowsOf(listed(), SOURCE.id, parted);
    expect(rows.byGroup.projects).toEqual([]);
    expect(rows.byGroup.parts.map((row) => [row.parent?.name, row.fact.name])).toEqual([
      ['storefront', 'orders'],
      ['storefront', 'storefront'],
    ]);
    // A parent the read does not hold is no parent: the fact is listed for what it is.
    const orphan: Snapshot = { ...first, facts: first.facts.map((fact) => (fact.kind === 'module' ? { ...fact, within: 'f_nowhere' } : fact)) };
    expect(rowsOf(listed(), SOURCE.id, orphan).byGroup.parts).toEqual([]);
  });

  it('says how a fact is known only when that carries information', () => {
    const rows = rowsOf(listed(), SOURCE.id, first);
    // Found in source and resolved is the plain case: the row says nothing about it.
    expect(rows.byGroup.applications.every((row) => row.said === undefined && row.known === 'found in source')).toBe(true);
    expect(rows.byGroup.stores.every((row) => row.said === 'inferred')).toBe(true);
    for (const row of rows.rows) expect(`${row.said ?? ''} ${row.state ?? ''} ${row.kind ?? ''}`).not.toMatch(/confidence|score|%|violation|drift|error/i);
  });

  it('says what kind of project a folder holds, in plain words, where the reader said', async () => {
    const mixed = await snapshotOf(SOURCE, { 'a/pom.xml': '<project/>', 'b/build.gradle': 'plugins {}', 'c/go.mod': 'module c', 'd/Cargo.toml': '[package]', 'e/package.json': '{}' });
    expect(rowsOf(listed(), SOURCE.id, mixed).byGroup.projects.map((row) => row.kind)).toEqual(['a Maven project', 'a Gradle project', 'a Go module', 'a Rust crate', 'a Node package']);
  });

  it('shows an application and a project as one row only when both were read from one folder and nothing else was', async () => {
    // One application declared in the folder's own Compose file, and the folder's own build file.
    const one = await snapshotOf(SOURCE, { 'compose.yml': 'services:\n  shop:\n    image: shop/shop\n', 'package.json': '{}' });
    const rows = rowsOf(listed(), SOURCE.id, one);
    expect(rows.byGroup.projects).toEqual([]);
    expect(rows.byGroup.applications).toHaveLength(1);
    expect(rows.byGroup.applications[0]).toMatchObject({ kind: 'a Node package', also: { kind: 'module', refs: [{ path: 'package.json' }] } });
    // The same names in different folders are two rows: a name alone decides nothing.
    const store = rowsOf(listed(), SOURCE.id, first);
    expect(store.byGroup.applications.find((row) => row.fact.name === 'orders')!.also).toBeUndefined();
    expect(store.byGroup.projects.map((row) => row.fact.name)).toContain('orders');
    // Two applications declared in the one file: which of them the folder's project is cannot be told.
    const two = await snapshotOf(SOURCE, { 'compose.yml': 'services:\n  shop:\n    image: shop/shop\n  jobs:\n    image: shop/jobs\n', 'package.json': '{}' });
    const apart = rowsOf(listed(), SOURCE.id, two);
    expect(apart.byGroup.applications.every((row) => row.also === undefined)).toBe(true);
    expect(apart.byGroup.projects).toHaveLength(1);
  });

  it('puts a fact that is not resolved in words', () => {
    const odd: Snapshot = { ...first, facts: first.facts.map((fact, index) => ({ ...fact, resolution: (['unresolved', 'ambiguous', 'conditional'] as const)[index % 3]! })) };
    expect(new Set(rowsOf(listed(), SOURCE.id, odd).rows.map((row) => row.state))).toEqual(new Set(['not resolved', 'more than one fits', 'only under a condition']));
  });

  it('knows a fact as drawn only by a shape that cites it from this source, and such a row cannot be chosen', () => {
    const file = listed();
    const drawn = { ...file, nodes: file.nodes.map((node) => (node.id === 'orders' ? cited(node, 'docker-compose.yml', 'orders') : node)) };
    const rows = rowsOf(drawn, SOURCE.id, first);
    const orders = rows.byGroup.applications.find((row) => row.fact.name === 'orders')!;
    expect(orders.drawn).toEqual({ id: 'orders', path: [] });
    expect(selectable(orders)).toBe(false);
    // The same name, with nothing cited, is not the fact: nothing is matched by a label or an id.
    expect(rowsOf(file, SOURCE.id, first).rows.some((row) => row.drawn)).toBe(false);
    // And a reference that names another source is another source's.
    const other = { ...file, nodes: file.nodes.map((node) => (node.id === 'orders' ? { ...node, evidence: [{ path: 'docker-compose.yml', symbol: 'orders', basis: 'observed' as const, source: 'src_other' }] } : node)) };
    expect(rowsOf(other, SOURCE.id, first).rows.some((row) => row.drawn)).toBe(false);
    expect(referencesNaming(drawn, SOURCE.id)).toBe(1);
    expect(referencesNaming(other, SOURCE.id)).toBe(0);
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
    expect(selectable(catalog)).toBe(false);
    expect(rows.rows.find((row) => row.fact.name === 'notifier')).toMatchObject({ difference: 'new' });
    expect(rows.readerChanged).toBe(false);
  });

  it('says "not read this time" of what a stopped file leaves open, with why, and nothing else', async () => {
    const second = await snapshotOf(SOURCE, SHOP_FILES, { previous: first });
    const unread: Snapshot = { ...second, units: second.units.map((unit) => (unit.path === 'docker-compose.yml' ? { ...unit, state: 'unresolved' as const } : unit)) };
    const rows = rowsOf(listed(), SOURCE.id, unread, first);
    expect(differenceParts(rows.differences).map((part) => part.label)).toEqual(['6 not read this time']);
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
    expect(mayGoInside(rows.byGroup.projects, web!)).toBe(false);
    const parts = rows.byGroup.projects.map((row) => ({ ...row, group: 'parts' as const, fact: { ...row.fact, within: 'f_app' } }));
    expect(mayGoInside(parts, web!)).toBe(true);
    expect(mayGoInside(parts, stock!)).toBe(false);
    expect(mayGoInside([...parts, rows.byGroup.stores[0]!], web!)).toBe(false);
  });

  it('puts what would be added in words', () => {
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
