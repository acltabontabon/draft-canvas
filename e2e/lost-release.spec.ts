import { expect, test, type Page } from '@playwright/test';
import { frames, nestedScene, pullFromHandle } from './nested';

/**
 * A press whose release this page never sees: let go over another window or the browser's own
 * chrome, or swallowed on the way. React Flow goes on waiting for the button to come up, so the
 * gesture stayed open until the next click anywhere, the keyboard held off all the while. The first
 * mouse move with no button down now ends it, with nothing changed.
 */

async function open(page: Page) {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/');
  await page.setInputFiles('input[type="file"]', {
    name: 'nested.draftcanvas', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(nestedScene(3))),
  });
  await page.waitForSelector('.dc-editor');
  await expect(page.locator('.dc-node')).toHaveCount(12);
  await frames(page, 3);
}

/** The pointer moving with no button down, as it does once a release has gone missing. */
const moveWithNoButton = (page: Page, x: number, y: number) =>
  page.evaluate(
    ([clientX, clientY]) => {
      const move = { view: window, bubbles: true, cancelable: true, clientX, clientY, buttons: 0 };
      const under = document.elementFromPoint(clientX!, clientY!) ?? document.body;
      under.dispatchEvent(new PointerEvent('pointermove', { ...move, pointerType: 'mouse', pointerId: 1, isPrimary: true }));
      under.dispatchEvent(new MouseEvent('mousemove', move));
    },
    [x, y] as const,
  );

const state = (page: Page) =>
  page.evaluate(async () => {
    const [{ useEditorStore }, { useUiStore }] = await Promise.all([import('/src/store/editorStore.ts'), import('/src/store/uiStore.ts')]);
    const editor = useEditorStore.getState();
    const node = (editor.document.nodes as { id: string; x: number; y: number }[]).find((candidate) => candidate.id === 'o2')!;
    return {
      at: `${node.x},${node.y}`,
      connectors: editor.document.edges.length as number,
      undo: editor.history.past.length as number,
      held: useUiStore.getState().interactionActive as boolean,
      dragging: document.querySelectorAll('.react-flow__node.dragging').length,
      connecting: document.querySelector('[data-connecting], [data-connect-from], [data-connect-over]') !== null,
    };
  });

test('a shape drag whose release never arrives is given up at the next move, and nothing is left held', async ({ page }) => {
  await open(page);
  const before = await state(page);
  const box = (await page.locator('.react-flow__node[data-id="o2"]').boundingBox())!;
  const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 60, from.y + 40, { steps: 4 });
  await page.mouse.move(from.x + 120, from.y + 90, { steps: 4 });
  expect((await state(page)).held).toBe(true);

  await moveWithNoButton(page, from.x + 140, from.y + 100);
  await frames(page, 2);
  // Back where it was, no undo step, and no gesture still open: the keyboard answers again.
  expect(await state(page)).toEqual(before);
  await page.mouse.up();
  await frames(page, 2);
  expect(await state(page)).toEqual(before);

  // And the shape still drags.
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 80, from.y + 60, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await state(page)).at).not.toBe(before.at);
  expect((await state(page)).held).toBe(false);
});

test('a connector being drawn whose release never arrives is dropped at the next move, and connects nothing', async ({ page }) => {
  await open(page);
  const before = await state(page);
  expect(await pullFromHandle(page, 'o2')).toEqual({ outcome: 'started' });
  const target = (await page.locator('.react-flow__node[data-id="o3"]').boundingBox())!;
  const over = { x: target.x + target.width / 2, y: target.y + target.height / 2 };
  await page.mouse.move(over.x, over.y, { steps: 6 });
  expect((await state(page)).connecting).toBe(true);

  // Over a shape that would have taken the connector, had anyone let go there.
  await moveWithNoButton(page, over.x + 4, over.y + 2);
  await frames(page, 2);
  expect(await state(page)).toEqual(before);
  await page.mouse.up();
  await frames(page, 2);
  expect(await state(page)).toEqual(before);

  // And a connector can be drawn straight after.
  expect(await pullFromHandle(page, 'o2')).toEqual({ outcome: 'started' });
  await page.mouse.move(over.x, over.y, { steps: 6 });
  await frames(page, 1);
  await page.mouse.up();
  await expect.poll(async () => (await state(page)).connectors).toBe(before.connectors + 1);
});
