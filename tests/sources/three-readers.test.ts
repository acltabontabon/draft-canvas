import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fileSystemReader } from '../../cli/repo';
import { composeProvider, discover, manifestProvider, type ReadResult, type RepoReader } from '../../src/discovery';
import { directoryHandleReader } from '../../src/sources/directoryReader';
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
  for (const [path, target] of Object.entries(fixture.links)) symlinkSync(join(dir, target), join(dir, path));
  onDisk = fileSystemReader(dir, undefined, 'source');
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe.each([
  ['the command line, reading a source', () => onDisk],
  ['a folder picked in a browser', () => directoryHandleReader(folder(asHandles()))],
] as const)('%s', (_name, reader) => {
  it('lists exactly what every reader lists', async () => {
    expect(await reader().list()).toEqual({ paths: fixture.listed, truncated: false });
  });

  it.each(Object.entries(fixture.reads))('answers %s as every reader does', async (path, expected) => {
    expect(await reader().read(path)).toEqual(expected);
  });
});

describe('the same folder is the same snapshot from each reader', () => {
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

describe('the command line, reading what a diagram cites', () => {
  it('lists as it always has, and opens no file whose name says it holds credentials', async () => {
    const cited = fileSystemReader(dir);
    const listing = await cited.list();
    // Everything a diagram may point at is still listed: a reference to a file that is there must
    // not read as one to a file that is gone.
    for (const path of ['.env', 'deploy/server.pem', 'local.yml', 'target/classes/META-INF/pom.xml', '.vscode/settings.json']) expect(listing.paths, path).toContain(path);
    for (const path of ['.env', '.env.production', '.npmrc', 'deploy/id_rsa', 'deploy/server.pem', 'infra/terraform.tfstate', 'infra/prod.tfvars', 'k8s/db-secret.yaml', 'secrets/docker-compose.yml', 'credentials.json']) {
      expect(await cited.read(path), path).toEqual({ status: 'unreadable', detail: 'refused' });
    }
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
