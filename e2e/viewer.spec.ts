import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { cameraAtRest, create, newCanvas } from './canvas';
import { twoViewStore } from './fixtures/twoViews';
import { openStarter } from './library';

/**
 * The editor in a window with room for it, the read-only viewer everywhere else, and the one canvas
 * under both (`docs/guides/viewing.md`). The sizes here are the policy's own
 * (`capability/policy.ts`): a change to them is a change to these journeys, on purpose.
 */
const ROOMY = { width: 1280, height: 720 };
const PHONE = { width: 390, height: 844 };
const PHONE_TURNED = { width: 844, height: 390 };
/** The smallest window the editor is shown in with a mouse, and the first size past its margin. */
const MINIMUM = { width: 713, height: 500 };

const viewer = (page: Page) => page.locator('.dc-editor.dc-shared-reader');
const editor = (page: Page) => page.locator('.dc-editor:not(.dc-shared-reader)');

async function resize(page: Page, size: { width: number; height: number }) {
  await page.setViewportSize(size);
}

/** An online store in two views (the overview, and what runs inside the Storefront), opened from a file. */
async function openTwoViews(page: Page) {
  await page.goto('/');
  const input = page.locator('input[type="file"]');
  await input.waitFor({ state: 'attached' });
  await input.setInputFiles({ name: 'store.draftcanvas', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(twoViewStore())) });
  await expect(page.locator('.dc-editor')).toBeVisible();
  await expect(page.locator('.dc-node').first()).toBeVisible();
}

/** What the stores say, read in the page. */
const state = (page: Page) =>
  page.evaluate(async () => {
    const { useEditorStore, fileOf, isInteracting } = await import('/src/store/editorStore.ts');
    const { useUiStore, viewingIn, viewerReasonIn } = await import('/src/store/uiStore.ts');
    const editor = useEditorStore.getState();
    const ui = useUiStore.getState();
    return {
      nodes: (fileOf(editor).nodes as { id: string; text?: string; x: number; y: number }[]).map((node) => ({ id: node.id, text: node.text ?? '', x: node.x, y: node.y })),
      steps: editor.history.past.length,
      mode: editor.mode,
      path: editor.path.length,
      selection: editor.selection.nodes,
      revision: editor.revision,
      viewing: viewingIn(ui),
      reason: viewerReasonIn(ui),
      pending: ui.experiencePending !== null,
      interacting: isInteracting(),
    };
  });

/**
 * Where the diagram's own origin is on the screen, and how close the camera is. If this is the same
 * before and after, every shape is exactly where it was: nothing moved, was fitted or was zoomed.
 */
const camera = (page: Page) =>
  page.evaluate(() => {
    const pane = document.querySelector<HTMLElement>('.dc-editor-canvas')!.getBoundingClientRect();
    const viewport = document.querySelector<HTMLElement>('.react-flow__viewport')!;
    const matrix = new DOMMatrixReadOnly(getComputedStyle(viewport).transform);
    return { x: pane.left + matrix.e, y: pane.top + matrix.f, zoom: matrix.a };
  });

/** Marks the canvas's own element, so a later look can tell whether it is still the same one. */
const markCanvas = (page: Page) => page.evaluate(() => void ((document.querySelector('.react-flow') as unknown as { __kept?: boolean }).__kept = true));
const canvasKept = (page: Page) => page.evaluate(() => (document.querySelector('.react-flow') as unknown as { __kept?: boolean }).__kept === true);

