import { describe, expect, it } from 'vitest';
import { checkAnchors, linesNaming } from '../../src/checks/anchors';
import { finding, fingerprint, sortFindings, type FindingInput } from '../../src/checks/finding';
import { impactOf } from '../../src/checks/impact';
import { builtinFindings } from '../../src/checks/rules';
import { memoryReader, normalizeRepoPath, type RepoReader } from '../../src/discovery/reader';
import { impactScope } from '../../src/checks/impact';
import { createDocument, createEdge, createNode } from '../../src/document/factory';
import type { DraftDocument, DraftEdge, DraftNode, SourceEvidence } from '../../src/document/types';
import { line, plainStore, reshaped, room, shape, storeDrawnThrice, titled } from '../fixtures/drawnAgain';

type NodeInput = Parameters<typeof createNode>[0];

const at = { x: 0, y: 0 };
const service = (id: string, text: string, evidence?: SourceEvidence[], extra: Partial<NodeInput> = {}): DraftNode => ({ ...createNode({ id, type: 'service', text, ...at, ...extra }), ...(evidence ? { evidence } : {}) });
const calls = (id: string, source: string, target: string, evidence?: SourceEvidence[]): DraftEdge => ({ ...createEdge({ id, source, target, semantic: 'calls', semanticsOrigin: 'explicit' }), ...(evidence ? { evidence } : {}) });
const file = (nodes: DraftNode[], edges: DraftEdge[] = []): DraftDocument => ({ ...createDocument('Shop'), nodes, edges });
const seen = (path: string, extra: Partial<SourceEvidence> = {}): SourceEvidence => ({ path, basis: 'observed', ...extra });
const rules = (findings: { rule: string }[]) => findings.map((entry) => entry.rule);

describe('findings', () => {
  it('have an id that is the same every time and differs with what they are about', () => {
    const base: FindingInput = { rule: 'evidence/missing-file', class: 'drift', severity: 'error', subjects: ['a'], message: 'm' };
    expect(finding(base).id).toBe(finding({ ...base, message: 'worded differently' }).id);
    expect(finding(base).id).toMatch(/^[0-9a-f]{16}$/);
    expect(new Set([finding(base).id, finding({ ...base, subjects: ['b'] }).id, finding({ ...base, selector: '1' }).id, finding({ ...base, room: ['x'] }).id, finding({ ...base, rule: 'evidence/other' }).id]).size).toBe(5);
    expect(fingerprint('')).toMatch(/^[0-9a-f]{16}$/);
  });

  it('sort most severe first, then by rule', () => {
    const make = (rule: string, severity: 'error' | 'warning' | 'info') => finding({ rule, class: 'advisory', severity, subjects: [], message: '' });
    const sorted = sortFindings([make('b/x', 'info'), make('a/x', 'warning'), make('z/x', 'error'), make('a/a', 'warning')]);
    expect(rules(sorted)).toEqual(['z/x', 'a/a', 'a/x', 'b/x']);
  });
});

describe('the checks a diagram gets with no setup', () => {
  it('carry the semantic review, view by view', () => {
    const writes = (id: string, source: string) => createEdge({ id, source, target: 'db', semantic: 'writes', semanticsOrigin: 'explicit' });
    const found = builtinFindings(file([service('a', 'Orders', undefined, { serviceKind: 'api' }), service('b', 'Billing', undefined, { serviceKind: 'api' }), createNode({ id: 'db', type: 'database', databaseKind: 'sql', text: 'Shared', ...at })], [writes('1', 'a'), writes('2', 'b')]));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ rule: 'review/shared-database', class: 'advisory', severity: 'warning', subjects: ['db', 'a', 'b'] });
    expect(found[0]!.room).toBeUndefined();
  });

  it('find a call loop through three parts, which the two-part review does not', () => {
    const found = builtinFindings(file([service('a', 'A'), service('b', 'B'), service('c', 'C')], [calls('ab', 'a', 'b'), calls('bc', 'b', 'c'), calls('ca', 'c', 'a')]));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ rule: 'model/dependency-cycle', severity: 'warning', subjects: ['a', 'b', 'c'] });
    expect(found[0]!.message).toContain('"A", "B", "C" call each other in a loop');
  });

  it('do not call an event back a loop', () => {
    const back = { ...calls('ca', 'c', 'a'), kind: 'event' as const };
    expect(builtinFindings(file([service('a', 'A'), service('b', 'B'), service('c', 'C')], [calls('ab', 'a', 'b'), calls('bc', 'b', 'c'), back]))).toEqual([]);
  });

  it('say when connectors lead nowhere, and stay quiet about one that carries on elsewhere', () => {
    const junction = (id: string, link?: string): DraftNode => ({ ...createNode({ id, type: 'ellipse', ...at }), ...(link ? { link } : {}) });
    const found = builtinFindings(file([service('a', 'A'), junction('dead'), junction('portal', 'L')], [calls('1', 'a', 'dead'), calls('2', 'a', 'portal')]));
    expect(found.map((entry) => [entry.rule, entry.subjects])).toEqual([['model/dangling-junction', ['1']]]);
  });
});

