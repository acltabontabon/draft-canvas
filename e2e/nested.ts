import type { Page } from '@playwright/test';

/**
 * Boundaries inside boundaries, and what the specs about them share: the scene, a wait for the
 * canvas to draw, and the one press that tells a live handle from a dead one.
 */

/** `depth` boundaries one inside the next, two shapes in each, and three shapes outside them all. */
export function nestedScene(depth: number, extra = 0) {
  const nodes: Record<string, unknown>[] = [];
  const edges: Record<string, unknown>[] = [];
  let parent: string | undefined;
  for (let level = 0; level < depth; level += 1) {
    const inset = level * 150;
    const id = `b${level}`;
    nodes.push({
      id, type: 'group', x: inset, y: inset * 0.6, width: 2600 - inset * 2, height: 1500 - inset * 1.2, z: 0,
      text: `Boundary ${level}`, boundaryPreset: 'boundary', ...(parent ? { parentId: parent } : {}),
    });
    // In the band this level keeps to itself: above the next boundary in.
    nodes.push({ id: `s${level}a`, type: 'service', x: inset + 330, y: inset * 0.6 + 14, width: 170, height: 64, z: 0, text: `Service ${level}a`, parentId: id });
    nodes.push({ id: `s${level}b`, type: level % 2 ? 'database' : 'queue', x: inset + 620, y: inset * 0.6 + 14, width: 170, height: 64, z: 0, text: `Store ${level}b`, parentId: id });
    parent = id;
  }
  // The rest of a larger diagram: rows below the nest, each shape inside the outermost boundary.
  const columns = 14;
  for (let i = 0; i < extra; i += 1) {
    nodes.push({
      id: `x${i}`, type: i % 4 === 0 ? 'database' : 'service', x: 40 + (i % columns) * 180, y: 1560 + Math.floor(i / columns) * 110,
      width: 150, height: 60, z: 0, text: `Part ${i}`,
    });
    if (i > 0) edges.push({ id: `x${i}`, source: `x${i - 1}`, target: `x${i}`, directed: true, routing: 'smoothstep' });
    if (i >= columns) edges.push({ id: `y${i}`, source: `x${i - columns}`, target: `x${i}`, directed: true, routing: 'smoothstep' });
  }
  nodes.push({ id: 'o1', type: 'actor', x: -320, y: 100, width: 120, height: 120, z: 0, text: 'Shopper' });
  nodes.push({ id: 'o2', type: 'service', x: -340, y: 420, width: 170, height: 64, z: 0, text: 'Storefront' });
  nodes.push({ id: 'o3', type: 'service', x: -340, y: 700, width: 170, height: 64, z: 0, text: 'Payments' });
  edges.push({ id: 'e0', source: 'o1', target: 'o2', directed: true, routing: 'smoothstep' });
  edges.push({ id: 'e1', source: 'o2', target: 's0a', directed: true, routing: 'smoothstep' });
  edges.push({ id: 'e2', source: 's0a', target: `s${depth - 1}a`, directed: true, routing: 'smoothstep' });
  return {
    format: 'draft-canvas', version: 1,
    metadata: { id: 'fuzz', title: 'Fuzz', createdAt: 1, updatedAt: 2 },
    nodes, edges, viewport: { x: 260, y: 60, zoom: 0.5 }, settings: { grid: 'dots' },
  };
}

/** Lets the canvas draw: `count` animation frames. */
export async function frames(page: Page, count = 2) {
  await page.evaluate(async (n) => {
    for (let i = 0; i < n; i += 1) await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }, count);
}


/** What a pull on a handle came to, and what the press landed on when it started nothing. */
export interface Pull {
  outcome: 'started' | 'dead' | 'unreachable';
  /** The element that took the press, for a failure to name. */
  took?: string;
}

