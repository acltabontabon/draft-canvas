import { describe, expect, it, vi } from 'vitest';
import { SearchIndex } from '../../src/library/searchIndex';
import { aliasesOf, fold, termsOf, tokensOf } from '../../src/library/tokens';
import { EXTRACTOR_VERSION, type CatalogRow, type Derived } from '../../src/library/types';

describe('fold', () => {
  it('compares accented, compatibility and sharp-s spellings as one', () => {
    expect(fold('Café Crème')).toBe('cafe creme');
    expect(fold('Straße')).toBe('strasse');
    expect(fold('ＡＰＩ')).toBe('api');
    expect(fold('  Order\t\nService ')).toBe('order service');
  });
});

describe('tokensOf', () => {
  it('splits camel, pascal, snake, kebab and dotted names and keeps them joined', () => {
    expect(tokensOf('PaymentAdapter')).toEqual(['payment', 'adapter', 'paymentadapter']);
    expect(tokensOf('payment_transactions')).toEqual(['payment', 'transactions', 'paymenttransactions']);
    expect(tokensOf('auth-token.v2')).toEqual(['auth', 'token', 'v', '2', 'authtokenv2']);
    expect(tokensOf('HTTPServer')).toEqual(['http', 'server', 'httpserver']);
    expect(tokensOf('OAuth2')).toEqual(['o', 'auth', '2', 'oauth2']);
  });

  it('reads letters of any script', () => {
    expect(tokensOf('注文サービス')).toEqual(['注文サービス']);
    expect(tokensOf('Zahlungsdienst Übersicht')).toEqual(['zahlungsdienst', 'ubersicht']);
  });

  it('asks for the parts of what was typed', () => {
    expect(termsOf('payment_trans')).toEqual(['payment', 'trans']);
    expect(termsOf('  ')).toEqual([]);
  });

  it('knows a few other names and no more', () => {
    expect(aliasesOf('k8s')).toEqual(['kubernetes']);
    expect(aliasesOf('postgres')).toEqual(['pg', 'postgresql']);
    expect(aliasesOf('payment')).toEqual([]);
  });
});

const derived = (title: string, labels: string[], kinds: string[] = []): Derived => ({
  v: EXTRACTOR_VERSION,
  title,
  documentId: `d_${title}`,
  labels: labels.map((text, i) => [text, `n${i}`, i === 1 ? 1 : 0, 0] as const),
  rooms: [[], ['outer']],
  roomNames: ['', 'Outer'],
  kinds,
  counts: { nodes: labels.length, edges: 0, flows: 0, rooms: 1 },
  shape: { v: 1, nodes: [], edges: [] } as unknown as Derived['shape'],
  contentHash: 'x',
  sources: [],
  parts: 0,
});

const row = (id: string, name: string, extra: Partial<CatalogRow> = {}): CatalogRow => ({ id, name, activity: 0, ...extra });

function library(): SearchIndex {
  const index = new SearchIndex();
  index.put(row('a', 'Payment architecture', { activity: 5 }), derived('Payment architecture', ['Checkout', 'Ledger']));
  index.put(row('b', 'Payment execution flow', { activity: 9 }), derived('Payment execution flow', ['Authorize', 'Capture']));
  index.put(row('c', 'Service dependencies'), derived('Service dependencies', ['Orders', 'PaymentAdapter'], ['service', 'postgres']));
  index.put(row('d', 'Database architecture'), derived('Database architecture', ['payment_transactions'], ['database']));
  index.put(row('e', 'Infra', { projectName: 'Payments Platform' }), derived('Infra', ['Kubernetes cluster']));
  index.put(row('f', 'Café menu'), null);
  return index;
}

describe('SearchIndex', () => {
  it('ranks titles before labels, and labels before words spread across fields', () => {
    const { hits } = library().search('payment');
    expect(hits.map((hit) => [hit.id, hit.tier])).toEqual([
      ['b', 'title-prefix'],
      ['a', 'title-prefix'],
      ['d', 'label-prefix'],
      ['c', 'label-prefix'],
      ['e', 'across'],
    ]);
  });

  it('says where a label is drawn', () => {
    const hit = library().search('payment adapter').hits[0]!;
    expect(hit).toMatchObject({ id: 'c', tier: 'label-words', text: 'PaymentAdapter', elementId: 'n1', room: ['outer'], roomName: 'Outer', detail: false });
  });

  it('finds snake-case and camel-case names by their parts', () => {
    expect(library().search('payment trans').hits.map((hit) => hit.id)).toEqual(['d']);
    expect(library().search('PaymentAdapter').hits.map((hit) => hit.id)).toEqual(['c']);
  });

  it('finds another name and says so', () => {
    const hit = library().search('k8s').hits[0]!;
    expect(hit).toMatchObject({ id: 'e', tier: 'alias', alias: 'kubernetes' });
  });

  it('matches kinds after labels', () => {
    expect(library().search('postgres').hits[0]).toMatchObject({ id: 'c', tier: 'kind' });
  });

  it('finds a diagram not read yet by its name, accents folded', () => {
    expect(library().search('cafe').hits[0]).toMatchObject({ id: 'f', tier: 'title-prefix' });
  });

  it('puts pinned first, then recent, then the name, among equals', () => {
    const index = new SearchIndex();
    index.put(row('x', 'Orders zeta', { activity: 1 }));
    index.put(row('y', 'Orders alpha', { activity: 1 }));
    index.put(row('z', 'Orders mid', { activity: 7 }));
    index.put(row('p', 'Orders pinned', { pinned: 3 }));
    expect(index.search('orders').hits.map((hit) => hit.id)).toEqual(['p', 'z', 'y', 'x']);
  });

  it('leaves archived diagrams out unless asked', () => {
    const index = new SearchIndex();
    index.put(row('x', 'Old orders', { archived: true }));
    expect(index.search('orders').hits).toEqual([]);
    expect(index.search('orders', { archived: true }).hits).toHaveLength(1);
  });

  it('keeps what was read when only the row changes, and forgets on removal', () => {
    const index = library();
    index.updateRow(row('c', 'Renamed', { pinned: 1 }));
    expect(index.search('payment adapter').hits[0]).toMatchObject({ id: 'c' });
    index.remove('c');
    expect(index.search('payment adapter').hits).toEqual([]);
    expect(index.size).toBe(5);
  });

  it('does not index a row again that a listing sends as it was', () => {
    const index = library();
    const put = vi.spyOn(index, 'put');
    // Every row of a listing is sent again, and in a listing of ten thousand most are unchanged.
    index.updateRow(row('c', 'Service dependencies'));
    index.updateRow(row('e', 'Infra', { projectName: 'Payments Platform' }));
    expect(put).not.toHaveBeenCalled();
    expect(index.search('payment adapter').hits[0]).toMatchObject({ id: 'c' });
    index.updateRow(row('c', 'Service dependencies', { pinned: 2 }));
    expect(put).toHaveBeenCalledTimes(1);
  });

  it('gives the same order for the same library built in any order', () => {
    const forward = library();
    const backward = new SearchIndex();
    const ids = forward.ids().reverse();
    for (const id of ids) backward.put(row(id, 'Same title'));
    for (const id of forward.ids()) forward.updateRow(row(id, 'Same title'));
    expect(backward.search('same').hits.map((hit) => hit.id)).toEqual(forward.search('same').hits.map((hit) => hit.id));
  });
});
