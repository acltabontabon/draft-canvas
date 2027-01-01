import { expect, test, type Page } from '@playwright/test';
import { create, newCanvas } from './canvas';
import { pullFromHandle } from './nested';
import type { DraftDocument } from '../src/document/types';

/**
 * Boundaries that know what they are: a cluster comes with its first topic, an arrow ends at the
 * Boundary it is let go on, and a name says which kind a Boundary could be without making it one.
 */

const read = (page: Page) =>
  page.evaluate(async () => {
    const { useEditorStore } = await import('/src/store/editorStore.ts');
    const { nodes, edges } = useEditorStore.getState().document as DraftDocument;
    return {
      nodes: nodes.map(({ id, type, text, parentId, boundaryPreset, technology, accent, x, y, width, height }) => ({ id, type, text, parentId, boundaryPreset, technology, accent, x, y, width, height })),
      edges: edges.map(({ source, target, semantic }) => ({ source, target, semantic })),
    };
  });

async function pick(page: Page, query: string, option: RegExp, at: { x: number; y: number }) {
  await page.getByRole('button', { name: /^All shapes$| — all shapes$/ }).click();
  await page.getByRole('combobox', { name: 'Search shapes' }).fill(query);
  await page.getByRole('option', { name: option }).first().click();
  const pane = (await page.locator('.react-flow__pane').boundingBox())!;
  await page.mouse.click(pane.x + at.x, pane.y + at.y);
}

const box = async (page: Page, id: string) => (await page.locator(`.react-flow__node[data-id="${id}"]`).boundingBox())!;

test('a cluster arrives with its first topic, takes another, and arrows end at either', async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 950 });
  await newCanvas(page, 'Clusters');
  await create(page, 'Service', { x: 260, y: 420 });
  await pick(page, 'msk', /Amazon MSK cluster/, { x: 850, y: 380 });

  // What is being named is the topic: the cluster already has a name.
  const name = page.locator('.dc-node-editor');
  await expect(name).toBeFocused();
  await page.keyboard.type('orders.placed');
  await page.keyboard.press('Enter');

  const made = await read(page);
  const cluster = made.nodes.find((node) => node.boundaryPreset === 'cluster')!;
  const service = made.nodes.find((node) => node.type === 'service')!;
  const topic = made.nodes.find((node) => node.type === 'queue')!;
  expect(cluster).toMatchObject({ text: 'Amazon MSK', technology: 'Amazon MSK', accent: 'violet' });
  expect(topic).toMatchObject({ text: 'orders.placed', parentId: cluster.id });

  // Another, from the cluster itself.
  const frame = await box(page, cluster.id);
  await page.mouse.click(frame.x + frame.width - 24, frame.y + frame.height - 12);
  await page.getByRole('button', { name: 'Add topic' }).click();
  await expect(name).toBeFocused();
  await page.keyboard.type('orders.paid');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await read(page)).nodes.filter((node) => node.parentId === cluster.id).map((node) => node.text)).toEqual(['orders.placed', 'orders.paid']);

  // An arrow to a topic ends at the topic, one to the cluster's own floor at the cluster.
  const to = async (point: { x: number; y: number }) => {
    await page.keyboard.press('Escape');
    expect(await pullFromHandle(page, service.id)).toEqual({ outcome: 'started' });
    await page.mouse.move(point.x, point.y, { steps: 10 });
  };
  const target = await box(page, topic.id);
  await to({ x: target.x + target.width / 2, y: target.y + target.height / 2 });
  await expect(page.locator('[data-connect-into]')).toHaveCount(0);
  await page.mouse.up();
  const now = await box(page, cluster.id);
  await to({ x: now.x + now.width - 16, y: now.y + now.height - 14 });
  await expect(page.locator(`[data-connect-into][data-id="${cluster.id}"]`)).toBeVisible();
  await page.mouse.up();
  await expect(page.locator('[data-connect-into]')).toHaveCount(0);
  expect((await read(page)).edges).toEqual([
    { source: service.id, target: topic.id, semantic: 'publishes' },
    { source: service.id, target: cluster.id, semantic: 'publishes' },
  ]);
  await expect(page.locator('.dc-edge-entry')).toHaveCount(1);
  await page.keyboard.press('Escape');

  // Each step is one step back, the cluster and its first topic together.
  const { length } = (await read(page)).edges;
  for (let step = 0; step < length + 2; step++) await page.keyboard.press('ControlOrMeta+z');
  await page.keyboard.press('ControlOrMeta+z');
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await read(page)).nodes.map((node) => node.type)).toEqual(['service']);
});

