/**
 * What a Java file declares, read from its tokens: the package, the imports, the types with their
 * annotations and what they extend, their fields, and the signatures of their constructors and
 * methods. This is a shallow reader, not a parser of the language. It reads declarations; of a
 * method's body it looks only for a short list of calls by their shape (`CALLS`), and reads no
 * statement, no expression and no control flow.
 *
 * It was chosen over a full parser on purpose (the evaluation is in the change that added it): a
 * grammar-driven parser gives nothing for a file it cannot parse, and one unknown construct is the
 * whole file. This reader skips what it does not understand and says where (`skipped`); where
 * brackets stop pairing it stops and says where (`stoppedAt`), and what it read before stands.
 *
 * Every loop here moves forward over the tokens, and a body is stepped over through the pairing
 * the tokenizer made, so the work is in proportion to the text (`work`, held to that in
 * `tests/discovery/spring-readers.test.ts`). Depth is bounded where the text could nest without
 * end: types inside types, annotations inside annotations.
 *
 * What it cannot read: anything a compiler would have to work out. No type is inferred (`var`), no
 * inheritance is followed here, no generic is resolved past the names of its arguments, no
 * expression is evaluated past a string joined to constants, and nothing a preprocessor or an
 * annotation processor would generate is seen.
 */

import { IDENT, isPunct, isWord, literal, NUMBER, STRING, tokenize, translateEscapes, word, type Tokens } from './javaTokens';

/** A type as it is written where it is used: its name, and the names of its type arguments. */
export interface TypeRef {
  name: string;
  args: string[];
  /** Its arguments have arguments of their own, or a wildcard: more than their names would be needed to compare them. */
  deep?: true;
}

/** The value of an annotation's argument, a constant's initializer or a call's argument, as far as it is read. */
export type Value =
  | { is: 'string'; value: string }
  /** A constant or an enum constant by name: `Topics.ORDERS`, `RequestMethod.GET`. */
  | { is: 'name'; name: string }
  | { is: 'class'; name: string }
  /** Strings and constants joined with `+`. */
  | { is: 'concat'; parts: Value[] }
  | { is: 'array'; items: Value[] }
  | { is: 'annotation'; annotation: Annotation }
  /** `new OrderPlaced(…)`: the type made, and nothing of how. */
  | { is: 'new'; name: string }
  /** A whole number written out: `60000`, `5_000L`. */
  | { is: 'number'; value: number }
  /** Anything else: a number, a call, an expression. Not read. */
  | { is: 'other' };

export interface Annotation {
  /** As written, without the `@`: `Service`, `org.springframework.stereotype.Service`. */
  name: string;
  line: number;
  /** A single unnamed argument is under `value`. */
  args: Map<string, Value>;
}

export interface JavaParam {
  name: string;
  type: TypeRef;
  annotations: Annotation[];
}

export interface JavaField {
  name: string;
  type: TypeRef;
  annotations: Annotation[];
  modifiers: string[];
  line: number;
  initialized: boolean;
  /** What it is set to where it is declared, when that is read. */
  value?: Value;
}

/** One of the calls in `CALLS`, found in a method's body by its shape. */
export interface JavaCall {
  /** The name the chain of calls starts from: `kafkaTemplate` in `this.kafkaTemplate.send(…)`, `RestClient` in `RestClient.builder().baseUrl(…)`. `''` when it is not a plain name. */
  root: string;
  /** The calls between the root and this one: `['builder']`. */
  chain: string[];
  name: string;
  /** Its first arguments, as far as they are read. */
  args: Value[];
  line: number;
}

export interface JavaMethod {
  name: string;
  line: number;
  annotations: Annotation[];
  modifiers: string[];
  params: JavaParam[];
  /** Absent for a constructor. */
  returns?: TypeRef;
  calls: JavaCall[];
  /**
   * Names its body declares for itself: a local, a loop variable, a lambda's parameter. Found by
   * shape, and wide on purpose: a name wrongly taken for a local is left unresolved, never resolved
   * through a field it only shares a name with.
   */
  locals: string[];
  /** `this.field = name;` in its body, exactly that. `from` is `''` when the field is set to anything else. */
  assigns: { field: string; from: string }[];
}

export type TypeKind = 'class' | 'interface' | 'enum' | 'record' | 'annotation';

export interface JavaType {
  kind: TypeKind;
  name: string;
  /** With the types it is declared inside: `Orders.Line`. */
  qualified: string;
  /** The names of its type parameters: `T` of `Handler<T>`. */
  typeParams: string[];
  line: number;
  annotations: Annotation[];
  modifiers: string[];
  /** What it extends and implements, in the order written. */
  supers: TypeRef[];
  fields: JavaField[];
  methods: JavaMethod[];
  /** The calls in `CALLS` made where a field is set as it is declared, as a method named for the field. */
  initializers: JavaMethod[];
}

