import { expect, test, type Locator, type Page } from '@playwright/test';
import { frames, nestedScene, pullFromHandle } from './nested';

/**
 * Connectors across boundaries nested inside one another: the diagrams where a handle that does
 * not answer costs the most, because nothing says which shape stopped listening.
 */

const DEPTH = 6;

async function openNested(page: Page) {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/');
  await page.setInputFiles('input[type="file"]', {
    name: 'nested.draftcanvas', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(nestedScene(DEPTH))),
  });
  await page.waitForSelector('.dc-editor');
  await expect(page.locator('.dc-node')).toHaveCount(DEPTH * 3 + 3);
  await frames(page, 3);
}

const connectors = (page: Page) =>
  page.evaluate(async () => {
    const { useEditorStore } = await import('/src/store/editorStore.ts');
    const edges = useEditorStore.getState().document.edges as { source: string; target: string }[];
    return edges.map((edge) => `${edge.source}>${edge.target}`);
  });

/** Drags a connector from one of `from`'s handles to the middle of `to`. */
async function draw(page: Page, from: string, to: string) {
  expect(await pullFromHandle(page, from), `a handle on ${from} starts a connector`).toEqual({ outcome: 'started' });
  const target = (await page.locator(`.react-flow__node[data-id="${to}"]`).boundingBox())!;
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 8 });
  await frames(page, 1);
  await page.mouse.up();
  await expect.poll(() => connectors(page)).toContain(`${from}>${to}`);
}

test('draws connectors between shapes at every depth of nested boundaries', async ({ page }) => {
  await openNested(page);
  const innermost = `s${DEPTH - 1}a`;
  // Out of the nest, into it, across levels, and between two shapes in the same innermost boundary.
  await draw(page, innermost, 'o3');
  await draw(page, 'o1', `s${DEPTH - 1}b`);
  await draw(page, 's1a', 's4b');
  await draw(page, 's3b', 's2a');
  await draw(page, innermost, `s${DEPTH - 1}b`);
});

// A connector just drawn is selected, and far out the round ring of its end lay over the dots either side:
// the next arrow pulled from one of them took hold of the first and moved it.
test('draws a second arrow from the dot beside the one an arrow just left', async ({ page }) => {
  await openNested(page);
  await draw(page, 's2a', 's2b');
  const from = page.locator('.react-flow__node[data-id="s2a"]');
  await from.hover();
  await expect(page.locator('.dc-edge-endpoint')).toHaveCount(2);
  const middle = async (locator: Locator) => {
    const box = (await locator.boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const end = await middle(page.locator('.dc-edge-endpoint').first());
  const dots = await Promise.all(['right@0', 'right@1', 'right@2'].map((id) => middle(from.locator(`.dc-handle[data-handleid="${id}"]`))));
  // The nearest dot that is not the one the arrow stands on, 8px off on a canvas at half size.
  const beside = dots.filter((dot) => Math.abs(dot.y - end.y) > 4).sort((a, b) => Math.abs(a.y - end.y) - Math.abs(b.y - end.y))[0]!;
  expect(Math.abs(beside.y - end.y)).toBeLessThan(10);
  await page.mouse.move(Math.ceil(beside.x), Math.round(beside.y), { steps: 4 });
  await page.mouse.down();
  const target = await middle(page.locator('.react-flow__node[data-id="s3a"]'));
  await page.mouse.move(target.x, target.y, { steps: 8 });
  await frames(page, 1);
  await page.mouse.up();
  await expect.poll(() => connectors(page)).toContain('s2a>s3a');
  expect(await connectors(page), 'the first arrow is where it was').toContain('s2a>s2b');
});

test('keeps drawing connectors as boundaries around the shapes are selected, moved and put back', async ({ page }) => {
  await openNested(page);
  const title = async (id: string) => {
    const box = (await page.locator(`.react-flow__node[data-id="${id}"]`).boundingBox())!;
    return { x: box.x + 30, y: box.y + 9 };
  };
  // Each boundary in turn, from the outside in: selected, then a shape inside it draws a connector.
  for (let level = 0; level < DEPTH; level += 1) {
    const at = await title(`b${level}`);
    await page.mouse.click(at.x, at.y);
    await frames(page);
    await draw(page, `s${level}a`, `s${level}b`);
  }
  // A boundary dragged with everything in it, then undone: every shape it carried still answers.
  const at = await title('b2');
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + 60, at.y + 40, { steps: 6 });
  await page.mouse.up();
  await frames(page);
  await draw(page, 's4a', 'o2');
  await page.keyboard.press('ControlOrMeta+z');
  await page.keyboard.press('ControlOrMeta+z');
  await frames(page);
  await draw(page, 's4a', 'o2');
  await draw(page, 's2b', 's5a');
});

test('measures no shape again for a change that leaves its size alone', async ({ page }) => {
  await openNested(page);
  // React Flow forgets a shape's handles when it is handed the shape as one it has not measured,
  // and a press on a handle starts nothing until its resize observer has answered. Selecting,
  // nudging and undoing change no shape's size: none of them may send a shape to be measured.
  await page.evaluate(() => {
    const root = document.querySelector('.react-flow') as unknown as Record<string, unknown>;
    const key = Object.keys(root).find((name) => name.startsWith('__reactFiber$'))!;
    type Fiber = { return?: Fiber; memoizedProps?: { value?: unknown } };
    type Options = { updateNodeInternals: (updates: Map<string, unknown>, ...rest: unknown[]) => void };
    type Store = { getState: () => Options; setState: (partial: Partial<Options>) => void };
    let store: Store | undefined;
    for (let fiber = root[key] as Fiber | undefined; fiber; fiber = fiber.return) {
      const value = fiber.memoizedProps?.value as { optionsStore?: Store } | undefined;
      if (value?.optionsStore) { store = value.optionsStore; break; }
    }
    const measure = store!.getState().updateNodeInternals;
    const counted = window as unknown as { measuredAgain: string[] };
    counted.measuredAgain = [];
    store!.setState({
      updateNodeInternals: (updates, ...rest) => {
        counted.measuredAgain.push(...updates.keys());
        measure(updates, ...rest);
      },
    });
  });
  const measuredAgain = () => page.evaluate(() => (window as unknown as { measuredAgain: string[] }).measuredAgain);

  const shape = (await page.locator('.react-flow__node[data-id="s2a"]').boundingBox())!;
  await page.mouse.click(shape.x + shape.width / 2, shape.y + shape.height / 2);
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ControlOrMeta+z');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await page.keyboard.press('Escape');
  await frames(page, 4);
  expect(await measuredAgain()).toEqual([]);

  // A shape that does change size is measured again, and only that one.
  await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/store/editorStore.ts');
    useEditorStore.getState().updateNodeById('s2a', { width: 260 });
  });
  await expect.poll(measuredAgain).toContain('s2a');
  expect(new Set(await measuredAgain())).toEqual(new Set(['s2a']));
  await draw(page, 's2a', 'o1');
});

