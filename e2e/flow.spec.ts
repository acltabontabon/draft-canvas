import { openGallery } from './library';
import { expect, test, type Page } from '@playwright/test';
import { cameraAtRest, newCanvas, connect, create, reopenAfterReload, toggleFlows, presentButton } from './canvas';
import { walkthroughStore } from './fixtures/twoViews';

/**
 * Flows: build one from existing connectors, present it, and reuse the same
 * architecture for a second scenario without redrawing anything.
 */

/**
 * Shows the Flows panel — the one surface for flows — unless it is already showing. Creating
 * a flow opens the panel on its own (to name it), and the toolbar's Flows row is a toggle,
 * so clicking blindly would close it again.
 */
async function openFlowPanel(page: Page) {
  const panel = page.locator('.dc-flow-panel');
  if (!(await panel.isVisible())) await toggleFlows(page);
  await expect(panel).toBeVisible();
}

/** Renames the `index`-th flow in the panel the way a user does: double-click the name, type, Enter. */
async function renameFlow(page: Page, index: number, title: string) {
  const row = page.locator('.dc-flow-item').nth(index);
  await row.locator('.dc-flow-title').dblclick();
  const field = page.locator('.dc-flow-title-input');
  await field.fill(title);
  await field.press('Enter');
  await expect(row.locator('.dc-flow-title')).toHaveText(title);
}

async function closeFlowPanel(page: Page) {
  await page.locator('.dc-flow-panel').getByRole('button', { name: 'Close' }).click();
}

async function labelNode(page: Page, index: number, text: string) {
  const node = page.locator('.dc-node').nth(index);
  await node.dblclick();
  const editor = page.locator('.dc-node-editor');
  await expect(editor).toBeVisible();
  await editor.fill(text);
  await editor.press('Enter');
  await expect(editor).toBeHidden();
}

/**
 * Clicks a connector at its own rendered path's true midpoint — not the
 * naive average of its two endpoint nodes' centers, which drifts off the
 * actual (possibly stepped/curved) path whenever the two nodes differ
 * noticeably in height, exactly as a Service (68px tall by default) and a
 * Queue (48px) do. `edgeIndex` is this edge's position in `document.edges`
 * creation order — matching `.dc-edge-line`'s DOM order — not a node index.
 */
async function clickEdgeBetween(page: Page, edgeIndex: number) {
  const path = page.locator('.dc-edge-line').nth(edgeIndex);
  const point = await path.evaluate((el: SVGPathElement) => {
    const len = el.getTotalLength();
    const p = el.getPointAtLength(len / 2);
    const ctm = el.getScreenCTM()!;
    const screenPoint = new DOMPoint(p.x, p.y).matrixTransform(ctm);
    return { x: screenPoint.x, y: screenPoint.y };
  });
  await page.mouse.click(point.x, point.y);
}

/**
 * Selects a connector (by its position in `document.edges` creation order — see
 * `clickEdgeBetween`) and adds it to a flow through the popover's flow chip, whose behaviour
 * follows its `data-flow-state`: with no flows at all (`none`) one click starts a flow with this
 * connector; with an active flow the connector isn't in (`add`) one click appends it; otherwise
 * (`list`) it opens the membership checklist. Starting a new flow lands in the Flows panel's name
 * field — `newTitle` types a name, or Enter keeps the default ("Untitled flow", numbered after).
 */
async function addToFlow(page: Page, edgeIndex: number, existingFlowTitle?: string, newTitle?: string) {
  await clickEdgeBetween(page, edgeIndex);
  const chip = page.locator('.dc-edge-inspector [data-flow-state]');
  // Up front for a step of a flow, or with a flow in hand to add it to; otherwise under Details.
  if (!(await chip.isVisible())) await page.locator('.dc-edge-inspector').getByRole('button', { name: /^Details/ }).click();
  await expect(chip).toBeVisible();
  const state = await chip.getAttribute('data-flow-state');

  if (!existingFlowTitle) {
    if (state === 'none') {
      await chip.click();
    } else {
      // Only the checklist can start a *second* flow from a connector.
      expect(state).toBe('list');
      await chip.click();
      await page.getByRole('button', { name: '+ New flow' }).click();
    }
    const field = page.locator('.dc-flow-title-input');
    await expect(field).toBeFocused();
    if (newTitle) await field.fill(newTitle);
    await field.press('Enter');
    return;
  }

  if (state === 'add') {
    await expect(chip).toHaveAccessibleName(`Add to ${existingFlowTitle}`);
    await chip.click();
  } else {
    await chip.click();
    // Not `.dc-edge-inspector-panel` — that base class is shared with the connector's own
    // contextual editor; `.dc-edge-inspector-membership` is this checklist's own class.
    await expect(page.locator('.dc-edge-inspector-membership')).toBeVisible();
    const checkbox = page.getByRole('checkbox', { name: existingFlowTitle });
    await expect(checkbox).not.toBeChecked();
    await checkbox.check();
    await expect(checkbox).toBeChecked();
  }
  await expect(chip).toContainText(existingFlowTitle);
}