test.describe('a window too small to edit in', () => {
  for (const size of [PHONE, PHONE_TURNED]) {
    test(`opens a diagram in the viewer, and never shows the editor first (${size.width} by ${size.height})`, async ({ page }) => {
      await page.goto('/');
      await openStarter(page, 'Microservices');
      await expect(page.locator('.dc-node').first()).toBeVisible();
      // From here on, anything of the editor that appears is remembered, however briefly it was there.
      await page.addInitScript(() => {
        const seen = new Set<string>();
        (window as unknown as { __editorSeen: Set<string> }).__editorSeen = seen;
        const look = () => {
          for (const selector of ['.dc-toolbar', '.dc-create-rail', '.dc-status', '.dc-handle[data-visible]']) if (document.querySelector(selector)) seen.add(selector);
          if (document.querySelector('.dc-editor[data-authoring]')) seen.add('data-authoring');
        };
        new MutationObserver(look).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-authoring'] });
      });
      await resize(page, size);
      await page.reload();
      await expect(viewer(page)).toBeVisible();
      await expect(page.locator('.dc-node').first()).toBeVisible();
      await cameraAtRest(page);
      expect(await page.evaluate(() => [...(window as unknown as { __editorSeen: Set<string> }).__editorSeen])).toEqual([]);
      expect(await state(page)).toMatchObject({ viewing: true, reason: 'workspace', mode: 'edit' });
      // The whole diagram is in view: it was opened here, so it is shown whole.
      const pane = (await page.locator('.dc-editor-canvas').boundingBox())!;
      for (const box of await page.locator('.dc-node').evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().toJSON() as DOMRect))) {
        expect(box.x).toBeGreaterThanOrEqual(pane.x - 1);
        expect(box.x + box.width).toBeLessThanOrEqual(pane.x + pane.width + 1);
      }
    });
  }

  test('reads a shape, goes inside it, and finds the way back', async ({ page }) => {
    await openTwoViews(page);
    await resize(page, PHONE);
    await expect(viewer(page)).toBeVisible();
    // The camera was the person's and was kept, so what they were looking at in a wide window may
    // lie outside a narrow one: the reader asks for the whole diagram. (Without this the shape was
    // off the screen on a slower runner, where the diagram had been fitted wider before the resize.)
    await page.getByRole('button', { name: 'Fit diagram' }).click();
    await cameraAtRest(page);

    await expect(page.getByText(/a shape to see its details$/)).toBeVisible();
    await page.locator('.dc-node', { hasText: 'Storefront' }).first().click();
    const details = page.getByRole('region', { name: 'Element details' });
    await expect(details.getByRole('heading', { name: 'Storefront' })).toBeVisible();
    // The hint has done its work.
    await expect(page.getByText(/a shape to see its details$/)).toHaveCount(0);

    // Into the shape, from what was read about it; and Back, as in the editor.
    await details.getByRole('button', { name: 'Look inside' }).click();
    await expect.poll(async () => (await state(page)).path).toBe(1);
    await expect(page.getByRole('navigation', { name: 'Current level' })).toContainText('Storefront');
    await expect(page.locator('.dc-node', { hasText: 'Basket' }).first()).toBeVisible();
    await page.getByRole('navigation', { name: 'Where you have been' }).getByRole('button', { name: /^Go back/ }).click();
    await expect.poll(async () => (await state(page)).path).toBe(0);

    // Every level is in Contents.
    await page.getByRole('button', { name: 'Contents' }).click();
    const levels = page.getByRole('navigation', { name: 'Diagram levels' }).getByRole('button');
    await expect(levels).toHaveCount(2);
    await levels.nth(1).click();
    await expect.poll(async () => (await state(page)).path).toBe(1);
  });

  test('answers what a shape reaches, as the editor does', async ({ page }) => {
    await page.goto('/');
    await openStarter(page, 'Microservices');
    await resize(page, PHONE);
    await expect(viewer(page)).toBeVisible();
    // The camera was the person's and was kept: the reader asks for the whole diagram.
    await page.getByRole('button', { name: 'Fit diagram' }).click();
    await cameraAtRest(page);
    await page.locator('.dc-node', { hasText: 'API Gateway' }).first().click();
    const details = page.getByRole('region', { name: 'Element details' });
    const reaches = details.getByRole('button', { name: /^Reaches \d+$/ });
    await reaches.click();
    await expect(reaches).toHaveAttribute('aria-pressed', 'true');
    // Put away with the details: the question was about that shape.
    await details.getByRole('button', { name: 'Close details' }).click();
    await expect(details).toHaveCount(0);
    expect(await page.evaluate(async () => (await import('/src/store/editorStore.ts')).useEditorStore.getState().focus.active)).toBe(false);
  });

  test('takes no edit, whichever way one is asked for', async ({ page }) => {
    await page.goto('/');
    await openStarter(page, 'Microservices');
    await resize(page, PHONE);
    await expect(viewer(page)).toBeVisible();
    await page.getByRole('button', { name: 'Fit diagram' }).click();
    await cameraAtRest(page);
    const before = await state(page);

    const node = page.locator('.dc-node', { hasText: 'API Gateway' }).first();
    await node.click();
    await page.keyboard.press('Delete');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('ControlOrMeta+z');
    await page.keyboard.press('ControlOrMeta+d');
    await page.keyboard.press('s');
    // By its place on the screen: the details that a tap opened may lie over part of the canvas.
    const box = (await node.boundingBox())!;
    await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page.locator('.dc-node textarea')).toHaveCount(0);
    // A drag moves the view, not the shape.
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 40, { steps: 6 });
    await page.mouse.up();
    await page.locator('.dc-node').first().click({ button: 'right' });
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(page.locator('.dc-handle:visible')).toHaveCount(0);

    const after = await state(page);
    expect(after.nodes).toEqual(before.nodes);
    expect(after.steps).toBe(before.steps);
    expect(after.revision).toBe(before.revision);
  });

  test('walks a flow, and keeps the walkthrough when the window grows mid-way', async ({ page }) => {
    await page.goto('/');
    await openStarter(page, 'Microservices');
    await resize(page, PHONE);
    await expect(viewer(page)).toBeVisible();
    const walkthrough = page.getByRole('region', { name: 'Flow walkthrough' });
    await walkthrough.getByRole('button', { name: /Start walkthrough|Next/ }).click();
    await expect.poll(() => page.evaluate(async () => (await import('/src/store/editorStore.ts')).useEditorStore.getState().flowPlayback.active)).toBe(true);
    // Reading a flow is not presenting.
    expect((await state(page)).mode).toBe('edit');

    await resize(page, ROOMY);
    await page.waitForTimeout(600);
    // The window could edit now, and the reader is mid-flow: it is not taken from them.
    await expect(viewer(page)).toBeVisible();
    await page.getByRole('button', { name: 'Contents' }).click();
    await page.getByRole('navigation', { name: 'Diagram levels' }).getByRole('button').first().click();
    // The flow was put down (going to a level ends it): the editor is back.
    await expect(editor(page)).toBeVisible();
    await expect(page.getByRole('toolbar', { name: 'Create' })).toBeVisible();
  });

  test('a dialog over a walkthrough has the keys to itself', async ({ page }) => {
    await page.goto('/');
    await openStarter(page, 'Microservices');
    await resize(page, PHONE);
    await page.getByRole('region', { name: 'Flow walkthrough' }).getByRole('button', { name: /Start walkthrough|Next/ }).click();
    const playback = () => page.evaluate(async () => {
      const { active, stage, step } = (await import('/src/store/editorStore.ts')).useEditorStore.getState().flowPlayback;
      return `${active} ${stage} ${step}`;
    });
    await expect.poll(playback).toContain('true');
    const before = await playback();
    await page.getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Export…' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    // On its words, not on a control: the key is the dialog's, and so nobody's.
    await dialog.evaluate((el) => (el as HTMLElement).focus());
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(150);
    expect(await playback()).toBe(before);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    expect(await playback()).toBe(before);
  });

  test('keeps the walkthrough’s controls inside a phone’s width', async ({ page }) => {
    await page.goto('/');
    await openStarter(page, 'Microservices');
    // The narrowest phone still in common use. "Start walkthrough" spelled out ran 12px past its
    // right edge here and was cut; it stayed "visible", so only its box says whether it fits.
    const narrow = { width: 375, height: 812 };
    await resize(page, narrow);
    await expect(viewer(page)).toBeVisible();
    const walkthrough = page.getByRole('region', { name: 'Flow walkthrough' });
    const start = walkthrough.getByRole('button', { name: 'Start walkthrough', exact: true });
    await expect(start).toBeVisible();
    for (const button of await walkthrough.getByRole('button').all()) {
      const box = await button.boundingBox();
      if (box) expect(box.x + box.width).toBeLessThanOrEqual(narrow.width);
    }
  });

  test('tells a flow with the story’s own motion, in the page only while it is told', async ({ page }) => {
    await page.goto('/');
    await openStarter(page, 'Microservices');
    await resize(page, PHONE);
    await expect(viewer(page)).toBeVisible();
    const canvas = page.locator('.dc-canvas');
    const sheet = page.locator('style[data-dc-story]');
    // Read and not yet told: the canvas is the plain one, and nothing reaches into its shapes.
    await expect(sheet).toHaveCount(0);
    await expect(canvas).not.toHaveAttribute('data-story', /.+/);

    const walkthrough = page.getByRole('region', { name: 'Flow walkthrough' });
    await walkthrough.getByRole('button', { name: /Start walkthrough|Next/ }).click();
    await expect(sheet).toHaveCount(1);
    await expect(canvas).toHaveAttribute('data-story', 'spotlight');
    await expect(canvas).toHaveAttribute('data-beat', /.+/);
    // Still a reading: the viewer never presents, and keeps its own controls.
    expect((await state(page)).mode).toBe('edit');
    await expect(page.getByRole('region', { name: 'Flow playback' })).toHaveCount(0);

    // Going to a level puts the flow down, and the sheet goes with it.
    await page.getByRole('button', { name: 'Contents' }).click();
    await page.getByRole('navigation', { name: 'Diagram levels' }).getByRole('button').first().click();
    await expect.poll(() => page.evaluate(async () => (await import('/src/store/editorStore.ts')).useEditorStore.getState().flowPlayback.active)).toBe(false);
    await expect(sheet).toHaveCount(0);
    await expect(canvas).not.toHaveAttribute('data-story', /.+/);
  });

  test('reads a walkthrough on the whole screen when asked, and gives the screen back with the viewer', async ({ page }) => {
    await page.goto('/');
    await openStarter(page, 'Microservices');
    test.skip(!(await page.evaluate(() => document.fullscreenEnabled)), 'this browser cannot make a page full screen');
    // The person's own diagram, read by choice in a window that could edit it.
    await page.evaluate(async () => (await import('/src/commands/experience.ts')).setViewOnly(true));
    await expect(viewer(page)).toBeVisible();
    const isFull = () => page.evaluate(() => document.fullscreenElement !== null);
    const walkthrough = page.getByRole('region', { name: 'Flow walkthrough' });
    await walkthrough.getByRole('button', { name: 'Full screen' }).click();
    await expect.poll(isFull).toBe(true);
    await expect(walkthrough.getByRole('button', { name: 'Leave full screen' })).toBeVisible();
    // The key is the window's, with the focus still on the button that was pressed.
    await page.keyboard.press('f');
    await expect.poll(isFull).toBe(false);
    await page.keyboard.press('f');
    await expect.poll(isFull).toBe(true);
    // Nothing was presented for it, and nothing changed.
    expect((await state(page)).mode).toBe('edit');

    // Back to drawing: the screen that the walkthrough took is given back.
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(editor(page)).toBeVisible();
    await expect.poll(isFull).toBe(false);
  });

  test('is laid out for a reader: nothing overflows, controls are large enough, and it reads well to assistive technology', async ({ page }) => {
    await page.goto('/');
    await openStarter(page, 'Microservices');
    await resize(page, PHONE);
    await expect(viewer(page)).toBeVisible();
    await cameraAtRest(page);
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await expect(page.locator(':root')).toHaveAttribute('data-theme', scheme);
      await page.waitForTimeout(400);
      // A theme switch eases colours over a few frames. Measured mid-ease, a colour sits between its
      // light and dark values and fails contrast in neither theme's real palette.
      await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== 'running' || animation.effect?.getTiming().iterations === Infinity));
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      const results = await new AxeBuilder({ page }).exclude('.react-flow__renderer').withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
      expect(results.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`)).toEqual([]);
    }
    // The menu closes with Escape and gives the focus back to what opened it.
    const more = page.getByRole('button', { name: 'More' });
    await more.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menu', { name: 'More' })).toContainText('Editing needs a larger window');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu', { name: 'More' })).toHaveCount(0);
    await expect(more).toBeFocused();
  });
});

test.describe('one canvas under the editor and the viewer', () => {
  test('keeps the camera, the level and what is selected, in both directions, without mounting the canvas again', async ({ page }) => {
    await openTwoViews(page);
    await expect(editor(page)).toBeVisible();
    await cameraAtRest(page);
    await page.locator('.dc-node', { hasText: 'Storefront' }).first().click();
    await markCanvas(page);
    const selected = (await state(page)).selection;
    const inEditor = await camera(page);

    await resize(page, PHONE);
    await expect(viewer(page)).toBeVisible();
    await cameraAtRest(page);
    expect(await canvasKept(page)).toBe(true);
    const inViewer = await camera(page);
    // Every shape is where it was on the screen, as close as it was: nothing was fitted or moved.
    expect(inViewer.zoom).toBeCloseTo(inEditor.zoom, 3);
    expect(Math.abs(inViewer.x - inEditor.x)).toBeLessThan(1.5);
    expect(Math.abs(inViewer.y - inEditor.y)).toBeLessThan(1.5);
    expect((await state(page)).selection).toEqual(selected);

    // The reader moves on: closer, and into another level.
    await page.getByRole('button', { name: 'Close details' }).click();
    await page.getByRole('button', { name: 'Contents' }).click();
    await page.getByRole('navigation', { name: 'Diagram levels' }).getByRole('button').nth(1).click();
    await expect.poll(async () => (await state(page)).path).toBe(1);
    await cameraAtRest(page);
    await page.getByRole('button', { name: 'Zoom in' }).click();
    await cameraAtRest(page);
    const moved = await camera(page);

    // Just large enough to edit in, and still narrow enough that the viewer keeps its one-bar layout
    // until the editor takes over: the only thing that changes round the canvas is the experience.
    await resize(page, { width: 750, height: 700 });
    await expect(editor(page)).toBeVisible();
    await cameraAtRest(page);
    expect(await canvasKept(page)).toBe(true);
    // Editing returns where the reader was looking, not where the editor was left.
    const back = await camera(page);
    expect((await state(page)).path).toBe(1);
    expect(back.zoom).toBeCloseTo(moved.zoom, 3);
    expect(Math.abs(back.x - moved.x)).toBeLessThan(1.5);
    expect(Math.abs(back.y - moved.y)).toBeLessThan(1.5);
    // And the way back through the levels is still there.
    await expect(page.getByRole('navigation', { name: 'Where you have been' }).getByRole('button', { name: /^Go back/ })).toBeEnabled();
  });

  test('keeps what was being typed when the window shrinks, and undoes it as one step afterwards', async ({ page }) => {
    await newCanvas(page, 'Typing');
    await create(page, 'Service', { x: 420, y: 320 });
    const node = page.locator('.dc-node').first();
    await node.dblclick();
    const field = page.locator('.dc-node textarea');
    await expect(field).toBeFocused();
    await field.fill('Order desk');
    const steps = (await state(page)).steps;

    await resize(page, PHONE);
    await expect(viewer(page)).toBeVisible();
    expect((await state(page)).nodes[0]!.text).toBe('Order desk');
    expect((await state(page)).steps).toBe(steps + 1);

    await resize(page, ROOMY);
    await expect(editor(page)).toBeVisible();
    await page.locator('.react-flow__pane').click({ position: { x: 40, y: 400 } });
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(async () => (await state(page)).nodes[0]!.text).not.toBe('Order desk');
  });

  test('lets a drag in hand finish, then shows the viewer', async ({ page, browserName }) => {
    test.skip(browserName === 'webkit', 'WebKit delivers no pointer events to a page being resized under a held mouse button');
    await newCanvas(page, 'Dragging');
    await create(page, 'Service', { x: 300, y: 300 });
    await page.locator('.react-flow__pane').click({ position: { x: 40, y: 500 } });
    const node = page.locator('.dc-node').first();
    const box = (await node.boundingBox())!;
    const start = (await state(page)).nodes[0]!;
    const steps = (await state(page)).steps;

    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 30, box.y + box.height / 2 + 20, { steps: 5 });
    await resize(page, { width: 600, height: 700 });
    // The window is too small now, and the drag is still in hand: the editor waits for it.
    await expect.poll(async () => (await state(page)).pending).toBe(true);
    expect((await state(page)).viewing).toBe(false);
    await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 40, { steps: 5 });
    await page.mouse.up();

    await expect(viewer(page)).toBeVisible();
    const after = await state(page);
    expect(after.pending).toBe(false);
    expect(after.interacting).toBe(false);
    expect(after.nodes[0]!.x).not.toBe(start.x);
    // One step for the whole drag, as if the window had never changed.
    expect(after.steps).toBe(steps + 1);
  });

  test('saves an edit made just before the window shrank', async ({ page }) => {
    await newCanvas(page, 'Saved in time');
    await create(page, 'Service', { x: 420, y: 320 });
    await resize(page, PHONE);
    await expect(viewer(page)).toBeVisible();
    await page.waitForTimeout(1200);
    await page.reload();
    await expect(viewer(page)).toBeVisible();
    await expect(page.locator('.dc-node')).toHaveCount(1);
  });

  test('does not interrupt a presentation: the viewer waits for it to be left', async ({ page }) => {
    await page.goto('/');
    await openStarter(page, 'Microservices');
    // Present needs something drawn (`presentation/presentable.ts`): wait for the starter to land.
    await expect(page.locator('.dc-node').first()).toBeVisible();
    await page.keyboard.press('ControlOrMeta+Enter');
    await expect(page.locator('.dc-editor[data-mode="present"]')).toBeVisible();
    await resize(page, PHONE);
    await page.waitForTimeout(600);
    await expect(page.locator('.dc-editor[data-mode="present"]')).toBeVisible();
    await expect(viewer(page)).toHaveCount(0);
    await page.getByRole('button', { name: 'Exit presentation' }).click();
    await expect(viewer(page)).toBeVisible();
    expect((await state(page)).mode).toBe('edit');
  });

  test('is not taken away for beginning to type: a keyboard takes height, and nothing else', async ({ page }) => {
    await newCanvas(page, 'Keyboard');
    const title = page.getByLabel('Diagram title');
    await title.focus();
    // What an on-screen keyboard does where the browser reports it: shorter, no narrower.
    await resize(page, { width: ROOMY.width, height: 380 });
    await page.waitForTimeout(600);
    await expect(editor(page)).toBeVisible();
    // It goes away again: nothing happened.
    await resize(page, ROOMY);
    await page.waitForTimeout(400);
    await expect(editor(page)).toBeVisible();
    // A window that really is that short is judged once the field is left.
    await resize(page, { width: ROOMY.width, height: 380 });
    await page.waitForTimeout(400);
    await title.blur();
    await expect(viewer(page)).toBeVisible();
  });
});

test.describe('choosing to look without editing', () => {
  test('is the viewer by the person’s own choice, with Edit in plain sight', async ({ page }) => {
    await page.goto('/');
    await openStarter(page, 'Microservices');
    await cameraAtRest(page);
    await page.keyboard.press('ControlOrMeta+k');
    await expect(page.getByRole('dialog', { name: 'Commands' })).toBeVisible();
    await page.keyboard.type('View only');
    await page.keyboard.press('Enter');
    await expect(viewer(page)).toBeVisible();
    expect(await state(page)).toMatchObject({ viewing: true, reason: 'requested' });
    await expect(page.getByRole('contentinfo')).toContainText('You chose view only');
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(editor(page)).toBeVisible();
    await expect(page.getByRole('toolbar', { name: 'Create' })).toBeVisible();
  });
});

test.describe('the smallest window the editor is shown in', () => {
  test('has the essential tools, Present and Share on one row, and room to edit a shape', async ({ page }) => {
    await page.setViewportSize(MINIMUM);
    await newCanvas(page, 'Minimum');
    await expect(editor(page)).toBeVisible();
    const window = page.viewportSize()!;
    const rail = page.getByRole('toolbar', { name: 'Create' });
    for (const tool of ['Select', 'Text', 'Note', 'Boundary', 'Service', 'Data Store', 'Queue']) {
      const box = (await rail.getByRole('button', { name: tool, exact: true }).boundingBox())!;
      const railBox = (await rail.boundingBox())!;
      // Within the rail's own box: shown, not paged away.
      expect(box.x, tool).toBeGreaterThanOrEqual(railBox.x - 1);
      expect(box.x + box.width, tool).toBeLessThanOrEqual(railBox.x + railBox.width + 1);
    }
    // Present arrives with the first thing drawn (`presentation/presentable.ts`), so draw first.
    await create(page, 'Service', { x: 300, y: 250 });
    await expect(page.locator('.dc-node')).toHaveCount(1);
    for (const name of [/^Present/, /^Share/]) {
      const box = (await page.getByRole('button', { name }).first().boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(window.width);
    }
    const toolbar = (await page.locator('.dc-toolbar').boundingBox())!;
    // One row.
    expect(toolbar.height).toBeLessThan(60);
  });

  test('is the viewer one pixel under, and comes back only past its margin', async ({ page }) => {
    await newCanvas(page, 'Threshold');
    await create(page, 'Service', { x: 420, y: 320 });
    await page.locator('.react-flow__pane').click({ position: { x: 40, y: 500 } });
    await resize(page, { width: MINIMUM.width - 1, height: 700 });
    await expect(viewer(page)).toBeVisible();
    await resize(page, { width: MINIMUM.width + 10, height: 700 });
    await page.waitForTimeout(600);
    await expect(viewer(page)).toBeVisible();
    await resize(page, { width: MINIMUM.width + 24, height: 700 });
    await expect(editor(page)).toBeVisible();
  });

  test('is the editor at the desktop app’s smallest window', async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 560 });
    await newCanvas(page, 'Desktop minimum');
    await expect(editor(page)).toBeVisible();
    await expect(page.getByRole('toolbar', { name: 'Create' })).toBeVisible();
  });
});

test.describe('a save that failed, while reading', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
        if ((window as unknown as { __diskFull?: boolean }).__diskFull) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
        return put.apply(this, args);
      };
    });
  });

  test('can still be retried from the viewer', async ({ page }) => {
    await newCanvas(page, 'Disk full');
    await expect(page.locator('.dc-save')).toContainText('Saved locally');
    await page.evaluate(() => void ((window as unknown as { __diskFull: boolean }).__diskFull = true));
    await create(page, 'Service', { x: 420, y: 320 });
    await expect(page.locator('.dc-save[data-status="error"]')).toBeVisible();

    await resize(page, PHONE);
    await expect(viewer(page)).toBeVisible();
    // Recovery is not editing: what must not be lost is still offered.
    const retry = page.getByRole('button', { name: /Retry|Try again/ });
    await expect(retry).toBeVisible();
    await page.evaluate(() => void ((window as unknown as { __diskFull: boolean }).__diskFull = false));
    await retry.click();
    await expect(retry).toHaveCount(0);
    await page.reload();
    await expect(page.locator('.dc-node')).toHaveCount(1);
  });
});