export interface JavaImport {
  name: string;
  isStatic: boolean;
  wildcard: boolean;
}

export interface JavaFile {
  package: string;
  packageLine: number;
  /** Annotations on the package declaration, as a `package-info.java` has them. */
  packageAnnotations: Annotation[];
  imports: JavaImport[];
  /** Every type declared, the ones inside others included. */
  types: JavaType[];
  /** The line reading stopped at, when the text stopped making sense: nothing after it was read. */
  stoppedAt?: number;
  /** Lines at which something was not understood and was stepped over. The first few. */
  skipped: number[];
  /** The line at which a limit of this reader was first reached: what was past it there was not kept. */
  capped?: number;
  /** Steps taken, the tokenizer's included. */
  work: number;
}

/** Characters of one Java file that are read. A file a person wrote is a few thousand. */
export const MAX_JAVA_LENGTH = 512 * 1024;

const MAX_TYPE_DEPTH = 12;
const MAX_VALUE_DEPTH = 6;
const MAX_ITEMS = 64;
const MAX_NAME = 400;
/** Listed calls kept from one file. Far more than a class makes; one that reaches it is said to have. */
const MAX_CALLS = 10_000;
const MAX_LOCALS = 400;
const MAX_CALL_ARGS = 3;
const MAX_CHAIN = 12;

/**
 * The calls looked for in a method's body: sending to a broker, publishing an event, and building
 * or using an HTTP client. Whether one of them is what its name suggests is decided by whoever
 * reads the result, from the declared type of what it is called on.
 */
export const CALLS: ReadonlySet<string> = new Set([
  'send',
  'convertAndSend',
  'publishEvent',
  'baseUrl',
  'rootUri',
  'create',
  'createClient',
  'uri',
  'getForObject',
  'getForEntity',
  'postForObject',
  'postForEntity',
  'postForLocation',
  'patchForObject',
  'exchange',
  'put',
  'delete',
]);

const MODIFIERS: ReadonlySet<string> = new Set(['public', 'protected', 'private', 'static', 'final', 'abstract', 'native', 'synchronized', 'transient', 'volatile', 'strictfp', 'default', 'sealed']);

const OTHER: Value = { is: 'other' };

interface Cursor {
  t: Tokens;
  at: number;
  /** Listed calls kept so far, in the whole file. */
  calls: number;
  /** Whether the type arguments last read went deeper than their names. */
  deep: boolean;
  /** Tokens are read up to here: the end, or where brackets stopped pairing. */
  limit: number;
  file: JavaFile;
}

/** Thrown to stop reading a file where it stops making sense. Never leaves `readJava`. */
const STOP = Object.freeze({ stopped: true });

function stop(c: Cursor, index: number): never {
  c.file.stoppedAt = c.t.line[Math.max(0, Math.min(index, c.t.count - 1))] ?? 1;
  throw STOP;
}

/** The token that closes the bracket at `open`. Reading stops where there is none. */
function closeOf(c: Cursor, open: number): number {
  const close = c.t.pair[open];
  if (close === undefined || close < 0 || close >= c.limit) return stop(c, open);
  return close;
}

/** Says a limit was reached at this token. The file is then not said to have been read to its end. */
function capped(c: Cursor, index: number): void {
  c.file.capped ??= c.t.line[Math.max(0, Math.min(index, c.t.count - 1))] ?? 1;
}

function skippedAt(c: Cursor, index: number): void {
  if (c.file.skipped.length < 8) c.file.skipped.push(c.t.line[Math.min(index, c.t.count - 1)] ?? 1);
}

/** What a Java file declares. It never throws on what the text holds. */
export function readJava(text: string): JavaFile {
  // Unicode escapes first, as the language has it: what an escape spells is what is read.
  const translated = translateEscapes(text);
  const t = tokenize(translated.text, translated.marked);
  const file: JavaFile = { package: '', packageLine: 0, packageAnnotations: [], imports: [], types: [], skipped: [], work: t.work + (translated.text === text ? 0 : text.length) };
  const c: Cursor = { t, at: 0, calls: 0, deep: false, limit: t.broken >= 0 ? t.broken : t.count, file };
  try {
    readTop(c);
  } catch (error) {
    if (error !== STOP) throw error;
  }
  // Brackets that never paired, or a comment or a string that never ended, and nothing above tripped
  // over it: where the text stops making sense is still said.
  if (file.stoppedAt === undefined && (t.broken >= 0 || t.unterminated)) file.stoppedAt = t.line[Math.min(t.broken >= 0 ? t.broken : t.count - 1, t.count - 1)] ?? 1;
  return file;
}

