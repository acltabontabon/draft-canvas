/**
 * How the library reads words, for indexing and for queries alike: one tokenizer, so a query
 * typed the way a name is written finds it whatever the name's case, accents or joining style.
 *
 * Deterministic and locale-free. Nothing here asks `Intl` or `localeCompare`: the desktop's WebKit
 * and the tests' Chromium ship different ICU data, and the same library must rank the same way on
 * both.
 */

const ASCII = /^[\x20-\x7e\t\n\r]*$/;

/** Longest word kept, in characters; anything longer is cut, not dropped. */
const MAX_WORD = 64;

/**
 * Text as the library compares it: compatibility-decomposed, accents taken off Latin, Greek and
 * Cyrillic letters, lower case, `ß` as `ss`, runs of whitespace as one space. `Café` and `cafe`
 * fold to the same thing. Marks that make another letter in other scripts (a kana's voicing mark,
 * a Devanagari vowel sign) are kept, recomposed.
 */
export function fold(text: string): string {
  // Most words are plain ASCII, which decomposition would leave as it is: skip it.
  if (ASCII.test(text)) return text.toLowerCase().replace(/\s+/g, ' ').trim();
  return text
    .normalize('NFKD')
    .replace(/([\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}])\p{M}+/gu, '$1')
    .normalize('NFC')
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/\s+/g, ' ')
    .trim();
}

/** A word as written: letters and digits joined by `_`, `-` or `.` (`payment_transactions`, `auth-token`). */
const JOINED = /[\p{L}\p{N}]+(?:[_.-][\p{L}\p{N}]+)*/gu;
/** The parts of one word: an acronym before a capitalised word, a capitalised or lower run, an upper run, digits. */
const PARTS = /\p{Lu}+(?=\p{Lu}\p{Ll})|\p{Lu}?\p{Ll}+|\p{Lu}+|\p{N}+|[\p{L}\p{N}]+/gu;

/**
 * The tokens a piece of text is found by: each part of every word (`PaymentAdapter` → `payment`,
 * `adapter`) and the word joined whole (`paymentadapter`, `payment_transactions` →
 * `paymenttransactions`), folded and without repeats, in first-seen order.
 */
export function tokensOf(text: string): string[] {
  const out = new Set<string>();
  for (const word of text.match(JOINED) ?? []) {
    const pieces = word.split(/[_.-]/);
    for (const piece of pieces) {
      for (const part of piece.match(PARTS) ?? []) {
        const token = fold(part).slice(0, MAX_WORD);
        if (token) out.add(token);
      }
    }
    const joined = fold(pieces.join('')).slice(0, MAX_WORD);
    if (joined) out.add(joined);
  }
  return [...out];
}

/**
 * What a query asks for: the parts of what was typed, each to be found as the start of a token.
 * `payment_trans` asks for `payment` and `trans`; `PaymentAdapter` for `payment` and `adapter`.
 */
export function termsOf(query: string): string[] {
  const out = new Set<string>();
  for (const word of query.match(JOINED) ?? []) {
    for (const piece of word.split(/[_.-]/)) {
      for (const part of piece.match(PARTS) ?? []) {
        const term = fold(part).slice(0, MAX_WORD);
        if (term) out.add(term);
      }
    }
  }
  return [...out];
}

/**
 * The small, fixed table of other names for the same technical thing. A query term that is one of
 * these also finds the others, and the result says it matched another name. Kept short on purpose:
 * only spellings people really use for one product or one idea, never related ideas.
 */
const ALIAS_GROUPS: readonly (readonly string[])[] = [
  ['k8s', 'kubernetes'],
  ['db', 'database'],
  ['pg', 'postgres', 'postgresql'],
  ['authn', 'authentication'],
  ['authz', 'authorization'],
  ['svc', 'service'],
  ['msg', 'message'],
  ['js', 'javascript'],
  ['ts', 'typescript'],
];

const ALIASES: ReadonlyMap<string, readonly string[]> = (() => {
  const map = new Map<string, string[]>();
  for (const group of ALIAS_GROUPS) {
    for (const word of group) map.set(word, group.filter((other) => other !== word));
  }
  return map;
})();

/**
 * What a query asks for, each term with the other names it may be found by (the term itself
 * first). A whole word with other names is asked for whole (`k8s` → `k8s` or `kubernetes`);
 * every other word by its parts.
 */
export function wantedOf(query: string): string[][] {
  const out: string[][] = [];
  const seen = new Set<string>();
  const add = (group: string[]) => {
    if (seen.has(group[0]!)) return;
    seen.add(group[0]!);
    out.push(group);
  };
  for (const word of query.match(JOINED) ?? []) {
    const whole = fold(word.replace(/[_.-]/g, '')).slice(0, MAX_WORD);
    const others = aliasesOf(whole);
    if (others.length > 0) {
      add([whole, ...others]);
      continue;
    }
    for (const term of termsOf(word)) add([term, ...aliasesOf(term)]);
  }
  return out;
}

/** The other names a whole query term may also be found by (`k8s` → `kubernetes`). */
export function aliasesOf(term: string): readonly string[] {
  return ALIASES.get(term) ?? [];
}

/** Code-point order of two folded strings: the same on every engine. */
export function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
