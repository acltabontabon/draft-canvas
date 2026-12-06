import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The privacy promise, enforced rather than asserted.
 *
 * Draft Canvas claims that nothing you draw leaves your machine. That claim is
 * only worth anything if it is mechanically checked, so this walks the entire
 * source tree looking for any way a byte could reach the network. If someone
 * adds a `fetch` in a year's time, this test is what tells them.
 */

const ROOT = join(import.meta.dirname, '..');
const SRC = join(ROOT, 'src');

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      out.push(...sourceFiles(path));
    } else if (/\.(ts|tsx)$/.test(entry)) {
      out.push(path);
    }
  }
  return out;
}

/**
 * Every way a browser can talk to a server. Any mention in code counts — `fetch?.(`, `fetch.call`, an
 * alias or a `Reflect.apply` all start from the name — but not in a comment, so prose explaining why
 * something never fetches doesn't trip it.
 */
const NETWORK_APIS: [string, RegExp][] = [
  ['fetch', /\bfetch\b/],
  ['XMLHttpRequest', /\bXMLHttpRequest\b/],
  ['EventSource', /\bEventSource\b/],
  ['sendBeacon', /\bsendBeacon\b/],
  ['importScripts', /\bimportScripts\b/],
  ['WebTransport', /\bWebTransport\b/],
  ['WebSocketStream', /\bWebSocketStream\b/],
  ['dynamic remote import', /\bimport\s*\(\s*['"`]https?:/],
];

/** Source with its comments removed (a `//` inside a URL's `://` is left alone). */
function code(file: string): string {
  return readFileSync(file, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

/**
 * The ways collaboration talks to a peer. Any mention counts, not only a constructor call: a type,
 * a `globalThis` lookup or an alias is how such a call starts. They are allowed in exactly one
 * place, `src/collab/transport/`, which hands the rest of the app whole messages and nothing else.
 * Collaboration is opt-in and peer-to-peer; diagrams still never reach a server.
 */
const PEER_APIS: [string, RegExp][] = [
  // Vendor-prefixed names too (`webkitRTCPeerConnection`): the same API under another spelling.
  ['RTCPeerConnection', /\b\w*RTCPeerConnection\b/],
  ['RTCDataChannel', /\b\w*RTCDataChannel\b/],
  ['WebSocket', /\bWebSocket\b/],
];
const TRANSPORT_DIR = join(SRC, 'collab', 'transport') + sep;
/** The starters gallery's reader: the one file allowed to call `fetch` (see its test below). */
const GALLERY_REMOTE = join(SRC, 'gallery', 'remote.ts');

/** Ways code could be built from a string at runtime. */
const EVAL_APIS: [string, RegExp][] = [
  ['eval', /\beval\s*\(/],
  ['Function constructor', /\bnew\s+Function\s*\(/],
  ['setTimeout with a string', /setTimeout\s*\(\s*['"`]/],
];

/**
 * The headless CLI is held to the same promise, and to one more: it reads a repository it does not
 * trust, so it must have no way to run a program or talk to a server, whatever a file in that
 * repository says.
 */
describe('the headless CLI reads files and nothing else', () => {
  const files = sourceFiles(join(ROOT, 'cli'));
  const BANNED: [string, RegExp][] = [
    ...NETWORK_APIS,
    ...PEER_APIS,
    ...EVAL_APIS,
    ['a child process', /child_process|\bspawn(Sync)?\b|\bexec(File)?(Sync)?\s*\(/],
    ['a network module', /['"](node:)?(http|https|http2|net|tls|dgram|dns|worker_threads|vm)['"]/],
    ['an environment read', /process\.env\b/],
  ];

  it('finds the CLI', () => {
    expect(files.length).toBeGreaterThanOrEqual(3);
  });

  it.each(BANNED)('uses no %s in cli/', (_name, pattern) => {
    expect(files.filter((file) => pattern.test(code(file))).map((file) => relative(ROOT, file))).toEqual([]);
  });

  it('writes only the output file it is given', () => {
    const writers = files.filter((file) => /\b(writeFileSync|writeFile|appendFile\w*|rm(Sync)?|unlink\w*|rename\w*|mkdir\w*|copyFile\w*)\s*\(/.test(code(file)));
    expect(writers.map((file) => relative(ROOT, file).split(sep).join('/'))).toEqual(['cli/commands.ts']);
    expect(code(join(ROOT, 'cli', 'commands.ts')).match(/\bwriteFileSync\s*\(/g)).toHaveLength(1);
  });
});

/**
 * Discovery reads source a person has on their own machine, and it reads it only through the reader
 * it is handed. Nothing in `src/discovery/` may have another way to a file, a program, a network or
 * the machine it runs on: no path of its own, no environment, no clock that decides a result.
 */
describe('discovery reads through its reader and nothing else', () => {
  const files = sourceFiles(join(SRC, 'discovery'));
  const BANNED: [string, RegExp][] = [
    ...NETWORK_APIS,
    ...PEER_APIS,
    ...EVAL_APIS,
    ['the process', /\bprocess\b/],
    ['a file system', /['"](node:)?fs(\/promises)?['"]|\breadFile\w*\b|\bwriteFile\w*\b|\breaddir\w*\b|\bFileSystem\w*Handle\b|\bshowDirectoryPicker\b/],
    ['a child process', /child_process|\bspawn(Sync)?\b|\bexec(File)?(Sync)?\s*\(/],
    ['a Node module', /['"]node:[a-z_/]+['"]|\brequire\s*\(/],
    ['a path of its own', /\bfrom\s+['"](node:)?(path|os|url)['"]|\bhomedir\b|\bcwd\b|\b__dirname\b|import\.meta\b|file:\/\//],
    ['a worker or a timer', /\bnew\s+Worker\b|\bsetTimeout\b|\bsetInterval\b/],
    ['browser storage', /\bindexedDB\b|\blocalStorage\b|\bsessionStorage\b/],
    ['the DOM', /\bdocument\.|\bwindow\.|\bnavigator\./],
  ];

  it('finds discovery', () => {
    expect(files.length).toBeGreaterThanOrEqual(8);
  });

  it.each(BANNED)('uses no %s in src/discovery/', (_name, pattern) => {
    expect(files.filter((file) => pattern.test(code(file))).map((file) => relative(ROOT, file))).toEqual([]);
  });

  it('imports one package, the parser, and only where a YAML or JSON document is read', () => {
    const packages = new Map<string, string[]>();
    for (const file of files) {
      for (const [, specifier] of code(file).matchAll(/\bfrom\s+['"]([^'".][^'"]*)['"]/g)) packages.set(specifier!, [...(packages.get(specifier!) ?? []), relative(ROOT, file).split(sep).join('/')]);
    }
    expect([...packages]).toEqual([['yaml', ['src/discovery/providers/data.ts']]]);
  });

  it('never builds a reader over a folder: it is handed one', () => {
    // `memoryReader` is the one reader made here over content, over text a caller already holds.
    // The worker's end (`serve.ts`) makes the other: one that holds nothing and asks the page for
    // each file by path, where the reader that was handed over stays. The readers over a folder
    // are the CLI's (`cli/repo.ts`), the desktop's (`src/desktop/sources.ts`, which asks the shell)
    // and the browser's (`src/sources/directoryReader.ts`).
    const makers = files.filter((file) => /\blist\s*:\s*async\b/.test(code(file))).map((file) => relative(ROOT, file).split(sep).join('/'));
    expect(makers.sort()).toEqual(['src/discovery/reader.ts', 'src/discovery/serve.ts']);
  });
});

/**
 * A connected source is a folder on the person's own machine. It is read where it is, for what it
 * holds, and never changed; where it is never reaches the page on the desktop, and never leaves the
 * page in a browser.
 */
describe('a connected source is read on the device and never changed', () => {
  const rel = (file: string) => relative(ROOT, file).split(sep).join('/');
  const files = [...sourceFiles(join(SRC, 'sources')), join(SRC, 'desktop', 'sources.ts'), join(SRC, 'store', 'sourcesStore.ts')];

  it('finds the device side of sources', () => {
    expect(files.length).toBeGreaterThanOrEqual(8);
  });

  it.each([...NETWORK_APIS, ...PEER_APIS, ...EVAL_APIS])('uses no %s', (_name, pattern) => {
    expect(files.filter((file) => pattern.test(code(file))).map(rel)).toEqual([]);
  });

  it('has no way to write to, rename or remove anything in a picked folder', () => {
    const writes = /\bcreateWritable\b|\bremoveEntry\b|\breadwrite\b|\bgetFileHandle\b|\bgetDirectoryHandle\b|\bshowSaveFilePicker\b|\bshowOpenFilePicker\b|\.move\s*\(|\.remove\s*\(/;
    // The two files that ever hold a browser's handle to a folder. (Elsewhere "readwrite" is how
    // this device's own storage is written, and `removeEntry` is an option of a store action.)
    const holders = [join(SRC, 'sources', 'directoryReader.ts'), join(SRC, 'sources', 'browserAccess.ts')];
    expect(holders.filter((file) => writes.test(code(file))).map(rel)).toEqual([]);
  });

  it('asks the browser for a folder in one place, for reading only, and never fills the gap where it cannot', () => {
    const pickers = sourceFiles(SRC).filter((file) => /\bshowDirectoryPicker\b/.test(code(file))).map(rel);
    expect(pickers).toEqual(['src/sources/browserAccess.ts']);
    const access = code(join(SRC, 'sources', 'browserAccess.ts'));
    expect(access.match(/mode:\s*'[a-z]+'/g)!.every((mode) => mode === "mode: 'read'")).toBe(true);
    expect(access).not.toMatch(/webkitdirectory|webkitGetAsEntry|<input/);
  });

  it('keeps nothing of a source in localStorage or sessionStorage', () => {
    expect(files.filter((file) => /\blocalStorage\b|\bsessionStorage\b|\bpreferences\b/.test(code(file))).map(rel)).toEqual([]);
  });

  it('starts the discovery worker from one place, and runs discovery nowhere else', () => {
    const starters = sourceFiles(SRC).filter((file) => /discovery\/worker/.test(code(file))).map(rel);
    expect(starters).toEqual(['src/sources/discoveryClient.ts']);
    // The providers and the run are imported by the worker's own files, the Node-side index and the
    // checks that share the Compose reader, and by nothing the editor loads.
    const runners = sourceFiles(SRC)
      .filter((file) => !file.startsWith(join(SRC, 'discovery') + sep) && !file.startsWith(join(SRC, 'checks') + sep))
      .filter((file) => /from\s+['"][^'"]*discovery\/(run|serve|index|providers)[^'"]*['"]|from\s+['"][^'"]*\/discovery['"]/.test(code(file)));
    expect(runners.map(rel)).toEqual([]);
  });

  it('never sends the shell a path the page made up: a source is a handle and a path inside it', () => {
    const adapter = code(join(SRC, 'desktop', 'tauri', 'api.ts'));
    const calls = [...adapter.matchAll(/call\('source_[a-z_]+', \{([^}]*)\}\)/g)].map((match) => match[1]!.trim());
    expect(calls).toHaveLength(13);
    // Which document is `doc`: the file's own handle or a draft's id, never an id of a diagram.
    // And no call moves a draft's connections to a file: the save that makes the file does, in the shell.
    // Watching and observing name a folder by its handle too, and what the shell says changed
    // (`source_pending`) is asked for by a count alone.
    for (const args of calls)
      expect(args).toMatch(/^(doc, sourceId(, commit: commit \?\? null)?|doc, handle(, (scope|path|path, line: line \?\? null|on|note|known: known \?\? null, fresh: fresh \?\? \[\]))?|limit)$/);
    expect(adapter).not.toMatch(/source_follow/);
    expect(adapter).not.toMatch(/source_[a-z_]+', \{[^}]*diagramId/);
  });
});

describe('nothing on the canvas can reach a network', () => {
  const files = sourceFiles(SRC);

  it('finds source files to check', () => {
    expect(files.length).toBeGreaterThan(20);
  });

  it('catches the ways around a call-shaped pattern', () => {
    const caught = (text: string) => NETWORK_APIS.some(([, pattern]) => pattern.test(text));
    for (const sneaky of ['fetch?.(url)', 'fetch.call(null, url)', 'Reflect.apply(fetch, null, [url])', 'const get = fetch;', 'new globalThis.EventSource(u)', 'new WebTransport(u)', 'new WebSocketStream(u)']) {
      expect(caught(sneaky), sneaky).toBe(true);
    }
  });

  it.each(NETWORK_APIS)('uses no %s anywhere in src/ (but the starters gallery\'s one reader)', (name, pattern) => {
    const offenders = files.filter((file) => !(name === 'fetch' && file === GALLERY_REMOTE) && pattern.test(code(file)));
    expect(offenders.map((file) => relative(ROOT, file))).toEqual([]);
  });

  it('lets the starters gallery read only from its own public repository', () => {
    // The one `fetch` in the app reads files of the opt-in starters gallery. It builds every URL
    // from `GALLERY_BASE`, and the only origin it may name is GitHub's raw file host.
    const remote = code(GALLERY_REMOTE);
    expect(remote.match(/\bfetch\b/g)).toHaveLength(1);
    expect(remote).toMatch(/fetch\(GALLERY_BASE \+ path,/);
    expect(remote).toMatch(/credentials: 'omit'/);
    expect(remote).not.toMatch(/https?:\/\//);
    const source = code(join(SRC, 'gallery', 'source.ts'));
    const origins = new Set([...source.matchAll(/https?:\/\/[^/`'"]+/g)].map(([origin]) => origin));
    expect([...origins].sort()).toEqual(['https://github.com', 'https://raw.githubusercontent.com']);
  });

  it.each(PEER_APIS)('uses %s only in src/collab/transport/', (_name, pattern) => {
    const offenders = files.filter((file) => !file.startsWith(TRANSPORT_DIR) && pattern.test(readFileSync(file, 'utf8')));
    expect(offenders.map((file) => relative(ROOT, file))).toEqual([]);
  });

  it('allows peer connections in exactly one directory, and it is in use', () => {
    // The allowlist above is a single prefix; this keeps it from quietly covering nothing.
    expect(files.some((file) => file.startsWith(TRANSPORT_DIR) && /\bRTCPeerConnection\b/.test(readFileSync(file, 'utf8')))).toBe(true);
  });

  it('is reached only from src/collab/', () => {
    const collab = join(SRC, 'collab') + sep;
    const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"`]([^'"`]+)['"`]/g;
    const offenders = files.filter((file) => {
      if (file.startsWith(collab)) return false;
      return [...readFileSync(file, 'utf8').matchAll(SPECIFIER)].some(([, specifier]) => {
        if (!specifier!.startsWith('.')) return false;
        return (resolve(dirname(file), specifier!) + sep).startsWith(TRANSPORT_DIR);
      });
    });
    expect(offenders.map((file) => relative(ROOT, file))).toEqual([]);
  });

  it.each(EVAL_APIS)('never evaluates code from a string (%s)', (_name, pattern) => {
    const offenders = files.filter((file) => pattern.test(readFileSync(file, 'utf8')));
    expect(offenders.map((file) => relative(ROOT, file))).toEqual([]);
  });

  it('declares no remote origin in the built HTML', () => {
    const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
    // What this is guarding is a *fetched subresource*: a script, a stylesheet, a font, an image
    // the browser goes and gets while loading the app. The favicon is an inline data URI, and
    // nothing else may point outward.
    //
    // `rel="canonical"` is exempt, and only that. It is metadata for a crawler — the browser never
    // requests it — in the same category as the og:image URL two lines below it, which has always
    // been allowed because it sits in a `content` attribute rather than an `href`. It exists
    // because the app is served one level under the landing page and should not be indexed as a
    // second copy of it.
    const fetched = html.replace(/<link\s[^>]*rel=["']canonical["'][^>]*>/g, '');
    expect(fetched).not.toMatch(/(src|href)\s*=\s*["']https?:/);
  });

  it('pulls in no analytics or telemetry package', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    const deps = Object.keys(pkg.dependencies ?? {});
    expect(deps).toEqual(
      expect.arrayContaining([
        '@xyflow/react',
        // React Flow's own engine, already shipped inside it: named so the canvas can start a
        // connection from its own handles (`canvas/DraftHandle.tsx`).
        '@xyflow/system',
        'idb',
        'react',
        'react-dom',
        'refractor',
        'zustand',
        'fflate',
        'react-aria-components',
        'simple-icons',
        // Reads a Text element's Markdown. Parsing only: layout and drawing stay the app's own.
        'marked',
        // Canvas Evolution's browser history backend (docs/reference/evolution.md, ADR-1): a maintained
        // Git implementation instead of thousands of lines of our own. Loaded only in the history
        // worker, and never its network client: `isomorphic-git/http/*` is imported nowhere.
        'isomorphic-git',
        // The `Buffer` isomorphic-git expects, installed as a global in the history worker only.
        'buffer',
        // Reads Docker Compose files, for a discovery run and when a diagram's evidence is checked
        // (`discovery/providers/compose.ts`). Parsing only, with aliases capped; nothing in a file is
        // run or followed.
        'yaml',
      ]),
    );
    // A short, auditable dependency list is part of the promise.
    expect(deps).toHaveLength(14);
    for (const name of deps) {
      expect(name).not.toMatch(/analytics|telemetry|sentry|tracking|posthog|mixpanel|segment/i);
    }
  });

  // The desktop app's Tauri packages are development dependencies on purpose: they are bundled only
  // into the desktop build (`vite --mode desktop`), and never reach what the web serves.
  it('keeps the desktop shell’s packages out of the web app’s dependencies', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    expect(Object.keys(pkg.dependencies ?? {}).filter((name) => name.startsWith('@tauri-apps/'))).toEqual([]);
  });
});

describe('the desktop shell is reached from one place', () => {
  // The rest of the app must not care which host it runs in: it talks to `src/desktop/api.ts`, and
  // only `src/desktop/tauri/` turns that into calls to Tauri.
  it('imports Tauri only from src/desktop/tauri/', () => {
    const tauriDir = join(SRC, 'desktop', 'tauri');
    const offenders = sourceFiles(SRC).filter(
      (file) => !file.startsWith(tauriDir) && /from\s+['"]@tauri-apps\//.test(readFileSync(file, 'utf8')),
    );
    expect(offenders.map((file) => relative(ROOT, file))).toEqual([]);
  });

  it('never reaches for the Tauri globals directly', () => {
    const offenders = sourceFiles(SRC).filter((file) => /__TAURI|window\.isTauri|globalThis\.isTauri/.test(readFileSync(file, 'utf8')));
    expect(offenders.map((file) => relative(ROOT, file))).toEqual([]);
  });
});

describe('localStorage holds preferences only', () => {
  const files = sourceFiles(SRC);

  // Matches real access (`localStorage.getItem`, `localStorage[key]`) rather
  // than the word, so prose about storage in a comment is not a false alarm.
  const WEB_STORAGE = /\b(?:local|session)Storage\s*[.[]/;

  it('is accessed from exactly two modules', () => {
    const users = files.filter(
      (file) => WEB_STORAGE.test(readFileSync(file, 'utf8')) && !file.endsWith('preferences.ts'),
    );
    // Funnelling access through one module is what makes the claim checkable. The one other user is
    // the reload stash: the open canvas's unsaved edits, written to sessionStorage by a page as it
    // unloads and read back once by the page that replaces it — the tab's own work, gone with the
    // tab (`src/storage/reloadStash.ts`, and `docs/reference/privacy.md` says so). Anything else
    // here is a new place a document could end up.
    expect(users.map((file) => relative(ROOT, file).split(sep).join('/'))).toEqual(['src/storage/reloadStash.ts']);
  });

  it('stores no canvas content, only short named preferences', () => {
    const source = readFileSync(join(SRC, 'lib/preferences.ts'), 'utf8');
    // Every key is namespaced and passed in by the caller; nothing serializes
    // a document here.
    expect(source).not.toMatch(/JSON\.stringify/);
    expect(source).toContain("const PREFIX = 'draft-canvas.'");
  });

  it('caps what a preference may contain', () => {
    const source = readFileSync(join(SRC, 'lib/preferences.ts'), 'utf8');
    expect(source).toMatch(/MAX_LENGTH\s*=\s*\d+/);
    expect(source).toContain('setItem');
  });
});

describe('where a diagram is stored does not depend on where the app is served from', () => {
  const files = sourceFiles(SRC);

  /*
   * The editor moved from /draft-canvas/ to /draft-canvas/editor/ without anyone re-importing a
   * diagram, and that only held because no storage name is derived from the URL: the IndexedDB
   * databases and the localStorage prefix are plain constants, so they are per-origin and the path
   * is irrelevant. This is what keeps that true. A key built from `location.pathname` or
   * `import.meta.env.BASE_URL` would orphan every existing diagram the next time the app is served
   * from somewhere else — silently, and only for people who already had work saved.
   */
  const PATH_DERIVED = /(?:indexedDB\.open|DB_NAME|KEY_DB_NAME|PREFIX)[^;\n]*(?:location\.|BASE_URL)/;

  it('names no database or preference key after the URL', () => {
    const offenders = files.filter((file) => PATH_DERIVED.test(readFileSync(file, 'utf8')));
    expect(offenders.map((file) => relative(ROOT, file))).toEqual([]);
  });

  it('keeps the database names constant', () => {
    expect(readFileSync(join(SRC, 'storage/IndexedDbRepository.ts'), 'utf8')).toContain(
      "const DB_NAME = 'draft-canvas'",
    );
    expect(readFileSync(join(SRC, 'crypto/keyStore.ts'), 'utf8')).toContain(
      "const KEY_DB_NAME = 'draft-canvas-keys'",
    );
    expect(readFileSync(join(SRC, 'evolution/browser/historyDb.ts'), 'utf8')).toContain(
      "const HISTORY_DB_NAME = 'draft-canvas-history'",
    );
  });
});