test('an arrow to a cluster asks which topic it means, from the keyboard, and never has to be answered', async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 950 });
  await newCanvas(page, 'Which topic');
  const ids = await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/store/editorStore.ts');
    const store = useEditorStore.getState();
    const orders = store.addNode({ type: 'service', serviceKind: 'api', x: 0, y: 160, text: 'Orders' })!;
    const cluster = store.addNode({ type: 'group', x: 520, y: 0, width: 320, height: 420, text: 'Events', technology: 'Apache Kafka', boundaryPreset: 'cluster' })!;
    const placed = store.addInside(cluster.id, { type: 'queue', queueKind: 'stream', text: 'orders.placed' }, 'Add topic')!;
    const paid = useEditorStore.getState().addInside(cluster.id, { type: 'queue', queueKind: 'stream', text: 'orders.paid' }, 'Add topic')!;
    store.setSelection({ nodes: [], edges: [] });
    return { orders: orders.id, cluster: cluster.id, placed: placed.id, paid: paid.id };
  });
  await page.keyboard.press('Shift+1');
  await page.waitForTimeout(900);
  const drop = async () => {
    const frame = await box(page, ids.cluster);
    expect(await pullFromHandle(page, ids.orders)).toEqual({ outcome: 'started' });
    await page.mouse.move(frame.x + frame.width - 16, frame.y + frame.height - 14, { steps: 10 });
    await page.mouse.up();
  };
  const menu = page.getByRole('dialog', { name: 'Which topic?' });
  const field = menu.getByRole('combobox', { name: 'Find or name a topic' });
  const ends = async () => (await read(page)).edges.map((edge) => edge.target);

  // The arrow is there already; leaving the list leaves it at the cluster.
  await drop();
  await expect(field).toBeFocused();
  expect(await ends()).toEqual([ids.cluster]);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  expect(await ends()).toEqual([ids.cluster]);
  await page.keyboard.press('ControlOrMeta+z');
  expect(await ends()).toEqual([]);

  // Found by a few letters, with its shape outlined where it stands, and one step back for both.
  await drop();
  await expect(field).toBeFocused();
  await page.keyboard.type('paid');
  await expect(menu.getByRole('option', { selected: true })).toContainText('orders.paid');
  await expect(page.locator(`.react-flow__node[data-id="${ids.paid}"] [data-reconnect-target='true']`)).toBeVisible();
  await page.keyboard.press('Enter');
  await expect.poll(ends).toEqual([ids.paid]);
  await page.keyboard.press('ControlOrMeta+z');
  expect(await ends()).toEqual([]);

  // A name that is not there is a new topic, in the cluster and joined.
  await drop();
  await expect(field).toBeFocused();
  await page.keyboard.type('orders.refunded');
  await page.keyboard.press('Enter');
  await expect(menu).toHaveCount(0);
  const made = (await read(page)).nodes.find((node) => node.text === 'orders.refunded')!;
  expect(made.parentId).toBe(ids.cluster);
  expect(await ends()).toEqual([made.id]);

  // And changed later from the connector's own panel.
  await page.locator('.react-flow__pane').click({ position: { x: 40, y: 700 } });
  await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/store/editorStore.ts');
    const store = useEditorStore.getState();
    store.setSelection({ nodes: [], edges: [store.document.edges[0]!.id] });
  });
  await page.getByRole('button', { name: 'Topic: orders.refunded' }).click();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(menu.getByRole('option', { selected: true })).toContainText('orders.placed');
  await page.keyboard.press('Enter');
  await expect.poll(ends).toEqual([ids.placed]);
});

test('a name offers the kind it says, and makes the boundary one only when asked', async ({ page }) => {
  await newCanvas(page, 'Offers');
  await pick(page, 'boundary', /Boundary/, { x: 500, y: 350 });
  const name = page.locator('.dc-node-editor');
  await expect(name).toBeFocused();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Shop VPC');
  const offer = page.locator('.dc-boundary-offer');
  await expect(offer).toHaveText(/Make it: Network/);
  await page.keyboard.press('Enter');
  expect((await read(page)).nodes[0]).toMatchObject({ text: 'Shop VPC', boundaryPreset: 'boundary' });

  await page.keyboard.press('Enter');
  await expect(name).toBeFocused();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Private subnet');
  await expect(offer).toHaveText(/Private subnet/);
  await page.keyboard.press('Tab');
  await expect(name).toHaveCount(0);
  expect((await read(page)).nodes[0]).toMatchObject({ text: 'Private subnet', boundaryPreset: 'private-subnet', accent: 'blue' });
});

