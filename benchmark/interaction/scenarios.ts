/**
 * The gestures the interaction benchmark performs — every one driven with real mouse and keyboard
 * events through Playwright (synthetic events dispatched from inside the page do not drive React
 * Flow), paced at one pointer event per animation frame, which is what a 60 Hz person produces.
 *
 * A scenario has two halves. `prepare` picks its targets from what is actually on screen and puts
 * the app in the state the gesture starts from; it is never measured. `run` is only the gesture.
 * Recording, the settle tail after it and the aggregation live in `run.ts`, so the same fixture
 * and viewport always yield the same gesture and the same window of measurement.
 */

import type { Page } from '@playwright/test';
import { chooseFlowOnce, enterPresentation, exitPresentation, measurePresent, presentationAtRest, stepCount } from './presenting';
import { nextFrame, settle } from './recorder';
import { distribution } from './stats';

export interface ScenarioContext {
  page: Page;
  /** The canvas's own box in page coordinates — gestures stay inside it, clear of toolbars. */
  area: { x: number; y: number; width: number; height: number };
  /** Ids of the free-floating notes the fixture places on open canvas. */
  looseNoteIds: string[];
  depthOwnerId?: string;
  /** Two readings of the fixture's connected source, as snapshot files: the review scenarios import them. */
  living?: { reviewed: string; current: string };
}

export type Notes = Record<string, number | string>;

export interface Point {
  x: number;
  y: number;
}

export interface Scenario {
  id: string;
  title: string;
  /** How long to keep watching after the gesture: autosave is debounced 700 ms, so commit and
   *  viewport-save work lands here rather than inside the gesture. */
  tailMs: number;
  /** Unmeasured. Whatever it returns is handed to `run`. */
  prepare?(context: ScenarioContext): Promise<Prepared>;
  /** Measured: only the gesture. */
  run(context: ScenarioContext, prepared: Prepared): Promise<Notes>;
  /** Unmeasured. Puts the document back so the next iteration starts from the same place. */
  restore?(context: ScenarioContext): Promise<void>;
}

/** Prepared state is scenario-private; each scenario reads back exactly what it put in. */
export type Prepared = Record<string, unknown>;

