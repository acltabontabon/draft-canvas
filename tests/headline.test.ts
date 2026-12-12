import { beforeEach, describe, expect, it, vi } from 'vitest';

const stored = new Map<string, string>();
vi.mock('../src/lib/preferences', () => ({
  readPreference: (key: string) => stored.get(key) ?? null,
  // The real one refuses anything over 64 characters: so does this, so a state that outgrew it would fail here.
  writePreference: (key: string, value: string) => {
    if (value.length <= 64) stored.set(key, value);
  },
}));

import { advance, dayOf, decodeSeen, encodeSeen, todaysThought, type RotationState } from '../src/ui/Library/headline/rotation';
import { SIGNATURE, THOUGHTS, textOf, thoughtById, type Thought } from '../src/ui/Library/headline/thoughts';

const day = (n: number) => dayOf(new Date(2026, 11, 6 + n, 9));
/** Home entered once a day for `days` days: the headline of each. */
function run(days: number, collection: readonly Thought[] = THOUGHTS, from: RotationState | null = null): { ids: string[]; state: RotationState } {
  let state = from;
  const ids: string[] = [];
  for (let n = 0; n < days; n += 1) {
    state = advance(state, day(n + (from ? 1000 : 0)), collection);
    ids.push(state.id);
  }
  return { ids, state: state! };
}

beforeEach(() => stored.clear());

describe('the headlines', () => {
  it('are a collection of at least forty, each with an identity that is its own', () => {
    expect(THOUGHTS.length).toBeGreaterThanOrEqual(40);
    expect(new Set(THOUGHTS.map((thought) => thought.id)).size).toBe(THOUGHTS.length);
    expect(new Set(THOUGHTS.map((thought) => thought.no)).size).toBe(THOUGHTS.length);
    for (const thought of THOUGHTS) {
      expect(thought.id).toMatch(/^[a-z][a-z-]{1,22}$/);
      expect(Number.isInteger(thought.no) && thought.no >= 1 && thought.no <= 240, thought.id).toBe(true);
    }
  });

  it('keep the signature, first and as it has always read', () => {
    expect(THOUGHTS[0]!.id).toBe(SIGNATURE);
    expect(textOf(thoughtById(SIGNATURE)!)).toBe('It starts with a thought.');
    const marked = thoughtById(SIGNATURE)!.lines.flat().find((segment) => segment.mark);
    expect(marked).toMatchObject({ text: 'a thought', mark: 'double', em: true });
  });

  it('are each composed: one or two lines that fit, emphasis somewhere, and one mark at most, on emphasised words', () => {
    for (const thought of THOUGHTS) {
      expect(thought.lines.length, thought.id).toBeGreaterThanOrEqual(1);
      expect(thought.lines.length, thought.id).toBeLessThanOrEqual(2);
      // A line this long would not sit on one line of the hero in the app's smallest window.
      for (const line of thought.lines) expect(line.map((segment) => segment.text).join('').length, thought.id).toBeLessThanOrEqual(30);
      const segments = thought.lines.flat();
      expect(segments.some((segment) => segment.em), thought.id).toBe(true);
      const marks = segments.filter((segment) => segment.mark);
      expect(marks.length, thought.id).toBeLessThanOrEqual(1);
      for (const segment of marks) expect(segment.em, thought.id).toBe(true);
      // Sentences, said plainly: ended, and with no stray spacing where lines join.
      expect(textOf(thought), thought.id).toMatch(/^[A-Z].*[.?]$/);
      expect(textOf(thought), thought.id).not.toMatch(/\s{2}|\s[.,?]/);
    }
    expect(new Set(THOUGHTS.map(textOf)).size).toBe(THOUGHTS.length);
  });

  it('use every mark, and leave some unadorned: no one treatment for all', () => {
    const count = new Map<string, number>();
    for (const thought of THOUGHTS) {
      const mark = thought.lines.flat().find((segment) => segment.mark)?.mark ?? 'none';
      count.set(mark, (count.get(mark) ?? 0) + 1);
    }
    for (const mark of ['double', 'sweep', 'circle', 'accent', 'flourish', 'dotted', 'none']) expect(count.get(mark) ?? 0, mark).toBeGreaterThanOrEqual(3);
    for (const [mark, uses] of count) expect(uses, mark).toBeLessThanOrEqual(THOUGHTS.length / 4);
  });
});

