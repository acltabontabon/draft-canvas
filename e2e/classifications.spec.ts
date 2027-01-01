import { expect, test, type Page } from '@playwright/test';
import type { DraftDocument } from '../src/document/types';
import { connect, create, newCanvas } from './canvas';

/**
 * Classifications: what a person declares a shape or a Boundary to be, whatever it stands in. Nothing of
 * them is on the canvas until one is declared, and what lights is only what was written.
 */
const declared = (page: Page) =>
  page.evaluate(async () => {
    const { useEditorStore } = await import('/src/store/editorStore.ts');
    const { nodes } = useEditorStore.getState().document as DraftDocument;
    return nodes.map(({ classifications }) => classifications ?? null);
  });
const tags = (page: Page) => page.locator('.dc-class-tag');
const legend = (page: Page) => page.getByRole('region', { name: 'Classifications' });
const shape = (page: Page, index: number) => page.locator('.react-flow__node').nth(index);

/** Opens the palette on what is selected and runs what `typed` finds first. */
async function run(page: Page, typed: string) {
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByRole('combobox', { name: 'Search commands' }).fill(typed);
  await page.keyboard.press('Enter');
}
async function classifyAs(page: Page, value: string) {
  await run(page, 'classify');
  await page.getByRole('combobox', { name: /^Classify / }).fill(value);
  await page.keyboard.press('Enter');
}

test('a shape is classified from the keyboard, and the connectors between two values can be picked out', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await newCanvas(page, 'Zones');
  await create(page, 'Service', { x: 260, y: 300 });
  await create(page, 'Service', { x: 640, y: 300 });
  await create(page, 'Service', { x: 1020, y: 300 });
  await connect(page, 0, 1);
  await page.keyboard.press('Escape');
  await connect(page, 1, 2);
  await page.keyboard.press('Escape');

  // Nothing of it is there until something is declared.
  await expect(tags(page)).toHaveCount(0);
  await expect(legend(page)).toHaveCount(0);
  await shape(page, 0).click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: /Classify/ })).toHaveCount(0);
  await page.keyboard.press('Escape');

  await shape(page, 0).click();
  await classifyAs(page, 'ncde');
  await expect(tags(page)).toHaveCount(1);
  await expect(legend(page).getByRole('button', { name: 'NCDE, 1 element' })).toBeVisible();

  // Two at once, one step to undo.
  await page.keyboard.press('Escape');
  await shape(page, 1).click();
  await shape(page, 2).click({ modifiers: ['Shift'] });
  await classifyAs(page, 'cde');
  expect(await declared(page)).toEqual([{ 'Security zone': 'NCDE' }, { 'Security zone': 'CDE' }, { 'Security zone': 'CDE' }]);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(tags(page)).toHaveCount(1);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(tags(page)).toHaveCount(3);

  const between = legend(page).getByRole('button', { name: 'Between CDE and NCDE, 1 connector' });
  await between.click();
  await expect(between).toHaveAttribute('aria-pressed', 'true');
  const lit = () => page.locator('.react-flow__edge').evaluateAll((edges) => edges.map((edge) => Number(getComputedStyle(edge.querySelector('.dc-edge-line')!.closest('g')!).opacity)));
  await expect.poll(async () => { const [first, second] = await lit(); return first! > second!; }).toBe(true);

  // One thing at a time: the light, the two shapes still selected, then the legend. The diagram is as it was.
  await page.keyboard.press('Escape');
  await expect(between).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Escape');
  await expect(legend(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(legend(page)).toHaveCount(0);
  await expect(tags(page)).toHaveCount(0);
  expect(await declared(page)).toEqual([{ 'Security zone': 'NCDE' }, { 'Security zone': 'CDE' }, { 'Security zone': 'CDE' }]);
});

test('a classification typed by its name opens its values, and declares none of them', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await newCanvas(page, 'By name');
  await create(page, 'Service', { x: 400, y: 320 });
  await create(page, 'Service', { x: 800, y: 320 });
  await shape(page, 0).click();
  await classifyAs(page, 'cde');
  await page.keyboard.press('Escape');

  await shape(page, 1).click();
  await classifyAs(page, 'security zone');
  await expect(page.getByRole('combobox', { name: 'Security zone' })).toBeFocused();
  expect(await declared(page)).toEqual([{ 'Security zone': 'CDE' }, null]);
  await page.keyboard.type('nc');
  await page.keyboard.press('Enter');
  expect(await declared(page)).toEqual([{ 'Security zone': 'CDE' }, { 'Security zone': 'NCDE' }]);
});

test('a Boundary is classified alone, and what is in it only when asked', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await newCanvas(page, 'Scope');
  await create(page, 'Service', { x: 400, y: 320 });
  await shape(page, 0).click();
  await page.keyboard.press('ControlOrMeta+g');
  await page.keyboard.press('Escape');
  const boundary = page.locator('.react-flow__node').filter({ has: page.locator('.dc-node[data-type="group"]') });
  const box = (await boundary.boundingBox())!;
  await page.mouse.click(box.x + box.width - 6, box.y + box.height - 6);
  await classifyAs(page, 'Card data: Holds PAN');
  const values = async () => (await declared(page)).filter(Boolean);
  await expect.poll(values).toEqual([{ 'Card data': 'Holds PAN' }]);
  await page.getByRole('button', { name: 'Classify what is inside…' }).click();
  await page.keyboard.press('Enter');
  await expect.poll(values).toEqual([{ 'Card data': 'Holds PAN' }, { 'Card data': 'Holds PAN' }]);
});

test('a presenter keeps the legend, and a reader finds it by its button', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await newCanvas(page, 'Reading zones');
  await create(page, 'Service', { x: 360, y: 320 });
  await create(page, 'Service', { x: 760, y: 320 });
  await shape(page, 0).click();
  await classifyAs(page, 'dmz');
  await page.keyboard.press('Escape');
  await run(page, 'present');
  await expect(page.locator('.dc-present-exit')).toBeVisible();
  await expect(legend(page)).toBeVisible();
  // Looking only: nothing here opens the names.
  await expect(legend(page).getByRole('button', { name: 'Rename or remove…' })).toHaveCount(0);
  await legend(page).getByRole('button', { name: 'DMZ, 1 element' }).click();
  await expect(legend(page).getByRole('button', { name: 'DMZ, 1 element' })).toHaveAttribute('aria-pressed', 'true');

  await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/store/editorStore.ts');
    const { useUiStore } = await import('/src/store/uiStore.ts');
    useEditorStore.getState().setMode('edit');
    useUiStore.getState().setClassView(null);
    useUiStore.getState().setReadOnly({ sharedTitle: 'Reading zones' });
  });
  const toggle = page.getByRole('button', { name: 'Classifications', exact: true });
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(tags(page)).toHaveCount(0);
  await toggle.click();
  await expect(tags(page)).toHaveCount(1);
  await expect(legend(page)).toBeVisible();
  await shape(page, 0).click();
  await expect(page.getByRole('region', { name: 'Element details' })).toContainText('Security zone: DMZ');
  await toggle.click();
  await expect(legend(page)).toHaveCount(0);
});