interface Box {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

const centre = (box: Box): Point => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
const centreOf = (area: ScenarioContext['area']): Point => ({ x: area.x + area.width / 2, y: area.y + area.height / 2 });

/** Every node whose centre is currently inside `area`, with its box in page coordinates. */
async function visibleNodes(page: Page, area: ScenarioContext['area']): Promise<Box[]> {
  return (await page.evaluate(
    `(() => {
      const area = ${JSON.stringify(area)};
      const out = [];
      for (const wrapper of document.querySelectorAll('.react-flow__node')) {
        const inner = wrapper.querySelector('.dc-node');
        if (!inner) continue;
        const r = wrapper.getBoundingClientRect();
        if (r.width < 8 || r.height < 8) continue;
        const cx = r.x + r.width / 2;
        const cy = r.y + r.height / 2;
        if (cx < area.x || cx > area.x + area.width || cy < area.y || cy > area.y + area.height) continue;
        out.push({ id: wrapper.getAttribute('data-id') || '', type: inner.getAttribute('data-type') || '',
                   x: r.x, y: r.y, width: r.width, height: r.height });
      }
      return out;
    })()`,
  )) as Box[];
}

function nearestTo(boxes: readonly Box[], point: Point): Box | undefined {
  let best: Box | undefined;
  let bestDistance = Infinity;
  for (const box of boxes) {
    const c = centre(box);
    const distance = Math.hypot(c.x - point.x, c.y - point.y);
    if (distance < bestDistance) {
      best = box;
      bestDistance = distance;
    }
  }
  return best;
}

/** Moves the pointer from `from` to `to` in `steps` frame-paced steps. */
async function glide(page: Page, from: Point, to: Point, steps: number): Promise<void> {
  for (let step = 1; step <= steps; step += 1) {
    const t = step / steps;
    await page.mouse.move(from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t);
    await nextFrame(page);
  }
}

const undo = (page: Page) => page.keyboard.press('ControlOrMeta+z');

/** A leaf shape nearest the middle of the screen with nothing overlapping its centre. */
async function pickLeaf(context: ScenarioContext, exclude: readonly string[] = []): Promise<Box> {
  const nodes = await visibleNodes(context.page, context.area);
  const leaves = nodes.filter((n) => n.type !== 'group' && n.type !== 'note' && !exclude.includes(n.id));
  const clear: Box[] = [];
  for (const node of leaves) {
    const c = centre(node);
    const topmost = await context.page.evaluate(
      `(() => { const el = document.elementFromPoint(${c.x}, ${c.y}); const w = el && el.closest('.react-flow__node'); return w ? w.getAttribute('data-id') : ''; })()`,
    );
    if (topmost === node.id) clear.push(node);
  }
  const chosen = nearestTo(clear, centreOf(context.area));
  if (!chosen) throw new Error('No unobstructed shape on screen to pick.');
  return chosen;
}

/** A container boundary (system → **container** → domain); its id, `s<i>c<j>`, says which. */
async function pickContainer(context: ScenarioContext): Promise<Box> {
  const nodes = await visibleNodes(context.page, context.area);
  const chosen = nearestTo(
    nodes.filter((n) => /^s\d+c\d$/.test(n.id)),
    centreOf(context.area),
  );
  if (!chosen) throw new Error('No container boundary on screen to pick.');
  return chosen;
}

/**
 * Presses `key` and follows it until the canvas shows every shape selected, or none, and two frames
 * have passed since. The second frame can start only once the first has been committed, so the wait
 * takes in the painting a bulk selection causes and not only its script.
 */
async function pressAndSee(page: Page, key: string, selected: boolean): Promise<number> {
  const started = Date.now();
  await page.keyboard.press(key);
  await page.waitForFunction(
    `(document.querySelector('.dc-node[data-selected="true"]') !== null) === ${selected}`,
    undefined,
    { timeout: 120_000 },
  );
  await settle(page, 2);
  return Date.now() - started;
}

const STEPS = 90;

/** Wait for the actual transition to finish rather than padding its 640 ms with idle frames. */
async function navigateDepth(page: Page, direction: 'in' | 'out'): Promise<void> {
  const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
  await page.keyboard.press(`${mod}+${direction === 'in' ? 'ArrowDown' : 'ArrowUp'}`);
  await page.waitForFunction((inside) =>
    document.querySelectorAll('.dc-room').length === (inside ? 1 : 0)
      && document.querySelector('.dc-depth-sheet') === null,
  direction === 'in');
}

/**
 * A room mount can hold the starting pose while its nodes are measured. Separate that startup
 * from intervals during the running flight, without dropping either from the overall recorder.
 * Watch the ghost's WAAPI animation: older builds animate the viewport's parent instead of the
 * viewport, but both use this same ghost. Install before the shortcut so no first frame is lost.
 */
async function measureDepth(page: Page, direction: 'in' | 'out'): Promise<Notes> {
  await page.evaluate(`(() => {
    window.__depthFlight?.cleanup();
    const expectedKey = ${JSON.stringify(direction === 'in' ? 'ArrowDown' : 'ArrowUp')};
    const sample = { keydownAt: null, firstRunningAt: null, firstTimelineMs: null, pictureCached: 'unavailable', frames: [] };
    let previousRunningAt = null;
    let animation = null;
    let raf = 0;
    const keydown = (event) => {
      if (event.key === expectedKey && sample.keydownAt === null) sample.keydownAt = event.timeStamp;
    };
    const tick = (now) => {
      animation ??= document.querySelector('.dc-depth-ghost')?.getAnimations()[0] ?? null;
      const running = sample.keydownAt !== null && animation?.playState === 'running'
        && !animation.pending && animation.startTime !== null && Number(animation.currentTime) > 0;
      // Only the preceding frame decides whether the interval belongs to active motion. In
      // particular, the interval leading out of a paused pose is startup, not a flight hitch.
      if (previousRunningAt !== null) sample.frames.push(now - previousRunningAt);
      previousRunningAt = running ? now : null;
      if (running && sample.firstRunningAt === null) {
        sample.firstRunningAt = now;
        sample.firstTimelineMs = Number(animation.currentTime);
        sample.pictureCached = document.querySelector('.dc-depth-arrival img')?.getAttribute('data-depth-cached') ?? 'unavailable';
      }
      raf = requestAnimationFrame(tick);
    };
    window.addEventListener('keydown', keydown, true);
    raf = requestAnimationFrame(tick);
    window.__depthFlight = {
      sample,
      cleanup() {
        cancelAnimationFrame(raf);
        window.removeEventListener('keydown', keydown, true);
      },
    };
  })()`);
  let raw: { keydownAt: number | null; firstRunningAt: number | null; firstTimelineMs: number | null; pictureCached: string; frames: number[] };
  try {
    await navigateDepth(page, direction);
  } finally {
    raw = await page.evaluate(`(() => {
      const observer = window.__depthFlight;
      observer.cleanup();
      delete window.__depthFlight;
      return observer.sample;
    })()`);
  }
  const frames = distribution(raw.frames);
  if (raw.firstRunningAt === null || frames.count === 0) throw new Error('The depth move completed without an observed animation.');
  const missing = 'not observed';
  return {
    depthPictureCached: raw.pictureCached,
    depthStartupMs: raw.firstRunningAt !== null && raw.keydownAt !== null ? raw.firstRunningAt - raw.keydownAt : missing,
    // A large initial timeline value exposes motion skipped before the first observed frame.
    depthFirstTimelineMs: raw.firstTimelineMs ?? missing,
    depthRunningFrameCount: frames.count,
    depthRunningFrameP95: frames.count ? frames.p95 : missing,
    depthRunningFrameMax: frames.count ? frames.max : missing,
  };
}

async function selectDoorway({ page, depthOwnerId }: ScenarioContext): Promise<void> {
  if (!depthOwnerId) throw new Error('Depth scenarios need the depth workload.');
  const doorway = page.locator(`.react-flow__node[data-id="${depthOwnerId}"] .dc-node`);
  await doorway.click({ force: true });
  await page.waitForFunction((id) =>
    document.querySelector(`.react-flow__node[data-id="${id}"] .dc-node`)?.getAttribute('data-selected') === 'true',
  depthOwnerId);
}

/**
 * Watches what happens after the next pointer-up: every frame from the release on, and every long task
 * that was still running at it or began after. A drop commits the move, and that — replanning every
 * connector — is where a large diagram stalls; the drag's own frame percentiles never see it, and the
 * recorder's gesture window only keeps two frames of it. Installed before the release.
 */
async function watchDrop(page: Page): Promise<void> {
  await page.evaluate(`(() => {
    window.__drop?.stop();
    const state = { at: null, last: performance.now(), frames: [], tasks: [], raf: 0 };
    const onUp = (event) => { if (state.at === null) state.at = event.timeStamp; };
    window.addEventListener('pointerup', onUp, true);
    let observer = null;
    try {
      observer = new PerformanceObserver((list) => { for (const entry of list.getEntries()) state.tasks.push([entry.startTime, entry.duration]); });
      observer.observe({ type: 'longtask' });
    } catch (error) {
      // A Chromium without Long Tasks is reported by absence below.
    }
    const tick = (now) => {
      if (state.at !== null && now >= state.at) state.frames.push(now - state.last);
      state.last = now;
      state.raf = requestAnimationFrame(tick);
    };
    state.raf = requestAnimationFrame(tick);
    window.__drop = {
      state,
      stop() {
        cancelAnimationFrame(state.raf);
        window.removeEventListener('pointerup', onUp, true);
        observer?.disconnect();
      },
    };
  })()`);
}

/** What `watchDrop` saw, and stops it. */
async function readDrop(page: Page): Promise<Notes> {
  const raw = (await page.evaluate(`(() => {
    const watcher = window.__drop;
    watcher.stop();
    delete window.__drop;
    return watcher.state;
  })()`)) as { at: number | null; frames: number[]; tasks: Array<[number, number]> };
  if (raw.at === null) throw new Error('The drop was never seen.');
  const at = raw.at;
  // A task that began before the release but ran past it is the commit's own, if only the end of it.
  const tasks = raw.tasks.filter(([start, duration]) => start + duration > at).map(([, duration]) => duration);
  return {
    afterDropWorstFrameMs: raw.frames.length === 0 ? 0 : Math.max(...raw.frames),
    afterDropFrames: raw.frames.length,
    afterDropLongTasks: tasks.length,
    afterDropLongTaskMaxMs: tasks.length === 0 ? 0 : Math.max(...tasks),
    afterDropLongTaskTotalMs: tasks.reduce((total, value) => total + value, 0),
  };
}

/**
 * Puts the page in a review of what the connected source reads differently, with its ghosts over
 * the diagram, the way a person gets there: both readings brought in through the Sources panel's
 * "Import a snapshot…" (the first becomes what was reviewed, the second what is compared with it),
 * then "Review changes from source". Nothing is put into the page's stores. Unmeasured, and a
 * review already open is left as it is.
 *
 * `ghosts` chooses what the review shows: "Proposed" (the change drawn over the diagram) or
 * "Existing" (the diagram as it is, with the review still open). The two are the same fixture at
 * the same camera, which the review chose, so a scenario and its `-off` twin differ by the ghosts
 * alone. A plain `pan-drag` is no baseline for them: it opens on another camera, with another
 * number of shapes on screen.
 */
async function enterReview({ page, living }: ScenarioContext, ghosts: boolean): Promise<void> {
  if (!living) throw new Error('Review scenarios need the living workload.');
  const palette = async (command: string): Promise<void> => {
    await page.keyboard.press('ControlOrMeta+k');
    await page.keyboard.type(command);
    await page.waitForTimeout(250);
    await page.keyboard.press('Enter');
  };
  if ((await page.locator('.dc-living-bar').count()) === 0) {
    const imported = await page.evaluate(`document.querySelector('[data-bench-living]') !== null`);
    if (!imported) {
      await palette('Sources');
      const input = page.locator('.dc-sources input[type="file"]').first();
      await input.waitFor({ state: 'attached' });
      for (const [name, text] of [['reviewed.json', living.reviewed], ['current.json', living.current]] as const) {
        await input.setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(text) });
        // Each is read, kept and compared before the next: the first has to be the baseline.
        await page.waitForTimeout(2500);
      }
      await page.keyboard.press('Escape');
      // Remembered on the page itself, so a later iteration does not bring them in again.
      await page.evaluate(`document.body.setAttribute('data-bench-living', '')`);
    }
    await palette('Review changes from source');
    await page.locator('.dc-living-bar').waitFor();
  }
  // The preview is worked out and the camera settles on it before anything is measured.
  await page.locator('.dc-living-bar').getByRole('button', { name: 'Proposed' }).click();
  await page.locator('.dc-agent-preview[data-source="living"]').first().waitFor({ state: 'attached' });
  await page.waitForTimeout(900);
  if (!ghosts) {
    await page.locator('.dc-living-bar').getByRole('button', { name: 'Existing' }).click();
    await page.locator('.dc-agent-preview[data-source="living"]').first().waitFor({ state: 'detached' });
  }
  // The pointer leaves the bar, so no tooltip of it is part of what is measured.
  await page.mouse.move(8, 8);
  await page.waitForTimeout(300);
}

