import { beforeEach, describe, expect, it, vi } from 'vitest';
import { contextMenuCommandsFor, menuItemsOf } from '../src/commands/contextMenu';
import { destinationsFor, offerDestinations, takeDestination, type Destination } from '../src/commands/destinations';
import { edgeCommands, nodeCommands, primaryCommandsFor } from '../src/commands/registry';
import type { CommandContext } from '../src/commands/types';
import { carriesMessages, clusterEnd, messagingClusters, resourceMadeIn, resourcesIn } from '../src/document/destinations';
import { createDocument, type CreateNodeInput } from '../src/document/factory';
import type { DraftNode } from '../src/document/types';
import { __resetInteraction, useEditorStore } from '../src/store/editorStore';
import { useUiStore, type DestinationMenuState } from '../src/store/uiStore';

vi.mock('../src/lib/preferences', async (original) => ({ ...(await original<object>()), readPreference: () => null, writePreference: () => undefined }));

const store = () => useEditorStore.getState();
const doc = () => store().document;
const node = (id: string) => doc().nodes.find((entry) => entry.id === id)!;
const edge = (id: string) => doc().edges.find((entry) => entry.id === id)!;
const add = (input: Partial<CreateNodeInput> & Pick<CreateNodeInput, 'type' | 'x' | 'y'>): DraftNode => store().addNode(input as CreateNodeInput)!;
const context = () => ({ editor: store(), ui: useUiStore.getState() }) as unknown as CommandContext;
const ids = (commands: { id: string }[]) => commands.map((command) => command.id);
const inMenu = (target: Parameters<typeof contextMenuCommandsFor>[1]) => ids(menuItemsOf(contextMenuCommandsFor(context(), target, { x: 0, y: 0 })).map((item) => item.command));
const titles = (rows: readonly Destination[]) => rows.map((row) => row.title);

const service = (text: string, x = 0, y = 0) => add({ type: 'service', serviceKind: 'api', text, x, y });
const kafka = (over: Partial<CreateNodeInput> = {}) => add({ type: 'group', boundaryPreset: 'cluster', text: 'Events', technology: 'Apache Kafka', x: 500, y: 0, width: 320, height: 420, ...over });
const topic = (cluster: string, text: string) => store().addInside(cluster, { type: 'queue', queueKind: 'stream', text }, 'Add topic')!;
/** An arrow just drawn to a cluster, and the list the drop opens about it. */
const drop = (from: string, cluster: string) => {
  const made = store().connect(from, cluster)!;
  offerDestinations([made.id], { x: 10, y: 10 });
  return { made, asked: useUiStore.getState().destinationMenu! };
};
const row = (asked: DestinationMenuState, title: string) => destinationsFor(doc(), asked).find((entry) => entry.title === title)!;

beforeEach(() => {
  __resetInteraction();
  store().setDocument(createDocument());
  useUiStore.setState({ destinationMenu: null, continuationsEnabled: true, editRequestId: null });
});

describe('what a messaging cluster holds', () => {
  it('is known by its product, or by the topics drawn in one that names none', () => {
    const events = kafka();
    const eks = add({ type: 'group', boundaryPreset: 'cluster', text: 'Workloads', technology: 'Amazon EKS', x: 0, y: 600, width: 300, height: 200 });
    const plain = add({ type: 'group', boundaryPreset: 'cluster', text: 'Cluster', x: 500, y: 600, width: 300, height: 200 });
    expect([events, eks, plain].map((entry) => carriesMessages(doc(), entry))).toEqual([true, false, false]);
    topic(plain.id, 'audit');
    expect(carriesMessages(doc(), node(plain.id))).toBe(true);
    expect(messagingClusters(doc()).map((entry) => entry.id)).toEqual([events.id, plain.id]);
  });

  it('is read down the canvas and then across, however deep a topic stands', () => {
    const events = kafka({ width: 700, height: 700 });
    const inner = add({ type: 'group', text: 'Payments', x: 540, y: 300, width: 300, height: 220, parentId: events.id });
    add({ type: 'queue', queueKind: 'stream', text: 'deep', x: 580, y: 380, parentId: inner.id });
    add({ type: 'queue', queueKind: 'stream', text: 'right', x: 900, y: 80, parentId: events.id });
    add({ type: 'queue', queueKind: 'stream', text: 'left', x: 540, y: 80, parentId: events.id });
    expect(resourcesIn(doc(), events.id).map((entry) => entry.text)).toEqual(['left', 'right', 'deep']);
  });

  it('says queue where the product carries queues', () => {
    expect(resourceMadeIn(doc(), kafka({ technology: 'RabbitMQ' })).text).toBe('Queue');
    expect(resourceMadeIn(doc(), kafka({ technology: 'Amazon MSK' })).text).toBe('Topic');
  });

  it('finds the end at a cluster, on whichever side it is, and none on an arrow that has none', () => {
    const [orders, billing] = [service('Orders'), service('Billing', 1200)];
    const events = kafka();
    const placed = topic(events.id, 'orders.placed');
    const publishes = store().connect(orders.id, events.id)!;
    const consumes = store().connect(placed.id, billing.id)!;
    const calls = store().connect(orders.id, billing.id)!;
    expect(clusterEnd(doc(), publishes)).toMatchObject({ end: 'target', at: { id: events.id } });
    expect(clusterEnd(doc(), consumes)).toMatchObject({ end: 'source', cluster: { id: events.id }, at: { id: placed.id } });
    expect(clusterEnd(doc(), calls)).toBeUndefined();
  });
});