describe('evidence anchors', () => {
  const repo = {
    'src/orders/api.ts': ['export class OrdersApi {', '  placeOrder() {}', '}', ''].join('\n'),
    'src/billing/charge.ts': 'export function charge() {}\n',
    'legacy/a/util.ts': 'x\n',
    'legacy/b/util.ts': 'y\n',
    'moved/here/handler.ts': 'z\n',
  };

  const run = async (evidence: SourceEvidence[], reader: RepoReader = memoryReader(repo)) => checkAnchors(file([service('api', 'Orders API', evidence)]), reader);

  it('passes evidence that is where it says', async () => {
    const report = await run([seen('src/orders/api.ts', { symbol: 'OrdersApi', line: 1 }), seen('./src/billing/charge.ts'), seen('src\\orders\\api.ts', { line: 3 })]);
    expect(report).toEqual({ findings: [], checked: 3, intact: 3 });
  });

  it('reports a file that is gone as drift, and softer when it was only inferred', async () => {
    const observed = await run([seen('src/gone.ts')]);
    expect(observed.findings[0]).toMatchObject({ rule: 'evidence/missing-file', class: 'drift', severity: 'error', subjects: ['api'], evidence: [{ path: 'src/gone.ts' }] });
    expect(observed.findings[0]!.message).toBe('Evidence for "Orders API": src/gone.ts is no longer in the repository.');
    const inferred = await run([{ path: 'src/gone.ts', basis: 'inferred' }]);
    expect(inferred.findings[0]).toMatchObject({ class: 'drift', severity: 'warning' });
  });

  it('offers a file of the same name elsewhere, and never picks between several', async () => {
    const one = await run([seen('src/old/handler.ts')]);
    expect(one.findings[0]).toMatchObject({ rule: 'evidence/moved-file', class: 'potential-drift', severity: 'warning' });
    expect(one.findings[0]!.message).toContain('moved/here/handler.ts');
    const several = await run([seen('src/util.ts')]);
    expect(several.findings[0]).toMatchObject({ rule: 'evidence/moved-file', class: 'ambiguous' });
  });

  it('never calls a file missing as drift when the listing was incomplete', async () => {
    const report = await run([seen('src/gone.ts')], memoryReader(repo, { truncated: true }));
    expect(report.findings[0]).toMatchObject({ rule: 'evidence/missing-file', class: 'potential-drift', severity: 'warning' });
  });

  it('reports a name that is no longer in the file, matching whole names only', async () => {
    const report = await run([seen('src/orders/api.ts', { symbol: 'Orders' }), seen('src/orders/api.ts', { symbol: 'placeOrder()' })]);
    expect(rules(report.findings)).toEqual(['evidence/missing-symbol']);
    expect(report.findings[0]).toMatchObject({ class: 'drift', severity: 'error' });
    expect(report.intact).toBe(1);
  });

  it('says a name or a line has moved without calling it drift', async () => {
    const long = { 'big.ts': `${'\n'.repeat(99)}function target() {}\n` };
    const moved = await checkAnchors(file([service('s', 'S', [seen('big.ts', { symbol: 'target', line: 3 })])]), memoryReader(long));
    expect(moved.findings[0]).toMatchObject({ rule: 'evidence/moved-symbol', class: 'stale', severity: 'info', evidence: [{ path: 'big.ts', symbol: 'target', line: 100 }] });
    const short = await run([seen('src/billing/charge.ts', { line: 500 })]);
    expect(short.findings[0]).toMatchObject({ rule: 'evidence/line-out-of-range', class: 'stale', severity: 'info' });
  });

  it('reads evidence on connectors and in rooms, and says where', async () => {
    const inner = service('ctl', 'Controller', [seen('src/gone.ts')]);
    const owner: DraftNode = { ...service('api', 'API'), inside: { nodes: [inner], edges: [], flows: [], viewport: { x: 0, y: 0, zoom: 1 } } };
    const report = await checkAnchors(file([owner, service('b', 'Billing')], [calls('e', 'api', 'b', [seen('src/nope.ts')])]), memoryReader(repo));
    expect(report.findings.map((entry) => [entry.subjects, entry.room, entry.message])).toEqual([
      [['e'], undefined, 'Evidence for the connector from "API" to "Billing": src/nope.ts is no longer in the repository.'],
      [['ctl'], ['api'], 'Evidence for "Controller": src/gone.ts is no longer in the repository.'],
    ]);
  });

  it('reports what it could not read instead of guessing', async () => {
    const odd: RepoReader = {
      list: async () => ({ paths: [], truncated: false }),
      read: async (path) => (path === 'big.bin' ? { status: 'too-large' } : path === 'img.png' ? { status: 'binary' } : path === 'link' ? { status: 'outside' } : { status: 'unreadable', detail: 'EACCES' }),
    };
    const report = await checkAnchors(file([service('s', 'S', [seen('big.bin'), seen('img.png'), seen('link'), seen('locked')])]), odd);
    expect(report.findings.map((entry) => [entry.rule, entry.class])).toEqual([
      ['evidence/unread-file', 'unsupported'],
      ['evidence/unread-file', 'unsupported'],
      ['evidence/unread-file', 'unsupported'],
      ['evidence/unread-file', 'tool-error'],
    ]);
    expect(report.intact).toBe(0);
  });

  it('keeps paths inside the repository', () => {
    expect(normalizeRepoPath('./a//b/./c.ts')).toBe('a/b/c.ts');
    expect(normalizeRepoPath('a\\b.ts')).toBe('a/b.ts');
    for (const bad of ['../x', 'a/../../x', '/etc/passwd', 'C:\\x', 'file:///x', '', '  ', '.']) expect(normalizeRepoPath(bad), bad).toBeNull();
  });

  it('matches a name as a whole token', () => {
    expect(linesNaming(['const orders = 1', 'OrdersApi()', 'Orders.place()'], 'Orders')).toEqual([3]);
    expect(linesNaming(['GET /orders', 'POST /orders/{id}'], 'POST /orders')).toEqual([2]);
    expect(linesNaming(['a.b(c)'], 'a.b(c)')).toEqual([1]);
    expect(linesNaming(['x'], '  ')).toEqual([]);
  });
});