const ghostCount = (page: Page): Promise<number> => page.locator('.dc-agent-preview[data-source="living"]').count();

/** Pan by dragging while a change from source is reviewed, with its ghosts shown or not. */
function reviewPan(ghosts: boolean): Scenario {
  return {
    id: ghosts ? 'review-pan' : 'review-pan-off',
    title: ghosts ? 'Pan while a change from source is reviewed (ghosts shown)' : 'The same pan, the review showing the diagram as it is (no ghosts)',
    tailMs: 1600,
    async prepare(context) {
      await enterReview(context, ghosts);
      return {};
    },
    async run({ page, area }) {
      const start = centreOf(area);
      const far = { x: start.x - 540, y: start.y - 315 };
      const shown = await ghostCount(page);
      await page.mouse.move(start.x, start.y);
      await page.mouse.down({ button: 'middle' });
      await glide(page, start, far, STEPS);
      await glide(page, far, start, STEPS);
      await page.mouse.up({ button: 'middle' });
      return { steps: STEPS * 2, ghosts: shown };
    },
  };
}

/** Drag one shape while a change from source is reviewed, with its ghosts shown or not. */
function reviewDrag(ghosts: boolean): Scenario {
  return {
    id: ghosts ? 'review-drag' : 'review-drag-off',
    title: ghosts ? 'Drag one shape while a change from source is reviewed (ghosts shown)' : 'The same drag, the review showing the diagram as it is (no ghosts)',
    tailMs: 1600,
    async prepare(context) {
      await enterReview(context, ghosts);
      return { node: await pickLeaf(context) };
    },
    async run({ page }, { node }) {
      const from = centre(node as Box);
      const shown = await ghostCount(page);
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await glide(page, from, { x: from.x + 220, y: from.y + 110 }, STEPS);
      await page.mouse.up();
      return { node: (node as Box).id, ghosts: shown };
    },
    // The move is taken back, and the review works its preview out again on the diagram as it was.
    restore: ({ page }) => undo(page),
  };
}

