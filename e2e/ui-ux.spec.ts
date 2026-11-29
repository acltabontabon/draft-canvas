import { openGallery } from './library';
import { expectSettled } from './save';
import { expect, test, type Page } from '@playwright/test';
import { cameraAtRest, create, newCanvas, nextFrames, presentButton } from './canvas';

async function command(page: Page, name: string) {
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByRole('dialog', { name: 'Commands' }).getByRole('combobox').fill(name);
  await page.keyboard.press('Enter');
}

test('panning and zooming stay inside the canvas without scrolling the page or chrome', async ({ page }) => {
  await newCanvas(page, 'Canvas bounds');
  await create(page, 'Service', { x: 400, y: 300 });
  await page.keyboard.press('Escape');
  await cameraAtRest(page);

  const toolbar = page.locator('.dc-toolbar');
  const dock = page.locator('.dc-canvas-dock-end');
  const toolbarBounds = await toolbar.boundingBox();
  const dockBounds = await dock.boundingBox();
  const viewport = page.locator('.react-flow__viewport');
  const transform = () => viewport.evaluate((element: HTMLElement) => element.style.transform);
  const pageIsContained = () => page.evaluate(() => {
    const root = document.scrollingElement!;
    return root.scrollWidth <= innerWidth && root.scrollHeight <= innerHeight && scrollX === 0 && scrollY === 0;
  });

  await expect.poll(pageIsContained).toBe(true);
  const beforePan = await transform();
  const canvas = (await page.locator('.dc-canvas').boundingBox())!;
  await page.mouse.move(canvas.x + 80, canvas.y + 100);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(canvas.x + canvas.width - 100, canvas.y + canvas.height - 100, { steps: 12 });
  await page.mouse.up({ button: 'middle' });
  await expect.poll(transform).not.toBe(beforePan);
  await cameraAtRest(page);
  await expect.poll(pageIsContained).toBe(true);

  const beforeZoom = await transform();
  await page.getByRole('button', { name: /^\d+%, zoom$/ }).click();
  await page.getByRole('menuitem', { name: /^Zoom in/ }).click();
  await expect.poll(transform).not.toBe(beforeZoom);
  await cameraAtRest(page);
  await expect.poll(pageIsContained).toBe(true);

  // Native scrolling and focus must never displace the toolbar or the zoom control with the drawing.
  await page.evaluate(() => window.scrollTo(500, 500));
  await nextFrames(page);
  await expect.poll(pageIsContained).toBe(true);
  expect(await toolbar.boundingBox()).toEqual(toolbarBounds);
  expect(await dock.boundingBox()).toEqual(dockBounds);
});

test('the library folder trigger toggles its menu closed', async ({ page }) => {
  await newCanvas(page, 'Menu toggle');
  await page.getByRole('button', { name: 'Back to your diagrams' }).click();
  await openGallery(page);
  const trigger = page.getByRole('button', { name: 'Move Menu toggle to a project' });
  await trigger.click();
  await expect(page.getByRole('menu', { name: 'Move to project' })).toBeVisible();
  await trigger.click();
  await expect(page.getByRole('menu', { name: 'Move to project' })).toBeHidden();
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
});

