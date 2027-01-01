import { expect, type Locator, type Page } from '@playwright/test';

/**
 * The steps most canvas specs share, in one place — each used to carry its own copy, so a change
 * to how a shape arrives (it now opens ready to name) meant the same edit in thirteen files.
 */

/** A fresh canvas from the Library, titled so a later reload can find it. */
export async function newCanvas(page: Page, title: string) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Quick Draft' }).click();
  await expect(page.locator('.dc-editor')).toBeVisible();
  const field = page.getByLabel('Diagram title');
  await field.fill(title);
  await field.blur();
}

/**
 * Takes a tool in hand. The toolbar keeps a button for the shapes most diagrams use; the rest
 * (Code, Junction, Component) are picked by name from **Shapes** at its end.
 *
 * Only once the header has stopped moving. Its buttons slide sideways for a moment after an edit:
 * Present folds away when the last shape goes and unfolds with the first, and a tool's name folds
 * in and out as it is taken and put down, each over `--dc-dur-slow`. On a window too narrow for
 * every tool the rail also scrolls, and its scroll clamps as it widens. Playwright judged Actor
 * stable before the fold got going and clicked where it had been; Firefox's click landed beside it,
 * no tool was taken, and the failure surfaced later as a missing name editor.
 */
export async function armTool(page: Page, tool: string) {
  await page.locator('.dc-toolbar').evaluate(async (bar) => {
    const folding = bar
      .getAnimations({ subtree: true })
      .filter((animation) => animation instanceof CSSTransition && /width|margin/.test(animation.transitionProperty));
    await Promise.all(folding.map((animation) => animation.finished.catch(() => undefined)));
  });
  const button = page.getByRole('toolbar', { name: 'Create' }).getByRole('button', { name: tool, exact: true });
  if (await button.count()) {
    await button.click();
    await expect(button, `${tool} is in hand`).toHaveAttribute('aria-pressed', 'true');
    return;
  }
  await page.getByRole('button', { name: /^All shapes$| — all shapes$/ }).click();
  await page.getByRole('dialog', { name: 'All shapes' }).getByRole('option', { name: new RegExp(`^${tool}\\b`) }).click();
}

/**
 * Arms a toolbar tool and places one shape. A new shape opens ready to name; Escape keeps the
 * default name and leaves it selected, so the rest of a test sees the same plain, selected node it
 * always did — and the next keystroke is a shortcut again, not a letter in the name. A Note opens
 * the same way (Escape commits it empty). A new Text node is deleted the instant it is left untyped
 * (`finishTextEdit`, so it never becomes an invisible ghost), so it is given a word and committed.
 */
export async function create(page: Page, tool: string, at: { x: number; y: number }) {
  const pane = page.locator('.react-flow__pane');
  const box = (await pane.boundingBox())!;
  const point = { x: box.x + at.x, y: box.y + at.y };
  // Only where something actually sits on the point this clicks: the selected shape's options
  // toolbar can, where an engine's fonts make it wider. Escape clears that selection (a toolbar
  // means something is selected, so this never steps out of a level). Anywhere else the selection
  // is left exactly as the test made it.
  //
  // Judged only once the toolbar has landed: it mounts a frame after a single shape is selected and
  // grows in over 120 ms, so a check made straight after naming the last shape saw open canvas and
  // Firefox's click then went into the toolbar.
  await page.mouse.move(point.x, point.y);
  const toolbars = page.locator('.dc-element-inspector:not([data-closing="true"]), .dc-edge-inspector:not([data-closing="true"])');
  const oneShapeSelected =
    (await page.locator('.react-flow__node.selected').count()) === 1 && (await page.locator('.react-flow__edge.selected').count()) === 0;
  if (oneShapeSelected) await toolbars.first().waitFor({ state: 'visible', timeout: 5_000 }).catch(() => undefined);
  const covered = await toolbars.evaluateAll(
    async (elements, [x, y]) => {
      const entrances = elements.flatMap((el) => el.getAnimations({ subtree: true }));
      await Promise.all(
        entrances.filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => undefined)),
      );
      return elements.some((el) => {
        const r = el.getBoundingClientRect();
        return x >= r.left - 8 && x <= r.right + 8 && y >= r.top - 8 && y <= r.bottom + 8;
      });
    },
    [point.x, point.y] as const,
  );
  if (covered) {
    await page.keyboard.press('Escape');
    await expect(page.locator('.dc-element-inspector, .dc-edge-inspector')).toHaveCount(0);
  }
  await armTool(page, tool);
  // Off the button before clicking, as a hand would be — and clear of its tooltip first, which hangs
  // below the tool and stays open while the pointer is over it: a point under the dock would land in
  // the tooltip, not on the canvas.
  await page.mouse.move(box.x + 4, box.y + box.height - 4);
  await page.locator('.dc-tooltip').first().waitFor({ state: 'detached', timeout: 2_000 }).catch(() => undefined);
  await page.mouse.move(point.x, point.y);
  await pane.click({ position: at });
  // Naming is requested by creation and consumed by the node's mount effect. An immediate
  // count can miss that editor and leave a later shortcut typing into it instead.
  if (tool === 'Junction') return;
  const editor = page.locator('.dc-node-editor');
  await expect(editor).toBeFocused();
  if (tool === 'Text') {
    await page.keyboard.type('Text');
    await page.keyboard.press('ControlOrMeta+Enter');
  } else {
    await page.keyboard.press('Escape');
  }
  await expect(editor).toHaveCount(0);
}

