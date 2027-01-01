import { ReactFlowProvider } from '@xyflow/react';
import { act, fireEvent, render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/preferences', async (original) => ({ ...(await original<object>()), readPreference: () => null, writePreference: () => undefined }));

import { DestinationMenu } from '../src/canvas/DestinationMenu';
import { createDocument } from '../src/document/factory';
import { __resetInteraction, useEditorStore } from '../src/store/editorStore';
import { useUiStore } from '../src/store/uiStore';

/** The list's keyboard: one field that finds a topic or names one, with the arrows moving under it. */
const store = () => useEditorStore.getState();

function mount(topics: string[]) {
  const orders = store().addNode({ type: 'service', serviceKind: 'api', text: 'Orders', x: 0, y: 0 })!;
  const cluster = store().addNode({ type: 'group', boundaryPreset: 'cluster', technology: 'Apache Kafka', x: 500, y: 0, width: 320, height: 420 })!;
  const made = topics.map((text) => store().addInside(cluster.id, { type: 'queue', queueKind: 'stream', text }, 'Add topic')!);
  const edge = store().connect(orders.id, cluster.id)!;
  const rendered = render(
    <ReactFlowProvider>
      <DestinationMenu />
    </ReactFlowProvider>,
  );
  act(() => useUiStore.getState().setDestinationMenu({ edges: [edge.id], end: 'target', at: { x: 300, y: 300 } }));
  const field = rendered.getByRole('combobox', { name: 'Find or name a topic' }) as HTMLInputElement;
  const press = (key: string, init: KeyboardEventInit = {}) => act(() => void fireEvent.keyDown(field, { key, ...init }));
  const type = (value: string) => act(() => void fireEvent.change(field, { target: { value } }));
  const rows = () => rendered.queryAllByRole('option').map((row) => row.querySelector('.dc-quick-connect-label')!.textContent);
  const active = () => rendered.container.querySelector('[aria-selected="true"] .dc-quick-connect-label')?.textContent;
  const target = () => store().document.edges.find((entry) => entry.id === edge.id)!.target;
  return { cluster, made, field, press, type, rows, active, target, rendered };
}

beforeEach(() => {
  __resetInteraction();
  store().setDocument(createDocument());
  useUiStore.setState({ destinationMenu: null, reconnectHoverTarget: null });
});

describe('the topics an arrow could mean', () => {
  it('takes the keyboard, starts on where the arrow ends, and Enter there changes nothing', () => {
    const { field, active, press, target, cluster, rows } = mount(['orders.placed', 'orders.paid']);
    expect(document.activeElement).toBe(field);
    expect(rows()).toEqual(['Whole cluster', 'orders.placed', 'orders.paid', 'New topic']);
    expect(active()).toBe('Whole cluster');
    press('Enter');
    expect(target()).toBe(cluster.id);
    expect(useUiStore.getState().destinationMenu).toBeNull();
  });

  it('moves through the rows, round at both ends, and outlines each on the canvas', () => {
    const { active, press, target, made, field } = mount(['orders.placed', 'orders.paid']);
    press('ArrowDown');
    expect(active()).toBe('orders.placed');
    expect(useUiStore.getState().reconnectHoverTarget).toBe(made[0]!.id);
    // Named to a screen reader from the field, which never loses the keyboard.
    expect(document.getElementById(field.getAttribute('aria-activedescendant')!)?.textContent).toContain('orders.placed');
    press('ArrowUp');
    press('ArrowUp');
    expect(active()).toBe('New topic');
    press('Tab', { shiftKey: true });
    expect(active()).toBe('orders.paid');
    press('Enter');
    expect(target()).toBe(made[1]!.id);
    expect(useUiStore.getState().reconnectHoverTarget).toBeNull();
  });

  it('finds and names topics in a cluster that is drawn collapsed, and leaves it so', () => {
    const { cluster, made, press, type, target, rows, active } = mount(['orders.placed', 'orders.paid']);
    act(() => void store().collapseBoundaries([cluster.id], true));
    expect(rows()).toEqual(['Whole cluster', 'orders.placed', 'orders.paid', 'New topic']);
    press('ArrowDown');
    // Its own topic is not on the canvas: what is pointed out is the card it is in.
    expect(active()).toBe('orders.placed');
    expect(useUiStore.getState().reconnectHoverTarget).toBe(cluster.id);
    type('refunds.issued');
    press('Enter');
    const { nodes } = store().document;
    const topic = nodes.find((node) => node.text === 'refunds.issued')!;
    expect(topic.parentId).toBe(cluster.id);
    expect(target()).toBe(topic.id);
    expect(nodes.find((node) => node.id === cluster.id)!.folded).toBeDefined();
    // One step, and the arrow is at the cluster again with the topic gone.
    act(() => store().undo());
    expect(target()).toBe(cluster.id);
    expect(store().document.nodes.filter((node) => node.parentId === cluster.id).map((node) => node.id)).toEqual(made.map((node) => node.id));
  });

  it('finds one topic among many, and names a new one when there is none', () => {
    const many = Array.from({ length: 40 }, (_, i) => `orders.${String(i).padStart(2, '0')}`);
    const { type, rows, active, press, target, made } = mount([...many.slice(0, 20), 'payments.settled', ...many.slice(20)]);
    type('settled');
    expect(rows()).toEqual(['payments.settled', 'New topic “settled”']);
    expect(active()).toBe('payments.settled');
    // The name of one that is there makes no second one.
    type('Payments.Settled');
    expect(rows()).toEqual(['payments.settled']);
    press('Enter');
    expect(target()).toBe(made[20]!.id);
  });

  it('lists what answers as it is drawn, not the shortest name first', () => {
    const { type, rows } = mount(['shipping.created', 'orders.created', 'shipping.updated', 'shipping.failed']);
    type('ship');
    expect(rows()).toEqual(['shipping.created', 'shipping.updated', 'shipping.failed', 'New topic “ship”']);
  });

  it('makes the topic that was typed', () => {
    const { type, press, target } = mount(['orders.placed']);
    type('  refunds.issued ');
    press('Enter');
    expect(store().document.nodes.find((entry) => entry.id === target())?.text).toBe('refunds.issued');
  });

  it('lets go on Escape and on a press anywhere else, with the arrow as it was', async () => {
    const { press, target, cluster, rendered } = mount(['orders.placed']);
    press('ArrowDown');
    press('Escape');
    expect(target()).toBe(cluster.id);
    expect(rendered.queryByRole('dialog')).toBeNull();
    const edge = store().document.edges[0]!;
    act(() => useUiStore.getState().setDestinationMenu({ edges: [edge.id], end: 'target', at: { x: 300, y: 300 } }));
    await act(() => new Promise((done) => setTimeout(done, 5)));
    act(() => void fireEvent.pointerDown(document.body));
    expect(rendered.queryByRole('dialog')).toBeNull();
    expect(target()).toBe(cluster.id);
  });

  it('closes when the arrow it is about is undone', () => {
    const { rendered } = mount(['orders.placed']);
    act(() => store().undo());
    expect(rendered.queryByRole('dialog')).toBeNull();
    expect(useUiStore.getState().destinationMenu).toBeNull();
  });
});
