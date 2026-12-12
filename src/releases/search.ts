import { articleLines, readArticle } from './article';
import type { ProductRelease, ReleaseNotes } from './types';

/*
 * Finding a release by what it says: its version, its date, its headline and introduction, its
 * highlights and, once they have arrived, its notes. Local and plain: every word asked for must be
 * somewhere in the release, in any order, whatever the case. No ranking: the history stays in the
 * order it happened, with the releases that do not match left out.
 */

export interface ReleaseMatch {
  release: ProductRelease;
  /**
   * The line that matched, when it is not one the row already shows (its version, date and
   * headline): a highlight, or a line of the notes. Shown under the row so the match explains itself.
   */
  excerpt?: string;
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

/** The words of a query, lowercased. `v1.20` asks for `1.20`: nobody means the letter. */
export function searchTerms(query: string): string[] {
  return query
    .toLowerCase()
    .split(/\s+/)
    .map((term) => term.replace(/^v(?=\d)/, ''))
    .filter(Boolean);
}

interface Haystack {
  /** What the row itself shows. */
  shown: string;
  /** Each further line that can explain a match, as written. */
  lines: string[];
}

const shownOf = (release: ProductRelease): string => {
  const month = release.date ? `${MONTHS[Number(release.date.slice(5, 7)) - 1] ?? ''} ${release.date.slice(0, 4)}` : '';
  return `${release.version} ${release.date ?? ''} ${month} ${release.summary ?? ''}`.toLowerCase();
};

const linesOf = (release: ProductRelease, notes: ReleaseNotes | null): string[] => [
  ...(release.introduction ? release.introduction.split(/\n+/) : []),
  ...release.highlights.map((highlight) => (highlight.description ? `${highlight.title}: ${highlight.description}` : highlight.title)),
  ...(notes?.[release.version] ? articleLines(readArticle(notes[release.version]!, release.version)) : []),
];

// Read once per release and per set of notes: typing a query reads nothing again.
const cache = new WeakMap<ProductRelease, { notes: ReleaseNotes | null; haystack: Haystack }>();

function haystackOf(release: ProductRelease, notes: ReleaseNotes | null): Haystack {
  const kept = cache.get(release);
  if (kept && kept.notes === notes) return kept.haystack;
  const haystack = { shown: shownOf(release), lines: linesOf(release, notes) };
  cache.set(release, { notes, haystack });
  return haystack;
}

const EXCERPT = 120;

/** A line cut to a readable length around the first place it matched. */
function excerptOf(line: string, term: string): string {
  if (line.length <= EXCERPT) return line;
  const at = Math.max(0, line.toLowerCase().indexOf(term));
  const from = Math.max(0, Math.min(at - 32, line.length - EXCERPT));
  // Cut at a space, so no word is shown in half.
  const start = from === 0 ? 0 : line.indexOf(' ', from) + 1;
  const end = start + EXCERPT >= line.length ? line.length : line.lastIndexOf(' ', start + EXCERPT);
  return `${start > 0 ? '…' : ''}${line.slice(start, end)}${end < line.length ? '…' : ''}`;
}

/**
 * The releases that say every word of `query`, in the order given. An empty query is every release.
 * `notes` is null until the notes have arrived; a search before then is of everything else.
 */
export function searchReleases(releases: ProductRelease[], query: string, notes: ReleaseNotes | null = null): ReleaseMatch[] {
  const terms = searchTerms(query);
  if (terms.length === 0) return releases.map((release) => ({ release }));
  const matches: ReleaseMatch[] = [];
  for (const release of releases) {
    const { shown, lines } = haystackOf(release, notes);
    const lowered = lines.map((line) => line.toLowerCase());
    if (!terms.every((term) => shown.includes(term) || lowered.some((line) => line.includes(term)))) continue;
    // Explain the first word the row itself does not show.
    const unseen = terms.find((term) => !shown.includes(term));
    const at = unseen === undefined ? -1 : lowered.findIndex((line) => line.includes(unseen));
    matches.push(at < 0 ? { release } : { release, excerpt: excerptOf(lines[at]!, unseen!) });
  }
  return matches;
}
