import type { CommandOption } from './types';

/**
 * A small, dependency-free fuzzy matcher — the whole of what `⌘K` needs. Every query character
 * must appear in order; what varies is how much each hit is worth. Word starts and runs of
 * consecutive characters score high, so "db" lands on **D**ata **B**ase-ish keywords and "conn"
 * lands on **Conn**ect before anything that merely contains those letters somewhere. Deliberately
 * not a library: `tests/privacy.test.ts` keeps the dependency list short on purpose, and a
 * command list of a few dozen entries never needs more than this.
 */
export interface FuzzyMatch {
  score: number;
  /** Indices into the matched text, for highlighting. */
  indices: number[];
}

const WORD_START = 3;
const CONSECUTIVE = 2;
const PLAIN = 1;
/**
 * Typing the start of a name is the strongest signal a query carries — "spot" means Spotlight,
 * "data sto" means the node called Data Store — so a prefix hit outweighs both a keyword hit and
 * the largest frequency nudge history can add (see `history.ts`).
 */
const PREFIX_BONUS = 4;
const GAP_PENALTY = 0.5;
const MAX_GAP_PENALTY = 3;

/** What separates words, in a name or in what was typed: "load-balancer", "event_bus", "Node.js". */
const SEPARATORS = new Set([' ', '-', '_', '/', '.', '…', ' ']);

/**
 * An apostrophe, straight or typographic. The app writes "What’s new"; a keyboard types "what's
 * new", and plenty of people type "whats new". All three are the same words, so an apostrophe typed
 * is matched to either kind where the name has one, and otherwise passed over like a separator.
 * Kept apart from `SEPARATORS`: the letter after one does not start a word.
 */
const APOSTROPHES = new Set(["'", '’', 'ʼ']);

function isWordStart(text: string, index: number): boolean {
  return index === 0 || SEPARATORS.has(text[index - 1]!);
}

const MARKS = /\p{M}+/gu;

/** Plain ASCII needs no folding beyond its case: the common case, and the fast one. */
function isAscii(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) if (text.charCodeAt(i) > 0x7f) return false;
  return true;
}

/**
 * Whether a character is a Latin letter that may carry an accent to fold: Latin-1, Latin Extended-A
 * and -B, and Latin Extended Additional (Vietnamese). Only these: in other scripts the same
 * decomposition changes the letter itself. A Korean syllable comes apart into its sounds, and a
 * voiced kana would become its unvoiced one, so those are compared as they are written.
 */
function isAccentedLatin(code: number): boolean {
  return (code >= 0xc0 && code <= 0x24f) || (code >= 0x1e00 && code <= 0x1eff);
}

/**
 * `text` as the matcher compares it: lower case, accents folded onto their letters ("Café" is
 * "cafe"). One character out for each one in, so a match's indices still point into the original
 * and highlight the right letters.
 */
export function fold(text: string): string {
  if (isAscii(text)) return text.toLowerCase();
  let folded = '';
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]!;
    // The letter under an accent is the first character of the decomposed form.
    const base = (isAccentedLatin(char.charCodeAt(0)) ? char.normalize('NFD')[0] ?? char : char).toLowerCase();
    // A character whose lower case is longer than itself ("İ") is kept as it is, to hold the length.
    folded += base.length === 1 ? base : char;
  }
  return folded;
}

/**
 * What was typed, folded the same way. Composed first, so an accent typed as a separate mark is the
 * same letter as one typed whole; a query has no indices to keep, so a mark left over just goes.
 */
function foldQuery(query: string): string {
  const trimmed = query.trim();
  return isAscii(trimmed) ? trimmed.toLowerCase() : fold(trimmed.normalize('NFC')).replace(MARKS, '');
}

export function fuzzyMatch(query: string, text: string): FuzzyMatch | null {
  const q = foldQuery(query);
  if (!q) return { score: 0, indices: [] };
  const t = fold(text);
  const indices: number[] = [];
  let score = 0;
  let cursor = 0;
  let prev = -1;

  for (const char of q) {
    // A separator in what was typed is how the person spells the name, not a letter the name has to
    // have: "load-balancer" and "loadbalancer" both mean Load Balancer. It is matched where it
    // stands next in the text (so "node.js" keeps its run) and otherwise passed over.
    const apostrophe = APOSTROPHES.has(char);
    if (apostrophe || SEPARATORS.has(char)) {
      const next = prev >= 0 ? t[prev + 1] : undefined;
      if (next !== undefined && (next === char || (apostrophe && APOSTROPHES.has(next)))) {
        prev += 1;
        cursor = prev + 1;
        indices.push(prev);
      }
      continue;
    }
    // Best candidate, in order: continue the current run; a fresh word start; anything.
    let at = -1;
    if (prev >= 0 && t[prev + 1] === char) {
      at = prev + 1;
      score += CONSECUTIVE + (isWordStart(t, at) ? WORD_START : 0);
    } else {
      let wordStart = -1;
      for (let i = cursor; i < t.length; i += 1) {
        if (t[i] === char && isWordStart(t, i)) {
          wordStart = i;
          break;
        }
      }
      if (wordStart >= 0) {
        at = wordStart;
        score += WORD_START;
      } else {
        at = t.indexOf(char, cursor);
        if (at < 0) return null;
        score += PLAIN;
      }
      if (prev >= 0) score -= Math.min(MAX_GAP_PENALTY, (at - prev - 1) * GAP_PENALTY);
    }
    indices.push(at);
    prev = at;
    cursor = at + 1;
  }

  if (indices.length === 0) return { score: 0, indices };
  if (indices[0] === 0) score += PREFIX_BONUS;
  // A shorter candidate wins a tie: "Add Note" over "Add Note to connector".
  score -= t.length * 0.01;
  return { score, indices };
}

