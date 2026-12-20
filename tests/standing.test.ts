import { describe, expect, it } from 'vitest';
import { createDocument, createEdge, createNode } from '../src/document/factory';
import { ARCHITECTURE_EDGE_FIELDS, ARCHITECTURE_NODE_FIELDS, sameArchitecture } from '../src/document/fieldClasses';
import { extractFragment, pasteFragment, updateNode } from '../src/document/operations';
import {
  STANDING_FIELDS,
  cleanFailureDomain,
  cleanStandsAs,
  failureDomainsOf,
  sharedFailureDomain,
  standingAsKept,
} from '../src/document/standing';
import { CURRENT_VERSION, type DraftDocument, type DraftNode } from '../src/document/types';
import { parseDocument } from '../src/document/validate';
import { serializeDocument } from '../src/export/project';

const totals = { nodes: 0, edges: 0, depth: 0 };

function load(document: DraftDocument): DraftDocument {
  const parsed = parseDocument(JSON.stringify(document));
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.document;
}

function shape(id: string, type: DraftNode['type'], extra: Partial<DraftNode> = {}): DraftNode {
  return { ...createNode({ id, type, text: id, x: 0, y: 0 }), ...extra };
}

function file(nodes: DraftNode[], edges = [] as DraftDocument['edges']): DraftDocument {
  return { ...createDocument('Standing'), nodes, edges };
}

