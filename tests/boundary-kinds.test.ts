import { beforeEach, describe, expect, it, vi } from 'vitest';
import { groupSelected, GROUP_KINDS } from '../src/commands/grouping';
import { accentForKindChange, clusterCount, defaultBoundaryAccent, runsConnectors, technologyRead } from '../src/document/boundaryKinds';
import { growToHold } from '../src/document/boundaryFit';
import { categoryOf, inferRelationship } from '../src/document/connectorSemantics';
import { createDocument, createNode } from '../src/document/factory';
import { parseDocument } from '../src/document/validate';
import { entryRings } from '../src/edges/entry';
import { boundaryForArrow } from '../src/canvas/dragTargets';
import { renderSvgText } from '../src/export/image';
import { loadTechnologyIcon } from '../src/nodes/technology';
import { boundaryOffer } from '../src/lib/boundaryOffer';
import { CURRENT_VERSION, type BoundaryPreset, type DraftDocument, type DraftNode } from '../src/document/types';
import { useEditorStore } from '../src/store/editorStore';
import { useUiStore } from '../src/store/uiStore';
import { technologyShapes } from '../src/ui/Editor/toolbar/technologyShapes';
import { outageOf } from '../src/traffic/outage';
import { analyzeTraffic } from '../src/traffic/analyze';

vi.mock('../src/lib/preferences', async (original) => ({ ...(await original<object>()), readPreference: () => null, writePreference: () => undefined }));

const boundary = (preset: BoundaryPreset, extra: Partial<DraftNode> = {}): DraftNode => ({ ...createNode({ type: 'group', x: 0, y: 0, width: 400, height: 300, text: preset, boundaryPreset: preset }), id: preset, ...extra });
const service = (extra: Partial<DraftNode> = {}): DraftNode => ({ ...createNode({ type: 'service', x: 0, y: 0, text: 'Orders' }), id: 'orders', ...extra });
const store = () => useEditorStore.getState();
const nodes = () => store().document.nodes;

beforeEach(() => {
  store().setDocument(createDocument());
  useUiStore.getState().requestEdit(null as never);
});

describe('the file', () => {
  it('keeps a cluster, its product and its brokers, and reads a file from before them as it was', () => {
    const file: DraftDocument = { ...createDocument(), nodes: [boundary('cluster', { technology: 'Amazon MSK', replicas: 3, accent: 'violet' }), boundary('private-subnet')] };
    const back = parseDocument(JSON.parse(JSON.stringify(file)));
    expect(back.ok && back.repairs).toEqual([]);
    expect(back.ok && back.document.nodes).toEqual(file.nodes);
    const old = parseDocument({ ...JSON.parse(JSON.stringify({ ...file, nodes: [boundary('network')] })), version: 43 });
    expect(old.ok && old.document.version).toBe(CURRENT_VERSION);
    // Nothing is given a colour by being opened.
    expect(old.ok && old.document.nodes[0]!.accent).toBeUndefined();
  });

  it('drops a number of members from a boundary that has none', () => {
    const back = parseDocument(JSON.parse(JSON.stringify({ ...createDocument(), nodes: [boundary('network', { replicas: 3 })] })));
    expect(back.ok && back.document.nodes[0]!.replicas).toBeUndefined();
  });
});

describe('what a kind says', () => {
  it('counts brokers or nodes by the product', () => {
    expect(clusterCount(boundary('cluster', { technology: 'Amazon MSK', replicas: 3 }))).toBe('3 brokers');
    expect(clusterCount(boundary('cluster', { technology: 'Amazon EKS', replicas: 2 }))).toBe('2 nodes');
    expect(clusterCount(boundary('cluster', { technology: 'Amazon MSK' }))).toBeUndefined();
  });

  it('reads a topic with its cluster\'s product, and never writes it on the topic', () => {
    const msk = boundary('cluster', { technology: 'Amazon MSK' });
    const topic: DraftNode = { ...createNode({ type: 'queue', x: 0, y: 0, text: 'orders', queueKind: 'stream' }), id: 't', parentId: 'cluster' };
    expect(technologyRead(topic, new Map([msk, topic].map((n) => [n.id, n])))).toBe('Amazon MSK');
    expect(topic.technology).toBeUndefined();
    // Its own always wins, and a plain boundary's says nothing of what is in it.
    expect(technologyRead({ ...topic, technology: 'Redpanda' }, new Map([[msk.id, msk]]))).toBe('Redpanda');
    expect(technologyRead(topic, new Map([[msk.id, { ...msk, boundaryPreset: 'boundary' as const }]]))).toBeUndefined();
  });

  it('moves the colour with the kind only while nobody picked one', () => {
    expect(accentForKindChange(boundary('network', { accent: 'teal' }), 'private-subnet')).toEqual({ accent: 'blue' });
    expect(accentForKindChange(boundary('network', { accent: 'rose' }), 'private-subnet')).toEqual({});
    // Neutral on purpose, or from before kinds had one.
    expect(accentForKindChange(boundary('network'), 'private-subnet')).toEqual({});
    expect(defaultBoundaryAccent('zone')).toBeUndefined();
  });
});

