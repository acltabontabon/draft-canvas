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


/**
 * Presses one of `id`'s handles and pulls a line out of it. Answers whether a connection started:
 * the one thing a dead handle cannot do. Leaves the button down, the line in flight.
 */
export async function pullFromHandle(page: Page, id: string): Promise<'started' | 'dead' | 'unreachable'> {
  const wrapper = page.locator(`.react-flow__node[data-id="${id}"]`);
  await page.mouse.move(2, 2);
  const box = await wrapper.boundingBox();
  if (!box) return 'unreachable';
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  // Revealed by the hover, as a transition: wait for one that can be hit.
  const target = await wrapper.evaluate(async (el) => {
    for (let i = 0; i < 30; i += 1) {
      for (const side of ['right@1', 'bottom@1', 'left@1', 'top@1']) {
        const handle = el.querySelector(`.dc-handle[data-handleid="${side}"]`);
        if (!handle) continue;
        const r = handle.getBoundingClientRect();
        const x = r.left + r.width / 2;
        const y = r.top + r.height / 2;
        if (x < 4 || y < 4 || x > innerWidth - 4 || y > innerHeight - 4) continue;
        if (document.elementFromPoint(x, y) === handle) return { x, y, side };
      }
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    }
    return null;
  });
  if (!target) return 'unreachable';
  const out = { 'right@1': [1, 0], 'bottom@1': [0, 1], 'left@1': [-1, 0], 'top@1': [0, -1] }[target.side]!;
  await page.mouse.move(target.x, target.y);
  await page.mouse.down();
  await page.mouse.move(target.x + out[0]! * 14, target.y + out[1]! * 14, { steps: 3 });
  await page.mouse.move(target.x + out[0]! * 30, target.y + out[1]! * 30, { steps: 3 });
  await frames(page, 1);
  const started = await page.evaluate(() => document.querySelector('[data-connecting]') !== null);
  return started ? 'started' : 'dead';
}