test('empty space in the shape\'s own boundary still asks what to make, and ⌥ asks anywhere', async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 950 });
  await newCanvas(page, 'Own boundary');
  await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/store/editorStore.ts');
    const store = useEditorStore.getState();
    const vpc = store.addNode({ type: 'group', x: 0, y: 0, width: 420, height: 320, text: 'VPC', boundaryPreset: 'network' });
    store.addNode({ type: 'group', x: 640, y: 0, width: 320, height: 320, text: 'Partner', boundaryPreset: 'network' });
    store.addNode({ type: 'service', x: 60, y: 90, text: 'Orders', parentId: vpc.id });
    store.setSelection({ nodes: [], edges: [] });
  });
  await page.keyboard.press('Shift+1');
  // The camera is still on its way: a press aimed at a moving shape misses it.
  await page.waitForTimeout(900);
  const { nodes } = await read(page);
  const [vpc, partner, orders] = nodes;
  const drop = async (id: string, modifier?: 'Alt') => {
    const frame = await box(page, id);
    expect(await pullFromHandle(page, orders!.id)).toEqual({ outcome: 'started' });
    if (modifier) await page.keyboard.down(modifier);
    await page.mouse.move(frame.x + frame.width * 0.8, frame.y + frame.height * 0.85, { steps: 10 });
    await page.mouse.up();
    if (modifier) await page.keyboard.up(modifier);
  };
  const menu = page.locator('.dc-quick-connect, [data-quick-connect], .dc-context-menu').first();
  await drop(vpc!.id);
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await drop(partner!.id, 'Alt');
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  expect((await read(page)).edges).toEqual([]);
  await drop(partner!.id);
  await expect.poll(async () => (await read(page)).edges).toEqual([{ source: orders!.id, target: partner!.id, semantic: 'enters' }]);
});

test('a network is filled from its own tiles, and a shape is moved between boundaries by name', async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 950 });
  await newCanvas(page, 'Nested');
  await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/store/editorStore.ts');
    const store = useEditorStore.getState();
    store.addNode({ type: 'group', x: 0, y: 0, width: 420, height: 320, text: 'Shop VPC', boundaryPreset: 'network' });
    store.addNode({ type: 'group', x: 1000, y: 0, width: 420, height: 320, text: 'Partner VPC', boundaryPreset: 'network' });
    store.addNode({ type: 'service', x: 640, y: 620, text: 'Orders' });
    store.setSelection({ nodes: [], edges: [] });
  });
  await page.keyboard.press('Shift+1');
  await page.waitForTimeout(900);
  const named = async (text: string) => (await read(page)).nodes.find((node) => node.text === text)!;
  const press = async (text: string, button: 'left' | 'right' = 'left') => {
    const frame = await box(page, (await named(text)).id);
    await page.mouse.click(frame.x + frame.width / 2, frame.y + frame.height / 2, { button });
  };

  await press('Shop VPC');
  await page.getByRole('button', { name: 'Add private subnet' }).click();
  await expect(page.locator('.dc-node-editor')).toBeFocused();
  await page.keyboard.type('App subnet');
  await page.keyboard.press('Enter');
  const [vpc, subnet] = [await named('Shop VPC'), await named('App subnet')];
  expect(subnet).toMatchObject({ boundaryPreset: 'private-subnet', accent: 'blue', parentId: vpc.id });

  // Through the menu's one row, from the keyboard: the list has the boundary's path beside its name.
  await page.keyboard.press('Escape');
  await press('Orders', 'right');
  await page.getByRole('menuitem', { name: 'Put in boundary…' }).click();
  await page.keyboard.type('app sub');
  await expect(page.getByRole('option', { name: /App subnet/ }).first()).toContainText('Shop VPC');
  await page.keyboard.press('Enter');
  expect((await named('Orders')).parentId).toBe(subnet.id);

  // It says where it is, and each name goes there.
  const within = page.getByRole('navigation', { name: 'Boundaries around it' });
  await expect(within).toHaveText(/In\s*Shop VPC\s*›\s*App subnet/);
  await within.getByRole('button', { name: 'Shop VPC' }).click();
  await expect(page.locator(`.react-flow__node[data-id="${vpc.id}"]`)).toHaveClass(/selected/);

  // One step: out of the subnet again.
  await page.keyboard.press('ControlOrMeta+z');
  expect((await named('Orders')).parentId).toBeUndefined();
});