function readTop(c: Cursor): void {
  const { t, file } = c;
  while (c.at < c.limit) {
    file.work += 1;
    if (isPunct(t, c.at, ';')) {
      c.at += 1;
      continue;
    }
    const prefix = readPrefix(c, c.limit);
    if (c.at >= c.limit) return;
    if (isWord(t, c.at, 'package')) {
      file.packageLine = t.line[c.at]!;
      c.at += 1;
      file.package = readQualified(c, c.limit);
      file.packageAnnotations = prefix.annotations;
      continue;
    }
    if (isWord(t, c.at, 'import')) {
      c.at += 1;
      const isStatic = isWord(t, c.at, 'static');
      if (isStatic) c.at += 1;
      const name = readQualified(c, c.limit);
      // `a.b.*`: the name ends at the dot, and the star follows it.
      const wildcard = isPunct(t, c.at, '.') && isPunct(t, c.at + 1, '*');
      if (wildcard) c.at += 2;
      if (name && file.imports.length < 2_000) file.imports.push({ name, isStatic, wildcard });
      else if (name) capped(c, c.at);
      continue;
    }
    if (isWord(t, c.at, 'module') || (isWord(t, c.at, 'open') && isWord(t, c.at + 1, 'module'))) {
      // A module declaration (`module-info.java`): nothing in it is one of the things this reader reports.
      let open = c.at;
      while (open < c.limit && !isPunct(t, open, '{') && !isPunct(t, open, ';')) open += 1;
      file.work += open - c.at;
      if (isPunct(t, open, '{')) {
        c.at = closeOf(c, open) + 1;
        continue;
      }
    }
    const kind = typeKeyword(c);
    if (kind) readTypeDeclaration(c, kind, prefix, undefined, 0);
    else skipUnknown(c, c.limit);
  }
}

interface Prefix {
  annotations: Annotation[];
  modifiers: string[];
}

/** The annotations and modifiers before a declaration, in whatever order they were written. */
function readPrefix(c: Cursor, end: number): Prefix {
  const { t } = c;
  const prefix: Prefix = { annotations: [], modifiers: [] };
  while (c.at < end) {
    c.file.work += 1;
    if (isPunct(t, c.at, '@') && !isWord(t, c.at + 1, 'interface')) {
      const annotation = readAnnotation(c, 0);
      if (annotation && prefix.annotations.length < MAX_ITEMS) prefix.annotations.push(annotation);
      else if (annotation) capped(c, c.at);
      continue;
    }
    if (t.kind[c.at] !== IDENT) break;
    const text = word(t, c.at);
    if (text === 'non' && isPunct(t, c.at + 1, '-') && isWord(t, c.at + 2, 'sealed')) {
      c.at += 3;
      continue;
    }
    // `sealed` and `default` are also names: a modifier only when a declaration follows.
    if (!MODIFIERS.has(text) || (text === 'sealed' && t.kind[c.at + 1] !== IDENT) || (text === 'default' && (isPunct(t, c.at + 1, ':') || isPunct(t, c.at + 1, '-')))) break;
    prefix.modifiers.push(text);
    c.at += 1;
  }
  return prefix;
}

/** The kind of type declared at the cursor, when one is. */
function typeKeyword(c: Cursor): TypeKind | undefined {
  const { t } = c;
  if (isPunct(t, c.at, '@') && isWord(t, c.at + 1, 'interface')) return 'annotation';
  if (t.kind[c.at] !== IDENT) return undefined;
  if (isWord(t, c.at, 'class')) return 'class';
  if (isWord(t, c.at, 'interface')) return 'interface';
  if (isWord(t, c.at, 'enum')) return 'enum';
  // `record` is a name everywhere but here: `record Name(` or `record Name<`.
  if (isWord(t, c.at, 'record') && t.kind[c.at + 1] === IDENT && (isPunct(t, c.at + 2, '(') || isPunct(t, c.at + 2, '<'))) return 'record';
  return undefined;
}

/** `a.b.C` at the cursor, or `''` when there is no name there or it is longer than a name is. */
function readQualified(c: Cursor, end: number): string {
  const { t } = c;
  if (c.at >= end || t.kind[c.at] !== IDENT) return '';
  const from = c.at;
  c.at += 1;
  while (c.at + 1 < end && isPunct(t, c.at, '.') && t.kind[c.at + 1] === IDENT) {
    c.file.work += 1;
    c.at += 2;
  }
  const last = c.at - 1;
  // Read as one piece of the text only when it was written as one: no space or comment inside it.
  const length = t.end[last]! - t.start[from]!;
  if (length > MAX_NAME) {
    capped(c, from);
    return '';
  }
  if (length === countLength(t, from, last)) return t.text.slice(t.start[from]!, t.end[last]!);
  let name = '';
  for (let index = from; index <= last; index += 2) name += (index === from ? '' : '.') + word(t, index);
  return name;
}

