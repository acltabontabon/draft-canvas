import { describe, expect, it } from 'vitest';
import { createDocument, createEdge, createNode } from '../../src/document/factory';
import { reinferIfEligible } from '../../src/document/reinfer';
import { STANDING_FIELDS } from '../../src/document/standing';
import type { DraftDocument, DraftNode } from '../../src/document/types';
import { parseDocument } from '../../src/document/validate';
import { serializeDocument } from '../../src/export/project';
import { callersOf, canStandIn, planAnotherDomain, planStandIn, refused, standInChoices, usualStandIn, type StandInPlan, type StandInRequest } from '../../src/resilience/plan';

const shape = (id: string, type: DraftNode['type'], x: number, y: number, extra: Partial<DraftNode> = {}): DraftNode => ({ ...createNode({ id, type, text: id, x, y }), ...extra });
const file = (nodes: DraftNode[], edges: DraftDocument['edges'] = []): DraftDocument => ({ ...createDocument('Plan'), nodes, edges });

/** Checkout writes to Orders DB, both in Zone A; Zone B stands empty beside it. */
function zoned(): DraftDocument {
  return file(
    [
      shape('za', 'group', 0, 0, { text: 'Zone A', width: 420, height: 330, failureDomain: 'zone', boundaryPreset: 'deployment' }),
      shape('zb', 'group', 500, 0, { text: 'Zone B', width: 420, height: 330, failureDomain: 'zone', boundaryPreset: 'deployment' }),
      shape('app', 'service', 60, 80, { text: 'Checkout', parentId: 'za' }),
      shape('db', 'database', 80, 190, { text: 'Orders DB', parentId: 'za', databaseKind: 'sql', technology: 'PostgreSQL', accent: 'teal' }),
    ],
    [createEdge({ id: 'write', source: 'app', target: 'db', semantic: 'writes' })],
  );
}

const plain = (): DraftDocument => file([shape('app', 'service', 0, 0, { text: 'Checkout' }), shape('db', 'database', 0, 200, { text: 'Orders DB' })], [createEdge({ id: 'write', source: 'app', target: 'db', semantic: 'writes' })]);

function plan(doc: DraftDocument, request: StandInRequest): StandInPlan {
  const result = planStandIn(doc, request);
  if (refused(result)) throw new Error(result.why);
  return result;
}

const node = (doc: DraftDocument, id: string) => doc.nodes.find((entry) => entry.id === id)!;
const overlaps = (a: DraftNode, b: DraftNode) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

