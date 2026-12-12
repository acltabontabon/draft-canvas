import { openStarter } from './library';
import { expect, test, type Page } from '@playwright/test';
import { cameraAtRest, newCanvas, presentButton } from './canvas';

/**
 * Presenting, as a story told on the diagram: it opens on the whole view with nothing dimmed, tells
 * each connector as what it is, lets the presenter choose how much stays in the picture without
 * moving a shape, and leaves no trace when it ends. On the CQRS starter's "Submit command" flow,
 * which has a call, a write, two events and a connector that says only a direction.
 *
 * The rules are held by unit tests (`tests/presentation-scene.test.ts`, `tests/step-signal.test.ts`,
 * `tests/story-styles.test.tsx`); this is the same thing on a real canvas.
 */
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

async function openCqrs(page: Page) {
  await page.goto('/');
  await openStarter(page, 'CQRS');
  await expect(page.locator('.dc-editor')).toBeVisible();
}

async function presentSubmitCommand(page: Page) {
  await openCqrs(page);
  await presentButton(page).click();
  await page.getByRole('menuitemradio', { name: 'Submit command' }).click();
  await expect(page.locator('.dc-present-card[data-kind="opening"]')).toBeVisible();
}

const canvas = (page: Page) => page.locator('.dc-canvas');
const sheet = (page: Page) => page.locator('style[data-dc-story]');

/** Where every shape is on screen, by id. */
async function shapeBoxes(page: Page): Promise<Record<string, [number, number, number, number]>> {
  return page.evaluate(() => {
    const out: Record<string, [number, number, number, number]> = {};
    for (const node of document.querySelectorAll<HTMLElement>('.react-flow__node')) {
      const box = node.getBoundingClientRect();
      out[node.dataset.id!] = [Math.round(box.x), Math.round(box.y), Math.round(box.width), Math.round(box.height)];
    }
    return out;
  });
}

async function cameraOf(page: Page): Promise<string> {
  return page.evaluate(() => document.querySelector<HTMLElement>('.react-flow__viewport')!.style.transform);
}

/** The step's signal has finished travelling (or, with motion reduced, never set off). */
async function signalAtRest(page: Page) {
  await page.waitForFunction(() => {
    const signal = document.querySelector('.dc-signal');
    if (!signal) return false;
    return signal.getAnimations({ subtree: true }).every((animation) => animation.playState === 'finished');
  });
}

