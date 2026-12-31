import { beforeEach, describe, expect, it, vi } from 'vitest';
import { containmentCommands, putInStage, PUT_IN_BOUNDARY } from '../src/commands/containing';
import { contextMenuCommandsFor, menuItemsOf } from '../src/commands/contextMenu';
import { nodeCommands, primaryCommandsFor } from '../src/commands/registry';
import type { CommandContext } from '../src/commands/types';
import { boundariesRound } from '../src/document/belonging';
import { boundariesFor, boundaryOutline } from '../src/document/containment';
import { createDocument, type CreateNodeInput } from '../src/document/factory';
import { rectsOverlap } from '../src/document/operations';
import type { DraftNode } from '../src/document/types';
import { boundaryOffer } from '../src/lib/boundaryOffer';
import { __resetInteraction, useEditorStore } from '../src/store/editorStore';
import { nodeIndex } from '../src/store/selectors';
import { useUiStore } from '../src/store/uiStore';

vi.mock('../src/lib/preferences', async (original) => ({ ...(await original<object>()), readPreference: () => null, writePreference: () => undefined }));

const store = () => useEditorStore.getState();
const doc = () => store().document;
const node = (id: string) => doc().nodes.find((entry) => entry.id === id)!;
const add = (input: Partial<CreateNodeInput> & Pick<CreateNodeInput, 'type' | 'x' | 'y'>): DraftNode => store().addNode(input as CreateNodeInput)!;
const context = () => ({ editor: store(), ui: useUiStore.getState() }) as unknown as CommandContext;
const ids = (commands: { id: string }[]) => commands.map((command) => command.id);
const names = (nodes: readonly DraftNode[]) => nodes.map((entry) => entry.text);
const round = (id: string) => names(boundariesRound(nodeIndex(doc().nodes), id));
const menuOf = (id: string) => ids(menuItemsOf(contextMenuCommandsFor(context(), { kind: 'node', id }, { x: 0, y: 0 })).map((item) => item.command));
const holds = (outer: DraftNode, inner: DraftNode) => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;

const boundary = (text: string, box: { x: number; y: number; width: number; height: number }, over: Partial<CreateNodeInput> = {}) => add({ type: 'group', text, ...box, ...over });
/** A region holding a network, holding a subnet; a second network beside them. */
function nest() {
  const region = boundary('Region', { x: 0, y: 0, width: 900, height: 700 }, { boundaryPreset: 'deployment', failureDomain: 'region' });
  const vpc = boundary('Shop VPC', { x: 40, y: 60, width: 800, height: 600 }, { boundaryPreset: 'network', parentId: region.id });
  const subnet = boundary('App subnet', { x: 80, y: 120, width: 360, height: 300 }, { boundaryPreset: 'private-subnet', parentId: vpc.id });
  const other = boundary('Partner VPC', { x: 1100, y: 0, width: 360, height: 300 }, { boundaryPreset: 'network' });
  return { region, vpc, subnet, other };
}

beforeEach(() => {
  __resetInteraction();
  store().setDocument(createDocument());
  useUiStore.setState({ editRequestId: null });
});

describe('where a shape stands', () => {
  it('reads outermost first, and the boundaries of a view as an outline', () => {
    const { subnet } = nest();
    const api = add({ type: 'service', text: 'API', x: 120, y: 200, parentId: subnet.id });
    expect(round(api.id)).toEqual(['Region', 'Shop VPC', 'App subnet']);
    expect(boundaryOutline(doc()).map(({ boundary: entry, depth }) => [entry.text, depth])).toEqual([
      ['Region', 0],
      ['Shop VPC', 1],
      ['App subnet', 2],
      ['Partner VPC', 0],
    ]);
  });

  it('offers a boundary neither itself, nor what is inside it, nor where it already is', () => {
    const { vpc, region } = nest();
    expect(names(boundariesFor(doc(), [vpc.id]).map((entry) => entry.boundary))).toEqual(['Partner VPC']);
    expect(names(boundariesFor(doc(), [region.id]).map((entry) => entry.boundary))).toEqual(['Partner VPC']);
  });
});

