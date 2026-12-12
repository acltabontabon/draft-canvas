/**
 * Java source as tokens: one pass over the text, each character looked at once.
 *
 * This is not a compiler's lexer. It knows what has to be known so that nothing inside a comment, a
 * string, a text block or a character literal is ever taken for code: an annotation written in a
 * comment is a comment. Everything else is an identifier, a number or one character of punctuation.
 * Brackets are paired once, here, so whoever reads the tokens steps over a body in one move and no
 * reading ever nests a loop inside a loop.
 *
 * It does not fail. A comment or a string that never ends runs to the end of the file and is said
 * to (`unterminated`); brackets that stop pairing are said to at the token where they do (`broken`),
 * and what was paired before it stands. `work` counts the steps taken, for the tests that hold this
 * to time in proportion to the text.
 */

export const IDENT = 1;
export const STRING = 2;
export const CHAR = 3;
export const NUMBER = 4;
export const PUNCT = 5;

export interface Tokens {
  readonly text: string;
  readonly count: number;
  readonly kind: readonly number[];
  readonly start: readonly number[];
  readonly end: readonly number[];
  readonly line: readonly number[];
  /** The character code of a punctuation token, `0` for any other. */
  readonly code: readonly number[];
  /** For a bracket, the token it pairs with; `-1` for any other token and for a bracket with no pair. */
  readonly pair: readonly number[];
  /**
   * Where brackets stop pairing, or `-1`: the first closing bracket that closes nothing or the wrong
   * thing, or `count` when brackets are still open at the end. Nothing at or after it is paired.
   */
  readonly broken: number;
  /** A comment, a string or a text block ran to the end of the file. */
  readonly unterminated: boolean;
  readonly work: number;
}

const LF = 0x0a;
const QUOTE = 0x22;
const APOSTROPHE = 0x27;
const BACKSLASH = 0x5c;
const SLASH = 0x2f;
const STAR = 0x2a;

const isSpace = (code: number): boolean => code === 0x20 || code === 0x09 || code === 0x0d || code === 0x0c;
const isDigit = (code: number): boolean => code >= 0x30 && code <= 0x39;
/** A letter, `_`, `$`, or anything outside ASCII: a name is in whatever script it was written in. */
const startsName = (code: number): boolean => (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a) || code === 0x5f || code === 0x24 || code > 0x7f;

const OPENERS = new Map([[0x28, 0x29], [0x5b, 0x5d], [0x7b, 0x7d]]);
const CLOSERS = new Set([0x29, 0x5d, 0x7d]);

/**
 * What a line end written as a Unicode escape (`\u000a`) becomes: it ends a comment and a string as
 * a line end does, and is not counted as a line, so a line number is still the line of the file.
 */
const ESCAPED_LINE_END = 0xe000;

/**
 * `text` with its Unicode escapes translated, as the Java language does before anything else is
 * read (JLS 3.3): `\u0041` is `A`, and `\u002f\u002a` opens a comment. A backslash begins an escape
 * only when an even number of backslashes stand before it; what an escape produces takes no part in
 * another. One pass, forward. `marked` says an escaped line end is in the result.
 */
export function translateEscapes(text: string): { text: string; marked: boolean } {
  if (!text.includes('\\u')) return { text, marked: false };
  const mark = String.fromCharCode(ESCAPED_LINE_END);
  // The mark is this reader's own: a file that holds the character itself does not get to use it.
  const raw = text.includes(mark) ? text.split(mark).join('\ufffd') : text;
  let out = '';
  let from = 0;
  let slashes = 0;
  let marked = false;
  for (let at = 0; at < raw.length; at += 1) {
    if (raw.charCodeAt(at) !== BACKSLASH) {
      slashes = 0;
      continue;
    }
    if (slashes % 2 === 0 && raw.charCodeAt(at + 1) === 0x75) {
      let digits = at + 1;
      while (raw.charCodeAt(digits) === 0x75) digits += 1;
      const hex = raw.slice(digits, digits + 4);
      if (hex.length === 4 && /^[0-9a-fA-F]{4}$/.test(hex)) {
        const value = parseInt(hex, 16);
        const lineEnd = value === LF || value === 0x0d;
        if (lineEnd) marked = true;
        out += raw.slice(from, at) + (lineEnd ? mark : String.fromCharCode(value));
        from = digits + 4;
        at = from - 1;
        slashes = 0;
        continue;
      }
    }
    slashes += 1;
  }
  return { text: out + raw.slice(from), marked };
}

