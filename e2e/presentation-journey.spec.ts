import { openStarter } from './library';
import { expect, test, type Page } from '@playwright/test';
import { cameraAtRest, cameraWritesDuring, presentButton } from './canvas';
import { twoViewStore, walkthroughStore } from './fixtures/twoViews';

/**
 * Presentation Mode's journey — "follow the signal": an opening that frames the flow under its
 * title, a step whose signal travels its own connector once and settles, a closing that returns
 * to the whole path, and the ways a presenter steers through it (timeline, overview, a manual
 * pan and the way back, the pointer) — on the CQRS starter's "Submit command" flow. The camera's
 * rules are covered in `tests/presentation-framing.test.ts`; this is the real thing on screen.
 */
async function presentSubmitCommand(page: Page) {
  await page.goto('/');
  await openStarter(page, 'CQRS');
  await expect(page.locator('.dc-editor')).toBeVisible();
  await presentButton(page).click();
  await page.getByRole('menuitemradio', { name: 'Submit command' }).click();
  await expect(page.locator('.dc-present-card[data-kind="opening"]')).toBeVisible();
}

/** React Flow's camera, read off the viewport transform. */
async function cameraOf(page: Page): Promise<{ x: number; y: number; zoom: number }> {
  return page.evaluate(() => {
    const viewport = document.querySelector<HTMLElement>('.react-flow__viewport')!;
    const match = viewport.style.transform.match(/translate\(([-\d.]+)px, ([-\d.]+)px\) scale\(([-\d.]+)\)/);
    return match ? { x: Number(match[1]), y: Number(match[2]), zoom: Number(match[3]) } : { x: 0, y: 0, zoom: 1 };
  });
}

/** The one signal's travel (`canvas.css`'s `dc-signal-*` animations, played once, `both`) has ended. */
async function signalArrived(page: Page) {
  await page.waitForFunction(() => {
    const signal = document.querySelector('.dc-signal');
    if (!signal) return false;
    const animations = signal.getAnimations({ subtree: true });
    return animations.length > 0 && animations.every((animation) => animation.playState === 'finished');
  });
}

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

/** The online store in two views (`fixtures/twoViews.ts`): with one flow across its top level, or none, so Present walks its arrows. */
async function openStore(page: Page, withFlow: boolean) {
  const store = twoViewStore();
  if (withFlow) {
    store.flows = [
      {
        id: 'visit',
        title: 'A visit',
        steps: [
          { id: 'v1', edgeId: 'shopper-storefront' },
          { id: 'v2', edgeId: 'storefront-orders' },
          { id: 'v3', edgeId: 'orders-payments' },
        ],
      },
    ];
  }
  await page.goto('/');
  const input = page.locator('input[type="file"]');
  await input.waitFor({ state: 'attached' });
  await input.setInputFiles({ name: 'store.draftcanvas', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(store)) });
  await expect(page.locator('.dc-editor')).toBeVisible();
}

