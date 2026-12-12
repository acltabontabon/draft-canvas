import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Analysed } from '../../src/store/living/analyse';

/** When Living Architecture looks again on its own: never on a timer while a repository is busy. */

const answers: Analysed[] = [];
const analyseSource = vi.fn(async (): Promise<Analysed> => answers.shift() ?? 'compared');

vi.mock('../../src/store/living/analyse', () => ({
  analyseSource: (...args: unknown[]) => analyseSource(...(args as [])),
  livingOff: () => false,
  openKey: () => 'diagram',
}));

const { __resetLivingRuns, livingCounters, scheduleLiving } = await import('../../src/store/living/runs');

beforeEach(() => {
  vi.useFakeTimers();
  __resetLivingRuns();
  analyseSource.mockClear();
  answers.length = 0;
});

afterEach(() => {
  vi.useRealTimers();
});

describe('looking again', () => {
  it('does not ask again while the repository is part way through a checkout or a rebase', async () => {
    answers.push('busy');
    scheduleLiving(['source']);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(analyseSource).toHaveBeenCalledTimes(1);
    expect(livingCounters().analyses).toBe(1);
  });

  it('looks again while the reading gate is taken, waiting longer each time, and then stops', async () => {
    answers.push(...Array<Analysed>(20).fill('waiting'));
    scheduleLiving(['source']);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    // The first look, then five more: 1 s, 2 s, 4 s, 8 s and 16 s apart.
    expect(analyseSource).toHaveBeenCalledTimes(6);
  });

  it('starts counting again once a look gets through', async () => {
    answers.push('waiting', 'compared');
    scheduleLiving(['source']);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(analyseSource).toHaveBeenCalledTimes(2);
    answers.push(...Array<Analysed>(20).fill('waiting'));
    scheduleLiving(['source']);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(analyseSource).toHaveBeenCalledTimes(8);
  });

  it('does not keep the other sources waiting while one waits for the gate', async () => {
    answers.push('waiting', 'compared', 'compared');
    scheduleLiving(['held', 'other']);
    await vi.advanceTimersByTimeAsync(10);
    // `other` is looked at at once, not after `held`'s backoff.
    expect(analyseSource.mock.calls.map((call) => (call as unknown[])[0])).toEqual(['held', 'other']);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(analyseSource.mock.calls.map((call) => (call as unknown[])[0])).toEqual(['held', 'other', 'held']);
  });
});