/**
 * Two shapes side by side and a third below: the connector between the first two is short, so its
 * words fill the gap and lie across the handles that face each other.
 */
async function openNeighbours(page: Page) {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto('/');
  const doc = {
    format: 'draft-canvas', version: 1, metadata: { id: 'neighbours', title: 'Neighbours', createdAt: 1, updatedAt: 2 },
    nodes: [
      { id: 'orders', type: 'service', x: 300, y: 300, width: 170, height: 64, z: 0, text: 'Orders' },
      { id: 'events', type: 'queue', x: 590, y: 300, width: 170, height: 64, z: 0, text: 'Events' },
      { id: 'billing', type: 'service', x: 300, y: 600, width: 170, height: 64, z: 0, text: 'Billing' },
    ],
    edges: [], viewport: { x: 0, y: 0, zoom: 1 }, settings: { grid: 'dots' },
  };
  await page.setInputFiles('input[type="file"]', { name: 'n.draftcanvas', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(doc)) });
  await page.waitForSelector('.dc-editor');
  await expect(page.locator('.dc-node')).toHaveCount(3);
  // Drawn as a person draws it, so it is given the caption its two shapes imply.
  const id = await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/store/editorStore.ts');
    const store = useEditorStore.getState();
    const edge = store.connect('orders', 'events');
    store.setSelection({ nodes: [], edges: [] });
    return edge.id as string;
  });
  await frames(page, 3);
  return id;
}

