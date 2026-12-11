import { describe, expect, it } from 'vitest';
import { judge } from '../fixtures/agent/judge';
import { REQUESTS } from '../fixtures/agent/requests';

/**
 * The measures no receipt names yet. An agent that is not told a shape came out twice its size, or
 * that the shape it added landed a screen away, reports the diagram as done. Each name leaves this
 * list in the change that puts it in the receipt.
 */
const NOT_YET_TOLD = new Set(['largeGlyphs', 'columnCards', 'deepFans', 'unlevel', 'farAdded', 'longConnectors', 'backward']);

// Each case composes and lays out a whole diagram, as the layout gallery's do.
describe('plain requests', { timeout: 45_000 }, () => {
  for (const entry of REQUESTS) {
    it(`${entry.id}: ${entry.title}`, () => {
      const judged = judge(entry);
      // A ratchet, both ways: nothing fails that the case does not name, and a name whose measure
      // now passes is taken out of the case.
      expect([...judged.failing].sort(), JSON.stringify(judged.detail, null, 1)).toEqual([...(entry.known ?? [])].sort());
      expect(judged.untold.filter((name) => !NOT_YET_TOLD.has(name)), 'failing measures the receipt does not name').toEqual([]);
    });
  }
});