describe('each action creates what it says, and nothing it does not', () => {
  it('a replica is a copy: labelled, copied to, in no set and next in line for nothing', () => {
    const made = plan(plain(), { of: ['db'], as: 'replica', where: { kind: 'beside' } });
    const copy = node(made.document, made.nodes[0]!);
    expect(copy).toMatchObject({ type: 'database', text: 'Orders DB', standsAs: 'replica' });
    expect(copy.standsWith).toBeUndefined();
    expect(copy.succession).toBeUndefined();
    // The source is said nothing of: replication alone makes it neither a primary nor a holder.
    for (const field of STANDING_FIELDS) expect(node(made.document, 'db')[field]).toBeUndefined();
    const copying = made.document.edges.find((edge) => edge.id === made.edges[0])!;
    expect(copying).toMatchObject({ source: 'db', target: copy.id, semantic: 'replicates', semanticsOrigin: 'explicit' });
    // Whether a write waits for the copy is not assumed either way.
    expect(copying.replicationMode).toBeUndefined();
    expect(copying.async).toBeFalsy();
    expect(made.edges).toHaveLength(1);
  });

  it('a replica takes over only when that is asked for', () => {
    const made = plan(plain(), { of: ['db'], as: 'replica', where: { kind: 'beside' }, canTakeOver: true, replication: 'async' });
    const copy = node(made.document, made.nodes[0]!);
    expect(copy).toMatchObject({ standsAs: 'replica', succession: 'candidate' });
    expect(node(made.document, 'db')).toMatchObject({ standsAs: 'primary', succession: 'holds', standsWith: copy.standsWith });
    expect(made.document.edges.find((edge) => edge.id === made.edges[0])!.replicationMode).toBe('async');
  });

  it('a standby is next in line for what holds the work, and no caller is assumed to reach it', () => {
    const made = plan(plain(), { of: ['db'], as: 'standby', where: { kind: 'beside' } });
    const standby = node(made.document, made.nodes[0]!);
    expect(standby).toMatchObject({ standsAs: 'standby', succession: 'candidate' });
    expect(standby.successionOrder).toBeUndefined();
    expect(node(made.document, 'db')).toMatchObject({ standsAs: 'primary', succession: 'holds', standsWith: standby.standsWith });
    // Something that keeps state is copied to, with the mode unsaid; nothing is drawn from Checkout.
    expect(made.document.edges.filter((edge) => made.edges.includes(edge.id)).map((edge) => [edge.source, edge.semantic, edge.kind])).toEqual([['db', 'replicates', undefined]]);
  });

  it('a standby of a service copies nothing, and draws the path only when asked', () => {
    const without = plan(plain(), { of: ['app'], as: 'standby', where: { kind: 'beside' } });
    expect(without.edges).toEqual([]);
    expect(node(without.document, 'app')).toMatchObject({ standsAs: 'active', succession: 'holds' });
    const doc = file([shape('gw', 'service', 0, 0, { serviceKind: 'gateway' }), shape('app', 'service', 300, 0)], [createEdge({ id: 'use', source: 'gw', target: 'app', semantic: 'calls' })]);
    const withPath = plan(doc, { of: ['app'], as: 'standby', where: { kind: 'beside' }, pathsFrom: ['gw'] });
    const path = withPath.document.edges.find((edge) => edge.id === withPath.edges[0])!;
    expect(path).toMatchObject({ source: 'gw', target: withPath.nodes[0], kind: 'failover', semantic: 'calls' });
  });

  it('a peer holds the same work: one set, both holding, nothing copied', () => {
    const doc = file([shape('gw', 'service', 0, 0, { serviceKind: 'gateway' }), shape('app', 'service', 300, 0)], [createEdge({ id: 'use', source: 'gw', target: 'app', semantic: 'routes' })]);
    const made = plan(doc, { of: ['app'], as: 'peer', where: { kind: 'beside' }, pathsFrom: ['gw'] });
    const peer = node(made.document, made.nodes[0]!);
    expect(peer).toMatchObject({ standsAs: 'active', succession: 'holds' });
    expect(node(made.document, 'app')).toMatchObject({ standsAs: 'active', succession: 'holds', standsWith: peer.standsWith });
    // The caller's own route, not a path held in reserve: a peer takes work all the time.
    const route = made.document.edges.find((edge) => edge.id === made.edges[0])!;
    expect(route).toMatchObject({ source: 'gw', target: peer.id, semantic: 'routes' });
    expect(route.kind).toBeUndefined();
  });

  it('keeps what a person already said of the source', () => {
    const doc = file([shape('db', 'database', 0, 0, { standsAs: 'Blue (live)', standsWith: 'mine', succession: 'never' })]);
    const made = plan(doc, { of: ['db'], as: 'standby', where: { kind: 'beside' } });
    expect(node(made.document, 'db')).toMatchObject({ standsAs: 'Blue (live)', standsWith: 'mine', succession: 'never' });
    expect(node(made.document, made.nodes[0]!).standsWith).toBe('mine');
  });

  it('joins the line behind whoever is already in it, where the set keeps an order', () => {
    const doc = file([shape('db', 'database', 0, 0, { standsWith: 's', succession: 'holds' }), shape('one', 'database', 300, 0, { standsWith: 's', succession: 'candidate', successionOrder: 1 })]);
    const made = plan(doc, { of: ['db'], as: 'standby', where: { kind: 'beside' } });
    expect(node(made.document, made.nodes[0]!)).toMatchObject({ succession: 'candidate', successionOrder: 2 });
  });

  it('copies what a shape is and how it looks, and nothing that is one drawing\'s own', () => {
    const doc = file([shape('db', 'database', 0, 0, { databaseKind: 'sql', technology: 'PostgreSQL', accent: 'teal', width: 150, height: 130, held: true, same: 'thing', description: 'Holds orders', owner: 'Payments', attachments: [], evidence: [{ path: 'a.yml', basis: 'observed' }] })]);
    const copy = node(plan(doc, { of: ['db'], as: 'replica', where: { kind: 'beside' } }).document, 'x') ?? null;
    expect(copy).toBeNull();
    const made = plan(doc, { of: ['db'], as: 'replica', where: { kind: 'beside' } });
    const replica = node(made.document, made.nodes[0]!);
    expect(replica).toMatchObject({ databaseKind: 'sql', technology: 'PostgreSQL', accent: 'teal', width: 150, height: 130 });
    for (const field of ['held', 'same', 'description', 'owner', 'evidence', 'inside'] as const) expect(replica[field]).toBeUndefined();
  });

  it('offers a replica of what keeps data, and a standby or a peer of what runs', () => {
    expect(canStandIn({ type: 'database' }, 'replica')).toBe(true);
    expect(canStandIn({ type: 'service' }, 'replica')).toBe(false);
    expect(canStandIn({ type: 'service', serviceKind: 'external' }, 'standby')).toBe(false);
    expect(canStandIn({ type: 'actor' }, 'peer')).toBe(false);
    expect(usualStandIn({ type: 'database' })).toBe('replica');
    expect(usualStandIn({ type: 'service' })).toBe('standby');
    expect(usualStandIn({ type: 'note' })).toBeUndefined();
  });
});