describe('putting shapes in a boundary by name', () => {
  it('moves them there as they are arranged, joined as they were, and grows it to hold them', () => {
    const { subnet, vpc } = nest();
    const [api, worker] = [add({ type: 'service', text: 'API', x: 1700, y: 900 }), add({ type: 'service', text: 'Worker', x: 1700, y: 1080 })];
    const edge = store().connect(api.id, worker.id)!;
    const apart = { x: worker.x - api.x, y: worker.y - api.y };
    const steps = store().history.past.length;
    expect(store().putInBoundary([api.id, worker.id], subnet.id)).toBe(true);
    expect([node(api.id).parentId, node(worker.id).parentId]).toEqual([subnet.id, subnet.id]);
    expect({ x: node(worker.id).x - node(api.id).x, y: node(worker.id).y - node(api.id).y }).toEqual(apart);
    for (const id of [api.id, worker.id]) expect(holds(node(subnet.id), node(id))).toBe(true);
    expect(holds(node(vpc.id), node(subnet.id))).toBe(true);
    expect(doc().edges.map((entry) => entry.id)).toEqual([edge.id]);
    expect(store().selection.nodes).toEqual([api.id, worker.id]);
    expect(store().history.past).toHaveLength(steps + 1);
    store().undo();
    expect(node(api.id)).toMatchObject({ x: 1700, y: 900 });
  });

  it('puts the next one clear of what is there, in the room the boundary has', () => {
    const { other } = nest();
    const first = add({ type: 'service', text: 'One', x: 1140, y: 60, parentId: other.id });
    const next = add({ type: 'service', text: 'Two', x: 0, y: 1200 });
    const before = node(other.id);
    store().putInBoundary([next.id], other.id);
    expect(rectsOverlap(node(first.id), node(next.id))).toBe(false);
    // There was room for it, so the boundary is the size it was.
    expect(node(other.id)).toMatchObject({ width: before.width, height: before.height });
  });

  it('carries a boundary with everything in it, and stands it above the one it is now in', () => {
    const { vpc, other, subnet } = nest();
    const api = add({ type: 'service', text: 'API', x: 120, y: 200, parentId: subnet.id });
    const inside = { x: api.x - subnet.x, y: api.y - subnet.y };
    store().putInBoundary([subnet.id], other.id);
    expect(round(api.id)).toEqual(['Partner VPC', 'App subnet']);
    expect({ x: node(api.id).x - node(subnet.id).x, y: node(api.id).y - node(subnet.id).y }).toEqual(inside);
    expect(node(subnet.id).z).toBeGreaterThan(node(other.id).z);
    expect(node(vpc.id)).toMatchObject({ width: 800, height: 600 });
  });

  it('takes in what already stands on its floor without moving it', () => {
    const outer = boundary('Outer', { x: 0, y: 0, width: 800, height: 600 });
    const inner = boundary('Inner', { x: 200, y: 200, width: 300, height: 200 });
    store().putInBoundary([inner.id], outer.id);
    expect(node(inner.id)).toMatchObject({ x: 200, y: 200, parentId: outer.id });
  });

  it('leaves a locked shape where it is, and says so when that is all there is', () => {
    const { other } = nest();
    const [free, locked] = [add({ type: 'service', text: 'Free', x: 0, y: 1000 }), add({ type: 'service', text: 'Locked', x: 300, y: 1000 })];
    store().holdNodes([locked.id], true);
    store().putInBoundary([free.id, locked.id], other.id);
    expect(node(free.id).parentId).toBe(other.id);
    expect(node(locked.id)).toMatchObject({ x: 300, y: 1000 });
    expect(node(locked.id).parentId).toBeUndefined();
    expect(store().putInBoundary([locked.id], other.id)).toBe(false);
  });

  it('takes a shape out beside the boundary, into the one round it', () => {
    const { vpc, subnet } = nest();
    const api = add({ type: 'service', text: 'API', x: 120, y: 200, parentId: subnet.id });
    expect(store().takeOutOfBoundary([api.id])).toBe(true);
    expect(node(api.id).parentId).toBe(vpc.id);
    expect(rectsOverlap(node(api.id), node(subnet.id))).toBe(false);
    expect(holds(node(vpc.id), node(api.id))).toBe(true);
    store().takeOutOfBoundary([vpc.id]);
    store().takeOutOfBoundary([vpc.id]);
    expect(node(vpc.id).parentId).toBeUndefined();
  });
});