describe('choosing where an arrow to a cluster ends', () => {
  it('offers the cluster it already ends at, its topics, and a new one', () => {
    const orders = service('Orders');
    const events = kafka();
    topic(events.id, 'orders.placed');
    topic(events.id, 'orders.paid');
    const { asked } = drop(orders.id, events.id);
    const rows = destinationsFor(doc(), asked);
    expect(titles(rows)).toEqual(['Whole cluster', 'orders.placed', 'orders.paid', 'New topic']);
    expect(rows.filter((entry) => entry.current).map((entry) => entry.title)).toEqual(['Whole cluster']);
  });

  it('is silent for an arrow that already names its topic, for any other cluster, and with suggestions off', () => {
    const orders = service('Orders');
    const events = kafka();
    const placed = topic(events.id, 'orders.placed');
    const eks = add({ type: 'group', boundaryPreset: 'cluster', technology: 'Amazon EKS', x: 0, y: 600, width: 300, height: 200 });
    for (const to of [placed.id, eks.id]) {
      offerDestinations([store().connect(orders.id, to)!.id], { x: 0, y: 0 });
      expect(useUiStore.getState().destinationMenu).toBeNull();
    }
    useUiStore.setState({ continuationsEnabled: false });
    offerDestinations([store().connect(orders.id, events.id)!.id], { x: 0, y: 0 });
    expect(useUiStore.getState().destinationMenu).toBeNull();
  });

  it('moves the arrow to the topic, still publishing, as part of the step that drew it', () => {
    const orders = service('Orders');
    const events = kafka();
    const placed = topic(events.id, 'orders.placed');
    const steps = store().history.past.length;
    const { made, asked } = drop(orders.id, events.id);
    takeDestination(asked, row(asked, 'orders.placed'));
    expect(edge(made.id)).toMatchObject({ source: orders.id, target: placed.id, semantic: 'publishes' });
    expect(store().selection.edges).toEqual([made.id]);
    expect(store().history.past).toHaveLength(steps + 1);
    store().undo();
    expect(doc().edges).toEqual([]);
    store().redo();
    expect(edge(made.id).target).toBe(placed.id);
  });

  it('takes messages from the topic when the arrow leaves the cluster', () => {
    const events = kafka();
    const placed = topic(events.id, 'orders.placed');
    const billing = service('Billing', 1200);
    const { made, asked } = drop(events.id, billing.id);
    expect(asked).toMatchObject({ end: 'source' });
    takeDestination(asked, row(asked, 'orders.placed'));
    expect(edge(made.id)).toMatchObject({ source: placed.id, target: billing.id, semantic: 'consumes' });
  });

  it('makes a topic with the name typed, or one that is next to be named, and grows the cluster to hold it', () => {
    const orders = service('Orders');
    const events = kafka({ height: 160 });
    topic(events.id, 'orders.placed');
    const first = drop(orders.id, events.id);
    takeDestination(first.asked, row(first.asked, 'New topic'), 'orders.refunded');
    const refunded = doc().nodes.find((entry) => entry.text === 'orders.refunded')!;
    expect(refunded).toMatchObject({ type: 'queue', parentId: events.id });
    expect(edge(first.made.id).target).toBe(refunded.id);
    expect(useUiStore.getState().editRequestId).toBeNull();
    const held = node(events.id);
    expect(held.y + held.height).toBeGreaterThanOrEqual(refunded.y + refunded.height);

    const second = drop(orders.id, events.id);
    takeDestination(second.asked, row(second.asked, 'New topic'));
    const made = edge(second.made.id).target;
    expect(store().selection.nodes).toEqual([made]);
    expect(useUiStore.getState().editRequestId).toBe(made);
    store().undo();
    expect(doc().edges).toHaveLength(1);
    expect(doc().nodes.some((entry) => entry.id === made)).toBe(false);
  });

  it('keeps what somebody chose the connector to mean', () => {
    const orders = service('Orders');
    const events = kafka();
    const placed = topic(events.id, 'orders.placed');
    const made = store().connect(orders.id, events.id)!;
    store().setEdgeSemantic(made.id, 'replicates');
    store().landEnds([made.id], 'target', { id: placed.id });
    expect(edge(made.id)).toMatchObject({ target: placed.id, semantic: 'replicates' });
  });

  it('says a topic is joined already, and never draws the same arrow twice', () => {
    const orders = service('Orders');
    const events = kafka();
    const placed = topic(events.id, 'orders.placed');
    store().connect(orders.id, placed.id);
    const { made, asked } = drop(orders.id, events.id);
    expect(row(asked, 'orders.placed').hint).toBe('connected');
    takeDestination(asked, row(asked, 'orders.placed'));
    expect(edge(made.id).target).toBe(events.id);
    expect(doc().edges).toHaveLength(2);
  });

  it('moves several arrows drawn at once together, in one step', () => {
    const [orders, billing] = [service('Orders'), service('Billing', 0, 300)];
    const events = kafka();
    const placed = topic(events.id, 'orders.placed');
    const steps = store().history.past.length;
    const made = store().connectMany([orders.id, billing.id], events.id).map((entry) => entry!.id);
    offerDestinations(made, { x: 0, y: 0 });
    const asked = useUiStore.getState().destinationMenu!;
    takeDestination(asked, row(asked, 'orders.placed'));
    expect(made.map((id) => edge(id).target)).toEqual([placed.id, placed.id]);
    expect(store().history.past).toHaveLength(steps + 1);
  });

  it('never folds the choice into anything but the gesture that drew the arrow', () => {
    const orders = service('Orders');
    const events = kafka();
    topic(events.id, 'orders.placed');
    const { made, asked } = drop(orders.id, events.id);
    store().updateNodeById(orders.id, { text: 'Orders API' }, 'Rename');
    const steps = store().history.past.length;
    takeDestination(asked, row(asked, 'orders.placed'));
    expect(store().history.past).toHaveLength(steps + 1);
    store().undo();
    expect(edge(made.id).target).toBe(events.id);
    expect(node(orders.id).text).toBe('Orders API');
  });

  it('leaves out the cluster and the topic itself between two topics of one cluster', () => {
    const events = kafka();
    const [placed, dead] = [topic(events.id, 'orders.placed'), topic(events.id, 'orders.dead')];
    topic(events.id, 'orders.paid');
    const made = store().connect(placed.id, dead.id)!;
    expect(titles(destinationsFor(doc(), { edges: [made.id], end: 'target' }))).toEqual(['orders.dead', 'orders.paid', 'New topic']);
  });

  it('has nothing to say once what it was about is gone', () => {
    const { asked } = drop(service('Orders').id, kafka().id);
    store().undo();
    expect(destinationsFor(doc(), asked)).toEqual([]);
  });
});

