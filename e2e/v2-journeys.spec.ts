import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { cameraAtRest, clickEdge, connect, create, expectFindings, newCanvas, openChecks, toggleFlows } from './canvas';
import { drawnTwiceStore, threeLevelStore, twoViewStore } from './fixtures/twoViews';

/*
 * Journeys through the editor as a whole, one per promise it makes. Each new capability adds a
 * journey here rather than a spec of its own, and the first one stays first: whatever else the
 * editor learns to do, drawing two boxes and an arrow is as plain as it ever was.
 */
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

async function importDocument(page: Page, document: unknown, fileName: string) {
  await page.goto('/');
  const input = page.locator('input[type="file"]');
  await input.waitFor({ state: 'attached' });
  await input.setInputFiles({ name: fileName, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(document)) });
  await expect(page.locator('.dc-editor')).toBeVisible();
  // The editor arrives 4px low and settles (`dc-screen-in`), and is visible on the way in: a box
  // read then is not where the shape stays. Found in CI, which read one 4px below its place. Its
  // own animation only, which ends; some inside it never do.
  await page.locator('.dc-editor').evaluate((editor) => Promise.all(editor.getAnimations().map((animation) => animation.finished.catch(() => undefined))));
}

const shape = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
const marked = (page: Page) => page.locator('.dc-node[data-same]');
const bar = (page: Page) => page.locator('.dc-junction-placing');
const popover = (page: Page) => page.locator('.dc-element-inspector:not([data-closing="true"])');

/**
 * The live canvas's camera. While a room change flies, the room left is shown as a picture
 * (`.dc-depth-ghost`) that may hold a copy of the viewport for a moment: never read that one.
 */
const LIVE_VIEWPORT = '.react-flow__renderer .react-flow__viewport';
const cameraStyle = (page: Page) => page.locator(LIVE_VIEWPORT).getAttribute('style');

/** Every camera transform the canvas shows over the next `ms`, one entry per change. */
async function cameraChangesWithin(page: Page, ms: number): Promise<string[]> {
  return page.evaluate(async ({ duration, selector }) => {
    const viewport = document.querySelector<HTMLElement>(selector)!;
    const start = performance.now();
    const first = viewport.style.transform;
    const changes: string[] = [];
    while (performance.now() - start < duration) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const now = viewport.style.transform;
      if (now !== first && changes.at(-1) !== now) changes.push(now);
    }
    return changes;
  }, { duration: ms, selector: LIVE_VIEWPORT });
}

async function runCommand(page: Page, words: string) {
  await page.keyboard.press('ControlOrMeta+k');
  await page.keyboard.type(words);
  await page.keyboard.press('Enter');
}

