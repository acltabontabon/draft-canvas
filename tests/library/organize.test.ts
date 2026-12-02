import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDocument, createEdge, createNode } from '../../src/document/factory';
import { addEdges, addNodes } from '../../src/document/operations';
import type { DraftDocument } from '../../src/document/types';
import { extractDocument } from '../../src/library/extract';
import { factsOf } from '../../src/library/facts';
import { readCollection } from '../../src/library/meta';
import { displayTitle, isDefaultTitle, suggestTitle, titleKey } from '../../src/library/titles';
import type { Derived, LibraryEntry, LibrarySnapshot } from '../../src/library/types';
import { __resetLibraryStore, createCollection, readLibraryState, renameCollection } from '../../src/storage/libraryStore';
import { counts, dayLabel, duplicatesOf, listing, NO_FILTERS, titleOf } from '../../src/ui/Library/workspace/model';

/**
 * The self-organizing library (#283): names worked out from a drawing, smart places by stated
 * rules, duplicates found by what is drawn, and saved searches. All deterministic, nothing written
 * into a diagram, and a name someone gave always wins.
 */

beforeEach(() => __resetLibraryStore());
afterEach(() => __resetLibraryStore());

const draw = (title: string, nodes: Parameters<typeof createNode>[0][], edges: [number, number][] = []): DraftDocument => {
  const made = nodes.map((node) => createNode(node));
  const doc = addNodes(createDocument(title), made);
  return edges.length ? addEdges(doc, edges.map(([a, b]) => createEdge({ source: made[a]!.id, target: made[b]!.id }))) : doc;
};

describe('a name from the drawing', () => {
  it('takes a title the drawing states first', () => {
    const doc = draw('Untitled diagram', [
      { type: 'service', x: 0, y: 200, text: 'Orders' },
      { type: 'text', x: 0, y: 0, text: '# Payment API\nWhat takes card payments.' },
    ]);
    expect(suggestTitle(doc)).toBe('Payment API');
  });

  it('else names the two most connected parts, in a stable order', () => {
    const doc = draw(
      'Quick Draft',
      [
        { type: 'service', x: 0, y: 0, text: 'Auth' },
        { type: 'service', x: 300, y: 0, text: 'Token endpoint' },
        { type: 'database', x: 600, y: 0, text: 'Users' },
        { type: 'note', x: 0, y: 400, text: 'remember to rotate keys' },
      ],
      [
        [0, 1],
        [0, 2],
        [1, 0],
      ],
    );
    expect(suggestTitle(doc)).toBe('Auth / Token endpoint');
    // The same drawing, built again, names itself the same way.
    expect(suggestTitle(structuredClone(doc))).toBe('Auth / Token endpoint');
  });

  it('keeps words of any script and says nothing of a drawing with no names', () => {
    expect(suggestTitle(draw('Untitled', [{ type: 'service', x: 0, y: 0, text: '注文サービス' }]))).toBe('注文サービス');
    expect(suggestTitle(draw('Untitled', [{ type: 'ellipse', x: 0, y: 0 }]))).toBeUndefined();
  });

  it('never replaces a name someone gave, and falls back to an untitled date', () => {
    const day = () => '2 Dec';
    const base = { updatedAt: 0, meta: {} };
    expect(displayTitle({ ...base, name: 'Checkout', facts: { suggestion: 'Other' } }, day)).toEqual({ text: 'Checkout', kind: 'authored' });
    expect(displayTitle({ ...base, name: 'Untitled diagram', meta: { manualTitle: 'Mine' }, facts: { suggestion: 'Other' } }, day).text).toBe('Mine');
    expect(displayTitle({ ...base, name: 'Untitled diagram', facts: { suggestion: 'Auth / Token' } }, day)).toMatchObject({ text: 'Auth / Token', kind: 'derived' });
    expect(displayTitle({ ...base, name: 'Quick Draft', meta: { dismissed: [titleKey('Auth / Token')] }, facts: { suggestion: 'Auth / Token' } }, day)).toEqual({ text: 'Untitled draft · 2 Dec', kind: 'fallback' });
    expect(isDefaultTitle('Untitled diagram copy 2')).toBe(true);
    expect(isDefaultTitle('Untitled architecture review')).toBe(false);
  });
});

