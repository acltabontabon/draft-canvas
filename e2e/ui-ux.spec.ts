import { openGallery } from './library';
import { expect, test, type Page } from '@playwright/test';
import { cameraAtRest, create, fromMore, newCanvas, nextFrames, presentButton } from './canvas';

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
  const status = page.locator('.dc-status');
  const toolbarBounds = await toolbar.boundingBox();
  const statusBounds = await status.boundingBox();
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

  // Panned clean off everything drawn, the corner says how to get back to it instead of a number.
  await page.getByRole('button', { name: 'Back to the drawing' }).click();
  await cameraAtRest(page);
  await expect(page.getByRole('button', { name: 'Back to the drawing' })).toHaveCount(0);

  const beforeZoom = await transform();
  await page.locator('.dc-zoom-value').click();
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect.poll(transform).not.toBe(beforeZoom);
  await cameraAtRest(page);
  await expect.poll(pageIsContained).toBe(true);

  // Native scrolling and focus must never displace the toolbar or status bar with the drawing.
  await page.evaluate(() => window.scrollTo(500, 500));
  await nextFrames(page);
  await expect.poll(pageIsContained).toBe(true);
  expect(await toolbar.boundingBox()).toEqual(toolbarBounds);
  expect(await status.boundingBox()).toEqual(statusBounds);
});

