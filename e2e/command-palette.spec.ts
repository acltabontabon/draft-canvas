import { expect, test, type Page } from '@playwright/test';
import { newCanvas } from './canvas';

/** Phase 8 — the ⌘K command surface, driven start to finish from the keyboard. */

async function openPalette(page: Page) {
  await page.keyboard.press('ControlOrMeta+k');
  await expect(page.getByRole('dialog', { name: 'Commands' })).toBeVisible();
}

test.describe('command palette', () => {
  test('adds a service from the keyboard and leaves it selected', async ({ page }) => {
    await newCanvas(page, 'Palette create');
    await openPalette(page);
    await page.keyboard.type('serv');
    await expect(page.getByRole('option', { selected: true })).toContainText('Add Service');
    await page.keyboard.press('Enter');

    await expect(page.getByRole('dialog', { name: 'Commands' })).toBeHidden();
    await expect(page.locator('.dc-node')).toHaveCount(1);
    await expect(page.locator('.dc-node[data-selected="true"]')).toHaveCount(1);
    // Palette-created elements open ready to name, the same as every other keyboard-driven path.
    await expect(page.locator('.dc-node-editor')).toBeFocused();
  });

  test('creating several elements in a row from the keyboard, with no mouse movement, does not stack them on top of each other', async ({
    page,
  }) => {
    await newCanvas(page, 'Palette create — no overlap');
    for (const query of ['serv', 'data store', 'queue']) {
      await openPalette(page);
      await page.keyboard.type(query);
      await page.keyboard.press('Enter');
      await page.keyboard.press('Escape'); // dismiss the new node's auto-opened editor
    }
    await expect(page.locator('.dc-node')).toHaveCount(3);

    const boxes = await page.locator('.dc-node').evaluateAll((els) => els.map((el) => el.getBoundingClientRect()));
    const overlaps = (a: DOMRect, b: DOMRect) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        expect(overlaps(boxes[i]!, boxes[j]!), `node ${i} and node ${j} should not overlap`).toBe(false);
      }
    }
  });

  test('Escape closes it and changes nothing', async ({ page }) => {
    await newCanvas(page, 'Palette escape');
    await openPalette(page);
    await page.keyboard.type('note');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Commands' })).toBeHidden();
    await expect(page.locator('.dc-node')).toHaveCount(0);
  });

  test('the Help menu opens it too', async ({ page }) => {
    await newCanvas(page, 'Palette button');
    await page.getByRole('button', { name: /^Help/ }).click();
    await page.getByRole('menuitem', { name: 'Commands' }).click();
    await expect(page.getByRole('dialog', { name: 'Commands' })).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Search commands' })).toBeFocused();
  });

  test('closing it returns focus to whatever opened it', async ({ page }) => {
    await newCanvas(page, 'Palette focus return');
    const trigger = page.getByRole('button', { name: /^Help/ });
    // Opened from the keyboard: Safari never focuses a button that is clicked, so a mouse open there
    // has no focus to give back — focus return is for the people who reached the button by Tab.
    // Commands is the Help menu's first row.
    await trigger.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menu', { name: 'Help' })).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'Commands' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Commands' })).toBeHidden();
    await expect(trigger).toBeFocused();
  });
});

