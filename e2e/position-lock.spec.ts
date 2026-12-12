import { expect, test, type Locator, type Page } from '@playwright/test';
import { afterDropGuard, connect, create, newCanvas, nextFrames, reopenAfterReload } from './canvas';

/**
 * Lock position: a shape stays exactly where and as big as it was left, through every way the
 * editor has of moving one, while everything else about it stays open.
 */

type Box = { id: string; x: number; y: number; width: number; height: number; held: boolean; parentId?: string; text: string };

/** Every shape as the document has it, in the order drawn. */
const shapes = (page: Page): Promise<Box[]> =>
  page.evaluate(async () => {
    const { useEditorStore } = await import('/src/store/editorStore.ts');
    return (useEditorStore.getState().document.nodes as (Box & { held?: boolean })[]).map(({ id, x, y, width, height, held, parentId, text }) => ({
      id,
      x,
      y,
      width,
      height,
      held: held === true,
      ...(parentId ? { parentId } : {}),
      text: text ?? '',
    }));
  });

const undoSteps = (page: Page): Promise<string[]> =>
  page.evaluate(async () => {
    const { useEditorStore } = await import('/src/store/editorStore.ts');
    return (useEditorStore.getState().history.past as { label: string }[]).map((entry) => entry.label);
  });

const boxOf = ({ x, y, width, height }: Box) => ({ x, y, width, height });

/** Presses on a shape and pulls it by `dx`, `dy`, as a hand would: several moves, then let go. */
async function pull(page: Page, shape: Locator, dx: number, dy: number, grab: { x: number; y: number } | null = null) {
  const box = (await shape.boundingBox())!;
  const from = grab ?? { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 10 });
  await nextFrames(page);
  await page.mouse.up();
  await afterDropGuard(page);
}

async function palette(page: Page, query: string) {
  await page.keyboard.press('ControlOrMeta+k');
  const dialog = page.getByRole('dialog', { name: 'Commands' });
  await expect(dialog).toBeVisible();
  await page.keyboard.type(query);
  // By name, not Enter: the first match for a few words is not always the command meant.
  await dialog.getByRole('option', { name: new RegExp(`^${query}\\b`) }).first().click();
  await expect(dialog).toBeHidden();
}

const lockButton = (page: Page) => page.getByRole('toolbar', { name: 'Element options' }).getByRole('button', { name: /^(Lock|Unlock) position$/ });