describe('how a part stands among others like it', () => {
  it('is kept across a save and a load, exactly as it was said', () => {
    const primary = shape('db', 'database', { standsAs: 'primary', standsWith: 'r_orders', succession: 'holds', durability: 'durable', recovery: 'RPO 5 min · RTO 1 h' });
    const replica = shape('db2', 'database', { standsAs: 'replica', standsWith: 'r_orders', succession: 'candidate', successionOrder: 2 });
    const zone = shape('zone', 'group', { failureDomain: 'zone' });
    const copies = { ...createEdge({ id: 'e', source: 'db', target: 'db2', semantic: 'replicates' }), replicationMode: 'async' as const };
    const feeds = { ...createEdge({ id: 'f', source: 'db', target: 'db2', kind: 'failover' }), delivery: 'at-least-once' as const };
    const loaded = load(file([zone, primary, replica], [copies, feeds]));
    const byId = new Map(loaded.nodes.map((node) => [node.id, node]));
    expect(byId.get('db')).toMatchObject({ standsAs: 'primary', standsWith: 'r_orders', succession: 'holds', durability: 'durable', recovery: 'RPO 5 min · RTO 1 h' });
    expect(byId.get('db2')).toMatchObject({ standsAs: 'replica', standsWith: 'r_orders', succession: 'candidate', successionOrder: 2 });
    expect(byId.get('zone')).toMatchObject({ failureDomain: 'zone' });
    expect(loaded.edges.find((edge) => edge.id === 'e')).toMatchObject({ replicationMode: 'async' });
    expect(loaded.edges.find((edge) => edge.id === 'f')).toMatchObject({ kind: 'failover', delivery: 'at-least-once' });
    // What is saved is what was loaded: nothing is added or reordered on the way round.
    expect(serializeDocument(load(JSON.parse(serializeDocument(loaded)) as DraftDocument))).toBe(serializeDocument(loaded));
    expect(loaded.version).toBe(CURRENT_VERSION);
  });

  it('reads nothing into a diagram that says nothing', () => {
    const loaded = load(file([shape('a', 'service'), shape('b', 'database'), shape('g', 'group')], [createEdge({ id: 'e', source: 'a', target: 'b', semantic: 'replicates' })]));
    for (const node of loaded.nodes) for (const field of STANDING_FIELDS) expect(node[field]).toBeUndefined();
    expect(loaded.edges[0]!.replicationMode).toBeUndefined();
    expect(loaded.edges[0]!.delivery).toBeUndefined();
  });

  it('keeps each field only where it means something', () => {
    const loaded = load(
      file([
        // A place in line needs a set, and an order needs a candidate.
        shape('alone', 'service', { succession: 'candidate', successionOrder: 1 }),
        shape('holder', 'service', { standsWith: 's', succession: 'holds', successionOrder: 1 }),
        // What a shape keeps is said of stores and queues; a scope of failure, of Boundaries.
        shape('svc', 'service', { durability: 'durable', failureDomain: 'zone' } as Partial<DraftNode>),
        shape('note', 'note', { standsAs: 'primary', standsWith: 's', recovery: 'RPO 1 h' } as Partial<DraftNode>),
        shape('group', 'group', { standsAs: 'primary', standsWith: 's', failureDomain: '  Availability   Zone ' } as Partial<DraftNode>),
        shape('queue', 'queue', { durability: 'ephemeral' }),
      ]),
    );
    const byId = new Map(loaded.nodes.map((node) => [node.id, node]));
    expect(byId.get('alone')).not.toHaveProperty('succession');
    expect(byId.get('alone')).not.toHaveProperty('successionOrder');
    expect(byId.get('holder')).toMatchObject({ succession: 'holds' });
    expect(byId.get('holder')).not.toHaveProperty('successionOrder');
    expect(byId.get('svc')).not.toHaveProperty('durability');
    expect(byId.get('svc')).not.toHaveProperty('failureDomain');
    for (const field of STANDING_FIELDS) expect(byId.get('note')).not.toHaveProperty(field);
    expect(byId.get('group')).not.toHaveProperty('standsAs');
    expect(byId.get('group')).not.toHaveProperty('standsWith');
    expect(byId.get('group')!.failureDomain).toBe('zone');
    expect(byId.get('queue')!.durability).toBe('ephemeral');
  });

  it('keeps a role as written, and an offered word in its one spelling', () => {
    expect(cleanStandsAs('  Primary ')).toBe('primary');
    expect(cleanStandsAs('STANDBY')).toBe('standby');
    expect(cleanStandsAs('Blue (live)')).toBe('Blue (live)');
    expect(cleanStandsAs('hot‮spare')).toBe('hot spare');
    expect(cleanStandsAs('x'.repeat(200))).toHaveLength(24);
    expect(cleanStandsAs('   ')).toBeUndefined();
    expect(cleanStandsAs(7)).toBeUndefined();
    expect(cleanFailureDomain('Data Center')).toBe('datacenter');
    expect(cleanFailureDomain('AZ')).toBe('zone');
    expect(cleanFailureDomain('Cage 4')).toBe('Cage 4');
  });

  it('holds an edit to what a load keeps', () => {
    const document = file([shape('a', 'service', { standsWith: 's', succession: 'candidate', successionOrder: 2 })]);
    // Leaving the set takes the place in line with it; so does no longer being a candidate.
    const left = updateNode(document, 'a', { standsWith: undefined });
    expect(left.nodes[0]).not.toHaveProperty('succession');
    expect(left.nodes[0]).not.toHaveProperty('successionOrder');
    const holds = updateNode(document, 'a', { succession: 'holds' });
    expect(holds.nodes[0]).toMatchObject({ succession: 'holds' });
    expect(holds.nodes[0]).not.toHaveProperty('successionOrder');
    expect(standingAsKept(document.nodes[0]!)).toBe(document.nodes[0]);
    expect(load(left).nodes[0]).toEqual(left.nodes[0]);
    expect(load(holds).nodes[0]).toEqual(holds.nodes[0]);
  });

  it('is what an outage walk reads, so a change to any of it is a change of meaning', () => {
    expect(ARCHITECTURE_NODE_FIELDS).toEqual(expect.arrayContaining([...STANDING_FIELDS]));
    expect(ARCHITECTURE_EDGE_FIELDS).toEqual(expect.arrayContaining(['replicationMode', 'delivery']));
    const node = shape('a', 'database', { standsWith: 's' });
    for (const patch of [{ standsAs: 'replica' }, { standsWith: 't' }, { succession: 'holds' as const }, { durability: 'durable' as const }, { recovery: 'RPO 1 h' }]) {
      expect(sameArchitecture(node, { ...node, ...patch })).toBe(false);
    }
    expect(sameArchitecture(node, { ...node, x: 400, accent: 'teal' })).toBe(true);
  });
});