test('keyboard navigation scrolls the project menu to the highlighted row', async ({ page }) => {
  await newCanvas(page, 'Many projects');
  await page.getByRole('button', { name: 'Back to your diagrams' }).click();
  await openGallery(page);
  for (let i = 0; i < 12; i += 1) {
    await page.getByRole('button', { name: 'New project', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'New project', exact: true });
    await dialog.getByLabel('Name').fill(`Project ${String(i).padStart(2, '0')}`);
    await dialog.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(page.getByRole('heading', { name: `Project ${String(i).padStart(2, '0')}`, exact: true })).toBeVisible();
  }
  await page.getByRole('button', { name: 'All diagrams', exact: true }).click();
  await page.getByRole('button', { name: 'Move Many projects to a project' }).click();
  const menu = page.getByRole('menu', { name: 'Move to project' });
  await page.keyboard.press('End');
  await expect(menu.locator('[data-highlighted="true"]')).toHaveText('Project 11');
  await expect.poll(() => menu.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  await expect(menu.locator('[data-highlighted="true"]')).toBeInViewport();
  await page.keyboard.press('Home');
  await expect.poll(() => menu.evaluate((element) => element.scrollTop)).toBeLessThanOrEqual(4);
});

test('Appearance opens beside the canvas from the document menu and the right-click, with no command to type', async ({ page }) => {
  await newCanvas(page, 'Appearance ways in');
  const button = page.getByRole('button', { name: 'Document menu' });
  const panel = page.getByRole('complementary', { name: 'Appearance', exact: true });

  // The menu beside the title: beside the canvas, never a dialog over it, and the keyboard arrives in it.
  await button.click();
  await page.getByRole('menuitem', { name: 'Appearance', exact: true }).click();
  await expect(panel).toBeVisible();
  await expect(panel).toBeFocused();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // Drawn as the sheet it is, down the side of the window: its stylesheet is its own to load, with
  // no Settings dialog on the web to load it.
  expect(await panel.locator('.dc-style-panel-sheet').evaluate((sheet) => getComputedStyle(sheet).position)).toBe('fixed');
  await expect(panel.getByRole('tab', { name: 'Styles', exact: true })).toHaveAttribute('aria-selected', 'true');
  // The canvas's one setting of its own is a page of the same panel.
  await panel.getByRole('tab', { name: 'Canvas', exact: true }).click();
  await expect(panel.getByRole('switch', { name: 'Suggest the next shape while drawing' })).toBeVisible();
  // While it is open the rest of the editor steps back: the tools, Present and Share, history and zoom.
  await expect(page.getByRole('button', { name: 'Share', exact: true })).toBeHidden();
  // Two docks share the class. Each is asked on its own: a locator that matches both is strict.
  await expect(page.locator('.dc-canvas-dock-start')).toBeHidden();
  await expect(page.locator('.dc-canvas-dock-end')).toBeHidden();
  await expect(page.locator('.dc-title-tools')).toBeHidden();
  await expect(page.locator('.dc-toolbar-lead')).toBeVisible();
  // Done brings it all back.
  await panel.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(panel).toBeHidden();
  await expect(page.getByRole('button', { name: 'Share', exact: true })).toBeVisible();
  await expect(page.locator('.dc-canvas-dock-end')).toBeVisible();
  await expect(button).toHaveAttribute('aria-expanded', 'false');

  // A right-click on the empty canvas offers it too.
  await page.locator('.react-flow__pane').click({ button: 'right', position: { x: 300, y: 300 } });
  await page.getByRole('menuitem', { name: /^Appearance/ }).click();
  await expect(panel).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
});

test('Escape during an IME conversion keeps the flow trace in progress', async ({ page }) => {
  await newCanvas(page, 'Trace overlays');
  await command(page, 'Trace a flow');
  const trace = page.getByRole('region', { name: 'Trace a flow', exact: true });
  await expect(trace).toBeVisible();
  await trace.getByLabel('Flow name').fill('Work in progress');
  await trace.getByLabel('Flow name').dispatchEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true });
  await expect(trace).toBeVisible();
  await expect(trace.getByLabel('Flow name')).toHaveValue('Work in progress');
  await trace.getByLabel('Flow name').focus();
  await page.keyboard.press('Escape');
  await expect(trace).toBeHidden();
});

