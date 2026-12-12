/**
 * A Spring application's configuration, read for a handful of keys: `application.properties` and
 * `application.yml`, as plain `key: value` settings.
 *
 * A configuration file is where credentials are. So this reader keeps as little as it can, and
 * drops what it must before anything else sees it: a setting whose key says its value is a
 * credential or a sign-in (`SECRET_KEY`) is never read into memory past the key, a value longer
 * than a name, a topic or an address is dropped, and a value written over several lines is dropped.
 * Such a setting is still known to be set: it is said to be set with a value that is not kept,
 * never to be missing. What is left is held in memory for one run, to resolve a `${placeholder}` or
 * to read a host out of an address; none of it is stored except through the sanitizer, by whoever
 * asked.
 *
 * The YAML reader is this file's own, and small on purpose: block mappings of plain and quoted
 * scalars, by indentation. Anchors, aliases, tags, flow collections, block scalars and sequences
 * are stepped over, never expanded: a setting written that way is known to be set, and its value is
 * not kept. Each line is looked at once, and a key's path is cut off at a length no real key
 * reaches, so the work is in proportion to the text however it is nested.
 *
 * What a key's value is, across the files of one application, is `configTable`'s to say, and it
 * says so only when nothing in the files read could make it otherwise.
 */
import { CREDENTIAL_WORDS } from '../../sanitize';

export interface Setting {
  /** Absent when the setting is set and its value is not kept. */
  value?: string;
  line: number;
}

/** One document of a configuration file. A file is several where `---` divides it. */
export interface ConfigDocument {
  settings: Map<string, Setting>;
}

export interface ConfigFile {
  documents: ConfigDocument[];
  work: number;
}

/** Characters of one configuration file that are read. */
export const MAX_CONFIG_LENGTH = 512 * 1024;
const MAX_KEY = 200;
const MAX_VALUE = 400;
const MAX_SETTINGS = 5_000;
const MAX_DOCUMENTS = 64;

/**
 * Keys whose value is a credential or says who signs in, by the words such keys are made of
 * (`CREDENTIAL_WORDS`, shared with `looksSecret`, and the words only a key has). A key that
 * matches keeps no value at all. Wide on purpose: a value wrongly dropped is a placeholder
 * left unresolved, and a value wrongly kept is a secret in memory.
 */
const SECRET_KEY = new RegExp([...CREDENTIAL_WORDS, 'api[-_.]?key', 'access[-_.]?key', '(?:^|[-_.])key(?:$|[-_.])', '(?:^|[-_.])sig(?:$|[-_.])', 'user(?:name)?(?:$|[-_.])', 'jaas', 'keystore', 'truststore', '(?:^|[-_.])pin(?:$|[-_.])'].join('|'), 'i');

/** Whether a setting with this key is one whose value is never read. */
export function secretKey(key: string): boolean {
  return key.length > MAX_KEY || SECRET_KEY.test(key);
}

const blank = (code: number): boolean => code === 0x20 || code === 0x09 || code === 0x0d || code === 0x0c;

/** Records that `key` is set: with `value` when it may be kept, without when it may not. The last of a key in a document stands. */
function keep(section: ConfigDocument, key: string, value: string | undefined, line: number): void {
  if (key.length === 0 || key.length > MAX_KEY) return;
  if (!section.settings.has(key) && section.settings.size >= MAX_SETTINGS) return;
  const kept = value !== undefined && value.length > 0 && value.length <= MAX_VALUE && !secretKey(key);
  section.settings.set(key, kept ? { value, line } : { line });
}

