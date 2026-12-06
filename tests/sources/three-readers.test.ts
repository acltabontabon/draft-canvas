import { linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fileSystemReader } from '../../cli/repo';
import { REPO_LIMITS } from '../../src/checks/evidence/reader';
import { composeProvider, discover, manifestProvider, type ReadResult, type RepoReader } from '../../src/discovery';
import { directoryHandleReader } from '../../src/sources/directoryReader';
import { symlinksAllowed } from '../platform';
import { folder, type Tree } from './support';

/**
 * One folder, three readers. A connected source is read by the desktop app (Rust), by a browser
 * (a picked folder) and by the command line, and a snapshot of one folder has to be the same
 * whichever read it. `tests/fixtures/source-reader/tree.json` is that folder with what every
 * reader must list and answer; the two TypeScript readers are held to it here and the Rust one in
 * `src-tauri/src/sources/reader.rs` (`reads_the_shared_folder_as_every_reader_does`).
 */

const fixture = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'source-reader', 'tree.json'), 'utf8')) as {
  files: Record<string, string>;
  links: Record<string, string>;
  listed: string[];
  reads: Record<string, ReadResult>;
};

let dir: string;
let onDisk: RepoReader;

/** The fixture as a browser hands it over: a tree of handles, with a link as something that is neither file nor folder. */
function asHandles(): Tree {
  const tree: Tree = {};
  const put = (path: string, value: string | { kind: string }) => {
    const names = path.split('/');
    let at = tree;
    for (const name of names.slice(0, -1)) at = (at[name] ??= {}) as Tree;
    at[names[names.length - 1]!] = value;
  };
  for (const [path, text] of Object.entries(fixture.files)) put(path, text);
  for (const path of Object.keys(fixture.links)) put(path, { kind: 'symlink' });
  return tree;
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'draftcanvas-three-readers-'));
  for (const [path, text] of Object.entries(fixture.files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  // Without them the folder on disk is not the fixture, so only the browser's reading of it is held to it.
  if (symlinksAllowed) for (const [path, target] of Object.entries(fixture.links)) symlinkSync(join(dir, target), join(dir, path));
  onDisk = fileSystemReader(dir, undefined, 'source');
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe.each([
  ['the command line, reading a source', () => onDisk, true],
  ['a folder picked in a browser', () => directoryHandleReader(folder(asHandles())), false],
] as const)('%s', (_name, reader, onDiskLinks) => {
  it.skipIf(onDiskLinks && !symlinksAllowed)('lists exactly what every reader lists', async () => {
    expect(await reader().list()).toEqual({ paths: fixture.listed, truncated: false });
  });

  it.skipIf(onDiskLinks && !symlinksAllowed).each(Object.entries(fixture.reads))('answers %s as every reader does', async (path, expected) => {
    expect(await reader().read(path)).toEqual(expected);
  });
});

describe.skipIf(!symlinksAllowed)('the same folder is the same snapshot from each reader', () => {
  const snapshotOf = (reader: RepoReader) => discover(reader, { source: { id: 'src_shop', name: 'shop' }, providers: [composeProvider, manifestProvider], now: () => 0 });

  it('finds the same facts in the same files, and nothing from what is never read', async () => {
    const fromDisk = await snapshotOf(onDisk);
    const fromBrowser = await snapshotOf(directoryHandleReader(folder(asHandles())));
    expect(fromBrowser).toEqual(fromDisk);
    expect(fromDisk.listing).toEqual({ complete: true, files: fixture.listed.length });
    const names = fromDisk.facts.map((fact) => fact.name);
    expect(names).toEqual(expect.arrayContaining(['orders-api', 'db', 'mailer', 'dev']));
    // The Compose file in a folder called `secrets`, and the build file under an ignored `target`.
    expect(names).not.toContain('hidden');
    expect(JSON.stringify(fromDisk)).not.toMatch(/never-read|secrets\/|target\/|node_modules|\.env|\.git\//);
  });

  it('follows no link, wherever it leads', async () => {
    for (const path of ['linked.txt', 'linked/orders/pom.xml']) expect((await onDisk.read(path)).status, path).toBe('outside');
    expect((await onDisk.list()).paths.some((path) => path.startsWith('linked'))).toBe(false);
  });
});

/**
 * One order of names, everywhere: UTF-16 code units, which is how the snapshot contract sorts and
 * what a plain comparison of two strings is here. It matters where a limit cuts a listing short:
 * the readers must keep the same files. `order.json` holds names past the Basic Multilingual
 * Plane, which sort the other way by code points; Rust is held to it in `reader.rs`
 * (`names_are_in_one_order_so_a_limit_keeps_the_same_files_everywhere`).
 */
describe('names in one order, at a limit', () => {
  const order = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'source-reader', 'order.json'), 'utf8')) as { files: string[]; listed: string[]; maxFiles: number; kept: string[] };
  let at: string;

  const handles = (): Tree => {
    const tree: Tree = {};
    for (const path of order.files) {
      const names = path.split('/');
      let into = tree;
      for (const name of names.slice(0, -1)) into = (into[name] ??= {}) as Tree;
      into[names[names.length - 1]!] = 'x';
    }
    return tree;
  };

  beforeAll(() => {
    at = mkdtempSync(join(tmpdir(), 'draftcanvas-order-'));
    for (const path of order.files) {
      mkdirSync(dirname(join(at, path)), { recursive: true });
      writeFileSync(join(at, path), 'x');
    }
  });
  afterAll(() => rmSync(at, { recursive: true, force: true }));

  it.each([
    ['the command line', (limits = REPO_LIMITS) => fileSystemReader(at, limits, 'source')],
    ['a folder picked in a browser', (limits = REPO_LIMITS) => directoryHandleReader(folder(handles()), limits)],
  ] as const)('%s lists them in that order, and keeps the same ones when the listing is cut short', async (_name, reader) => {
    expect(await reader().list()).toEqual({ paths: order.listed, truncated: false });
    expect(await reader({ ...REPO_LIMITS, maxFiles: order.maxFiles }).list()).toEqual({ paths: order.kept, truncated: true });
  });
});

