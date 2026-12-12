import { describe, expect, it } from 'vitest';
import { searchReleases, searchTerms } from '../../src/releases/search';
import type { ProductRelease, ReleaseNotes } from '../../src/releases/types';

const RELEASES: ProductRelease[] = [
  { version: '1.21.0', date: '2026-11-22', summary: 'Take a shape down. Present any diagram.', highlights: [{ title: 'Outage', description: 'Take a shape down and read what fails.' }] },
  { version: '1.20.1', date: '2026-11-18', highlights: [], counts: { fixed: 2 } },
  { version: '1.20.0', date: '2026-11-16', summary: 'Draw sequences.', introduction: 'Sequence diagrams and a Pencil join the canvas.', highlights: [{ title: 'Sketch and Smart Ink' }] },
  { version: '1.0.0', date: '2026-09-12', summary: 'The first stable release', highlights: [] },
];

const NOTES: ReleaseNotes = {
  '1.20.1': [{ platform: 'shared', body: '#### Fixed\n\n- **Saga compensation** — a compensation arrow keeps its label after a very long paragraph of other words that goes on well past the point where a row could show all of it without being cut somewhere sensible.' }],
};

const versions = (query: string, notes: ReleaseNotes | null = null) => searchReleases(RELEASES, query, notes).map((match) => match.release.version);

describe('searching the release history', () => {
  it('an empty search is every release, in the order given', () => {
    expect(versions('')).toEqual(['1.21.0', '1.20.1', '1.20.0', '1.0.0']);
    expect(versions('   ')).toHaveLength(4);
  });

  it('finds a release by its version, with or without the v', () => {
    expect(versions('1.20')).toEqual(['1.20.1', '1.20.0']);
    expect(versions('v1.20.0')).toEqual(['1.20.0']);
    expect(searchTerms('V1.20  Sketch')).toEqual(['1.20', 'sketch']);
  });

  it('finds a release by when it shipped', () => {
    expect(versions('september')).toEqual(['1.0.0']);
    expect(versions('november 2026')).toEqual(['1.21.0', '1.20.1', '1.20.0']);
  });

  it('finds a release by its headline, introduction and highlights, whatever the case', () => {
    expect(versions('PRESENT')).toEqual(['1.21.0']);
    expect(versions('pencil')).toEqual(['1.20.0']);
    expect(versions('smart ink')).toEqual(['1.20.0']);
  });

  it('every word must be somewhere in the release, in any order', () => {
    expect(versions('diagram shape')).toEqual(['1.21.0']);
    expect(versions('sequences outage')).toEqual([]);
  });

  it('searches the notes once they have arrived', () => {
    expect(versions('compensation')).toEqual([]);
    expect(versions('compensation', NOTES)).toEqual(['1.20.1']);
  });

  it('explains a match the row does not already show, and only then', () => {
    const [byNotes] = searchReleases(RELEASES, 'compensation', NOTES);
    expect(byNotes!.excerpt).toMatch(/compensation/i);
    expect(byNotes!.excerpt!.length).toBeLessThanOrEqual(124);
    expect(byNotes!.excerpt).toMatch(/…$/);

    const [byHighlight] = searchReleases(RELEASES, 'smart');
    expect(byHighlight!.excerpt).toBe('Sketch and Smart Ink');

    const [byHeadline] = searchReleases(RELEASES, 'sequences');
    expect(byHeadline!.excerpt).toBeUndefined();
  });

  it('stays quick over a long history', () => {
    const many: ProductRelease[] = Array.from({ length: 2000 }, (_, index) => ({
      version: `3.${2000 - index}.0`,
      date: '2027-01-01',
      summary: `Release alpha${index}`,
      highlights: [{ title: `Thing ${index}`, description: 'A description of some length, to be searched.' }],
    }));
    const started = performance.now();
    expect(searchReleases(many, 'release alpha1999')).toHaveLength(1);
    expect(searchReleases(many, 'description')).toHaveLength(2000);
    // Generous: the point is that it is nowhere near a wait, not a benchmark.
    expect(performance.now() - started).toBeLessThan(1000);
  });
});