describe('impact', () => {
  const group = (id: string, text: string) => createNode({ id, type: 'group', text, boundaryPreset: 'system', ...at });
  const inner = service('ctl', 'Controller');
  const api: DraftNode = { ...service('api', 'Orders API', undefined, { parentId: 'sys' }), inside: { nodes: [inner], edges: [], flows: [], viewport: { x: 0, y: 0, zoom: 1 } } };
  const nodes = [group('sys', 'Shop'), service('web', 'Web'), api, service('billing', 'Billing', undefined, { parentId: 'sys' }), createNode({ id: 'db', type: 'database', databaseKind: 'sql', text: 'Orders', parentId: 'sys', ...at })];
  const writes = (id: string, source: string) => createEdge({ id, source, target: 'db', semantic: 'writes', semanticsOrigin: 'explicit' });
  const edges = [calls('1', 'web', 'api'), writes('2', 'api'), writes('3', 'billing')];
  const shop: DraftDocument = {
    ...file(nodes, edges),
    flows: [{ id: 'f1', title: 'Place an order', steps: [{ id: 's1', edgeId: '1' }, { id: 's2', edgeId: '2' }] }, { id: 'f2', title: 'Bill', steps: [{ id: 's1', edgeId: '3' }] }],
    openPoints: [{ id: 'op1', kind: 'tentative', targets: [{ kind: 'edge', id: '2' }] }, { id: 'op2', kind: 'tentative', targets: [{ kind: 'node', id: 'billing' }] }],
  };

  it('says what a part reaches, shares and crosses, and which flows and open points touch it', () => {
    const impact = impactOf(shop, 'api')!;
    expect(impact).toMatchObject({
      id: 'api',
      kind: 'part',
      name: 'Orders API',
      room: [],
      inside: [],
      contains: ['ctl'],
      downstream: { ids: ['db'], total: 1, truncated: false },
      upstream: { ids: ['web'], total: 1, truncated: false },
      crossings: [{ relation: '1', other: 'web', boundaries: ['sys'] }],
      shares: [{ id: 'db', with: ['billing'] }],
      flows: [{ id: 'f1', title: 'Place an order' }],
      openPoints: ['op1'],
    });
    expect(impact.basis).toContain('not what was measured');
  });

  it('counts a flow that only goes inside the part', () => {
    const toured: DraftDocument = { ...shop, flows: [...shop.flows, { id: 'f3', title: 'A closer look', steps: [{ id: 's1', extraNodeIds: ['web'], enter: { nodeId: 'billing' } }] }] };
    expect(impactOf(toured, 'billing')!.flows).toEqual([{ id: 'f2', title: 'Bill' }, { id: 'f3', title: 'A closer look' }]);
    expect(impactOf(toured, 'api')!.flows).toEqual([{ id: 'f1', title: 'Place an order' }]);
  });

  it('carries the outage walk\'s reading, by the same rules', () => {
    const impact = impactOf(shop, 'api')!;
    expect(impact.outage!.headline).toContain('Orders API');
    expect(impact.outage!.affected.map((entry) => entry.id)).toContain('api');
    expect(impact.outage!.flows.find((flow) => flow.id === 'f1')).toMatchObject({ state: 'breaks' });
    expect(impact.outage!.flows.find((flow) => flow.id === 'f2')).toMatchObject({ state: 'unaffected' });
  });

  it('reads a part inside another, a boundary, and nothing for an id the file does not have', () => {
    expect(impactOf(shop, 'ctl')).toMatchObject({ room: ['api'], inside: ['api'], contains: [], downstream: { ids: [] } });
    expect(impactOf(shop, 'ctl')!.outage).toMatchObject({ affected: [{ id: 'ctl', state: 'down' }], notes: [], flows: [] });
    expect(impactOf(shop, 'sys')).toMatchObject({ kind: 'boundary', name: 'Shop', contains: ['api', 'billing', 'db'] });
    expect(impactOf(shop, 'nope')).toBeUndefined();
    expect(impactOf(shop, '2')).toBeUndefined();
  });
});

