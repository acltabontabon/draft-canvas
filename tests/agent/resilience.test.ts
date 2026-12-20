import { describe, expect, it } from 'vitest';
import { capabilities } from '../../src/agent/capabilities';
import { compose } from '../../src/agent/compile';
import { validateToolInput } from '../../src/agent/contract';
import { AgentError } from '../../src/agent/errors';
import { applyUpdate } from '../../src/agent/patch';
import { readDiagram } from '../../src/agent/read';
import { deserializeDocument } from '../../src/export/project';
import type { DraftDocument, DraftEdge, DraftNode } from '../../src/document/types';
import { planStandIn, refused, standInChoices } from '../../src/resilience/plan';

/*
 * An agent says what stands in for what with the fields a person sets by hand, composes a replica,
 * a standby or a peer through the planner the editor's own gesture runs, and reads back what the
 * diagram says and no more. Nothing here may be inferred from a role word, a product or a place.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = Record<string, any>;

function build(raw: Record<string, unknown>): DraftDocument {
  const parsed = deserializeDocument(compose({ title: 'Shop', ...raw }, 'd_resilience01').text);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.document;
}

/** A checkout service writing to one database: the diagram the acceptance journey starts from. */
const shop = (extra: Record<string, unknown> = {}) =>
  build({
    nodes: [
      { id: 'shopper', type: 'person', label: 'Shopper' },
      { id: 'checkout', type: 'service', label: 'Checkout' },
      { id: 'orders-db', type: 'database', label: 'Orders DB' },
    ],
    relationships: [
      { id: 'buys', from: 'shopper', to: 'checkout', label: 'Buys' },
      { id: 'writes', from: 'checkout', to: 'orders-db', label: 'Writes orders', semantic: 'writes' },
    ],
    ...extra,
  });

const request = (ops: unknown) => ({ requestId: 'r', diagramId: 'd', expectedRevision: 'f:1', ops });

/** A call as the app runs it: the schema first, then the engine. */
function update(file: DraftDocument, ops: unknown[]): DraftDocument {
  validateToolInput('update_diagram', request(ops), { deferUpdateSet: true });
  return applyUpdate(file, [], ops, undefined).file;
}

function refusal(run: () => unknown): AgentError {
  try {
    run();
  } catch (error) {
    if (error instanceof AgentError) return error;
    throw error;
  }
  throw new Error('expected a refusal');
}

const read = (file: DraftDocument, args: Record<string, unknown> = {}) => readDiagram(file, args, 'f:1', 'd') as unknown as Loose;
const element = (file: DraftDocument, id: string) => read(file).elements.find((item: Loose) => item.id === id) as Loose;
const node = (file: DraftDocument, id: string) => file.nodes.find((item) => item.id === id) as DraftNode;
const edgesBetween = (file: DraftDocument, from: string, to: string) => file.edges.filter((edge) => edge.source === from && edge.target === to);

/** What a drawn shape or connector says, without the ids a planner mints for itself. */
const said = (item: DraftNode) => ({ type: item.type, text: item.text, x: item.x, y: item.y, width: item.width, height: item.height, parentId: item.parentId, standsAs: item.standsAs, succession: item.succession, successionOrder: item.successionOrder, failureDomain: item.failureDomain });
const drawn = (edge: DraftEdge) => ({ source: edge.source, target: edge.target, kind: edge.kind, semantic: edge.semantic, replicationMode: edge.replicationMode, condition: edge.condition });

