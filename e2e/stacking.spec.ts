import { expect, test, type Page } from '@playwright/test';
import { createDocument, createEdge, createNode } from '../src/document/factory';
import { serializeDocument } from '../src/export/project';
import { cameraAtRest } from './canvas';

/**
 * What lies in front of what as shapes are selected and carried. `tests/canvas-stacking.test.ts` has
 * the rule; here is that the canvas asks it again at the moments its answer changes, which it once
 * did not: React Flow says a drag has begun before it says the shape is selected.
 */

function diagram() {
  const sequence = createNode({ id: 'sequence', type: 'sequence', x: 500, y: 80, z: 1 });
  sequence.sequence = { participants: [{ id: 'checkout', name: 'Checkout', type: 'service' }, { id: 'payments', name: 'Payments', type: 'service' }], items: [] };
  return {
    ...createDocument('Stacking'),
    nodes: [
      createNode({ id: 'orders', type: 'service', x: 60, y: 160, text: 'Orders' }),
      createNode({ id: 'stock', type: 'service', x: 60, y: 420, text: 'Stock' }),
      sequence,
    ],
    edges: [
      createEdge({ id: 'into', source: 'orders', target: 'sequence', targetAnchor: { side: 'left', offset: 0.5, participantId: 'checkout' } }),
      createEdge({ id: 'plain', source: 'orders', target: 'stock' }),
    ],
  };
}

const shape = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
const heightOf = (page: Page, id: string) => shape(page, id).evaluate((element) => Number(element.style.zIndex));
const lineHeightOf = (page: Page, id: string) =>
  page.locator(`.react-flow__edge[data-id="${id}"]`).evaluate((element) => Number((element.closest('svg') as SVGSVGElement).style.zIndex));

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.setInputFiles('input[type="file"]', { name: 'stacking.draftcanvas', mimeType: 'application/json', buffer: Buffer.from(serializeDocument(diagram())) });
  await expect(page.locator('.dc-editor')).toBeVisible();
  await cameraAtRest(page);
});

test('a connector drawn into a sequence stays in front of it when the sequence is selected', async ({ page }) => {
  const box = (await shape(page, 'sequence').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + 8);
  await expect(shape(page, 'sequence')).toHaveClass(/(^| )selected( |$)/);
  await expect.poll(async () => (await lineHeightOf(page, 'into')) > (await heightOf(page, 'sequence'))).toBe(true);
});

test('a carried shape has a layer of its own, with its connectors in front of it until it is let go', async ({ page }) => {
  const box = (await shape(page, 'orders').boundingBox())!;
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  expect(await lineHeightOf(page, 'plain')).toBe(0);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + 40, at.y + 30, { steps: 8 });
  // On the diagram's own layer, every frame of a drag painted all that lay round the shape again.
  await expect(shape(page, 'orders')).toHaveCSS('will-change', 'transform');
  await expect.poll(async () => (await lineHeightOf(page, 'plain')) > (await heightOf(page, 'orders'))).toBe(true);
  await page.mouse.up();
  await expect(shape(page, 'orders')).toHaveCSS('will-change', 'auto');
  await expect.poll(() => lineHeightOf(page, 'plain')).toBe(0);
});