/**
 * Where a shape's connection handle is on screen, once it can be pressed: the right-hand one
 * unless another is named. Every drag that starts on a handle asks here first.
 */
export async function revealedHandle(page: Page, source: Locator, grip: Locator = source.locator('.dc-handle').nth(1)) {
  // Off and back on: a drag that just ended over this shape leaves the pointer exactly where
  // `hover()` would put it, and WebKit only refreshes hover on real movement — so the handles stay
  // hidden and the next drag starts on bare canvas.
  await page.mouse.move(1, 1);
  await source.hover();
  // Revealed by the hover, as a transition: until its first frame the handle is still hidden to a
  // hit test, and its centre sits on the shape's edge, over the canvas or a connector already
  // leaving it. A press sent before that frame (a busy CI runner) lands there, the shape is no
  // longer hovered, and no connector is drawn. Held at its first instant, the transition fails
  // every drag that skips this wait.
  await expect(grip).toBeVisible();
  return (await grip.boundingBox())!;
}

/** Drags from a node's right-hand handle onto another node. */
export async function connect(page: Page, fromIndex: number, toIndex: number) {
  const source = page.locator('.dc-node').nth(fromIndex);
  const handle = await revealedHandle(page, source);
  const target = (await page.locator('.dc-node').nth(toIndex).boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 10 });
  await nextFrames(page);
  await page.mouse.up();
}

/** Clicks the middle of a connector's line, on screen, whatever the camera. */
export async function clickEdge(page: Page, line: Locator = page.locator('.dc-edge-line').first()) {
  const point = await edgeMidpoint(page, line);
  await page.mouse.click(point.x, point.y);
}

/** Halfway along a connector as drawn, on screen — not halfway between its shapes' boxes, which
 *  misses it wherever a shape's connector meets its glyph off centre (a Data Store's cylinder). */
export async function edgeMidpoint(page: Page, line: Locator = page.locator('.dc-edge-line').first()) {
  // The point is read off the screen: a camera still easing (a fit after a starter, a framing step)
  // would put the click where the connector was a frame ago.
  await cameraAtRest(page);
  return line.evaluate((el: SVGPathElement) => {
    const len = el.getTotalLength();
    const p = el.getPointAtLength(len / 2);
    const screenPoint = new DOMPoint(p.x, p.y).matrixTransform(el.getScreenCTM()!);
    return { x: screenPoint.x, y: screenPoint.y };
  });
}

/**
 * Draws a connector and opens its panel. A connector just drawn stays selected with its panel
 * closed until it is asked for (clicked, or Enter) — so the shapes behind it stay readable, and
 * a run of connections isn't a run of panels.
 */
export async function connectAndOpen(page: Page, fromIndex: number, toIndex: number) {
  await connect(page, fromIndex, toIndex);
  const drawn = page.locator('.dc-edge[data-selected="true"]');
  await expect(drawn).toHaveCount(1);
  await clickEdge(page, drawn.locator('.dc-edge-line'));
  await expect(page.locator('.dc-edge-inspector')).toBeVisible();
}

/**
 * Reloads the page and waits for the same canvas to come back. The open canvas lives in the
 * address (`#doc=`), so a refresh lands on it directly, not on the Library.
 */
export async function reopenAfterReload(page: Page, title: string) {
  await page.reload();
  await expect(page.locator('.dc-editor')).toBeVisible();
  await expect(page.getByLabel('Diagram title')).toHaveValue(title);
}

/**
 * The camera has stopped, and the hit band has caught up with it. A move is a per-frame d3
 * transition, so a transform that holds still over several consecutive frames has finished
 * (or never began — the still frames outlast the one-frame lag before a move's first tick);
 * `--dc-zoom`, which sizes the hit band on screen, follows the zoom only once it has held still
 * (`Canvas.tsx`'s `useZoomVariable`), so it matching the live zoom is what makes a click land where
 * the band is drawn rather than where it was.
 *
 * Given longer than an expectation's usual five seconds: WebKit on a CI runner has gone 2.6 s
 * without drawing a frame during a flight, so one six-frame look took half of them, and a camera
 * that had arrived was never looked at again. One that doesn't stop still fails here.
 */
