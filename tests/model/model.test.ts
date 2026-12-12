import { describe, expect, it } from 'vitest';
import { createDocument, createEdge, createNode } from '../../src/document/factory';
import { ARCHITECTURE_NODE_FIELDS, classOfField, sameArchitecture } from '../../src/document/fieldClasses';
import type { DraftDocument, DraftEdge, DraftNode } from '../../src/document/types';
import { settleSame } from '../../src/appearances/groups';
import { fingerprint } from '../../src/checks/finding';
import { connectionCount, connectionsOf, crossingsOf, cyclesOf, downstreamOf, membersOf, modelOf, partOf, shapeOf, shapesOf, sharedBy, upstreamOf, type ArchModel } from '../../src/model';
import { line, plainStore, reshaped, room, seen, shape, storeDrawnThrice, titled } from '../fixtures/drawnAgain';

type NodeInput = Parameters<typeof createNode>[0];
type EdgeInput = Parameters<typeof createEdge>[0];

const at = { x: 0, y: 0 };
const service = (id: string, text: string, extra: Partial<NodeInput> = {}) => createNode({ id, type: 'service', text, ...at, ...extra });
const database = (id: string, text: string, extra: Partial<NodeInput> = {}) => createNode({ id, type: 'database', databaseKind: 'sql', text, ...at, ...extra });
const junction = (id: string, extra: Partial<DraftNode> = {}) => ({ ...createNode({ id, type: 'ellipse', ...at }), ...extra });
const boundary = (id: string, text: string, extra: Partial<NodeInput> = {}) => createNode({ id, type: 'group', text, ...at, ...extra });
const edge = (id: string, source: string, target: string, extra: Partial<EdgeInput> = {}) => createEdge({ id, source, target, semantic: 'calls', semanticsOrigin: 'explicit', ...extra });

function file(nodes: DraftNode[], edges: DraftEdge[] = []): DraftDocument {
  return { ...createDocument('Shop'), nodes, edges };
}

