/**
 * `.gitignore`, read the way Git reads it, for the readers over a folder that are TypeScript (the
 * browser's, `sources/directoryReader.ts`, and the command line's, `cli/repo.ts`): what a project
 * keeps out of its repository is kept out of a listing too.
 *
 * The desktop app's reader has the same matcher in Rust (`src-tauri/src/sources/ignore.rs`), and
 * this follows it line for line: `tests/fixtures/source-reader/gitignore.json` is one set of
 * patterns both are run against. Where either differs from Git it hides more, never less: a
 * negation (`!keep.txt`) is skipped, and case is ignored everywhere, so the same folder lists the
 * same on every machine.
 */

/**
 * The most of one `.gitignore` that is read, the most patterns taken from it, and the longest a
 * pattern may be. A file past the first is read up to there; a pattern past the last is skipped.
 */
export const MAX_IGNORE_BYTES = 256 * 1024;
export const MAX_IGNORE_RULES = 1_000;
export const MAX_PATTERN_CHARS = 256;

/**
 * The most work spent deciding whether one path is ignored, counted in steps of the matcher and
 * never in time. Far past what a real project's patterns cost; a `.gitignore` written to make
 * matching slow runs out, and a path whose answer ran out is treated as ignored.
 */
export const MATCH_WORK = 200_000;

/** The work one listing may spend on `.gitignore` matching in all. Past it the listing stops, and says it is not complete. */
export const LIST_MATCH_WORK = 500_000_000;

/** What is left of the work one path may take. */
export interface Work {
  left: number;
}

/** Raised when `Work` runs out: the path is then ignored. */
const SPENT = Symbol('spent');

function step(work: Work): void {
  if (work.left <= 0) throw SPENT;
  work.left -= 1;
}

type Member = { first: number; last: number } | { test: (char: string) => boolean };
type Token = { kind: 'char'; char: string } | { kind: 'one' } | { kind: 'any' } | { kind: 'class'; negated: boolean; members: Member[] };

export interface Ignore {
  /** Its names between slashes, from its folder down; `null` is a `**`, any number of folders. */
  parts: (Token[] | null)[];
  /** Written with a trailing slash: folders only. */
  directories: boolean;
}

const ascii = (test: (code: number) => boolean) => (char: string) => char.length === 1 && test(char.charCodeAt(0));
const POSIX: Readonly<Record<string, (char: string) => boolean>> = {
  alnum: ascii((c) => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122)),
  alpha: ascii((c) => (c >= 65 && c <= 90) || (c >= 97 && c <= 122)),
  blank: (char) => char === ' ' || char === '\t',
  cntrl: ascii((c) => c < 32 || c === 127),
  digit: ascii((c) => c >= 48 && c <= 57),
  graph: ascii((c) => c > 32 && c < 127),
  lower: ascii((c) => c >= 97 && c <= 122),
  print: ascii((c) => c >= 32 && c < 127),
  punct: ascii((c) => (c > 32 && c < 48) || (c > 57 && c < 65) || (c > 90 && c < 97) || (c > 122 && c < 127)),
  space: ascii((c) => c === 32 || (c >= 9 && c <= 13)),
  upper: ascii((c) => c >= 65 && c <= 90),
  xdigit: ascii((c) => (c >= 48 && c <= 57) || (c >= 65 && c <= 70) || (c >= 97 && c <= 102)),
};

const point = (char: string): number => char.codePointAt(0)!;

/** A class, read from just inside its `[`. With it, where its `]` is; `null` when nothing closes it. */
function classOf(chars: readonly string[], start: number): { token: Token; close: number } | null {
  let i = start;
  const negated = chars[i] === '!' || chars[i] === '^';
  if (negated) i += 1;
  const first = i;
  const members: Member[] = [];
  for (;;) {
    let char = chars[i];
    if (char === undefined) return null;
    if (char === ']' && i > first) return { token: { kind: 'class', negated, members }, close: i };
    if (char === '[' && chars[i + 1] === ':') {
      const offset = chars.slice(i + 2).indexOf(']');
      if (offset < 0) return null;
      const close = i + 2 + offset;
      if (close > i + 2 && chars[close - 1] === ':') {
        const named = chars.slice(i + 2, close - 1).join('');
        if (!Object.hasOwn(POSIX, named)) return null;
        members.push({ test: POSIX[named]! });
        i = close + 1;
        continue;
      }
    }
    if (char === '\\') {
      i += 1;
      char = chars[i];
      if (char === undefined) return null;
    }
    const next = chars[i + 2];
    if (chars[i + 1] === '-' && next !== undefined && next !== ']') {
      i += 2;
      let last = chars[i]!;
      if (last === '\\') {
        i += 1;
        const escaped = chars[i];
        if (escaped === undefined) return null;
        last = escaped;
      }
      members.push({ first: point(char), last: point(last) });
    } else {
      members.push({ first: point(char), last: point(char) });
    }
    i += 1;
  }
}