/** The settings of a `.properties` file: `key=value`, `key: value`, `key value`. */
export function readProperties(text: string): ConfigFile {
  const documents: ConfigDocument[] = [{ settings: new Map() }];
  let work = 0;
  let line = 0;
  let start = 0;
  /** The line before ended with a backslash: this one is the rest of its value, and is not read. */
  let continued = false;
  while (start < text.length) {
    let end = text.indexOf('\n', start);
    if (end === -1) end = text.length;
    line += 1;
    work += 1;
    const next = end + 1;
    let stop = end;
    while (stop > start && blank(text.charCodeAt(stop - 1))) stop -= 1;
    // An odd number of backslashes at the end carries the value onto the next line.
    let slashes = 0;
    while (stop - slashes > start && text.charCodeAt(stop - slashes - 1) === 0x5c) slashes += 1;
    work += end - stop + slashes;
    const carries = slashes % 2 === 1;
    const wasContinued = continued;
    let at = start;
    while (at < stop && blank(text.charCodeAt(at))) at += 1;
    work += at - start;
    start = next;
    if (wasContinued) {
      continued = carries;
      continue;
    }
    const first = text.charCodeAt(at);
    if (at >= stop || first === 0x23 || first === 0x21) {
      // `#---` on a line of its own starts another document.
      if (stop - at === 4 && (text.startsWith('#---', at) || text.startsWith('!---', at)) && documents.length < MAX_DOCUMENTS) documents.push({ settings: new Map() });
      continued = false;
      continue;
    }
    continued = carries;
    let keyEnd = at;
    const reach = Math.min(stop, at + MAX_KEY + 2);
    while (keyEnd < reach) {
      const code = text.charCodeAt(keyEnd);
      if (code === 0x5c) {
        keyEnd += 2;
        continue;
      }
      if (code === 0x3d || code === 0x3a || blank(code)) break;
      keyEnd += 1;
    }
    work += keyEnd - at;
    // No separator within the length of a key: not a setting this reader keeps.
    if (keyEnd >= reach && reach < stop) continue;
    keyEnd = Math.min(keyEnd, stop);
    let key = text.slice(at, keyEnd);
    if (key.includes('\\')) key = key.replace(/\\(.)/g, '$1');
    let valueStart = keyEnd;
    while (valueStart < stop && blank(text.charCodeAt(valueStart))) valueStart += 1;
    if (valueStart < stop && (text.charCodeAt(valueStart) === 0x3d || text.charCodeAt(valueStart) === 0x3a)) valueStart += 1;
    while (valueStart < stop && blank(text.charCodeAt(valueStart))) valueStart += 1;
    work += valueStart - keyEnd;
    // A value that goes on over more lines, or is longer than anything kept, is set and not kept.
    const kept = !carries && stop - valueStart <= MAX_VALUE && !secretKey(key);
    keep(documents[documents.length - 1]!, key, kept ? text.slice(valueStart, stop) : undefined, line);
  }
  return { documents, work };
}

interface Level {
  indent: number;
  /** The path of keys down to here, or `null` when it is longer than a key this reader keeps. */
  path: string | null;
}

