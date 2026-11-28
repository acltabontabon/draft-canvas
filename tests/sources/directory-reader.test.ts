import { describe, expect, it } from 'vitest';
import { REPO_LIMITS, scopedReader, type RepoLimits } from '../../src/discovery/reader';
import { directoryHandleReader } from '../../src/sources/directoryReader';
import { folder, type Tree } from './support';

/**
 * The browser's reader over a picked folder, against a folder in memory. The desktop app's reader
 * is held to the same behaviour by its own tests, in Rust (`src-tauri/src/sources/reader.rs`).
 */

const SHOP: Tree = {
  'docker-compose.yml': 'services: {}\n',
  'README.md': '# Shop\n',
  orders: { 'pom.xml': '<project/>', src: { 'App.java': 'class App {}\n' } },
};

const limits = (over: Partial<RepoLimits>): RepoLimits => ({ ...REPO_LIMITS, ...over });

describe('a folder picked in the browser', () => {
  it('lists regular files, relative, with forward slashes, sorted', async () => {
    const reader = directoryHandleReader(folder(SHOP));
    expect(await reader.list()).toEqual({ paths: ['README.md', 'docker-compose.yml', 'orders/pom.xml', 'orders/src/App.java'], truncated: false });
    expect(await reader.read('orders/pom.xml')).toEqual({ status: 'ok', text: '<project/>' });
    // One spelling names a file: the one it was listed by. Nothing is tidied into it.
    for (const path of ['./orders//pom.xml', 'orders//pom.xml', ' orders/pom.xml ', 'orders\\pom.xml', './orders/./pom.xml', 'orders/pom.xml/']) expect(await reader.read(path), path).toEqual({ status: 'outside' });
  });

  it('neither lists nor reads what is never read', async () => {
    const opened: string[] = [];
    const refused: Tree = {
      '.git': { HEAD: 'ref: refs/heads/main', config: '[core]' },
      '.env': 'TOKEN=abc',
      '.env.production': 'TOKEN=abc',
      '.npmrc': '//registry/:_authToken=abc',
      '.vscode': { 'settings.json': '{}' },
      '.aws': { credentials: '[default]' },
      '.docker': { 'config.json': '{}' },
      node_modules: { pkg: { 'package.json': '{}' } },
      deploy: { id_rsa: 'key', 'server.pem': 'key', 'tls.key': 'key', 'release.jks': 'key' },
      infra: { 'terraform.tfstate': '{}', 'prod.tfvars': 'x' },
      k8s: { 'db-secret.yaml': 'kind: Secret' },
      secrets: { 'db.txt': 'hunter2' },
      'credentials.json': '{}',
    };
    const kept: Tree = { '.devcontainer': { 'docker-compose.yml': 'x' }, '.github': { workflows: { 'ci.yml': 'x' } }, app: { 'config.json': '{}' }, build: { 'Dockerfile': 'x' }, src: { 'CredentialsProvider.java': 'x' } };
    const reader = directoryHandleReader(folder({ ...refused, ...kept, k8s: { ...(refused.k8s as Tree), 'deployment.yaml': 'x' } }, { opened }));
    expect(await reader.list()).toEqual({
      // A `.pem` is as often a certificate as a key: it is listed, and what it says decides whether it is read.
      paths: ['.devcontainer/docker-compose.yml', '.github/workflows/ci.yml', 'app/config.json', 'build/Dockerfile', 'deploy/server.pem', 'k8s/deployment.yaml', 'src/CredentialsProvider.java'],
      truncated: false,
    });
    for (const path of ['.git/HEAD', '.env', '.env.production', '.npmrc', '.vscode/settings.json', '.aws/credentials', '.docker/config.json', 'node_modules/pkg/package.json', 'deploy/id_rsa', 'deploy/tls.key', 'deploy/release.jks', 'infra/terraform.tfstate', 'infra/prod.tfvars', 'k8s/db-secret.yaml', 'secrets/db.txt', 'credentials.json']) {
      expect(await reader.read(path), path).toEqual({ status: 'unreadable', detail: 'refused' });
    }
    // Not one of them was so much as opened.
    expect(opened).toEqual([]);
  });

  it('reads only what it listed, under the spelling it was listed by', async () => {
    const opened: string[] = [];
    const reader = directoryHandleReader(folder({ 'Notes.txt': 'x', 'caf\u00e9.txt': 'x', 'server.key': 'k' }, { opened }));
    expect((await reader.list()).paths).toEqual(['Notes.txt', 'caf\u00e9.txt']);
    for (const path of ['notes.txt', 'NOTES.TXT', 'cafe\u0301.txt', 'absent.txt', 'Notes.txt/x']) expect(await reader.read(path), path).toEqual({ status: 'missing' });
    // The Kelvin sign: another name to the rules, and no file this reader listed.
    expect(await reader.read('server.\u212aey')).toEqual({ status: 'missing' });
    expect(opened).toEqual([]);
    expect(await reader.read('Notes.txt')).toEqual({ status: 'ok', text: 'x' });
  });

  it('answers a path that leads out as outside, whatever its spelling', async () => {
    const opened: string[] = [];
    const reader = directoryHandleReader(folder(SHOP, { opened }));
    for (const path of ['/etc/passwd', '../outside', 'orders/../../outside', 'C:/Windows/system.ini', 'c:file.txt', '\\\\host\\share\\x', 'orders/pom.xml:stream', 'orders/pom.xml::$DATA', 'orders/pom.xml.', 'orders/NUL', 'orders/pom.xml\u0000', '', 'https://example.com/x', 'file:///etc/passwd']) {
      expect(await reader.read(path), JSON.stringify(path)).toEqual({ status: 'outside' });
    }
    expect(opened).toEqual([]);
  });

  it('leaves alone anything that is neither a file nor a folder', async () => {
    const reader = directoryHandleReader(folder({ 'a.txt': 'x', link: { kind: 'symlink' }, odd: { kind: 'device' } }));
    expect(await reader.list()).toEqual({ paths: ['a.txt'], truncated: false });
    expect(await reader.read('link')).toEqual({ status: 'missing' });
  });

  it('hides what a .gitignore hides, at every level, without reading it', async () => {
    const opened: string[] = [];
    const tree: Tree = {
      '.gitignore': 'target/\n*.log\n/local.yml\n',
      'pom.xml': 'x',
      'local.yml': 'hidden',
      'run.log': 'hidden',
      target: { classes: { 'pom.xml': 'hidden' } },
      services: {
        'local.yml': 'kept',
        orders: { '.gitignore': '/settings.local.json\nout/\n', 'pom.xml': 'x', 'settings.local.json': 'hidden', out: { 'a.js': 'hidden' }, deep: { 'trace.log': 'hidden' } },
      },
    };
    const reader = directoryHandleReader(folder(tree, { opened }));
    expect(await reader.list()).toEqual({ paths: ['pom.xml', 'services/local.yml', 'services/orders/pom.xml'], truncated: false });
    // Only the two `.gitignore` files were opened to make the listing.
    expect(opened).toEqual(['.gitignore', '.gitignore']);
    for (const path of ['local.yml', 'run.log', 'target/classes/pom.xml', 'services/orders/settings.local.json', 'services/orders/out/a.js', 'services/orders/deep/trace.log']) {
      expect(await reader.read(path), path).toEqual({ status: 'unreadable', detail: 'refused' });
    }
    expect(await reader.read('services/absent.yml')).toEqual({ status: 'missing' });
    expect(opened).toHaveLength(2);
    // A scope below the top still answers to the `.gitignore` above it.
    expect(await scopedReader(directoryHandleReader(folder(tree)), 'services/orders').list()).toEqual({ paths: ['services/orders/pom.xml'], truncated: false });
  });

  it('stops a listing at its limits and says so', async () => {
    const many: Tree = Object.fromEntries(Array.from({ length: 12 }, (_, n) => [`d${String(n).padStart(2, '0')}`, { 'f.txt': 'x' }]));
    const few = await directoryHandleReader(folder(many), limits({ maxFiles: 5 })).list();
    expect(few.truncated).toBe(true);
    // The first five by name, whatever order the browser listed in.
    expect(few.paths).toEqual(Array.from({ length: 5 }, (_, n) => `d0${n}/f.txt`));
    expect((await directoryHandleReader(folder(many)).list()).truncated).toBe(false);
  });

  it('does not enter a folder past the depth limit, and says so', async () => {
    const tree: Tree = { a: { b: { c: { 'at.txt': 'x', d: { 'past.txt': 'x' } } } } };
    const reader = directoryHandleReader(folder(tree), limits({ maxDepth: 3 }));
    expect(await reader.list()).toEqual({ paths: ['a/b/c/at.txt'], truncated: true });
    expect(await reader.read('a/b/c/d/past.txt')).toEqual({ status: 'unreadable', detail: 'refused' });
    expect(await reader.read('a/b/c/at.txt')).toEqual({ status: 'ok', text: 'x' });
  });

  it('refuses a file past the cap, measured or grown since', async () => {
    const reader = directoryHandleReader(folder({ 'at.txt': 'x'.repeat(64), 'over.txt': 'x'.repeat(65), 'grew.txt': 'x'.repeat(10) }, { grow: { 'grew.txt': 4096 } }), limits({ maxFileBytes: 64 }));
    expect(await reader.read('at.txt')).toEqual({ status: 'ok', text: 'x'.repeat(64) });
    expect(await reader.read('over.txt')).toEqual({ status: 'too-large' });
    expect(await reader.read('grew.txt')).toEqual({ status: 'too-large' });
  });

  it('tells binary from text, and keeps text that is not UTF-8 as text', async () => {
    const binary = new Uint8Array(8192).fill(120);
    binary[8191] = 0;
    const reader = directoryHandleReader(
      folder({ 'binary.dat': binary, 'utf16.txt': new Uint8Array([0xff, 0xfe, 97, 0, 98, 0]), 'latin1.txt': new Uint8Array([99, 97, 102, 0xe9, 10]), 'bom.txt': new Uint8Array([0xef, 0xbb, 0xbf, 97]), 'empty.txt': '' }),
    );
    expect(await reader.read('binary.dat')).toEqual({ status: 'binary' });
    expect(await reader.read('utf16.txt')).toEqual({ status: 'binary' });
    // As the command line's reader and the desktop's decode them.
    expect(await reader.read('latin1.txt')).toEqual({ status: 'ok', text: 'caf\ufffd\n' });
    expect(await reader.read('bom.txt')).toEqual({ status: 'ok', text: '\ufeffa' });
    expect(await reader.read('empty.txt')).toEqual({ status: 'ok', text: '' });
  });

  it('refuses a key by what it says, whatever it is called', async () => {
    const reader = directoryHandleReader(folder({ 'notes.txt': 'see below\n-----BEGIN OPENSSH PRIVATE KEY-----\nb3Blbn', 'sa.json': '{"private_key": "-----BEGIN PRIVATE KEY-----\\n"}', 'cert.txt': '-----BEGIN CERTIFICATE-----\n' }));
    expect(await reader.read('notes.txt')).toEqual({ status: 'unreadable', detail: 'refused' });
    expect(await reader.read('sa.json')).toEqual({ status: 'unreadable', detail: 'refused' });
    expect((await reader.read('cert.txt')).status).toBe('ok');
  });

  it('counts reads, and stops at the limit of one run', async () => {
    const reader = directoryHandleReader(folder(SHOP), limits({ maxReads: 2 }));
    expect((await reader.read('README.md')).status).toBe('ok');
    // A path that names nothing costs nothing; a file that fails to open is still a read.
    expect((await reader.read('absent.md')).status).toBe('missing');
    expect((await reader.read('orders/pom.xml')).status).toBe('ok');
    expect(await reader.read('docker-compose.yml')).toEqual({ status: 'unreadable', detail: 'limit' });
  });

  it('says a file that cannot be opened was not read, and nothing more', async () => {
    const reader = directoryHandleReader(folder(SHOP, { fail: ['README.md'] }));
    expect(await reader.read('README.md')).toEqual({ status: 'unreadable' });
  });

  it('lists once: a file that appears later is not one it reads', async () => {
    const tree: Tree = { 'a.txt': 'x' };
    const reader = directoryHandleReader(folder(tree));
    await reader.list();
    tree['b.txt'] = 'y';
    expect((await reader.list()).paths).toEqual(['a.txt']);
    expect(await reader.read('b.txt')).toEqual({ status: 'missing' });
    // The caller cannot change what was listed by changing what it was handed.
    (await reader.list()).paths.push('b.txt');
    expect((await reader.list()).paths).toEqual(['a.txt']);
  });

  it('makes a listing incomplete when a folder cannot be read', async () => {
    const broken = folder(SHOP);
    const whole = folder({ 'a.txt': 'x', sub: {} });
    const failing = { ...whole, async *entries() {
      yield ['a.txt', { kind: 'file', name: 'a.txt', getFile: async () => ({ size: 1, slice: () => ({ arrayBuffer: async () => new ArrayBuffer(1) }) }) }] as [string, never];
      yield ['sub', { ...broken, entries: () => ({ [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(new Error('/Users/me/secret-path')) }) }) }] as [string, never];
    } };
    const listing = await directoryHandleReader(failing).list();
    expect(listing).toEqual({ paths: ['a.txt'], truncated: true });
    expect(JSON.stringify(listing)).not.toContain('secret-path');
  });

  it('never says where anything is', async () => {
    const reader = directoryHandleReader(folder({ ...SHOP, '.env': 'TOKEN=abc' }, { name: '/Users/me/work/shop' }));
    const answers = [await reader.list(), await reader.read('.env'), await reader.read('absent'), await reader.read('/etc/passwd'), await reader.read('orders')];
    for (const answer of answers) {
      const text = JSON.stringify(answer);
      expect(text).not.toContain('/Users/');
      expect(text).not.toContain('TOKEN');
      expect(text).not.toContain('passwd');
    }
  });
});