describe('a picture of one', () => {
  it('wears Kafka\'s own mark on an Amazon MSK cluster, as the canvas does', async () => {
    const file: DraftDocument = { ...createDocument(), nodes: [boundary('cluster', { technology: 'Amazon MSK', text: 'Amazon MSK' })] };
    expect(await renderSvgText(file, { theme: 'light' })).toContain((await loadTechnologyIcon('Apache Kafka'))!.path);
  });
});

describe('an arrow and a boundary', () => {
  const kafka = boundary('cluster', { technology: 'Apache Kafka', text: 'Kafka' });
  const eks = boundary('cluster', { technology: 'Amazon EKS' });
  const person = createNode({ type: 'actor', x: 0, y: 0, text: 'Shopper' });
  const internet = createNode({ type: 'service', serviceKind: 'internet', x: 0, y: 0, text: 'Internet' });
  it.each<[string, DraftNode, DraftNode, string | undefined]>([
    ['service → Kafka', service(), kafka, 'publishes'],
    ['Kafka → service', kafka, service(), 'consumes'],
    ['service → network', service(), boundary('network'), 'enters'],
    ['service → private subnet', service(), boundary('private-subnet'), 'enters'],
    ['service → zone', service(), boundary('zone'), 'enters'],
    ['service → EKS', service(), eks, 'enters'],
    ['internet → network', internet, boundary('network'), 'enters'],
    ['person → network', person, boundary('network'), 'enters'],
    ['network → service', boundary('network'), service(), 'leaves'],
    ['person → system', person, boundary('system'), 'uses'],
    ['service → plain boundary', service(), boundary('boundary'), undefined],
    ['service → domain', service(), boundary('domain'), undefined],
  ])('%s', (_name, from, to, semantic) => {
    expect(inferRelationship(from, to)?.semantic).toBe(semantic);
  });

  it('reads nothing from a name', () => {
    expect(categoryOf(boundary('boundary', { text: 'VPC' }))).toBe('generic');
  });

  it('lands on the innermost boundary, never one its shape stands in', () => {
    const vpc = boundary('network', { x: 0, y: 0, width: 900, height: 700 });
    const inner = boundary('cluster', { x: 500, y: 100, width: 300, height: 300, parentId: 'network' });
    const inside = service({ x: 40, y: 80, parentId: 'network' });
    const outside = service({ id: 'web', x: -400, y: 80 });
    const all = [vpc, inner, inside, outside];
    expect(boundaryForArrow(all, { x: 600, y: 200 }, inside)?.id).toBe('cluster');
    expect(boundaryForArrow(all, { x: 200, y: 600 }, inside)).toBeUndefined();
    expect(boundaryForArrow(all, { x: 200, y: 600 }, outside)?.id).toBe('network');
    expect(boundaryForArrow(all, { x: 2000, y: 600 }, outside)).toBeUndefined();
  });

  it('wears one ring just inside each boundary it meets, and none between shapes', () => {
    const ends = { source: { x: 100, y: 50, side: 'right' as const }, target: { x: 300, y: 50, side: 'left' as const } };
    expect(entryRings(service(), service(), ends)).toEqual([]);
    const [ring, ...more] = entryRings(service(), boundary('network'), ends);
    expect(more).toEqual([]);
    expect(ring!.x).toBeGreaterThan(300);
    expect(ring!.y).toBe(50);
  });

  it('is lost with the boundary, and says nothing when only something inside is', () => {
    const topic: DraftNode = { ...createNode({ type: 'queue', x: 40, y: 80, text: 'orders', queueKind: 'stream' }), id: 'topic', parentId: 'cluster' };
    const graph: DraftDocument = {
      ...createDocument(),
      nodes: [service({ x: -500 }), { ...kafka, x: 0, y: 0 }, topic],
      edges: [{ id: 'e', source: 'orders', target: 'cluster', directed: true, routing: 'smoothstep', semantic: 'publishes', kind: 'event', semanticsOrigin: 'inferred' }],
    } as DraftDocument;
    const read = (down: string) => outageOf(analyzeTraffic({ nodes: graph.nodes, edges: graph.edges }), graph.nodes, graph.edges, { id: down } as never)!;
    expect(read('cluster').nodes.has('orders')).toBe(true);
    expect(read('topic').nodes.has('orders')).toBe(false);
    expect(read('topic').headline).toContain('drawn to Kafka as a whole, so whether it needs this is not drawn');
  });
});