/** The length `a.b.C` has when nothing is written between its parts. */
function countLength(t: Tokens, from: number, last: number): number {
  let total = 0;
  for (let index = from; index <= last; index += 1) total += t.end[index]! - t.start[index]!;
  return total;
}

function readAnnotation(c: Cursor, depth: number): Annotation | null {
  const { t } = c;
  const line = t.line[c.at]!;
  c.at += 1;
  const name = readQualified(c, c.limit);
  const args = new Map<string, Value>();
  if (isPunct(t, c.at, '(')) {
    const close = closeOf(c, c.at);
    c.at += 1;
    if (depth < MAX_VALUE_DEPTH) {
      if (t.kind[c.at] === IDENT && isPunct(t, c.at + 1, '=') && !isPunct(t, c.at + 2, '=')) {
        while (c.at < close) {
          c.file.work += 1;
          if (t.kind[c.at] === IDENT && isPunct(t, c.at + 1, '=')) {
            const key = word(t, c.at);
            c.at += 2;
            const value = readValue(c, close, depth + 1);
            if (args.size < MAX_ITEMS && key.length <= 64) args.set(key, value);
            else capped(c, c.at);
          } else skipToComma(c, close);
          if (isPunct(t, c.at, ',')) c.at += 1;
        }
      } else if (c.at < close) {
        args.set('value', readValue(c, close, depth + 1));
      }
    } else if (c.at < close) capped(c, c.at);
    c.at = close + 1;
  }
  return name ? { name, line, args } : null;
}

/** One value, up to the next `,` at its own level or to `end`. The cursor is left there. */
function readValue(c: Cursor, end: number, depth: number): Value {
  const { t } = c;
  let value = readPrimary(c, end, depth);
  let parts: Value[] | undefined;
  while (c.at < end && isPunct(t, c.at, '+')) {
    c.file.work += 1;
    c.at += 1;
    (parts ??= [value]).push(readPrimary(c, end, depth));
  }
  if (parts && parts.length > 16) capped(c, c.at);
  if (parts) value = parts.length > 16 || parts.some((part) => part.is !== 'string' && part.is !== 'name') ? OTHER : { is: 'concat', parts };
  if (c.at < end && !isPunct(t, c.at, ',')) {
    // More follows than a value this reader reads: a call, an operator, a cast.
    value = OTHER;
    skipToComma(c, end);
  }
  return value;
}

function readPrimary(c: Cursor, end: number, depth: number): Value {
  const { t } = c;
  c.file.work += 1;
  if (c.at >= end) return OTHER;
  const kind = t.kind[c.at];
  if (kind === STRING) {
    const text = literal(t, c.at);
    c.at += 1;
    return text === null ? OTHER : { is: 'string', value: text };
  }
  if (isPunct(t, c.at, '{')) {
    const close = closeOf(c, c.at);
    if (depth >= MAX_VALUE_DEPTH) {
      capped(c, c.at);
      c.at = close + 1;
      return OTHER;
    }
    const items: Value[] = [];
    c.at += 1;
    while (c.at < close) {
      c.file.work += 1;
      if (isPunct(t, c.at, ',')) {
        c.at += 1;
        continue;
      }
      const item = readValue(c, close, depth + 1);
      if (items.length < MAX_ITEMS) items.push(item);
      else capped(c, c.at);
    }
    c.at = close + 1;
    return { is: 'array', items };
  }
  if (isPunct(t, c.at, '@')) {
    const annotation = readAnnotation(c, depth + 1);
    return annotation && depth < MAX_VALUE_DEPTH ? { is: 'annotation', annotation } : OTHER;
  }
  if (kind === IDENT) {
    if (isWord(t, c.at, 'new')) {
      c.at += 1;
      const name = readQualified(c, end);
      if (isPunct(t, c.at, '<')) readTypeArguments(c, end);
      if (!isPunct(t, c.at, '(')) return OTHER;
      c.at = closeOf(c, c.at) + 1;
      // An anonymous class: its body is not part of the value.
      if (isPunct(t, c.at, '{')) c.at = closeOf(c, c.at) + 1;
      return name ? { is: 'new', name } : OTHER;
    }
    const name = readQualified(c, end);
    if (!name) return OTHER;
    return name.endsWith('.class') ? { is: 'class', name: name.slice(0, -'.class'.length) } : { is: 'name', name };
  }
  if (kind === NUMBER) {
    const digits = word(t, c.at);
    c.at += 1;
    const whole = digits.length <= 18 && /^[0-9][0-9_]*[lL]?$/.test(digits) ? Number(digits.replace(/[_lL]/g, '')) : NaN;
    return Number.isSafeInteger(whole) ? { is: 'number', value: whole } : OTHER;
  }
  c.at += 1;
  return OTHER;
}