describe('where it goes', () => {
  it('offers another failure domain of the same sort first, then a new one, then the same', () => {
    expect(standInChoices(zoned(), ['db']).map((choice) => [choice.key, choice.label])).toEqual([
      ['domain:zb', 'Zone B'],
      ['new-domain', 'A new zone'],
      ['beside', 'The same zone'],
    ]);
    // With no failure domains drawn, beside it comes first and a pair of zones is only offered.
    expect(standInChoices(plain(), ['db']).map((choice) => choice.key)).toEqual(['beside', 'new-domain']);
  });

  it('puts it in the other zone at the place it has in its own, inside that Boundary', () => {
    const doc = zoned();
    const made = plan(doc, { of: ['db'], as: 'standby', where: { kind: 'domain', id: 'zb' } });
    const standby = node(made.document, made.nodes[0]!);
    expect(standby.parentId).toBe('zb');
    // Same row, same offset from the zone's corner: the two read as a pair.
    expect([standby.x - node(doc, 'zb').x, standby.y - node(doc, 'zb').y]).toEqual([node(doc, 'db').x - node(doc, 'za').x, node(doc, 'db').y - node(doc, 'za').y]);
    // Nothing that was there moved.
    for (const before of doc.nodes) expect(node(made.document, before.id)).toMatchObject({ x: before.x, y: before.y });
  });

  it('puts it in the Boundary there that answers to its own, and not loose beside it', () => {
    const subnet = (id: string, x: number, parentId: string, extra: Partial<DraftNode> = {}) =>
      shape(id, 'group', x, 60, { text: 'Data subnet', width: 260, height: 260, boundaryPreset: 'private-subnet', parentId, ...extra });
    const base = zoned();
    const put = (into: DraftNode[], home = subnet('sa', 30, 'za')) => {
      const doc = { ...base, nodes: [...base.nodes.map((entry) => (entry.id === 'db' ? { ...entry, parentId: 'sa' } : entry)), home, ...into] };
      const made = plan(doc, { of: ['db'], as: 'replica', where: { kind: 'domain', id: 'zb' } });
      const copy = node(made.document, made.nodes[0]!);
      const parent = node(made.document, copy.parentId!);
      expect(copy.x).toBeGreaterThanOrEqual(parent.x);
      expect(copy.x + copy.width).toBeLessThanOrEqual(parent.x + parent.width);
      return { copy, parent };
    };
    // At the place it has in its own.
    const { copy, parent } = put([subnet('sb', 530, 'zb')]);
    expect(parent.id).toBe('sb');
    expect([copy.x - parent.x, copy.y - parent.y]).toEqual([80 - 30, 190 - 60]);
    // The only one of its kind will do, whatever it is called; of two, the one with its name.
    expect(put([subnet('sb', 530, 'zb', { text: 'Subnet B' })]).parent.id).toBe('sb');
    expect(put([subnet('sb', 530, 'zb', { width: 195 }), subnet('sc', 730, 'zb', { text: 'Apps', width: 170 })]).parent.id).toBe('sb');
    // Where it would be a guess, in the zone as before.
    const two = [subnet('sb', 530, 'zb', { text: 'One', width: 60, height: 60 }), subnet('sc', 620, 'zb', { text: 'Two', width: 60, height: 60 })];
    expect(put(two).parent.id).toBe('zb');
    expect(put([subnet('sb', 530, 'zb', { text: 'Batch', width: 60, height: 60, boundaryPreset: 'boundary' })], subnet('sa', 30, 'za', { boundaryPreset: 'boundary' })).parent.id).toBe('zb');
  });

  it('makes a new zone beside the last, the same size, with the next neutral name', () => {
    const doc = zoned();
    const made = plan(doc, { of: ['db'], as: 'standby', where: { kind: 'new-domain' } });
    expect(made.boundaries).toHaveLength(1);
    const zone = node(made.document, made.boundaries[0]!);
    expect(zone).toMatchObject({ type: 'group', text: 'Zone C', failureDomain: 'zone', boundaryPreset: 'deployment', width: 420, height: 330, y: 0 });
    // At the gap the drawing already keeps between its zones.
    expect(zone.x).toBe(920 + 80);
    expect(node(made.document, made.nodes[0]!).parentId).toBe(zone.id);
  });

  it('draws a zone round the source too, only when that placement is chosen', () => {
    const doc = plain();
    const beside = plan(doc, { of: ['db'], as: 'standby', where: { kind: 'beside' } });
    expect(beside.boundaries).toEqual([]);
    expect(beside.document.nodes.some((entry) => entry.type === 'group')).toBe(false);
    const zonedNow = plan(doc, { of: ['db'], as: 'standby', where: { kind: 'new-domain' } });
    expect(zonedNow.boundaries).toHaveLength(2);
    const [first, second] = zonedNow.boundaries.map((id) => node(zonedNow.document, id));
    expect([first!.text, second!.text]).toEqual(['Zone A', 'Zone B']);
    expect(node(zonedNow.document, 'db').parentId).toBe(first!.id);
    expect(node(zonedNow.document, zonedNow.nodes[0]!).parentId).toBe(second!.id);
    // Checkout was not asked about: it is in neither, and where it was.
    expect(node(zonedNow.document, 'app')).toMatchObject({ x: 0, y: 0 });
    expect(node(zonedNow.document, 'app').parentId).toBeUndefined();
  });

  it('grows the Boundary it goes into, and never covers a shape', () => {
    const doc = file([shape('box', 'group', 0, 0, { width: 200, height: 200 }), shape('db', 'database', 40, 60, { parentId: 'box' })]);
    const made = plan(doc, { of: ['db'], as: 'replica', where: { kind: 'beside' } });
    const copy = node(made.document, made.nodes[0]!);
    const box = node(made.document, 'box');
    expect(copy.parentId).toBe('box');
    expect(copy.x + copy.width).toBeLessThanOrEqual(box.x + box.width);
    expect(box.width).toBeGreaterThan(200);
    for (const other of made.document.nodes) if (other.id !== copy.id && other.type !== 'group') expect(overlaps(copy, other)).toBe(false);
  });

  it('refuses rather than put it somewhere untrue', () => {
    // A locked Boundary cannot grow to hold another.
    const locked = file([shape('box', 'group', 0, 0, { width: 200, height: 200, held: true }), shape('db', 'database', 40, 60, { parentId: 'box' })]);
    expect(planStandIn(locked, { of: ['db'], as: 'replica', where: { kind: 'beside' } })).toMatchObject({ refused: 'locked' });
    // Nothing named can have one.
    expect(planStandIn(plain(), { of: ['nope'], as: 'standby', where: { kind: 'beside' } })).toMatchObject({ refused: 'nothing-to-compose' });
    expect(planStandIn(plain(), { of: ['app'], as: 'replica', where: { kind: 'beside' } })).toMatchObject({ refused: 'nothing-to-compose' });
    expect(planStandIn(zoned(), { of: ['db'], as: 'standby', where: { kind: 'domain', id: 'app' } })).toMatchObject({ refused: 'not-a-domain' });
  });

  it('goes where a person points, into the Boundary under it', () => {
    const made = plan(zoned(), { of: ['db'], as: 'standby', where: { kind: 'at', x: 700, y: 200 } });
    const standby = node(made.document, made.nodes[0]!);
    expect(standby.parentId).toBe('zb');
    expect([standby.x + standby.width / 2, standby.y + standby.height / 2]).toEqual([700, 200]);
  });
});