describe('the fields an agent sets and reads back', () => {
  it('creates a diagram that says who holds the work, who may take over and what fails together', () => {
    const file = build({
      groups: [
        { id: 'zone-a', label: 'Zone A', failureDomain: 'zone' },
        { id: 'zone-b', label: 'Zone B', failureDomain: 'zone' },
      ],
      nodes: [
        { id: 'checkout', type: 'service', label: 'Checkout' },
        { id: 'db', type: 'database', label: 'Orders DB', group: 'zone-a', standsAs: 'primary', standsWith: 'orders', succession: 'holds', durability: 'durable', recovery: 'RPO 5 min' },
        { id: 'db-b', type: 'database', label: 'Orders DB', group: 'zone-b', standsAs: 'standby', standsWith: 'orders', succession: 'candidate', successionOrder: 1 },
      ],
      relationships: [
        { id: 'writes', from: 'checkout', to: 'db', semantic: 'writes' },
        { id: 'copy', from: 'db', to: 'db-b', semantic: 'replicates', replicationMode: 'async' },
        { id: 'reserve', from: 'checkout', to: 'db-b', semantic: 'writes', kind: 'failover' },
      ],
    });
    const view = read(file);

    expect(view.elements.find((item: Loose) => item.id === 'db')).toMatchObject({ standsAs: 'primary', succession: 'holds', durability: 'durable', recovery: 'RPO 5 min' });
    expect(view.elements.find((item: Loose) => item.id === 'db-b')).toMatchObject({ standsAs: 'standby', succession: 'candidate', successionOrder: 1 });
    // One set: the two carry the same name for it, whatever the app stored it as.
    expect(element(file, 'db').standsWith).toBe(element(file, 'db-b').standsWith);
    expect(view.groups.map((group: Loose) => group.failureDomain)).toEqual(['zone', 'zone']);
    expect(view.relationships.find((item: Loose) => item.id === 'copy').replicationMode).toBe('async');
    expect(view.relationships.find((item: Loose) => item.id === 'reserve').kind).toBe('failover');
  });

  it('sets and clears each of them on what is already drawn', () => {
    let file = shop();
    file = update(file, [
      { op: 'add', nodes: [{ id: 'orders-db-2', type: 'database', label: 'Orders DB' }], relationships: [{ id: 'copy', from: 'orders-db', to: 'orders-db-2', semantic: 'replicates' }] },
      { op: 'update', id: 'orders-db', set: { standsAs: 'leader', standsWith: 'orders', succession: 'holds' } },
      { op: 'update', id: 'orders-db-2', set: { standsAs: 'follower', standsWith: 'orders', succession: 'never' } },
      { op: 'update', id: 'copy', set: { replicationMode: 'sync' } },
    ]);
    expect(element(file, 'orders-db')).toMatchObject({ standsAs: 'leader', succession: 'holds' });
    expect(element(file, 'orders-db-2')).toMatchObject({ standsAs: 'follower', succession: 'never' });
    expect(read(file).relationships.find((item: Loose) => item.id === 'copy').replicationMode).toBe('sync');

    file = update(file, [
      { op: 'update', id: 'orders-db-2', set: { standsWith: null } },
      { op: 'update', id: 'copy', set: { replicationMode: null } },
    ]);
    // Out of the set, it has no place in one: the label stays, since it is only a label.
    expect(element(file, 'orders-db-2')).toMatchObject({ standsAs: 'follower' });
    expect(element(file, 'orders-db-2').standsWith).toBeUndefined();
    expect(element(file, 'orders-db-2').succession).toBeUndefined();
    expect(read(file).relationships.find((item: Loose) => item.id === 'copy').replicationMode).toBeUndefined();
  });

  it('never reads a place in a set from a role word', () => {
    const file = update(shop(), [{ op: 'update', id: 'orders-db', set: { standsAs: 'primary' } }]);
    expect(node(file, 'orders-db').standsAs).toBe('primary');
    expect(node(file, 'orders-db').standsWith).toBeUndefined();
    expect(node(file, 'orders-db').succession).toBeUndefined();
  });

  it('refuses a place in a set for something that is in none', () => {
    const error = refusal(() => update(shop(), [{ op: 'update', id: 'orders-db', set: { succession: 'holds' } }]));
    expect(error.code).toBe('INVALID_INPUT');
    expect(JSON.stringify(error.details ?? error.message)).toMatch(/standsWith/);
  });

  it('keeps a failure domain to boundaries and a replication mode to connectors that copy', () => {
    expect(refusal(() => update(shop(), [{ op: 'update', id: 'orders-db', set: { failureDomain: 'zone' } }])).message).toMatch(/not a field of an element/);
    // A mode on a call is refused with the reason, never silently stored or dropped.
    expect(refusal(() => update(shop(), [{ op: 'update', id: 'writes', set: { replicationMode: 'sync' } }])).message).toMatch(/belongs to a relationship that copies data/);
  });
});