describe('impact in one view', () => {
  const junction = (id: string, link?: string): DraftNode => ({ ...createNode({ id, type: 'ellipse', ...at }), ...(link ? { link } : {}) });
  const inner = [junction('arrive', 'L'), createNode({ id: 'repo', type: 'component', text: 'Repository', ...at })];
  const api: DraftNode = { ...service('api', 'API'), inside: { nodes: inner, edges: [calls('in', 'arrive', 'repo')], flows: [], viewport: { x: 0, y: 0, zoom: 1 } } };
  const doc = file(
    [service('web', 'Web'), junction('j'), service('orders', 'Orders'), service('stock', 'Stock'), service('other', 'Unrelated'), api, junction('leave', 'L')],
    [calls('1', 'web', 'j'), calls('2', 'j', 'orders'), calls('3', 'orders', 'stock'), calls('4', 'orders', 'leave'), calls('5', 'other', 'api')],
  );

  it('lights what a part reaches and what reaches it, with the Junctions and connectors on the way', () => {
    const scope = impactScope(doc, [], 'orders');
    expect(new Set(scope.nodeIds)).toEqual(new Set(['orders', 'web', 'stock', 'j', 'leave']));
    expect(new Set(scope.edgeIds)).toEqual(new Set(['1', '2', '3', '4']));
    // "Repository" is reached through the linked Junction, in another view.
    expect(scope.elsewhere).toBe(1);
  });

  it('shows the same relation from the other view, and nothing for an id the file does not have', () => {
    const scope = impactScope(doc, ['api'], 'repo');
    expect(new Set(scope.nodeIds)).toEqual(new Set(['repo', 'arrive']));
    expect(scope.edgeIds).toEqual(['in']);
    expect(scope.elsewhere).toBe(2);
    expect(impactScope(doc, [], 'nope')).toEqual({ nodeIds: [], edgeIds: [], elsewhere: 0 });
    expect(impactScope(doc, [], 'other')).toMatchObject({ elsewhere: 0 });
  });
});