describe('several at once', () => {
  it('composes them as one block that keeps their arrangement, into one zone', () => {
    const doc = zoned();
    const made = plan(doc, { of: ['app', 'db'], as: 'standby', where: { kind: 'domain', id: 'zb' } });
    const [app2, db2] = made.nodes.map((id) => node(made.document, id));
    expect([app2!.parentId, db2!.parentId]).toEqual(['zb', 'zb']);
    expect([db2!.x - app2!.x, db2!.y - app2!.y]).toEqual([node(doc, 'db').x - node(doc, 'app').x, node(doc, 'db').y - node(doc, 'app').y]);
    // Each stands with its own original, not with the other.
    expect(app2!.standsWith).toBe(node(made.document, 'app').standsWith);
    expect(db2!.standsWith).toBe(node(made.document, 'db').standsWith);
    expect(app2!.standsWith).not.toBe(db2!.standsWith);
  });

  it('is offered one place only when they start in one', () => {
    const doc = zoned();
    const apart = { ...doc, nodes: doc.nodes.map((entry) => (entry.id === 'app' ? { ...entry, parentId: 'zb', x: 560 } : entry)) };
    expect(standInChoices(apart, ['app', 'db']).map((choice) => choice.key)).toEqual(['beside']);
  });
});

describe('what it leaves', () => {
  it('is a document a load keeps exactly, with copies that survive being read again', () => {
    const made = plan(zoned(), { of: ['db'], as: 'standby', where: { kind: 'new-domain' }, pathsFrom: ['app'], replication: 'sync' });
    const parsed = parseDocument(serializeDocument(made.document));
    expect(parsed.ok && parsed.repairs).toEqual([]);
    expect(parsed.ok && serializeDocument(parsed.document)).toBe(serializeDocument(made.document));
    // A copy between two stores said outright is not re-read as something else by a later edit.
    const copying = made.document.edges.find((edge) => edge.semantic === 'replicates')!;
    expect(reinferIfEligible(made.document, copying.id, made.document).edges.find((edge) => edge.id === copying.id)!.semantic).toBe('replicates');
  });

  it('names who a path could be drawn from: the shapes that reach it with work', () => {
    const doc = zoned();
    expect(callersOf(doc, ['db']).map((caller) => caller.id)).toEqual(['app']);
    const made = plan(doc, { of: ['db'], as: 'replica', where: { kind: 'beside' } });
    // What copies to it, and what is held in reserve for it, are not callers.
    expect(callersOf(made.document, [made.nodes[0]!])).toEqual([]);
  });

  it('takes the ids it is given, and refuses one that is taken', () => {
    const made = plan(plain(), { of: ['db'], as: 'standby', where: { kind: 'beside' }, ids: { nodes: ['db-standby'] } });
    expect(made.nodes).toEqual(['db-standby']);
    expect(planStandIn(plain(), { of: ['db'], as: 'standby', where: { kind: 'beside' }, ids: { nodes: ['app'] } })).toMatchObject({ refused: 'nothing-to-compose' });
  });
});

