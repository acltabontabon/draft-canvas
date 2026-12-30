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