/** `text` as tokens. `marked` when it is the result of `translateEscapes` and holds an escaped line end. */
export function tokenize(text: string, marked = false): Tokens {
  const kind: number[] = [];
  const start: number[] = [];
  const end: number[] = [];
  const line: number[] = [];
  const code: number[] = [];
  const length = text.length;
  let at = 0;
  let row = 1;
  let work = 0;
  let unterminated = false;
  const push = (what: number, from: number, to: number, startRow: number, char = 0): void => {
    kind.push(what);
    start.push(from);
    end.push(to);
    line.push(startRow);
    code.push(char);
  };
  while (at < length) {
    work += 1;
    const char = text.charCodeAt(at);
    if (char === LF) {
      row += 1;
      at += 1;
      continue;
    }
    if (isSpace(char) || (marked && char === ESCAPED_LINE_END)) {
      at += 1;
      continue;
    }
    if (char === SLASH && text.charCodeAt(at + 1) === SLASH) {
      let stop = text.indexOf('\n', at);
      if (stop === -1) stop = length;
      // An escaped line end ends the comment too: looked for only within the line, so each character is passed once.
      if (marked) for (let index = at; index < stop; index += 1) if (text.charCodeAt(index) === ESCAPED_LINE_END) stop = index;
      work += stop - at;
      at = stop;
      continue;
    }
    if (char === SLASH && text.charCodeAt(at + 1) === STAR) {
      const stop = text.indexOf('*/', at + 2);
      const to = stop === -1 ? length : stop + 2;
      if (stop === -1) unterminated = true;
      for (let index = at; index < to; index += 1) if (text.charCodeAt(index) === LF) row += 1;
      work += to - at;
      at = to;
      continue;
    }
    if (char === QUOTE && text.charCodeAt(at + 1) === QUOTE && text.charCodeAt(at + 2) === QUOTE) {
      // A text block: to the next `"""` that no backslash stands before.
      const from = at;
      const startRow = row;
      at += 3;
      let closed = false;
      while (at < length) {
        work += 1;
        const inside = text.charCodeAt(at);
        if (inside === BACKSLASH) {
          if (text.charCodeAt(at + 1) === LF) row += 1;
          at += 2;
          continue;
        }
        if (inside === LF) row += 1;
        if (inside === QUOTE && text.charCodeAt(at + 1) === QUOTE && text.charCodeAt(at + 2) === QUOTE) {
          at += 3;
          closed = true;
          break;
        }
        at += 1;
      }
      if (!closed) {
        at = length;
        unterminated = true;
      }
      push(STRING, from, at, startRow);
      continue;
    }
    if (char === QUOTE || char === APOSTROPHE) {
      // A string or a character: to its closing quote, and never past the end of its line.
      const from = at;
      at += 1;
      while (at < length) {
        work += 1;
        const inside = text.charCodeAt(at);
        if (inside === BACKSLASH && text.charCodeAt(at + 1) !== LF) {
          at += 2;
          continue;
        }
        if (inside === LF || (marked && inside === ESCAPED_LINE_END)) break;
        at += 1;
        if (inside === char) break;
      }
      push(char === QUOTE ? STRING : CHAR, from, Math.min(at, length), row);
      at = Math.min(at, length);
      continue;
    }
    if (startsName(char)) {
      const from = at;
      at += 1;
      while (at < length) {
        const next = text.charCodeAt(at);
        if (!startsName(next) && !isDigit(next)) break;
        at += 1;
      }
      work += at - from;
      push(IDENT, from, at, row);
      continue;
    }
    if (isDigit(char)) {
      const from = at;
      at += 1;
      while (at < length) {
        const next = text.charCodeAt(at);
        // Digits, the letters of a radix, an exponent or a suffix, `_`, and a `.` a digit follows.
        if (!(isDigit(next) || (next >= 0x41 && next <= 0x5a) || (next >= 0x61 && next <= 0x7a) || next === 0x5f || (next === 0x2e && isDigit(text.charCodeAt(at + 1))))) break;
        at += 1;
      }
      work += at - from;
      push(NUMBER, from, at, row);
      continue;
    }
    push(PUNCT, at, at + 1, row, char);
    at += 1;
  }

  // Brackets, paired in one pass. The first closer that closes nothing, or the wrong thing, is
  // where pairing stops: what follows it cannot be told apart from what was meant.
  const count = kind.length;
  const pair = new Array<number>(count).fill(-1);
  const open: number[] = [];
  let broken = -1;
  for (let index = 0; index < count; index += 1) {
    work += 1;
    const char = code[index]!;
    if (char === 0) continue;
    if (OPENERS.has(char)) open.push(index);
    else if (CLOSERS.has(char)) {
      const opener = open[open.length - 1];
      if (opener === undefined || OPENERS.get(code[opener]!) !== char) {
        broken = index;
        break;
      }
      open.pop();
      pair[opener] = index;
      pair[index] = opener;
    }
  }
  // Brackets still open at the end close nothing: everything was paired that could be, and the end
  // of the text is where it stops making sense.
  if (broken === -1 && open.length > 0) broken = count;
  return { text, count, kind, start, end, line, code, pair, broken, unterminated, work };
}