export interface RankedEntry<T extends CommandOption> {
  entry: T;
  score: number;
  /** Highlight positions in `entry.title` — empty when the hit came from a keyword. */
  indices: number[];
  /**
   * The keyword that answered, when the title could not have: "kafka" for Add Queue. What the row
   * shows so a result whose name has none of the typed letters still says why it is there.
   */
  via?: string;
}

/** A keyword hit is a good hit, but a title hit should win a tie. */
const KEYWORD_PENALTY = 2;

/**
 * What a title earns for being typed from the start of the name in it: "tls" in "Add TLS
 * Certificate". `fuzzyMatch` gives the prefix bonus only at the first character, which every "Add
 * …" title spends on its verb, while a keyword is nothing but a name and always earns it. So a
 * keyword that began with what was typed outranked the command actually called that: "tls" led
 * with Add Reverse Proxy, for its keyword "tls termination", over Add TLS Certificate.
 */
function nameBonus(entry: CommandOption, title: FuzzyMatch): number {
  return entry.nameStart !== undefined && entry.nameStart > 0 && title.indices[0] === entry.nameStart ? PREFIX_BONUS : 0;
}

function scoreEntry<T extends CommandOption>(query: string, entry: T): RankedEntry<T> | null {
  const title = fuzzyMatch(query, entry.title);
  let best: RankedEntry<T> | null = title ? { entry, score: title.score + nameBonus(entry, title), indices: title.indices } : null;
  for (const keyword of entry.keywords ?? []) {
    const match = fuzzyMatch(query, keyword);
    if (!match) continue;
    const score = match.score - KEYWORD_PENALTY;
    // `via` only where the title has none of what was typed: "Add Data Store" needs no telling why
    // it answers "data", though its keyword "database" is what scored.
    if (!best || score > best.score) best = { entry, score, indices: [], ...(title ? {} : { via: keyword }) };
  }
  return best;
}

/**
 * Orders `entries` for a query. An empty query keeps the caller's order (the registry's grouped
 * order) and matches everything; otherwise entries that don't match are dropped and the rest are
 * sorted by score, stable, so registry order still breaks ties.
 */
export function rank<T extends CommandOption>(
  query: string,
  entries: T[],
  bonus: (entry: T) => number = () => 0,
): RankedEntry<T>[] {
  if (!query.trim()) return entries.map((entry) => ({ entry, score: 0, indices: [] }));
  const ranked: RankedEntry<T>[] = [];
  for (const entry of entries) {
    const scored = scoreEntry(query, entry);
    if (scored) ranked.push({ ...scored, score: scored.score + bonus(entry) - (entry.handicap ?? 0) });
  }
  return ranked.sort((a, b) => b.score - a.score);
}

/**
 * A slip of the finger is forgiven only in a word long enough that one wrong letter still leaves
 * it recognisable: "arrnage" is Arrange, but "cat" one letter off is a dozen other words.
 */
const TYPO_MIN_LENGTH = 5;
/** Below every real match: a forgiven typo never outranks a name that was typed right. */
const TYPO_SCORE = 1;

/** Whether `a` and `b` are the same, or one slip apart: a letter wrong, missing or extra, or two neighbours swapped. */
function withinOneEdit(a: string, b: string): boolean {
  if (a === b) return true;
  const gap = a.length - b.length;
  if (gap > 1 || gap < -1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i += 1;
  if (gap === 0) {
    // One letter wrong, or this one and the next swapped.
    if (a.slice(i + 1) === b.slice(i + 1)) return true;
    return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);
  }
  // One letter missing from the shorter.
  return gap === 1 ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

const wordsOf = (text: string) => fold(text).split(/[\s\-_/.…]+/).filter(Boolean);

/** Whether `typed` is `word`, or the start of it, give or take one slip. The first letter has to be right. */
function nearWord(typed: string, word: string): boolean {
  if (typed[0] !== word[0]) return false;
  if (typed.length < TYPO_MIN_LENGTH) return word.startsWith(typed);
  // As much of the word as was typed, one letter either way for the slip itself.
  for (let length = typed.length - 1; length <= typed.length + 1; length += 1) {
    if (length <= word.length && withinOneEdit(typed, word.slice(0, length))) return true;
  }
  return false;
}

function nearText(typed: string[], text: string): boolean {
  const words = wordsOf(text);
  return typed.every((word) => words.some((candidate) => nearWord(word, candidate)));
}

/**
 * The fallback for a query `rank` found nothing for: entries whose title or keyword is what was
 * typed with one slip in it ("paymnt", "arrnage"). Only ever a second try, so a typo's guess never
 * sits among real matches; it asks for a word of five letters or more with the right first letter,
 * and every other word typed has to start a word of the same text. Work is bounded by the entries
 * and the length of the query, and the order is `entries`' own, title hits first.
 */
export function rankLoose<T extends CommandOption>(
  query: string,
  entries: T[],
  bonus: (entry: T) => number = () => 0,
): RankedEntry<T>[] {
  const typed = wordsOf(query);
  if (!typed.some((word) => word.length >= TYPO_MIN_LENGTH)) return [];
  const ranked: RankedEntry<T>[] = [];
  for (const entry of entries) {
    const base = TYPO_SCORE + bonus(entry) - (entry.handicap ?? 0);
    if (nearText(typed, entry.title)) {
      ranked.push({ entry, score: base, indices: [] });
      continue;
    }
    const via = entry.keywords?.find((keyword) => nearText(typed, keyword));
    if (via !== undefined) ranked.push({ entry, score: base - KEYWORD_PENALTY, indices: [], via });
  }
  return ranked.sort((a, b) => b.score - a.score);
}