describe('drawing a boundary in to what it holds', () => {
  it('takes away the empty space, moves nothing, and shows the whole of its header', () => {
    const { subnet, vpc } = nest();
    const api = add({ type: 'service', text: 'API', x: 200, y: 260, parentId: subnet.id });
    expect(store().fitBoundaries([subnet.id])).toBe(true);
    const fitted = node(subnet.id);
    expect(fitted.width).toBeLessThan(360);
    expect(fitted.height).toBeLessThan(300);
    expect(holds(fitted, node(api.id))).toBe(true);
    expect(node(api.id)).toMatchObject({ x: 200, y: 260 });
    expect(node(vpc.id)).toMatchObject({ width: 800, height: 600 });
    // Once is all there is to do, and then the command is not offered.
    expect(store().fitBoundaries([subnet.id])).toBe(false);
    expect(ids(containmentCommands(context(), [subnet.id]))).not.toContain('fit-to-contents');
  });

  it('fits the inner ones first, and leaves an empty one and a locked one alone', () => {
    const { subnet, vpc, region, other } = nest();
    add({ type: 'service', text: 'API', x: 200, y: 260, parentId: subnet.id });
    expect(store().fitBoundaries([region.id, vpc.id, subnet.id])).toBe(true);
    expect(holds(node(region.id), node(vpc.id)) && holds(node(vpc.id), node(subnet.id))).toBe(true);
    expect(node(region.id).width).toBeLessThan(500);
    expect(store().fitBoundaries([other.id])).toBe(false);
    store().undo();
    store().holdNodes([vpc.id], true);
    store().fitBoundaries([vpc.id]);
    expect(node(vpc.id)).toMatchObject({ width: 800, height: 600 });
  });
});

describe('the picker and the menus', () => {
  it('lists where a shape can go with its path, out of where it is, and a new one round it', () => {
    const { subnet, other } = nest();
    boundary('App subnet', { x: 1120, y: 60, width: 300, height: 200 }, { boundaryPreset: 'private-subnet', parentId: other.id });
    const api = add({ type: 'service', text: 'API', x: 120, y: 200, parentId: subnet.id });
    const stage = putInStage(context(), [api.id]);
    expect(stage.prompt).toBe('Put API in');
    expect(stage.options.slice(0, 5).map((option) => [option.title, option.hint])).toEqual([
      ['Region', 'Deployment'],
      ['Shop VPC', 'Region'],
      ['Partner VPC', 'Network'],
      ['App subnet', 'Partner VPC'],
      ['Take out of App subnet', 'Beside it'],
    ]);
    stage.options.find((option) => option.id === 'put-in-new:namespace')!.run(context());
    expect(round(api.id)).toEqual(['Region', 'Shop VPC', 'App subnet', 'Namespace']);
    expect(useUiStore.getState().editRequestId).toBe(node(api.id).parentId);
  });

  it('is a shape’s row only where there is a boundary to go in, and in the palette for any shape or boundary', () => {
    const api = add({ type: 'service', text: 'API', x: 0, y: 0 });
    expect(menuOf(api.id)).not.toContain(PUT_IN_BOUNDARY);
    expect(ids(nodeCommands(context(), api))).toContain(PUT_IN_BOUNDARY);
    const vpc = boundary('VPC', { x: 400, y: 0, width: 300, height: 200 }, { boundaryPreset: 'network' });
    expect(menuOf(api.id)).toContain(PUT_IN_BOUNDARY);
    expect(menuOf(vpc.id)).not.toContain(PUT_IN_BOUNDARY);
    expect(ids(nodeCommands(context(), vpc))).toContain(PUT_IN_BOUNDARY);
  });

  it('puts a pipeline’s connector in the runtime that is drawn, or a new one round it', () => {
    const cdc = add({ type: 'service', serviceKind: 'worker', technology: 'Debezium', text: 'Orders CDC', x: 0, y: 0 });
    const inRuntime = (id: string) => nodeCommands(context(), node(id)).find((command) => command.id === 'put-in-runtime');
    expect(inRuntime(cdc.id)!.group).toBe('selection');
    inRuntime(cdc.id)!.run(context());
    expect(round(cdc.id)).toEqual(['Connector Runtime']);
    expect(inRuntime(cdc.id)).toBeUndefined();
    const sink = add({ type: 'service', serviceKind: 'worker', text: 'Sink Connector', x: 900, y: 0 });
    expect(inRuntime(sink.id)!.title).toBe('Put in Connector Runtime');
    inRuntime(sink.id)!.run(context());
    expect(node(sink.id).parentId).toBe(node(cdc.id).parentId);
    // Any other worker is not one, and is never told where to run.
    expect(inRuntime(add({ type: 'service', serviceKind: 'worker', text: 'Billing', x: 0, y: 900 }).id)).toBeUndefined();
  });
});