test.describe('journeys', () => {
  test('drafting stays plain: two boxes and an arrow show nothing new', async ({ page }) => {
    await newCanvas(page, 'Plain draft');
    await create(page, 'Service', { x: 300, y: 300 });
    await create(page, 'Service', { x: 640, y: 300 });
    await connect(page, 0, 1);
    await expect(page.locator('.react-flow__edge')).toHaveCount(1);

    // No mark on either shape, nothing in the status bar to look into, nothing held in hand.
    await expect(marked(page)).toHaveCount(0);
    await expect(page.locator('.dc-same-mark')).toHaveCount(0);
    await expectFindings(page, 'Nothing found');
    await expect(bar(page)).toHaveCount(0);

    // The shape's popover is the one it has always had: an arrow to the box beside it is in
    // plain sight, so no line is added to say so.
    await page.keyboard.press('Escape');
    await page.locator('.dc-node').first().click();
    await expect(popover(page)).toBeVisible();
    await expect(popover(page).locator('.dc-element-explore')).toHaveCount(0);
    await expect(popover(page)).not.toContainText(/Reaches|Reached by/);
    await expect(popover(page).locator('.dc-element-same')).toHaveCount(0);
    await expect(popover(page)).not.toContainText('Also drawn');

    // And its right-click menu offers nothing about other views, since there are none.
    await page.locator('.dc-node').first().click({ button: 'right' });
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    await expect(menu).not.toContainText('another view');
    await expect(menu).not.toContainText('Where else');
  });

  test('one thing in two views: drawn again, renamed once, and still there when a drawing goes', async ({ page }) => {
    await importDocument(page, twoViewStore(), 'store.draftcanvas');
    await expect(shape(page, 'orders')).toBeVisible();
    await expect(marked(page)).toHaveCount(0);
    await expectFindings(page, '1 finding');

    // Pick Orders up, and take it to the view where it should also appear.
    await shape(page, 'orders').locator('.dc-node').click();
    await runCommand(page, 'Draw this in another view');
    await expect(bar(page)).toContainText('Go to the view where Orders should also appear, then click to place it');

    // In its own view a click places nothing: it selects, which is how the way in is chosen.
    await shape(page, 'storefront').locator('.dc-node').click();
    await expect(shape(page, 'storefront')).toHaveClass(/\bselected\b/);
    await expect(page.locator('.react-flow__node')).toHaveCount(4);
    await page.keyboard.press(`${MOD}+ArrowDown`);
    await expect(shape(page, 'catalog')).toBeVisible();
    await expect(bar(page)).toContainText('Click to place Orders here');

    // Put it down on open canvas, clear of what is already in this view.
    const basket = (await shape(page, 'basket').boundingBox())!;
    await page.mouse.click(basket.x + basket.width + 220, basket.y + basket.height / 2);
    await expect(bar(page)).toHaveCount(0);
    await expect(page.locator('.react-flow__node')).toHaveCount(4);
    await expect(marked(page)).toHaveCount(1);
    await expect(marked(page)).toContainText('Orders');

    // The new drawing is selected and says where else the thing is, and nothing else: no toast
    // repeats it, and Checks has nothing new to say about a part for being drawn again.
    await expect(popover(page).locator('.dc-element-same')).toHaveText('Also drawn at the top level');
    await expect(page.getByText(/is now in \d+ views/)).toHaveCount(0);
    await expectFindings(page, '1 finding');

    // The mark is on the first drawing too.
    await page.keyboard.press('Escape');
    await page.keyboard.press(`${MOD}+ArrowUp`);
    await expect(shape(page, 'orders')).toBeVisible();
    await expect(shape(page, 'orders').locator('.dc-node')).toHaveAttribute('data-same', 'true');
    await expect(marked(page)).toHaveCount(1);

    // Rename one drawing, here.
    await shape(page, 'orders').locator('.dc-node').click();
    await page.keyboard.press('Enter');
    const editor = page.locator('.dc-node-editor');
    await expect(editor).toBeVisible();
    await editor.fill('Order desk');
    await editor.blur();
    await expect(shape(page, 'orders')).toContainText('Order desk');

    // Where else is this? One other drawing, so G goes straight there, and it has the new name.
    await shape(page, 'orders').locator('.dc-node').click();
    await page.keyboard.press('g');
    await expect(shape(page, 'catalog')).toBeVisible();
    await expect(marked(page)).toHaveCount(1);
    await expect(marked(page)).toContainText('Order desk');

    // The way back is the one a Junction leaves.
    await page.keyboard.press('Shift+g');
    await expect(shape(page, 'orders')).toBeVisible();

    // Delete the first drawing. The other is a thing drawn once again: still there, no mark.
    await shape(page, 'orders').locator('.dc-node').click();
    await page.keyboard.press('Backspace');
    await expect(shape(page, 'orders')).toHaveCount(0);
    await shape(page, 'storefront').locator('.dc-node').click();
    await page.keyboard.press(`${MOD}+ArrowDown`);
    await expect(shape(page, 'catalog')).toBeVisible();
    await expect(page.locator('.react-flow__node')).toHaveCount(4);
    await expect(page.locator('.dc-node', { hasText: 'Order desk' })).toHaveCount(1);
    await expect(marked(page)).toHaveCount(0);

    // Checks still counts what the drawing says. The second note is the deletion's own: Orders'
    // connectors went with it, which leaves the Payment provider joined to nothing at the top
    // level. Neither note is about a part having been drawn twice.
    await expectFindings(page, '2 findings');
    await openChecks(page);
    const rows = page.getByRole('complementary', { name: 'Checks' }).locator('.dc-checks-row');
    await expect(rows).toHaveCount(2);
    await expect(rows.filter({ hasText: 'Queue "basket-events" receives messages from "Basket", but nothing consumes them.' })).toHaveCount(1);
    await expect(rows.filter({ hasText: '"Payment provider" has no connections in this view.' })).toHaveCount(1);
    await page.getByRole('button', { name: 'Close checks' }).click();
    // "What's around this?" still reads the view: the Catalog that leads to the Basket, and the
    // queue it publishes to.
    await shape(page, 'basket').locator('.dc-node').click();
    await runCommand(page, 'around this');
    await expect(page.locator('.dc-focus-indicator')).toContainText('What’s around Basket · 2 parts');
    await expect(page.locator('.dc-node[data-focused="true"]')).toHaveCount(3);
  });

  test('a thing is taken apart in one place: look inside from any drawing, and come back', async ({ page }) => {
    await importDocument(page, drawnTwiceStore(), 'store.draftcanvas');
    // A Data Store drawn twice wears the mark on both drawings, at the top level and inside.
    await expect(shape(page, 'stock').locator('.dc-node')).toHaveAttribute('data-same', 'true');
    await expect(shape(page, 'orders').locator('.dc-node')).toHaveAttribute('data-same', 'true');
    await expect(shape(page, 'payments').locator('.dc-node')).not.toHaveAttribute('data-same', 'true');

    await shape(page, 'storefront').locator('.dc-node').click();
    await page.keyboard.press(`${MOD}+ArrowDown`);
    await expect(shape(page, 'stock-again')).toBeVisible();
    await expect(shape(page, 'stock-again').locator('.dc-node')).toHaveAttribute('data-same', 'true');
    await expect(marked(page)).toHaveCount(2);

    // This drawing of Orders holds nothing; the one at the top level does. The same action, under
    // the name of where it leads, goes there.
    await shape(page, 'orders-again').locator('.dc-node').click();
    await expect(popover(page).locator('.dc-element-same')).toHaveText('Also drawn at the top level');
    await popover(page).getByRole('button', { name: 'Go to where it’s detailed' }).click();
    await expect(shape(page, 'intake')).toBeVisible();
    await expect(shape(page, 'orders-again')).toHaveCount(0);

    // Back returns to the drawing it was asked on, in the view it is in.
    const trail = page.getByRole('navigation', { name: 'Where you have been' });
    await expect(trail).toBeVisible();
    await page.keyboard.press('Shift+g');
    await expect(shape(page, 'orders-again')).toBeVisible();
    await expect(shape(page, 'catalog')).toBeVisible();
    await expect(shape(page, 'intake')).toHaveCount(0);

    // And the key does the same as the button.
    await shape(page, 'orders-again').locator('.dc-node').click();
    await page.keyboard.press(`${MOD}+ArrowDown`);
    await expect(shape(page, 'intake')).toBeVisible();
    await trail.getByRole('button', { name: /^Go back to Orders · inside Storefront$/ }).click();
    await expect(shape(page, 'orders-again')).toBeVisible();
  });

  test('exploring and coming back: a search result in another view is one move there and one move back', async ({ page }) => {
    await importDocument(page, twoViewStore(), 'store.draftcanvas');
    await expect(shape(page, 'orders')).toBeVisible();
    // Somewhere of the person's own choosing at the top level, to have a place to come back to.
    await page.mouse.move(700, 450);
    await page.mouse.wheel(0, 180);
    await cameraAtRest(page);
    const left = await cameraStyle(page);
    const trail = page.getByRole('navigation', { name: 'Where you have been' });
    await expect(trail).toHaveCount(0);

    // The Basket is drawn inside the Storefront: found by name, from where you are.
    await page.keyboard.press('ControlOrMeta+k');
    await page.keyboard.type('Basket');
    await page.getByRole('option', { name: /^Basket.*inside Storefront/ }).click();
    await expect(shape(page, 'basket')).toBeInViewport({ ratio: 1 });
    await expect(shape(page, 'orders')).toHaveCount(0);
    await expect(shape(page, 'basket').locator('.dc-node')).toHaveAttribute('data-selected', 'true');
    // Landed once: the room change arrived on the Basket, and nothing moves the camera after it.
    expect(await cameraChangesWithin(page, 650)).toEqual([]);
    await expect(page.locator('.dc-depth-sheet')).toHaveCount(0);

    // The way back is offered, and returns to exactly the view left behind, in one move.
    await expect(trail.getByRole('button', { name: 'Go back to Where you were' })).toBeVisible();
    await page.keyboard.press('Shift+g');
    await expect(shape(page, 'orders')).toBeVisible();
    await expect.poll(() => cameraStyle(page)).toBe(left);
    expect(await cameraChangesWithin(page, 650)).toEqual([]);
    expect(await cameraStyle(page)).toBe(left);
    // And forward again to the Basket.
    await trail.getByRole('button', { name: /^Go forward to Basket · inside Storefront$/ }).click();
    await expect(shape(page, 'basket')).toBeInViewport({ ratio: 1 });
  });

  test('a part is carried down through one view into the next, with the mouse alone', async ({ page }) => {
    await importDocument(page, threeLevelStore(), 'store.draftcanvas');
    await expect(shape(page, 'orders')).toBeVisible();

    // Picked up from the right-click menu, which offers it now that the diagram has another view.
    await shape(page, 'orders').locator('.dc-node').click({ button: 'right' });
    await page.getByRole('menu').getByRole('menuitem', { name: 'Draw this in another view…' }).click();
    await expect(bar(page)).toContainText('Go to the view where Orders should also appear');

    // Into the Storefront: a click selects it, its own button goes inside.
    await shape(page, 'storefront').locator('.dc-node').click();
    await popover(page).getByRole('button', { name: 'Look inside' }).click();
    await expect(shape(page, 'catalog')).toBeVisible();
    await expect(bar(page)).toContainText('Click to place Orders here');
    await expect(page.locator('.react-flow__node')).toHaveCount(4);

    // This view would take the part, and Checkout is a shape in it. The click must select
    // Checkout, not put Orders on top of it: it is the only way on to the view inside.
    await shape(page, 'checkout').locator('.dc-node').click();
    await expect(shape(page, 'checkout')).toHaveClass(/\bselected\b/);
    await expect(page.locator('.react-flow__node')).toHaveCount(4);
    await expect(marked(page)).toHaveCount(0);
    await expect(bar(page)).toContainText('Click to place Orders here');

    await popover(page).getByRole('button', { name: 'Look inside' }).click();
    await expect(shape(page, 'catalog')).toHaveCount(0);
    await expect(page.locator('.react-flow__node')).toHaveCount(0);
    await expect(bar(page)).toContainText('Click to place Orders here');

    // Inside Checkout, on open canvas: placed.
    const pane = (await page.locator('.react-flow__pane').boundingBox())!;
    await page.mouse.click(pane.x + pane.width / 2, pane.y + pane.height / 2 + 120);
    await expect(bar(page)).toHaveCount(0);
    await expect(page.locator('.react-flow__node')).toHaveCount(1);
    await expect(marked(page)).toHaveCount(1);
    await expect(marked(page)).toContainText('Orders');
    await expect(popover(page).locator('.dc-element-same')).toHaveText('Also drawn at the top level');

    // Nothing was left in the view passed through on the way.
    await page.keyboard.press('Escape');
    await page.keyboard.press(`${MOD}+ArrowUp`);
    await expect(shape(page, 'checkout')).toBeVisible();
    await expect(page.locator('.react-flow__node')).toHaveCount(4);
    await expect(marked(page)).toHaveCount(0);
  });

  test('Enter places the part in hand in the middle of the view', async ({ page }) => {
    await importDocument(page, twoViewStore(), 'store.draftcanvas');
    await shape(page, 'orders').locator('.dc-node').click();
    await runCommand(page, 'Draw this in another view');
    // Its own view does not take it: Enter places nothing and it stays in hand.
    await page.keyboard.press('Enter');
    await expect(bar(page)).toBeVisible();
    await expect(page.locator('.react-flow__node')).toHaveCount(4);

    await shape(page, 'storefront').locator('.dc-node').click();
    await page.keyboard.press(`${MOD}+ArrowDown`);
    await expect(shape(page, 'catalog')).toBeVisible();
    await expect(bar(page)).toContainText('Press Enter to place it in the middle of this view');
    await page.keyboard.press('Enter');
    await expect(bar(page)).toHaveCount(0);
    await expect(page.locator('.react-flow__node')).toHaveCount(4);
    await expect(marked(page)).toHaveCount(1);
  });

  test('depth without a tutorial: a shape says what there is to explore, and the answer leaves no trace', async ({ page }) => {
    await importDocument(page, twoViewStore(), 'store.draftcanvas');
    const explore = popover(page).locator('.dc-element-explore');
    const indicator = page.locator('.dc-focus-indicator');
    const lit = (id: string) => shape(page, id).locator('.dc-node');

    // The Storefront: three parts are drawn inside it, and its arrow leads on past Orders to the
    // Payment provider. One quiet line under the popover's buttons says both. The Shopper that
    // leads to it is its neighbour, in plain sight, so nothing is said of that.
    await lit('storefront').click();
    await expect(explore).toHaveText('3 parts inside · Reaches 2');
    await expect(popover(page).getByRole('button', { name: 'Look inside' })).toBeVisible();
    await cameraAtRest(page);
    const camera = await cameraStyle(page);

    // The answer is a focus on the canvas: the Storefront and everything its arrows lead on to
    // stay lit, the rest dims, and the indicator counts what the line counted.
    await explore.getByRole('button', { name: 'Reaches 2' }).click();
    await expect(indicator).toContainText('What Storefront reaches · 2 parts');
    await expect(page.locator('.dc-canvas[data-focus="on"]')).toBeVisible();
    for (const id of ['storefront', 'orders', 'payments']) await expect(lit(id)).toHaveAttribute('data-focused', 'true');
    await expect(lit('shopper')).not.toHaveAttribute('data-focused', 'true');
    await expect(shape(page, 'shopper')).toHaveCSS('opacity', '0.3');
    await expect(shape(page, 'orders')).toHaveCSS('opacity', '1');
    await expect(page.locator('.dc-edge[data-focus-dimmed="true"]')).toHaveCount(1);
    // The line is still there, its item marked as the one being shown.
    await expect(explore.getByRole('button', { name: 'Reaches 2' })).toHaveAttribute('aria-pressed', 'true');

    // Escape leaves the answer and nothing else: the same shape selected, the camera where it was.
    await page.keyboard.press('Escape');
    await expect(indicator).toHaveCount(0);
    await expect(page.locator('.dc-canvas[data-focus="on"]')).toHaveCount(0);
    await expect(page.locator('.react-flow__node.selected')).toHaveCount(1);
    await expect(shape(page, 'storefront')).toHaveClass(/\bselected\b/);
    await expect(explore).toHaveText('3 parts inside · Reaches 2');
    expect(await cameraStyle(page)).toBe(camera);

    // The palette asks whenever there is an answer, the one the line leaves unsaid included, and
    // leaves the same way.
    await runCommand(page, 'What reaches this');
    await expect(indicator).toContainText('What reaches Storefront · 1 part');
    await expect(lit('shopper')).toHaveAttribute('data-focused', 'true');
    await expect(lit('orders')).not.toHaveAttribute('data-focused', 'true');
    await page.keyboard.press('Escape');
    await expect(indicator).toHaveCount(0);
    await expect(shape(page, 'storefront')).toHaveClass(/\bselected\b/);
    expect(await cameraStyle(page)).toBe(camera);

    // Orders: the Payment provider it reaches is beside it, so only what leads to it is said.
    await lit('orders').click();
    await expect(explore).toHaveText('Reached by 2');
    // The Payment provider, at the end of the row: everything else leads to it.
    await lit('payments').click();
    await expect(explore).toHaveText('Reached by 3');

    // What is inside is a way in: the same step "Look inside" takes, and the same way back.
    await lit('storefront').click();
    await explore.getByRole('button', { name: '3 parts inside' }).click();
    await expect(shape(page, 'catalog')).toBeVisible();
    await expect(page.locator('.react-flow__node')).toHaveCount(3);
    await page.keyboard.press(`${MOD}+ArrowUp`);
    await expect(shape(page, 'storefront')).toBeVisible();
    await expect(page.locator('.react-flow__node')).toHaveCount(4);
    await cameraAtRest(page);

    // A shape drawn a moment ago, joined to nothing, has nothing to explore and says nothing.
    await page.keyboard.press('Escape');
    await create(page, 'Service', { x: 420, y: 470 });
    await expect(page.locator('.react-flow__node')).toHaveCount(5);
    await expect(popover(page)).toBeVisible();
    await expect(popover(page).getByRole('button', { name: 'Look inside' })).toBeVisible();
    await expect(popover(page).locator('.dc-element-explore')).toHaveCount(0);
    await expect(popover(page)).not.toContainText(/Reaches|Reached by/);
  });

  test('a walkthrough across views, authored by hand', async ({ page }) => {
    // The online store, with nothing told anywhere: an engineer writes the explanation from scratch.
    await importDocument(page, twoViewStore(), 'store.draftcanvas');
    const panel = page.locator('.dc-flow-panel');
    const rows = panel.locator('.dc-flow-step-row');
    /** Clicks a connector on its own line, and adds it to a flow from its popover. */
    const tell = async (edgeId: string, newFlow?: string) => {
      await cameraAtRest(page);
      const at = await page.locator(`.react-flow__edge[data-id="${edgeId}"] .dc-edge-line`).evaluate((line: SVGPathElement) => {
        const point = line.getPointAtLength(line.getTotalLength() / 2);
        const on = new DOMPoint(point.x, point.y).matrixTransform(line.getScreenCTM()!);
        return { x: on.x, y: on.y };
      });
      await page.mouse.click(at.x, at.y);
      const chip = page.locator('.dc-edge-inspector [data-flow-state]');
      if (!(await chip.isVisible())) await page.locator('.dc-edge-inspector').getByRole('button', { name: /^Details/ }).click();
      await expect(chip).toBeVisible();
      await chip.click();
      if (newFlow) {
        const name = page.locator('.dc-flow-title-input');
        await expect(name).toBeFocused();
        await name.fill(newFlow);
        await name.press('Enter');
      }
      await page.keyboard.press('Escape');
    };
    const caption = async (step: number, words: string) => {
      await panel.locator('.dc-flow-step-row-group').nth(step - 1).locator('.dc-flow-step-caption').click();
      const field = panel.getByRole('textbox', { name: `Caption for step ${step}` });
      await field.fill(words);
      await field.press('Enter');
    };

    // What the Storefront is made of gets a flow of its own, inside it.
    await shape(page, 'storefront').click();
    await page.keyboard.press(`${MOD}+ArrowDown`);
    await expect(shape(page, 'basket')).toBeVisible();
    await tell('catalog-basket', 'Into the basket');
    await expect(panel).toBeVisible();
    await expect(rows).toHaveCount(1);
    await caption(1, 'The catalog hands the item to the basket');
    await tell('basket-events');
    await expect(rows).toHaveCount(2);
    await page.locator('.react-flow__pane').click({ position: { x: 40, y: 500 } });
    await page.keyboard.press(`${MOD}+ArrowUp`);
    await expect(shape(page, 'orders')).toBeVisible();
    await page.keyboard.press('Escape');

    // The story across the top: a shopper, the Storefront taken apart, then the order.
    await tell('shopper-storefront', 'A visit');
    await expect(rows).toHaveCount(1);
    await caption(1, 'A shopper opens the store');
    await shape(page, 'storefront').click();
    await panel.getByRole('button', { name: 'Add selection' }).click();
    await expect(rows).toHaveCount(2);
    await caption(2, 'What the Storefront is made of');
    await panel.locator('.dc-flow-step-row-group').nth(1).hover();
    await panel.getByRole('button', { name: 'More for step 2' }).click();
    await panel.getByRole('button', { name: 'Go inside here' }).click();
    await panel.getByRole('combobox', { name: 'What to show inside Storefront' }).selectOption({ label: 'Play “Into the basket”' });
    await page.locator('.react-flow__pane').click({ position: { x: 40, y: 500 } });
    await tell('storefront-orders');
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toHaveAccessibleName('Step 1: Shopper → Storefront, A shopper opens the store');
    await expect(rows.nth(1)).toHaveAccessibleName('Step 2: Storefront, What the Storefront is made of');
    await panel.getByRole('button', { name: 'Build up' }).click();

    // Presented with the keyboard, start to finish: in, through the Storefront's own flow, and out.
    await panel.getByRole('button', { name: 'Present A visit' }).click();
    await expect(page.locator('.dc-present-card[data-kind="opening"]')).toContainText('A visit');
    const count = page.locator('.dc-explain-count');
    // Built up: at the opening Orders is still to come, and the payment provider nobody tells is there.
    await expect(shape(page, 'orders')).toHaveCSS('opacity', '0');
    await expect(shape(page, 'payments')).not.toHaveCSS('opacity', '0');
    await page.keyboard.press('ArrowRight');
    await expect(count).toHaveText('Step 1 / 3');
    await expect(page.locator('.dc-present-caption')).toContainText('A shopper opens the store');
    await page.keyboard.press('ArrowRight');
    await expect(count).toHaveText('Step 2 / 3');
    await expect(page.getByRole('button', { name: 'Next step: inside Storefront' })).toBeVisible();
    await cameraAtRest(page);
    const before = await cameraStyle(page);
    await page.keyboard.press('ArrowRight');
    await expect(shape(page, 'basket')).toBeVisible();
    // One move into the room, and nothing after it.
    const moves = await cameraChangesWithin(page, 900);
    expect(new Set(moves).size).toBeLessThanOrEqual(1);
    expect(await cameraStyle(page)).not.toBe(before);
    await expect(page.locator('.dc-explain-flow-title')).toHaveText('Into the basket');
    await expect(count).toHaveText('Step 1 / 2');
    await expect(page.locator('.dc-present-caption')).toContainText('The catalog hands the item to the basket');
    await page.keyboard.press('ArrowRight');
    await expect(count).toHaveText('Step 2 / 2');
    await page.keyboard.press('ArrowRight');
    await expect(shape(page, 'orders')).toBeVisible();
    await expect(page.locator('.dc-explain-flow-title')).toHaveText('A visit');
    await expect(count).toHaveText('Step 3 / 3');
    await expect(shape(page, 'orders')).not.toHaveCSS('opacity', '0');
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.dc-present-card[data-kind="closing"]')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.dc-editor')).toHaveAttribute('data-mode', 'edit');
    // The editor shows the whole diagram: build-up was the telling's, never the diagram's.
    await expect(page.locator('[data-buildup]')).toHaveCount(0);
  });

  test('bringing in what a source holds, without changing what is drawn', async ({ page }) => {
    // The store's source, read from the command line (`draftcanvas discover --repo e2e/fixtures/sources/shop`),
    // comes in as a snapshot file: no folder is opened, nothing is run.
    const snapshot = readFileSync('e2e/fixtures/sources/shop.discovery.json');
    await importDocument(page, twoViewStore(), 'store.draftcanvas');
    const panel = page.locator('.dc-sources');
    const chip = page.locator('button.dc-status-sources');
    const preview = page.locator('.dc-sources-bar');
    const drawn = page.locator('.react-flow__node');
    const group = (name: string) => panel.getByRole('region', { name });
    /** Where every shape stands, in the diagram's own coordinates: the camera may move, a shape may not. */
    const places = async (ids: string[]) => Object.fromEntries(await Promise.all(ids.map(async (id) => [id, await shape(page, id).evaluate((element) => (element as HTMLElement).style.transform)] as const)));
    const there = ['shopper', 'storefront', 'orders', 'payments'];
    const before = await places(there);

    // Nothing about sources is on screen until one is asked for.
    await expect(chip).toHaveCount(0);
    await expect(panel).toHaveCount(0);
    await runCommand(page, 'Connect a source');
    await expect(panel).toContainText('nothing is added to the diagram unless you add it');
    await panel.locator('input[type="file"]').setInputFiles({ name: 'shop.discovery.json', mimeType: 'application/json', buffer: snapshot });

    // What was found is listed, with how each is known, and nothing is ticked or drawn.
    await expect(group('Applications').getByRole('checkbox')).toHaveCount(3);
    // A row says how it is known only when that is worth saying: a store taken from an image is
    // inferred; an application written in the file says nothing.
    await expect(group('Stores')).toContainText('inferred');
    await expect(group('Applications')).not.toContainText('found in source');
    await expect(group('Projects in the folder')).toContainText('a Node package');
    await expect(panel.getByRole('checkbox', { checked: true })).toHaveCount(0);
    await expect(chip).toHaveText('1 source');
    await expect(drawn).toHaveCount(4);

    // Two of them are chosen, and shown on the canvas before anything is written.
    await group('Applications').getByRole('checkbox', { name: 'catalog', exact: true }).check();
    await group('Stores').getByRole('checkbox', { name: 'catalog-cache', exact: true }).check();
    await panel.getByRole('button', { name: 'Add to the diagram' }).click();
    await expect(preview).toContainText('2 shapes and 1 connector from shop');
    await expect(page.locator('.dc-agent-preview .dc-agent-preview-tag')).toHaveText('From shop');
    await expect(drawn).toHaveCount(4);
    await expect(panel).toBeHidden();

    // Added: one step, with what was there where it was.
    await preview.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(drawn).toHaveCount(6);
    await expect(preview).toHaveCount(0);
    expect(await places(there)).toEqual(before);
    // The panel is back, and what was added is beside it, not under it; nothing is selected.
    await expect(panel).toBeVisible();
    await cameraAtRest(page);
    const edge = (await panel.boundingBox())!.x;
    for (const name of ['catalog', 'catalog-cache']) {
      const box = (await drawn.filter({ has: page.getByText(name, { exact: true }) }).boundingBox())!;
      expect(box.x + box.width, name).toBeLessThanOrEqual(edge);
    }
    await expect(page.locator('.react-flow__node.selected')).toHaveCount(0);
    await expect(group('Applications').getByRole('treeitem').filter({ hasText: 'catalog' })).toContainText('Drawn');

    // One undo takes all of it away again.
    await page.locator('.react-flow__pane').click({ position: { x: 30, y: 300 } });
    await page.keyboard.press(`${MOD}+z`);
    await expect(drawn).toHaveCount(4);
    expect(await places(there)).toEqual(before);
    await expect(group('Applications').getByRole('checkbox')).toHaveCount(3);

    // And a fact can be said to be a shape that is already there: Orders gains a reference, and
    // nothing is drawn.
    await shape(page, 'orders').locator('.dc-node').click();
    await group('Applications').getByRole('checkbox', { name: 'orders', exact: true }).check();
    await panel.getByRole('button', { name: 'This is Orders' }).click();
    const orders = group('Applications').getByRole('treeitem').filter({ hasText: 'orders' });
    await expect(orders).toContainText('Drawn');
    await expect(orders.getByRole('checkbox')).toHaveCount(0);
    await expect(drawn).toHaveCount(4);
    expect(await places(there)).toEqual(before);
    await orders.getByRole('button', { name: 'Go to the shape for orders' }).click();
    await expect(shape(page, 'orders')).toHaveClass(/selected/);
    await expect(popover(page).locator('.dc-element-explore')).toContainText('1 reference');
  });
  test('across sources: a candidate is confirmed through its preview, one is set aside, and both decisions outlast a refresh', async ({ page }) => {
    // Three repositories of an online store, each read from the command line
    // (`draftcanvas discover --repo tests/fixtures/sources/across/<name>`) and brought in as a snapshot.
    const snapshot = (name: string) => ({ name: `${name}.discovery.json`, mimeType: 'application/json', buffer: readFileSync(`e2e/fixtures/sources/across/${name}.discovery.json`) });
    await importDocument(page, twoViewStore(), 'store.draftcanvas');
    const panel = page.locator('.dc-sources');
    const across = panel.locator('.dc-sources-across');
    const preview = page.locator('.dc-sources-bar');
    const connectors = page.locator('.react-flow__edge');
    await runCommand(page, 'Connect a source');
    await panel.locator('.dc-sources-scroll > input[type="file"]').setInputFiles(snapshot('orders'));
    // One source: nothing across sources to say, and nothing said.
    await expect(panel.locator('.dc-sources-block')).toHaveCount(1);
    await expect(across).toHaveCount(0);
    for (const name of ['payments', 'notifications']) {
      await panel.getByRole('button', { name: 'Connect another source…' }).click();
      await panel.locator('.dc-sources-scroll > input[type="file"]').setInputFiles(snapshot(name));
    }
    await expect(panel.locator('.dc-sources-block')).toHaveCount(3);

    // Closed to begin with, its heading the count of what is to look at and nothing else.
    const toggle = across.getByRole('button', { name: /Across sources/ });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle).toHaveText(/Across sources\s*2 to look at/);
    await expect(across.locator('.dc-sources-across-row')).toHaveCount(0);
    await toggle.click();
    const calls = across.locator('.dc-sources-across-row').filter({ hasText: 'orders-api calls payments-service' });
    const event = across.locator('.dc-sources-across-row').filter({ hasText: 'orders-api publishes orders.created.v1, notifications consumes it' });
    await expect(calls).toContainText('same host payments.internal:8080');
    await expect(event).toContainText('same topic on kafka-1.internal');
    await expect(across).not.toContainText(/likely|score|confidence|%/);
    // Expanded: where each side says it, and why the two were put side by side.
    await calls.getByRole('button', { name: 'orders-api calls payments-service' }).click();
    await expect(calls).toContainText('orders: PaymentsClient.java:8');
    await expect(calls).toContainText('payments: openapi.yaml:3');
    await expect(calls).toContainText('a specification in the other source lists that host among its servers');

    // Confirmed: shown on the canvas first, written only on Add, as one connector.
    const before = await connectors.count();
    await calls.getByRole('button', { name: 'Confirm', exact: true }).click();
    await expect(preview).toContainText('orders-api calls payments-service');
    await expect(connectors).toHaveCount(before);
    await preview.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(preview).toHaveCount(0);
    await expect(connectors).toHaveCount(before + 1);

    // The other is set aside: not the same. Nothing is drawn for it.
    await event.getByRole('button', { name: 'Not the same' }).click();
    await expect(toggle).toHaveText(/nothing to look at/);
    await expect(connectors).toHaveCount(before + 1);
    const decided = across.locator('.dc-sources-across-decided');
    await decided.locator('summary').click();
    await expect(decided.locator('.dc-sources-across-row')).toHaveCount(2);
    await expect(decided).toContainText('Confirmed');
    await expect(decided).toContainText('Not the same');

    // Read again (the same snapshot brought in once more): both decisions stand.
    await panel.locator('.dc-sources-block').nth(2).locator('input[type="file"]').setInputFiles(snapshot('notifications'));
    await panel.locator('.dc-sources-block').nth(1).locator('input[type="file"]').setInputFiles(snapshot('payments'));
    await expect(toggle).toHaveText(/nothing to look at/);
    await expect(decided.locator('.dc-sources-across-row')).toHaveCount(2);
    await expect(decided).not.toContainText('no longer offered');
    await expect(connectors).toHaveCount(before + 1);
  });
  test('a proposed change, discussed and presented without touching what exists', async ({ page }) => {
    const part = (id: string, type: string, text: string, x: number, y: number, extra: Record<string, unknown> = {}) => ({ id, type, text, x, y, width: 180, height: 84, z: 0, ...extra });
    const line = (id: string, source: string, target: string, semantic: string) => ({ id, source, target, semantic, semanticsOrigin: 'explicit', directed: true, routing: 'orthogonal' });
    await importDocument(page, {
      format: 'draft-canvas',
      version: 39,
      metadata: { id: 'proposed-journey', title: 'Online store', createdAt: 1, updatedAt: 1 },
      nodes: [
        part('web', 'service', 'Storefront', 0, 0),
        part('orders', 'service', 'Orders', 320, 0),
        part('stock', 'service', 'Stock', 640, 0),
        part('events', 'queue', 'order-events', 320, 220, { queueKind: 'queue', height: 48 }),
        part('pricing', 'service', 'Pricing', 640, 260),
        part('tax', 'service', 'Tax rules', 960, 260),
      ],
      edges: [
        line('e1', 'web', 'orders', 'http'),
        line('e2', 'orders', 'stock', 'calls'),
        line('e3', 'orders', 'events', 'publishes'),
        line('e4', 'stock', 'pricing', 'calls'),
        line('e5', 'pricing', 'orders', 'calls'),
        line('e6', 'pricing', 'tax', 'calls'),
      ],
      flows: [{ id: 'f1', title: 'Pricing an order', steps: [{ id: 's1', edgeId: 'e2' }, { id: 's2', edgeId: 'e4' }] }],
      viewport: { x: 0, y: 0, zoom: 1 },
      settings: {},
    }, 'store.draftcanvas');
    // As drawn: a queue nothing consumes, and Orders, Stock and Pricing calling each other in a loop.
    await expectFindings(page, '2 findings');

    // Pricing, from its Details: one undo step, and the drawing keeps its size and place.
    const pricing = shape(page, 'pricing');
    const before = await pricing.boundingBox();
    await pricing.click();
    await popover(page).getByRole('button', { name: 'Details' }).click();
    await popover(page).getByRole('button', { name: 'Status: Existing' }).click();
    await page.getByRole('option', { name: 'Proposed' }).click();
    await expect(page.locator('.react-flow__node[data-id="pricing"] .dc-node')).toContainText('PROPOSED');
    // The same box, to within half a pixel: WebKit and Firefox report it a fraction apart from one
    // paint to the next.
    const marked = (await pricing.boundingBox())!;
    for (const key of ['x', 'y', 'width', 'height'] as const) expect(marked[key]).toBeCloseTo(before![key], 0);
    await page.keyboard.press('Escape');
    // Tax rules, from ⌘K.
    await shape(page, 'tax').click();
    await runCommand(page, 'Mark as proposed');
    await expect(page.locator('.react-flow__node[data-id="tax"] .dc-node')).toContainText('PROPOSED');
    await page.keyboard.press('Escape');
    // The connector into Pricing, from ⌘K.
    await clickEdge(page, page.locator('.react-flow__edge[data-id="e4"] .dc-edge-line'));
    await runCommand(page, 'Mark as proposed');
    const sleeve = page.locator('.react-flow__edge[data-id="e4"] .dc-edge-proposed');
    await expect(sleeve).toHaveCount(1);
    // The sleeve is painted with a hatching the canvas defines, under the line, and never hit: the
    // connector's own hit path is still what a click takes, so it stays selected through it.
    const paint = await sleeve.evaluate((path) => {
      const id = /url\(["']?#([^"')]+)/u.exec(path.getAttribute('stroke') ?? '')?.[1];
      return { defined: Boolean(id && document.getElementById(id)?.tagName.toLowerCase() === 'pattern'), events: getComputedStyle(path).pointerEvents, under: path.nextElementSibling?.classList.contains('dc-edge-line') };
    });
    expect(paint).toEqual({ defined: true, events: 'none', under: true });
    await expect(page.locator('.react-flow__edge[data-id="e4"].selected')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await clickEdge(page, page.locator('.react-flow__edge[data-id="e4"] .dc-edge-line'));
    await expect(page.locator('.react-flow__edge[data-id="e4"].selected')).toHaveCount(1);
    await expect(sleeve).toHaveCount(1);
    await page.keyboard.press('Escape');

    // Checks read what exists: the loop runs through what is only proposed, so it is not there.
    await expectFindings(page, '1 finding');
    await openChecks(page);
    const checks = page.getByRole('complementary', { name: 'Checks' });
    await expect(checks.locator('.dc-checks-row')).toHaveCount(1);
    await checks.getByText('Include proposed').click();
    await expect(checks.locator('.dc-checks-row')).toHaveCount(2);
    await expect(checks.locator('.dc-checks-row').first()).toContainText('call each other in a loop');
    await checks.getByText('Include proposed').click();
    await expect(checks.locator('.dc-checks-row')).toHaveCount(1);
    await page.keyboard.press('Escape');

    // An open point about the proposed Tax rules, and two replies under it.
    await shape(page, 'tax').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Add open point…' }).click();
    await page.getByRole('button', { name: 'Awaiting input' }).click();
    await page.keyboard.type('Who owns the tax tables?');
    await page.keyboard.press('Enter');
    await page.locator('.dc-open-point-marker').first().click();
    const reply = page.getByLabel('Reply to this point');
    await reply.fill('Finance does.');
    await reply.press('Enter');
    await expect(page.locator('.dc-open-point-reply')).toHaveCount(1);
    await page.getByLabel('Reply to this point').fill('Then Finance reviews this change.');
    await page.getByLabel('Reply to this point').press('Enter');
    await expect(page.locator('.dc-open-point-reply')).toHaveCount(2);
    await expect(page.locator('.dc-open-point-reply').nth(1)).toContainText('Then Finance reviews this change.');
    await page.keyboard.press('Escape');

    // The walkthrough: the design as it is first, then as proposed.
    await page.keyboard.press('Escape');
    await toggleFlows(page);
    const flows = page.getByRole('region', { name: 'Flows' });
    await flows.getByRole('button', { name: 'Expand' }).click();
    await flows.getByRole('button', { name: 'More for step 1' }).click();
    await page.getByRole('button', { name: 'Show as it is' }).click();
    await page.getByRole('button', { name: 'More for step 2' }).click();
    await page.getByRole('button', { name: 'Show as proposed' }).click();
    await expect(page.locator('.dc-flow-step-chip[data-show="existing"]')).toHaveCount(1);
    await expect(page.locator('.dc-flow-step-chip[data-show="proposed"]')).toHaveCount(1);

    await page.getByRole('button', { name: 'Present Pricing an order' }).click();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.dc-explain-count')).toHaveText('Step 1 / 2');
    // As it is: what is proposed is not in the picture, and nothing else moved.
    await expect(page.locator('.react-flow__node[data-id="pricing"] .dc-node')).toHaveAttribute('data-buildup', 'unseen');
    await expect(page.locator('.react-flow__node[data-id="tax"] .dc-node')).toHaveAttribute('data-buildup', 'unseen');
    await expect(page.locator('.react-flow__edge[data-id="e5"] .dc-edge')).toHaveAttribute('data-buildup', 'unseen');
    await expect(page.locator('.react-flow__node[data-id="stock"] .dc-node')).not.toHaveAttribute('data-buildup', /.+/);
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.dc-explain-count')).toHaveText('Step 2 / 2');
    // As proposed: there, drawn as proposed.
    await expect(page.locator('.react-flow__node[data-id="pricing"] .dc-node')).not.toHaveAttribute('data-buildup', /.+/);
    await expect(page.locator('.react-flow__node[data-id="pricing"] .dc-node')).toContainText('PROPOSED');
    await page.keyboard.press('Escape');
    // Nothing about presenting was kept: the shape is back, still proposed, at its own size.
    await expect(shape(page, 'pricing')).toBeVisible();
    await expect(page.locator('.react-flow__node[data-id="pricing"] .dc-node')).not.toHaveAttribute('data-buildup', /.+/);
    const after = (await shape(page, 'pricing').boundingBox())!;
    expect([Math.round(after.width / after.height * 100)]).toEqual([Math.round(before!.width / before!.height * 100)]);
  });
});