describe('another zone beside one that is drawn', () => {
  it('is empty, the same size, on the same line, at the gap the drawing keeps, and named as the next', () => {
    const doc = zoned();
    const plan = planAnotherDomain(doc, 'zb');
    if ('refused' in plan) throw new Error(plan.why);
    const made = plan.document.nodes.find((node) => node.id === plan.id)!;
    // Zone A ends at 420 and Zone B starts at 500: the gap they keep is 80.
    expect(made).toMatchObject({ type: 'group', text: 'Zone C', failureDomain: 'zone', boundaryPreset: 'deployment', x: 1000, y: 0, width: 420, height: 330 });
    expect(plan.document.nodes.filter((node) => node.parentId === plan.id)).toEqual([]);
    // Nothing else moved or changed.
    expect(plan.document.nodes.filter((node) => node.id !== plan.id)).toEqual(doc.nodes);
    expect(plan.document.edges).toBe(doc.edges);
  });

  it('names the next only from a letter that stands alone, never the last letter of a word', () => {
    const named = (text: string) => {
      const doc = zoned();
      const renamed = { ...doc, nodes: doc.nodes.map((node) => (node.id === 'zb' ? { ...node, text } : node)) };
      const plan = planAnotherDomain(renamed, 'zb');
      if ('refused' in plan) throw new Error(plan.why);
      return plan.document.nodes.find((node) => node.id === plan.id)!.text;
    };
    // "Primary DD" and "AWT" were made from these: a word's last letter read as a run.
    expect(named('Primary DC')).not.toBe('Primary DD');
    expect(named('AWS')).not.toBe('AWT');
    expect(named('AZ-B')).toBe('AZ-C');
    expect(named('B')).toBe('C');
    expect(named('Region 1')).toBe('Region 2');
  });

  it('goes below the row where the place to its right is taken, and is refused where neither is clear', () => {
    const base = zoned();
    const taken = { ...base, nodes: [...base.nodes, shape('other', 'service', 1040, 60, { text: 'Billing' })] };
    const below = planAnotherDomain(taken, 'zb');
    if ('refused' in below) throw new Error(below.why);
    expect(below.document.nodes.find((node) => node.id === below.id)).toMatchObject({ x: 500, y: 410, width: 420, height: 330 });

    const full = { ...taken, nodes: [...taken.nodes, shape('under', 'service', 560, 470, { text: 'Search' })] };
    expect(planAnotherDomain(full, 'zb')).toMatchObject({ refused: 'no-room' });
  });

  it('is only of a Boundary someone said fails together', () => {
    const doc = zoned();
    expect(planAnotherDomain(doc, 'app')).toMatchObject({ refused: 'not-a-domain' });
    const unmarked = { ...doc, nodes: doc.nodes.map((node) => (node.id === 'zb' ? { ...node, failureDomain: undefined } : node)) };
    expect(planAnotherDomain(unmarked, 'zb')).toMatchObject({ refused: 'not-a-domain' });
  });

  it('grows the region round its zones to hold it', () => {
    const base = zoned();
    const region = shape('region', 'group', -40, -60, { text: 'Region 1', width: 1000, height: 430, failureDomain: 'region', boundaryPreset: 'deployment' });
    const doc = { ...base, nodes: [region, ...base.nodes.map((node) => (node.id === 'za' || node.id === 'zb' ? { ...node, parentId: 'region' } : node))] };
    const plan = planAnotherDomain(doc, 'zb');
    if ('refused' in plan) throw new Error(plan.why);
    const made = plan.document.nodes.find((node) => node.id === plan.id)!;
    const grown = plan.document.nodes.find((node) => node.id === 'region')!;
    expect(made.parentId).toBe('region');
    expect(grown.x + grown.width).toBeGreaterThanOrEqual(made.x + made.width);
    expect({ x: grown.x, y: grown.y }).toEqual({ x: region.x, y: region.y });
  });
});

describe('a new zone inside a region', () => {
  it('grows the region to hold the zone made for a standby', () => {
    const base = zoned();
    // One zone in a region, with room for nothing more beside it.
    const region = shape('region', 'group', -40, -60, { text: 'Region 1', width: 500, height: 430, failureDomain: 'region', boundaryPreset: 'deployment' });
    const doc = { ...base, nodes: [region, ...base.nodes.filter((node) => node.id !== 'zb').map((node) => (node.id === 'za' ? { ...node, parentId: 'region' } : node))] };
    const plan = planStandIn(doc, { of: ['db'], as: 'standby', where: { kind: 'new-domain' } });
    if (refused(plan)) throw new Error(plan.why);
    const zone = plan.document.nodes.find((node) => node.id === plan.boundaries[0])!;
    const grown = plan.document.nodes.find((node) => node.id === 'region')!;
    expect(zone.parentId).toBe('region');
    expect(grown.x + grown.width).toBeGreaterThanOrEqual(zone.x + zone.width);
    expect(grown.y + grown.height).toBeGreaterThanOrEqual(zone.y + zone.height);
  });
});