describe('the architecture model', () => {
  it('reads parts, what they are and the boundaries around them', () => {
    const model = modelOf(
      file([
        boundary('sys', 'Shop', { boundaryPreset: 'system' }),
        boundary('net', 'Private network', { boundaryPreset: 'network', parentId: 'sys' }),
        service('api', 'Orders API\nv2', { serviceKind: 'api', parentId: 'net', technology: 'Spring Boot 3' }),
        database('db', 'Orders', { parentId: 'net', technology: 'PostgreSQL 16' }),
        createNode({ id: 'note', type: 'note', text: 'remember', ...at }),
      ]),
    );
    expect([...model.entities.keys()]).toEqual(['api', 'db']);
    const api = model.entities.get('api')!;
    expect(api).toMatchObject({ name: 'Orders API', category: 'service', technology: 'Spring Boot 3', product: 'spring boot', boundaries: ['net', 'sys'], hasInside: false });
    expect(api.c4).toMatchObject({ scope: 'internal' });
    expect(model.entities.get('db')!.product).toBe('postgresql');
    expect(model.boundaries.get('net')).toMatchObject({ preset: 'network', parent: 'sys', name: 'Private network' });
    expect(model.boundaries.get('sys')!.parent).toBeUndefined();
  });

  it('sees through Junctions, and says when one divides a relation', () => {
    const model = modelOf(
      file(
        [service('a', 'A'), junction('j1'), junction('j2'), service('b', 'B'), service('c', 'C')],
        [edge('e1', 'a', 'j1', { semantic: 'publishes' }), edge('e2', 'j1', 'j2'), edge('e3', 'j2', 'b'), edge('e4', 'j2', 'c', { kind: 'async' })],
      ),
    );
    expect(model.relations.map((relation) => [relation.id, relation.from, relation.to, relation.semantic, relation.split])).toEqual([
      ['e1>b', 'a', 'b', 'publishes', true],
      ['e1>c', 'a', 'c', 'publishes', true],
    ]);
    expect(model.relations[0]!.edges).toEqual(['e1', 'e2', 'e3']);
    expect(model.relations[0]!.via).toEqual(['j1', 'j2']);
    expect(model.relations[1]!.kind).toBe('async');
    expect(model.unread).toEqual([]);
  });

  it('lists what it could not read, with the reason, and never guesses', () => {
    const model = modelOf(
      file(
        [service('a', 'A'), junction('dead'), junction('orphan'), service('b', 'B'), junction('portal', { link: 'L1' }), createNode({ id: 'note', type: 'note', text: 'n', ...at })],
        [edge('to-dead', 'a', 'dead'), edge('from-orphan', 'orphan', 'b'), edge('to-portal', 'a', 'portal'), edge('to-note', 'a', 'note'), edge('self', 'a', 'a')],
      ),
    );
    expect(model.relations).toEqual([]);
    expect(Object.fromEntries(model.unread.map((entry) => [entry.edge, entry.reason]))).toEqual({
      'to-dead': 'dangling-junction',
      'from-orphan': 'dangling-junction',
      // A linked Junction is a way to travel to its counterpart, never a relationship.
      'to-portal': 'continued',
      'to-note': 'annotation',
      self: 'self',
    });
  });

  it('follows a linked Junction to its counterpart: two halves, one relation', () => {
    const model = modelOf(
      file(
        [service('bff', 'Mobile BFF'), junction('out', { link: 'A' }), junction('in', { link: 'A' }), service('profiles', 'Profiles API'), boundary('core', 'Core'), service('inside', 'Inside', { parentId: 'core' })],
        [edge('half1', 'bff', 'out', { semantic: 'http' }), edge('half2', 'in', 'profiles'), edge('half3', 'in', 'inside')],
      ),
    );
    expect(model.relations.map((relation) => [relation.id, relation.from, relation.to, relation.semantic, relation.linked, relation.split])).toEqual([
      ['half1>profiles', 'bff', 'profiles', 'http', true, true],
      ['half1>inside', 'bff', 'inside', 'http', true, true],
    ]);
    expect(model.relations[0]).toMatchObject({ edges: ['half1', 'half2'], via: ['out', 'in'] });
    expect(model.relations[1]!.crosses).toEqual(['core']);
    expect(model.unread).toEqual([]);
  });

  it('follows a link into another view, and keeps what is drawn here too', () => {
    const inner = [junction('arrive', { link: 'L' }), createNode({ id: 'repo', type: 'component', text: 'Repository', ...at }), boundary('data', 'Data'), createNode({ id: 'cache', type: 'component', text: 'Cache', parentId: 'data', ...at })];
    const owner: DraftNode = { ...service('api', 'API'), inside: { nodes: inner, edges: [edge('in1', 'arrive', 'repo', { semantic: 'uses' }), edge('in2', 'arrive', 'cache')], flows: [], viewport: { x: 0, y: 0, zoom: 1 } } };
    const model = modelOf(file([service('web', 'Web'), junction('leave', { link: 'L' }), service('audit', 'Audit'), owner], [edge('out', 'web', 'leave'), edge('local', 'leave', 'audit')]));
    expect(model.relations.map((relation) => [relation.id, relation.to, relation.linked ?? false, relation.toRoom])).toEqual([
      ['out>audit', 'audit', false, undefined],
      ['out>repo', 'repo', true, ['api']],
      ['out>cache', 'cache', true, ['api']],
    ]);
    // Every boundary around the far end is crossed: the near end is not in that view at all.
    expect(model.relations[2]!.crosses).toEqual(['data']);
    expect(model.rooms[0]!.relations).toEqual(['out>audit', 'out>repo', 'out>cache']);
    expect(model.unread).toEqual([]);
  });

  it('leaves half a relation unread while its counterpart leads nowhere, and survives links in a ring', () => {
    const waiting = modelOf(file([service('a', 'A'), junction('j1', { link: 'X' }), junction('j2', { link: 'X' })], [edge('e', 'a', 'j1')]));
    expect(waiting.relations).toEqual([]);
    expect(waiting.unread).toEqual([{ edge: 'e', room: [], reason: 'continued' }]);
    const ring = modelOf(file([service('a', 'A'), junction('j1', { link: 'X' }), junction('j2', { link: 'X' }), junction('j3', { link: 'Y' }), junction('j4', { link: 'Y' })], [edge('e', 'a', 'j1'), edge('f', 'j2', 'j3'), edge('g', 'j4', 'j1')]));
    expect(ring.relations).toEqual([]);
  });

  it('survives a ring of Junctions', () => {
    const model = modelOf(file([service('a', 'A'), junction('j1'), junction('j2')], [edge('e1', 'a', 'j1'), edge('e2', 'j1', 'j2'), edge('e3', 'j2', 'j1')]));
    expect(model.relations).toEqual([]);
    expect(model.unread.map((entry) => entry.edge)).toEqual(['e1']);
  });

  it('names the boundaries a relation crosses', () => {
    const model = modelOf(
      file(
        [boundary('pay', 'Payments', { boundaryPreset: 'domain' }), boundary('ord', 'Orders', { boundaryPreset: 'domain' }), service('a', 'A', { parentId: 'ord' }), service('b', 'B', { parentId: 'pay' }), service('c', 'C', { parentId: 'pay' })],
        [edge('ab', 'a', 'b'), edge('bc', 'b', 'c')],
      ),
    );
    expect(model.relations.find((relation) => relation.id === 'ab')!.crosses).toEqual(['ord', 'pay']);
    expect(model.relations.find((relation) => relation.id === 'bc')!.crosses).toEqual([]);
    expect(crossingsOf(model, 'pay').map((relation) => relation.id)).toEqual(['ab']);
    expect(membersOf(model, 'pay')).toEqual(['b', 'c']);
  });

  it('reads every room, and knows which shape owns each part', () => {
    const inner = [createNode({ id: 'ctl', type: 'component', text: 'Controller', ...at }), createNode({ id: 'repo', type: 'component', text: 'Repository', ...at })];
    const owner: DraftNode = { ...service('api', 'Orders API'), inside: { nodes: inner, edges: [edge('uses', 'ctl', 'repo', { semantic: 'uses' })], flows: [], viewport: { x: 0, y: 0, zoom: 1 } } };
    const model = modelOf({ ...file([owner, database('db', 'Orders')], [edge('rw', 'api', 'db', { semantic: 'readsWrites' })]), level: 'container' });
    expect(model.rooms.map((room) => [room.path, room.level, room.entities])).toEqual([
      [[], 'container', ['api', 'db']],
      [['api'], 'component', ['ctl', 'repo']],
    ]);
    expect(model.entities.get('api')!.hasInside).toBe(true);
    expect(model.entities.get('ctl')).toMatchObject({ owner: 'api', room: ['api'] });
    expect(model.entities.get('ctl')!.c4).toMatchObject({ role: 'component', scope: 'internal' });
    expect(model.relations.map((relation) => [relation.id, relation.room])).toEqual([
      ['rw', []],
      ['uses', ['api']],
    ]);
  });

  it('answers from memory for the same file, and re-reads only the room that changed', () => {
    const nodes = [service('a', 'A'), service('b', 'B')];
    const edges = [edge('ab', 'a', 'b')];
    const first = file(nodes, edges);
    const model = modelOf(first);
    expect(modelOf(first)).toBe(model);
    // A new file object over the same arrays (a title change, say) reuses every part it read.
    const renamed = { ...first, metadata: { ...first.metadata, title: 'Other' } };
    expect(modelOf(renamed).entities.get('a')).toBe(model.entities.get('a'));
    const moved = { ...first, nodes: [{ ...nodes[0]!, text: 'Renamed' }, nodes[1]!] };
    expect(modelOf(moved).entities.get('a')!.name).toBe('Renamed');
  });
});