describe('standIn: the editor\'s own composition, asked for by an agent', () => {
  it('draws exactly what the same request draws in the editor', () => {
    const file = shop();
    const where = standInChoices(file, ['orders-db'])[0]!.where;
    const plan = planStandIn(file, { of: ['orders-db'], as: 'standby', where, ids: { nodes: ['orders-db-standby'] } });
    if (refused(plan)) throw new Error(plan.why);

    const after = update(file, [{ op: 'standIn', for: 'orders-db', as: 'standby', id: 'orders-db-standby' }]);

    expect(after.nodes.map(said)).toEqual(plan.document.nodes.map(said));
    expect(after.edges.map(drawn)).toEqual(plan.document.edges.map(drawn));
    // The two are one set, whatever each run named it.
    expect(node(after, 'orders-db').standsWith).toBe(node(after, 'orders-db-standby').standsWith);
  });

  it('a standby stands in one set with what holds the work, and is next in line', () => {
    const after = update(shop(), [{ op: 'standIn', for: 'orders-db', as: 'standby', id: 'standby' }]);
    expect(node(after, 'orders-db')).toMatchObject({ standsAs: 'primary', succession: 'holds' });
    expect(node(after, 'standby')).toMatchObject({ type: 'database', text: 'Orders DB', standsAs: 'standby', succession: 'candidate' });
    expect(node(after, 'standby').standsWith).toBe(node(after, 'orders-db').standsWith);
    // It keeps state, so a copy is drawn; whether a write waits for it is not said.
    const copy = edgesBetween(after, 'orders-db', 'standby');
    expect(copy).toHaveLength(1);
    expect(copy[0]!.replicationMode).toBeUndefined();
    // Nobody said checkout reaches it.
    expect(edgesBetween(after, 'checkout', 'standby')).toEqual([]);
  });

  it('a replica is a copy and nothing more, unless it is said to take over', () => {
    const plain = update(shop(), [{ op: 'standIn', for: 'orders-db', as: 'replica', id: 'replica', replication: 'async' }]);
    expect(node(plain, 'replica')).toMatchObject({ standsAs: 'replica' });
    expect(node(plain, 'replica').standsWith).toBeUndefined();
    expect(node(plain, 'replica').succession).toBeUndefined();
    expect(node(plain, 'orders-db').standsWith).toBeUndefined();
    expect(node(plain, 'orders-db').succession).toBeUndefined();
    expect(edgesBetween(plain, 'orders-db', 'replica').map((edge) => edge.replicationMode)).toEqual(['async']);
    expect(edgesBetween(plain, 'checkout', 'replica')).toEqual([]);

    const promotable = update(shop(), [{ op: 'standIn', for: 'orders-db', as: 'replica', id: 'replica', takesOver: true }]);
    expect(node(promotable, 'orders-db').succession).toBe('holds');
    expect(node(promotable, 'replica').succession).toBe('candidate');
    expect(node(promotable, 'replica').standsWith).toBe(node(promotable, 'orders-db').standsWith);
  });

  it('a peer holds the same work, with nothing copied and no path assumed', () => {
    const after = update(shop(), [{ op: 'standIn', for: 'checkout', as: 'peer', id: 'checkout-2' }]);
    expect(node(after, 'checkout').succession).toBe('holds');
    expect(node(after, 'checkout-2')).toMatchObject({ type: 'service', succession: 'holds' });
    expect(edgesBetween(after, 'checkout', 'checkout-2')).toEqual([]);
    expect(edgesBetween(after, 'shopper', 'checkout-2')).toEqual([]);

    const reached = update(shop(), [{ op: 'standIn', for: 'checkout', as: 'peer', id: 'checkout-2', pathsFrom: ['shopper'] }]);
    expect(edgesBetween(reached, 'shopper', 'checkout-2')).toHaveLength(1);
    expect(edgesBetween(reached, 'shopper', 'checkout-2')[0]!.kind).not.toBe('failover');
  });

  it('draws a path held in reserve only from the callers named', () => {
    const after = update(shop(), [{ op: 'standIn', for: 'orders-db', as: 'standby', id: 'standby', pathsFrom: ['checkout'] }]);
    expect(edgesBetween(after, 'checkout', 'standby').map((edge) => edge.kind)).toEqual(['failover']);
  });

  it('makes a failure domain for it when asked, and wraps its source in one of the same sort', () => {
    const after = update(shop(), [{ op: 'standIn', for: 'orders-db', as: 'standby', id: 'standby', in: 'new' }]);
    const domains = after.nodes.filter((item) => item.type === 'group' && item.failureDomain);
    expect(domains.map((item) => item.failureDomain)).toEqual(['zone', 'zone']);
    expect(node(after, 'standby').parentId).not.toBe(node(after, 'orders-db').parentId);
    expect(domains.map((item) => item.id).sort()).toEqual([node(after, 'orders-db').parentId, node(after, 'standby').parentId].sort());
    // Nothing unrelated moved.
    const before = shop();
    for (const id of ['shopper', 'checkout']) expect({ x: node(after, id).x, y: node(after, id).y }).toEqual({ x: node(before, id).x, y: node(before, id).y });
  });

  it('puts it in a boundary that is named', () => {
    const file = build({
      groups: [
        { id: 'zone-a', label: 'Zone A', failureDomain: 'zone' },
        { id: 'zone-b', label: 'Zone B', failureDomain: 'zone' },
      ],
      nodes: [
        { id: 'db', type: 'database', label: 'Orders DB', group: 'zone-a' },
        { id: 'cache', type: 'database', label: 'Cache', group: 'zone-b' },
      ],
      relationships: [],
    });
    const after = update(file, [{ op: 'standIn', for: 'db', as: 'standby', id: 'db-b', in: 'zone-b' }]);
    expect(node(after, 'db-b').parentId).toBe('zone-b');
    expect({ x: node(after, 'cache').x, y: node(after, 'cache').y }).toEqual({ x: node(file, 'cache').x, y: node(file, 'cache').y });
  });

  it('left to the drawing, moves on from a place with no room to the next it offers, as the editor does', () => {
    const file = build({
      groups: [
        { id: 'zone-a', label: 'Zone A', failureDomain: 'zone' },
        { id: 'zone-b', label: 'Zone B', failureDomain: 'zone' },
      ],
      nodes: [
        { id: 'db', type: 'database', label: 'Orders DB', group: 'zone-a' },
        { id: 'cache', type: 'database', label: 'Cache', group: 'zone-b' },
      ],
      relationships: [],
    });
    // Zone B, offered first, is locked full: the agent was refused where the editor offered a new zone.
    const locked = { ...file, nodes: file.nodes.map((item) => (item.id === 'zone-b' ? { ...item, held: true as const } : item)) };
    const [first, second] = standInChoices(locked, ['db']);
    expect(refused(planStandIn(locked, { of: ['db'], as: 'standby', where: first!.where }))).toBe(true);
    const plan = planStandIn(locked, { of: ['db'], as: 'standby', where: second!.where, ids: { nodes: ['db-b'] } });
    if (refused(plan)) throw new Error(plan.why);
    const after = update(locked, [{ op: 'standIn', for: 'db', as: 'standby', id: 'db-b' }]);
    // The same drawing but for the id the planner minted for the new zone.
    const placed = (item: DraftNode) => ({ ...said(item), parentId: item.parentId === 'zone-a' || item.parentId === 'zone-b' ? item.parentId : item.parentId && 'new' });
    expect(after.nodes.map(placed)).toEqual(plan.document.nodes.map(placed));
    expect(node(after, 'db-b').parentId).not.toMatch(/^zone-/);
    // A place that is named is still refused where it has no room.
    expect(refusal(() => update(locked, [{ op: 'standIn', for: 'db', as: 'standby', id: 'db-b', in: 'zone-b' }])).code).toBe('LAYOUT_CONSTRAINED');
  });

  it('takes the same new ids an add does', () => {
    for (const id of ['1st', 'has space', ['ok', 'x'.repeat(70)]]) {
      const ops = [{ op: 'standIn', for: Array.isArray(id) ? ['checkout', 'orders-db'] : 'orders-db', as: 'standby', id }];
      expect(refusal(() => applyUpdate(shop(), [], ops, undefined)).code, JSON.stringify(id)).toBe('INVALID_INPUT');
      expect(() => validateToolInput('update_diagram', request(ops), { deferUpdateSet: true }), JSON.stringify(id)).toThrow();
    }
  });

  it('composes several as one block', () => {
    const after = update(shop(), [{ op: 'standIn', for: ['checkout', 'orders-db'], as: 'standby', id: ['checkout-b', 'orders-db-b'] }]);
    const before = shop();
    const offset = (from: string, to: string) => ({ dx: node(after, to).x - node(after, from).x, dy: node(after, to).y - node(after, from).y });
    expect(offset('checkout', 'checkout-b')).toEqual(offset('orders-db', 'orders-db-b'));
    expect(node(after, 'checkout-b').standsWith).not.toBe(node(after, 'orders-db-b').standsWith);
    expect(after.nodes).toHaveLength(before.nodes.length + 2);
  });

  it('says what is wrong and changes nothing', () => {
    const cases: [Record<string, unknown>, RegExp][] = [
      [{ op: 'standIn', for: 'shopper', as: 'standby' }, /cannot have a standby/],
      [{ op: 'standIn', for: 'checkout', as: 'replica' }, /cannot have a replica/],
      [{ op: 'standIn', for: 'nobody', as: 'peer' }, /no element "nobody"/],
      [{ op: 'standIn', for: 'orders-db', as: 'standby', in: 'nowhere' }, /no group "nowhere"/],
      [{ op: 'standIn', for: 'orders-db', as: 'standby', id: 'checkout' }, /already used/],
      [{ op: 'standIn', for: 'orders-db', as: 'standby', pathsFrom: ['shopper'] }, /has no relationship into/],
      [{ op: 'standIn', for: 'orders-db', as: 'standby', takesOver: true }, /a replica only/],
    ];
    for (const [op, message] of cases) {
      const error = refusal(() => update(shop(), [op]));
      expect([error.message, ...((error.details?.problems as { message: string }[] | undefined) ?? []).map((problem) => problem.message)].join('\n'), JSON.stringify(op)).toMatch(message);
    }
    expect(refusal(() => update(shop(), [{ op: 'standIn', for: 'orders-db' }])).code).toBe('INVALID_INPUT');
    expect(refusal(() => update(shop(), [{ op: 'standIn', for: 'orders-db', as: 'mirror' }])).code).toBe('INVALID_INPUT');
  });
});