test("draws a connector from a handle that a short connector's caption lies across", async ({ page }) => {
  const id = await openNeighbours(page);
  const chip = page.locator(`[data-edge-overlay="${id}"] .dc-edge-caption`);
  await expect(chip).toBeVisible();
  const orders = page.locator('.react-flow__node[data-id="orders"]');
  await page.mouse.move(2, 2);
  await orders.hover();
  await expect(orders.locator('.dc-handle[data-handleid="right@1"]')).toBeVisible();
  const over = (await chip.boundingBox())!;
  // Whichever of the handles facing the other shape the words lie across most: the press goes
  // where handle and words both are, in the middle of what they share.
  let best: { id: string; x: number; y: number; shared: number } | null = null;
  for (const handleId of ['right@0', 'right@1', 'right@2']) {
    const grip = (await orders.locator(`.dc-handle[data-handleid="${handleId}"]`).boundingBox())!;
    const left = Math.max(grip.x, over.x);
    const right = Math.min(grip.x + grip.width, over.x + over.width);
    const top = Math.max(grip.y, over.y);
    const bottom = Math.min(grip.y + grip.height, over.y + over.height);
    const shared = Math.min(right - left, bottom - top);
    if (!best || shared > best.shared) best = { id: handleId, x: (left + right) / 2, y: (top + bottom) / 2, shared };
  }
  // This is the case itself, not a diagram that happens to avoid it.
  expect(best!.shared, 'the words reach over a handle').toBeGreaterThan(2);
  const handle = orders.locator(`.dc-handle[data-handleid="${best!.id}"]`);
  const { x, y } = best!;

  // Reached from the shape, the handle stays: the shape is still the one hovered, and it takes the press.
  await page.mouse.move(x, y, { steps: 5 });
  await frames(page, 2);
  await expect(handle).toBeVisible();
  expect(await orders.evaluate((el) => el.matches(':hover'))).toBe(true);
  await page.mouse.down();
  const billing = (await page.locator('.react-flow__node[data-id="billing"]').boundingBox())!;
  await page.mouse.move(billing.x + billing.width / 2, billing.y + billing.height / 2, { steps: 8 });
  await frames(page, 1);
  await page.mouse.up();
  await expect.poll(() => connectors(page)).toContain('orders>billing');

  // And the words are still the connector's everywhere a handle does not reach: a click on
  // their middle selects it.
  await page.keyboard.press('Escape');
  const now = (await chip.boundingBox())!;
  await page.mouse.click(now.x + now.width / 2, now.y + now.height / 2);
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const { useEditorStore } = await import('/src/store/editorStore.ts');
        const state = useEditorStore.getState();
        const picked = state.document.edges.find((edge: { id: string }) => edge.id === state.selection.edges[0]);
        return picked ? `${picked.source}>${picked.target}` : null;
      }),
    )
    .toBe('orders>events');
});

// A connector of a selected shape was lifted over every other shape: at its far end it lay across the
// outer half of the dot, which went as the pointer reached it, and a press there took the connector.
test('draws another arrow from the dot a connector ends at, whichever of its shapes is selected', async ({ page }) => {
  await openNeighbours(page);
  const events = page.locator('.react-flow__node[data-id="events"]');
  await page.locator('.react-flow__node[data-id="orders"]').click();
  await page.mouse.move(2, 2);
  await events.hover();
  const dot = events.locator('.dc-handle[data-handleid="left@1"]');
  await expect(dot).toBeVisible();
  const at = (await dot.boundingBox())!;
  // The side of it that faces the other shape, where the connector comes in.
  await page.mouse.move(at.x + 1, at.y + at.height / 2, { steps: 5 });
  await frames(page, 2);
  await expect(dot).toBeVisible();
  await page.mouse.down();
  const billing = (await page.locator('.react-flow__node[data-id="billing"]').boundingBox())!;
  await page.mouse.move(billing.x + billing.width / 2, billing.y + billing.height / 2, { steps: 8 });
  await frames(page, 1);
  await page.mouse.up();
  await expect.poll(() => connectors(page)).toContain('events>billing');
});

// A boundary lies behind every connector, so the one that ends at its dot lay over half of that dot.
test('draws another arrow from the dot of a boundary that a connector ends at', async ({ page }) => {
  await openNeighbours(page);
  await page.evaluate(async () => {
    const [{ useEditorStore }, { createNode }] = await Promise.all([import('/src/store/editorStore.ts'), import('/src/document/factory.ts')]);
    const store = useEditorStore.getState();
    // Its middle is level with Billing's, so the connector runs straight to its middle dot.
    store.addNode(createNode({ id: 'cloud', type: 'group', x: 640, y: 512, width: 300, height: 240, text: 'Cloud' }));
    store.connect('billing', 'cloud');
    store.setSelection({ nodes: [], edges: [] });
  });
  await frames(page, 3);
  const boundary = page.locator('.react-flow__node[data-id="cloud"]');
  const box = (await boundary.boundingBox())!;
  await page.mouse.move(box.x + 40, box.y + box.height / 2);
  const dot = boundary.locator('.dc-handle[data-handleid="left@1"]');
  await expect(dot).toBeVisible();
  const at = (await dot.boundingBox())!;
  await page.mouse.move(at.x + 1, at.y + at.height / 2, { steps: 5 });
  await frames(page, 2);
  await expect(dot).toBeVisible();
  await page.mouse.down();
  const events = (await page.locator('.react-flow__node[data-id="events"]').boundingBox())!;
  await page.mouse.move(events.x + events.width / 2, events.y + events.height / 2, { steps: 8 });
  await frames(page, 1);
  await page.mouse.up();
  await expect.poll(() => connectors(page)).toContain('cloud>events');

  // The rest of that connector is still what a click on it takes.
  await page.mouse.click(at.x - 12, at.y + at.height / 2);
  await expect(page.locator('.react-flow__edge.selected')).toHaveCount(1);
});