describe('what a boundary is asked to hold next', () => {
  const tiles = (id: string) => ids(primaryCommandsFor(context(), node(id))).filter((id) => id.startsWith('add-inside-'));

  it('follows from its kind, and is nothing for a kind that says nothing', () => {
    const { region, vpc, subnet } = nest();
    expect(tiles(region.id)).toEqual(['add-inside-network']);
    expect(tiles(vpc.id)).toEqual(['add-inside-private-subnet', 'add-inside-public-subnet', 'add-inside-zone']);
    expect(tiles(subnet.id)).toEqual([]);
    const zone = boundary('us-east-1a', { x: 460, y: 120, width: 300, height: 300 }, { boundaryPreset: 'zone', parentId: vpc.id });
    expect(tiles(zone.id)).toEqual(['add-inside-private-subnet', 'add-inside-public-subnet']);
    expect(tiles(boundary('Data center', { x: 0, y: 900, width: 300, height: 300 }, { boundaryPreset: 'zone' }).id)).toEqual([]);
    expect(tiles(boundary('Workloads', { x: 400, y: 900, width: 300, height: 300 }, { boundaryPreset: 'cluster', technology: 'Amazon EKS' }).id)).toEqual(['add-inside-namespace', 'add-inside-service']);
    expect(tiles(boundary('Tasks', { x: 800, y: 900, width: 300, height: 300 }, { boundaryPreset: 'cluster', technology: 'Amazon ECS' }).id)).toEqual(['add-inside-service']);
  });

  it('makes it the kind it was asked for, in that kind’s colour, inside, with its name to type', () => {
    const { other } = nest();
    primaryCommandsFor(context(), node(other.id)).find((command) => command.id === 'add-inside-private-subnet')!.run(context());
    const made = node(store().selection.nodes[0]!);
    expect(made).toMatchObject({ type: 'group', boundaryPreset: 'private-subnet', accent: 'blue', parentId: other.id });
    expect(holds(node(other.id), made)).toBe(true);
    expect(useUiStore.getState().editRequestId).toBe(made.id);
  });
});

describe('a name that says which boundary it is', () => {
  it('offers a region, an account and a namespace, and never applies one', () => {
    const plain = { type: 'group', boundaryPreset: 'boundary' } as const;
    expect(boundaryOffer('us-east-1', plain)).toMatchObject({ label: 'Region', patch: { boundaryPreset: 'deployment', failureDomain: 'region' } });
    expect(boundaryOffer('us-east-1a', plain)?.label).toBe('Availability zone');
    expect(boundaryOffer('Payments AWS account', plain)?.label).toBe('Cloud account');
    expect(boundaryOffer('payments namespace', plain)?.patch.boundaryPreset).toBe('group');
    // A word of the business, not of the cloud.
    expect(boundaryOffer('Account management', plain)).toBeUndefined();
  });
});