describe('graph questions', () => {
  const model = modelOf(
    file(
      [service('web', 'Web'), service('api', 'API'), service('pay', 'Pay'), database('db', 'DB'), service('audit', 'Audit')],
      [edge('1', 'web', 'api'), edge('2', 'api', 'pay'), edge('3', 'pay', 'api'), edge('4', 'api', 'db', { semantic: 'writes' }), edge('5', 'audit', 'db', { semantic: 'writes' })],
    ),
  );

  it('walks the arrows both ways, nearest first', () => {
    expect(downstreamOf(model, 'web')).toMatchObject({ ids: ['api', 'pay', 'db'], distance: { api: 1, pay: 2, db: 2 }, truncated: false });
    expect(upstreamOf(model, 'db').ids).toEqual(['api', 'audit', 'web', 'pay']);
    expect(downstreamOf(model, 'db').ids).toEqual([]);
  });

  it('stops at its limit and says so', () => {
    expect(downstreamOf(model, 'web', undefined, 1)).toMatchObject({ ids: ['api'], truncated: true });
  });

  it('finds loops, and what several parts share', () => {
    expect(cyclesOf(model)).toEqual([['api', 'pay']]);
    expect(cyclesOf(model, (relation) => relation.semantic === 'writes')).toEqual([]);
    expect(sharedBy(model, (relation) => relation.semantic === 'writes')).toEqual([{ id: 'db', by: ['api', 'audit'] }]);
  });

  it('never makes a loop out of a line with no arrow', () => {
    const plain = modelOf(file([service('a', 'A'), service('b', 'B')], [edge('ab', 'a', 'b', { directed: false })]));
    expect(cyclesOf(plain)).toEqual([]);
    expect(upstreamOf(plain, 'a').ids).toEqual(['b']);
  });
});