/**
 * Presses one of `id`'s handles and pulls a line out of it. Answers whether a connection started:
 * the one thing a dead handle cannot do. Leaves the button down, the line in flight.
 *
 * `unreachable` is a handle that cannot be pressed for a reason the canvas intends: off screen, or
 * under the app's own chrome (a selected shape's toolbar opens over a handle or two, a moment after
 * the selection). `dead` is every other press that started nothing, with what it landed on.
 */
export async function pullFromHandle(page: Page, id: string): Promise<Pull> {
  const first = await pullOnce(page, id);
  // A press that reached the handle, or a connector's words or end lying across it, and started
  // nothing is the defect itself. One that landed anywhere else (the line of a connector beside it
  // too) missed a handle that had been on top a moment before: the shape was still easing into place
  // (an undo, a duplicate arriving) or was drawn again under the pointer. Let go, let the canvas come
  // to rest, and reach for it once more; a second miss is a finding whatever it landed on.
  const landed = first.took?.split(' | ')[0] ?? '';
  if (first.outcome !== 'dead' || landed.startsWith('handle:') || /dc-edge-(?!hit)/.test(landed)) return first;
  await page.mouse.up();
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== 'running' || animation.effect?.getComputedTiming().iterations === Infinity));
  await frames(page, 2);
  const again = await pullOnce(page, id);
  return again.outcome === 'dead' ? { ...again, took: `${again.took} (and, a moment before, on ${first.took})` } : again;
}

