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

const isCapital = (char: string) => char !== char.toLowerCase();

/** Whether a word starts here: after a separator, or at a capital inside a name written as one word
 *  ("OrderService", "PaymentsAPI", "HTTPServer"). Asked of the text as it is written, before `fold`. */
function isWordStart(text: string, index: number): boolean {
  if (index === 0) return true;
  const before = text[index - 1]!;
  if (SEPARATORS.has(before)) return true;
  if (!isCapital(text[index]!)) return false;
  const after = text[index + 1];
  return !isCapital(before) || (after !== undefined && after !== after.toUpperCase());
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
  let best = matchFrom(q, t, text, 0);
  if (!best) return null;
  // A walk takes the first place each letter could stand: from the start, "app" is the A of "Add" and
  // the pp of "Web App". Every later word that begins with the same letter is tried as well.
  for (let i = (best.indices[0] ?? t.length) + 1; i < t.length; i += 1) {
    if (t[i] !== t[best.indices[0]!] || !isWordStart(text, i)) continue;
    const match = matchFrom(q, t, text, i);
    if (!match) break;
    if (match.score > best.score) best = match;
  }
  // All of it together inside a word is what was meant, over the same letters spread about:
  // "service" in "salesservice" is not the s of "sales".
  const together = t.indexOf(q);
  if (together > 0) {
    const match = matchFrom(q, t, text, together, true);
    if (match && (match.score > best.score || isScattered(text, best.indices))) best = match;
  }
  return best;
}

/**
 * One walk through `t` (both already folded; `text` is `t` as it is written), taking no letter from
 * before `from`. `held` takes the first letter from exactly there.
 */
function matchFrom(q: string, t: string, text: string, from: number, held = false): FuzzyMatch | null {
  const indices: number[] = [];
  let score = 0;
  let cursor = from;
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
      score += CONSECUTIVE + (isWordStart(text, at) ? WORD_START : 0);
    } else if (held && prev < 0) {
      at = from;
      score += isWordStart(text, at) ? WORD_START : PLAIN;
    } else {
      let wordStart = -1;
      for (let i = cursor; i < t.length; i += 1) {
        if (t[i] === char && isWordStart(text, i)) {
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
  // One letter and then a jump ("app" as Add Payment Provider) is initials, not the start of a name.
  if (indices[0] === 0 && (indices.length === 1 || indices[1] === 1)) score += PREFIX_BONUS;
  // A shorter candidate wins a tie: "Add Note" over "Add Note to connector".
  score -= t.length * 0.01;
  return { score, indices };
}

/** What ranking reads of an entry: a list that is not commands (the topics of a cluster) is searched the same way. */
export type Rankable = Pick<CommandOption, 'title' | 'keywords' | 'handicap'>;

export interface RankedEntry<T extends Rankable> {
  entry: T;
  score: number;
  /** Highlight positions in `entry.title` — empty when the hit came from a keyword. */
  indices: number[];
  /**
   * The keyword that answered, when the title could not have: "kafka" for Add Queue. What the row
   * shows so a result whose name has none of the typed letters still says why it is there.
   */
  via?: string;
  /** A guess at what was meant: the letters are only scattered through the title, or one slip was forgiven. */
  guess?: true;
}

/** A keyword hit is a good hit, but a title hit should win a tie. */
const KEYWORD_PENALTY = 2;

/**
 * A name typed to its end, over a longer one that only begins with it: "internet" is Internet, and stays
 * so however often Internet Gateway is added. More than the largest frequency nudge (`history.ts`).
 */
const WHOLE_NAME_BONUS = 3;

/** Whether `query` is all of a title, with or without the "Add" every shape's begins with. */
function isWholeName(query: string, title: string): boolean {
  const [q, t] = [foldQuery(query), fold(title)];
  return t === q || t === `add ${q}`;
}

/** Fewer letters than this together inside a word say nothing: "go" is in Category and in Hexagonal. */
const TELLING_RUN = 3;

/**
 * Whether a match is letters picked out of the middle of words: "redis" out of c-RED-ent-I-al-S. All of
 * them together is no guess wherever they stand ("base" in Database), and neither are several runs
 * that each start a word ("ds" for Data Store). In a name a person gave (`named`) even two together
 * say something: "db" is the end of "ordersdb".
 */
function isScattered(text: string, indices: number[], named = false): boolean {
  let runs = 0;
  let inside = false;
  indices.forEach((at, i) => {
    if (indices[i - 1] === at - 1) return;
    runs += 1;
    if (!isWordStart(text, at)) inside = true;
  });
  return inside && (runs > 1 || (!named && indices.length < TELLING_RUN));
}

function scoreEntry<T extends Rankable>(query: string, entry: T, named: boolean): RankedEntry<T> | null {
  const title = fuzzyMatch(query, entry.title);
  const scattered = title !== null && isScattered(entry.title, title.indices, named);
  const whole = title !== null && isWholeName(query, entry.title) ? WHOLE_NAME_BONUS : 0;
  let best: RankedEntry<T> | null = title ? { entry, score: title.score + whole, indices: title.indices, ...(scattered ? { guess: true as const } : {}) } : null;
  for (const keyword of entry.keywords ?? []) {
    const match = fuzzyMatch(query, keyword);
    // Letters scattered through a title are at least shown, marked, where they stand. A keyword is only
    // ever read as the reason ("matches credentials"), and "redis" is no reason to add a Secret.
    if (!match || isScattered(keyword, match.indices, named)) continue;
    const score = match.score - KEYWORD_PENALTY;
    // `via` only where the title does not show what was typed: "Add Data Store" needs no telling why
    // it answers "data", though its keyword "database" is what scored. And a word outdoes letters
    // picked out of the title, however well those did: "color" is a word for Colour, not a guess at it.
    if (!best || best.guess || score > best.score) best = { entry, score, indices: [], ...(title && !scattered ? {} : { via: keyword }) };
  }
  return best;
}

/**
 * Orders `entries` for a query. An empty query keeps the caller's order (the registry's grouped
 * order) and matches everything; otherwise entries that don't match are dropped and the rest are
 * sorted by score, stable, so registry order still breaks ties. What only has the letters scattered
 * through it is a guess, and a real match is never joined by one: "dns" is DNS, and not also Event
 * Schema for its d, n and s. `named` says which entries go by a name a person gave.
 */
export function rank<T extends Rankable>(
  query: string,
  entries: T[],
  bonus: (entry: T) => number = () => 0,
  named: (entry: T) => boolean = () => false,
): RankedEntry<T>[] {
  if (!query.trim()) return entries.map((entry) => ({ entry, score: 0, indices: [] }));
  const ranked: RankedEntry<T>[] = [];
  for (const entry of entries) {
    const scored = scoreEntry(query, entry, named(entry));
    if (scored) ranked.push({ ...scored, score: scored.score + bonus(entry) - (entry.handicap ?? 0) });
  }
  const real = ranked.filter((row) => !row.guess);
  return (real.length > 0 ? real : ranked).sort((a, b) => b.score - a.score);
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
      ranked.push({ entry, score: base, indices: [], guess: true });
      continue;
    }
    const via = entry.keywords?.find((keyword) => nearText(typed, keyword));
    if (via !== undefined) ranked.push({ entry, score: base - KEYWORD_PENALTY, indices: [], via, guess: true });
  }
  return ranked.sort((a, b) => b.score - a.score);
}