describe('a file with a second name', () => {
  it('is neither listed nor read by the command line: the other name may be anywhere', async () => {
    const [inside, outside] = [mkdtempSync(join(tmpdir(), 'draftcanvas-links-')), mkdtempSync(join(tmpdir(), 'draftcanvas-links-out-'))];
    try {
      writeFileSync(join(outside, 'aws-creds.txt'), 'aws_secret_access_key = x\n');
      writeFileSync(join(inside, 'own.txt'), 'x\n');
      linkSync(join(outside, 'aws-creds.txt'), join(inside, 'notes.txt'));
      const reader = fileSystemReader(inside, undefined, 'source');
      expect(await reader.list()).toEqual({ paths: ['own.txt'], truncated: false });
      // The same answer the desktop gives (`reader.rs`). A browser is told nothing of links, and
      // is handed only what the person picked.
      expect(await reader.read('notes.txt')).toEqual({ status: 'outside' });
      expect(await reader.read('own.txt')).toEqual({ status: 'ok', text: 'x\n' });
    } finally {
      rmSync(inside, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  });
});

describe.skipIf(!symlinksAllowed)('the command line, reading what a diagram cites', () => {
  it('lists as it always has, and opens no file whose name says it holds credentials', async () => {
    const cited = fileSystemReader(dir);
    const listing = await cited.list();
    // Everything a diagram may point at is still listed: a reference to a file that is there must
    // not read as one to a file that is gone.
    for (const path of ['.env', 'deploy/server.pem', 'local.yml', 'target/classes/META-INF/pom.xml', '.vscode/settings.json']) expect(listing.paths, path).toContain(path);
    for (const path of ['.env', '.env.production', '.npmrc', 'deploy/id_rsa', 'deploy/private.pem', 'infra/terraform.tfstate', 'infra/prod.tfvars', 'k8s/db-secret.yaml', 'secrets/docker-compose.yml', 'credentials.json']) {
      expect(await cited.read(path), path).toEqual({ status: 'unreadable', detail: 'refused' });
    }
    // A certificate is not a credential: a `.pem` is refused for what it holds, not for its name.
    expect((await cited.read('deploy/server.pem')).status).toBe('ok');
    // What is only hidden, ignored or build output is read as before.
    expect(await cited.read('local.yml')).toEqual({ status: 'ok', text: 'ignored at the top\n' });
    expect(await cited.read('.vscode/settings.json')).toEqual({ status: 'ok', text: '{}\n' });
    expect(await cited.read('linked.txt')).toEqual({ status: 'ok', text: '# Shop\n' });
    // Nor through a link inside the folder that leads to one.
    symlinkSync(join(dir, '.env'), join(dir, 'notes.txt'));
    expect(await fileSystemReader(dir).read('notes.txt')).toEqual({ status: 'unreadable', detail: 'refused' });
    rmSync(join(dir, 'notes.txt'));
  });
});