test('what is added by name goes in the boundary that is selected, and who calls it stands outside', async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 950 });
  await newCanvas(page, 'By name');
  await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/store/editorStore.ts');
    const store = useEditorStore.getState();
    const vpc = store.addNode({ type: 'group', x: 0, y: 0, width: 420, height: 320, text: 'Shop VPC', boundaryPreset: 'network' });
    store.addNode({ type: 'group', x: 40, y: 70, width: 240, height: 180, text: 'App subnet', boundaryPreset: 'private-subnet', parentId: vpc.id });
    store.setSelection({ nodes: [], edges: [] });
  });
  await page.keyboard.press('Shift+1');
  await page.waitForTimeout(900);
  const named = async (text: string) => (await read(page)).nodes.find((node) => node.text === text)!;
  /** Selects a boundary by its own floor, takes the pointer off the canvas, and adds what `typed` finds. */
  const addTo = async (boundary: string, typed: string, name: string) => {
    const frame = await box(page, (await named(boundary)).id);
    await page.mouse.click(frame.x + frame.width - 14, frame.y + frame.height - 14);
    await page.mouse.move(700, 4);
    await page.keyboard.press('ControlOrMeta+k');
    await page.getByRole('combobox', { name: 'Search commands' }).fill(typed);
    await page.keyboard.press('Enter');
    await expect(page.locator('.dc-node-editor')).toBeFocused();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type(name);
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await named(name))?.text).toBe(name);
    await page.keyboard.press('Escape');
  };
  const holds = (outer: Awaited<ReturnType<typeof named>>, inner: Awaited<ReturnType<typeof named>>) =>
    inner.x > outer.x && inner.y > outer.y && inner.x + inner.width < outer.x + outer.width && inner.y + inner.height < outer.y + outer.height;

  for (const name of ['Orders API', 'Billing API', 'Search API']) await addTo('App subnet', 'api', name);
  await addTo('Shop VPC', 'internet', 'The internet');

  const [vpc, subnet, internet] = [await named('Shop VPC'), await named('App subnet'), await named('The internet')];
  for (const name of ['Orders API', 'Billing API', 'Search API']) {
    const api = await named(name);
    expect(api.parentId).toBe(subnet.id);
    expect(holds(subnet, api)).toBe(true);
  }
  // It grew for them, and the network round it with it.
  expect(holds(vpc, subnet)).toBe(true);
  expect(internet.parentId).toBeUndefined();
  expect(internet.x + internet.width <= vpc.x || internet.x >= vpc.x + vpc.width || internet.y + internet.height <= vpc.y || internet.y >= vpc.y + vpc.height).toBe(true);
});

test('a cluster is drawn as one shape, says what each line is about, and opens as it was', async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 950 });
  await newCanvas(page, 'Collapsed');
  const ids = await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/store/editorStore.ts');
    const store = useEditorStore.getState();
    const bus = store.addNode({ type: 'group', x: 460, y: 0, width: 320, height: 330, text: 'Event bus', boundaryPreset: 'cluster', technology: 'Amazon MSK' });
    const [placed, paid] = ['orders.placed', 'orders.paid'].map((text, i) => store.addNode({ type: 'queue', queueKind: 'stream', text, x: 520, y: 80 + i * 120, parentId: bus.id }));
    const orders = store.addNode({ type: 'service', serviceKind: 'api', x: 0, y: 120, text: 'Orders API' });
    const ledger = store.addNode({ type: 'service', serviceKind: 'worker', x: 1080, y: 120, text: 'Ledger' });
    const joined = [placed, paid].map((topic) => store.connect(orders.id, topic!.id)!.id);
    store.connect(paid!.id, ledger.id);
    store.setSelection({ nodes: [], edges: [] });
    return { bus: bus.id, placed: placed!.id, joined };
  });
  await page.keyboard.press('Shift+1');
  await page.waitForTimeout(900);
  const before = await read(page);
  const node = (id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);

  // A diagram at rest shows no control for it. The one on the cluster comes with the pointer.
  await page.mouse.move(20, 500);
  await expect(page.getByRole('button', { name: 'Collapse Event bus' })).toHaveCount(0);
  const frame = await box(page, ids.bus);
  await page.mouse.move(frame.x + frame.width / 2, frame.y + frame.height - 12);
  await page.getByRole('button', { name: 'Collapse Event bus' }).click();
  await expect(node(ids.placed)).toHaveCount(0);
  await expect(node(ids.bus)).toContainText('2 topics');
  await expect(page.locator('.react-flow__edge')).toHaveCount(2);
  const line = page.getByText('publishes to orders.placed, orders.paid', { exact: true });
  await expect(line).toBeVisible();
  // None of it is in the diagram: the arrows still end at the topics.
  expect((await read(page)).edges).toEqual(before.edges);

  // The line is two connectors, and Delete takes the one it names.
  await line.click();
  const panel = page.getByRole('toolbar', { name: 'Connector options' });
  await expect(panel).toContainText('One of 2 on this line');
  await panel.getByRole('button', { name: /^Connector, one of 2 on this line/ }).click();
  await page.getByRole('option', { name: 'publishes to orders.paid' }).click();
  await expect(page.getByText('publishes to orders.paid', { exact: true }).first()).toBeVisible();
  await expect(line).toHaveCount(0);
  await page.locator('.dc-canvas').focus();
  await page.keyboard.press('Delete');
  await expect.poll(async () => (await read(page)).edges.length).toBe(before.edges.length - 1);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await read(page)).edges).toEqual(before.edges);

  // Opened from the card's own panel: every shape is back where it was.
  await page.keyboard.press('Escape');
  await node(ids.bus).click({ position: { x: 60, y: 50 } });
  await page.getByRole('button', { name: 'Expand', exact: true }).click();
  await expect(node(ids.placed)).toBeVisible();
  expect(await read(page)).toEqual(before);
});