/** The text of token `index`, as written. */
export function word(tokens: Tokens, index: number): string {
  return index >= 0 && index < tokens.count ? tokens.text.slice(tokens.start[index]!, tokens.end[index]!) : '';
}

/** Whether token `index` is the punctuation `char`. */
export function isPunct(tokens: Tokens, index: number, char: string): boolean {
  return index >= 0 && index < tokens.count && tokens.code[index] === char.charCodeAt(0);
}

/** Whether token `index` is the identifier `name`. */
export function isWord(tokens: Tokens, index: number, name: string): boolean {
  return index >= 0 && index < tokens.count && tokens.kind[index] === IDENT && tokens.end[index]! - tokens.start[index]! === name.length && tokens.text.startsWith(name, tokens.start[index]!);
}

/** Strings longer than this are not names, topics, paths or addresses: they are not read. */
export const MAX_LITERAL = 400;

const ESCAPES: Readonly<Record<string, string>> = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', s: ' ', '0': '\0', '"': '"', "'": "'", '\\': '\\' };

/**
 * What the string or character literal at `index` says, or `null` when it is a text block, is not
 * closed, or is longer than anything this reader keeps. `'…'` reads as a string too, for a Gradle
 * script, where it is one.
 */
export function literal(tokens: Tokens, index: number): string | null {
  const what = tokens.kind[index];
  if (what !== STRING && what !== CHAR) return null;
  const from = tokens.start[index]!;
  const to = tokens.end[index]!;
  const quote = tokens.text[from]!;
  if (to - from < 2 || to - from > MAX_LITERAL + 2 || tokens.text[to - 1] !== quote || tokens.text.startsWith('"""', from)) return null;
  const raw = tokens.text.slice(from + 1, to - 1);
  if (!raw.includes('\\')) return raw;
  let out = '';
  for (let at = 0; at < raw.length; at += 1) {
    const char = raw[at]!;
    if (char !== '\\') {
      out += char;
      continue;
    }
    const next = raw[at + 1];
    if (next === undefined) return null;
    if (next === 'u') {
      const hex = raw.slice(at + 2, at + 6);
      if (!/^[0-9a-fA-F]{4}$/.test(hex)) return null;
      out += String.fromCharCode(parseInt(hex, 16));
      at += 5;
    } else if (Object.hasOwn(ESCAPES, next)) {
      out += ESCAPES[next]!;
      at += 1;
    } else return null;
  }
  return out;
}