describe('where connectors run', () => {
  it('is a place that counts its workers, never a broker, whichever product or none runs it', () => {
    for (const runtime of [boundary('cluster', { technology: 'Kafka Connect', replicas: 3 }), boundary('cluster', { technology: 'Amazon MSK Connect', replicas: 3 })]) {
      expect(clusterCount(runtime)).toBe('3 workers');
      expect(categoryOf(runtime)).toBe('place');
      expect(runsConnectors(runtime)).toBe(true);
    }
    expect(runsConnectors(boundary('cluster', { text: 'Connector Runtime' }))).toBe(true);
    expect(runsConnectors(boundary('cluster', { text: 'MSK Connect' }))).toBe(true);
    expect(runsConnectors(boundary('cluster', { text: 'Payments Kafka Connect' }))).toBe(true);
    expect(runsConnectors(boundary('cluster', { technology: 'Amazon MSK' }))).toBe(false);
    expect(runsConnectors(boundary('cluster', { text: 'Workers' }))).toBe(false);
  });

  it('says nothing about what is in it: a service there is no change log reader for being there', () => {
    const runtime = store().addNode({ type: 'group', boundaryPreset: 'cluster', technology: 'Kafka Connect', x: 0, y: 0, width: 400, height: 300 });
    const plain = store().addNode({ type: 'service', serviceKind: 'worker', text: 'Reports', x: 60, y: 80, parentId: runtime.id });
    const orders = store().addNode({ type: 'database', databaseKind: 'sql', technology: 'PostgreSQL', text: 'Orders', x: 700, y: 80 });
    expect(store().connect(plain.id, orders.id)?.semantic).not.toBe('cdc');
    expect(store().connect(orders.id, plain.id)?.semantic).not.toBe('cdc');
  });
});

describe('making and filling one', () => {
  it('adds topics under one another, growing the cluster, each one step', () => {
    const made = store().addNode({ type: 'group', x: 0, y: 0, width: 212, height: 180, boundaryPreset: 'cluster', technology: 'Amazon MSK' });
    expect(nodes()[0]!.text).toBe('Amazon MSK');
    const first = store().addInside(made.id, { type: 'queue', queueKind: 'stream', text: 'a' } as never, 'Add topic')!;
    const second = store().addInside(made.id, { type: 'queue', queueKind: 'stream', text: 'b' } as never, 'Add topic')!;
    const [cluster, a, b] = [made.id, first.id, second.id].map((id) => nodes().find((n) => n.id === id)!) as [DraftNode, DraftNode, DraftNode];
    expect([a.parentId, b.parentId]).toEqual([made.id, made.id]);
    expect(b.y).toBeGreaterThanOrEqual(a.y + a.height);
    expect(cluster.y + cluster.height).toBeGreaterThanOrEqual(b.y + b.height);
    store().undo();
    expect(nodes().map((n) => n.id)).toEqual([made.id, first.id]);
  });

  it('groups what is selected as the kind asked for, ready to name', () => {
    const a = store().addNode({ type: 'service', x: 0, y: 0, text: 'A' });
    const b = store().addNode({ type: 'service', x: 300, y: 0, text: 'B' });
    store().setSelection({ nodes: [a.id, b.id], edges: [] });
    groupSelected(GROUP_KINDS.find((kind) => kind.id === 'zone'));
    const made = nodes().find((n) => n.type === 'group')!;
    expect(made).toMatchObject({ boundaryPreset: 'zone', text: 'Availability Zone', failureDomain: 'zone' });
    expect(nodes().filter((n) => n.parentId === made.id)).toHaveLength(2);
    store().undo();
    expect(nodes().some((n) => n.type === 'group')).toBe(false);
  });

  it('grows round a shape dropped over its edge, in the same step, and only then', () => {
    const vpc = store().addNode({ type: 'group', x: 0, y: 0, width: 400, height: 300, boundaryPreset: 'network' });
    const a = store().addNode({ type: 'service', x: 900, y: 600, text: 'A' });
    const width = () => nodes().find((n) => n.id === vpc.id)!.width;
    store().commitMove(new Map([[a.id, { x: 210, y: 100 }]]), new Set([a.id]));
    expect(width()).toBe(400);
    store().commitMove(new Map([[a.id, { x: 300, y: 100 }]]), new Set([a.id]));
    expect(width()).toBeGreaterThan(300 + a.width);
    store().undo();
    expect(width()).toBe(400);
    expect(nodes().find((n) => n.id === a.id)!.x).toBe(210);
  });

  it('keeps the edges of one made inside another off that one\'s, and off its title', () => {
    const box = (id: string) => nodes().find((n) => n.id === id)!;
    const a = store().addNode({ type: 'service', x: 0, y: 0, text: 'A' });
    const wrap = (id: string, kind: string) => {
      store().setSelection({ nodes: [id], edges: [] });
      groupSelected(GROUP_KINDS.find((entry) => entry.id === kind));
      return store().selection.nodes[0]!;
    };
    const subnet = wrap(a.id, 'private-subnet');
    const vpc = wrap(subnet, 'vpc');
    const outside = { ...box(vpc) };
    // Both were drawn snug round the one service, so a third between them has nowhere to stand.
    const runtime = wrap(a.id, 'runtime');
    expect([box(a.id).parentId, box(runtime).parentId, box(subnet).parentId]).toEqual([runtime, subnet, vpc]);
    for (const [outer, inner] of [[box(vpc), box(subnet)], [box(subnet), box(runtime)]] as const) {
      expect(inner.x - outer.x).toBeGreaterThanOrEqual(12);
      expect(inner.y - outer.y).toBeGreaterThanOrEqual(32);
      expect(outer.x + outer.width - inner.x - inner.width).toBeGreaterThanOrEqual(12);
      expect(outer.y + outer.height - inner.y - inner.height).toBeGreaterThanOrEqual(12);
    }
    expect(box(a.id)).toMatchObject({ x: a.x, y: a.y });
    store().undo();
    expect(box(vpc)).toMatchObject({ x: outside.x, y: outside.y, width: outside.width, height: outside.height });
  });

  it('leaves one with room to spare as it was', () => {
    const vpc = store().addNode({ type: 'group', x: 0, y: 0, width: 900, height: 600, boundaryPreset: 'network' });
    const a = store().addNode({ type: 'service', x: 300, y: 200, text: 'A' });
    store().setSelection({ nodes: [a.id], edges: [] });
    groupSelected();
    expect(nodes().find((n) => n.id === vpc.id)).toMatchObject({ x: 0, y: 0, width: 900, height: 600 });
  });

  it('never grows a locked one, nor over a shape that is not in it', () => {
    const inside = service({ x: 300, y: 100, width: 176, height: 68, parentId: 'network' });
    const view = (extra: DraftNode[] = [], held?: true): DraftDocument => ({ ...createDocument(), nodes: [boundary('network', held ? { held } : {}), inside, ...extra] });
    const width = (doc: DraftDocument) => growToHold(doc, ['orders']).nodes[0]!.width;
    expect(width(view())).toBeGreaterThan(476);
    expect(width(view([], true))).toBe(400);
    expect(width(view([service({ id: 'n', x: 440, y: 180 })]))).toBe(400);
  });
});