/** The settings of a YAML file: block mappings of scalars, each under its dotted path. */
export function readYaml(text: string): ConfigFile {
  const documents: ConfigDocument[] = [{ settings: new Map() }];
  const levels: Level[] = [];
  let work = 0;
  let line = 0;
  let start = 0;
  /** The indent of a key whose value is a block scalar (`|`, `>`): deeper lines are its text. */
  let block = -1;
  /** The scalar last kept, and its indent: a deeper line after it is the rest of its value. */
  let last: { key: string; indent: number; line: number } | undefined;
  while (start < text.length) {
    let end = text.indexOf('\n', start);
    if (end === -1) end = text.length;
    line += 1;
    work += 1;
    const lineStart = start;
    let at = start;
    while (at < end && text.charCodeAt(at) === 0x20) at += 1;
    let indent = at - start;
    let stop = end;
    while (stop > at && blank(text.charCodeAt(stop - 1))) stop -= 1;
    work += indent + (end - stop);
    start = end + 1;
    if (at >= stop || text.charCodeAt(at) === 0x23) continue;
    if (block >= 0) {
      if (indent > block) continue;
      block = -1;
    }
    const section = documents[documents.length - 1]!;
    if (last) {
      if (indent > last.indent) {
        // A plain value carried on to a deeper line: one value over several lines, set and not kept.
        keep(section, last.key, undefined, last.line);
        continue;
      }
      last = undefined;
    }
    // A tab where indentation is: not YAML this reader follows.
    if (text.charCodeAt(at) === 0x09) continue;
    if (indent === 0 && stop - at >= 3 && (text.startsWith('---', at) || text.startsWith('...', at)) && (stop - at === 3 || blank(text.charCodeAt(at + 3)))) {
      levels.length = 0;
      if (text.startsWith('---', at) && documents.length < MAX_DOCUMENTS) documents.push({ settings: new Map() });
      continue;
    }
    // An entry of a sequence: what it is an entry of is set, to a list this reader does not keep.
    let sequence = false;
    for (let dashes = 0; dashes < 8 && text.charCodeAt(at) === 0x2d && (at + 1 >= stop || text.charCodeAt(at + 1) === 0x20); dashes += 1) {
      if (!sequence) {
        while (levels.length > 0 && levels[levels.length - 1]!.indent >= indent) levels.pop();
        const owner = levels.length > 0 ? levels[levels.length - 1]!.path : null;
        if (owner) keep(section, owner, undefined, line);
      }
      sequence = true;
      at += 1;
      while (at < stop && text.charCodeAt(at) === 0x20) at += 1;
      indent = at - lineStart;
    }
    while (levels.length > 0 && levels[levels.length - 1]!.indent >= indent) levels.pop();
    if (at >= stop) continue;
    // The key: quoted, or plain up to a colon that a space or the end of the line follows.
    let key: string | null = null;
    let after = at;
    const reach = Math.min(stop, at + MAX_KEY + 4);
    const quote = text.charCodeAt(at);
    if (quote === 0x22 || quote === 0x27) {
      // Looked for only as far as a key reaches: a quote that never closes is not searched for to the end of the file.
      const found = text.slice(at + 1, reach).indexOf(text[at]!);
      const close = found === -1 ? -1 : at + 1 + found;
      if (close !== -1 && text.charCodeAt(close + 1) === 0x3a) {
        key = text.slice(at + 1, close);
        after = close + 2;
      }
    } else {
      let colon = at;
      while (colon < reach && !(text.charCodeAt(colon) === 0x3a && (colon + 1 >= stop || blank(text.charCodeAt(colon + 1))))) colon += 1;
      work += colon - at;
      if (colon < reach) {
        key = text.slice(at, colon);
        after = colon + 1;
      }
    }
    if (key === null || key.length === 0 || key.includes(' #')) continue;
    const parent = levels.length > 0 ? levels[levels.length - 1]!.path : '';
    const path = parent === null || sequence ? null : parent === '' ? key : `${parent}.${key}`;
    const kept = path !== null && path.length <= MAX_KEY ? path : null;
    while (after < stop && blank(text.charCodeAt(after))) after += 1;
    if (after >= stop || text.charCodeAt(after) === 0x23) {
      levels.push({ indent, path: kept });
      continue;
    }
    if (kept === null) continue;
    const lead = text.charCodeAt(after);
    if (lead === 0x7c || lead === 0x3e) {
      block = indent;
      keep(section, kept, undefined, line);
      continue;
    }
    // An anchor, an alias, a tag, a flow collection: set, and not a plain value this reader follows.
    if (lead === 0x26 || lead === 0x2a || lead === 0x21 || lead === 0x5b || lead === 0x7b || lead === 0x40 || lead === 0x25 || lead === 0x60 || secretKey(kept) || stop - after > MAX_VALUE + 2) {
      keep(section, kept, undefined, line);
      continue;
    }
    let value: string | undefined;
    if (lead === 0x22 || lead === 0x27) {
      const found = text.slice(after + 1, stop).indexOf(text[after]!);
      value = found === -1 ? undefined : text.slice(after + 1, after + 1 + found);
      // An escape inside a quoted value is not undone here: such a value is not a name.
      if (value !== undefined && ((lead === 0x22 && value.includes('\\')) || (lead === 0x27 && value.includes("''")))) value = undefined;
    } else {
      value = text.slice(after, stop);
      const comment = value.indexOf(' #');
      if (comment !== -1) value = value.slice(0, comment).trimEnd();
      last = { key: kept, indent, line };
    }
    work += stop - after;
    keep(section, kept, value, line);
  }
  return { documents, work };
}

