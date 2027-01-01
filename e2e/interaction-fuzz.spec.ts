import { expect, test, type Page } from '@playwright/test';
import { frames, nestedScene, pullFromHandle } from './nested';

/**
 * Seeded, randomized canvas interaction over nested boundaries, with real pointer and keyboard
 * input, checked after every step against what must always hold:
 *
 * - the document is well formed (every connector ends on a shape that exists, every `parentId`
 *   names a boundary that exists, no boundary is inside itself, every number is finite);
 * - no gesture is left half open (no connection in flight, no `interactionActive`, nothing armed);
 * - every shape React Flow holds has its handles measured, so each one can start a connector;
 * - and, every few steps, a handle on a shape picked at random really does start one.
 *
 * One more run also collapses boundaries and opens them again as it goes. What is inside a collapsed one must
 * be off the canvas and out of the selection, and its card must answer as any shape does.
 *
 * A failure prints its seed and the steps taken, in order: `FUZZ_SEED=<n>` runs it again (several,
 * comma-separated, for a sweep), `FUZZ_STEPS` lengthens a run for a soak, and `FUZZ_LOG=1` prints
 * the steps of a run that passed. `FUZZ_EXTRA=<shapes>` and `FUZZ_THROTTLE=<rate>` make the diagram
 * larger and the machine slower.
 */

const SEEDS = process.env.FUZZ_SEED ? process.env.FUZZ_SEED.split(',').map(Number) : [11, 23, 47];
const RUNS = [
  ...SEEDS.map((seed) => ({ seed, collapsing: false })),
  ...(process.env.FUZZ_SEED ? SEEDS : [11]).map((seed) => ({ seed, collapsing: true })),
];
const STEPS = Number(process.env.FUZZ_STEPS ?? 70);
const DEPTH = Number(process.env.FUZZ_DEPTH ?? 5);
/** More shapes and connectors under the same boundaries, for a run on a diagram of some size. */
const EXTRA = Number(process.env.FUZZ_EXTRA ?? 0);
/** Chromium only: the CPU slowed this many times, which widens every window a race needs. */
const THROTTLE = Number(process.env.FUZZ_THROTTLE ?? 1);