async function pullOnce(page: Page, id: string): Promise<Pull> {
  const wrapper = page.locator(`.react-flow__node[data-id="${id}"]`);
  // What answers to a press is resized for a new zoom a moment after it (`useZoomVariable`): a dot found
  // before then was under the wider click band of the arrow beside it by the time it was pressed.
  await page.waitForFunction(() => !document.querySelector('.react-flow[data-zooming]'));
  await frames(page, 1);
  await page.mouse.move(2, 2);
  const box = await wrapper.boundingBox();
  if (!box) return { outcome: 'unreachable' };
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  // Revealed by the hover, as a transition: wait for one that can be hit.
  const target = await wrapper.evaluate(async (el) => {
    for (let i = 0; i < 30; i += 1) {
      for (const side of ['right@1', 'bottom@1', 'left@1', 'top@1']) {
        const handle = el.querySelector(`.dc-handle[data-handleid="${side}"]`);
        if (!handle) continue;
        const r = handle.getBoundingClientRect();
        // A pointer stands on a whole pixel, and Playwright takes a Firefox one down to it: asked
        // about 832.8 and pressed at 832, a dot two pixels wide was found and its shape was pressed.
        // Away from the shape, which is the way a dot's hit ring reaches (`.dc-handle::before`).
        const x = (side === 'right@1' ? Math.ceil : Math.floor)(r.left + r.width / 2);
        const y = (side === 'bottom@1' ? Math.ceil : Math.floor)(r.top + r.height / 2);
        if (x < 4 || y < 4 || x > innerWidth - 4 || y > innerHeight - 4) continue;
        // At rest, not only there: one on its way out still answers, and is gone once it is reached.
        if (document.elementFromPoint(x, y) === handle && handle.getAnimations().length === 0) return { x, y, side };
      }
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    }
    return null;
  });
  if (!target) return { outcome: 'unreachable' };
  const out = { 'right@1': [1, 0], 'bottom@1': [0, 1], 'left@1': [-1, 0], 'top@1': [0, -1] }[target.side]!;
  await page.mouse.move(target.x, target.y);
  await page.evaluate(async ([nodeId, side, x, y]) => {
    const seen = window as unknown as { pressTook?: string; pressOver?: string };
    seen.pressTook = undefined;
    // A person presses the dot they see under the pointer: it has a few frames to be drawn there. What
    // is there then is pressed all the same, and said, which is not always what was there before.
    const handle = document.querySelector(`.react-flow__node[data-id="${nodeId}"] .dc-handle[data-handleid="${side}"]`);
    for (let i = 0; i < 10 && document.elementFromPoint(x, y) !== handle; i += 1) await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    const over = document.elementFromPoint(x, y);
    const zoom = new DOMMatrix(getComputedStyle(document.querySelector('.react-flow__viewport')!).transform).a;
    seen.pressOver = `${over?.getAttribute('data-handleid') ?? String(over?.getAttribute('class')).slice(0, 60)}, shape ${over?.closest('.react-flow__node')?.matches(':hover') ? '' : 'not '}hovered, zoom ${zoom.toFixed(3)}`;
    document.addEventListener(
      'pointerdown',
      (event) => {
        const on = event.target as Element;
        const chrome = on.closest('[class*="dc-popover"], .dc-element-inspector, .dc-edge-inspector, .dc-context-menu, .dc-tooltip, .dc-toast, .react-flow__panel');
        // Where the page says it was, and whether the shape had taken hold of the pointer: a press in
        // Firefox on CI has gone to a shape whose dot was on top at the very pixel, unexplained so far.
        const press = event as PointerEvent;
        const under = document.elementFromPoint(press.clientX, press.clientY);
        const holder = [...document.querySelectorAll('.react-flow__node, .react-flow__node *')].find((el) => el.hasPointerCapture(press.pointerId));
        const facts = ` | at ${press.clientX},${press.clientY} over ${under?.getAttribute('data-handleid') ?? under?.getAttribute('class')}${holder ? `, held by ${holder.getAttribute('class')}` : ''}`;
        const owner = on.closest('.react-flow__node')?.getAttribute('data-id') ?? on.closest('[data-edge-overlay]')?.getAttribute('data-edge-overlay');
        seen.pressTook = `${chrome ? 'chrome:' : ''}${on.classList.contains('dc-handle') ? 'handle:' : ''}${String(on.getAttribute('class') ?? on.tagName).slice(0, 60)}${owner ? ` of ${owner}` : ''}${facts}`;
      },
      { capture: true, once: true },
    );
  }, [id, target.side, target.x, target.y] as const);
  await page.mouse.down();
  await page.mouse.move(target.x + out[0]! * 14, target.y + out[1]! * 14, { steps: 3 });
  await page.mouse.move(target.x + out[0]! * 30, target.y + out[1]! * 30, { steps: 3 });
  await frames(page, 1);
  const { started, took } = await page.evaluate(
    ([nodeId, side, x, y]) => {
      const started = document.querySelector('[data-connecting]') !== null;
      let took = (window as unknown as { pressTook?: string }).pressTook;
      if (!started) {
        // How the shape and its handle stood, for a failure to say why the press missed.
        const node = document.querySelector(`.react-flow__node[data-id="${nodeId}"]`);
        const handle = node?.querySelector(`.dc-handle[data-handleid="${side}"]`);
        const at = handle?.getBoundingClientRect();
        const style = handle ? getComputedStyle(handle) : null;
        const body = node?.querySelector('.dc-node');
        took += ` | handle now at ${at ? `${Math.round(at.left + at.width / 2)},${Math.round(at.top + at.height / 2)}` : 'gone'}, pressed ${Math.round(x as number)},${Math.round(y as number)}`;
        took += `, ${style?.visibility}/${style?.opacity}, shape hovered=${node?.matches(':hover')}, moving=${node?.getAnimations({ subtree: false }).length ?? 0}`;
        took += `, shape ${body?.getAttributeNames().filter((name) => name.startsWith('data-')).map((name) => `${name}=${body.getAttribute(name)}`).join(' ')}`;
        took += `, just before the press ${(window as unknown as { pressOver?: string }).pressOver}`;
        took += `, editor ${document.querySelector('.dc-editor')?.getAttributeNames().filter((name) => name.startsWith('data-')).join(' ')}`;
      }
      return { started, took };
    },
    [id, target.side, target.x, target.y] as const,
  );
  if (started) return { outcome: 'started' };
  return { outcome: took?.startsWith('chrome:') ? 'unreachable' : 'dead', took };
}