const listed = (findings: { id: string; rule: string; subjects: string[] }[]) => findings.map((entry) => `${entry.id} ${entry.rule} ${entry.subjects.join(',')}`);
describe('findings about a file where every part is drawn once', () => {
  // Recorded before a part could be drawn again. A finding's id is how two versions of a diagram
  // tell a finding that stayed from a new one: none of these may ever change.
  it('keep the ids they have always had', async () => {
    const store = plainStore();
    expect(listed(builtinFindings(store))).toEqual(['ccc37e49aa37d028 review/shared-database db,orders,billing', 'ee5dc5410ea4e4f3 model/dependency-cycle billing,orders,stock']);
    const anchors = await checkAnchors(store, memoryReader({ 'src/other.ts': 'x' }));
    expect(listed(anchors.findings)).toEqual(['5df19f70b96fbe49 evidence/missing-file orders']);
  });

  it('are worked out from their subjects unless told what they are about', () => {
    const base: FindingInput = { rule: 'rule/x', class: 'advisory', severity: 'error', subjects: ['a', 'b'], room: ['shop'], message: 'm' };
    expect(finding(base).id).toBe(fingerprint(['rule/x', 'shop', 'a,b', ''].join('\u0000')));
    // Told, neither the shapes that stand for the parts nor the view they are in is part of the id.
    const told = finding({ ...base, identity: ['orders', 'b'] });
    expect(told.id).toBe(fingerprint(['rule/x', '', 'orders,b', ''].join('\u0000')));
    expect(finding({ ...base, subjects: ['other', 'b'], room: [], identity: ['orders', 'b'] }).id).toBe(told.id);
    expect(told).not.toHaveProperty('identity');
    expect(told.subjects).toEqual(['a', 'b']);
  });
});

/**
 * Orders calls Stock at the top, Stock calls Billing inside Warehouse, Billing calls Orders inside
 * Accounts: a loop no single view shows, since each part is drawn again where its next call is.
 */
function loopAcrossViews(): DraftDocument {
  const part = (id: string, name: string, same: string, x: number) => shape(id, 'service', name, { same, x });
  return titled(
    'Store',
    [
      part('orders', 'Orders', 'orders', 0),
      part('stock', 'Stock', 'stock', 400),
      shape('warehouse', 'service', 'Warehouse', { x: 800, inside: room([part('stock-w', 'Stock', 'stock', 0), part('billing', 'Billing', 'billing', 400)], [line('s-b', 'stock-w', 'billing')]) }),
      shape('accounts', 'service', 'Accounts', { x: 1200, inside: room([part('billing-a', 'Billing', 'billing', 0), part('orders-a', 'Orders', 'orders', 400)], [line('b-o', 'billing-a', 'orders-a')]) }),
    ],
    [line('o-s', 'orders', 'stock')],
  );
}