/**
 * A key as Spring binds one, whatever it was spelled as: `orders.topic-name`, `orders.topicName`
 * and `orders.topic_name` are one key. The form a variable of the environment takes
 * (`ORDERS_TOPICNAME`) is never read: nothing here knows the environment.
 */
export function normalKey(key: string): string {
  return key.length > MAX_KEY ? key : key.replace(/[-_]/g, '').toLowerCase();
}

/** Whether a document applies however the application is started: it does not say it is for one profile or one platform. */
export function isDefaultDocument(section: ConfigDocument): boolean {
  for (const key of section.settings.keys()) {
    const normal = normalKey(key);
    // `spring.profiles` itself (the old way to say "for this profile"), never `spring.profiles.active` and the like.
    if (normal === 'spring.profiles' || normal.startsWith('spring.config.activate.')) return false;
  }
  return true;
}

/** One configuration file of an application, and where it sits. */
export interface ConfigSource {
  path: string;
  /** The profile its name says it is for: `prod` of `application-prod.yml`. */
  profile?: string;
  yaml: boolean;
  /** Under `config/`, which overrides the same file beside it. */
  inConfigFolder: boolean;
  file: ConfigFile;
}

/**
 * What the files read say of one key.
 *
 * - `set`: one value, and nothing read could make it another.
 * - `unkept`: set, to a value this reader does not keep.
 * - `depends`: set somewhere, and what it is depends on how the application is started: a profile's
 *   file or document sets it, more configuration is imported, or the files set it more than one way
 *   in an order that is not plain. `profile` when one profile, and only that, is what sets it.
 * - absent: not set in the files read. It may still be set where the application is started.
 */
export type Lookup =
  | { status: 'set'; value: string; path: string; line: number }
  | { status: 'unkept'; path: string; line: number }
  | {
      status: 'depends';
      path: string;
      line: number;
      profile?: string;
      inDefault: boolean;
      /** What the default configuration writes for it, when imported configuration is the only thing that could make it another. */
      written?: string;
    };

export interface ConfigTable {
  lookup(key: string): Lookup | undefined;
  /** Configuration is imported from elsewhere (`spring.config.import`): a key the files do not set may be set there. */
  readonly imports: boolean;
  /** Every value the files give a key, kept ones only, whichever document they are in. */
  values(key: string): string[];
}

interface Candidate {
  raw: string;
  value?: string;
  path: string;
  line: number;
  /** Where its file sits and what kind it is: higher overrides lower. */
  rank: number;
  section: number;
}

/**
 * The settings of one application's configuration files as one table, in Spring's order where that
 * order is plain: within a file the last of a key stands, a later document overrides an earlier
 * one, `config/` overrides the folder it is in, and `.properties` overrides YAML at one location.
 * Where the order is not plain (`.yml` beside `.yaml`, one key under two spellings) the key is not
 * settled, and is said to depend.
 */