describe('facts and smart places', () => {
  const derivedOf = (doc: DraftDocument): Derived => ({ ...extractDocument(doc).derived, contentHash: 'h' }) as Derived;

  it('says architecture, interactions and code only when the drawing shows them', () => {
    const plain = factsOf(derivedOf(draw('x', [{ type: 'service', x: 0, y: 0, text: 'A' }])));
    expect(plain).toMatchObject({ architecture: false, interactions: false, code: false });
    const system = draw(
      'x',
      [
        { type: 'service', x: 0, y: 0, text: 'A' },
        { type: 'service', x: 300, y: 0, text: 'B' },
        { type: 'database', x: 600, y: 0, text: 'C' },
      ],
      [
        [0, 1],
        [1, 2],
      ],
    );
    expect(factsOf(derivedOf(system)).architecture).toBe(true);
  });

  const entry = (id: string, extra: Partial<LibraryEntry> = {}): LibraryEntry => ({
    id,
    root: 'browser',
    origin: 'browser',
    name: id,
    updatedAt: 1_000,
    available: true,
    revision: 'r',
    derivedState: 'fresh',
    meta: {},
    ...extra,
  });
  const facts = (hash: string, extra = {}) => ({ contentHash: hash, architecture: false, interactions: false, code: false, sources: [], ...extra });
  const snapshot = (entries: LibraryEntry[]): LibrarySnapshot => ({ entries, projects: [], collections: [], coverage: [], readOnly: false });

  it('lists each smart place by its rule, and a diagram not read yet in none', () => {
    const now = 200 * 86_400_000;
    const library = snapshot([
      entry('untitled', { name: 'Untitled diagram', updatedAt: now }),
      entry('system', { updatedAt: now, facts: facts('a', { architecture: true }) }),
      entry('old', { updatedAt: 0, facts: facts('b') }),
      entry('unread', { updatedAt: now }),
    ]);
    const ids = (id: 'unfinished' | 'architecture' | 'older') => listing(library, { kind: 'smart', id }, NO_FILTERS, 'name', now).entries.map((e) => e.id);
    expect(ids('unfinished')).toEqual(['untitled']);
    expect(ids('architecture')).toEqual(['system']);
    expect(ids('older')).toEqual(['old']);
    expect(counts(library, now).get('smart:architecture')).toBe(1);
    expect(counts(library, now).get('smart:interactions')).toBeUndefined();
  });

  it('finds copies by what they draw, tells one diagram’s copies from the same content, and forgets a dismissed one', () => {
    const library = snapshot([
      entry('a', { documentId: 'd1', facts: facts('same') }),
      entry('b', { documentId: 'd1', facts: facts('same') }),
      entry('c', { documentId: 'd2', facts: facts('twin') }),
      entry('d', { documentId: 'd3', facts: facts('twin') }),
      entry('e', { documentId: 'd4', facts: facts('alone') }),
      entry('gone', { documentId: 'd5', facts: facts('alone'), meta: { deleted: 1 } }),
    ]);
    const found = duplicatesOf(library);
    expect([...found.keys()].sort()).toEqual(['a', 'b', 'c', 'd']);
    expect(found.get('a')).toEqual({ hash: 'same', others: ['b'], sameDiagram: true });
    expect(found.get('c')?.sameDiagram).toBe(false);
    const dismissed = snapshot(library.entries.map((e) => (e.id === 'c' ? { ...e, meta: { dismissed: ['dup:twin'] } } : e)));
    expect(duplicatesOf(dismissed).has('d')).toBe(false);
  });

  it('shows a name from the drawing in the list and sorts by it', () => {
    const library = snapshot([entry('x', { name: 'Untitled diagram', facts: facts('h', { suggestion: 'Orders / Billing' }) }), entry('y', { name: 'Archive tool' })]);
    expect(listing(library, { kind: 'everything' }, NO_FILTERS, 'name', 0).entries.map(titleOf)).toEqual(['Archive tool', 'Orders / Billing']);
    expect(dayLabel(Date.UTC(2026, 11, 2, 12))).toMatch(/^\d{1,2} (Dec|Nov)$/);
  });
});

describe('saved searches', () => {
  it('are kept with their collection, survive a rename, and a strange one is not read back', async () => {
    const made = (await createCollection('Payments this week', { query: 'payments', projects: [], range: 'week' }))!;
    await renameCollection(made.id, 'Payments');
    const state = (await readLibraryState())!;
    expect(state.collections).toEqual([{ id: made.id, name: 'Payments', rule: { query: 'payments', projects: [], range: 'week' } }]);
    expect(readCollection({ id: 'c', name: 'Odd', rule: { query: 'x', projects: [], range: 'forever' } })).toEqual({ id: 'c', name: 'Odd' });
  });
});

describe('folios', () => {
  it('are kept per project, set and cleared field by field, and a strange one is not read back', async () => {
    const { patchFolio, readFolios } = await import('../../src/storage/libraryStore');
    expect(await patchFolio('p1', { entry: 'd1', pinned: true })).toBe(true);
    expect(await patchFolio('p1', { cover: 'd2' })).toBe(true);
    expect((await readLibraryState())!.folios.get('p1')).toEqual({ entry: 'd1', cover: 'd2', pinned: true });
    await patchFolio('p1', { entry: null, cover: null, pinned: false });
    expect((await readLibraryState())!.folios.has('p1')).toBe(false);
    expect(readFolios({ p2: { entry: 7, pinned: 'yes' }, p3: 'odd' })).toEqual(new Map([['p2', { pinned: false }]]));
  });
});

describe('related diagrams', () => {
  it('are those naming two or more of the same parts, exactly, with the names said', async () => {
    const { SearchIndex } = await import('../../src/library/searchIndex');
    const index = new SearchIndex();
    const named = (title: string, names: string[]) => {
      const doc = draw(title, names.map((text, i) => ({ type: 'service' as const, x: i * 300, y: 0, text })));
      return { ...extractDocument(doc).derived, contentHash: title } as Derived;
    };
    index.put({ id: 'checkout', name: 'Checkout', activity: 0 }, named('Checkout', ['Orders', 'Payments', 'Cart']));
    index.put({ id: 'billing', name: 'Billing', activity: 0 }, named('Billing', ['Payments', 'Orders', 'Invoices']));
    index.put({ id: 'one', name: 'One', activity: 0 }, named('One', ['Orders', 'Search']));
    index.put({ id: 'near', name: 'Near', activity: 0 }, named('Near', ['Order', 'Payment']));
    const found = index.related('checkout');
    expect(found).toEqual([{ id: 'billing', names: ['Payments', 'Orders'], count: 2 }]);
    // A name in too many diagrams says nothing about two of them.
    expect(index.related('checkout', { common: 1 })).toEqual([]);
    expect(index.related('nobody')).toEqual([]);
  });
});
