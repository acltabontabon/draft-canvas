import { expect, test } from '@playwright/test';
import { REQUESTS } from '../tests/fixtures/agent/requests';

/**
 * The plain requests (`tests/fixtures/agent/requests.ts`), judged in the page: composed and laid out
 * by the app's own modules with words measured as the canvas draws them. Unit tests measure with a
 * per-character estimate, so a box sized for its words there is not the box a person gets; this is
 * the check that sees the one they do.
 *
 * Held to the same lists as the unit test, one way only: nothing may fail here that a case does not
 * name. System fonts differ by engine and by machine, so a measure a case names may pass on one of
 * them, and no pixel is compared.
 */

interface Judged {
  id: string;
  failing: string[];
  untold: string[];
  detail: Record<string, unknown>;
}

/** The measures no receipt names yet (`tests/agent/plain-requests.test.ts` keeps the same list). */
const NOT_YET_TOLD = new Set(['largeGlyphs', 'columnCards', 'deepFans', 'unlevel', 'farAdded', 'longConnectors', 'backward']);

test.describe('plain requests, as drawn', () => {
  let judged: Judged[];

  test.beforeAll(async ({ browser }) => {
    const page = await browser.newPage();
    // tsx-compiled helpers name their functions with `__name`, which the page doesn't have.
    await page.addInitScript('window.__name = (fn) => fn;');
    await page.goto('/');
    judged = await page.evaluate(async () => {
      await document.fonts.ready;
      // Loaded by the dev server inside the page, as `e2e/agent-gallery.ts` loads the gallery.
      // oxlint-disable-next-line typescript/no-explicit-any
      const load = (path: string) => import(/* @vite-ignore */ path) as Promise<any>;
      const { REQUESTS: requests } = await load('/tests/fixtures/agent/requests.ts');
      const { judge } = await load('/tests/fixtures/agent/judge.ts');
      return requests.map(judge);
    });
    await page.close();
  });

  for (const entry of REQUESTS) {
    test(`${entry.id}: ${entry.title}`, () => {
      const result = judged.find((one) => one.id === entry.id)!;
      const known = new Set([...(entry.known ?? []), ...(entry.drawn ?? [])]);
      expect(result.failing.filter((name) => !known.has(name)), JSON.stringify(result.detail, null, 1)).toEqual([]);
      expect(result.untold.filter((name) => !NOT_YET_TOLD.has(name)), 'failing measures the receipt does not name').toEqual([]);
    });
  }
});