/** Moves the cursor to the next `,` at this level, or to `end`. */
function skipToComma(c: Cursor, end: number): void {
  const { t } = c;
  while (c.at < end && !isPunct(t, c.at, ',')) {
    c.file.work += 1;
    const code = t.code[c.at];
    c.at = code === 0x28 || code === 0x5b || code === 0x7b ? closeOf(c, c.at) + 1 : c.at + 1;
  }
  if (c.at > end) c.at = end;
}

/** The `;` that ends the statement at the cursor, at this level, or `end`. */
function endOfStatement(c: Cursor, end: number): number {
  const { t } = c;
  let at = c.at;
  while (at < end && !isPunct(t, at, ';')) {
    c.file.work += 1;
    const code = t.code[at];
    at = code === 0x28 || code === 0x5b || code === 0x7b ? closeOf(c, at) + 1 : at + 1;
  }
  return Math.min(at, end);
}

/** Steps over something not understood: to after the next `;` or the next `{…}` at this level. */
function skipUnknown(c: Cursor, end: number): void {
  const { t } = c;
  skippedAt(c, c.at);
  const from = c.at;
  while (c.at < end) {
    c.file.work += 1;
    if (isPunct(t, c.at, ';')) {
      c.at += 1;
      return;
    }
    if (isPunct(t, c.at, '{')) {
      c.at = closeOf(c, c.at) + 1;
      return;
    }
    const code = t.code[c.at];
    c.at = code === 0x28 || code === 0x5b ? closeOf(c, c.at) + 1 : c.at + 1;
  }
  if (c.at === from) c.at += 1;
}

/** The names of the type arguments at the cursor (`<Order, Long>`), the outermost only. The cursor is left after the `>`. */
function readTypeArguments(c: Cursor, end: number): string[] {
  const { t } = c;
  const args: string[] = [];
  let depth = 1;
  let expecting = true;
  c.deep = false;
  c.at += 1;
  while (c.at < end && depth > 0) {
    c.file.work += 1;
    const code = t.code[c.at]!;
    // An argument with arguments of its own, or a wildcard: its name alone does not say what it is.
    if (code === 0x3c || code === 0x3f) c.deep = true;
    if (code === 0x3c) depth += 1;
    else if (code === 0x3e) depth -= 1;
    else if (code === 0x2c) expecting = expecting || depth === 1;
    else if (code === 0x3b || code === 0x7b || code === 0x7d || code === 0x3d || code === 0x29) return args;
    else if (code === 0x40 && t.kind[c.at + 1] === IDENT) {
      // An annotation on a type argument is not its name.
      c.at += 1;
      readQualified(c, end);
      if (isPunct(t, c.at, '(')) c.at = closeOf(c, c.at) + 1;
      continue;
    } else if (t.kind[c.at] === IDENT) {
      if (depth === 1 && expecting && !isWord(t, c.at, 'extends') && !isWord(t, c.at, 'super')) {
        const name = readQualified(c, end);
        if (name && args.length < 8) args.push(name);
        else if (name) capped(c, c.at);
        expecting = false;
        continue;
      }
    }
    c.at += 1;
  }
  return args;
}

/** A type where one is used, or `null` when there is none at the cursor. */
function readTypeRef(c: Cursor, end: number): TypeRef | null {
  const { t } = c;
  while (c.at < end && isPunct(t, c.at, '@') && !isWord(t, c.at + 1, 'interface')) readAnnotation(c, MAX_VALUE_DEPTH);
  if (c.at >= end || t.kind[c.at] !== IDENT) return null;
  const name = readQualified(c, end);
  if (!name) return null;
  let args: string[] = [];
  let deep = false;
  if (isPunct(t, c.at, '<')) {
    args = readTypeArguments(c, end);
    deep = c.deep;
  }
  // `Outer<T>.Inner`: what follows is part of the same type, and is not kept.
  while (c.at + 1 < end && isPunct(t, c.at, '.') && t.kind[c.at + 1] === IDENT) {
    c.at += 1;
    readQualified(c, end);
    if (isPunct(t, c.at, '<')) readTypeArguments(c, end);
  }
  while (isPunct(t, c.at, '[') && isPunct(t, c.at + 1, ']')) c.at += 2;
  return deep ? { name, args, deep: true } : { name, args };
}