/** One name of a pattern, in pieces; `null` where Git matches nothing with it. */
function tokensOf(name: string): Token[] | null {
  const chars = [...name];
  const tokens: Token[] = [];
  for (let i = 0; i < chars.length; i += 1) {
    const char = chars[i]!;
    if (char === '\\') {
      i += 1;
      const escaped = chars[i];
      if (escaped === undefined) return null;
      tokens.push({ kind: 'char', char: escaped });
    } else if (char === '?') {
      tokens.push({ kind: 'one' });
    } else if (char === '*') {
      if (tokens[tokens.length - 1]?.kind !== 'any') tokens.push({ kind: 'any' });
    } else if (char === '[') {
      const made = classOf(chars, i + 1);
      if (!made) return null;
      tokens.push(made.token);
      i = made.close;
    } else {
      tokens.push({ kind: 'char', char });
    }
  }
  return tokens;
}

/**
 * A line's pattern: Git drops the spaces at the end unless the last is escaped (`name\ `). What
 * counts as a space is spelled out, the same as in the Rust: `\s` would also take a byte-order
 * mark, and Rust's own idea of white space takes other characters.
 */
function patternText(raw: string): string {
  const line = raw.replace(/^[ \t\r\v\f]+/, '');
  const kept = line.replace(/[ \t\r\v\f]+$/, '');
  const escapes = kept.length - kept.replace(/\\+$/, '').length;
  return escapes % 2 === 1 && line.slice(kept.length).startsWith(' ') ? line.slice(0, kept.length + 1) : kept;
}

/** A line as Git reads it, or `null` for one that hides nothing: blank, a comment, a negation, or one Git matches nothing with. */
export function parseIgnore(raw: string): Ignore | null {
  let line = patternText(raw);
  if (line === '' || line.startsWith('#') || line.startsWith('!')) return null;
  let directories = line.endsWith('/');
  line = line.replace(/\/+$/, '');
  // `build/**` is everything inside `build`: the same as ignoring the folder itself.
  if (line.endsWith('/**')) {
    line = line.slice(0, -3);
    directories = true;
  }
  // A leading or middle slash anchors the pattern to its folder; a lone name matches anywhere.
  const anchored = line.includes('/');
  line = line.replace(/^\/+/, '');
  const names = line.split('/');
  if (line === '' || names.some((part) => part === '' || part === '..')) return null;
  const parts: (Token[] | null)[] = anchored ? [] : [null];
  for (const part of names) {
    if (part === '**') {
      parts.push(null);
      continue;
    }
    const tokens = tokensOf(part);
    if (!tokens) return null;
    parts.push(tokens);
  }
  return { parts, directories };
}

const sameLetter = (a: string, b: string): boolean => a === b || (a.length === 1 && b.length === 1 && a.charCodeAt(0) < 128 && b.charCodeAt(0) < 128 && a.toLowerCase() === b.toLowerCase());
const upper = (char: string): string => (char >= 'a' && char <= 'z' ? char.toUpperCase() : char);
const lowerOf = (char: string): string => (char >= 'A' && char <= 'Z' ? char.toLowerCase() : char);

/** Whether a piece takes the one character `char`, in either case. */
function takes(token: Token, char: string): boolean {
  if (token.kind === 'one' || token.kind === 'any') return true;
  if (token.kind === 'char') return sameLetter(token.char, char);
  const has = (c: string) => token.members.some((member) => ('test' in member ? member.test(c) : point(c) >= member.first && point(c) <= member.last));
  return (has(char) || has(lowerOf(char)) || has(upper(char))) !== token.negated;
}

