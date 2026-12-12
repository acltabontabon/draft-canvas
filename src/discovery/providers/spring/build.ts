/**
 * What a build file says in so many words: the modules a Gradle settings file includes, the
 * modules a POM lists, which sibling modules a build depends on, and which Spring Boot starters
 * for a store it names.
 *
 * A build file is text here. A Gradle script is a program, and it is never run: an `include`
 * that is a string in the file is read, and one a loop or a function works out is said to be
 * worked out by the script (`computed`), not guessed at. A POM is not resolved: no parent is
 * followed, no property is expanded, no profile is activated. Nothing is downloaded.
 *
 * Each reader goes over its text once, forward.
 */

import { IDENT, isPunct, isWord, literal, tokenize, word, type Tokens } from './javaTokens';

/** Characters of one build file that are read. */
export const MAX_BUILD_LENGTH = 512 * 1024;
const MAX_ENTRIES = 2_000;

export interface Located {
  value: string;
  line: number;
}

export interface GradleSettings {
  /** `rootProject.name`, when it is set to a string. */
  rootName?: Located;
  /** The folders of the included projects: `:orders:api` is `orders/api`. */
  includes: Located[];
  /** An `include` whose argument is not a string, or a project folder set by the script: line of the first. */
  computed?: number;
  work: number;
}

/** A Gradle project path as the folder it is in by default, or `null` when it is not one. */
function folderOfProject(path: string): string | null {
  const parts = path.split(':').filter((part) => part !== '');
  if (parts.length === 0 || parts.length > 12 || parts.some((part) => part === '.' || part === '..' || part.includes('/') || part.includes('\\') || part.includes('$'))) return null;
  return parts.join('/');
}

export function readGradleSettings(text: string): GradleSettings {
  const t = tokenize(text);
  const settings: GradleSettings = { includes: [], work: t.work };
  for (let at = 0; at < t.count; at += 1) {
    settings.work += 1;
    if (t.kind[at] !== IDENT) continue;
    if (isWord(t, at, 'rootProject') && isPunct(t, at + 1, '.') && isWord(t, at + 2, 'name') && isPunct(t, at + 3, '=')) {
      const name = literal(t, at + 4);
      if (name !== null && !name.includes('$') && !settings.rootName) settings.rootName = { value: name, line: t.line[at]! };
      continue;
    }
    // A project's folder set by the script: where a module is can no longer be told from its name.
    if (isWord(t, at, 'projectDir') || isWord(t, at, 'includeFlat')) {
      settings.computed ??= t.line[at]!;
      continue;
    }
    if (!isWord(t, at, 'include') || isPunct(t, at - 1, '.')) continue;
    let next = at + 1;
    if (isPunct(t, next, '(')) next += 1;
    let read = 0;
    for (;;) {
      settings.work += 1;
      const path = literal(t, next);
      const folder = path === null ? null : folderOfProject(path);
      if (folder === null) {
        // Nothing where a project's name goes, or something that is not a plain string.
        if (read === 0 || !isPunct(t, next, ')')) settings.computed ??= t.line[at]!;
        break;
      }
      if (settings.includes.length < MAX_ENTRIES) settings.includes.push({ value: folder, line: t.line[next]! });
      read += 1;
      next += 1;
      if (!isPunct(t, next, ',')) break;
      next += 1;
    }
    at = Math.max(at, next - 1);
  }
  return settings;
}

export interface GradleBuild {
  /** Sibling projects this build depends on, as folders: `project(':orders:domain')`. */
  projects: string[];
  /** Spring Boot starters named for a store: `spring-boot-starter-data-jpa`. */
  starters: Located[];
  /** A sibling project named in a way this reader does not follow (a typesafe accessor, a variable): line of the first. */
  computed?: number;
  work: number;
}