test.describe('position lock', () => {
  test('locks a shape in one click, keeps it through drag, nudge and resize, and leaves it open to edit', async ({ page }) => {
    await newCanvas(page, 'Locked layout');
    await create(page, 'Service', { x: 320, y: 240 });
    await create(page, 'Service', { x: 640, y: 420 });
    const first = page.locator('.dc-node').nth(0);
    const second = page.locator('.dc-node').nth(1);

    // One familiar control in the shape's own editor, saying what it will do.
    await first.click();
    await expect(lockButton(page)).toHaveAccessibleName('Lock position');
    await expect(lockButton(page)).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('.dc-resize-handle')).toHaveCount(4);
    await lockButton(page).click();
    await expect(lockButton(page)).toHaveAccessibleName('Unlock position');
    await expect(lockButton(page)).toHaveAttribute('aria-pressed', 'true');
    const [locked] = await shapes(page);
    expect(locked!.held).toBe(true);
    expect((await undoSteps(page)).at(-1)).toBe('Lock position');
    // Nothing to pull its size by, and it says what it is to a screen reader.
    await expect(page.locator('.dc-resize-handle')).toHaveCount(0);
    await expect(first).toHaveAttribute('data-held', 'true');
    await expect(first.locator('.dc-sr-only').filter({ hasText: 'position locked' })).toHaveCount(1);

    // A drag moves nothing, shows nothing moving, says why, and leaves no undo step.
    const steps = await undoSteps(page);
    const onScreen = (await first.boundingBox())!;
    await pull(page, first, 160, 90);
    expect((await first.boundingBox())!).toEqual(onScreen);
    expect(boxOf((await shapes(page))[0]!)).toEqual(boxOf(locked!));
    await expect(page.getByText('Position locked.')).toBeVisible();
    expect(await undoSteps(page)).toEqual(steps);
    await expect(first).toHaveClass(/dc-node/);
    await expect(page.locator('.react-flow__node.selected')).toHaveCount(1);

    // Nor does an arrow key.
    await page.locator('.dc-canvas').focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Shift+ArrowDown');
    expect(boxOf((await shapes(page))[0]!)).toEqual(boxOf(locked!));
    expect(await undoSteps(page)).toEqual(steps);

    // It is still a shape like any other: renamed, and connected to.
    await first.dblclick();
    const name = page.locator('.dc-node-editor');
    await expect(name).toBeFocused();
    await name.fill('Payment Service with a much longer name than its box');
    await name.blur();
    await expect(name).toHaveCount(0);
    const renamed = (await shapes(page))[0]!;
    expect(renamed.text).toContain('Payment Service');
    expect(boxOf(renamed)).toEqual(boxOf(locked!));
    await connect(page, 1, 0);
    await expect(page.locator('.react-flow__edge')).toHaveCount(1);
    expect(boxOf((await shapes(page))[0]!)).toEqual(boxOf(locked!));

    // Saved with the diagram.
    await expect(page.locator('.dc-save')).toContainText('Saved locally');
    await reopenAfterReload(page, 'Locked layout');
    expect((await shapes(page))[0]!.held).toBe(true);

    // Unlocked the same way, from the shape's menu this time; then it moves again.
    await page.locator('.dc-node').nth(0).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Unlock position' }).click();
    expect((await shapes(page))[0]!.held).toBe(false);
    expect(boxOf((await shapes(page))[0]!)).toEqual(boxOf(locked!));
    await pull(page, page.locator('.dc-node').nth(0), -120, -60);
    const moved = (await shapes(page))[0]!;
    expect(moved.x).toBeLessThan(locked!.x - 60);
    // Undo walks back through the move and the unlock, and the lock holds again.
    await page.keyboard.press('ControlOrMeta+z');
    await page.keyboard.press('ControlOrMeta+z');
    const again = (await shapes(page))[0]!;
    expect(again.held).toBe(true);
    expect(boxOf(again)).toEqual(boxOf(locked!));
    void second;
  });

  test('a mixed selection moves its free shapes and leaves the locked one, and aligns to it', async ({ page }) => {
    await newCanvas(page, 'Mixed selection');
    await create(page, 'Service', { x: 300, y: 220 });
    await create(page, 'Service', { x: 620, y: 400 });
    const first = page.locator('.dc-node').nth(0);
    const second = page.locator('.dc-node').nth(1);
    await first.click();
    await palette(page, 'Lock position');
    const before = await shapes(page);
    expect(before.map((shape) => shape.held)).toEqual([true, false]);

    // Both selected: the palette offers each lock command for what it would change.
    await first.click();
    await second.click({ modifiers: ['Shift'] });
    await expect(page.locator('.react-flow__node.selected')).toHaveCount(2);
    await page.keyboard.press('ControlOrMeta+k');
    await page.keyboard.type('position');
    const dialog = page.getByRole('dialog', { name: 'Commands' });
    await expect(dialog.getByRole('option', { name: /^Lock position/ })).toBeVisible();
    await expect(dialog.getByRole('option', { name: /^Unlock position/ })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();

    // Dragged by the free one, only the free one goes.
    await pull(page, second, 90, -40);
    const dragged = await shapes(page);
    expect(boxOf(dragged[0]!)).toEqual(boxOf(before[0]!));
    expect(dragged[1]!.x).toBeGreaterThan(before[1]!.x + 40);
    // And the locked shape did not jump on release.
    expect(boxOf((await shapes(page))[0]!)).toEqual(boxOf(before[0]!));

    // Grabbed by the locked one, nothing goes.
    await pull(page, first, 90, 60);
    expect((await shapes(page)).map(boxOf)).toEqual(dragged.map(boxOf));

    // Neither attempt changed what is selected. Align top: the free shape comes to the locked one,
    // which is the line.
    await expect(page.locator('.react-flow__node.selected')).toHaveCount(2);
    await palette(page, 'Align top');
    const aligned = await shapes(page);
    expect(boxOf(aligned[0]!)).toEqual(boxOf(before[0]!));
    expect(aligned[1]!.y).toBe(before[0]!.y);
    // One undo step for the whole command.
    await page.keyboard.press('ControlOrMeta+z');
    expect((await shapes(page)).map(boxOf)).toEqual(dragged.map(boxOf));
  });

  test('a boundary dragged away leaves its locked member where it is', async ({ page }) => {
    await newCanvas(page, 'Nested');
    await create(page, 'Boundary', { x: 420, y: 320 });
    const frame = (await shapes(page))[0]!;
    const pane = (await page.locator('.react-flow__pane').boundingBox())!;
    const boundary = page.locator('.dc-node').nth(0);
    const onScreen = (await boundary.boundingBox())!;
    // Two services inside it, placed on its own area.
    await create(page, 'Service', { x: onScreen.x - pane.x + onScreen.width * 0.3, y: onScreen.y - pane.y + onScreen.height * 0.5 });
    await create(page, 'Service', { x: onScreen.x - pane.x + onScreen.width * 0.72, y: onScreen.y - pane.y + onScreen.height * 0.5 });
    const members = (await shapes(page)).slice(1);
    expect(members.map((member) => member.parentId)).toEqual([frame.id, frame.id]);

    await page.locator('.dc-node').nth(2).click();
    await palette(page, 'Lock position');
    const before = await shapes(page);

    // The boundary is grabbed by its caption strip, clear of what it holds.
    await page.keyboard.press('Escape');
    await pull(page, boundary, -150, 0, { x: onScreen.x + 40, y: onScreen.y + 12 });
    const after = await shapes(page);
    expect(after[0]!.x).toBeLessThan(before[0]!.x - 100);
    // The free member went with it; the locked one stayed, and no longer belongs to a frame it is
    // outside of, so deleting the boundary cannot take it.
    expect(after[1]!.x).toBeLessThan(before[1]!.x - 100);
    expect(after[1]!.parentId).toBe(frame.id);
    expect(boxOf(after[2]!)).toEqual(boxOf(before[2]!));
    const stillInside = after[2]!.x + after[2]!.width / 2 < after[0]!.x + after[0]!.width;
    expect(after[2]!.parentId).toBe(stillInside ? frame.id : undefined);
  });

  test('a diagram being presented shows nothing of a lock', async ({ page }) => {
    await newCanvas(page, 'Presented');
    await create(page, 'Service', { x: 400, y: 300 });
    await page.locator('.dc-node').first().click();
    await palette(page, 'Lock position');
    await expect(page.locator('.dc-node[data-held="true"]')).toHaveCount(1);
    await page.keyboard.press('ControlOrMeta+Enter');
    await expect(page.locator('.dc-editor')).toHaveAttribute('data-mode', 'present');
    await expect(page.locator('.dc-node[data-held="true"]')).toHaveCount(0);
    await expect(page.locator('.dc-node .dc-sr-only').filter({ hasText: 'position locked' })).toHaveCount(0);
  });
});