test.describe('command palette — what it opens on', () => {
  test('an empty canvas offers the shapes to start with; a selected shape, what it can do', async ({ page }) => {
    await newCanvas(page, 'Palette opening');
    await openPalette(page);
    const list = page.getByRole('listbox', { name: 'Commands' });
    await expect(list.getByRole('group', { name: 'Start drawing' })).toBeVisible();
    await expect(page.getByRole('option', { selected: true })).toContainText('Add Service');
    // A short list, all of it on screen without scrolling.
    expect(await list.getByRole('option').count()).toBeLessThanOrEqual(9);
    expect(await list.evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true);

    // Enter runs the first suggestion; the new shape opens ready to name and stays selected.
    await page.keyboard.press('Enter');
    await expect(page.locator('.dc-node-editor')).toBeFocused();
    await page.keyboard.type('Payments');
    await page.keyboard.press('Enter');
    await expect(page.locator('.dc-node-editor')).toHaveCount(0);
    await expect(page.locator('.dc-node[data-selected="true"]')).toHaveCount(1);

    // Now the palette is about that shape, under its own name.
    await openPalette(page);
    const shape = list.getByRole('group', { name: 'Payments' });
    await expect(shape.getByRole('option').first()).toContainText('Connect to…');
    await expect(page.getByRole('option', { selected: true })).toContainText('Connect to…');
    // What was just run is under Recent, not repeated above it.
    await expect(list.getByRole('group', { name: 'Recent' }).getByRole('option')).toContainText('Add Service');
  });

  test('"Show all commands" opens the whole catalogue, and Escape steps back before it closes', async ({ page }) => {
    await newCanvas(page, 'Palette browse');
    await openPalette(page);
    const list = page.getByRole('listbox', { name: 'Commands' });
    await expect(list.getByRole('option', { name: /Keyboard shortcuts/ })).toHaveCount(0);
    await page.keyboard.press('End');
    await expect(page.getByRole('option', { selected: true })).toContainText('Show all commands');
    await page.keyboard.press('Enter');
    await expect(list.getByRole('option', { name: /Keyboard shortcuts/ })).toHaveCount(1);
    await expect(list.getByRole('group', { name: 'Canvas' })).toHaveCount(1);

    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Commands' })).toBeVisible();
    await expect(list.getByRole('group', { name: 'Start drawing' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Commands' })).toBeHidden();
  });

  test('typing finds what the short list leaves out, in a developer\'s own words and through a slip', async ({ page }) => {
    await newCanvas(page, 'Palette vocabulary');
    await openPalette(page);
    await page.keyboard.type('kafka');
    const top = page.getByRole('option', { selected: true });
    await expect(top).toContainText('Add Queue');
    await expect(top).toContainText('matches kafka');
    await expect(page.getByRole('option', { name: /Add Apache Kafka topic/ })).toBeVisible();
    await page.keyboard.press('Escape');

    await openPalette(page);
    await page.keyboard.type('keybaord');
    await expect(page.getByRole('option', { selected: true })).toContainText('Keyboard shortcuts');
    await page.keyboard.press('Escape');

    // Nothing to guess from: plain words, and the way out.
    await openPalette(page);
    await page.keyboard.type('zzzzqq');
    await expect(page.getByText('No matching commands.')).toBeVisible();
    await expect(page.getByRole('option')).toHaveCount(0);
  });
});

test.describe('command palette — contextual', () => {
  test('connects the selected node to another one, keyboard only', async ({ page }) => {
    await newCanvas(page, 'Palette connect');
    await openPalette(page);
    await page.keyboard.type('serv');
    await page.keyboard.press('Enter');
    await expect(page.locator('.dc-node')).toHaveCount(1);
    // It opens ready to name — the editor owns the keyboard until dismissed, same as every other
    // keyboard-created element; Escape leaves its default name and keeps it selected.
    await expect(page.locator('.dc-node-editor')).toBeFocused();
    await page.keyboard.press('Escape');
    // The new node stays selected, so the next palette is contextual to it.
    await openPalette(page);
    await page.keyboard.type('conn');
    await expect(page.getByRole('option', { selected: true })).toContainText('Connect to…');
    await page.keyboard.press('Enter');
    await expect(page.locator('.dc-palette-stage')).toHaveText('Connect to');
    await page.keyboard.type('new data');
    await expect(page.getByRole('option', { selected: true })).toContainText('New Data Store');
    await page.keyboard.press('Enter');

    await expect(page.locator('.dc-node')).toHaveCount(2);
    await expect(page.locator('.react-flow__edge')).toHaveCount(1);
    // "Connect to… → New <type>" is reachable only via ⌘K/Shift+F10 on a node — never a mouse
    // gesture — so it opens ready to name too.
    await expect(page.locator('.dc-node-editor')).toBeFocused();
  });

  test('Escape inside a stage steps back instead of closing', async ({ page }) => {
    await newCanvas(page, 'Palette stage escape');
    await openPalette(page);
    await page.keyboard.type('serv');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape'); // dismiss the new node's auto-opened editor
    await openPalette(page);
    await page.keyboard.type('conn');
    await page.keyboard.press('Enter');
    await expect(page.locator('.dc-palette-stage')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.dc-palette-stage')).toBeHidden();
    await expect(page.getByRole('dialog', { name: 'Commands' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Commands' })).toBeHidden();
  });
});

test.describe('command palette — jump', () => {
  test('typing a node name jumps to it and selects it', async ({ page }) => {
    await newCanvas(page, 'Palette jump');
    await openPalette(page);
    await page.keyboard.type('add data');
    await page.keyboard.press('Enter');
    await expect(page.locator('.dc-node-editor')).toBeFocused(); // opens ready to name
    await page.keyboard.press('Escape'); // dismiss the auto-opened editor, keeping it selected
    await page.keyboard.press('Escape'); // then clear the selection the create left behind
    await expect(page.locator('.dc-node[data-selected="true"]')).toHaveCount(0);

    await openPalette(page);
    await page.keyboard.type('data sto');
    // The node's exact name outranks "Add Data Store" — the jump row is what Enter runs.
    const jump = page.getByRole('option', { selected: true });
    await expect(jump).toContainText('Data Store');
    // It is a place, filed under the view it is in, and that heading leads because its row does.
    const here = page.getByRole('group', { name: 'In this view' });
    await expect(here.getByRole('option', { selected: true })).toContainText('Data Store');
    await expect(page.getByRole('listbox', { name: 'Commands' }).getByRole('group').first()).toHaveAccessibleName('In this view');
    await page.keyboard.press('Enter');
    await expect(page.locator('.dc-node[data-selected="true"]')).toHaveCount(1);
    await expect(page.locator('.dc-node[data-jump-flash="true"]')).toHaveCount(1);
    // The camera actually moved there — and never zoomed in past the cap on a single node.
    await expect
      .poll(async () => {
        const transform = await page.locator('.react-flow__viewport').evaluate((el) => el.style.transform);
        return Number(/scale\(([\d.]+)\)/.exec(transform)?.[1] ?? 0);
      })
      .toBeCloseTo(1.2, 1);
  });
});

test.describe('keys of your own', () => {
  test('a command is given a key from its row in the palette, and the key runs it', async ({ page }) => {
    await newCanvas(page, 'Chosen keys');
    await page.keyboard.press('s');
    await page.keyboard.type('Orders');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    await expect(page.locator('.dc-node[data-selected="true"]')).toHaveCount(0);

    // Tab on the row, then the keys: Select all has them, and the palette stays open on it.
    await openPalette(page);
    await page.keyboard.type('select all');
    await expect(page.getByRole('option', { selected: true })).toContainText('Select all');
    await page.keyboard.press('Tab');
    await expect(page.locator('.dc-key-recorder')).toContainText('Press keys');
    await page.keyboard.press('Alt+j');
    await expect(page.locator('.dc-key-recorder')).toHaveCount(0);
    await expect(page.getByRole('option', { selected: true })).toHaveAttribute('aria-keyshortcuts', 'Alt+J');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Commands' })).toBeHidden();

    await page.keyboard.press('Alt+j');
    await expect(page.locator('.dc-node[data-selected="true"]')).toHaveCount(1);

    // Moving a command off its built-in key: the old key does nothing, the new one duplicates.
    await openPalette(page);
    await page.keyboard.type('duplicate');
    await expect(page.getByRole('option', { selected: true })).toContainText('Duplicate');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Alt+d');
    await page.keyboard.press('Escape');
    await page.keyboard.press('ControlOrMeta+d');
    await expect(page.locator('.dc-node')).toHaveCount(1);
    await page.keyboard.press('Alt+d');
    await expect(page.locator('.dc-node')).toHaveCount(2);

    // The shortcuts sheet lists them first, and Reset puts the built-in key back.
    await page.keyboard.press('Shift+Slash');
    const sheet = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
    await expect(sheet.getByRole('heading', { name: /Your keys/ })).toBeVisible();
    await sheet.getByRole('button', { name: 'Reset the key for Duplicate' }).click();
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    // The copy just made is still the selection.
    await expect(page.locator('.dc-node[data-selected="true"]')).toHaveCount(1);
    await page.keyboard.press('ControlOrMeta+d');
    await expect(page.locator('.dc-node')).toHaveCount(3);
  });
});