for (const scheme of ['light', 'dark'] as const) {
  test(`a presentation opens on the whole diagram with nothing dimmed, and ends the same way (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await openCqrs(page);
    // Nothing of the story is in the page while editing.
    await expect(sheet(page)).toHaveCount(0);
    await expect(canvas(page)).not.toHaveAttribute('data-story', /.+/);

    await presentButton(page).click();
    // Choosing a flow is not yet telling one: the diagram is as it is.
    await expect(canvas(page)).not.toHaveAttribute('data-explain', 'on');
    await page.getByRole('menuitemradio', { name: 'Submit command' }).click();
    await expect(page.locator('.dc-present-card[data-kind="opening"]')).toBeVisible();
    await expect(sheet(page)).toHaveCount(1);
    await expect(canvas(page)).toHaveAttribute('data-story', 'spotlight');
    await expect(canvas(page)).toHaveAttribute('data-beat', 'establish');
    await expect(canvas(page)).not.toHaveAttribute('data-explain', 'on');
    await cameraAtRest(page);

    // No column is kept aside for words: what is drawn sits in the middle of the window.
    const { width } = page.viewportSize()!;
    const boxes = Object.values(await shapeBoxes(page));
    const left = Math.min(...boxes.map(([x]) => x));
    const right = Math.max(...boxes.map(([x, , w]) => x + w));
    expect(left).toBeGreaterThan(0);
    expect(right).toBeLessThan(width);
    expect(Math.abs((left + right) / 2 - width / 2)).toBeLessThan(40);

    // A step is told: now the rest gives way.
    await page.keyboard.press('ArrowRight');
    await expect(canvas(page)).toHaveAttribute('data-explain', 'on');
    await expect(canvas(page)).toHaveAttribute('data-beat', /isolate|follow/);

    // The end gives the whole diagram back.
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.dc-present-card[data-kind="closing"]')).toBeVisible();
    await expect(canvas(page)).toHaveAttribute('data-beat', 'resolve');
    await expect(canvas(page)).not.toHaveAttribute('data-explain', 'on');

    // One way out while a flow is told, and nothing of the story stays behind.
    await expect(page.getByRole('button', { name: 'Exit presentation' })).toHaveCount(1);
    await expect(page.locator('.dc-present-exit')).toHaveCount(0);
    await page.getByRole('button', { name: 'Exit presentation' }).click();
    await expect(page.locator('.dc-editor')).toHaveAttribute('data-mode', 'edit');
    await expect(sheet(page)).toHaveCount(0);
    await expect(canvas(page)).not.toHaveAttribute('data-story', /.+/);
    await expect(canvas(page)).not.toHaveAttribute('data-beat', /.+/);
  });
}

test('each connector is told as what it says it is, once', async ({ page }) => {
  await presentSubmitCommand(page);
  // Client → Command API is a call; "executes" says only a direction; the handler writes to its
  // store; the relay reads the outbox; the topic is published to and delivered from; the worker
  // writes the projection.
  const told: [signal: string, lands: string][] = [
    ['request', 'swell'],
    ['trace', 'none'],
    ['write', 'pulse'],
    ['request', 'swell'],
    ['event', 'pulse'],
    ['event', 'pulse'],
    ['write', 'pulse'],
  ];
  for (const [signal, lands] of told) {
    await page.keyboard.press('ArrowRight');
    const stroke = page.locator('.dc-signal');
    await expect(stroke).toHaveCount(1);
    await expect(stroke).toHaveAttribute('data-signal', signal);
    await expect(page.locator('.dc-emphasis[data-arrival]')).toHaveAttribute('data-arrival', lands);
    await signalAtRest(page);
    // Played once and over: at rest the dash is past the far end of the line, so nothing shows.
    expect(await stroke.locator('.dc-signal-stroke').evaluate((el) => parseFloat(getComputedStyle(el).strokeDashoffset))).toBe(-1);
    const looping = await page.evaluate(() =>
      document
        .querySelector('.dc-canvas')!
        .getAnimations({ subtree: true })
        .filter((animation) => animation.effect?.getComputedTiming().iterations === Infinity)
        .map((animation) => (animation as CSSAnimation).animationName ?? 'transition'),
    );
    expect(looping).toEqual([]);
  }
});

test('the signal differs by kind in what is drawn, not only in name', async ({ page }) => {
  await presentSubmitCommand(page);
  const drawn = async () => {
    const stroke = page.locator('.dc-signal .dc-signal-stroke');
    return stroke.evaluate((el) => {
      const style = getComputedStyle(el);
      return `${style.strokeWidth} ${style.strokeDasharray}`;
    });
  };
  await page.keyboard.press('ArrowRight');
  const request = await drawn();
  await page.keyboard.press('ArrowRight');
  const trace = await drawn();
  await page.keyboard.press('ArrowRight');
  const write = await drawn();
  await page.keyboard.press('5');
  await expect(page.locator('.dc-signal')).toHaveAttribute('data-signal', 'event');
  const event = await drawn();
  expect(new Set([request, trace, write, event]).size).toBe(4);
});

test('Focus changes how much is in the picture and moves nothing', async ({ page }) => {
  await presentSubmitCommand(page);
  await page.keyboard.press('3');
  await cameraAtRest(page);
  await signalAtRest(page);
  const before = await shapeBoxes(page);
  const camera = await cameraOf(page);
  const unseen = page.locator('.dc-node[data-buildup="unseen"]');
  await expect(unseen).toHaveCount(0);

  // Isolation: only what this flow passes through, for as long as a step is told.
  await page.getByRole('button', { name: 'Focus: Spotlight' }).click();
  await page.getByRole('menuitemradio', { name: 'Isolation' }).click();
  await expect(canvas(page)).toHaveAttribute('data-story', 'isolation');
  await expect(page.getByRole('button', { name: 'Focus: Isolation' })).toBeVisible();
  expect(await unseen.count()).toBeGreaterThan(0);
  expect(await shapeBoxes(page)).toEqual(before);
  expect(await cameraOf(page)).toBe(camera);
  // What is not in the picture cannot be pointed at, and once it has faded it is not there for a
  // screen reader either: hidden by `visibility`, never `display`, so it keeps its place.
  const unseenNow = () =>
    page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('.dc-node[data-buildup="unseen"]')].map((node) => {
        const box = node.getBoundingClientRect();
        const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        const wrapper = node.closest<HTMLElement>('.react-flow__node')!;
        return [!!hit && wrapper.contains(hit), getComputedStyle(node).visibility, getComputedStyle(wrapper).opacity, getComputedStyle(wrapper).display !== 'none'].join(' ');
      }),
    );
  await expect.poll(async () => [...new Set(await unseenNow())]).toEqual(['false hidden 0 true']);

  // The key steps on: Unfold, then all of it again.
  await page.keyboard.press('m');
  await expect(canvas(page)).toHaveAttribute('data-story', 'unfold');
  expect(await shapeBoxes(page)).toEqual(before);
  await page.keyboard.press('m');
  await expect(canvas(page)).toHaveAttribute('data-story', 'spotlight');
  await expect(unseen).toHaveCount(0);
  expect(await shapeBoxes(page)).toEqual(before);
  expect(await cameraOf(page)).toBe(camera);

  // The opening and the end show the whole room whatever was chosen.
  await page.keyboard.press('m');
  await expect(canvas(page)).toHaveAttribute('data-story', 'isolation');
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.dc-present-card[data-kind="closing"]')).toBeVisible();
  await expect(unseen).toHaveCount(0);
});

test('a step is played again where it is', async ({ page }) => {
  await presentSubmitCommand(page);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await signalAtRest(page);
  await cameraAtRest(page);
  const camera = await cameraOf(page);
  await page.locator('.dc-signal').evaluate((el) => el.setAttribute('data-told-once', ''));
  await page.keyboard.press('Shift+R');
  // A new stroke on the same connector, the same step, the same camera.
  await expect(page.locator('.dc-signal')).toHaveCount(1);
  await expect(page.locator('.dc-signal')).not.toHaveAttribute('data-told-once', '');
  await expect(page.locator('.dc-explain-count')).toContainText('Step 3 / 7');
  expect(await cameraOf(page)).toBe(camera);
  // And from the menu, for whoever does not know the key.
  await signalAtRest(page);
  await page.locator('.dc-signal').evaluate((el) => el.setAttribute('data-told-once', ''));
  await page.getByRole('button', { name: 'More' }).click();
  await page.getByRole('menuitem', { name: 'Play this step again' }).click();
  await expect(page.locator('.dc-signal')).not.toHaveAttribute('data-told-once', '');
});

test('with motion reduced nothing travels, and the step is still told', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await presentSubmitCommand(page);
  await page.keyboard.press('5');
  const stroke = page.locator('.dc-signal');
  await expect(stroke).toHaveAttribute('data-signal', 'event');
  const moving = await page.evaluate(() =>
    document
      .querySelector('.dc-canvas')!
      .getAnimations({ subtree: true })
      .filter((animation) => animation instanceof CSSAnimation && animation.playState === 'running')
      .map((animation) => (animation as CSSAnimation).animationName),
  );
  expect(moving).toEqual([]);
  await expect(stroke.locator('.dc-signal-stroke')).toHaveCSS('opacity', '0');
  // What carries the step: the connector and its two ends lit, and the words.
  await expect(page.locator('.dc-edge[data-active="true"]')).toHaveCount(1);
  await expect(page.locator('.dc-emphasis')).toHaveCount(2);
  await expect(page.locator('.dc-present-caption')).toContainText('Outbox Relay');
});

test('a presentation can be given from the keyboard alone', async ({ page }) => {
  await openCqrs(page);
  await page.keyboard.press(`${MOD}+Enter`);
  const picker = page.getByRole('menu', { name: /flow/i });
  await expect(picker).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.locator('.dc-present-card[data-kind="opening"]')).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.dc-explain-count')).toContainText('Step 1');
  await page.keyboard.press('m');
  await expect(canvas(page)).toHaveAttribute('data-story', 'isolation');
  // The menu behind More opens on its first item and closes without ending the presentation.
  await page.getByRole('button', { name: 'More' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menu', { name: 'More' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu', { name: 'More' })).toHaveCount(0);
  await expect(page.locator('.dc-editor')).toHaveAttribute('data-mode', 'present');
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('.dc-present-card[data-kind="opening"]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.dc-editor')).toHaveAttribute('data-mode', 'edit');
});

test('full screen is taken on a key and given back when the presentation ends', async ({ page }) => {
  await presentSubmitCommand(page);
  test.skip(!(await page.evaluate(() => document.fullscreenEnabled)), 'this browser cannot make a page full screen');
  const isFull = () => page.evaluate(() => document.fullscreenElement !== null);
  await expect(page.getByRole('button', { name: 'Full screen' })).toBeVisible();
  await page.keyboard.press('f');
  await expect.poll(isFull).toBe(true);
  await expect(page.getByRole('button', { name: 'Leave full screen' })).toBeVisible();
  // Still presenting: the key is the window's, not the story's.
  await expect(page.locator('.dc-editor')).toHaveAttribute('data-mode', 'present');
  await page.getByRole('button', { name: 'Exit presentation' }).click();
  await expect(page.locator('.dc-editor')).toHaveAttribute('data-mode', 'edit');
  await expect.poll(isFull).toBe(false);
});

test('a step says what its connector is tied to: the technology, the source, and what is only proposed', async ({ page }) => {
  await newCanvas(page, 'Billing');
  await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/store/editorStore.ts');
    const { createNode, createEdge } = await import('/src/document/factory.ts');
    const { technologyStart } = await import('/src/document/technologyKind.ts');
    const nodes = [
      createNode({ id: 'api', type: 'service', x: 80, y: 120, text: 'Order API' }),
      // Made as Kafka: the technology gives the Queue its kind, a stream.
      { ...createNode({ id: 'events', type: 'queue', x: 380, y: 120, text: 'Order events' }), ...technologyStart('queue', 'Kafka') },
      createNode({ id: 'worker', type: 'service', x: 680, y: 120, text: 'Billing worker' }),
      { ...createNode({ id: 'ledger', type: 'database', x: 680, y: 380, text: 'Ledger' }), technology: 'PostgreSQL 16' },
    ];
    const edges = [
      createEdge({ id: 'publish', source: 'api', target: 'events', semantic: 'publishes' }),
      createEdge({ id: 'take', source: 'events', target: 'worker', semantic: 'consumes' }),
      { ...createEdge({ id: 'write', source: 'worker', target: 'ledger', semantic: 'writes' }), evidence: [{ path: 'billing/ledger.ts', basis: 'observed' as const, line: 40 }] },
      { ...createEdge({ id: 'audit', source: 'api', target: 'ledger', semantic: 'writes' }), proposed: true as const },
    ];
    const store = useEditorStore.getState();
    store.addNodesWithEdges(nodes, edges, 'Seed');
    store.setSelection({ nodes: [], edges: [] });
    const flow = {
      id: 'bill',
      title: 'Bill an order',
      steps: [{ id: 's1', edgeId: 'publish', extraEdgeIds: ['take'] }, { id: 's2', edgeId: 'write' }, { id: 's3', edgeId: 'audit' }],
    };
    store.setDocument({ ...useEditorStore.getState().document, flows: [flow] });
  });
  await expect(page.locator('.react-flow__node')).toHaveCount(4);
  await presentButton(page).click();
  await expect(page.locator('.dc-present-card[data-kind="opening"]')).toBeVisible();
  // At rest and at the opening nothing wears the mark: it belongs to a step being told.
  const mark = page.locator('.dc-edge-evidence');
  await expect(mark).toHaveCount(0);
  const chips = page.locator('.dc-present-caption .dc-present-chip');
  const signalOn = (id: string) => page.locator(`[data-testid="rf__edge-${id}"] .dc-signal`);

  // One step, two connectors through a stream: published first, and what takes it from there
  // waits for it to land. The technology is named as the person wrote it.
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.dc-signal')).toHaveCount(2);
  await expect(signalOn('publish')).toHaveAttribute('data-channel', 'stream');
  await expect(signalOn('publish')).toHaveAttribute('data-leg', 'publish');
  await expect(signalOn('publish')).not.toHaveAttribute('data-wait', /.+/);
  await expect(signalOn('take')).toHaveAttribute('data-leg', 'deliver');
  await expect(signalOn('take')).toHaveAttribute('data-wait', '1');
  const delay = (id: string) => signalOn(id).locator('.dc-signal-stroke').evaluate((el) => getComputedStyle(el).animationDelay.split(',')[0]!.trim());
  expect(await delay('publish')).toBe('0s');
  // One signal and one rest later (`SIGNAL_MS` + `SIGNAL_HOLD_MS`).
  expect(await delay('take')).toBe('1.02s');
  // Taken from a stream is a read of the log: not the packet that was let go of into it.
  const drawn = (id: string) => signalOn(id).locator('.dc-signal-stroke').evaluate((el) => `${getComputedStyle(el).strokeWidth} ${getComputedStyle(el).strokeDasharray}`);
  expect(await drawn('take')).not.toBe(await drawn('publish'));
  await expect(chips.filter({ hasText: 'Kafka' })).toHaveCount(1);
  await expect(chips.filter({ hasText: 'in parallel' })).toHaveCount(0);
  await expect(mark).toHaveCount(0);
  // Both are told once and are over.
  await page.waitForFunction(() => [...document.querySelectorAll('.dc-signal')].every((signal) => signal.getAnimations({ subtree: true }).every((animation) => animation.playState === 'finished')));

  // A connector that cites source says so in the words and on its own line, inside the picture.
  await page.keyboard.press('ArrowRight');
  await expect(chips.filter({ hasText: 'read in source' })).toHaveCount(1);
  await expect(chips.filter({ hasText: 'PostgreSQL 16' })).toHaveCount(1);
  await expect(mark).toHaveCount(1);
  await expect(mark).toHaveAttribute('data-cited', 'read');
  await expect(mark).toBeVisible();
  const [line, plate] = await Promise.all([page.locator('[data-testid="rf__edge-write"] .dc-edge-line').boundingBox(), mark.boundingBox()]);
  expect(plate!.x + plate!.width / 2).toBeGreaterThan(line!.x - 2);
  expect(plate!.x + plate!.width / 2).toBeLessThan(line!.x + line!.width + 2);
  expect(plate!.y + plate!.height / 2).toBeGreaterThan(line!.y - 2);
  expect(plate!.y + plate!.height / 2).toBeLessThan(line!.y + line!.height + 2);

  // What is only proposed is said to be, is traced and never shown working, and cites nothing.
  await page.keyboard.press('ArrowRight');
  await expect(chips.first()).toHaveText('proposed');
  await expect(page.locator('.dc-signal')).toHaveAttribute('data-signal', 'trace');
  await expect(mark).toHaveCount(0);

  await page.keyboard.press('Escape');
  await expect(page.locator('.dc-editor')).toHaveAttribute('data-mode', 'edit');
  await expect(mark).toHaveCount(0);
});

test('a flow through a linked junction names the shapes it joins, and nothing lands on the junction', async ({ page }) => {
  await newCanvas(page, 'Handoff');
  await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/store/editorStore.ts');
    const { createNode, createEdge } = await import('/src/document/factory.ts');
    const junction = (id: string, x: number, y: number) => ({ ...createNode({ id, type: 'ellipse', x, y, text: 'A' }), link: 'pay' });
    const nodes = [
      createNode({ id: 'orders', type: 'service', x: 120, y: 160, text: 'Order Service' }),
      junction('a1', 440, 176),
      junction('a2', 120, 420),
      createNode({ id: 'adapter', type: 'service', x: 440, y: 404, text: 'Partner Adapter' }),
    ];
    const edges = [createEdge({ id: 'leaves', source: 'orders', target: 'a1', semantic: 'http' }), createEdge({ id: 'arrives', source: 'a2', target: 'adapter', semantic: 'http' })];
    const store = useEditorStore.getState();
    store.addNodesWithEdges(nodes, edges, 'Seed');
    store.setSelection({ nodes: [], edges: [] });
    const flow = { id: 'pay', title: 'Pay a partner', steps: [{ id: 's1', edgeId: 'leaves' }, { id: 's2', edgeId: 'arrives' }] };
    store.setDocument({ ...useEditorStore.getState().document, flows: [flow] });
  });
  await expect(page.locator('.react-flow__node')).toHaveCount(4);
  await presentButton(page).click();
  await expect(page.locator('.dc-present-card[data-kind="opening"]')).toBeVisible();
  // The path is the two shapes: the junction is the way between them, not a stop on it.
  await expect(page.locator('.dc-present-route')).toHaveText(/Order Service.*Partner Adapter/);
  await expect(page.locator('.dc-present-route-stop')).toHaveCount(2);

  const caption = page.locator('.dc-present-caption');
  await page.keyboard.press('ArrowRight');
  await expect(caption.locator('.dc-present-name')).toHaveText(['Order Service', 'Partner Adapter']);
  await expect(caption.locator('.dc-present-way')).toContainText('A');
  // Into the junction the line carries on somewhere else: the stroke says so, and nothing arrives.
  await expect(page.locator('.dc-signal')).toHaveAttribute('data-signal', 'handoff');
  await expect(page.locator('.dc-signal')).toHaveAttribute('data-via', 'target');
  await expect(page.locator('.dc-emphasis[data-arrival]')).toHaveAttribute('data-arrival', 'none');

  await page.keyboard.press('ArrowRight');
  await expect(caption.locator('.dc-present-name')).toHaveText(['Order Service', 'Partner Adapter']);
  await expect(page.locator('.dc-signal')).toHaveAttribute('data-via', 'source');
  // Out of it and onto a shape, it lands as a call does.
  await expect(page.locator('.dc-emphasis[data-arrival]')).toHaveAttribute('data-arrival', 'swell');
});