describe('reading what the diagram says of it', () => {
  const zoned = () =>
    update(shop(), [
      { op: 'standIn', for: 'orders-db', as: 'standby', id: 'standby', in: 'new', pathsFrom: ['checkout'] },
      { op: 'standIn', for: 'orders-db', as: 'replica', id: 'reports', replication: 'async' },
    ]);

  it('is absent unless asked for', () => {
    expect(read(zoned()).resilience).toBeUndefined();
  });

  it('lists sets, failure domains, paths held in reserve and copies, with what is not said', () => {
    const file = zoned();
    const { resilience } = read(file, { include: ['resilience'] });

    expect(resilience.basis).toMatch(/Only what the diagram says/);
    expect(resilience.sets).toHaveLength(1);
    const set = (resilience.sets as Loose[])[0]!;
    expect(set.members.map((member: Loose) => [member.id, member.standsAs, member.succession])).toEqual([
      ['orders-db', 'primary', 'holds'],
      ['standby', 'standby', 'candidate'],
    ]);
    // Each in a zone of its own: nothing they share.
    expect(set.members.map((member: Loose) => member.failureDomains.length)).toEqual([1, 1]);
    expect(set.sharedFailureDomain).toBeUndefined();
    expect(set.notSaid).toBeUndefined();
    // The reporting replica is copied to and stands in no set.
    expect(resilience.sets.flatMap((item: Loose) => item.members.map((member: Loose) => member.id))).not.toContain('reports');
    expect(resilience.failureDomains.map((domain: Loose) => domain.failureDomain)).toEqual(['zone', 'zone']);
    expect(resilience.heldInReserve.map((path: Loose) => [path.from, path.to])).toEqual([['checkout', 'standby']]);
    expect(resilience.copies.map((copy: Loose) => [copy.to, copy.replicationMode]).sort()).toEqual([
      ['reports', 'async'],
      ['standby', 'not said'],
    ]);
  });

  it('says when stand-ins sit in one failure domain, and when nobody said who holds the work', () => {
    const file = build({
      groups: [{ id: 'zone-a', label: 'Zone A', failureDomain: 'zone' }],
      nodes: [
        { id: 'a', type: 'service', label: 'Orders', group: 'zone-a', standsWith: 'orders' },
        { id: 'b', type: 'service', label: 'Orders', group: 'zone-a', standsWith: 'orders' },
      ],
      relationships: [],
    });
    const set = (read(file, { include: ['resilience'] }).resilience.sets as Loose[])[0]!;
    expect(set.sharedFailureDomain).toBe('zone-a');
    expect(set.notSaid).toEqual(['which member holds the work', 'what some members do when one is lost']);
  });

  it('walks an outage with the stand-in, and keeps what lasts apart from service', () => {
    const outage = read(zoned(), { outage: { element: 'orders-db' } }).outage as Loose;
    expect(outage.standsIn.map((item: Loose) => item.id)).toContain('standby');
    expect(outage.affected.map((item: Loose) => item.id)).not.toContain('standby');
    // Service coming back does not settle the copy: mode not said is still a question.
    expect(outage.notes.some((note: Loose) => note.lasts === true)).toBe(true);
    expect(outage.headline).not.toMatch(/recover|fails over|safe/i);
  });

  it('takes several things down at once, a whole failure domain among them', () => {
    const file = zoned();
    const zones = file.nodes.filter((item) => item.type === 'group' && item.failureDomain).map((item) => item.id);
    const outage = read(file, { outage: { elements: zones } }).outage as Loose;
    expect(outage.down).toHaveLength(2);
    // Both zones lost: nothing is left to stand in.
    expect((outage.standsIn ?? []).map((item: Loose) => item.id)).not.toContain('standby');

    expect(refusal(() => read(file, { outage: { elements: ['nobody'] } })).message).toMatch(/"nobody" is not an element or group/);
    expect(refusal(() => read(file, { outage: { elements: zones, element: 'orders-db' } })).message).toMatch(/one of them/);
  });
});