describe('what a field means', () => {
  it('files a boundary\'s kind as meaning, not style', () => {
    expect(classOfField('boundaryPreset')).toBe('property');
    expect(classOfField('accent')).toBe('style');
    expect(classOfField('x')).toBe('layout');
    expect(classOfField('semantic')).toBe('relationship');
    expect(classOfField('parentId')).toBe('grouping');
    expect(classOfField('somethingNew')).toBe('property');
    expect(classOfField('toString')).toBe('property');
  });

  it('tells a move or a restyle from a change of meaning', () => {
    const a = service('a', 'A');
    expect(sameArchitecture(a, { ...a, x: 400, accent: 'blue' })).toBe(true);
    for (const field of ARCHITECTURE_NODE_FIELDS) {
      expect(sameArchitecture(a, { ...a, [field]: 'changed' } as DraftNode), field).toBe(false);
    }
  });
});

/** Everything a model says, as text: what a report made from it could print. */
const said = (model: ArchModel) => JSON.stringify({ entities: [...model.entities.values()], boundaries: [...model.boundaries.values()], relations: model.relations, rooms: model.rooms, unread: model.unread });

describe('a file where every part is drawn once', () => {
  // Recorded from the model as it was before a part could be drawn again. Nothing about such a
  // file may read differently: its ids are in saved `--json` output and other people's scripts.
  it('reads exactly as it did before a part could be drawn again', () => {
    const model = modelOf(plainStore());
    expect(fingerprint(said(model))).toBe('50326313db6616dc');
    expect([...model.entities.values()].map((entity) => `${entity.id}: ${Object.keys(entity).join(',')}`)).toEqual([
      'shopper: id,room,name,type,kind,category,c4,boundaries,hasInside,evidence',
      'web: id,room,name,type,kind,category,c4,boundaries,hasInside,evidence',
      'orders: id,room,name,type,kind,category,c4,technology,product,boundaries,hasInside,evidence',
      'db: id,room,name,type,kind,category,c4,technology,product,boundaries,hasInside,evidence',
      'billing: id,room,name,type,kind,category,c4,boundaries,hasInside,evidence',
      'stock: id,room,name,type,kind,category,c4,boundaries,hasInside,evidence',
      'events: id,room,name,type,kind,category,c4,boundaries,hasInside,evidence',
      'audit: id,room,name,type,kind,category,c4,boundaries,hasInside,evidence',
      'handler: id,room,owner,name,type,kind,category,c4,boundaries,hasInside,evidence',
      'repository: id,room,owner,name,type,kind,category,c4,boundaries,hasInside,evidence',
    ]);
    expect(model.relations.map((relation) => `${relation.id} ${relation.from}>${relation.to}`)).toEqual([
      's-w shopper>web',
      'w-o web>orders',
      'o-db orders>db',
      'b-db billing>db',
      'o-b orders>billing',
      'b-s billing>stock',
      's-o stock>orders',
      'o-fan>events orders>events',
      'o-fan>audit orders>audit',
      'w-a web>audit',
      'h-r handler>repository',
    ]);
    expect(model.relations.every((relation) => !('fromShape' in relation) && !('toShape' in relation))).toBe(true);
    expect(model.aliases.size).toBe(0);
  });

  it('is its own shape wherever a part is asked for', () => {
    const model = modelOf(plainStore());
    const orders = partOf(model, 'orders')!;
    expect(orders).toBe(model.entities.get('orders'));
    expect(shapesOf(orders)).toEqual(['orders']);
    expect(shapeOf(orders)).toBe('orders');
    expect(partOf(model, 'sys')).toBeUndefined();
  });
});