describe('checks of a part drawn in more than one view', () => {
  it('find a loop that lies across views, and say so', () => {
    const found = builtinFindings(loopAcrossViews()).filter((entry) => entry.rule === 'model/dependency-cycle');
    expect(found).toHaveLength(1);
    // Pointed at by the drawing that stands for each part: a person goes to a shape.
    expect(found[0]).toMatchObject({ severity: 'warning', subjects: ['billing', 'orders', 'stock'], room: ['warehouse'] });
    expect(found[0]!.message).toBe('"Billing", "Orders", "Stock" call each other in a loop across 3 views, as drawn.');
  });

  it('keep a finding its id when the drawing a part was founded from is deleted, or the file is reordered', () => {
    const loop = (file: DraftDocument) => builtinFindings(file).find((entry) => entry.rule === 'model/dependency-cycle')!;
    const whole = loopAcrossViews();
    // Orders loses its first drawing; Stock still calls from the top through another line.
    const moved = reshaped(whole, (node) => (node.id === 'orders' ? null : node));
    const rewired = { ...moved, nodes: moved.nodes.map((node) => (node.id === 'accounts' ? { ...node, inside: { ...node.inside!, nodes: [...node.inside!.nodes, shape('stock-a', 'service', 'Stock', { same: 'stock', x: 800 })], edges: [...node.inside!.edges, line('o-s-a', 'orders-a', 'stock-a')] } } : node)) };
    expect(loop(rewired).subjects).toEqual(['billing', 'orders-a', 'stock']);
    expect(loop(rewired).id).toBe(loop(whole).id);
    const flipped = reshaped({ ...whole, nodes: [...whole.nodes].reverse() }, (node) => (node.inside ? { ...node, inside: { ...node.inside, nodes: [...node.inside.nodes].reverse(), edges: [...node.inside.edges].reverse() } } : node));
    expect(loop(flipped)).toEqual(loop(whole));
  });

  it('keeps the id a finding had before the part was first drawn again, at the top', () => {
    const calls3 = [line('ab', 'a', 'b'), line('bc', 'b', 'c'), line('ca', 'c', 'a')];
    const before = titled('Loop', [shape('a', 'service', 'A'), shape('b', 'service', 'B'), shape('c', 'service', 'C'), shape('host', 'service', 'Host')], calls3);
    const after = titled('Loop', [shape('a', 'service', 'A', { same: 'a' }), shape('b', 'service', 'B'), shape('c', 'service', 'C'), shape('host', 'service', 'Host', { inside: room([shape('a2', 'service', 'A', { same: 'a' })]) })], calls3);
    const loop = (file: DraftDocument) => builtinFindings(file).find((entry) => entry.rule === 'model/dependency-cycle')!;
    expect(loop(after).id).toBe(loop(before).id);
    expect(loop(after).message).toBe('"A", "B", "C" call each other in a loop, as drawn.');
  });

  it('counts the part once in what a change touches', () => {
    const store = storeDrawnThrice();
    for (const id of ['orders', 'orders-shop', 'orders-billing']) {
      const impact = impactOf(store, id)!;
      expect(impact).toMatchObject({ id: 'orders', kind: 'part', name: 'Orders', same: 'orders', shape: 'orders', room: [] });
      expect(impact.appearances!.map((drawing) => drawing.id)).toEqual(['orders', 'orders-billing', 'orders-shop']);
      expect(impact.downstream).toEqual({ ids: ['ledger'], total: 1, truncated: false });
      expect(impact.upstream).toEqual({ ids: ['shop', 'cart'], total: 2, truncated: false });
    }
    // The outage walk reads one view: the one the drawing asked about is in, and it says which.
    expect(impactOf(store, 'orders-shop')!.outage).toMatchObject({ room: ['shop'], affected: [{ id: 'orders-shop', state: 'down' }, { id: 'ledger-shop', state: 'quiet' }] });
    expect(impactOf(store, 'orders')!.outage!.room).toEqual([]);
    expect(impactOf(plainStore(), 'orders')!.outage).not.toHaveProperty('room');
    expect(impactOf(plainStore(), 'orders')).not.toHaveProperty('same');
  });

  it('gathers what is inside any drawing, and the flows and open points of every one', () => {
    const base = storeDrawnThrice({ inBilling: { inside: room([shape('rules', 'component', 'Rules')]) } });
    const flow = { id: 'f1', title: 'Checkout', steps: [{ id: 's1', edgeId: 'cart-o' }] };
    const store: DraftDocument = {
      ...base,
      nodes: base.nodes.map((node) => (node.id === 'shop' ? { ...node, inside: { ...node.inside!, flows: [flow] } } : node)),
      openPoints: [{ id: 'p1', kind: 'tentative', targets: [{ kind: 'node', id: 'orders-billing' }] }],
    };
    const impact = impactOf(store, 'orders')!;
    expect(impact.contains).toEqual(['rules']);
    expect(impact.flows).toEqual([{ id: 'f1', title: 'Checkout' }]);
    expect(impact.openPoints).toEqual(['p1']);
  });

  it('lights every drawing of what it touches that is in the view, and counts the rest elsewhere', () => {
    const store = storeDrawnThrice();
    // Asked from any view about any drawing: the part, its neighbours as drawn here, the lines drawn here.
    expect(impactScope(store, ['shop'], 'orders-shop')).toEqual({ nodeIds: ['orders-shop', 'ledger-shop', 'cart'], edgeIds: ['shop-o-l', 'cart-o'], elsewhere: 1 });
    expect(impactScope(store, [], 'orders-shop')).toEqual({ nodeIds: ['orders', 'ledger', 'shop'], edgeIds: ['top-o-l', 'shop-o'], elsewhere: 1 });
    expect(impactScope(store, ['billing'], 'orders')).toEqual({ nodeIds: ['orders-billing', 'ledger-billing'], edgeIds: ['billing-o-l'], elsewhere: 2 });
    // Two drawings of one part in the same view are both lit.
    const twice = { ...store, nodes: [...store.nodes, shape('ledger-too', 'database', 'Ledger', { same: 'ledger', databaseKind: 'sql', x: 1600 })] };
    expect(impactScope(twice, [], 'orders').nodeIds).toEqual(['orders', 'ledger', 'ledger-too', 'shop']);
  });

  it('checks evidence once for each entry, whichever drawings carry it', async () => {
    const gone = seen('src/gone.ts', { symbol: 'Orders' });
    const store = storeDrawnThrice({ orders: { evidence: [gone] }, inShop: { evidence: [{ ...gone }, seen('src/also-gone.ts')] }, inBilling: { evidence: [{ ...gone }] } });
    const report = await checkAnchors(store, memoryReader({ 'src/here.ts': 'x' }));
    expect(report.checked).toBe(2);
    expect(report.findings.map((entry) => [entry.rule, entry.subjects, entry.room, entry.message])).toEqual([
      ['evidence/missing-file', ['orders'], undefined, 'Evidence for "Orders": src/gone.ts is no longer in the repository.'],
      ['evidence/missing-file', ['orders-shop'], ['shop'], 'Evidence for "Orders": src/also-gone.ts is no longer in the repository.'],
    ]);
    // The same entry is the same finding when the drawing that carried it first is deleted.
    const less = await checkAnchors(reshaped(store, (node) => (node.id === 'orders' ? null : node)), memoryReader({ 'src/here.ts': 'x' }));
    expect(less.findings.map((entry) => entry.subjects)).toEqual([['orders-shop'], ['orders-billing']]);
    expect(less.findings.map((entry) => entry.id).sort()).toEqual(report.findings.map((entry) => entry.id).sort());
  });

  it('checks a proposed part’s evidence once too, in a reading that includes it', async () => {
    const gone = seen('src/gone.ts', { symbol: 'Orders' });
    const proposed = { proposed: true as const };
    const store = storeDrawnThrice({ orders: { evidence: [gone], ...proposed }, inShop: { evidence: [{ ...gone }], ...proposed }, inBilling: proposed });
    const report = await checkAnchors(store, memoryReader({ 'src/here.ts': 'x' }));
    expect(report.checked).toBe(1);
    expect(report.findings.map((entry) => entry.subjects)).toEqual([['orders']]);
  });
});