describe('a set drawn across views', () => {
  /** The standby is drawn inside the DR site, another view: nothing in the top view reaches it. */
  const split = () =>
    build({
      nodes: [
        { id: 'checkout', type: 'service', label: 'Checkout' },
        { id: 'db', type: 'database', label: 'Orders DB', standsAs: 'primary', standsWith: 'orders', succession: 'holds' },
        { id: 'dr', type: 'system', label: 'DR site', inside: { nodes: [{ id: 'db-dr', type: 'database', label: 'Orders DB (DR)', standsAs: 'standby', standsWith: 'orders', succession: 'candidate' }] } },
      ],
      relationships: [
        { id: 'writes', from: 'checkout', to: 'db', semantic: 'writes' },
        { id: 'uses', from: 'checkout', to: 'dr', semantic: 'calls' },
      ],
    });

  it('names the members it did not read, and settles nothing about them', () => {
    const outage = read(split(), { outage: { element: 'db' } }).outage as Loose;
    expect(outage.partial).toBe(true);
    expect(outage.notRead).toEqual([{ of: 'db', kind: 'standsWith', ids: ['db-dr'], view: { inside: ['dr'] } }]);
    expect(outage.headline).toMatch(/Orders DB \(DR\), drawn in the view inside DR site, stands with Orders DB and is not read here\.$/);
    // Neither a recovery nor its absence: nothing stands in here, and nothing says nothing does.
    expect(outage.standsIn ?? []).toEqual([]);
    expect(outage.notes.map((note: Loose) => note.text).join(' ')).not.toMatch(/so nothing does|takes over from Orders DB\./);
    expect(outage.notes.some((note: Loose) => /This reading is of one view/.test(note.text))).toBe(true);
  });

  it('lists them with their view when asked what stands in for what', () => {
    const set = (read(split(), { include: ['resilience'] }).resilience.sets as Loose[])[0]!;
    expect(set.members.map((member: Loose) => member.id)).toEqual(['db']);
    expect(set.inOtherViews).toEqual([{ id: 'db-dr', view: { inside: ['dr'] } }]);
  });

  it('says nothing of other views where everything it stands with is in this one', () => {
    const file = update(shop(), [{ op: 'standIn', for: 'orders-db', as: 'standby', id: 'standby' }]);
    const outage = read(file, { outage: { element: 'orders-db' } }).outage as Loose;
    expect(outage.partial).toBeUndefined();
    expect(outage.notRead).toBeUndefined();
  });
});