describe('the daily rotation', () => {
  it('begins with the signature', () => {
    expect(advance(null, day(0))).toEqual({ day: day(0), id: SIGNATURE, seen: [1] });
  });

  it('keeps one headline all day, the very same state', () => {
    const first = advance(null, day(0));
    expect(advance(first, day(0))).toBe(first);
    const second = advance(first, day(1));
    expect(advance(second, day(1))).toBe(second);
    expect(second.id).not.toBe(first.id);
  });

  it('shows every headline once before any comes round again', () => {
    const { ids } = run(THOUGHTS.length);
    expect(new Set(ids).size).toBe(THOUGHTS.length);
    expect(ids[0]).toBe(SIGNATURE);
  });

  it('starts another round with anything but the one just shown, round after round', () => {
    const { ids } = run(THOUGHTS.length * 6);
    for (let i = 1; i < ids.length; i += 1) expect(ids[i], `day ${i}`).not.toBe(ids[i - 1]);
    for (let round = 0; round < 6; round += 1) {
      const slice = ids.slice(round * THOUGHTS.length, (round + 1) * THOUGHTS.length);
      // A round's first headline belongs to it; the signature opens only the very first.
      expect(new Set(slice).size, `round ${round}`).toBe(THOUGHTS.length);
    }
    // Rounds are shuffled, not one order repeated.
    expect(ids.slice(0, THOUGHTS.length)).not.toEqual(ids.slice(THOUGHTS.length, THOUGHTS.length * 2));
  });

  it('uses up nothing while the app is closed: a week away is one headline on', () => {
    const first = advance(null, day(0));
    const later = advance(first, day(7));
    expect(later.seen).toHaveLength(2);
    expect(later.day).toBe(day(7));
  });

  it('is decided by what is stored and the day alone', () => {
    const state = run(9).state;
    expect(advance(state, day(40))).toEqual(advance({ ...state, seen: [...state.seen] }, day(40)));
    // A clock set back is another day like any other: one headline on, nothing repeated.
    const back = advance(state, day(-3));
    expect(back.id).not.toBe(state.id);
    expect(state.seen).not.toContain(thoughtById(back.id)!.no);
  });

  it('carries on when the collection grows: the new ones join this round, and nothing seen comes back early', () => {
    const before = THOUGHTS.slice(0, 30);
    const { ids, state } = run(12, before);
    const added: Thought = { id: 'new-page', no: 99, lines: [[{ text: 'A new ' }, { text: 'page', em: true }, { text: '.', em: true }]] };
    const grown = [added, ...THOUGHTS];
    const rest = run(grown.length - 12, grown, state).ids;
    expect(rest).toContain('new-page');
    expect(new Set([...ids, ...rest]).size).toBe(grown.length);
  });

  it('carries on when the collection shrinks, even if today\'s headline is the one that went', () => {
    const { state } = run(5);
    const without = THOUGHTS.filter((thought) => thought.id !== state.id && thought.no !== state.seen[1]);
    const today = advance(state, state.day, without);
    expect(thoughtById(today.id, without)).toBeDefined();
    expect(today.seen.every((no) => without.some((thought) => thought.no === no))).toBe(true);
    const { ids } = run(without.length * 2, without, today);
    for (const id of ids) expect(thoughtById(id, without), id).toBeDefined();
  });

  it('is at ease with a collection of one, and of two', () => {
    const one = THOUGHTS.slice(0, 1);
    expect(run(4, one).ids).toEqual([SIGNATURE, SIGNATURE, SIGNATURE, SIGNATURE]);
    const two = run(6, THOUGHTS.slice(0, 2)).ids;
    for (let i = 1; i < two.length; i += 1) expect(two[i]).not.toBe(two[i - 1]);
  });
});

describe('what is kept on the device', () => {
  it('is the local calendar day', () => {
    expect(dayOf(new Date(2026, 0, 5, 0, 0, 1))).toBe('2026-01-05');
    expect(dayOf(new Date(2026, 11, 31, 23, 59, 59))).toBe('2026-12-31');
  });

  it('writes the seen headlines as a few characters, and reads anything else as nothing', () => {
    const all = THOUGHTS.map((thought) => thought.no);
    expect(decodeSeen(encodeSeen(all))).toEqual(all);
    expect(decodeSeen(encodeSeen([1, 99, 240]))).toEqual([1, 99, 240]);
    expect(encodeSeen(Array.from({ length: 240 }, (_, i) => i + 1)).length).toBeLessThanOrEqual(64);
    for (const junk of [null, '', 'zz', '-1', '0x10', 'f'.repeat(61), '1 2 3']) expect(decodeSeen(junk)).toEqual([]);
    expect(decodeSeen(encodeSeen([0, -4, 2.5, 241, 7]))).toEqual([7]);
  });

  it('gives the signature on a first visit, the same headline all day and across restarts, another the next day', () => {
    const morning = new Date(2026, 11, 6, 8);
    expect(todaysThought(morning).id).toBe(SIGNATURE);
    expect([...stored.keys()].sort()).toEqual(['headline.day', 'headline.id', 'headline.seen']);
    expect(todaysThought(new Date(2026, 11, 6, 23, 59)).id).toBe(SIGNATURE);
    const next = todaysThought(new Date(2026, 11, 7, 0, 1));
    expect(next.id).not.toBe(SIGNATURE);
    expect(todaysThought(new Date(2026, 11, 7, 18)).id).toBe(next.id);
  });

  it('goes a whole round through storage without a repeat', () => {
    const ids = Array.from({ length: THOUGHTS.length }, (_, n) => todaysThought(new Date(2026, 0, 1 + n, 10)).id);
    expect(new Set(ids).size).toBe(THOUGHTS.length);
    for (const value of stored.values()) expect(value.length).toBeLessThanOrEqual(64);
  });

  it('starts again from the signature when what was stored is missing or unreadable, and never throws', () => {
    for (const broken of [{ 'headline.day': 'yesterday', 'headline.id': 'follow' }, { 'headline.id': 'follow' }, { 'headline.day': '2026-12-06' }]) {
      stored.clear();
      for (const [key, value] of Object.entries(broken)) stored.set(key, value);
      expect(todaysThought(new Date(2026, 11, 6, 9)).id).toBe(SIGNATURE);
    }
    // A headline this build no longer has: another one, today.
    stored.clear();
    stored.set('headline.day', '2026-12-06');
    stored.set('headline.id', 'retired-long-ago');
    stored.set('headline.seen', 'not hex');
    expect(thoughtById(todaysThought(new Date(2026, 11, 6, 9)).id)).toBeDefined();
  });
});