describe('where a service publishes and what it consumes', () => {
  it('is offered once there is messaging to join, and is on no menu of a diagram without any', () => {
    const orders = service('Orders');
    const own = () => ids(nodeCommands(context(), node(orders.id))).filter((id) => id.endsWith('-topic'));
    expect(own()).toEqual([]);
    kafka();
    expect(own()).toEqual(['publish-to-topic', 'consume-from-topic']);
    // Found by name, and not one more tile or menu row on every service.
    expect(ids(primaryCommandsFor(context(), node(orders.id)))).not.toContain('publish-to-topic');
    store().setSelection({ nodes: [orders.id], edges: [] });
    expect(inMenu({ kind: 'node', id: orders.id })).not.toContain('publish-to-topic');
  });

  it('lists every topic by its cluster, and one on its own', () => {
    const orders = service('Orders');
    const [events, audit] = [kafka(), kafka({ text: 'Audit', x: 1000 })];
    topic(events.id, 'orders.placed');
    topic(audit.id, 'changes');
    add({ type: 'queue', queueKind: 'queue', text: 'emails', x: 0, y: 700 });
    const rows = destinationsFor(doc(), { shape: orders.id, way: 'publish' });
    expect(rows.map((entry) => [entry.title, entry.hint])).toEqual([
      ['orders.placed', 'Events'],
      ['changes', 'Audit'],
      ['emails', undefined],
      ['Events', 'whole cluster'],
      ['Audit', 'whole cluster'],
      ['New topic', 'Events'],
      ['New topic', 'Audit'],
      ['New topic', 'on its own'],
    ]);
    // A new topic nothing writes to is nowhere to read from.
    expect(destinationsFor(doc(), { shape: orders.id, way: 'consume' }).some((entry) => entry.hint === 'on its own')).toBe(false);
  });

  it('joins the way round it was asked, and makes the topic and the arrow in one step', () => {
    const orders = service('Orders');
    const events = kafka();
    const placed = topic(events.id, 'orders.placed');
    const consume = { shape: orders.id, way: 'consume' } as const;
    takeDestination(consume, row(consume, 'orders.placed'));
    expect(doc().edges).toMatchObject([{ source: placed.id, target: orders.id, semantic: 'consumes' }]);
    const steps = store().history.past.length;
    const publish = { shape: orders.id, way: 'publish' } as const;
    takeDestination(publish, destinationsFor(doc(), publish).find((entry) => entry.id === `new:${events.id}`)!, 'orders.paid');
    const paid = doc().nodes.find((entry) => entry.text === 'orders.paid')!;
    expect(paid.parentId).toBe(events.id);
    expect(doc().edges.at(-1)).toMatchObject({ source: orders.id, target: paid.id, semantic: 'publishes' });
    expect(store().history.past).toHaveLength(steps + 1);
    store().undo();
    expect(doc().nodes.some((entry) => entry.text === 'orders.paid')).toBe(false);
  });

  it('puts a connector’s first topic beside it where there is none to choose', () => {
    const debezium = add({ type: 'service', serviceKind: 'worker', text: 'CDC', technology: 'Debezium', x: 0, y: 0 });
    primaryCommandsFor(context(), debezium).find((command) => command.id === 'publish-to-topic')!.run(context());
    expect(useUiStore.getState().destinationMenu).toBeNull();
    expect(doc().edges).toMatchObject([{ source: debezium.id, semantic: 'publishes' }]);
    kafka({ y: 600 });
    primaryCommandsFor(context(), node(debezium.id)).find((command) => command.id === 'publish-to-topic')!.run(context());
    expect(useUiStore.getState().destinationMenu).toEqual({ shape: debezium.id, way: 'publish' });
  });
});

describe('changing the topic later', () => {
  it('is one command on the connector, named for what it would do', () => {
    const orders = service('Orders');
    const events = kafka({ technology: 'RabbitMQ' });
    const queue = store().addInside(events.id, { type: 'queue', queueKind: 'queue', text: 'emails' }, 'Add queue')!;
    const made = store().connect(orders.id, events.id)!;
    const title = () => edgeCommands(context(), edge(made.id)).find((command) => command.id === 'edge-destination')?.title;
    expect(title()).toBe('Choose queue…');
    store().landEnds([made.id], 'target', { id: queue.id });
    expect(title()).toBe('Change queue…');
    store().setSelection({ nodes: [], edges: [made.id] });
    expect(inMenu({ kind: 'edge', id: made.id })).toContain('edge-destination');
    const other = store().connect(orders.id, service('Billing', 1200).id)!;
    expect(ids(edgeCommands(context(), other))).not.toContain('edge-destination');
  });
});