/**
 * Builds Client -> API -> Payment -> Queue, four nodes and three connectors.
 * The Queue is deliberately left unlabeled: a Queue has no editable name at
 * all (see `DraftNodeView.tsx`'s `beginEditing` — its identity is always just
 * its kind, "Queue"/"Topic"/"Stream"), so there's nothing here to type.
 */
async function buildArchitecture(page: Page) {
  await create(page, 'Actor', { x: 150, y: 180 });
  await labelNode(page, 0, 'Client');
  await create(page, 'Service', { x: 430, y: 180 });
  await labelNode(page, 1, 'API');
  await create(page, 'Service', { x: 710, y: 180 });
  await labelNode(page, 2, 'Payment');
  await create(page, 'Queue', { x: 990, y: 180 });

  await connect(page, 0, 1); // Client -> API
  await connect(page, 1, 2); // API -> Payment
  await connect(page, 2, 3); // Payment -> Queue
  await expect(page.locator('.dc-edge-line')).toHaveCount(3);
}

test.describe('Flows', () => {
  test('builds a flow from existing connectors and presents it', async ({ page }) => {
    await newCanvas(page, 'Checkout');
    await buildArchitecture(page);

    // Every connector here says what it does without anyone typing a word — "calls", "publishes
    // to" — and joining a flow must not take that away. It used to: the step badge replaced the
    // relationship outright, so presenting stripped the meaning off the very connectors being
    // explained.
    const captionsBefore = await page.locator('.dc-edge-caption').count();
    expect(captionsBefore).toBeGreaterThan(0);

    // Add all three connectors, in order, to one flow.
    await addToFlow(page, 0);
    await addToFlow(page, 1, 'Untitled flow');
    await addToFlow(page, 2, 'Untitled flow');
    await expect(page.locator('.dc-edge-step')).toHaveCount(3);
    await expect(page.locator('.dc-edge-caption')).toHaveCount(captionsBefore);

    // Rename it in place, in the Flow panel.
    await openFlowPanel(page);
    await renameFlow(page, 0, 'Happy path');
    await expect(page.locator('.dc-flow-item')).toContainText('3 steps');
    await closeFlowPanel(page);

    // Present it — the active flow starts directly, no picker.
    await presentButton(page).click();
    await expect(page.locator('.dc-explain')).toBeVisible();
    await expect(page.locator('.dc-explain-flow-title')).toContainText('Happy path');
    // The opening first — the flow's title over its whole path — and the story on the first press.
    await expect(page.locator('.dc-present-card[data-kind="opening"]')).toContainText('Happy path');
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.dc-explain-count')).toContainText('Step 1 / 3');

    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.dc-explain-count')).toContainText('Step 2 / 3');
    await page.keyboard.press('Space');
    await expect(page.locator('.dc-explain-count')).toContainText('Step 3 / 3');
    await page.keyboard.press('ArrowLeft');
    await expect(page.locator('.dc-explain-count')).toContainText('Step 2 / 3');

    await page.keyboard.press('Escape');
    await expect(page.locator('.dc-explain')).toHaveCount(0);
    await expect(page.locator('.dc-toolbar')).toBeVisible();
  });

  test('the F shortcut opens the panel with focus already inside it, ready to navigate', async ({ page }) => {
    await newCanvas(page, 'Flow panel focus');
    await buildArchitecture(page);
    await addToFlow(page, 0);
    await closeFlowPanel(page);

    await page.keyboard.press('f');
    const panel = page.locator('.dc-flow-panel');
    await expect(panel).toBeVisible();
    const active = await page.evaluate(() => {
      const panel = document.querySelector('.dc-flow-panel');
      return panel?.contains(document.activeElement) ?? false;
    });
    expect(active).toBe(true);

    // No extra Tab needed — arrow keys already move between rows from here.
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('.dc-flow-item').first()).toBeFocused();
  });

  test('the F shortcut focuses "New flow" when there are no flows yet', async ({ page }) => {
    await newCanvas(page, 'Flow panel focus — empty');
    await page.keyboard.press('f');
    const panel = page.locator('.dc-flow-panel');
    await expect(panel).toBeVisible();
    await expect(panel.locator('.dc-flow-panel-empty').getByRole('button', { name: 'New flow' })).toBeFocused();
  });

  test('renaming a flow from the Flow panel is a document edit that survives a reload', async ({ page }) => {
    await newCanvas(page, 'Rename persistence');
    await buildArchitecture(page);

    await addToFlow(page, 0);

    await openFlowPanel(page);
    await renameFlow(page, 0, 'Renamed flow');

    // Survives a reload — this is a document edit, not transient UI state.
    // A reload lands back on the library, so re-open the diagram first, and
    // wait for autosave to actually persist before reloading at all.
    await expect(page.locator('.dc-save')).toContainText('Saved locally');
    await reopenAfterReload(page, 'Rename persistence');
    await expect(page.locator('.dc-editor')).toBeVisible();
    await openFlowPanel(page);
    await expect(page.locator('.dc-flow-item .dc-flow-title')).toHaveText('Renamed flow');
  });

  test('a freshly opened document with one flow opens on the whole diagram, and choosing the flow shows its step badges', async ({
    page,
  }) => {
    await newCanvas(page, 'Fresh open badges');
    await buildArchitecture(page);
    await addToFlow(page, 0);
    await addToFlow(page, 1, 'Untitled flow');
    await expect(page.locator('.dc-edge-step')).toHaveCount(2);

    // Reopening from the library is the "fresh open" this guards — a reload
    // keeps the in-memory store, which would mask a regression here.
    await page.getByRole('button', { name: 'Back to your diagrams' }).click();
    await openGallery(page);
    await page.locator('.dc-library-item', { hasText: 'Fresh open badges' }).click();
    await expect(page.locator('.dc-editor')).toBeVisible();

    // Opening never selects a flow, however many the document has: the default view is the whole
    // diagram, so there are no step badges until the user picks the flow.
    await openFlowPanel(page);
    await expect(page.locator('.dc-flow-diagram')).toHaveAttribute('data-selected', 'true');
    await expect(page.locator('.dc-flow-item')).not.toHaveAttribute('data-selected', 'true');
    await expect(page.locator('.dc-edge-step')).toHaveCount(0);

    await page.locator('.dc-flow-item .dc-flow-item-head').click();
    await expect(page.locator('.dc-flow-item')).toHaveAttribute('data-selected', 'true');
    await expect(page.locator('.dc-edge-step')).toHaveCount(2);
  });

  test('a chosen flow names itself on the canvas, and Escape or Whole diagram leaves it', async ({ page }) => {
    await newCanvas(page, 'Leaving a flow');
    await buildArchitecture(page);
    await addToFlow(page, 0, undefined, 'Checkout');
    await addToFlow(page, 1, 'Checkout');
    const pill = page.getByRole('status', { name: 'Showing the Checkout flow' });
    await expect(pill).toBeVisible();
    await expect(page.locator('.dc-edge-step')).toHaveCount(2);

    // A selected connector is what Escape means first — the flow stays chosen.
    await clickEdgeBetween(page, 2);
    await page.keyboard.press('Escape');
    await expect(pill).toBeVisible();

    // With nothing selected, Escape on the canvas steps back out to the whole diagram.
    await page.locator('.react-flow__pane').click({ position: { x: 40, y: 400 } });
    await expect.poll(() => page.locator('.react-flow__node.selected, .react-flow__edge.selected').count()).toBe(0);
    await page.keyboard.press('Escape');
    await expect(pill).toBeHidden();
    await expect(page.locator('.dc-edge-step')).toHaveCount(0);

    // Choosing it again, the pill's own button does the same.
    await openFlowPanel(page);
    await page.locator('.dc-flow-item .dc-flow-item-head').click();
    await expect(pill).toBeVisible();
    await pill.getByRole('button', { name: 'Whole diagram' }).click();
    await expect(pill).toBeHidden();
    await expect(page.locator('.dc-flow-diagram')).toHaveAttribute('data-selected', 'true');
  });

  test('reorders and removes steps from the Flow panel', async ({ page }) => {
    await newCanvas(page, 'Reordering');
    await buildArchitecture(page);

    await addToFlow(page, 0);
    await page.getByLabel('Diagram title').click();
    await addToFlow(page, 1, 'Untitled flow');

    await openFlowPanel(page);
    // A freshly created flow is already expanded; only click if it isn't.
    const expand = page.locator('.dc-flow-expand');
    if ((await expand.getAttribute('aria-expanded')) !== 'true') await expand.click();
    const steps = page.locator('.dc-flow-step-row');
    await expect(steps).toHaveCount(2);
    await expect(steps.nth(0)).toContainText('Client → API');
    await expect(steps.nth(1)).toContainText('API → Payment');

    // Move the second step earlier.
    await steps.nth(1).getByRole('button', { name: 'Move step 2 earlier' }).click();
    await expect(page.locator('.dc-flow-step-row').nth(0)).toContainText('API → Payment');

    // Remove one step.
    await page.locator('.dc-flow-step-row').nth(0).getByRole('button', { name: 'Remove step' }).click();
    await expect(page.locator('.dc-flow-step-row')).toHaveCount(1);
  });

  test('multiple flows reuse the same architecture and diverge independently', async ({ page }) => {
    await newCanvas(page, 'Two scenarios');
    await buildArchitecture(page);
    await openFlowPanel(page);

    // Flow A: Client -> API -> Payment. Named as it is created; the second connector is one
    // click because "Happy path" is now the active flow.
    await addToFlow(page, 0, undefined, 'Happy path');
    await addToFlow(page, 1, 'Happy path');

    // Flow B: shares the first step, then goes straight from API to the queue. Its first
    // connector already belongs to Happy path, so the chip opens the checklist to start it.
    await addToFlow(page, 0, undefined, 'Fast path');
    await addToFlow(page, 2, 'Fast path');

    await expect(page.locator('.dc-flow-item')).toHaveCount(2);
    await expect(page.locator('.dc-flow-item').nth(0)).toContainText('2 steps');
    await expect(page.locator('.dc-flow-item').nth(1)).toContainText('2 steps');

    // Present the second flow explicitly from its own row.
    await page.locator('.dc-flow-item').nth(1).getByRole('button', { name: /^Present/ }).click();
    await expect(page.locator('.dc-explain-flow-title')).toContainText('Fast path');
    await expect(page.locator('.dc-explain-flow-pos')).toContainText('Flow 2 of 2');
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.dc-explain-count')).toContainText('Step 1 / 2');
  });

  test('moves between flows mid-presentation, and the presentation survives the picker', async ({ page }) => {
    await newCanvas(page, 'Following a question');
    await buildArchitecture(page);
    await openFlowPanel(page);
    // Two flows over one architecture, sharing their first connector — the shape a real diagram
    // has, and the one where switching flows mid-sentence actually matters.
    await addToFlow(page, 0, undefined, 'Happy path');
    await addToFlow(page, 1, 'Happy path');
    await addToFlow(page, 0, undefined, 'Payment retries');
    await addToFlow(page, 2, 'Payment retries');

    await page.locator('.dc-flow-item').nth(0).getByRole('button', { name: /^Present/ }).click();
    await expect(page.locator('.dc-explain-flow-title')).toContainText('Happy path');
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.dc-explain-count')).toContainText('Step 1 / 2');

    // Step within the flow, then leave it for the next one — the two must stay distinct.
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.dc-explain-count')).toContainText('Step 2 / 2');
    await page.keyboard.press('Shift+ArrowRight');
    await expect(page.locator('.dc-explain-flow-title')).toContainText('Payment retries');
    // The destination opens at its own beginning, never in the middle of someone else's story.
    await expect(page.locator('.dc-present-card[data-kind="opening"]')).toContainText('Payment retries');
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.dc-explain-count')).toContainText('Step 1 / 2');

    // Past the last step the story closes on its whole path; the end of the last flow is the end
    // of the walkthrough, and says so rather than wrapping.
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.dc-explain-count')).toContainText('Step 2 / 2');
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.dc-present-card[data-kind="closing"]')).toBeVisible();
    await expect(page.locator('.dc-explain-end')).toHaveText('End');
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.dc-explain-flow-title')).toContainText('Payment retries');
    await page.keyboard.press('Shift+ArrowRight');
    await expect(page.locator('.dc-explain-flow-title')).toContainText('Payment retries');

    // Jump straight back with the picker, which Escape must close *without* ending the
    // presentation — `EditorScreen`'s Escape cascade owns the press otherwise.
    await page.keyboard.press('Shift+F');
    const picker = page.locator('.dc-flow-picker');
    await expect(picker).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(picker).toHaveCount(0);
    await expect(page.locator('.dc-explain-bar')).toBeVisible();
    // Nor after a press on the picker's own heading, which had taken the focus out of it.
    await page.keyboard.press('Shift+F');
    await picker.locator('.dc-flow-picker-title').click();
    await page.keyboard.press('Escape');
    await expect(picker).toHaveCount(0);
    await expect(page.locator('.dc-explain-bar')).toBeVisible();
    // Tab leaves it too, never open behind the focus.
    await page.keyboard.press('Shift+F');
    await page.keyboard.press('Tab');
    await expect(picker).toHaveCount(0);
    await expect(page.locator('.dc-explain-bar')).toBeVisible();

    // Off the strip, with the other things reached for once a talk; Shift and an arrow go there too.
    await page.getByRole('button', { name: 'More' }).click();
    await page.getByRole('menuitem', { name: 'Previous flow' }).click();
    await expect(page.locator('.dc-explain-flow-title')).toContainText('Happy path');

    // Nothing about walking the flows was an edit.
    await page.keyboard.press('Escape');
    await expect(page.locator('.dc-toolbar')).toBeVisible();
    await openFlowPanel(page);
    await expect(page.locator('.dc-flow-item').nth(0)).toContainText('2 steps');
    await expect(page.locator('.dc-flow-item').nth(1)).toContainText('2 steps');
  });

  test('marks a connector async (dashed) and gives it a condition chip', async ({ page }) => {
    await newCanvas(page, 'Async and conditions');
    // Two plain, unclassified shapes — not two Services (which now get the opinionated
    // Service→Service editor, whose own Sync/Async choice deliberately never dashes the line —
    // see `connector-semantics.spec.ts`'s "never dashes the primary request line" test), not
    // a service/queue pair (auto-inferred as an EVENT connector, whose dash pattern would take
    // priority over the plain `async` flag this test is actually exercising), and not two
    // Junctions (a routing point, not a component — its connector drops the Flow kind/Condition
    // fields entirely, see `connector-semantics.spec.ts`'s "Junction connector" tests). Two
    // `Text` nodes have no capability-matrix entry at all, so they keep the generic,
    // unrestricted "Flow kind" picker this coupling still applies to.
    await create(page, 'Text', { x: 300, y: 250 });
    await create(page, 'Text', { x: 700, y: 250 });
    await connect(page, 0, 1);

    await clickEdgeBetween(page, 0);
    // The connector popover's behaviour picker is visible immediately — see
    // `connector-semantics.spec.ts`'s file doc comment.
    // The standalone "Async" toggle was removed as redundant — picking the
    // "Async" kind already sets the flag too (see `setEdgeKind`). Every dropdown in this
    // popover is a custom `InspectorSelect`, not a native `<select>` — see
    // `connector-semantics.spec.ts`'s file doc comment for the click-to-open, click-option
    // interaction pattern.
    await page.getByRole('button', { name: 'Flow kind' }).click();
    await page.getByRole('option', { name: 'Async', exact: true }).click();
    await expect(page.locator('.dc-edge-line')).toHaveCSS('stroke-dasharray', /6.*4/);

    await page.getByRole('button', { name: /^Details/ }).click();
    const condition = page.getByRole('textbox', { name: 'Condition' });
    await condition.fill('approved');
    await condition.press('Enter');
    await expect(page.locator('.dc-edge-condition')).toContainText('[approved]');
  });

  test('an old single-walkthrough file migrates into one Flow', async ({ page }) => {
    const legacy = {
      format: 'draft-canvas',
      version: 1,
      metadata: { id: 'd1', title: 'Legacy walkthrough', createdAt: 1, updatedAt: 2 },
      nodes: [
        { id: 'a', type: 'service', x: 0, y: 0, width: 176, height: 68, z: 0, text: 'A' },
        { id: 'b', type: 'service', x: 300, y: 0, width: 176, height: 68, z: 0, text: 'B' },
      ],
      edges: [
        { id: 'e1', source: 'a', target: 'b', directed: true, routing: 'smoothstep', sequence: 1 },
      ],
      viewport: { x: 0, y: 0, zoom: 1 },
      settings: { showSequence: true, grid: 'dots' },
    };

    await page.goto('/');
    await page.setInputFiles('input[type="file"]', {
      name: 'legacy.draftcanvas',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(legacy)),
    });
    await expect(page.locator('.dc-editor')).toBeVisible();

    await presentButton(page).click();
    await expect(page.locator('.dc-explain')).toBeVisible();
    await expect(page.locator('.dc-explain-flow-title')).toContainText('Walkthrough');
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.dc-explain-count')).toContainText('Step 1 / 1');
  });

  test('Present walks a diagram with no flows; a clicked connector is told next, and the walk is kept', async ({ page }) => {
    await newCanvas(page, 'Walk');
    await buildArchitecture(page);
    await page.keyboard.press('Escape');

    // No flow was ever made: Present follows the arrows instead of showing a still picture.
    await presentButton(page).click();
    await expect(page.locator('.dc-present-card[data-kind="opening"]')).toContainText('Whole diagram');
    await expect(page.locator('.dc-explain-count')).toHaveText('3 steps');
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.dc-explain-count')).toHaveText('Step 1 / 3');

    // The last connector, clicked, is told next: the walk takes the order the presenter does.
    await cameraAtRest(page);
    await clickEdgeBetween(page, 2);
    await expect(page.locator('.dc-explain-count')).toHaveText('Step 2 / 3');
    await expect(page.locator('.dc-present-caption')).toContainText('Payment');
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.dc-present-caption')).toContainText('API');

    // Nothing is the file's until it is kept; then it is a flow like any other, in that order.
    await page.getByRole('button', { name: 'Keep as a flow' }).click();
    await expect(page.getByRole('button', { name: 'Keep as a flow' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.locator('.dc-editor')).toHaveAttribute('data-mode', 'edit');
    await openFlowPanel(page);
    await expect(page.locator('.dc-flow-item')).toHaveCount(1);
    await expect(page.locator('.dc-flow-item')).toContainText('Whole diagram');
    await expect(page.locator('.dc-flow-item')).toContainText('3 steps');
  });

  test('the Present menu offers the whole diagram beside a saved flow, and the selection', async ({ page }) => {
    await newCanvas(page, 'Menu');
    await buildArchitecture(page);
    await addToFlow(page, 0);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');

    // One shape chosen: the button says it will walk on from there, and the menu names all three.
    await page.locator('.dc-node').nth(1).click();
    await expect(page.getByRole('button', { name: 'Present selection', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'What to present', exact: true }).click();
    const menu = page.getByRole('menu', { name: 'What to present' });
    await expect(menu.getByRole('menuitem')).toHaveCount(4);
    await expect(menu.getByRole('menuitem').nth(0)).toContainText('From API');
    await menu.getByRole('menuitem', { name: /^Whole diagram/ }).click();
    await expect(page.locator('.dc-present-card[data-kind="opening"]')).toContainText('Whole diagram');
    await expect(page.locator('.dc-explain-count')).toHaveText('3 steps');
  });

  test('a walkthrough is written by hand in the Flows panel, each part of it one undo step', async ({ page }) => {
    // The online store: its Storefront has a flow of its own inside, and one step is told at the top.
    const store = walkthroughStore();
    store.flows = [{ id: 'visit', title: 'A visit', steps: [{ id: 'v1', edgeId: 'shopper-storefront' }] }];
    await page.goto('/');
    await page.setInputFiles('input[type="file"]', { name: 'store.draftcanvas', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(store)) });
    await expect(page.locator('.dc-editor')).toBeVisible();
    await openFlowPanel(page);
    const panel = page.locator('.dc-flow-panel');
    await panel.getByLabel('Expand').click();
    const rows = panel.locator('.dc-flow-step-row-group');
    const names = panel.locator('.dc-flow-step-row');
    const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
    const undo = () => page.keyboard.press(`${MOD}+z`);
    const redo = () => page.keyboard.press(`${MOD}+Shift+z`);

    // A caption is written where it is read. Until there is one the connector's own words stand in.
    const first = rows.nth(0);
    await expect(first.locator('.dc-flow-step-caption')).toHaveText('calls over HTTP');
    await first.locator('.dc-flow-step-caption').click();
    const caption = panel.getByRole('textbox', { name: 'Caption for step 1' });
    await expect(caption).toBeFocused();
    await caption.fill('A shopper opens the store');
    await caption.press('Enter');
    await expect(names.nth(0)).toHaveAccessibleName('Step 1: Shopper → Storefront, A shopper opens the store');
    // Escape keeps what was there, and closes the field rather than the panel.
    await first.locator('.dc-flow-step-caption').click();
    await caption.fill('Never mind');
    await caption.press('Escape');
    await expect(panel).toBeVisible();
    await expect(first.locator('.dc-flow-step-caption')).toHaveText('A shopper opens the store');
    await undo();
    await expect(first.locator('.dc-flow-step-caption')).toHaveText('calls over HTTP');
    await redo();
    await expect(first.locator('.dc-flow-step-caption')).toHaveText('A shopper opens the store');

    // A step that is a view of the diagram: what is on screen now, with nothing singled out.
    await panel.getByRole('button', { name: 'Add this view' }).click();
    await expect(rows).toHaveCount(2);
    await expect(names.nth(1)).toHaveAccessibleName('Step 2: This view');
    // It shows what it took: the part of the canvas the panel leaves, outlined for a moment.
    const outline = page.locator('.dc-frame-preview');
    const taken = async () => {
      const [frame, cover, pane] = await Promise.all([outline.boundingBox(), panel.boundingBox(), page.locator('.react-flow').boundingBox()]);
      expect(frame!.x + frame!.width).toBeLessThanOrEqual(cover!.x + 1);
      // To the pixel or so: a frame is kept in whole units of the diagram.
      expect(Math.abs(frame!.x - pane!.x)).toBeLessThanOrEqual(1.5);
      expect(Math.abs(frame!.y - pane!.y)).toBeLessThanOrEqual(1.5);
      expect(Math.abs(frame!.height - pane!.height)).toBeLessThanOrEqual(2.5);
    };
    await expect(outline).toHaveCount(1);
    await taken();
    await page.mouse.move(200, 600);
    await expect(outline).toHaveCount(0);
    // And again whenever the step's row is looked at, for as long as it is.
    await rows.nth(1).hover();
    await expect(outline).toBeVisible();
    await taken();
    await page.mouse.move(200, 600);
    await expect(outline).toHaveCount(0);
    // The same at a narrower window: what is taken is what that window shows beside the panel.
    await page.setViewportSize({ width: 1024, height: 768 });
    await panel.getByRole('button', { name: 'Add this view' }).click();
    await expect(rows).toHaveCount(3);
    await taken();
    await page.mouse.move(200, 600);
    await page.keyboard.press(`${MOD}+z`);
    await expect(rows).toHaveCount(2);
    await page.setViewportSize({ width: 1280, height: 720 });
    // With nothing to say yet, the invitation shows only while the row is being looked at.
    await page.mouse.move(200, 600);
    await page.locator('.react-flow__pane').focus();
    await expect(rows.nth(1).locator('.dc-flow-step-caption')).toHaveCSS('opacity', '0');
    await rows.nth(1).hover();
    await expect(rows.nth(1).locator('.dc-flow-step-caption')).toHaveCSS('opacity', '1');
    await expect(rows.nth(1).locator('.dc-flow-step-caption')).toHaveText('Add a caption');
    await undo();
    await expect(rows).toHaveCount(1);
    await redo();
    await expect(rows).toHaveCount(2);

    // A step that lights what is selected, with no connector leading it. Offered only with a selection.
    await expect(panel.getByRole('button', { name: 'Add selection' })).toBeDisabled();
    await page.locator('.react-flow__node[data-id="storefront"]').click();
    await panel.getByRole('button', { name: 'Add selection' }).click();
    await expect(rows).toHaveCount(3);
    await expect(names.nth(2)).toHaveAccessibleName('Step 3: Storefront');
    await undo();
    await expect(rows).toHaveCount(2);
    await redo();
    await expect(rows).toHaveCount(3);

    // A note for the presenter: a quiet mark on the row, not the words.
    await rows.nth(2).hover();
    await panel.getByRole('button', { name: 'More for step 3' }).click();
    await panel.getByRole('button', { name: 'Note…' }).click();
    const note = panel.getByRole('textbox', { name: 'Note for step 3' });
    await note.fill('Say what a storefront is.\nThen go inside.');
    await note.press(`${MOD}+Enter`);
    await expect(rows.nth(2).getByRole('img', { name: 'Has a note' })).toBeVisible();
    await expect(rows.nth(2)).not.toContainText('Say what a storefront is.');
    await undo();
    await expect(rows.nth(2).getByRole('img', { name: 'Has a note' })).toHaveCount(0);
    await redo();
    await expect(rows.nth(2).getByRole('img', { name: 'Has a note' })).toBeVisible();

    // Going inside: offered for a step that lights one shape that can hold an inside, and the
    // room's own flows are what it can play there. The whole view unless one is chosen.
    await panel.getByRole('button', { name: 'Go inside here' }).click();
    await expect(rows.nth(2)).toContainText('Goes inside Storefront');
    const inner = panel.getByRole('combobox', { name: 'What to show inside Storefront' });
    await expect(inner).toHaveValue('');
    await inner.selectOption({ label: 'Play “Into the basket”' });
    await expect(inner).toHaveValue('in-the-basket');
    await undo();
    await expect(inner).toHaveValue('');
    await undo();
    await expect(rows.nth(2)).not.toContainText('Goes inside Storefront');
    await expect(panel.getByRole('button', { name: 'Go inside here' })).toBeVisible();
    await redo();
    await redo();
    await expect(inner).toHaveValue('in-the-basket');
    // Not offered where it would mean nothing: a connector's two shapes are not one shape to go inside.
    await rows.nth(0).hover();
    await panel.getByRole('button', { name: 'More for step 1' }).click();
    await expect(panel.getByRole('button', { name: 'Go inside here' })).toHaveCount(0);
    // Staying outside leaves the step, and the shape it lights.
    await rows.nth(2).hover();
    await panel.getByRole('button', { name: 'More for step 3' }).click();
    await panel.getByRole('button', { name: 'Stay outside', exact: true }).click();
    await expect(rows.nth(2)).not.toContainText('Goes inside Storefront');
    await expect(names.nth(2)).toHaveAccessibleName('Step 3: Storefront');
    await undo();
    await expect(rows.nth(2)).toContainText('Goes inside Storefront');

    // Pinning a view keeps the picture, and unpinning is the same undo away.
    await rows.nth(0).hover();
    await panel.getByRole('button', { name: 'More for step 1' }).click();
    await panel.getByRole('button', { name: 'Pin this view' }).click();
    await expect(rows.nth(0)).toContainText('Pinned view');
    await expect(panel.getByRole('button', { name: 'Update pinned view' })).toBeVisible();
    await undo();
    await expect(rows.nth(0)).not.toContainText('Pinned view');

    // Build-up is the flow's, a check that is on or off.
    const buildUp = panel.getByRole('button', { name: 'Build up' });
    await expect(buildUp).toHaveAttribute('aria-pressed', 'false');
    await buildUp.click();
    await expect(buildUp).toHaveAttribute('aria-pressed', 'true');
    await undo();
    await expect(buildUp).toHaveAttribute('aria-pressed', 'false');
    await redo();
    await expect(buildUp).toHaveAttribute('aria-pressed', 'true');

    // All of it is the file's: it is there again after a reload.
    await reopenAfterReload(page, 'Online store');
    await openFlowPanel(page);
    await page.locator('.dc-flow-panel').getByLabel('Expand').click();
    await expect(page.locator('.dc-flow-step-row')).toHaveCount(3);
    await expect(page.locator('.dc-flow-step-row').nth(0)).toHaveAccessibleName('Step 1: Shopper → Storefront, A shopper opens the store');
    await expect(page.locator('.dc-flow-step-row-group').nth(2)).toContainText('Goes inside Storefront');
    await expect(page.locator('.dc-flow-step-row-group').nth(2).getByRole('img', { name: 'Has a note' })).toBeVisible();
    await expect(page.locator('.dc-flow-panel').getByRole('button', { name: 'Build up' })).toHaveAttribute('aria-pressed', 'true');
  });
});
