/**
 * What kinds of project a source holds, told from the build files that are there: a `pom.xml`, a
 * Gradle build, a `package.json`, a `go.mod`, a `Cargo.toml`, an OpenAPI description.
 *
 * Each folder that holds one is a module, named for the folder; the one at the top of the source
 * has no folder to be named for, and is called what the person calls the source. That is all this
 * says: it is the ground the providers for each kind of project stand on, and it reads no name,
 * dependency or setting out of a build file. A build file is read as text, to see that it is the kind of file its
 * name says; nothing in it is run, resolved or downloaded.
 */

import type { FoundFact, FoundUnit, Provider, ProviderContext, ProviderResult } from '../run';
import { own, type Kept } from '../sanitize';
import { MANIFEST_READER } from '../sentences';

type Project = 'maven' | 'gradle' | 'node' | 'go' | 'rust' | 'openapi';

const MANIFESTS: Readonly<Record<string, Project>> = {
  'pom.xml': 'maven',
  'build.gradle': 'gradle',
  'build.gradle.kts': 'gradle',
  'settings.gradle': 'gradle',
  'settings.gradle.kts': 'gradle',
  'package.json': 'node',
  'go.mod': 'go',
  'Cargo.toml': 'rust',
  'openapi.yaml': 'openapi',
  'openapi.yml': 'openapi',
  'openapi.json': 'openapi',
};

/** The provider's own word for each kind of project, as a snapshot holds it. */
const PROJECT_WORD: Readonly<Record<Project, Kept>> = { maven: own('maven'), gradle: own('gradle'), node: own('node'), go: own('go'), rust: own('rust'), openapi: own('openapi') };

/** Folders that hold what a build made or fetched, never a project of the source's own. */
const NOT_SOURCE = new Set(['node_modules', 'target', 'build', 'dist', 'out', 'vendor', '.gradle', '.git']);

/** Build files read in one run, shallowest first. */
export const MAX_MANIFESTS = 400;

const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1);
const folderOf = (path: string): string => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');

/**
 * Whether any line of `text` begins, after its indent, the way `begins` says. Line by line, looking
 * at the start of each and no further: a pattern anchored at every line that may also run across
 * lines takes time in the square of a file of blank lines.
 */
function someLineBegins(text: string, begins: RegExp): boolean {
  let start = 0;
  while (start < text.length) {
    let end = text.indexOf('\n', start);
    if (end === -1) end = text.length;
    let at = start;
    while (at < end && (text.charCodeAt(at) === 0x20 || text.charCodeAt(at) === 0x09)) at += 1;
    if (begins.test(text.slice(at, Math.min(end, at + 64)))) return true;
    start = end + 1;
  }
  return false;
}

/** Whether `text` is the kind of file its name says: enough to tell a build file from a stray one, and no more. */
function looksLike(project: Project, name: string, text: string): boolean {
  switch (project) {
    case 'maven':
      return /<project[\s/>]/.test(text);
    case 'node': {
      try {
        const parsed: unknown = JSON.parse(text);
        return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed);
      } catch {
        return false;
      }
    }
    case 'go':
      return someLineBegins(text, /^module[ \t]+\S/);
    case 'rust':
      return someLineBegins(text, /^\[(package|workspace)\]/);
    case 'openapi':
      return name.endsWith('.json') ? /"(openapi|swagger)"[ \t\r\n]{0,64}:/.test(text) : someLineBegins(text, /^(openapi|swagger)[ \t]{0,16}:/);
    case 'gradle':
      return text.trim().length > 0;
  }
}

export const manifestProvider: Provider = {
  id: MANIFEST_READER.id,
  version: MANIFEST_READER.version,
  reader: MANIFEST_READER,
  select: (paths) =>
    paths
      .filter((path) => Object.hasOwn(MANIFESTS, baseName(path)) && !path.split('/').some((part) => NOT_SOURCE.has(part)))
      .sort((a, b) => a.split('/').length - b.split('/').length || (a < b ? -1 : a > b ? 1 : 0)),
  limit: MAX_MANIFESTS,
  async discover(context: ProviderContext): Promise<ProviderResult> {
    const { because } = context;
    const units: FoundUnit[] = [];
    /** By folder and kind of project: the build files that make it one, and what the module is called. */
    const modules = new Map<string, { folder: string; project: Project; name: Kept; paths: string[] }>();
    for (const path of context.files) {
      const read = await context.read(path);
      if (read.status === 'stopped') break;
      if (read.status !== 'ok') continue;
      const file = baseName(path);
      const project = MANIFESTS[file]!;
      if (!looksLike(project, file, read.text)) {
        units.push({ path, state: 'unsupported', reason: because('notBuildFile') });
        continue;
      }
      const folder = folderOf(path);
      // The folder's own name is what the module is called. The top of the source has no folder to
      // give one: it is called what the person calls the source, never a word made up here.
      const name = folder === '' ? context.source.name : context.sanitize.name(baseName(folder));
      if (name === null) {
        units.push({ path, state: 'unresolved', reason: folder === '' ? because('sourceName') : because('folderName') });
        continue;
      }
      const key = `${folder}#${project}`;
      const module = modules.get(key);
      if (module) module.paths.push(path);
      else modules.set(key, { folder, project, name, paths: [path] });
      units.push({ path, state: 'scanned' });
    }

    const facts: FoundFact[] = [];
    for (const [key, module] of modules) {
      // The nearest folder above that is a project of the same kind: a module of a multi-module build.
      let within: string | undefined;
      for (let above = folderOf(module.folder); module.folder !== '' && within === undefined; above = folderOf(above)) {
        if (modules.has(`${above}#${module.project}`)) within = context.factId('module', `${above}#${module.project}`);
        if (above === '') break;
      }
      facts.push({
        kind: 'module',
        key,
        name: module.name,
        origin: 'found',
        ...(within === undefined ? {} : { within }),
        refs: module.paths.slice(0, 8).map((path) => ({ path })),
        attrs: { project: PROJECT_WORD[module.project] },
      });
    }
    return { facts, links: [], units };
  },
};