test('a scrollable inspector menu keeps its keyboard highlight visible', async ({ page }) => {
  await newCanvas(page, 'Inspector scrolling');
  await create(page, 'Boundary', { x: 400, y: 300 });
  await page.locator('.dc-node').first().click();
  // Leave enough room for the inspector itself, but force its rich menu to scroll. The canvas
  // now fills the old status-bar row, so this window is shorter than the one that used to scroll.
  await page.setViewportSize({ width: 1280, height: 400 });
  await page.getByRole('button', { name: /^Boundary kind:/ }).click();
  const menu = page.getByRole('listbox', { name: 'Boundary kind', exact: true });
  await expect(menu).toBeVisible();
  const options = menu.getByRole('option');
  for (let i = 1; i < await options.count(); i += 1) await page.keyboard.press('ArrowDown');
  await expect.poll(() => menu.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  const highlighted = menu.locator('[data-highlighted="true"]');
  await expect.poll(() => highlighted.evaluate((element) => {
    const row = element.getBoundingClientRect();
    const list = element.parentElement!.getBoundingClientRect();
    return row.top >= list.top && row.bottom <= list.bottom;
  })).toBe(true);
});

test('long diagram and project names stay readable in narrow layouts', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const title = 'LongDiagramName'.repeat(12);
  await newCanvas(page, title);
  let wideTitleWidth = 0;
  for (const width of [1920, 1280, 768, 375]) {
    await page.setViewportSize({ width, height: 800 });
    const field = page.getByLabel('Diagram title');
    await expect(field).toHaveValue(title);
    await expect.poll(() => field.evaluate((element) => element.scrollHeight <= element.clientHeight + 1)).toBe(true);
    await expect.poll(() => page.locator('.dc-toolbar').evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    await expect.poll(() => page.locator('.dc-toolbar').evaluate((element) => {
      const header = element.getBoundingClientRect();
      const title = element.querySelector('.dc-title-field')!.getBoundingClientRect();
      const lead = element.querySelector('.dc-toolbar-lead')!.getBoundingClientRect();
      const rail = element.querySelector('.dc-create-rail')!.getBoundingClientRect();
      const trail = element.querySelector('.dc-toolbar-trail')!.getBoundingClientRect();
      const canvas = document.querySelector('.dc-canvas')!.getBoundingClientRect();
      const separate = (a: DOMRect, b: DOMRect) => a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
      return title.bottom <= header.bottom && title.right <= lead.right && separate(lead, rail) && separate(lead, trail) && separate(rail, trail) && canvas.top >= header.bottom;
    })).toBe(true);
    const titleWidth = (await field.boundingBox())!.width;
    if (width === 1920) {
      wideTitleWidth = titleWidth;
      expect(wideTitleWidth).toBeGreaterThan(400);
    }
    if (width === 375) expect(titleWidth).toBeLessThan(wideTitleWidth);
  }
  await page.setViewportSize({ width: 375, height: 450 });
  // Before the starters gallery is loaded, one card offers it — folded to a link on a short canvas.
  await expect(page.getByRole('button', { name: /^Browse (the )?starters/ })).toBeVisible();
  await expect.poll(() => page.locator('.dc-empty-stage').evaluate((element) => {
    const stage = element.getBoundingClientRect();
    const canvas = document.querySelector('.dc-canvas')!.getBoundingClientRect();
    return stage.top >= canvas.top && stage.bottom <= canvas.bottom;
  })).toBe(true);
  expect(errors).toEqual([]);
  await page.getByRole('button', { name: 'Back to your diagrams' }).click();
  await openGallery(page);
  const name = page.locator('.dc-library-item-title');
  await expect(name).toHaveText(title);
  await expect.poll(() => name.evaluate((element) => element.scrollWidth <= element.clientWidth + 1 && element.scrollHeight <= element.clientHeight + 1)).toBe(true);
  await page.getByRole('button', { name: 'New project', exact: true }).click();
  const project = 'LongProjectName'.repeat(6);
  const dialog = page.getByRole('dialog', { name: 'New project', exact: true });
  await dialog.getByLabel('Name').fill(project);
  await dialog.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(page.getByRole('heading', { name: project, exact: true })).toBeVisible();
  const projectName = page.locator('.dc-sidebar-project-name');
  await expect(projectName).toHaveText(project);
  await expect.poll(() => projectName.evaluate((element) => element.scrollWidth <= element.clientWidth + 1 && element.scrollHeight <= element.clientHeight + 1)).toBe(true);
});

test('a long edited shape name grows its box and stays complete after reload', async ({ page }) => {
  await newCanvas(page, 'Flexible names');
  await create(page, 'Service', { x: 320, y: 300 });
  const title = 'LongArchitectureName'.repeat(8);
  const node = page.locator('.dc-node').first();
  await node.dblclick();
  await page.locator('.dc-node-editor').fill(title);
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect(node.locator('.dc-node-surface')).toHaveText(title);
  await expectSettled(page);
  await page.reload();
  await expect(page.locator('.dc-editor')).toBeVisible();
  await expect(page.locator('.dc-node-surface')).toHaveText(title);
});

test('an existing small shape can fit its full label from the palette', async ({ page }) => {
  await newCanvas(page, 'Saved label');
  const title = 'LongSavedArchitectureName'.repeat(6);
  await page.evaluate(async (text) => {
    const { useEditorStore } = await import('/src/store/editorStore.ts');
    useEditorStore.getState().addNode({ type: 'service', x: 260, y: 230, text });
  }, title);
  const node = page.locator('.dc-node').first();
  await expect(node.locator('.dc-node-surface')).toContainText('…');
  await node.click();
  await command(page, 'Fit shapes to text');
  await expect(node.locator('.dc-node-surface')).toHaveText(title);
});

test('long presentation details remain scrollable within the camera footprint', async ({ page }) => {
  await newCanvas(page, 'Long presentation details');
  const caption = 'A complete explanation of this handoff. '.repeat(12);
  const title = 'LongFlowName'.repeat(8);
  const nextTitle = 'NextFlowName'.repeat(8);
  await page.evaluate(async ({ text, title, nextTitle }) => {
    const { useEditorStore } = await import('/src/store/editorStore.ts');
    const state = useEditorStore.getState();
    const a = state.addNode({ type: 'service', x: 200, y: 200, text: 'Sender' });
    const b = state.addNode({ type: 'service', x: 500, y: 200, text: 'Receiver' });
    const edge = state.connect(a.id, b.id)!;
    const flow = state.createFlow(title)!;
    state.addEdgeToFlow(flow, edge.id, text);
    const returnEdge = state.connect(b.id, a.id)!;
    state.addEdgeToFlow(flow, returnEdge.id, text);
    const nextFlow = state.createFlow(nextTitle)!;
    state.addEdgeToFlow(nextFlow, returnEdge.id, text);
    state.setSelectedFlowId(flow);
  }, { text: caption, title, nextTitle });
  await presentButton(page).click();
  await page.keyboard.press('ArrowRight');
  const details = page.getByRole('region', { name: 'Step details' });
  await expect(page.locator('.dc-explain-flow-title')).toHaveText(title);
  await expect.poll(() => page.locator('.dc-explain-flow-title').evaluate((element) => element.getBoundingClientRect().width)).toBeGreaterThan(100);
  await page.setViewportSize({ width: 375, height: 760 });
  await expect.poll(() => page.locator('.dc-explain-bar').evaluate((element) => element.getBoundingClientRect().height)).toBeLessThanOrEqual(104);
  await page.getByRole('button', { name: 'Exit', exact: true }).focus();
  await expect(page.getByRole('button', { name: 'Exit', exact: true })).toBeInViewport();
  await expect(details.locator('.dc-present-text')).toHaveText(caption.trim());
  // Within the corner the camera keeps clear for it (CAPTION_SIZE, 224px): an ordinary step fits whole.
  await expect.poll(() => details.evaluate((element) => element.getBoundingClientRect().height)).toBeLessThanOrEqual(224);
  await details.getByRole('button', { name: 'Read full step details' }).click();
  await expect(details).toBeFocused();
  await page.keyboard.press('End');
  await expect.poll(() => details.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  await expect(details.locator('.dc-present-eyebrow')).toContainText('Step 1 of 2');
  await page.keyboard.press('ArrowRight');
  await expect(details.locator('.dc-present-eyebrow')).toContainText('Step 2 of 2');
  await expect(details).toBeFocused();
  await expect.poll(() => details.evaluate((element) => element.scrollTop)).toBe(0);
  // Linux browsers animate keyboard scrolling. Exercise an in-flight scroll explicitly too,
  // so advancing cannot let motion from the old explanation finish inside the next one.
  await details.evaluate((element) => element.scrollTo({ top: element.scrollHeight, behavior: 'smooth' }));
  await expect.poll(() => details.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  await page.keyboard.press('ArrowLeft');
  await expect(details.locator('.dc-present-eyebrow')).toContainText('Step 1 of 2');
  await expect(details).toBeFocused();
  await expect.poll(() => details.evaluate((element) => element.scrollTop)).toBe(0);
  await page.keyboard.press('ArrowRight');
  await expect(details.locator('.dc-present-eyebrow')).toContainText('Step 2 of 2');
  await page.keyboard.press('ArrowRight');
  const nextFlowButton = page.locator('.dc-explain-next-flow-button');
  await expect(nextFlowButton).toHaveAccessibleName(`Next flow: ${nextTitle}`);
  await nextFlowButton.focus();
  await expect(nextFlowButton).toBeInViewport();
  await expect.poll(() => nextFlowButton.evaluate((element) => {
    const text = element.querySelector('.dc-explain-next-flow')!;
    return text.getBoundingClientRect().height <= element.getBoundingClientRect().height;
  })).toBe(true);
  await nextFlowButton.click();
  await expect(page.locator('.dc-explain-flow-title')).toHaveText(nextTitle);
});

test('a technology typed into Shapes places the shape it is', async ({ page }) => {
  await newCanvas(page, 'Shapes by technology');
  await page.getByRole('button', { name: 'All shapes' }).click();
  await page.getByRole('combobox', { name: 'Search shapes' }).fill('kafka');
  await expect(page.getByRole('option', { selected: true })).toContainText('Apache Kafka');
  await page.keyboard.press('Enter');
  // No button of its own on the rail: the Shapes slot shows what is in hand.
  await expect(page.getByRole('button', { name: 'Apache Kafka — all shapes' })).toHaveAttribute('aria-pressed', 'true');

  const pane = (await page.locator('.react-flow__pane').boundingBox())!;
  await page.mouse.click(pane.x + 420, pane.y + 420);
  await page.keyboard.press('Escape');
  const node = page.locator('.dc-node[data-type="queue"]');
  await expect(node).toHaveCount(1);
  // It arrives as what Kafka is — a stream, a retained log — with the technology on it.
  const inspector = page.locator('.dc-element-inspector');
  await expect(inspector).toContainText('Stream');
  await expect(inspector).toContainText('Apache Kafka');
  await expect(page.getByRole('button', { name: 'All shapes' })).toBeVisible();
});