test('what is asked and noted about a topic is found at its collapsed cluster, by the author and by a reader', async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 950 });
  await newCanvas(page, 'Asked');
  const ids = await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/store/editorStore.ts');
    const store = useEditorStore.getState();
    const bus = store.addNode({ type: 'group', x: 460, y: 0, width: 320, height: 330, text: 'Event bus', boundaryPreset: 'cluster', technology: 'Amazon MSK' });
    const [placed, paid] = ['orders.placed', 'orders.paid'].map((text, i) => store.addNode({ type: 'queue', queueKind: 'stream', text, x: 520, y: 80 + i * 120, parentId: bus.id }));
    const orders = store.addNode({ type: 'service', serviceKind: 'api', x: 0, y: 120, text: 'Orders API' });
    store.connect(orders.id, placed!.id);
    store.updateNodeById(paid!.id, { attachments: [{ id: 'kept-note', type: 'note', title: 'Retention', text: 'Kept for seven days.' }] }, 'Add note');
    store.addOpenPoint('awaiting', [{ kind: 'node', id: placed!.id }], 'Who owns its schema?');
    store.collapseBoundaries([bus.id], true);
    store.setSelection({ nodes: [], edges: [] });
    return { bus: bus.id };
  });
  await page.keyboard.press('Shift+1');
  await page.waitForTimeout(900);

  await page.locator('.dc-open-point-marker').click();
  const asked = page.locator('.dc-open-point-popover');
  await expect(asked).toHaveAttribute('aria-label', 'Open points for Event bus');
  await expect(asked).toContainText('About orders.placed');
  await page.keyboard.press('Escape');
  await expect(asked).toHaveCount(0);

  const url = await page.evaluate(async () => {
    const { fileOf, useEditorStore } = await import('/src/store/editorStore.ts');
    const { encodeShareLink } = await import('/src/share/link.ts');
    const result = await encodeShareLink(fileOf(useEditorStore.getState()), location.href);
    if (!('url' in result)) throw new Error('Expected a link');
    return result.url;
  });
  await page.goto(url);
  // A reader has the drawing the author left: one shape, with no control to open it.
  const card = page.locator(`.react-flow__node[data-id="${ids.bus}"]`);
  await expect(card).toContainText('2 topics');
  await expect(page.getByRole('button', { name: /Event bus$/ }).and(page.locator('.dc-fold-toggle'))).toHaveCount(0);
  await page.getByRole('button', { name: /^Attachments on Event bus/ }).click();
  const detail = page.locator('.dc-reader-attachment-card');
  await expect(detail).toContainText('Kept for seven days.');
  await expect(detail.locator('.dc-reader-attachment-owner')).toHaveText('orders.paid');
  await detail.getByRole('button', { name: 'Next attachment', exact: true }).click();
  await expect(detail).toContainText('Who owns its schema?');
  await expect(detail.locator('.dc-reader-attachment-owner')).toHaveText('orders.placed');
});
