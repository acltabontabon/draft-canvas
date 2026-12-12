/**
 * Presenting, as the benchmark drives it: into a flow, through its steps and back out, with real
 * keys. Everything here asks only for what any build of the editor has had since Present existed
 * (the mode on the editor, the bar's count, the picker's rows, the connector being told), so a
 * build made before a change to the presentation and one made after are measured by the same
 * script and can be run interleaved (`--against`).
 *
 * Shared by the interaction scenarios (`scenarios.ts`) and the memory soak (`lifecycle.ts`).
 */

import type { Page } from '@playwright/test';
import { settle } from './recorder';
import { distribution } from './stats';

/** How many frames the camera must hold still, with nothing animating, to count as at rest. */
const REST_FRAMES = 8;

/**
 * The page's own answer to "has the step finished arriving": the camera has not moved for a few
 * frames and no animation on the canvas is still running. Asked in the page, on its frames, so the
 * wait costs no round trip per frame and reads the same clock the motion runs on.
 */
const AT_REST = `new Promise((resolve) => {
  let last = null;
  let still = 0;
  const moving = () => document.getAnimations().some((animation) =>
    animation.playState === 'running' && animation.effect?.target instanceof Element
      && animation.effect.target.closest('.react-flow') !== null
      && animation.effect.getComputedTiming().iterations !== Infinity);
  const tick = () => {
    const now = document.querySelector('.react-flow__viewport')?.style.transform ?? '';
    still = now === last && !moving() ? still + 1 : 0;
    last = now;
    if (still >= ${REST_FRAMES}) resolve(undefined);
    else requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})`;

/** Waits until the camera and the step's own motion have come to rest. */
export async function presentationAtRest(page: Page): Promise<void> {
  await page.evaluate(AT_REST);
}

/**
 * Into the presentation of a flow, the way a person gets there: the Present shortcut, and the
 * first row of "Present which flow?" when the diagram has more than one and none is chosen yet.
 * Returns once the opening is on screen and at rest.
 */
export async function enterPresentation(page: Page): Promise<void> {
  await page.keyboard.press('ControlOrMeta+Enter');
  await page.locator('.dc-editor[data-mode="present"]').waitFor();
  await page.locator('.dc-explain-count, .dc-flow-picker').first().waitFor();
  if ((await page.locator('.dc-explain-count').count()) === 0) {
    await page.locator('.dc-flow-picker [role="menuitemradio"]').first().click();
    await page.locator('.dc-explain-count').waitFor();
  }
  await presentationAtRest(page);
}

/** Back out to the editor, and wait for its camera to be where it was. */
export async function exitPresentation(page: Page): Promise<void> {
  if ((await page.locator('.dc-editor[data-mode="present"]').count()) === 0) return;
  await page.keyboard.press('Escape');
  await page.locator('.dc-editor[data-mode="present"]').waitFor({ state: 'detached' });
  await presentationAtRest(page);
}

/**
 * A flow that has been presented once is the one Present starts with from then on, with no
 * picker. Done before anything is measured, so every measured entry is the same gesture whatever
 * the number of warmup runs. Remembered on the page, like the review scenarios' imports.
 */
export async function chooseFlowOnce(page: Page): Promise<void> {
  if (await page.evaluate(`document.body.hasAttribute('data-bench-presented')`)) return;
  await enterPresentation(page);
  await exitPresentation(page);
  await page.evaluate(`document.body.setAttribute('data-bench-presented', '')`);
  await settle(page, 4);
}

/** How many steps the flow being presented has, read from the bar's own count at the opening. */
export async function stepCount(page: Page): Promise<number> {
  const text = (await page.locator('.dc-explain-count').first().textContent()) ?? '';
  const found = /(\d+)\s*steps?/.exec(text) ?? /\/\s*(\d+)/.exec(text);
  if (!found) throw new Error(`The presentation's step count could not be read from "${text}".`);
  return Number(found[1]);
}

export type PresentNotes = Record<string, number | string>;

/**
 * Steps forward `presses` times, each press waiting for the one before to come to rest, and reads
 * what a presenter feels: how long after the key the connector being told changes (the step is
 * "there"), and how even the frames are while the camera and the signal are in motion.
 *
 * The frames kept are only those between a press and its rest: the still seconds a presenter
 * spends talking would otherwise drown the motion in perfect frames.
 */
export async function measurePresent(page: Page, presses: number): Promise<PresentNotes> {
  await page.evaluate(`(() => {
    window.__present?.stop();
    const told = () => {
      let ids = '';
      for (const line of document.querySelectorAll('.dc-edge[data-active="true"]')) {
        ids += (line.closest('.react-flow__edge')?.getAttribute('data-id') ?? '?') + ' ';
      }
      return ids;
    };
    const state = { latencies: [], frames: [], unseen: 0, pending: null, last: 0, raf: 0, press: 0, worst: 0, worstPress: 0 };
    const onKey = (event) => {
      if (event.key !== 'ArrowRight') return;
      if (state.pending && state.pending.seenAt === null) state.unseen += 1;
      state.press += 1;
      state.pending = { at: event.timeStamp, before: told(), seenAt: null, open: true };
    };
    const tick = (now) => {
      const pending = state.pending;
      if (pending?.open) {
        if (state.last) {
          const frame = now - state.last;
          state.frames.push(frame);
          if (frame > state.worst) {
            state.worst = frame;
            state.worstPress = state.press;
          }
        }
        if (pending.seenAt === null && told() !== pending.before) {
          pending.seenAt = now;
          state.latencies.push(now - pending.at);
        }
      }
      state.last = now;
      state.raf = requestAnimationFrame(tick);
    };
    window.addEventListener('keydown', onKey, true);
    state.raf = requestAnimationFrame(tick);
    window.__present = {
      state,
      /** The step has come to rest: frames from here to the next press are not motion. */
      rested() {
        if (state.pending) {
          if (state.pending.seenAt === null) state.unseen += 1;
          state.pending = null;
        }
        state.last = 0;
      },
      stop() {
        cancelAnimationFrame(state.raf);
        window.removeEventListener('keydown', onKey, true);
      },
    };
  })()`);
  let raw: { latencies: number[]; frames: number[]; unseen: number; worstPress: number };
  try {
    for (let press = 0; press < presses; press += 1) {
      await page.keyboard.press('ArrowRight');
      await presentationAtRest(page);
      await page.evaluate('window.__present.rested()');
    }
  } finally {
    raw = (await page.evaluate(`(() => {
      const watcher = window.__present;
      watcher.stop();
      delete window.__present;
      return watcher.state;
    })()`)) as { latencies: number[]; frames: number[]; unseen: number; worstPress: number };
  }
  const latency = distribution(raw.latencies);
  const frames = distribution(raw.frames);
  if (latency.count === 0) throw new Error('No step was seen to change the connector being told.');
  return {
    steps: presses,
    // A press whose step lit the same connector again, or none: counted, never guessed at.
    stepsUnseen: raw.unseen,
    stepLatencyP50: latency.p50,
    stepLatencyP95: latency.p95,
    stepLatencyMax: latency.max,
    presentFrameCount: frames.count,
    presentFrameP95: frames.count ? frames.p95 : 'not observed',
    presentFrameMax: frames.count ? frames.max : 'not observed',
    // Which press the longest frame followed (1 is the first step after the opening): a change that
    // moves work from one moment of a presentation to another shows here and nowhere else.
    presentFrameMaxAtPress: frames.count ? raw.worstPress : 'not observed',
  };
}