/** A line on the run's output, for `FUZZ_LOG`. */
function say(line: string) {
  process.stdout.write(`${line}\n`);
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** As much of the document as is judged here. */
interface DocNode { id: string; type: string; parentId?: string; x: number; y: number; width: number; height: number; z: number }
interface DocEdge { id: string; source: string; target: string }

interface Seen {
  nodes: { id: string; type: string; collapsed: boolean; parentId?: string; x: number; y: number; width: number; height: number; onTop: boolean }[];
  edges: number;
  problems: string[];
}

/** The document, where each shape is on screen, and everything that should never be true. */
async function look(page: Page): Promise<Seen> {
  return page.evaluate(async () => {
    const [{ useEditorStore }, { useUiStore }, { drawnNodes }] = await Promise.all([
      import('/src/store/editorStore.ts'),
      import('/src/store/uiStore.ts'),
      import('/src/store/drawn.ts'),
    ]);
    const problems: string[] = [];
    const editor = useEditorStore.getState() as { document: { nodes: DocNode[]; edges: DocEdge[] }; selection: { nodes: string[] } };
    const doc = editor.document;
    const byId = new Map(doc.nodes.map((node) => [node.id, node]));
    if (byId.size !== doc.nodes.length) problems.push('duplicate node ids');
    for (const node of doc.nodes) {
      for (const key of ['x', 'y', 'width', 'height', 'z'] as const) {
        if (!Number.isFinite(node[key])) problems.push(`${node.id}.${key} is ${node[key]}`);
      }
      if (node.parentId !== undefined) {
        const parent = byId.get(node.parentId);
        if (!parent) problems.push(`${node.id} is inside ${node.parentId}, which is gone`);
        else if (parent.type !== 'group') problems.push(`${node.id} is inside ${parent.id}, a ${parent.type}`);
      }
      const seen = new Set<string>([node.id]);
      for (let at = node.parentId; at !== undefined; at = byId.get(at)?.parentId) {
        if (seen.has(at)) { problems.push(`${node.id} is inside itself`); break; }
        seen.add(at);
      }
    }
    for (const edge of doc.edges) {
      if (!byId.has(edge.source)) problems.push(`connector ${edge.id} starts at ${edge.source}, which is gone`);
      if (!byId.has(edge.target)) problems.push(`connector ${edge.id} ends at ${edge.target}, which is gone`);
    }
    for (const id of editor.selection.nodes) if (!byId.has(id)) problems.push(`selection holds ${id}, which is gone`);
    // What is inside a collapsed boundary is in the document and nowhere else.
    const shown = drawnNodes(useEditorStore.getState()) as (DocNode & { folded?: unknown })[];
    const onCanvas = new Set(shown.map((node) => node.id));
    for (const node of doc.nodes) {
      if (onCanvas.has(node.id)) continue;
      if (document.querySelector(`.react-flow__node[data-id="${node.id}"]`)) problems.push(`${node.id} is inside a collapsed boundary, and still drawn`);
      if (editor.selection.nodes.includes(node.id)) problems.push(`selection holds ${node.id}, which is inside a collapsed boundary`);
    }

    const ui = useUiStore.getState();
    if (ui.interactionActive) problems.push('interactionActive is still set');
    if (ui.dragCapsule) problems.push('a drag capsule is still up');
    if (ui.attachArmedTarget) problems.push('an attach target is still armed');
    if (ui.fanInSources) problems.push('fan-in sources are still held');
    if (ui.spliceDrag) problems.push('spliceDrag is still set');
    if (document.querySelector('[data-connecting]')) problems.push('data-connecting is still on the canvas');
    if (document.querySelector('[data-connect-from]')) problems.push('data-connect-from is still on a shape');
    if (document.querySelector('[data-connect-over]')) problems.push('data-connect-over is still on a shape or a connector');
    if (document.querySelector('[data-connect-cancelled]')) problems.push('data-connect-cancelled is still on the canvas');

    // React Flow's own copy of each shape: reached through its context, which nothing exports.
    const root = document.querySelector('.react-flow') as unknown as Record<string, unknown> | null;
    const key = root ? Object.keys(root).find((name) => name.startsWith('__reactFiber$')) : undefined;
    type Fiber = { return?: Fiber; memoizedProps?: { value?: unknown } };
    type Stores = Record<string, { getState: () => Record<string, unknown> }>;
    let stores: Stores | undefined;
    for (let fiber = key ? (root![key] as Fiber | undefined) : undefined; fiber; fiber = fiber.return) {
      const value = fiber.memoizedProps?.value;
      if (value && typeof value === 'object' && 'nodesStore' in value) { stores = value as Stores; break; }
    }
    if (!stores) problems.push('React Flow store not found');
    else {
      const lookup = stores.nodesStore!.getState().nodeLookup as Map<string, { internals: { handleBounds?: { source?: { id: string }[] | null } } }>;
      for (const node of shown) {
        const held = lookup.get(node.id);
        if (!held) { problems.push(`${node.id} is not on the canvas`); continue; }
        const measured = held.internals.handleBounds?.source?.length ?? 0;
        const drawn = document.querySelectorAll(`.react-flow__node[data-id="${node.id}"] .dc-handle`).length;
        if (measured !== drawn || drawn === 0) problems.push(`${node.id}: ${measured} handles measured, ${drawn} drawn`);
      }
      if ((stores.connectionStore!.getState().connection as { inProgress: boolean }).inProgress) problems.push('a connection is still in progress');
    }

    const nodes = shown.map((node) => {
      const el = document.querySelector(`.react-flow__node[data-id="${node.id}"]`);
      const r = el?.getBoundingClientRect() ?? new DOMRect();
      const collapsed = node.folded !== undefined;
      // A boundary is taken by its title row; a shape, and a boundary drawn as one, by its middle.
      const open = node.type === 'group' && !collapsed;
      const px = open ? r.left + Math.min(70, r.width / 2) : r.left + r.width / 2;
      const py = open ? r.top + 9 : r.top + r.height / 2;
      const top = document.elementFromPoint(px, py);
      return {
        id: node.id, type: node.type, collapsed, parentId: node.parentId,
        x: r.left, y: r.top, width: r.width, height: r.height,
        onTop: Boolean(top && el && el.contains(top)),
      };
    });
    return { nodes, edges: doc.edges.length, problems };
  });
}

/** A boundary with its inside on the canvas: anything else is one shape. */
const isOpenBoundary = (node: Seen['nodes'][number]) => node.type === 'group' && !node.collapsed;

/** Where a node is taken hold of: a boundary by its title row, a shape by its middle. */
function grip(node: Seen['nodes'][number]) {
  return isOpenBoundary(node)
    ? { x: node.x + Math.min(70, node.width / 2), y: node.y + 9 }
    : { x: node.x + node.width / 2, y: node.y + node.height / 2 };
}

for (const { seed, collapsing } of RUNS) {
  test(`random editing over nested boundaries${collapsing ? ', collapsed and opened,' : ''} leaves nothing broken (seed ${seed})`, async ({ page, browserName }) => {
    test.setTimeout((120_000 + STEPS * 4_000) * Math.max(1, THROTTLE));
    const rand = mulberry32(seed);
    const pick = <T,>(items: readonly T[]): T => items[Math.floor(rand() * items.length)]!;
    const between = (low: number, high: number) => low + rand() * (high - low);
    const steps: string[] = [];
    if (process.env.FUZZ_LOG === 'live') {
      // Said as each step starts, so a step that never returns is the last line printed.
      steps.push = (...items: string[]) => {
        for (const item of items) say(`> ${item}`);
        return Array.prototype.push.apply(steps, items);
      };
    }

    // An exception in a handler stops that gesture and nothing else, so it shows as a shape that
    // no longer answers: every one is a failure here, whatever it broke.
    const thrown: string[] = [];
    page.on('pageerror', (error) => thrown.push(`${error.message}\n${error.stack ?? ''}`));
    page.on('console', (message) => {
      if (message.type() === 'error') thrown.push(message.text());
    });

    // Nothing here waits on the app for long: a step that cannot be taken is a finding, not a stall.
    page.setDefaultTimeout(10_000);
    await page.setViewportSize({ width: 1600, height: 1000 });
    await page.goto('/');
    await page.setInputFiles('input[type="file"]', {
      name: 'fuzz.draftcanvas', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(nestedScene(DEPTH, EXTRA))),
    });
    await page.waitForSelector('.dc-editor');
    await expect(page.locator('.dc-node')).toHaveCount(DEPTH * 3 + 3 + EXTRA, { timeout: 60_000 });
    if (THROTTLE > 1 && browserName === 'chromium') {
      const session = await page.context().newCDPSession(page);
      await session.send('Emulation.setCPUThrottlingRate', { rate: THROTTLE });
    }
    await frames(page, 3);

    const fail = (what: string) => {
      throw new Error(`${what}\nseed ${seed}, after ${steps.length} steps:\n  ${steps.join('\n  ')}`);
    };
    /** Nothing is judged until the canvas has drawn what the last step did. */
    const settled = async () => {
      let seen = await look(page);
      for (let i = 0; i < 12 && seen.problems.length > 0; i += 1) {
        await frames(page, 2);
        seen = await look(page);
      }
      return seen;
    };
    const closeAnythingOpen = async () => {
      // A menu, a picker, a name being typed: each step starts from the plain canvas.
      for (let i = 0; i < 3; i += 1) {
        const open = await page.locator('.dc-context-menu, .dc-quick-connect, .dc-node-editor, [role="dialog"]').count();
        if (open === 0) break;
        await page.keyboard.press('Escape');
        await frames(page, 2);
      }
    };

    const pane = (await page.locator('.react-flow__pane').boundingBox())!;
    const inPane = (p: { x: number; y: number }) => p.x > pane.x + 90 && p.x < pane.x + pane.width - 90 && p.y > pane.y + 90 && p.y < pane.y + pane.height - 130;

    let stepStarted = Date.now();
    for (let step = 0; step < STEPS; step += 1) {
      const seen = await settled();
      if (process.env.FUZZ_LOG === 'live' && steps.length > 0) {
        say(`${step} ${steps[steps.length - 1]}: ${Date.now() - stepStarted} ms, ${seen.nodes.length} shapes, ${seen.edges} connectors`);
      }
      stepStarted = Date.now();
      if (thrown.length > 0) fail(`Threw: ${thrown.join('\n')}`);
      if (seen.problems.length > 0) fail(`Left broken: ${seen.problems.join('; ')}`);
      const reachable = seen.nodes.filter((node) => node.onTop && inPane(grip(node)));
      const shapes = reachable.filter((node) => !isOpenBoundary(node));
      const boundaries = reachable.filter((node) => node.type === 'group');
      // Drawn first and only in the run that uses it, so the others take the steps they always took.
      const fold = collapsing && boundaries.length >= 1 && rand() < 0.22;
      const roll = rand();

      if (fold) {
        const node = pick(boundaries);
        const at = grip(node);
        // The button is there while the pointer is over the boundary.
        await page.mouse.move(at.x, at.y);
        await frames(page, 1);
        const button = await page.evaluate((id) => {
          const el = document.querySelector(`.react-flow__node[data-id="${id}"] .dc-fold-toggle`);
          const r = el?.getBoundingClientRect();
          const middle = r && { x: r.left + r.width / 2, y: r.top + r.height / 2 };
          return middle && el!.contains(document.elementFromPoint(middle.x, middle.y)) ? middle : null;
        }, node.id);
        const verb = node.collapsed ? 'Expand' : 'Collapse';
        steps.push(`${verb.toLowerCase()} ${node.id}${button ? '' : ' from its menu'}`);
        if (button) await page.mouse.click(button.x, button.y);
        else {
          // The end of a wide one's title is off the screen: the menu has it wherever the boundary is taken.
          await page.mouse.click(at.x, at.y, { button: 'right' });
          await frames(page, 2);
          // None for a boundary with nothing left in it.
          const item = page.locator('.dc-context-menu').getByRole('menuitem', { name: verb, exact: true });
          if ((await item.count()) === 1) await item.click();
        }
      } else if (roll < 0.16 && shapes.length >= 2) {
        // Draw a connector, and insist the handle answers.
        const from = pick(shapes);
        const to = pick(shapes.filter((node) => node.id !== from.id));
        steps.push(`connect ${from.id} -> ${to.id}`);
        const pulled = await pullFromHandle(page, from.id);
        if (pulled.outcome === 'dead') fail(`The handle on ${from.id} did not start a connector: the press landed on ${pulled.took}`);
        if (pulled.outcome === 'started') {
          const end = grip(to);
          await page.mouse.move(end.x, end.y, { steps: 6 });
          await frames(page, 1);
        }
        await page.mouse.up();
      } else if (roll < 0.24 && shapes.length >= 1) {
        const from = pick(shapes);
        const how = pick(['escape', 'blur', 'empty'] as const);
        steps.push(`connect from ${from.id}, then ${how}`);
        const pulled = await pullFromHandle(page, from.id);
        if (pulled.outcome === 'dead') fail(`The handle on ${from.id} did not start a connector: the press landed on ${pulled.took}`);
        if (how === 'escape') await page.keyboard.press('Escape');
        if (how === 'blur') await page.evaluate(() => window.dispatchEvent(new Event('blur')));
        await page.mouse.up();
        await frames(page, 2);
        await closeAnythingOpen();
      } else if (roll < 0.42 && reachable.length >= 1) {
        const node = pick(reachable);
        const from = grip(node);
        const to = { x: from.x + between(-260, 260), y: from.y + between(-200, 200) };
        const how = rand() < 0.2 ? 'escape' : 'drop';
        steps.push(`drag ${node.id} by ${Math.round(to.x - from.x)},${Math.round(to.y - from.y)} (${how})`);
        await page.mouse.move(from.x, from.y);
        await page.mouse.down();
        await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
        await page.mouse.move(to.x, to.y, { steps: 4 });
        if (how === 'escape') await page.keyboard.press('Escape');
        await page.mouse.up();
      } else if (roll < 0.52 && reachable.length >= 1) {
        const node = pick(reachable);
        const at = grip(node);
        const extend = rand() < 0.35;
        steps.push(`${extend ? 'shift-click' : 'click'} ${node.id}`);
        if (extend) await page.keyboard.down('Shift');
        await page.mouse.click(at.x, at.y);
        if (extend) await page.keyboard.up('Shift');
      } else if (roll < 0.6) {
        const times = 1 + Math.floor(rand() * 3);
        steps.push(`undo x${times}`);
        for (let i = 0; i < times; i += 1) await page.keyboard.press('ControlOrMeta+z');
      } else if (roll < 0.66) {
        const times = 1 + Math.floor(rand() * 3);
        steps.push(`redo x${times}`);
        for (let i = 0; i < times; i += 1) await page.keyboard.press('ControlOrMeta+Shift+z');
      } else if (roll < 0.72) {
        const key = pick(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'] as const);
        const all = rand() < 0.4;
        steps.push(`${all ? 'select all, ' : ''}nudge ${key}`);
        if (all) await page.keyboard.press('ControlOrMeta+a');
        for (let i = 0; i < 3; i += 1) await page.keyboard.press(key);
      } else if (roll < 0.78) {
        const zoomIn = rand() < 0.5;
        steps.push(`zoom ${zoomIn ? 'in' : 'out'}`);
        await page.mouse.move(pane.x + pane.width / 2, pane.y + pane.height / 2);
        await page.keyboard.down('Control');
        await page.mouse.wheel(0, zoomIn ? -120 : 120);
        await page.keyboard.up('Control');
      } else if (roll < 0.84) {
        const dx = Math.round(between(-200, 200));
        const dy = Math.round(between(-150, 150));
        steps.push(`pan ${dx},${dy}`);
        await page.mouse.move(pane.x + pane.width / 2, pane.y + pane.height / 2);
        await page.mouse.wheel(dx, dy);
      } else if (roll < 0.89 && boundaries.length >= 1) {
        // Resize a selected boundary by its corner.
        const node = pick(boundaries);
        steps.push(`resize ${node.id}`);
        const at = grip(node);
        await page.mouse.click(at.x, at.y);
        await frames(page, 2);
        // No handle is no failure: a click on a boundary already selected with others keeps them all.
        const handle = page.locator(`.react-flow__node[data-id="${node.id}"] .dc-resize-handle.bottom.right`);
        const corner = (await handle.count()) === 1 ? await handle.boundingBox() : null;
        if (!corner && process.env.FUZZ_LOG) {
          const why = await page.evaluate(async ([x, y]) => {
            const { useEditorStore } = await import('/src/store/editorStore.ts');
            const top = document.elementFromPoint(x!, y!);
            return `selection=${JSON.stringify(useEditorStore.getState().selection)} top=${top?.className?.toString().slice(0, 60)}@${top?.closest('.react-flow__node')?.getAttribute('data-id')}`;
          }, [at.x, at.y] as const);
          say(`  no resize handle on ${node.id}: ${why}`);
        }
        if (corner && inPane({ x: corner.x, y: corner.y })) {
          const cx = corner.x + corner.width / 2;
          const cy = corner.y + corner.height / 2;
          await page.mouse.move(cx, cy);
          await page.mouse.down();
          await page.mouse.move(cx + between(-80, 80), cy + between(-60, 60), { steps: 5 });
          await page.mouse.up();
        }
      } else if (roll < 0.93 && shapes.length >= 3) {
        const node = pick(shapes);
        const at = grip(node);
        steps.push(`delete ${node.id}`);
        await page.mouse.click(at.x, at.y);
        await page.keyboard.press('Backspace');
      } else if (roll < 0.97 && reachable.length >= 1) {
        const node = pick(reachable);
        const at = grip(node);
        steps.push(`duplicate ${node.id}`);
        await page.mouse.click(at.x, at.y);
        await page.keyboard.press('ControlOrMeta+d');
      } else {
        // A marquee across open canvas in the pane's corner.
        steps.push('marquee');
        await page.mouse.move(pane.x + 100, pane.y + pane.height - 140);
        await page.mouse.down();
        await page.mouse.move(pane.x + between(300, 900), pane.y + between(200, 600), { steps: 5 });
        await page.mouse.up();
      }
      // A hand is never quite still. A release the page did not see (it happens: over another
      // window, or under a loaded Firefox) is noticed at the next move with no button down, which
      // is the app's own way out of a gesture nobody is holding (`lost-release.spec.ts`).
      const rest = { x: pane.x + pane.width - 40, y: pane.y + pane.height / 2 };
      await page.mouse.move(rest.x, rest.y);
      await page.mouse.move(rest.x + 1, rest.y + 1);
      await frames(page, 2);
      await closeAnythingOpen();
    }

    const last = await settled();
    if (thrown.length > 0) fail(`Threw: ${thrown.join('\n')}`);
    if (last.problems.length > 0) fail(`Left broken: ${last.problems.join('; ')}`);
    if (process.env.FUZZ_LOG) say(`seed ${seed}: ${last.nodes.length} shapes, ${last.edges} connectors\n  ${steps.join('\n  ')}`);
    // And at the end every shape that can be reached still starts a connector.
    for (const node of last.nodes.filter((candidate) => !isOpenBoundary(candidate) && candidate.onTop && inPane(grip(candidate))).slice(0, 8)) {
      steps.push(`final pull from ${node.id}`);
      const pulled = await pullFromHandle(page, node.id);
      await page.keyboard.press('Escape');
      await page.mouse.up();
      await frames(page, 2);
      if (pulled.outcome === 'dead') fail(`The handle on ${node.id} did not start a connector: the press landed on ${pulled.took}`);
    }
  });
}