describe('a part drawn in more than one view', () => {
  it('is one part, known by the id its drawings share, that says where it is drawn', () => {
    const model = modelOf(storeDrawnThrice());
    expect([...model.entities.keys()]).toEqual(['orders', 'ledger', 'shop', 'billing', 'cart']);
    expect(model.entities.get('orders')).toMatchObject({
      id: 'orders',
      same: 'orders',
      shape: 'orders',
      name: 'Orders',
      type: 'service',
      technology: 'Spring Boot 3',
      product: 'spring boot',
      room: [],
      appearances: [
        { id: 'orders', room: [], boundaries: [] },
        { id: 'orders-billing', room: ['billing'], owner: 'billing', boundaries: [] },
        { id: 'orders-shop', room: ['shop'], owner: 'shop', boundaries: [] },
      ],
    });
    expect(model.entities.get('orders')!.differs).toBeUndefined();
    expect([...model.aliases]).toEqual([
      ['orders', 'orders'],
      ['orders-billing', 'orders'],
      ['orders-shop', 'orders'],
      ['ledger', 'ledger'],
      ['ledger-billing', 'ledger'],
      ['ledger-shop', 'ledger'],
    ]);
    // Each view lists the parts drawn in it, by what they are known by.
    expect(model.rooms.map((view) => view.entities)).toEqual([['orders', 'ledger', 'shop', 'billing'], ['cart', 'orders', 'ledger'], ['orders', 'ledger']]);
    // A part drawn once is untouched by any of it.
    expect(Object.keys(model.entities.get('cart')!)).toEqual(['id', 'room', 'owner', 'name', 'type', 'kind', 'category', 'c4', 'boundaries', 'hasInside', 'evidence']);
  });

  it('is found by any of its drawings, and by what it is known by', () => {
    const model = modelOf(storeDrawnThrice());
    const orders = model.entities.get('orders')!;
    for (const id of ['orders', 'orders-shop', 'orders-billing']) expect(partOf(model, id)).toBe(orders);
    expect(shapesOf(orders)).toEqual(['orders', 'orders-billing', 'orders-shop']);
    expect(shapeOf(orders)).toBe('orders');
  });

  it('keeps one relation for each connector drawn, and counts the pair once', () => {
    const model = modelOf(storeDrawnThrice());
    expect(model.relations.map((relation) => [relation.id, relation.from, relation.to, relation.fromShape, relation.toShape, relation.room])).toEqual([
      ['top-o-l', 'orders', 'ledger', undefined, undefined, []],
      ['shop-o', 'shop', 'orders', undefined, undefined, []],
      ['shop-o-l', 'orders', 'ledger', 'orders-shop', 'ledger-shop', ['shop']],
      ['cart-o', 'cart', 'orders', undefined, 'orders-shop', ['shop']],
      ['billing-o-l', 'orders', 'ledger', 'orders-billing', 'ledger-billing', ['billing']],
    ]);
    expect(connectionsOf(model)).toEqual([
      { from: 'orders', to: 'ledger', relations: ['top-o-l', 'shop-o-l', 'billing-o-l'] },
      { from: 'shop', to: 'orders', relations: ['shop-o'] },
      { from: 'cart', to: 'orders', relations: ['cart-o'] },
    ]);
    // Three drawings beside the same neighbour are one dependency, whatever is asked.
    expect(downstreamOf(model, 'orders')).toMatchObject({ ids: ['ledger'], distance: { ledger: 1 }, relations: ['top-o-l', 'shop-o-l', 'billing-o-l'] });
    expect(upstreamOf(model, 'ledger').ids).toEqual(['orders', 'shop', 'cart']);
    expect(sharedBy(model)).toEqual([{ id: 'orders', by: ['shop', 'cart'] }]);
    expect(cyclesOf(model)).toEqual([]);
  });

  it('never merges two connectors that look alike, in two views or in one', () => {
    const twice = storeDrawnThrice();
    const again = { ...twice, edges: [...twice.edges, line('top-o-l-2', 'orders', 'ledger', 'writes')] };
    const model = modelOf(again);
    expect(model.relations.filter((relation) => relation.from === 'orders' && relation.to === 'ledger').map((relation) => relation.id)).toEqual(['top-o-l', 'top-o-l-2', 'shop-o-l', 'billing-o-l']);
    expect(connectionsOf(model)[0]).toEqual({ from: 'orders', to: 'ledger', relations: ['top-o-l', 'top-o-l-2', 'shop-o-l', 'billing-o-l'] });
    // The same in a file where nothing is drawn again.
    const plain = modelOf(file([service('a', 'A'), service('b', 'B')], [edge('1', 'a', 'b'), edge('2', 'a', 'b')]));
    expect(plain.relations.map((relation) => relation.id)).toEqual(['1', '2']);
    expect(connectionsOf(plain)).toEqual([{ from: 'a', to: 'b', relations: ['1', '2'] }]);
  });

  it('reads a line with no arrow as a connection each way, as the walks do', () => {
    const model = modelOf(file([service('a', 'A'), service('b', 'B')], [edge('ab', 'a', 'b', { directed: false })]));
    expect(connectionsOf(model)).toEqual([
      { from: 'a', to: 'b', relations: ['ab'] },
      { from: 'b', to: 'a', relations: ['ab'] },
    ]);
    expect(connectionsOf(model, (relation) => relation.directed)).toEqual([]);
  });

  it('counts a line with no arrow as one connection, though a walk follows it both ways', () => {
    const count = (edges: DraftEdge[]) => connectionCount(modelOf(file([service('a', 'A'), service('b', 'B'), service('c', 'C')], edges)));
    expect(count([edge('ab', 'a', 'b', { directed: false })])).toBe(1);
    expect(count([edge('ab', 'a', 'b', { directed: false }), edge('ba', 'b', 'a', { directed: false })])).toBe(1);
    // An arrow each way is two; a plain line beside an arrow joins nothing the arrow did not.
    expect(count([edge('ab', 'a', 'b'), edge('ba', 'b', 'a')])).toBe(2);
    expect(count([edge('ab', 'a', 'b'), edge('plain', 'b', 'a', { directed: false })])).toBe(1);
    expect(count([edge('ab', 'a', 'b'), edge('ab2', 'a', 'b'), edge('bc', 'b', 'c', { directed: false })])).toBe(2);
    expect(connectionCount(modelOf(storeDrawnThrice()))).toBe(3);
  });

  it('reads a connector between two drawings of one part as joining nothing', () => {
    const base = storeDrawnThrice();
    const model = modelOf({ ...base, nodes: [...base.nodes, shape('orders-too', 'service', 'Orders', { same: 'orders' })], edges: [...base.edges, line('loop', 'orders', 'orders-too')] });
    expect(model.relations.some((relation) => relation.id === 'loop')).toBe(false);
    expect(model.unread).toEqual([{ edge: 'loop', room: [], reason: 'self' }]);
    // Two drawings in one view are still one part there.
    expect(model.rooms[0]!.entities).toEqual(['orders', 'ledger', 'shop', 'billing']);
  });

  it('keeps what it is known by when the drawing it was founded from is deleted', () => {
    const before = modelOf(storeDrawnThrice());
    const model = modelOf(reshaped(storeDrawnThrice(), (node) => (node.id === 'orders' ? null : node)));
    const orders = model.entities.get('orders')!;
    expect(orders).toMatchObject({ id: 'orders', same: 'orders', shape: 'orders-billing', name: 'Orders', room: ['billing'], owner: 'billing' });
    expect(before.entities.get('orders')!.name).toBe(orders.name);
    // `orders` no longer names a shape, and still names the part.
    expect(model.aliases.has('orders')).toBe(false);
    expect(shapesOf(orders)).toEqual(['orders-billing', 'orders-shop']);
    expect(partOf(model, 'orders')).toBe(orders);
    expect(partOf(model, 'orders-shop')).toBe(orders);
    expect(model.relations.map((relation) => [relation.id, relation.from, relation.to, relation.fromShape, relation.toShape])).toEqual([
      ['shop-o-l', 'orders', 'ledger', 'orders-shop', 'ledger-shop'],
      ['cart-o', 'cart', 'orders', undefined, 'orders-shop'],
      ['billing-o-l', 'orders', 'ledger', 'orders-billing', 'ledger-billing'],
    ]);
  });

  it('is still one part when only one drawing is left', () => {
    const model = modelOf(reshaped(storeDrawnThrice(), (node) => (node.id === 'orders' || node.id === 'orders-shop' ? null : node)));
    expect(model.entities.get('orders')).toMatchObject({ same: 'orders', shape: 'orders-billing', appearances: [{ id: 'orders-billing', room: ['billing'], owner: 'billing', boundaries: [] }] });
  });

  it('does not depend on the order of the shapes or of the views', () => {
    const base = storeDrawnThrice();
    const flipped = reshaped({ ...base, nodes: [...base.nodes].reverse() }, (node) => (node.inside ? { ...node, inside: { ...node.inside, nodes: [...node.inside.nodes].reverse() } } : node));
    const [a, b] = [modelOf(base), modelOf(flipped)];
    const facts = (model: ArchModel) => [...model.entities.values()].map((entity) => [entity.id, entity.name, entity.shape, entity.room, entity.appearances]).sort();
    expect(facts(b)).toEqual(facts(a));
    expect([...b.aliases].sort()).toEqual([...a.aliases].sort());
    expect(connectionsOf(b).map((pair) => `${pair.from}>${pair.to}`).sort()).toEqual(connectionsOf(a).map((pair) => `${pair.from}>${pair.to}`).sort());
  });

  it('takes its place from the drawing that has a view inside it, and its name from the drawings that share one', () => {
    const base = storeDrawnThrice({ inShop: { text: 'Order desk', ownName: true }, inBilling: { inside: room([shape('rules', 'component', 'Rules')]), description: 'Takes orders' }, orders: { description: 'Top-level words' } });
    const orders = modelOf(base).entities.get('orders')!;
    expect(orders).toMatchObject({ shape: 'orders-billing', room: ['billing'], owner: 'billing', name: 'Orders', description: 'Takes orders', hasInside: true });
    expect(orders.differs).toBeUndefined();
    // A drawing that keeps its own words never decides the name, even when it stands for the part.
    const own = modelOf(storeDrawnThrice({ orders: { text: 'Front desk', ownName: true } })).entities.get('orders')!;
    expect(own).toMatchObject({ shape: 'orders', name: 'Orders' });
  });

  it('cites what any drawing cites, each entry once and none merged', () => {
    const api = seen('src/orders.ts', { symbol: 'OrdersApi' });
    const model = modelOf(storeDrawnThrice({ orders: { evidence: [api] }, inShop: { evidence: [{ ...api }, seen('src/orders.ts', { symbol: 'OrdersApi', line: 12 })] }, inBilling: { evidence: [seen('src/billing.ts')] } }));
    expect(model.entities.get('orders')!.evidence).toEqual([api, seen('src/billing.ts'), seen('src/orders.ts', { symbol: 'OrdersApi', line: 12 })]);
    expect(model.entities.get('orders')!.evidence[0]).toBe(api);
  });

  it('says where drawings disagree, takes the stand-in at its word and throws nothing', () => {
    const model = modelOf(storeDrawnThrice({ inShop: { text: 'Order service', technology: 'Kotlin' }, inBilling: { type: 'queue' } }));
    const orders = model.entities.get('orders')!;
    expect(orders.differs).toEqual(['type', 'text', 'technology']);
    expect(orders).toMatchObject({ shape: 'orders', name: 'Orders', type: 'service', technology: 'Spring Boot 3' });
    expect(model.entities.size).toBe(5);
  });

  it('is inside a boundary when any of its drawings is', () => {
    const base = storeDrawnThrice();
    const bounded = reshaped(base, (node) => (node.id === 'orders-shop' ? { ...node, parentId: 'core' } : node.id === 'shop' ? { ...node, inside: { ...node.inside!, nodes: [...node.inside!.nodes, shape('core', 'group', 'Core')] } } : node));
    const model = modelOf(bounded);
    expect(model.entities.get('orders')!.boundaries).toEqual([]);
    expect(membersOf(model, 'core')).toEqual(['orders']);
    // The connector is drawn across the boundary in that view, and only there.
    expect(crossingsOf(model, 'core').map((relation) => relation.id)).toEqual(['shop-o-l', 'cart-o']);
  });

  it('never lets two parts share an id when a group is left naming a shape that is not in it', () => {
    // `orders` was made a part of its own and the other two still point at it; `s_orders-billing`
    // is taken by a shape, so the id the group goes by here steps past it.
    const stray = titled('Store', [
      shape('orders', 'service', 'Front desk'),
      shape('s_orders-billing', 'service', 'Unrelated'),
      shape('shop', 'service', 'Shop', { inside: room([shape('orders-shop', 'service', 'Orders', { same: 'orders' })]) }),
      shape('billing', 'service', 'Billing', { inside: room([shape('orders-billing', 'service', 'Orders', { same: 'orders' })]) }),
    ]);
    const model = modelOf(stray);
    expect([...model.entities.keys()]).toEqual(['orders', 's_orders-billing', 'shop', 'billing', 's_orders-billing_2']);
    expect(model.entities.get('orders')).toMatchObject({ name: 'Front desk' });
    expect(model.entities.get('orders')!.same).toBeUndefined();
    expect(model.entities.get('s_orders-billing_2')).toMatchObject({ same: 'orders', name: 'Orders', shape: 'orders-billing' });
    expect(partOf(model, 'orders')!.name).toBe('Front desk');
    expect(partOf(model, 'orders-shop')!.id).toBe('s_orders-billing_2');
  });

  it('goes by the id the repair will give such a group, so what is said of it survives the repair', () => {
    const stray = titled('Store', [shape('orders', 'service', 'Front desk'), shape('shop', 'service', 'Shop', { inside: room([shape('orders-shop', 'service', 'Orders', { same: 'orders' }), shape('orders-too', 'service', 'Orders', { same: 'orders', x: 400 })]) })]);
    const before = modelOf(stray);
    // An edit to one of its drawings settles the group (`settleSame`); here, one is given a technology.
    const edited = reshaped(stray, (node) => (node.id === 'orders-too' ? { ...node, technology: 'Kotlin' } : node));
    const repaired = settleSame(stray, edited).file;
    const after = modelOf(repaired);
    expect([...before.entities.keys()]).toContain('s_orders-shop');
    expect(after.entities.get('s_orders-shop')).toMatchObject({ same: 's_orders-shop', technology: 'Kotlin' });
  });
});