export async function cameraAtRest(page: Page) {
  // `page.evaluate` awaits the frames; `waitForFunction` would take the pending promise as truthy.
  await expect
    .poll(
      () =>
        // `'at rest'`, or what was seen instead: a failure says which of the two did not happen.
        page.evaluate(async () => {
          const viewport = document.querySelector<HTMLElement>('.react-flow__renderer .react-flow__viewport');
          const root = document.querySelector<HTMLElement>('.react-flow');
          if (!viewport || !root) return 'no canvas';
          const transform = viewport.style.transform;
          for (let frame = 0; frame < 6; frame += 1) {
            await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
            if (viewport.style.transform !== transform) return `moving: ${transform} -> ${viewport.style.transform}`;
          }
          const zoom = Number(/scale\(([-\d.]+)\)/.exec(transform)?.[1] ?? 1);
          const published = root.style.getPropertyValue('--dc-zoom');
          if (published === String(Math.round(zoom * 20) / 20)) return 'at rest';
          const flags = ['data-depth-moving', 'data-zooming'].filter((name) => root.hasAttribute(name));
          return `--dc-zoom ${published} for ${transform}${flags.length > 0 ? ` (${flags.join(', ')})` : ''}`;
        }),
      { message: 'the camera has come to rest and --dc-zoom has followed it', timeout: 20_000 },
    )
    .toBe('at rest');
}

/**
 * Two rendered frames. Before releasing a synthetic drag: WebKit coalesces pointer moves into the
 * next frame, so a mouse-up sent in the same frame as the last of a burst of moves can land before
 * the shape has caught up — and the drop happens a step or two short of where the pointer is.
 */
export async function nextFrames(page: Page) {
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
}

/**
 * After dropping a shape, before the next click. React Flow drags shapes with d3-drag, which eats
 * the click that ends a drag through a window listener it removes on a zero-delay timer — and
 * Chromium runs input ahead of timers, so a click sent straight after a busy drop (a card folding
 * into a connector) landed while that guard was still up and selected nothing. A timer queued now
 * fires after d3's.
 */
export async function afterDropGuard(page: Page) {
  await page.evaluate(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
}

/**
 * The toolbar's Present button. Its name says what it will play ("Present Checkout" while a flow is
 * chosen, "Present selection"), as the button does, so it is found by its place in the toolbar
 * rather than by one exact name — the Flows panel has "Present <flow>" buttons of its own.
 */
export function presentButton(page: Page): Locator {
  return page.getByRole('group', { name: 'Flows and presenting' }).getByRole('button', { name: /^Present\b/ });
}

/** Opens (or, when it is open, closes) the Flows panel from the toolbar: the last row of Present's menu. */
export async function toggleFlows(page: Page) {
  await page.getByRole('button', { name: 'What to present', exact: true }).click();
  await page.getByRole('menuitem', { name: /^(Show|Hide) flows/ }).click();
}

/**
 * Every value the camera is given while `action` runs and for `ms` after it, in order. Read from
 * the writes themselves (a `MutationObserver` on the viewport's style), not sampled a frame at a
 * time: two moves in one frame are two entries here, and a camera that is animated shows as many.
 * "Lands once" is one entry.
 */
export async function cameraWritesDuring(page: Page, action: () => Promise<unknown>, ms = 900): Promise<string[]> {
  await page.evaluate(() => {
    const viewport = document.querySelector<HTMLElement>('.react-flow__viewport')!;
    const seen: string[] = [];
    let last = viewport.style.transform;
    const observer = new MutationObserver(() => {
      const now = viewport.style.transform;
      if (now !== last) seen.push(now);
      last = now;
    });
    observer.observe(viewport, { attributes: true, attributeFilter: ['style'] });
    (window as unknown as { __cameraWrites: { seen: string[]; stop: () => void } }).__cameraWrites = { seen, stop: () => observer.disconnect() };
  });
  await action();
  await page.waitForTimeout(ms);
  return page.evaluate(() => {
    const watch = (window as unknown as { __cameraWrites: { seen: string[]; stop: () => void } }).__cameraWrites;
    watch.stop();
    return watch.seen;
  });
}

/** A command a right-click menu leaves to its last row: the menu is open, and **More…** lists it. */
export async function fromMore(page: Page, title: string) {
  await page.locator('.dc-context-menu').getByRole('menuitem', { name: /^More…/ }).click();
  await page.keyboard.type(title);
  await page.getByRole('option', { name: new RegExp(`^${title}`) }).first().click();
}

/** **Check this diagram** in ⌘K, where what the drawing says is counted. */
async function checksRow(page: Page) {
  await page.keyboard.press('ControlOrMeta+k');
  await expect(page.getByRole('dialog', { name: 'Commands' })).toBeVisible();
  await page.keyboard.type('Check this diagram');
  return page.getByRole('option', { name: /^Check this diagram/ }).first();
}

export async function expectFindings(page: Page, said: string) {
  await expect(await checksRow(page)).toContainText(said);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Commands' })).toBeHidden();
}

export async function openChecks(page: Page) {
  await (await checksRow(page)).click();
  await expect(page.getByRole('complementary', { name: 'Checks' })).toBeVisible();
}