export const SCENARIOS: Scenario[] = [
  {
    id: 'depth-enter',
    title: 'Look inside a shape into an equally populated room',
    tailMs: 1000,
    async prepare(context) {
      await selectDoorway(context);
      return {};
    },
    async run({ page, depthOwnerId }) {
      return { owner: depthOwnerId!, ...await measureDepth(page, 'in') };
    },
    restore: ({ page }) => navigateDepth(page, 'out'),
  },
  {
    id: 'depth-exit',
    title: 'Back out of a populated room into an equally populated parent',
    tailMs: 1000,
    async prepare(context) {
      await selectDoorway(context);
      await navigateDepth(context.page, 'in');
      // The entering camera's debounced save is not part of the measured exit.
      await context.page.waitForTimeout(1000);
      return {};
    },
    async run({ page, depthOwnerId }) {
      return { owner: depthOwnerId!, ...await measureDepth(page, 'out') };
    },
  },
  {
    id: 'pan-drag',
    title: 'Pan by dragging (middle button), then back',
    tailMs: 1600,
    async run({ page, area }) {
      const start = centreOf(area);
      const far = { x: start.x - 540, y: start.y - 315 };
      await page.mouse.move(start.x, start.y);
      await page.mouse.down({ button: 'middle' });
      await glide(page, start, far, STEPS);
      await glide(page, far, start, STEPS);
      await page.mouse.up({ button: 'middle' });
      return { steps: STEPS * 2 };
    },
  },
  reviewPan(true),
  reviewPan(false),
  reviewDrag(true),
  reviewDrag(false),
  {
    id: 'pan-wheel',
    title: 'Pan with the scroll wheel, then back',
    tailMs: 1600,
    async run({ page, area }) {
      const at = centreOf(area);
      await page.mouse.move(at.x, at.y);
      for (let step = 0; step < 60; step += 1) {
        await page.mouse.wheel(24, 32);
        await nextFrame(page);
      }
      for (let step = 0; step < 60; step += 1) {
        await page.mouse.wheel(-24, -32);
        await nextFrame(page);
      }
      return { steps: 120 };
    },
  },
  {
    id: 'zoom-wheel',
    title: 'Zoom in and out with Ctrl+wheel',
    tailMs: 1600,
    async run({ page, area }) {
      const at = centreOf(area);
      await page.mouse.move(at.x, at.y);
      await page.keyboard.down('Control');
      for (let step = 0; step < 36; step += 1) {
        await page.mouse.wheel(0, -60);
        await nextFrame(page);
      }
      for (let step = 0; step < 36; step += 1) {
        await page.mouse.wheel(0, 60);
        await nextFrame(page);
      }
      await page.keyboard.up('Control');
      return { steps: 72 };
    },
  },
  {
    id: 'drag-single',
    title: 'Drag one shape',
    tailMs: 1200,
    async prepare(context) {
      return { node: await pickLeaf(context) };
    },
    async run({ page }, { node }) {
      const from = centre(node as Box);
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await glide(page, from, { x: from.x + 220, y: from.y + 110 }, STEPS);
      await page.mouse.up();
      return { node: (node as Box).id };
    },
    restore: ({ page }) => undo(page),
  },
  {
    id: 'drag-commit',
    title: 'Drop a shape: the stall right after pointer-up',
    tailMs: 1500,
    async prepare(context) {
      return { node: await pickLeaf(context) };
    },
    async run({ page }, { node }) {
      const from = centre(node as Box);
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      // Short on purpose: this scenario is about the release, not the drag (`drag-single`).
      await glide(page, from, { x: from.x + 120, y: from.y + 60 }, 30);
      await watchDrop(page);
      await page.mouse.up();
      // Frames only run once the commit's work is over, so waiting for a few of them waits it out.
      await settle(page, 6);
      return { node: (node as Box).id, ...(await readDrop(page)) };
    },
    restore: ({ page }) => undo(page),
  },
  {
    id: 'drag-multi',
    title: 'Drag a multi-selection (8 shapes)',
    tailMs: 1200,
    async prepare(context) {
      const { page } = context;
      const picked: Box[] = [];
      for (let i = 0; i < 8; i += 1) {
        const next = await pickLeaf(context, picked.map((p) => p.id));
        picked.push(next);
        const at = centre(next);
        if (i > 0) await page.keyboard.down('Shift');
        await page.mouse.click(at.x, at.y);
        if (i > 0) await page.keyboard.up('Shift');
        await nextFrame(page);
      }
      const selected = await page.locator('.dc-node[data-selected="true"]').count();
      return { lead: picked[0], selected };
    },
    async run({ page }, { lead, selected }) {
      const from = centre(lead as Box);
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await glide(page, from, { x: from.x + 180, y: from.y + 90 }, STEPS);
      await page.mouse.up();
      return { selected: selected as number };
    },
    restore: async ({ page }) => {
      await undo(page);
      await page.keyboard.press('Escape');
    },
  },
  {
    id: 'drag-boundary',
    title: 'Drag a boundary with everything nested inside it',
    tailMs: 1200,
    async prepare(context) {
      return { container: await pickContainer(context) };
    },
    async run({ page }, { container }) {
      const box = container as Box;
      // The boundary's own padding, clear of any child — the same grip the e2e suite uses.
      const from = { x: box.x + 8, y: box.y + 8 };
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await glide(page, from, { x: from.x + 160, y: from.y + 80 }, STEPS);
      await page.mouse.up();
      return { boundary: box.id };
    },
    restore: ({ page }) => undo(page),
  },
  {
    id: 'drag-note',
    title: 'Drag a Note across dense connectors (attach probing)',
    tailMs: 1200,
    async prepare({ page, area, looseNoteIds }) {
      let note = (await visibleNodes(page, area)).find((n) => looseNoteIds.includes(n.id));
      if (!note) {
        // Opening a large diagram fits its full bounds, leaving these margin notes too small
        // or behind the create rail. Use the same jump command a person uses to frame one.
        await page.keyboard.press('ControlOrMeta+k');
        await page.getByRole('combobox', { name: 'Search commands' }).fill('Retries are idempotent');
        await page.keyboard.press('Enter');
        await page.getByRole('combobox', { name: 'Search commands' }).waitFor({ state: 'hidden' });
        await settle(page, 30);
        const framed = await page.locator(`.react-flow__node[data-id="${looseNoteIds[0]}"]`).boundingBox();
        if (!framed) throw new Error('The fixture has no loose Note to frame.');
        const start = centreOf(area);
        // Keep the note left of the dense diagram: the recorded drag must cross connectors,
        // rather than move only a few pixels around the centre the jump command chose.
        const target = { x: area.x + area.width * 0.25, y: area.y + area.height * 0.5 };
        const end = {
          x: start.x + target.x - (framed.x + framed.width / 2),
          y: start.y + target.y - (framed.y + framed.height / 2),
        };
        await page.mouse.move(start.x, start.y);
        await page.mouse.down({ button: 'middle' });
        await glide(page, start, end, 12);
        await page.mouse.up({ button: 'middle' });
        // Camera animation and the debounced viewport save belong to preparation, not the drag.
        await page.waitForTimeout(1000);
        note = (await visibleNodes(page, area)).find((n) => looseNoteIds.includes(n.id));
      }
      if (!note) throw new Error('No loose Note on screen.');
      return { note };
    },
    async run({ page, area }, { note }) {
      const from = centre(note as Box);
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await glide(page, from, { x: area.x + area.width * 0.55, y: from.y + 60 }, STEPS);
      await page.mouse.up();
      return { note: (note as Box).id };
    },
    restore: ({ page }) => undo(page),
  },
  {
    id: 'connect',
    title: 'Draw a connector between two shapes',
    tailMs: 1200,
    async prepare(context) {
      const { page } = context;
      const source = await pickLeaf(context);
      const target = await pickLeaf(context, [source.id]);
      const at = centre(source);
      await page.mouse.move(at.x, at.y);
      await nextFrame(page);
      const handle = await page.locator(`.react-flow__node[data-id="${source.id}"] .dc-handle`).nth(1).boundingBox();
      if (!handle) throw new Error('Source handle was not revealed.');
      return { source, target, from: { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 } };
    },
    async run({ page }, { source, target, from }) {
      const start = from as Point;
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      await glide(page, start, centre(target as Box), 40);
      await page.mouse.up();
      return { from: (source as Box).id, to: (target as Box).id };
    },
    restore: ({ page }) => undo(page),
  },
  {
    id: 'hover-sweep',
    title: 'Sweep the pointer across the canvas (hover, no buttons)',
    tailMs: 400,
    async run({ page, area }) {
      const y = area.y + area.height * 0.5;
      const left = { x: area.x + 40, y: y - 120 };
      const right = { x: area.x + area.width - 40, y: y + 120 };
      await page.mouse.move(left.x, left.y);
      await glide(page, left, right, 120);
      await glide(page, right, left, 120);
      return { steps: 240 };
    },
  },
  {
    id: 'select-clicks',
    title: 'Click through 16 shapes in a row (selection latency)',
    tailMs: 600,
    async prepare(context) {
      const nodes = (await visibleNodes(context.page, context.area)).filter(
        (n) => n.type !== 'group' && n.type !== 'note',
      );
      return { nodes: nodes.slice(0, 16) };
    },
    async run({ page }, { nodes }) {
      for (const node of nodes as Box[]) {
        const at = centre(node);
        await page.mouse.click(at.x, at.y);
        await nextFrame(page);
      }
      return { clicked: (nodes as Box[]).length };
    },
    restore: ({ page }) => page.keyboard.press('Escape'),
  },
  {
    id: 'select-all',
    title: 'Select everything, then clear the selection (bulk selection)',
    tailMs: 600,
    async prepare({ page }) {
      await page.locator('.dc-canvas').first().focus();
      return {};
    },
    // Every shape shows its ring, resize handles and twelve connection handles at once, and every
    // connector its halo and end handles: the cost is what the browser draws, far more than script,
    // so each key is timed to the frame that shows it (`pressAndSee`).
    async run({ page }) {
      const selectMs = await pressAndSee(page, 'ControlOrMeta+a', true);
      const clearMs = await pressAndSee(page, 'Escape', false);
      return { selectMs, clearMs };
    },
  },
  {
    id: 'type-label',
    title: 'Rename a shape: type 30 characters, then commit',
    tailMs: 1200,
    async prepare(context) {
      const { page } = context;
      const node = await pickLeaf(context);
      const at = centre(node);
      await page.mouse.click(at.x, at.y);
      await nextFrame(page);
      await page.keyboard.press('Enter');
      await page.locator('.dc-node-editor').waitFor({ state: 'visible' });
      await page.keyboard.press('ControlOrMeta+a');
      return { node };
    },
    async run({ page, area }, { node }) {
      await page.keyboard.type('Payment Reconciliation Service X', { delay: 16 });
      // Committed by clicking away — Escape reverts a label, and the commit is what does the work.
      await page.mouse.click(area.x + 30, area.y + 30);
      return { node: (node as Box).id };
    },
    restore: ({ page }) => undo(page),
  },
  {
    id: 'panels',
    title: 'Open and close the palette and Flows',
    tailMs: 600,
    async run({ page }) {
      for (let round = 0; round < 3; round += 1) {
        await page.keyboard.press('ControlOrMeta+k');
        await page.getByRole('dialog', { name: 'Commands' }).waitFor({ state: 'visible' });
        await settle(page, 2);
        await page.keyboard.press('Escape');
        await page.getByRole('dialog', { name: 'Commands' }).waitFor({ state: 'hidden' });
        await page.locator('.dc-flow-toggle').click();
        await settle(page, 4);
        await page.locator('.dc-flow-toggle').click();
        await settle(page, 4);
      }
      return { rounds: 3 };
    },
  },
  // Presenting. Three gestures a presenter makes in front of a room, each on the fixture's first
  // flow: into the presentation, through its steps, and back out. See `presenting.ts`.
  {
    id: 'present-enter',
    title: 'Present a flow: from the shortcut to its opening at rest',
    tailMs: 800,
    async prepare({ page }) {
      await chooseFlowOnce(page);
      return {};
    },
    async run({ page }) {
      await enterPresentation(page);
      return {};
    },
    restore: ({ page }) => exitPresentation(page),
  },
  {
    id: 'present-steps',
    title: 'Step through a presented flow, each step coming to rest',
    tailMs: 800,
    async prepare({ page }) {
      await chooseFlowOnce(page);
      await enterPresentation(page);
      return { steps: Math.min(8, await stepCount(page)) };
    },
    async run({ page }, { steps }) {
      return measurePresent(page, steps as number);
    },
    restore: ({ page }) => exitPresentation(page),
  },
  {
    id: 'present-exit',
    title: 'Leave a presentation mid-flow, back to the editor at rest',
    tailMs: 1000,
    async prepare({ page }) {
      await chooseFlowOnce(page);
      await enterPresentation(page);
      const steps = Math.min(3, await stepCount(page));
      for (let step = 0; step < steps; step += 1) {
        await page.keyboard.press('ArrowRight');
        await presentationAtRest(page);
      }
      return {};
    },
    async run({ page }) {
      await exitPresentation(page);
      return {};
    },
  },
];

export const SCENARIO_IDS = SCENARIOS.map((scenario) => scenario.id);