/** Whether a name matches one name of a pattern: each piece takes one character, a `*` any run. Every step is taken from `work`. */
function nameMatches(tokens: readonly Token[], name: readonly string[], work: Work): boolean {
  // `*` and then letters only (`*.log`): the name ends with them, read from the end, one step a
  // letter. The same answer the general way below gives, without trying every place a `*` ends.
  if (tokens[0]?.kind === 'any' && tokens.slice(1).every((token) => token.kind === 'char')) {
    const rest = tokens.length - 1;
    if (rest > name.length) {
      step(work);
      return false;
    }
    for (let i = 1; i <= rest; i += 1) {
      step(work);
      if (!takes(tokens[tokens.length - i]!, name[name.length - i]!)) return false;
    }
    return true;
  }
  let p = 0;
  let t = 0;
  let star = -1;
  let retry = 0;
  while (t < name.length) {
    step(work);
    const token = tokens[p];
    if (token?.kind === 'any') {
      star = p;
      p += 1;
      retry = t;
    } else if (token && takes(token, name[t]!)) {
      p += 1;
      t += 1;
    } else if (star >= 0) {
      retry += 1;
      t = retry;
      p = star + 1;
    } else {
      return false;
    }
  }
  return tokens.slice(p).every((token) => token.kind === 'any');
}

/** Whether the path made of `names` (each already split into characters), from the pattern's folder down, is ignored. */
function ruleMatches(rule: Ignore, names: readonly (readonly string[])[], directory: boolean, work: Work): boolean {
  if (rule.directories && !directory) return false;
  // A lone name (`*.log`, `target/`), by far the most common pattern: it has to be the last name
  // of the path, wherever that is. The same answer the general way below gives.
  if (rule.parts.length === 2 && rule.parts[0] === null && rule.parts[1] !== null && names.length > 0) {
    step(work);
    return nameMatches(rule.parts[1]!, names[names.length - 1]!, work);
  }
  let matched = new Array<boolean>(names.length + 1).fill(false);
  matched[0] = true;
  for (const part of rule.parts) {
    const next = new Array<boolean>(names.length + 1).fill(false);
    for (let i = 0; i <= names.length; i += 1) {
      step(work);
      next[i] = part === null ? matched[i]! || (i > 0 && next[i - 1]!) : i > 0 && matched[i - 1]! && nameMatches(part, names[i - 1]!, work);
    }
    matched = next;
  }
  return matched[names.length]!;
}

/** `ruleMatches`, with work to spare: for one pattern on its own. */
export function ignoreMatches(rule: Ignore, names: readonly (readonly string[])[], directory: boolean): boolean {
  try {
    return ruleMatches(rule, names, directory, { left: MATCH_WORK });
  } catch (error) {
    if (error === SPENT) return true;
    throw error;
  }
}

/**
 * The patterns of one `.gitignore`, from its text. A byte-order mark at the very start is not part
 * of the first pattern (an editor on Windows puts one there, and Git reads past it).
 */
export function rulesOf(text: string): Ignore[] {
  const rules: Ignore[] = [];
  for (const line of (text.startsWith('\ufeff') ? text.slice(1) : text).split('\n')) {
    const pattern = line.endsWith('\r') ? line.slice(0, -1) : line;
    if ([...pattern].length > MAX_PATTERN_CHARS) continue;
    const rule = parseIgnore(pattern);
    if (rule) rules.push(rule);
    if (rules.length === MAX_IGNORE_RULES) break;
  }
  return rules;
}

/** The `.gitignore` files that apply where a walk stands: each with how many names deep its folder is. */
export interface Ignores {
  files: readonly { depth: number; rules: readonly Ignore[] }[];
}

export const NO_IGNORES: Ignores = { files: [] };

/** `ignores`, and the patterns of the folder `depth` names down. */
export function withIgnores(ignores: Ignores, depth: number, rules: readonly Ignore[]): Ignores {
  return rules.length === 0 ? ignores : { files: [...ignores.files, { depth, rules }] };
}

/** The work a listing has spent on matching so far: `ignored` adds what each path took. */
export interface Spent {
  work: number;
}

/**
 * Whether the path made of `names`, from the picked folder down, is ignored by any of them. A path
 * that could not be decided within `MATCH_WORK` is ignored: where this differs from Git it hides
 * more, never less.
 */
export function ignored(ignores: Ignores, names: readonly (readonly string[])[], directory: boolean, spent?: Spent): boolean {
  const work: Work = { left: MATCH_WORK };
  let answer = false;
  try {
    answer = ignores.files.some(({ depth, rules }) => names.length > depth && rules.some((rule) => ruleMatches(rule, names.slice(depth), directory, work)));
  } catch (error) {
    if (error !== SPENT) throw error;
    answer = true;
  }
  if (spent) spent.work += MATCH_WORK - work.left;
  return answer;
}