export function configTable(sources: readonly ConfigSource[]): ConfigTable {
  const settled = new Map<string, Candidate[]>();
  const conditional = new Map<string, { path: string; line: number; profiles: Set<string>; values: string[] }>();
  let imports = false;
  for (const source of [...sources].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    for (const [index, section] of source.file.documents.entries()) {
      const always = source.profile === undefined && isDefaultDocument(section);
      const profile = source.profile ?? section.settings.get('spring.config.activate.on-profile')?.value ?? section.settings.get('spring.profiles')?.value ?? '';
      for (const [raw, setting] of section.settings) {
        const key = normalKey(raw);
        if (key === 'spring.config.import' || key.startsWith('spring.config.import.') || key.startsWith('spring.config.import[')) imports = true;
        if (always) {
          const held = settled.get(key) ?? [];
          settled.set(key, held);
          held.push({ raw, ...(setting.value === undefined ? {} : { value: setting.value }), path: source.path, line: setting.line, rank: (source.inConfigFolder ? 2 : 0) + (source.yaml ? 0 : 1), section: index });
        } else {
          const held = conditional.get(key) ?? { path: source.path, line: setting.line, profiles: new Set<string>(), values: [] };
          conditional.set(key, held);
          held.profiles.add(profile);
          if (setting.value !== undefined) held.values.push(setting.value);
        }
      }
    }
  }
  const lookup = (asked: string): Lookup | undefined => {
    const key = normalKey(asked);
    const candidates = settled.get(key);
    const other = conditional.get(key);
    if (!candidates) {
      if (!other) return undefined;
      const [only] = other.profiles;
      return { status: 'depends', path: other.path, line: other.line, inDefault: false, ...(other.profiles.size === 1 && only ? { profile: only } : {}) };
    }
    // The one that stands: the highest location and kind, and in its file the last document.
    let winner = candidates[0]!;
    for (const candidate of candidates) if (candidate.rank > winner.rank || (candidate.rank === winner.rank && candidate.path === winner.path && candidate.section >= winner.section)) winner = candidate;
    // Another file of the same standing, or another spelling in the same document, with another value: the order is not plain.
    const unclear = candidates.some((candidate) => candidate !== winner && candidate.rank === winner.rank && candidate.value !== winner.value && (candidate.path !== winner.path || (candidate.section === winner.section && candidate.raw !== winner.raw)));
    if (imports || other || unclear) return { status: 'depends', path: winner.path, line: winner.line, inDefault: true, ...(!other && !unclear && winner.value !== undefined ? { written: winner.value } : {}) };
    return winner.value === undefined ? { status: 'unkept', path: winner.path, line: winner.line } : { status: 'set', value: winner.value, path: winner.path, line: winner.line };
  };
  const values = (asked: string): string[] => {
    const key = normalKey(asked);
    return [...(settled.get(key) ?? []).flatMap((candidate) => (candidate.value === undefined ? [] : [candidate.value])), ...(conditional.get(key)?.values ?? [])];
  };
  return { lookup, values, imports };
}

/** What a string with `${placeholders}` in it comes to. `fallback` is a default written after a key that is not set: never a value. */
export type Resolved =
  | { text: string; path?: string; line?: number }
  | { unresolved: string; cause: 'unset' | 'unkept' | 'depends'; fallback?: string }
  | null;

/**
 * `text` with every `${key}` in it replaced by what `table` says the key is set to, a setting set
 * to another setting followed to it. A key that is not settled is answered as that key, with why. A
 * default written after it (`${key:fallback}`) is a value in the source and is never taken for the
 * value: it is handed back beside the key. `null` when a placeholder is not one this reads.
 */
export function resolvePlaceholders(text: string, table: ConfigTable, depth = 0): Resolved {
  if (text.length > MAX_VALUE) return null;
  if (!text.includes('${')) return text.includes('#{') ? null : { text };
  let out = '';
  let at = 0;
  let where: { path: string; line: number } | undefined;
  for (let rounds = 0; rounds < 8; rounds += 1) {
    const open = text.indexOf('${', at);
    if (open === -1) return { text: out + text.slice(at), ...where };
    const close = text.indexOf('}', open);
    if (close === -1) return null;
    const inner = text.slice(open + 2, close);
    const colon = inner.indexOf(':');
    const key = (colon === -1 ? inner : inner.slice(0, colon)).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_.-]{0,199}$/.test(key)) return null;
    const found = table.lookup(key);
    if (!found) return { unresolved: key, cause: 'unset', ...(colon === -1 ? {} : { fallback: inner.slice(colon + 1) }) };
    if (found.status !== 'set') return { unresolved: key, cause: found.status };
    let value = found.value;
    if (value.includes('${') || value.includes('#{')) {
      // Set to another setting: followed a few steps, and no further round a ring.
      const further = depth < 3 ? resolvePlaceholders(value, table, depth + 1) : null;
      if (further === null) return { unresolved: key, cause: 'unkept' };
      if ('unresolved' in further) return further;
      value = further.text;
    }
    where ??= { path: found.path, line: found.line };
    out += text.slice(at, open) + value;
    at = close + 1;
  }
  return null;
}