const STARTER = /(?:^|[:'"\s])(spring-boot-starter-(?:data-[a-z0-9-]{1,40}|jdbc))(?=$|[:'"\s@])/;

/**
 * The configurations whose dependencies an application is built and run with. Never a test's
 * (`testImplementation`, `testFixturesApi`, `integrationTestImplementation`), and never an `exclude`.
 */
const MAIN_CONFIGURATIONS: ReadonlySet<string> = new Set(['implementation', 'api', 'compileOnly', 'runtimeOnly']);

/**
 * Whether the statement token `at` is part of begins with a main configuration: the nearest word
 * before it that starts a line or follows `{`, `}` or `;`, a bounded number of tokens back.
 */
function inMainConfiguration(t: Tokens, at: number): boolean {
  for (let index = at - 1, steps = 0; index >= 0 && steps < 24; index -= 1, steps += 1) {
    const code = t.code[index];
    if (code === 0x7b || code === 0x7d || code === 0x3b) return false;
    if (t.kind[index] !== IDENT) continue;
    const before = t.code[index - 1];
    if (index === 0 || t.line[index - 1] !== t.line[index] || before === 0x7b || before === 0x7d || before === 0x3b) return MAIN_CONFIGURATIONS.has(word(t, index));
  }
  return false;
}

export function readGradleBuild(text: string): GradleBuild {
  const t = tokenize(text);
  const build: GradleBuild = { projects: [], starters: [], work: t.work };
  for (let at = 0; at < t.count; at += 1) {
    build.work += 1;
    if (t.kind[at] === IDENT) {
      if ((isWord(t, at, 'project') && isPunct(t, at + 1, '(')) || (isWord(t, at, 'projects') && isPunct(t, at + 1, '.'))) {
        build.work += 24;
        if (!inMainConfiguration(t, at)) continue;
      }
      if (isWord(t, at, 'project') && isPunct(t, at + 1, '(')) {
        // `project(':a')`, `project(path: ':a')`, `project(path = ":a")`.
        let next = at + 2;
        if (isWord(t, next, 'path') && (isPunct(t, next + 1, ':') || isPunct(t, next + 1, '='))) next += 2;
        const path = literal(t, next);
        const folder = path === null || !path.startsWith(':') ? null : folderOfProject(path);
        if (folder !== null && build.projects.length < MAX_ENTRIES) build.projects.push(folder);
        else if (folder === null && !isPunct(t, next, ')')) build.computed ??= t.line[at]!;
      } else if (isWord(t, at, 'projects') && isPunct(t, at + 1, '.') && t.kind[at + 2] === IDENT && !isPunct(t, at - 1, '.')) {
        build.computed ??= t.line[at]!;
      }
      continue;
    }
    const text = literal(t, at);
    if (text === null) continue;
    const starter = text.match(STARTER);
    if (!starter) continue;
    build.work += 24;
    if (inMainConfiguration(t, at) && build.starters.length < MAX_ENTRIES) build.starters.push({ value: starter[1]!, line: t.line[at]! });
  }
  return build;
}

export interface Pom {
  artifactId?: Located;
  /** The folders its `<modules>` list, relative to the POM's own. */
  modules: (Located & { profile: boolean })[];
  /** The `artifactId` of each dependency that is there when the application runs: not `test` or `provided`, and not optional. */
  dependencies: Located[];
  /** A module written with a `${property}`: line of the first. */
  computed?: number;
  /**
   * The line its tags stop balancing at: a closing tag that closes nothing open there, or the end
   * of the text with one still open. Nothing past it is read, since which tag anything is in is no
   * longer known: a dependency declared there would read as not declared.
   */
  broken?: number;
  /** Characters stepped over: for the tests that hold this to the length of the text. */
  work: number;
}

const DEPENDENCY = 'project/dependencies/dependency';
const WANTED: ReadonlySet<string> = new Set(['project/artifactId', 'project/modules/module', 'project/profiles/profile/modules/module', `${DEPENDENCY}/artifactId`, `${DEPENDENCY}/scope`, `${DEPENDENCY}/optional`]);
const MAX_POM_DEPTH = 6;

/**
 * What a POM states, or `null` when the text is not one. Tags are walked once; the text of a tag is
 * read only for the few paths in `WANTED`, and only when it is short.
 */
export function readPom(text: string): Pom | null {
  const pom: Pom = { modules: [], dependencies: [], work: 0 };
  const names: string[] = [];
  let depth = 0;
  let isProject = false;
  /** The dependency being read: kept when its closing tag is reached, by what it said of itself. */
  let dependency: { artifact?: Located; scope?: string; optional?: string } | undefined;
  let at = 0;
  let row = 1;
  let counted = 0;
  const lineOf = (position: number): number => {
    for (; counted < position; counted += 1) if (text.charCodeAt(counted) === 0x0a) row += 1;
    return row;
  };
  while (at < text.length) {
    const from = at;
    const open = text.indexOf('<', at);
    if (open === -1) {
      pom.work += text.length - from;
      break;
    }
    if (text.startsWith('<!--', open)) {
      const close = text.indexOf('-->', open + 4);
      at = close === -1 ? text.length : close + 3;
      pom.work += at - from;
      continue;
    }
    if (text.startsWith('<![CDATA[', open)) {
      const close = text.indexOf(']]>', open + 9);
      at = close === -1 ? text.length : close + 3;
      pom.work += at - from;
      continue;
    }
    const close = text.indexOf('>', open + 1);
    if (close === -1) {
      pom.work += text.length - from;
      break;
    }
    at = close + 1;
    pom.work += at - from;
    const second = text.charCodeAt(open + 1);
    // A declaration or a processing instruction: neither is an element.
    if (second === 0x3f || second === 0x21) continue;
    if (second === 0x2f) {
      // Past the depth names are kept to, a tag is closed by whatever closes next.
      if (depth === 0 || (depth <= MAX_POM_DEPTH && names[depth - 1] !== tagName(text, open + 2, close))) {
        pom.broken = lineOf(open);
        break;
      }
      if (depth === 3 && dependency && names.slice(0, 3).join('/') === DEPENDENCY) {
        // There when the application runs: no scope or `compile` or `runtime`, and not optional.
        const runs = dependency.scope === undefined || dependency.scope === 'compile' || dependency.scope === 'runtime';
        if (dependency.artifact && runs && dependency.optional !== 'true' && pom.dependencies.length < MAX_ENTRIES) pom.dependencies.push(dependency.artifact);
        dependency = undefined;
      }
      if (depth > 0) depth -= 1;
      if (names.length > depth) names.length = depth;
      continue;
    }
    const name = tagName(text, open + 1, close);
    if (depth === 0 && !isProject) {
      if (name !== 'project') return null;
      isProject = true;
    }
    if (text.charCodeAt(close - 1) === 0x2f) continue;
    if (depth < MAX_POM_DEPTH) names[depth] = name;
    depth += 1;
    if (depth > MAX_POM_DEPTH) continue;
    const path = names.slice(0, depth).join('/');
    if (path === DEPENDENCY) dependency = {};
    if (!WANTED.has(path)) continue;
    // Its text: up to the next tag, when that is near.
    // Looked for only as far as a value reaches.
    const found = text.slice(at, at + 257).indexOf('<');
    if (found === -1 || found > 256) continue;
    const end = at + found;
    const value = text.slice(at, end).trim();
    if (value === '') continue;
    const line = lineOf(open);
    if (path === 'project/artifactId') pom.artifactId ??= { value, line };
    else if (path.startsWith(`${DEPENDENCY}/`)) {
      if (!dependency) continue;
      if (path.endsWith('/artifactId')) dependency.artifact ??= { value, line };
      else if (path.endsWith('/scope')) dependency.scope ??= value;
      else dependency.optional ??= value;
    } else if (value.includes('$')) pom.computed ??= line;
    else if (pom.modules.length < MAX_ENTRIES) pom.modules.push({ value, line, profile: path.startsWith('project/profiles/') });
  }
  if (isProject && depth > 0 && pom.broken === undefined) pom.broken = lineOf(text.length);
  return isProject ? pom : null;
}

/** The name of the tag written from `from`, without a namespace prefix: read no further than a name goes. */
function tagName(text: string, from: number, close: number): string {
  let end = from;
  const reach = Math.min(close, from + 65);
  while (end < reach) {
    const code = text.charCodeAt(end);
    if (code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d || code === 0x2f) break;
    end += 1;
  }
  const tag = text.slice(from, end);
  return tag.includes(':') ? tag.slice(tag.lastIndexOf(':') + 1) : tag;
}

/** The store a starter is for, by the last part of its name. */
export function starterFamily(starter: string): string | undefined {
  const name = starter.replace(/^spring-boot-starter-/, '').replace(/-reactive$/, '');
  switch (name) {
    case 'data-jpa':
    case 'data-jdbc':
    case 'jdbc':
      return 'jdbc';
    case 'data-r2dbc':
      return 'r2dbc';
    case 'data-mongodb':
      return 'mongodb';
    case 'data-redis':
      return 'redis';
    case 'data-elasticsearch':
      return 'elasticsearch';
    case 'data-cassandra':
      return 'cassandra';
    case 'data-neo4j':
      return 'neo4j';
    case 'data-couchbase':
      return 'couchbase';
    default:
      return undefined;
  }
}