test('a card’s More menu opens, and Escape closes it back to the button', async ({ page }) => {
  await newCanvas(page, 'Menu toggle');
  await page.getByRole('button', { name: 'Back to your diagrams' }).click();
  await openGallery(page);
  const more = page.getByRole('button', { name: 'More for Menu toggle' });
  await page.locator('.dc-ws-card', { hasText: 'Menu toggle' }).hover();
  await more.click();
  await expect(page.getByRole('menu', { name: 'Actions for Menu toggle' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toBeHidden();
  await expect(more).toBeFocused();
});

test('keyboard reaches the last of many projects in the move menu, scrolled into view', async ({ page }) => {
  await newCanvas(page, 'Many projects');
  await page.getByRole('button', { name: 'Back to your diagrams' }).click();
  await openGallery(page);
  for (let i = 0; i < 12; i += 1) {
    await page.getByRole('navigation', { name: 'Library' }).getByRole('button', { name: 'New project', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'New project', exact: true });
    await dialog.getByLabel('Name').fill(`Project ${String(i).padStart(2, '0')}`);
    await dialog.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(dialog).toBeHidden();
  }
  await page.getByRole('navigation', { name: 'Library' }).getByRole('button', { name: /^Everything/ }).click();
  await page.locator('.dc-ws-card', { hasText: 'Many projects' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Move to project…' }).click();
  const menu = page.getByRole('menu', { name: 'Move to project' });
  await page.keyboard.press('End');
  await expect(menu.getByRole('menuitemcheckbox', { name: 'Project 11' })).toBeFocused();
  await expect(menu.getByRole('menuitemcheckbox', { name: 'Project 11' })).toBeInViewport();
  await page.keyboard.press('Home');
  await expect(menu.getByRole('menuitemcheckbox', { name: 'No project' })).toBeFocused();
});

test('Appearance opens beside the canvas from the status bar and the right-click, with no command to type', async ({ page }) => {
  await newCanvas(page, 'Appearance ways in');
  const button = page.getByRole('button', { name: 'Appearance', exact: true });
  const panel = page.getByRole('complementary', { name: 'Appearance', exact: true });

  // The status bar's button: beside the canvas, never a dialog over it, and the keyboard arrives in it.
  await button.click();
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
  // While it is open the rest of the editor steps back: the tools, Present and Share, the footer.
  await expect(page.getByRole('button', { name: 'Share', exact: true })).toBeHidden();
  await expect(page.locator('.dc-status')).toBeHidden();
  await expect(page.locator('.dc-toolbar-lead')).toBeVisible();
  // Done brings it all back.
  await panel.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(panel).toBeHidden();
  await expect(page.getByRole('button', { name: 'Share', exact: true })).toBeVisible();
  await expect(button).toHaveAttribute('aria-pressed', 'false');

  // ⌘K has it too, a row away from a right-click on the empty canvas.
  await page.locator('.react-flow__pane').click({ button: 'right', position: { x: 300, y: 300 } });
  await fromMore(page, 'Appearance');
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
  // The shortest window the editor has (`capability/policy.ts`) holds the whole menu, so the menu is
  // held shorter than its options here: the scrolling it does wherever it has less room than this.
  await page.setViewportSize({ width: 1280, height: 500 });
  await page.getByRole('button', { name: /^Boundary kind:/ }).click();
  const menu = page.getByRole('listbox', { name: 'Boundary kind', exact: true });
  await expect(menu).toBeVisible();
  await menu.evaluate((element) => {
    (element as HTMLElement).style.maxHeight = '120px';
    (element as HTMLElement).style.overflowY = 'auto';
  });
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

test('long diagram and project names stay readable down to the smallest window the editor has', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const title = 'LongDiagramName'.repeat(12);
  await newCanvas(page, title);
  let wideTitleWidth = 0;
  // 713 is the narrowest the editor is shown in (`capability/policy.ts`); narrower is the viewer.
  for (const width of [1920, 1280, 768, 713]) {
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
    if (width === 713) expect(titleWidth).toBeLessThan(wideTitleWidth);
  }
  await page.setViewportSize({ width: 713, height: 500 });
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
  // One line under the drawing: a name too long for it is in full on hover and to a screen reader,
  // and nothing is pushed off the side.
  const name = page.locator('.dc-library-item-title');
  await expect(name).toHaveText(title);
  await expect(name).toHaveAttribute('title', title);
  await expect(page.getByRole('button', { name: new RegExp(`^${title}`) })).toBeVisible();
  await expect.poll(() => page.locator('.dc-ws-main').evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  // In a window this narrow the sidebar is a drawer, opened from the toolbar.
  await page.getByRole('button', { name: 'Browse', exact: true }).click();
  await page.getByRole('navigation', { name: 'Library' }).getByRole('button', { name: 'New project', exact: true }).click();
  const project = 'LongProjectName'.repeat(6);
  const dialog = page.getByRole('dialog', { name: 'New project', exact: true });
  await dialog.getByLabel('Name').fill(project);
  await dialog.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(page.getByRole('heading', { name: project, exact: true })).toBeVisible();
  const projectName = page.getByRole('navigation', { name: 'Library' }).locator('.dc-ws-rail-label', { hasText: project });
  await expect(projectName).toHaveAttribute('title', project);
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
  await expect(page.locator('.dc-save')).toContainText('Saved locally');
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
  await page.getByRole('button', { name: 'Exit presentation' }).focus();
  await expect(page.getByRole('button', { name: 'Exit presentation' })).toBeInViewport();
  await expect(details.locator('.dc-present-text')).toHaveText(caption.trim());
  // Within the corner the camera keeps clear for it (CAPTION_SIZE, 224px): an ordinary step fits whole.
  await expect.poll(() => details.evaluate((element) => element.getBoundingClientRect().height)).toBeLessThanOrEqual(224);
  await details.getByRole('button', { name: 'Read full step details' }).click();
  await expect(details).toBeFocused();
  await page.keyboard.press('End');
  await expect.poll(() => details.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  // Which step is being told is the strip's to say, once; the details are the step's own words.
  const count = page.locator('.dc-explain-count');
  await expect(count).toHaveText('Step 1 / 2');
  await page.keyboard.press('ArrowRight');
  await expect(count).toHaveText('Step 2 / 2');
  await expect(details).toBeFocused();
  await expect.poll(() => details.evaluate((element) => element.scrollTop)).toBe(0);
  // Linux browsers animate keyboard scrolling. Exercise an in-flight scroll explicitly too,
  // so advancing cannot let motion from the old explanation finish inside the next one.
  await details.evaluate((element) => element.scrollTo({ top: element.scrollHeight, behavior: 'smooth' }));
  await expect.poll(() => details.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  await page.keyboard.press('ArrowLeft');
  await expect(count).toHaveText('Step 1 / 2');
  await expect(details).toBeFocused();
  await expect.poll(() => details.evaluate((element) => element.scrollTop)).toBe(0);
  await page.keyboard.press('ArrowRight');
  await expect(count).toHaveText('Step 2 / 2');
  await page.keyboard.press('ArrowRight');
  // The flow after this one is offered by name where the closing is said, once: a long name is cut
  // short inside its button, never let run off the window.
  const nextFlowButton = page.getByRole('button', { name: `Next: ${nextTitle}` });
  await nextFlowButton.focus();
  await expect(nextFlowButton).toBeInViewport();
  await expect.poll(() => nextFlowButton.evaluate((element) => {
    const text = element.querySelector('.dc-present-next')!.getBoundingClientRect();
    const box = element.getBoundingClientRect();
    return text.right <= box.right + 0.5 && box.right <= window.innerWidth;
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
  await expect(page.getByRole('button', { name: 'Apache Kafka topic — all shapes' })).toHaveAttribute('aria-pressed', 'true');

  const pane = (await page.locator('.react-flow__pane').boundingBox())!;
  await page.mouse.click(pane.x + 420, pane.y + 420);
  await page.keyboard.press('Escape');
  const node = page.locator('.dc-node[data-type="queue"]');
  await expect(node).toHaveCount(1);
  // It arrives as what Kafka is — a stream, a retained log — with the technology on it.
  const inspector = page.locator('.dc-element-inspector');
  await expect(inspector).toContainText('Stream');
  await inspector.getByRole('button', { name: 'Details' }).click();
  await expect(inspector.getByRole('combobox', { name: 'Technology', exact: true })).toHaveValue('Apache Kafka');
  await expect(page.getByRole('button', { name: 'All shapes' })).toBeVisible();
});