function readTypeDeclaration(c: Cursor, kind: TypeKind, prefix: Prefix, outer: string | undefined, depth: number): void {
  const { t, file } = c;
  c.at += kind === 'annotation' ? 2 : 1;
  if (t.kind[c.at] !== IDENT) {
    skipUnknown(c, c.limit);
    return;
  }
  const name = word(t, c.at);
  const type: JavaType = { kind, name, qualified: outer ? `${outer}.${name}` : name, line: t.line[c.at]!, annotations: prefix.annotations, modifiers: prefix.modifiers, typeParams: [], supers: [], fields: [], methods: [], initializers: [] };
  c.at += 1;
  if (depth <= MAX_TYPE_DEPTH && file.types.length < 2_000) file.types.push(type);
  else capped(c, c.at);
  if (isPunct(t, c.at, '<')) type.typeParams = readTypeArguments(c, c.limit);
  if (kind === 'record' && isPunct(t, c.at, '(')) {
    const close = closeOf(c, c.at);
    for (const param of readParams(c, c.at, close)) type.fields.push({ name: param.name, type: param.type, annotations: param.annotations, modifiers: ['private', 'final'], line: type.line, initialized: false });
    c.at = close + 1;
  }
  while (c.at < c.limit && (isWord(t, c.at, 'extends') || isWord(t, c.at, 'implements') || isWord(t, c.at, 'permits'))) {
    const keep = !isWord(t, c.at, 'permits');
    c.at += 1;
    while (c.at < c.limit) {
      file.work += 1;
      const ref = readTypeRef(c, c.limit);
      if (!ref) break;
      if (keep && type.supers.length < MAX_ITEMS) type.supers.push(ref);
      else if (keep) capped(c, c.at);
      if (!isPunct(t, c.at, ',')) break;
      c.at += 1;
    }
  }
  if (!isPunct(t, c.at, '{')) {
    skipUnknown(c, c.limit);
    return;
  }
  const open = c.at;
  const close = t.pair[open]!;
  // A body that never closes is read as far as it goes, and the file is said to have stopped there.
  const end = close >= 0 && close < c.limit ? close : c.limit;
  if (depth > MAX_TYPE_DEPTH) {
    skippedAt(c, open);
    c.at = closeOf(c, open) + 1;
    return;
  }
  c.at = open + 1;
  if (kind === 'enum') readEnumConstants(c, end);
  while (c.at < end) readMember(c, type, end, depth);
  if (end !== close) stop(c, Math.max(open, c.limit - 1));
  c.at = close + 1;
}

/** The constants an enum's body starts with: `A, B(1) { … }, C;`. None of them is kept. */
function readEnumConstants(c: Cursor, end: number): void {
  const { t } = c;
  while (c.at < end) {
    c.file.work += 1;
    const from = c.at;
    while (c.at < end && isPunct(t, c.at, '@') && !isWord(t, c.at + 1, 'interface')) readAnnotation(c, MAX_VALUE_DEPTH);
    const next = t.code[c.at + 1];
    if (t.kind[c.at] !== IDENT || !(c.at + 1 >= end || next === 0x2c || next === 0x3b || next === 0x28 || next === 0x7b)) {
      c.at = from;
      return;
    }
    c.at += 1;
    if (isPunct(t, c.at, '(')) c.at = closeOf(c, c.at) + 1;
    if (isPunct(t, c.at, '{')) c.at = closeOf(c, c.at) + 1;
    if (isPunct(t, c.at, ',')) {
      c.at += 1;
      continue;
    }
    if (isPunct(t, c.at, ';')) c.at += 1;
    return;
  }
}

function readMember(c: Cursor, type: JavaType, end: number, depth: number): void {
  const { t } = c;
  c.file.work += 1;
  if (isPunct(t, c.at, ';')) {
    c.at += 1;
    return;
  }
  const from = c.at;
  const prefix = readPrefix(c, end);
  if (c.at >= end) return;
  if (isPunct(t, c.at, '{')) {
    // An initializer block.
    c.at = closeOf(c, c.at) + 1;
    return;
  }
  const kind = typeKeyword(c);
  if (kind) {
    readTypeDeclaration(c, kind, prefix, type.qualified, depth + 1);
    return;
  }
  if (isPunct(t, c.at, '<')) readTypeArguments(c, end);
  if (t.kind[c.at] === IDENT && isPunct(t, c.at + 1, '(')) {
    readMethod(c, type, prefix, undefined, end);
    return;
  }
  if (type.kind === 'record' && t.kind[c.at] === IDENT && isPunct(t, c.at + 1, '{')) {
    // A record's compact constructor.
    c.at = closeOf(c, c.at + 1) + 1;
    return;
  }
  const returns = readTypeRef(c, end);
  if (!returns || c.at >= end || t.kind[c.at] !== IDENT) {
    c.at = Math.max(c.at, from);
    skipUnknown(c, end);
    return;
  }
  if (isPunct(t, c.at + 1, '(')) readMethod(c, type, prefix, returns, end);
  else readFields(c, type, prefix, returns, end);
}

