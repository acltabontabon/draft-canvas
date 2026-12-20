import { describe, expect, it, vi } from 'vitest';
import type { SearchReply } from '../../src/library/client';
import type { LibraryEntry, LibrarySnapshot } from '../../src/library/types';
import { coverageLine, matchedRanges, searchGroups, type SearchCommand } from '../../src/ui/Library/search/results';

// One clock for every entry. Read once per entry, a millisecond that ticked between two of them
// made the later one the more recent, and Recent's expected order came out the other way round.
const NOW = Date.now();

const entry = (id: string, name: string, extra: Partial<LibraryEntry> = {}): LibraryEntry => ({
  id,
  root: 'browser',
  origin: 'browser',
  name,
  updatedAt: NOW - 60_000,
  available: true,
  revision: 'r',
  derivedState: 'fresh',
  meta: {},
  ...extra,
});

const snapshot: LibrarySnapshot = {
  entries: [entry('a', 'Payments', { project: 'p1' }), entry('b', 'Checkout saga', { updatedAt: NOW - 120_000 }), entry('gone', 'Old', { available: false })],
  projects: [{ id: 'p1', name: 'Payments platform' }],
  collections: [],
  coverage: [{ root: 'browser', state: 'complete', listed: 3, read: 3 }],
  readOnly: false,
};

const reply = (hits: SearchReply['result']['hits'], listed = 3, read = 3): SearchReply => ({ result: { hits, total: hits.length }, listed, read });

const commands: SearchCommand[] = [
  { id: 'draft', title: 'New Quick Draft', keywords: 'blank', run: vi.fn() },
  { id: 'open', title: 'Open file…', run: vi.fn() },
];

describe('searchGroups', () => {
  it('groups diagrams, the parts inside them, projects and commands, each saying why', () => {
    const groups = searchGroups(
      'pay',
      reply([
        { id: 'a', tier: 'title-prefix', text: 'Payments' },
        { id: 'b', tier: 'label-prefix', text: 'Payment Service', elementId: 'n1', room: ['r1'], roomName: 'Orders', detail: false },
        { id: 'gone', tier: 'title-prefix', text: 'Old' },
      ]),
      snapshot,
      commands,
    );
    expect(groups.map((group) => group.label)).toEqual(['Diagrams', 'Inside diagrams', 'Projects']);
    expect(groups[0]!.rows[0]).toMatchObject({ kind: 'diagram', entryId: 'a', title: 'Payments' });
    expect(groups[0]!.rows[0]!.why).toMatch(/^Title · Payments platform · edited /);
    expect(groups[1]!.rows[0]).toMatchObject({ kind: 'inside', entryId: 'b', elementId: 'n1', room: ['r1'], title: 'Payment Service', why: 'Name in Checkout saga · inside Orders' });
    expect(groups[2]!.rows[0]).toMatchObject({ kind: 'project', projectId: 'p1', why: '1 diagram' });
    // An entry no longer where it was is never offered.
    expect(groups.flatMap((group) => group.rows).some((row) => 'entryId' in row && row.entryId === 'gone')).toBe(false);
  });

  it('finds commands by their words and keywords only', () => {
    expect(searchGroups('blank', reply([]), snapshot, commands).map((group) => group.rows.map((row) => row.title))).toEqual([['New Quick Draft']]);
  });

  it('shows recent diagrams and commands before anything is typed', () => {
    const groups = searchGroups('', null, snapshot, commands);
    expect(groups.map((group) => group.label)).toEqual(['Recent', 'Commands']);
    expect(groups[0]!.rows.map((row) => row.title)).toEqual(['Payments', 'Checkout saga']);
  });

  it('never offers a diagram in Recently deleted as recent', () => {
    const withDeleted = { ...snapshot, entries: [...snapshot.entries, entry('binned', 'Binned', { meta: { deleted: 4, deletedAt: NOW } })] };
    const rows = searchGroups('', null, withDeleted, commands)[0]!.rows;
    expect(rows.map((row) => row.title)).toEqual(['Payments', 'Checkout saga']);
  });
});

describe('coverageLine', () => {
  it('says nothing when everything was read', () => {
    expect(coverageLine(reply([]), snapshot)).toBeNull();
  });

  it('says how much was read, and when the rest waits for Home', () => {
    const waitingFor = (count: number): LibrarySnapshot => ({ ...snapshot, entries: Array.from({ length: count }, (_, i) => entry(`w${i}`, `Waiting ${i}`, { derivedState: 'pending' })) });
    expect(coverageLine(reply([], 1_240, 812), waitingFor(428))).toBe('Words read in 812 of 1,240 diagrams · 428 still being read');
    expect(coverageLine(reply([], 10, 4), waitingFor(6), true)).toBe('Words read in 4 of 10 diagrams · the rest are read back on Home');
  });

  it('never counts a diagram that will not be read as still being read', () => {
    // A Recent file outside every project, one kept to names only, one too large: listed, never read.
    const unreadable = {
      ...snapshot,
      entries: [entry('r', 'Recent', { derivedState: 'namesOnly' }), entry('big', 'Big', { derivedState: 'oversize' }), entry('w', 'Waiting', { derivedState: 'pending' })],
    };
    expect(coverageLine(reply([], 6, 3), unreadable)).toBe('Words read in 3 of 6 diagrams · 1 still being read');
    expect(coverageLine(reply([], 5, 3), { ...unreadable, entries: unreadable.entries.slice(0, 2) })).toBeNull();
  });

  it('says when a project folder was not listed to its end', () => {
    const partial = { ...snapshot, coverage: [{ root: 'p', state: 'partial' as const, listed: 2, read: 2 }] };
    expect(coverageLine(reply([]), partial)).toBe('Some project folders are not listed yet');
  });
});

describe('matchedRanges', () => {
  it('marks where a query’s words start words, accents folded', () => {
    expect(matchedRanges('pay serv', 'Payment Service')).toEqual([[0, 3], [8, 12]]);
    expect(matchedRanges('cafe', 'Café menu')).toEqual([[0, 4]]);
    expect(matchedRanges('', 'Anything')).toEqual([]);
  });
});