test.describe('Presentation journey', () => {
  for (const telling of ['a saved flow', 'a walk of the diagram'] as const) {
    test(`looking inside a shape and coming back out carries ${telling} on from the same step, in one camera move`, async ({ page }) => {
      await openStore(page, telling === 'a saved flow');
      // Nothing can be selected while presenting, so ⌘↓ there steps back into the shape last come
      // out of: the Storefront is looked inside once before the presentation starts.
      await page.locator('.react-flow__node[data-id="storefront"]').click();
      await page.keyboard.press(`${MOD}+ArrowDown`);
      await expect(page.locator('.react-flow__node[data-id="basket"]')).toBeVisible();
      await page.keyboard.press(`${MOD}+ArrowUp`);
      await expect(page.locator('.react-flow__node[data-id="orders"]')).toBeVisible();
      await cameraAtRest(page);
      // Coming out left the Storefront selected; with nothing selected, Present tells the whole diagram.
      await page.keyboard.press('Escape');
      await expect(page.locator('.dc-node[data-selected="true"]')).toHaveCount(0);

      await presentButton(page).click();
      await expect(page.locator('.dc-present-card[data-kind="opening"]')).toBeVisible();
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('ArrowRight');
      await expect(page.locator('.dc-explain-count')).toHaveText(/^Step 2 \/ \d+$/);
      const step = await page.locator('.dc-explain-count').innerText();
      await cameraAtRest(page);
      const framed = await cameraOf(page);

      // Into the Storefront, mid-story: its inside is shown, still presenting, with no step to tell.
      await page.keyboard.press(`${MOD}+ArrowDown`);
      await expect(page.locator('.react-flow__node[data-id="basket"]')).toBeVisible();
      await expect(page.locator('.dc-editor')).toHaveAttribute('data-mode', 'present');
      await expect(page.locator('.dc-present-caption')).toHaveCount(0);
      await expect(page.locator('.dc-depth-sheet')).toHaveCount(0);

      // And back out: the same step, in the frame it was being told in. The room's landing is the
      // only thing that moves the camera: picking the story up again does not frame it a second time.
      const writes = await cameraWritesDuring(page, () => page.keyboard.press(`${MOD}+ArrowUp`));
      await expect(page.locator('.react-flow__node[data-id="orders"]')).toBeVisible();
      await expect(page.locator('.dc-editor')).toHaveAttribute('data-mode', 'present');
      await expect(page.locator('.dc-explain-count')).toHaveText(step);
      await expect(page.locator('.dc-present-caption')).toBeVisible();
      await expect(page.locator('.dc-edge[data-active="true"]')).toHaveCount(1);
      await expect(page.locator('.dc-depth-sheet')).toHaveCount(0);
      expect(writes).toHaveLength(1);
      const back = await cameraOf(page);
      expect(back.zoom).toBeCloseTo(framed.zoom, 3);
      expect(back.x).toBeCloseTo(framed.x, 1);
      expect(back.y).toBeCloseTo(framed.y, 1);
      await page.keyboard.press('ArrowRight');
      await expect(page.locator('.dc-explain-count')).toHaveText(/^Step 3 \/ \d+$/);
    });
  }

  test('opens on the whole flow, tells each step once, and closes on the path', async ({ page }) => {
    await presentSubmitCommand(page);

    // The opening: the flow's title, the shapes its path passes through, how to begin — and the
    // whole path lit at once, with no single step active and nothing speaking yet.
    const opening = page.locator('.dc-present-card[data-kind="opening"]');
    await expect(opening).toContainText('Submit command');
    // How many steps is said once, by the strip (below): the title does not repeat it.
    await expect(opening).not.toContainText('7 steps');
    await expect(opening.locator('.dc-present-route')).toContainText('Client');
    await expect(page.locator('.dc-canvas[data-explain-stage="overview"]')).toBeVisible();
    await expect(page.locator('.dc-edge[data-shown="true"]')).toHaveCount(7);
    await expect(page.locator('.dc-edge[data-active="true"]')).toHaveCount(0);
    await expect(page.locator('.dc-callout')).toHaveCount(0);
    await expect(page.locator('.dc-explain-count')).toHaveText('7 steps');

    // The first press begins the story: one signal, on the step's own connector, and a caption
    // that names the interaction with words already on the canvas.
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.dc-explain-count')).toHaveText('Step 1 / 7');
    await expect(page.locator('.dc-canvas[data-explain-stage]')).toHaveCount(0);
    await expect(page.locator('.dc-edge[data-active="true"] .dc-signal')).toHaveCount(1);
    // The step's two shapes are lit along their own contour — the destination in full, the source at
    // half strength — and nothing draws a box around either.
    await expect(page.locator('.dc-node[data-explain-role="target"] .dc-emphasis[data-role="target"]')).toHaveCount(1);
    await expect(page.locator('.dc-node[data-explain-role="source"] .dc-emphasis[data-role="source"]')).toHaveCount(1);
    const caption = page.locator('.dc-present-caption');
    // Which step this is belongs to the strip; the words are the story.
    await expect(caption).not.toContainText('Step 1');
    await expect(caption).toContainText('Client');
    await expect(caption).toContainText('Command API');
    // Client sits outside the Command side boundary; the API inside it — the crossing is named.
    await expect(caption.locator('.dc-present-chip')).toContainText(['crosses Command side']);
    await expect(page.locator('.dc-node[data-explain-crossed="true"]')).toHaveCount(1);
    await expect(page.locator('.dc-present-tick[aria-current="step"]')).toHaveAttribute('aria-label', /Step 1/);

    // Once the signal has arrived, the scene is still: the same one signal element, no loop — its
    // animations have finished rather than restarted, and nothing mounted a second one.
    await signalArrived(page);
    await expect(page.locator('.dc-signal')).toHaveCount(1);

    // The next interaction stays inside Command side: its boundary remains fully readable,
    // without falsely naming another crossing or lighting unrelated boundaries.
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.dc-explain-count')).toHaveText('Step 2 / 7');
    const commandBoundary = page.locator('.dc-node[data-type="group"]').filter({ hasText: 'Command side' });
    await expect(commandBoundary).toHaveAttribute('data-explain-active', 'true');
    await expect(page.locator('.react-flow__node').filter({ has: commandBoundary })).toHaveCSS('opacity', '1');
    await expect(page.locator('.dc-node[data-explain-crossed="true"]')).toHaveCount(0);
    const readBoundary = page.locator('.dc-node[data-type="group"]').filter({ hasText: 'Query side' });
    await expect(readBoundary).not.toHaveAttribute('data-explain-active', 'true');

    // The last step, then the closing: the whole path again, replay and the next flow offered.
    await page.keyboard.press('End');
    await expect(page.locator('.dc-explain-count')).toHaveText('Step 7 / 7');
    await page.keyboard.press('ArrowRight');
    const closing = page.locator('.dc-present-card[data-kind="closing"]');
    await expect(closing).toContainText('End of flow');
    await expect(closing).toContainText('Submit command');
    await expect(page.locator('.dc-canvas[data-explain-stage="overview"]')).toBeVisible();
    await expect(page.locator('.dc-callout')).toHaveCount(0);
    await expect(page.locator('.dc-present-caption')).toHaveCount(0);

    await closing.getByRole('button', { name: 'Replay' }).click();
    await expect(page.locator('.dc-explain-count')).toHaveText('Step 1 / 7');
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowRight');
    await closing.getByRole('button', { name: /^Next: Read projection/ }).click();
    await expect(page.locator('.dc-present-card[data-kind="opening"]')).toContainText('Read projection');
    await expect(page.locator('.dc-explain-flow-pos')).toContainText('Flow 2 of 2');
  });

  test('back from step 1 is the opening; the timeline and digits jump straight to a step', async ({ page }) => {
    await presentSubmitCommand(page);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowLeft');
    await expect(page.locator('.dc-present-card[data-kind="opening"]')).toBeVisible();

    await page.locator('.dc-present-tick').nth(3).click();
    await expect(page.locator('.dc-explain-count')).toHaveText('Step 4 / 7');
    await page.keyboard.press('2');
    await expect(page.locator('.dc-explain-count')).toHaveText('Step 2 / 7');
    await page.keyboard.press('Home');
    await expect(page.locator('.dc-explain-count')).toHaveText('Step 1 / 7');
  });

  test('the latest press wins: a burst of navigation converges with one signal and no stale card', async ({ page }) => {
    await presentSubmitCommand(page);
    for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Shift+ArrowRight');
    await page.keyboard.press('Shift+ArrowLeft');
    await expect(page.locator('.dc-present-card[data-kind="opening"]')).toContainText('Submit command');
    await expect(page.locator('.dc-signal')).toHaveCount(0);
    await expect(page.locator('.dc-emphasis')).toHaveCount(0);
    await expect(page.locator('.dc-present-caption')).toHaveCount(0);
    await page.keyboard.press('3');
    await expect(page.locator('.dc-explain-count')).toHaveText('Step 3 / 7');
    await expect(page.locator('.dc-signal')).toHaveCount(1);
    await expect(page.locator('.dc-present-card')).toHaveCount(0);
  });

  test('overview keeps the step, a manual pan is respected until Re-centre, and exit restores the editor', async ({ page }) => {
    await page.goto('/');
    await openStarter(page, 'Microservices');
    await expect(page.locator('.dc-editor')).toBeVisible();
    // Leave the editor somewhere deliberate, so coming back has something to restore.
    await page.mouse.move(700, 450);
    await page.mouse.wheel(0, 240);
    await cameraAtRest(page);
    const before = await cameraOf(page);

    await presentButton(page).click();
    await page.getByRole('menuitemradio', { name: 'Call another service' }).click();
    await expect(page.locator('.dc-present-card[data-kind="opening"]')).toBeVisible();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.dc-explain-count')).toHaveText('Step 1 / 4');
    await cameraAtRest(page);
    const framed = await cameraOf(page);

    // Overview pulls back to the whole flow without losing the step; O again returns to it.
    await page.keyboard.press('o');
    await expect(page.getByRole('button', { name: 'Back to the step' })).toBeVisible();
    await expect(page.locator('.dc-explain-count')).toHaveText('Step 1 / 4');
    await cameraAtRest(page);
    const overview = await cameraOf(page);
    expect(overview.zoom).toBeLessThan(framed.zoom);
    await page.keyboard.press('o');
    await expect(page.getByRole('button', { name: 'Overview' })).toBeVisible();
    await cameraAtRest(page);
    expect((await cameraOf(page)).zoom).toBeCloseTo(framed.zoom, 2);

    // A hand on the camera: the presentation stands down and offers the way back.
    await page.mouse.move(700, 450);
    await page.mouse.wheel(0, 200);
    await expect(page.getByRole('button', { name: 'Re-centre on the step' })).toBeVisible();
    await cameraAtRest(page);
    const moved = await cameraOf(page);
    expect(moved.y).not.toBeCloseTo(framed.y, 0);
    await page.keyboard.press('r');
    await expect(page.getByRole('button', { name: 'Overview' })).toBeVisible();
    await cameraAtRest(page);
    expect((await cameraOf(page)).y).toBeCloseTo(framed.y, 0);

    // The pointer follows the cursor while on, and comes off with the mode.
    await page.keyboard.press('p');
    await page.mouse.move(500, 300);
    await expect(page.locator('.dc-present-pointer[data-shown="true"]')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.dc-toolbar')).toBeVisible();
    await expect(page.locator('.dc-present-pointer')).toHaveCount(0);
    await expect(page.locator('.dc-signal')).toHaveCount(0);
    await expect(page.locator('.dc-emphasis')).toHaveCount(0);
    await cameraAtRest(page);
    const after = await cameraOf(page);
    expect(after.x).toBeCloseTo(before.x, 0);
    expect(after.y).toBeCloseTo(before.y, 0);
    expect(after.zoom).toBeCloseTo(before.zoom, 2);
  });

  /** The online store with a walkthrough across both its views already written (`fixtures/twoViews.ts`). */
  async function openWalkthrough(page: Page, buildUp = false) {
    const store = walkthroughStore();
    if (buildUp) (store.flows[0] as { buildUp?: boolean }).buildUp = true;
    await page.goto('/');
    const input = page.locator('input[type="file"]');
    await input.waitFor({ state: 'attached' });
    await input.setInputFiles({ name: 'store.draftcanvas', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(store)) });
    await expect(page.locator('.dc-editor')).toBeVisible();
    await presentButton(page).click();
    await expect(page.locator('.dc-present-card[data-kind="opening"]')).toBeVisible();
  }
  const shape = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
  const count = (page: Page) => page.locator('.dc-explain-count');

  test('a step goes inside a shape and the telling comes back out, with the keyboard alone and one landing each way', async ({ page }) => {
    await openWalkthrough(page);
    await page.keyboard.press('ArrowRight');
    await expect(count(page)).toHaveText('Step 1 / 4');
    await page.keyboard.press('ArrowRight');
    // The step that goes inside is a step like any other: its shape lit, its caption shown, and
    // what the next press does said before it happens.
    await expect(count(page)).toHaveText('Step 2 / 4');
    await expect(page.locator('.dc-present-caption')).toContainText('What the Storefront is made of');
    // Said where the presenter looks, not on the audience's card: the Next control wears the mark
    // a shape with an inside wears.
    await expect(page.locator('.dc-present-caption')).not.toContainText('inside');
    await expect(page.getByRole('button', { name: 'Next step: inside Storefront' }).locator('.dc-depth-glyph')).toBeVisible();
    await expect(page.locator('.dc-node[data-explain-active="true"]')).toHaveCount(1);
    await cameraAtRest(page);

    // The words wait for the picture: while the room is on its way, no caption shows and the strip
    // says what it said. Watched from inside the page, since the move is over in under a second.
    await page.evaluate(() => {
      const seen: { caption: string | null; title: string | null; signals: number }[] = [];
      const look = () => {
        if (!document.querySelector('.react-flow[data-depth-moving]')) return;
        seen.push({
          caption: document.querySelector('.dc-present-caption')?.textContent ?? null,
          title: document.querySelector('.dc-explain-flow-title')?.textContent ?? null,
          signals: document.querySelectorAll('.dc-signal').length,
        });
      };
      const observer = new MutationObserver(look);
      observer.observe(document.querySelector('.dc-editor')!, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-depth-moving'] });
      (window as unknown as { __between: { seen: typeof seen; stop: () => void } }).__between = { seen, stop: () => observer.disconnect() };
    });

    // In: the Storefront's own flow, from its first step, in the one move the room change makes.
    const into = await cameraWritesDuring(page, () => page.keyboard.press('ArrowRight'));
    await expect(shape(page, 'basket')).toBeVisible();
    await expect(page.locator('.dc-editor')).toHaveAttribute('data-mode', 'present');
    await expect(page.locator('.dc-explain-flow-title')).toHaveText('Into the basket');
    await expect(count(page)).toHaveText('Step 1 / 2');
    await expect(page.locator('.dc-present-caption')).toContainText('The catalog hands the item to the basket');
    await expect(page.locator('.dc-present-card')).toHaveCount(0);
    expect(into).toHaveLength(1);
    const between = await page.evaluate(() => {
      const watch = (window as unknown as { __between: { seen: { caption: string | null; title: string | null; signals: number }[]; stop: () => void } }).__between;
      watch.stop();
      return watch.seen;
    });
    expect(between.length).toBeGreaterThan(0);
    expect(between.filter((moment) => moment.caption !== null)).toEqual([]);
    // The motion waits for the picture too: the step landed on is told once the room is there,
    // where its signal used to play out under the flight and be over before anyone saw it.
    expect(between.filter((moment) => moment.signals > 0)).toEqual([]);
    await expect(page.locator('.dc-signal')).toHaveCount(1);
    expect(new Set(between.map((moment) => moment.title))).toEqual(new Set(['A visit']));

    await page.keyboard.press('ArrowRight');
    await expect(count(page)).toHaveText('Step 2 / 2');
    await cameraAtRest(page);

    // Out: past the end of what is told inside is the step after the one that went in.
    const out = await cameraWritesDuring(page, () => page.keyboard.press('ArrowRight'));
    await expect(shape(page, 'orders')).toBeVisible();
    await expect(page.locator('.dc-explain-flow-title')).toHaveText('A visit');
    await expect(count(page)).toHaveText('Step 3 / 4');
    await expect(page.locator('.dc-present-caption')).toContainText('The order is placed');
    await expect(page.locator('.dc-edge[data-active="true"]')).toHaveCount(1);
    expect(out).toHaveLength(1);

    // Back onto the step that went inside is a step back, never a way in again.
    await page.keyboard.press('ArrowLeft');
    await expect(count(page)).toHaveText('Step 2 / 4');
    await expect(shape(page, 'orders')).toBeVisible();
    await cameraAtRest(page);

    // In again; Home and End are the inner flow's; and back from its start is the step itself.
    await page.keyboard.press('ArrowRight');
    await expect(count(page)).toHaveText('Step 1 / 2');
    await page.keyboard.press('End');
    await expect(count(page)).toHaveText('Step 2 / 2');
    await page.keyboard.press('Home');
    await expect(count(page)).toHaveText('Step 1 / 2');
    await cameraAtRest(page);
    const back = await cameraWritesDuring(page, () => page.keyboard.press('ArrowLeft'));
    await expect(shape(page, 'orders')).toBeVisible();
    await expect(count(page)).toHaveText('Step 2 / 4');
    await expect(page.locator('.dc-present-caption')).toContainText('What the Storefront is made of');
    expect(back).toHaveLength(1);

    // End of the inner flow, then on: still the way out.
    await page.keyboard.press('ArrowRight');
    await expect(count(page)).toHaveText('Step 1 / 2');
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowRight');
    await expect(count(page)).toHaveText('Step 3 / 4');

    // Escape from inside leaves Present in the room it began in, not in a room nobody chose.
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowRight');
    await expect(shape(page, 'basket')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.dc-editor')).toHaveAttribute('data-mode', 'edit');
    await expect(shape(page, 'orders')).toBeVisible();
    await expect(shape(page, 'basket')).toHaveCount(0);
    await expect(page.locator('.dc-explain')).toHaveCount(0);
  });

  test('a flow that is gone is not replaced: the room is shown as a whole, the strip says why, and the way out still works', async ({ page }) => {
    const store = walkthroughStore();
    const storefront = store.nodes.find((entry) => entry.id === 'storefront') as { inside: { flows: unknown[] } };
    // Another flow is there to tempt a substitution; the one the step names is not.
    storefront.inside.flows = [{ id: 'another', title: 'Something else', steps: [{ id: 'x1', edgeId: 'catalog-basket' }] }];
    await page.goto('/');
    await page.locator('input[type="file"]').setInputFiles({ name: 'store.draftcanvas', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(store)) });
    await expect(page.locator('.dc-editor')).toBeVisible();
    await presentButton(page).click();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await expect(count(page)).toHaveText('Step 2 / 4');
    await page.keyboard.press('ArrowRight');
    await expect(shape(page, 'basket')).toBeVisible();
    await expect(page.locator('.dc-explain-note')).toHaveText('The flow this step plays is no longer there: showing the whole view');
    await expect(page.locator('.dc-explain-flow-title')).toHaveText('Inside Storefront');
    await expect(count(page)).toHaveText('The whole view');
    // Nothing is singled out: the room as it is.
    await expect(page.locator('.dc-canvas')).not.toHaveAttribute('data-explain', 'on');
    await expect(page.locator('.dc-present-caption')).toHaveCount(0);
    await page.keyboard.press('ArrowRight');
    await expect(count(page)).toHaveText('Step 3 / 4');
    await expect(page.locator('.dc-explain-note')).toHaveCount(0);
  });

  test('the presenter’s notes are off until N, show in the strip for the step that has one, and say where they show', async ({ page }) => {
    await openWalkthrough(page);
    await page.keyboard.press('ArrowRight');
    await expect(count(page)).toHaveText('Step 1 / 4');
    await expect(page.locator('.dc-explain-note')).toHaveCount(0);
    await page.keyboard.press('n');
    await expect(page.locator('.dc-explain-bar .dc-explain-note')).toHaveText('Say who the shopper is before going on.');
    // In the strip, which keeps to the room presentation chrome reserves: never over the diagram.
    const strip = await page.locator('.dc-explain').boundingBox();
    const viewport = page.viewportSize()!;
    expect(strip!.y).toBeGreaterThan(viewport.height - 128);
    // A step with no note shows nothing, and the next that has one shows it again.
    await page.keyboard.press('ArrowRight');
    await expect(count(page)).toHaveText('Step 2 / 4');
    await expect(page.locator('.dc-explain-note')).toHaveCount(0);
    await page.keyboard.press('ArrowRight');
    // The strip says where the telling is once the room has landed; a press before then is not taken.
    await expect(count(page)).toHaveText('Step 1 / 2');
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowRight');
    await expect(count(page)).toHaveText('Step 3 / 4');
    // Still up after going inside a shape and coming back out.
    await expect(page.locator('.dc-explain-note')).toHaveText('Payments come next: keep it short.');
    // The control is pressed, and says in full where notes show.
    const notes = page.getByRole('button', { name: 'Notes', exact: true });
    await expect(notes).toHaveAttribute('aria-pressed', 'true');
    // The note opens upward: the controls under it are where they were with no note showing.
    const next = page.getByRole('button', { name: 'Next step', exact: true });
    const withNote = await next.boundingBox();
    await page.keyboard.press('n');
    await expect(page.locator('.dc-explain-note')).toHaveCount(0);
    const without = await next.boundingBox();
    expect(without!.x).toBeCloseTo(withNote!.x, 0);
    expect(without!.y).toBeCloseTo(withNote!.y, 0);
    await page.keyboard.press('n');
    await expect(page.locator('.dc-explain-note')).toHaveText('Payments come next: keep it short.');
    await notes.hover();
    await expect(page.getByRole('tooltip')).toContainText('Your notes for each step show on this screen, so anyone who can see it can read them.');
    await page.keyboard.press('n');
    await expect(page.locator('.dc-explain-note')).toHaveCount(0);
    await expect(notes).toHaveAttribute('aria-pressed', 'false');
  });

  test('build-up keeps what later steps name out of the picture, brings it in once, and takes it back going back', async ({ page }) => {
    await openWalkthrough(page, true);
    const unseen = page.locator('.dc-node[data-buildup="unseen"]');
    /** Whether a connector drew itself in while `action` ran: the draw is over in under half a second. */
    const drewDuring = async (action: () => Promise<unknown>): Promise<string[]> => {
      await page.evaluate(() => {
        const drawn: string[] = [];
        const observer = new MutationObserver(() => {
          for (const path of document.querySelectorAll('.dc-edge-draw')) {
            const id = path.closest('.react-flow__edge')?.getAttribute('data-id');
            if (id && !drawn.includes(id)) drawn.push(id);
          }
        });
        observer.observe(document.querySelector('.react-flow')!, { childList: true, subtree: true });
        (window as unknown as { __drawn: { drawn: string[]; stop: () => void } }).__drawn = { drawn, stop: () => observer.disconnect() };
      });
      await action();
      await page.waitForTimeout(700);
      return page.evaluate(() => {
        const watch = (window as unknown as { __drawn: { drawn: string[]; stop: () => void } }).__drawn;
        watch.stop();
        return watch.drawn;
      });
    };

    // The opening has reached nothing: every shape the flow names is still to come, and its card
    // names none of them.
    await expect(unseen).toHaveCount(4);
    await expect(page.locator('.dc-present-card[data-kind="opening"]')).toContainText('A visit');
    await expect(page.locator('.dc-present-card[data-kind="opening"] .dc-present-route')).toHaveCount(0);
    await expect(shape(page, 'orders')).toHaveCSS('opacity', '0');
    await expect(page.locator('.dc-node[data-buildup="unseen"]').first()).toHaveCSS('visibility', 'hidden');
    // Not there to point at: nothing of an unseen shape is under the pointer where it would be.
    const hit = await shape(page, 'storefront').evaluate((node) => {
      const box = node.getBoundingClientRect();
      const under = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      return under ? node.contains(under) : false;
    });
    expect(hit).toBe(false);
    // Its handles are still rendered and measured: hidden with `visibility`, never `display`.
    expect(await page.locator('.dc-node[data-buildup="unseen"] .dc-handle').first().evaluate((handle) => getComputedStyle(handle).display)).not.toBe('none');

    // Step 1 brings in the shopper, the Storefront and the connector between them, drawn once.
    const first = await drewDuring(() => page.keyboard.press('ArrowRight'));
    await expect(count(page)).toHaveText('Step 1 / 4');
    await expect(unseen).toHaveCount(2);
    await expect(shape(page, 'storefront')).not.toHaveCSS('opacity', '0');
    expect(first).toEqual(['shopper-storefront']);
    // What the connector points at waited for the line, and is not left waiting.
    await expect(page.locator('.dc-node[data-reveal]')).toHaveCount(0);
    await expect(page.locator('.dc-edge-draw')).toHaveCount(0);
    await signalArrived(page);

    // Past the step inside and out again: step 3 brings in Orders.
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await expect(shape(page, 'basket')).toBeVisible();
    await expect(count(page)).toHaveText('Step 1 / 2');
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowRight');
    await expect(count(page)).toHaveText('Step 3 / 4');
    await expect(unseen).toHaveCount(1);
    await expect(shape(page, 'orders')).not.toHaveCSS('opacity', '0');

    // Going back hides what the step being left brought in, and the step come back to does not perform again.
    const again = await drewDuring(() => page.keyboard.press('ArrowLeft'));
    await expect(count(page)).toHaveText('Step 2 / 4');
    await expect(unseen).toHaveCount(2);
    await expect(shape(page, 'orders')).toHaveCSS('opacity', '0');
    expect(again).toEqual([]);

    // The closing shows everything, and so does the editor: none of it is the diagram's.
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Escape');
    await expect(page.locator('.dc-editor')).toHaveAttribute('data-mode', 'edit');
    await expect(page.locator('[data-buildup]')).toHaveCount(0);
    await expect(shape(page, 'orders')).toHaveCSS('opacity', '1');
  });

  test('with reduced motion a built-up picture simply is there: nothing draws itself in', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openWalkthrough(page, true);
    await page.evaluate(() => {
      const seen = { drew: false };
      new MutationObserver(() => {
        if (document.querySelector('.dc-edge-draw')) seen.drew = true;
      }).observe(document.querySelector('.react-flow')!, { childList: true, subtree: true });
      (window as unknown as { __seen: { drew: boolean } }).__seen = seen;
    });
    await page.keyboard.press('ArrowRight');
    await expect(count(page)).toHaveText('Step 1 / 4');
    await expect(page.locator('.dc-node[data-buildup="unseen"]')).toHaveCount(2);
    await expect(shape(page, 'storefront')).not.toHaveCSS('opacity', '0');
    await page.waitForTimeout(600);
    expect(await page.evaluate(() => (window as unknown as { __seen: { drew: boolean } }).__seen.drew)).toBe(false);
  });
});