function readParams(c: Cursor, open: number, close: number): JavaParam[] {
  const { t } = c;
  const params: JavaParam[] = [];
  c.at = open + 1;
  while (c.at < close) {
    c.file.work += 1;
    const prefix = readPrefix(c, close);
    const type = readTypeRef(c, close);
    while (c.at < close && isPunct(t, c.at, '.')) c.at += 1;
    if (type && c.at < close && t.kind[c.at] === IDENT) {
      if (params.length < MAX_ITEMS) params.push({ name: word(t, c.at), type, annotations: prefix.annotations });
      else capped(c, c.at);
      c.at += 1;
      while (isPunct(t, c.at, '[') && isPunct(t, c.at + 1, ']')) c.at += 2;
    }
    if (c.at < close && !isPunct(t, c.at, ',')) skipToComma(c, close);
    if (c.at < close) c.at += 1;
  }
  return params;
}

function readMethod(c: Cursor, type: JavaType, prefix: Prefix, returns: TypeRef | undefined, end: number): void {
  const { t } = c;
  const name = word(t, c.at);
  const line = t.line[c.at]!;
  const open = c.at + 1;
  const close = closeOf(c, open);
  const method: JavaMethod = { name, line, annotations: prefix.annotations, modifiers: prefix.modifiers, params: readParams(c, open, close), ...(returns ? { returns } : {}), calls: [], locals: [], assigns: [] };
  if (type.methods.length < 2_000) type.methods.push(method);
  else capped(c, open);
  c.at = close + 1;
  // Array dimensions after the parameters, and what it throws: neither is kept.
  while (c.at < end && !isPunct(t, c.at, '{') && !isPunct(t, c.at, ';') && !isWord(t, c.at, 'default')) {
    c.file.work += 1;
    if (isPunct(t, c.at, '(') || isPunct(t, c.at, '=')) {
      skipUnknown(c, end);
      return;
    }
    c.at += 1;
  }
  if (isPunct(t, c.at, '{')) {
    const bodyClose = closeOf(c, c.at);
    const body = readBody(c, c.at + 1, bodyClose);
    method.calls = body.calls;
    method.locals = body.locals;
    method.assigns = body.assigns;
    c.at = bodyClose + 1;
  } else if (isWord(t, c.at, 'default')) {
    // An annotation's element with a default: `String value() default "";`.
    c.at = Math.min(endOfStatement(c, end) + 1, end);
  } else if (c.at < end) c.at += 1;
}

function readFields(c: Cursor, type: JavaType, prefix: Prefix, typeRef: TypeRef, end: number): void {
  const { t } = c;
  while (c.at < end) {
    c.file.work += 1;
    if (t.kind[c.at] !== IDENT) {
      skipUnknown(c, end);
      return;
    }
    const field: JavaField = { name: word(t, c.at), type: typeRef, annotations: prefix.annotations, modifiers: prefix.modifiers, line: t.line[c.at]!, initialized: false };
    if (type.fields.length < 2_000) type.fields.push(field);
    else capped(c, c.at);
    c.at += 1;
    while (isPunct(t, c.at, '[') && isPunct(t, c.at + 1, ']')) c.at += 2;
    if (isPunct(t, c.at, '=')) {
      field.initialized = true;
      c.at += 1;
      const semi = endOfStatement(c, end);
      const { calls } = readBody(c, c.at, semi);
      if (calls.length > 0 && type.initializers.length < 200) type.initializers.push({ name: field.name, line: field.line, annotations: [], modifiers: field.modifiers, params: [], returns: field.type, calls, locals: [], assigns: [] });
      else if (calls.length > 0) capped(c, c.at);
      const value = readValue(c, semi, 0);
      // Read as a value only when it is the whole of what the field is set to.
      if (c.at === semi) field.value = value;
      c.at = Math.min(semi + 1, end);
      return;
    }
    if (isPunct(t, c.at, ',')) {
      c.at += 1;
      continue;
    }
    if (isPunct(t, c.at, ';')) {
      c.at += 1;
      return;
    }
    skipUnknown(c, end);
    return;
  }
}

/** Words that stand before a name where a type would, and are not one. */
const NOT_A_TYPE: ReadonlySet<string> = new Set(['return', 'throw', 'new', 'else', 'case', 'assert', 'yield', 'do', 'instanceof', 'goto', 'break', 'continue', 'default', 'this', 'super']);