describe('a set of stand-ins, copied', () => {
  const pair = () => file([shape('a', 'service', { standsWith: 's', succession: 'holds' }), shape('b', 'service', { standsWith: 's', succession: 'candidate' }), shape('c', 'service', { standsWith: 's' })]);

  it('makes members copied together a set of their own', () => {
    const document = pair();
    const pasted = pasteFragment(document, extractFragment(document, ['a', 'b']), { x: 40, y: 40 }, totals);
    const copies = pasted.doc.nodes.filter((node) => pasted.nodeIds.includes(node.id));
    expect(copies).toHaveLength(2);
    expect(copies[0]!.standsWith).toBe(copies[1]!.standsWith);
    expect(copies[0]!.standsWith).not.toBe('s');
    // Their places in line come with them.
    expect(copies.map((node) => node.succession).sort()).toEqual(['candidate', 'holds']);
  });

  it('leaves a member copied alone in its set: one more replica', () => {
    const document = pair();
    const pasted = pasteFragment(document, extractFragment(document, ['b']), { x: 40, y: 40 }, totals);
    const copy = pasted.doc.nodes.find((node) => node.id === pasted.nodeIds[0])!;
    expect(copy.standsWith).toBe('s');
    expect(copy.succession).toBe('candidate');
  });

  it('counts one part drawn twice as one member: copied with its other drawing, it keeps its set', () => {
    // B is drawn at the top and again inside Host; copying both copies one member, not two.
    const base = pair();
    const host = shape('host', 'service', { inside: { nodes: [shape('b-in', 'service', { same: 'b', standsWith: 's', succession: 'candidate' })], edges: [], flows: [], viewport: { x: 0, y: 0, zoom: 1 } } });
    const document = { ...base, nodes: [...base.nodes.map((node) => (node.id === 'b' ? { ...node, same: 'b' } : node)), host] };
    const pasted = pasteFragment(document, extractFragment(document, ['b', 'host']), { x: 40, y: 40 }, totals);
    const copies = pasted.doc.nodes.filter((node) => pasted.nodeIds.includes(node.id));
    const top = copies.find((node) => node.type === 'service' && !node.inside)!;
    const inner = copies.find((node) => node.inside)!.inside!.nodes[0]!;
    // Still one part between them, and that part one more member of the set it was copied from.
    expect(inner.same).toBe(top.same);
    expect([top.standsWith, inner.standsWith]).toEqual(['s', 's']);
  });

  it('carries a set through a move as it was', () => {
    const document = pair();
    const pasted = pasteFragment(document, extractFragment(document, ['a', 'b']), { x: 40, y: 40 }, totals, { keepSets: new Set(['s']) });
    for (const id of pasted.nodeIds) expect(pasted.doc.nodes.find((node) => node.id === id)!.standsWith).toBe('s');
  });
});

describe('failure domains', () => {
  it('nest through the Boundaries around a shape, innermost first, and skip a plain Boundary', () => {
    const region = shape('region', 'group', { failureDomain: 'region' });
    const team = shape('team', 'group', { parentId: 'region' });
    const zone = shape('zone', 'group', { failureDomain: 'zone', parentId: 'team' });
    const other = shape('other', 'group', { failureDomain: 'zone', parentId: 'region' });
    const a = shape('a', 'service', { parentId: 'zone' });
    const b = shape('b', 'service', { parentId: 'other' });
    const c = shape('c', 'service', { parentId: 'zone' });
    const outside = shape('d', 'service');
    const byId = new Map([region, team, zone, other, a, b, c, outside].map((node) => [node.id, node]));
    expect(failureDomainsOf(a, byId).map((node) => node.id)).toEqual(['zone', 'region']);
    expect(failureDomainsOf(outside, byId)).toEqual([]);
    expect(sharedFailureDomain(a, c, byId)?.id).toBe('zone');
    expect(sharedFailureDomain(a, b, byId)?.id).toBe('region');
    expect(sharedFailureDomain(a, outside, byId)).toBeUndefined();
  });
});