describe('a name that says a kind', () => {
  const plain = boundary('boundary');
  it.each([
    ['VPC', 'Network'], ['Shop VPC', 'Network'], ['Private subnet', 'Private subnet'], ['public subnet a', 'Public subnet'],
    ['Subnet 1', 'Subnet'], ['us-east-1a', 'Availability zone'], ['msk', 'Amazon MSK cluster'], ['Orders MSK', 'Amazon MSK cluster'], ['EKS', 'Amazon EKS cluster'],
  ])('%s offers %s', (typed, label) => {
    expect(boundaryOffer(typed, plain)?.label).toBe(label);
  });

  it.each(['Payments', 'Muskets', 'Checkout', 'A', ''])('%s offers nothing', (typed) => {
    expect(boundaryOffer(typed, plain)).toBeUndefined();
  });

  it('keeps the words typed, but spells out a nickname; and offers nothing it already is', () => {
    expect(boundaryOffer('msk', plain)!.patch.text).toBe('Amazon MSK');
    expect(boundaryOffer('Orders MSK', plain)!.patch).toEqual({ boundaryPreset: 'cluster', technology: 'Amazon MSK', text: 'Orders MSK' });
    expect(boundaryOffer('VPC', boundary('network'))).toBeUndefined();
  });
});

describe('search', () => {
  const labels = (query: string) => technologyShapes(query).map((preset) => preset.label);
  it.each([
    ['kafka', 'Apache Kafka topic'], ['kafka cluster', 'Apache Kafka cluster'], ['msk', 'Amazon MSK cluster'], ['amazon msk', 'Amazon MSK cluster'],
    ['eks', 'Amazon EKS cluster'], ['gke', 'Google Kubernetes Engine cluster'], ['confluent', 'Confluent Cloud cluster'],
  ])('%s leads with %s', (query, first) => {
    expect(labels(query)[0]).toBe(first);
  });

  it('offers a Kafka topic and a cluster together, and does not let clusters bury a vendor', () => {
    expect(labels('kafka')).toEqual(expect.arrayContaining(['Apache Kafka topic', 'Apache Kafka cluster']));
    expect(labels('amazon').slice(0, 3).every((label) => !label.endsWith('cluster'))).toBe(true);
  });
});