interface Body {
  calls: JavaCall[];
  locals: string[];
  assigns: { field: string; from: string }[];
}

/**
 * What is read of a body, in one pass over its tokens: the calls in `CALLS`, each with what it is
 * called on and its first arguments; the names the body declares for itself; and `this.x = …`
 * where it sets a field. A block whose condition is the literal `false` is stepped over: what is in
 * it is not something the method does.
 */
function readBody(c: Cursor, from: number, to: number): Body {
  const { t } = c;
  const calls: JavaCall[] = [];
  const locals: string[] = [];
  const assigns: Body['assigns'] = [];
  const local = (index: number): void => {
    if (locals.length < MAX_LOCALS) locals.push(word(t, index));
    else capped(c, index);
  };
  for (let index = from; index < to; index += 1) {
    c.file.work += 1;
    if (t.kind[index] !== IDENT) {
      // `(a, b) ->`: the names between the brackets are the lambda's own.
      if (t.code[index] === 0x29 && t.code[index + 1] === 0x2d && t.code[index + 2] === 0x3e) {
        const open = t.pair[index]!;
        if (open >= from && index - open <= 64) for (let at = open + 1; at < index; at += 1) if (t.kind[at] === IDENT) local(at);
      }
      continue;
    }
    if (isWord(t, index, 'if') && isPunct(t, index + 1, '(') && isWord(t, index + 2, 'false') && isPunct(t, index + 3, ')')) {
      let at = index + 4;
      if (isPunct(t, at, '{')) {
        const close = t.pair[at]!;
        if (close > at && close <= to) {
          index = close;
          continue;
        }
      } else {
        // One statement: to its `;`, over whatever brackets it holds.
        while (at < to && !isPunct(t, at, ';')) {
          c.file.work += 1;
          const code = t.code[at];
          const close = code === 0x28 || code === 0x5b || code === 0x7b ? t.pair[at]! : -1;
          at = close > at ? close + 1 : at + 1;
        }
        index = at;
        continue;
      }
    }
    const next = t.code[index + 1];
    // A name after a type, before `=`, `;`, `:`, `,`, `)` or `&`: declared here. A name before `->`: a lambda's.
    if ((next === 0x3d && t.code[index + 2] !== 0x3d) || next === 0x3b || next === 0x3a || next === 0x2c || next === 0x29 || next === 0x26) {
      const before = index - 1;
      if (before >= from && (t.code[before] === 0x3e || t.code[before] === 0x5d || (t.kind[before] === IDENT && !NOT_A_TYPE.has(word(t, before))))) local(index);
    } else if (next === 0x2d && t.code[index + 2] === 0x3e) local(index);
    if (isWord(t, index, 'this') && isPunct(t, index + 1, '.') && t.kind[index + 2] === IDENT && isPunct(t, index + 3, '=') && !isPunct(t, index + 4, '=')) {
      const exact = t.kind[index + 4] === IDENT && isPunct(t, index + 5, ';');
      if (assigns.length < MAX_LOCALS) assigns.push({ field: word(t, index + 2), from: exact ? word(t, index + 4) : '' });
      else capped(c, index);
    }
    if (t.code[index + 1] !== 0x28 || t.code[index - 1] !== 0x2e || t.end[index]! - t.start[index]! > 16) continue;
    const name = word(t, index);
    if (!CALLS.has(name)) continue;
    if (c.calls >= MAX_CALLS) {
      capped(c, index);
      continue;
    }
    const close = t.pair[index + 1]!;
    if (close < 0 || close > to) continue;
    // Back along the chain it is called on, a bounded number of steps: `a.b().c().name(`.
    const chain: string[] = [];
    let root = '';
    let at = index - 2;
    for (let steps = 0; steps < MAX_CHAIN && at >= from; steps += 1) {
      if (isPunct(t, at, ')')) {
        const open = t.pair[at]!;
        if (open < 1 || t.kind[open - 1] !== IDENT) break;
        chain.unshift(word(t, open - 1));
        if (!isPunct(t, open - 2, '.')) break;
        at = open - 3;
        continue;
      }
      if (t.kind[at] === IDENT && !isWord(t, at, 'this')) root = word(t, at);
      break;
    }
    const args: Value[] = [];
    const saved = c.at;
    c.at = index + 2;
    while (c.at < close && args.length < MAX_CALL_ARGS) {
      args.push(readValue(c, close, 0));
      if (isPunct(t, c.at, ',')) c.at += 1;
    }
    c.at = saved;
    c.calls += 1;
    calls.push({ root, chain, name, args, line: t.line[index]! });
  }
  return { calls, locals, assigns };
}