describe('a step presented as an outage', () => {
  const told = () =>
    update(shop(), [
      { op: 'standIn', for: 'orders-db', as: 'standby', id: 'standby', pathsFrom: ['checkout'] },
      { op: 'add', flows: [{ id: 'order', title: 'Place an order', steps: ['buys', { relationship: 'writes', caption: 'The primary is lost.', down: ['orders-db'] }] }] },
    ]);
  const stepsOf = (file: DraftDocument) => (read(file).flows as Loose[])[0]!.steps as Loose[];

  it('is set on a new flow, read back, replaced and cleared', () => {
    const file = told();
    expect(file.flows[0]!.steps[1]!.down).toEqual(['orders-db']);
    expect(stepsOf(file)[1]).toMatchObject({ relationship: 'writes', down: ['orders-db'] });
    // Nothing about the diagram says anything is down: the scenario is the step's.
    expect(node(file, 'orders-db')).not.toHaveProperty('down');

    const both = update(file, [{ op: 'update', id: 'order', set: { steps: ['buys', { relationship: 'writes', down: ['orders-db', 'standby'] }] } }]);
    expect(both.flows[0]!.steps[1]!.down).toEqual(['orders-db', 'standby']);
    const none = update(both, [{ op: 'update', id: 'order', set: { steps: ['buys', { relationship: 'writes', down: null }] } }]);
    expect(none.flows[0]!.steps[1]!.down).toBeUndefined();
    // Sent back as read, a flow keeps what its step takes down.
    const again = update(file, [{ op: 'update', id: 'order', set: { steps: stepsOf(file) } }]);
    expect(again.flows[0]!.steps[1]!.down).toEqual(['orders-db']);
  });

  it('goes with the shape it names when that is removed', () => {
    const file = update(told(), [{ op: 'remove', ids: ['orders-db'], cascade: true }]);
    expect(file.flows.flatMap((flow) => flow.steps).some((step) => step.down)).toBe(false);
  });

  it('names only what is in the view, and says what is not', () => {
    const error = refusal(() => update(told(), [{ op: 'update', id: 'order', set: { steps: ['buys', { relationship: 'writes', down: ['nobody'] }] } }]));
    expect([error.message, ...((error.details?.problems as { message: string }[] | undefined) ?? []).map((problem) => problem.message)].join('\n')).toMatch(/no element or group "nobody" in this view/);
  });

  it('takes down only what the Flows panel offers: something that runs, or a Boundary holding one', () => {
    // A person is not something that runs, so the editor never offers to take one down.
    const error = refusal(() => update(told(), [{ op: 'update', id: 'order', set: { steps: ['buys', { relationship: 'writes', down: ['shopper'] }] } }]));
    expect([error.message, ...((error.details?.problems as { message: string }[] | undefined) ?? []).map((problem) => problem.message)].join('\n')).toMatch(/"shopper" can't be taken down/);
    // A new flow is held to it once placed: what cannot be down is left out, and said.
    const result = applyUpdate(shop(), [], [{ op: 'add', flows: [{ id: 'order', title: 'Place an order', steps: [{ relationship: 'buys', down: ['shopper'] }, { relationship: 'writes', down: ['orders-db', 'shopper'] }] }] }], undefined);
    const [plain, kept] = result.file.flows[0]!.steps;
    expect(kept!.down).toEqual(['orders-db']);
    expect(plain).not.toHaveProperty('down');
    expect(result.advisories.filter((line) => line.includes('does not take "shopper" down'))).toHaveLength(2);
    // The same on a create.
    const created = compose({ title: 'Shop', nodes: [{ id: 'shopper', type: 'person', label: 'Shopper' }, { id: 'checkout', type: 'service', label: 'Checkout' }], relationships: [{ id: 'buys', from: 'shopper', to: 'checkout', label: 'Buys' }], flows: [{ id: 'f', title: 'Buy', steps: [{ relationship: 'buys', down: ['shopper', 'checkout'] }] }] }, 'd_resilience02');
    const parsed = deserializeDocument(created.text);
    if (!parsed.ok) throw new Error(parsed.error);
    expect(parsed.document.flows[0]!.steps[0]!.down).toEqual(['checkout']);
  });
});

describe('what an agent is told', () => {
  it('explains the fields, the op and the limits in one topic', () => {
    const topic = (capabilities({ topics: ['resilience'] }) as Loose).resilience as Record<string, string>;
    expect(Object.keys(topic)).toEqual(['rule', 'standIn', 'fields', 'read', 'outage', 'scenario', 'limits']);
    expect(topic.rule).toMatch(/A role is a label, never a behaviour/);
    expect(topic.rule).toMatch(/Do not invent zones/);
    expect(topic.limits).toMatch(/one view/);
    // Never a promise the drawing cannot keep.
    expect(JSON.stringify(topic)).not.toMatch(/guarantees availability|highly available|will fail over/i);
  });
});
