// @vitest-environment node
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { main, parseArgs } from '../../cli/main';
import { fileSystemReader } from '../../cli/repo';
import { fingerprint, REPO_LIMITS } from '../../src/checks';
import { createDocument, createEdge, createNode } from '../../src/document/factory';
import type { DraftDocument, DraftNode, SourceEvidence } from '../../src/document/types';
import { serializeDocument } from '../../src/export/project';
import { line, plainStore, reshaped, shape, storeDrawnThrice } from '../fixtures/drawnAgain';
import { scrubDir, symlinksAllowed } from '../platform';

const dir = mkdtempSync(join(tmpdir(), 'draftcanvas-cli-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const at = { x: 0, y: 0 };
const service = (id: string, text: string, x: number, evidence?: SourceEvidence[]): DraftNode => ({ ...createNode({ id, type: 'service', text, x, y: 0 }), ...(evidence ? { evidence } : {}) });

function diagram(name: string, document: DraftDocument): string {
  const path = join(dir, name);
  writeFileSync(path, serializeDocument(document));
  return path;
}

function shop(evidence?: SourceEvidence[]): DraftDocument {
  const base = createDocument('Shop');
  return {
    ...base,
    // Fixed, so two runs over "the same diagram" really are.
    metadata: { ...base.metadata, id: 'shop', createdAt: 0, updatedAt: 0 },
    nodes: [service('web', 'Web', 0), service('api', 'Orders API', 300, evidence), createNode({ id: 'db', type: 'database', databaseKind: 'sql', text: 'Orders', x: 600, y: 0 })],
    edges: [createEdge({ id: 'e1', source: 'web', target: 'api', semantic: 'http', semanticsOrigin: 'explicit' }), createEdge({ id: 'e2', source: 'api', target: 'db', semantic: 'readsWrites', semanticsOrigin: 'explicit' })],
  };
}

const repo = join(dir, 'repo');
mkdirSync(join(repo, 'src'), { recursive: true });
mkdirSync(join(repo, 'node_modules', 'pkg'), { recursive: true });
writeFileSync(join(repo, 'src', 'api.ts'), 'export class OrdersApi {}\n');
writeFileSync(join(repo, 'node_modules', 'pkg', 'index.js'), '');
writeFileSync(join(dir, 'secret.txt'), 'TOP-SECRET-MARKER\n');

const plain = diagram('shop.draftcanvas', shop());

describe('draftcanvas', () => {
  it('parses commands, options and values', () => {
    expect(parseArgs(['check', 'a.draftcanvas', '--repo', '.', '--json', '--fail-on=warning'])).toEqual({ command: 'check', args: { positional: ['a.draftcanvas'], flags: { repo: '.', json: true, 'fail-on': 'warning' } } });
    expect(parseArgs(['render', 'a', '-o', 'out.svg']).args.flags).toEqual({ output: 'out.svg' });
    expect(parseArgs(['check', 'a', '--repo']).error).toBe('--repo needs a value.');
    expect(parseArgs(['inspect', '--', '--odd-name']).args.positional).toEqual(['--odd-name']);
  });

  it('prints help, its version, and refuses what it does not know', async () => {
    expect((await main(['--help'])).stdout).toContain('draftcanvas check <diagram>');
    expect((await main([])).code).toBe(2);
    expect((await main(['--version'])).stdout).toMatch(/^\d+\.\d+\.\d+/);
    expect(await main(['launch', plain])).toMatchObject({ code: 2, stdout: '' });
    expect(await main(['check', plain, '--frobnicate'])).toMatchObject({ code: 2, stderr: 'Unknown option --frobnicate.\n' });
    expect(await main(['check', plain, '--fail-on', 'sometimes'])).toMatchObject({ code: 2 });
  });

  it('inspects a diagram as text and as versioned JSON', async () => {
    const text = await main(['inspect', plain]);
    expect(text.code).toBe(0);
    expect(text.stdout).toContain('1 view · 3 parts · 0 boundaries · 2 relations');
    expect(text.stdout).toContain('Orders API → Orders  readsWrites');
    const json = JSON.parse((await main(['inspect', plain, '--json'])).stdout);
    expect(json.schema).toBe('draftcanvas.inspect/1');
    expect(json.parts.map((part: { id: string }) => part.id)).toEqual(['web', 'api', 'db']);
    expect(json.relations.map((relation: { from: string; to: string }) => `${relation.from}>${relation.to}`)).toEqual(['web>api', 'api>db']);
  });

  it('checks the drawing alone, and says so when evidence was left unchecked', async () => {
    const result = await main(['check', diagram('cited.draftcanvas', shop([{ path: 'src/api.ts', basis: 'observed' }]))]);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('Evidence was not checked: name the repository with --repo.');
    expect(result.stdout).toContain('Nothing found.');
  });

  it('passes evidence that is intact and exits 1 on drift', async () => {
    const good = diagram('good.draftcanvas', shop([{ path: 'src/api.ts', basis: 'observed', symbol: 'OrdersApi' }]));
    const ok = await main(['check', good, '--repo', repo]);
    expect(ok).toMatchObject({ code: 0, stderr: '' });
    expect(ok.stdout).toContain('1 evidence entry, 1 intact');

    const bad = diagram('bad.draftcanvas', shop([{ path: 'src/gone.ts', basis: 'observed' }]));
    const drift = await main(['check', bad, '--repo', repo, '--json']);
    expect(drift.code).toBe(1);
    const report = JSON.parse(drift.stdout);
    expect(report.schema).toBe('draftcanvas.check/1');
    expect(report.counts).toEqual({ error: 1, warning: 0, info: 0 });
    expect(report.findings[0]).toMatchObject({ rule: 'evidence/missing-file', class: 'drift', severity: 'error', subjects: ['api'] });
    expect(report.checked.evidence).toEqual({ cited: 1, intact: 0 });
    expect((await main(['check', bad, '--repo', repo, '--fail-on', 'never'])).code).toBe(0);
  });

  it('checks the rules in a rule file, and honours waivers until they expire', async () => {
    const rulesFile = join(dir, 'rules.json');
    writeFileSync(rulesFile, JSON.stringify({ version: 1, rules: [{ id: 'no-direct-db', type: 'must-not-depend', from: { name: 'Web' }, to: { kind: 'database' }, transitive: true, because: 'the API owns the data' }] }));
    const failing = await main(['check', plain, '--config', rulesFile, '--json']);
    expect(failing.code).toBe(1);
    const report = JSON.parse(failing.stdout);
    expect(report.rules).toBe(rulesFile);
    expect(report.checked.rules).toBe(1);
    expect(report.findings[0]).toMatchObject({ rule: 'rule/no-direct-db', class: 'violation', severity: 'error', subjects: ['web', 'db'] });

    writeFileSync(rulesFile, JSON.stringify({ version: 1, rules: JSON.parse(readFileSync(rulesFile, 'utf8')).rules, waivers: [{ finding: report.findings[0].id, reason: 'until the read model ships', expires: '2027-06-30' }] }));
    const waived = await main(['check', plain, '--config', rulesFile, '--today', '2027-06-30']);
    expect(waived.code).toBe(0);
    expect(waived.stdout).toContain('1 finding waived');
    expect((await main(['check', plain, '--config', rulesFile, '--today', '2027-07-01'])).code).toBe(1);

    // With --repo, the rule file at the top of the repository is read without being named.
    writeFileSync(join(repo, 'draftcanvas.json'), JSON.stringify({ version: 1, rules: [{ id: 'docs', type: 'must-have', of: { kind: 'service' }, require: 'description', severity: 'warning' }] }));
    const fromRepo = JSON.parse((await main(['check', plain, '--repo', repo, '--json'])).stdout);
    expect(fromRepo.rules).toBe('draftcanvas.json');
    expect(fromRepo.counts.warning).toBe(2);
    rmSync(join(repo, 'draftcanvas.json'));
  });

  it('refuses a rule file it cannot read exactly', async () => {
    const bad = join(dir, 'bad-rules.json');
    writeFileSync(bad, JSON.stringify({ version: 1, rules: [{ id: 'x', type: 'eval', code: 'process.exit()' }] }));
    const result = await main(['check', plain, '--config', bad]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain('is not a valid rule file');
    writeFileSync(bad, '{ nope');
    expect(await main(['check', plain, '--config', bad])).toMatchObject({ code: 2 });
    expect(await main(['check', plain, '--config', join(dir, 'none.json')])).toMatchObject({ code: 2 });
    expect(await main(['check', plain, '--today', 'tomorrow'])).toMatchObject({ code: 2 });
  });

  it('gives the same bytes for the same input', async () => {
    const bad = diagram('same.draftcanvas', shop([{ path: 'src/gone.ts', basis: 'observed' }]));
    for (const argv of [['check', bad, '--repo', repo, '--json'], ['inspect', plain, '--json'], ['render', plain]]) {
      expect((await main(argv)).stdout, argv.join(' ')).toBe((await main(argv)).stdout);
    }
  });

  it('says what changed between two versions, and which findings came with it', async () => {
    const before = shop();
    const after: DraftDocument = {
      ...before,
      nodes: [...before.nodes, service('billing', 'Billing', 900)],
      edges: [...before.edges, createEdge({ id: 'e3', source: 'billing', target: 'db', semantic: 'writes', semanticsOrigin: 'explicit' }), createEdge({ id: 'e4', source: 'api', target: 'db', semantic: 'writes', semanticsOrigin: 'explicit' })],
    };
    const later = diagram('later.draftcanvas', after);
    const text = await main(['diff', plain, later]);
    expect(text.code).toBe(0);
    expect(text.stdout).toContain('Billing');
    const json = JSON.parse((await main(['diff', plain, later, '--json'])).stdout);
    expect(json.schema).toBe('draftcanvas.diff/1');
    expect(json.elements.filter((change: { change: string }) => change.change === 'added').map((change: { id: string }) => change.id).sort()).toEqual(['billing', 'e3', 'e4']);
    expect(json.findings.resolved).toEqual([]);
    expect(json.architecture.map((change: { kind: string }) => change.kind)).toEqual(['part-added', 'relation-added', 'relation-added']);
    expect(text.stdout).toContain('"Billing" now has a relation to "Orders" (writes). "Orders" now has 2 users.');
    // A move alone is a change to the file and none to the architecture.
    const shifted = diagram('shifted.draftcanvas', { ...before, nodes: before.nodes.map((node) => ({ ...node, y: 400 })) });
    expect((await main(['diff', plain, shifted])).stdout).toContain('No change to the architecture: layout, style or annotation only.');
    expect((await main(['diff', plain, plain])).stdout).toBe('No changes.\n');
    expect((await main(['diff', plain])).code).toBe(2);
  });

  it('says what a change to one part touches, by id or by label', async () => {
    const text = await main(['impact', plain, 'Orders API']);
    expect(text.code).toBe(0);
    expect(text.stdout).toContain('Reaches:     Orders');
    expect(text.stdout).toContain('Reached by:  Web');
    expect(text.stdout).toContain('not what was measured');
    const json = JSON.parse((await main(['impact', plain, 'api', '--json'])).stdout);
    expect(json).toMatchObject({ schema: 'draftcanvas.impact/1', id: 'api', downstream: { ids: ['db'] }, upstream: { ids: ['web'] } });
    expect(await main(['impact', plain, 'No Such Part'])).toMatchObject({ code: 2 });
    expect(await main(['impact', plain])).toMatchObject({ code: 2 });
    const twins = diagram('twins.draftcanvas', { ...shop(), nodes: [service('a', 'Twin', 0), service('b', 'twin', 300)], edges: [] });
    expect((await main(['impact', twins, 'Twin'])).stderr).toBe('2 parts are called "Twin". Use an id: a, b.\n');
  });

  it('renders SVG to a file or to the terminal', async () => {
    const svg = await main(['render', plain, '--theme', 'dark']);
    expect(svg.code).toBe(0);
    expect(svg.stdout.startsWith('<svg')).toBe(true);
    expect(svg.stdout).toContain('Orders API');
    const target = join(dir, 'out.svg');
    expect(await main(['render', plain, '-o', target])).toEqual({ code: 0, stdout: '', stderr: '' });
    expect(readFileSync(target, 'utf8').startsWith('<svg')).toBe(true);
    // Other diagram formats are not this tool's business: the native file is the interchange format.
    expect(await main(['export', plain, '--format', 'mermaid'])).toMatchObject({ code: 2 });
    expect(await main(['render', plain, '--view', 'nowhere'])).toMatchObject({ code: 2 });
  });

  it('never writes over the diagram it was given', async () => {
    const before = readFileSync(plain, 'utf8');
    expect(await main(['render', plain, '-o', plain])).toMatchObject({ code: 2, stderr: 'The output would overwrite the diagram.\n' });
    expect(readFileSync(plain, 'utf8')).toBe(before);
    expect(await main(['render', plain, '-o', join(dir, 'no-such-folder', 'x.svg')])).toMatchObject({ code: 3 });
  });

  it('refuses what is not a diagram with exit 2, never a crash', async () => {
    const write = (name: string, text: string) => {
      const path = join(dir, name);
      writeFileSync(path, text);
      return path;
    };
    expect(await main(['check', write('not-json.draftcanvas', '{ nope')])).toMatchObject({ code: 2 });
    expect(await main(['check', write('other.draftcanvas', '{"format":"something-else"}')])).toMatchObject({ code: 2 });
    expect(await main(['check', write('future.draftcanvas', '{"format":"draft-canvas","version":99999}')])).toMatchObject({ code: 2 });
    expect(await main(['check', join(dir, 'missing.draftcanvas')])).toMatchObject({ code: 2 });
    expect(await main(['check', dir])).toMatchObject({ code: 2 });
    expect(await main(['check'])).toMatchObject({ code: 2 });
    // Hostile shapes inside valid JSON are repaired by the same validation the editor uses.
    const odd = write('odd.draftcanvas', JSON.stringify({ format: 'draft-canvas', version: 34, metadata: {}, nodes: [{ id: 1, type: 'service', evidence: [{ path: '../../etc/passwd', basis: 'observed' }] }, null, 'x'], edges: 'none' }));
    expect((await main(['check', odd, '--repo', repo])).code).not.toBe(3);
  });

  it('exits 3 when the repository cannot be opened', async () => {
    expect(await main(['check', plain, '--repo', join(dir, 'no-such-repo')])).toMatchObject({ code: 3, stdout: '' });
    expect(await main(['check', plain, '--repo', plain])).toMatchObject({ code: 3 });
  });
});

describe('the repository reader', () => {
  const reader = fileSystemReader(repo);

  it('lists regular files, sorted, and leaves dependency folders out', async () => {
    expect(await reader.list()).toEqual({ paths: ['src/api.ts'], truncated: false });
  });

  it('reads inside the folder and nowhere else', async () => {
    expect(await reader.read('src/api.ts')).toEqual({ status: 'ok', text: 'export class OrdersApi {}\n' });
    expect(await reader.read('src/none.ts')).toEqual({ status: 'missing' });
    expect(await reader.read('src/api.ts/x')).toEqual({ status: 'missing' });
    for (const path of ['../secret.txt', 'src/../../secret.txt', '/etc/hosts', join(dir, 'secret.txt')]) {
      expect((await reader.read(path)).status, path).toBe('outside');
    }
    expect((await reader.read('src')).status).toBe('unreadable');
  });

  it.skipIf(!symlinksAllowed)('does not follow a link out of the folder, or list through one', async () => {
    symlinkSync(join(dir, 'secret.txt'), join(repo, 'src', 'leak.txt'));
    symlinkSync(dir, join(repo, 'up'));
    const linked = fileSystemReader(repo);
    expect((await linked.read('src/leak.txt')).status).toBe('outside');
    expect((await linked.read('up/secret.txt')).status).toBe('outside');
    expect((await linked.list()).paths).toEqual(['src/api.ts']);
    // The whole way through: evidence that points at the link is reported, and nothing of the file is printed.
    const path = diagram('leak.draftcanvas', shop([{ path: 'src/leak.txt', basis: 'observed', symbol: 'TOP-SECRET-MARKER' }]));
    const result = await main(['check', path, '--repo', repo, '--json']);
    expect(JSON.parse(result.stdout).findings[0]).toMatchObject({ rule: 'evidence/unread-file', class: 'unsupported' });
    expect(result.stdout.replaceAll('"symbol": "TOP-SECRET-MARKER"', '')).not.toContain('TOP-SECRET-MARKER');
  });

  it('reports files that are too large or not text instead of reading them', async () => {
    writeFileSync(join(repo, 'big.txt'), 'x'.repeat(2048));
    writeFileSync(join(repo, 'blob.bin'), Buffer.from([1, 2, 0, 3]));
    const small = fileSystemReader(repo, { ...REPO_LIMITS, maxFileBytes: 1024 });
    expect(await small.read('big.txt')).toEqual({ status: 'too-large' });
    expect(await small.read('blob.bin')).toEqual({ status: 'binary' });
  });

  it('stops listing at its limits and says the listing is incomplete', async () => {
    expect(await fileSystemReader(repo, { ...REPO_LIMITS, maxFiles: 1 }).list()).toMatchObject({ truncated: true });
    expect(await fileSystemReader(repo, { ...REPO_LIMITS, maxDepth: 0 }).list()).toMatchObject({ truncated: true });
  });

  it.skipIf(!symlinksAllowed)('never opens version-control metadata, whatever a diagram cites', async () => {
    const checkout = join(dir, 'checkout');
    for (const vcs of ['.git', '.hg', '.svn', '.GIT']) {
      mkdirSync(join(checkout, vcs, 'refs'), { recursive: true });
      writeFileSync(join(checkout, vcs, 'config'), '[remote "origin"]\n  url = https://x-access-token:ghs_ABC@example.com/shop.git\n');
      writeFileSync(join(checkout, vcs, 'refs', 'HEAD'), 'ref: main\n');
    }
    mkdirSync(join(checkout, 'src'), { recursive: true });
    writeFileSync(join(checkout, 'src', 'a.ts'), 'export {};\n');
    symlinkSync(join(checkout, '.git', 'config'), join(checkout, 'src', 'cfg.ts'));
    const cited = fileSystemReader(checkout, REPO_LIMITS, 'cited');
    for (const path of ['.git/config', '.git/refs/HEAD', '.hg/config', '.svn/config', '.GIT/config', 'src/cfg.ts']) {
      expect(await cited.read(path), path).toEqual({ status: 'unreadable', detail: 'refused' });
    }
    expect(await cited.read('src/a.ts')).toEqual({ status: 'ok', text: 'export {};\n' });
  });

  it.skipIf(process.platform === 'win32')('answers a named pipe at once, as not a file, and never waits on it', async () => {
    const { execFileSync, spawnSync } = await import('node:child_process');
    const piped = join(dir, 'piped');
    mkdirSync(join(piped, 'src'), { recursive: true });
    execFileSync('mkfifo', [join(piped, 'src', 'pipe.ts')]);
    // In a process of its own: opening a pipe nobody writes to waits in the call itself, which no
    // timer here could interrupt.
    const reader = join(process.cwd(), 'cli', 'repo.ts');
    const script = join(dir, 'read-pipe.mts');
    writeFileSync(script, `import { fileSystemReader } from ${JSON.stringify(reader)};\nfor (const as of ['cited', 'source']) console.log(as, (await fileSystemReader(${JSON.stringify(piped)}, undefined, as).read('src/pipe.ts')).status);\n`);
    const run = spawnSync(join(process.cwd(), 'node_modules', '.bin', 'tsx'), [script], { timeout: 8000, encoding: 'utf8' });
    expect(run.signal, run.stderr).toBeNull();
    expect(run.stdout.trim().split('\n')).toEqual(['cited unreadable', 'source unreadable']);
  }, 15_000);
});

// Kept last: it only needs the node helper, and shows the fixture still means what the tests assume.
it('the fixture diagram is a valid file', () => {
  expect(createNode({ id: 'n', type: 'service', ...at }).type).toBe('service');
});

describe('reviewing a branch', () => {
  it('escapes names so a diagram cannot add markup, links or mentions to the report', async () => {
    const { md } = await import('../../cli/review');
    expect(md('<img src=x onerror=alert(1)> [click](http://evil) @maintainer `code`\n# Heading')).toBe(
      '&lt;img src=x onerror=alert\\(1\\)&gt; \\[click\\]\\(http:\u200b//evil\\) @\u200bmaintainer \\`code\\` \\# Heading',
    );
    expect(md('x'.repeat(500)).length).toBe(200);
  });

  it('says what each diagram changes since the base revision, without running git', async () => {
    const git = (await import('isomorphic-git')).default;
    const fs = await import('node:fs');
    const work = join(dir, 'reviewed');
    mkdirSync(join(work, 'docs'), { recursive: true });
    const author = { name: 'T', email: 't@example.test', timestamp: 0, timezoneOffset: 0 };
    await git.init({ fs, dir: work, defaultBranch: 'main' });
    const write = (name: string, document: DraftDocument) => writeFileSync(join(work, name), serializeDocument(document));
    write('docs/shop.draftcanvas', shop());
    write('docs/gone.draftcanvas', shop());
    write('docs/same.draftcanvas', shop());
    for (const path of ['docs/shop.draftcanvas', 'docs/gone.draftcanvas', 'docs/same.draftcanvas']) await git.add({ fs, dir: work, filepath: path });
    await git.commit({ fs, dir: work, message: 'base', author });

    const before = shop();
    write('docs/shop.draftcanvas', {
      ...before,
      nodes: [...before.nodes, service('evil', '<b>@team</b> [x](http://e)', 900)],
      edges: [...before.edges, createEdge({ id: 'e9', source: 'evil', target: 'db', semantic: 'writes', semanticsOrigin: 'explicit' }), createEdge({ id: 'e8', source: 'api', target: 'db', semantic: 'writes', semanticsOrigin: 'explicit' })],
    });
    rmSync(join(work, 'docs/gone.draftcanvas'));
    write('new.draftcanvas', shop());
    writeFileSync(join(work, 'broken.draftcanvas'), '{ nope');

    const result = await main(['review', '--repo', work, '--base', 'main']);
    expect(result).toMatchObject({ code: 0, stderr: '' });
    const report = result.stdout;
    expect(report).toContain('## Architecture review');
    expect(report).toContain('### docs/shop.draftcanvas');
    expect(report).toContain('Added service "&lt;b&gt;@\u200bteam&lt;/b&gt; \\[x\\]\\(http:\u200b//e\\)".');
    expect(report).not.toContain('<b>');
    expect(report).toContain('**New findings**');
    expect(report).toContain('### docs/gone.draftcanvas\n\nThe diagram is no longer in the repository.');
    expect(report).toContain('### new.draftcanvas\n\nA new diagram.');
    expect(report).toContain('### broken.draftcanvas\n\nCould not be reviewed');
    expect(report).not.toContain('same.draftcanvas');

    const json = JSON.parse((await main(['review', '--repo', work, '--base', 'main', '--json'])).stdout);
    expect(json.schema).toBe('draftcanvas.review/1');
    expect(Object.fromEntries(json.diagrams.map((diagram: { path: string; status: string }) => [diagram.path, diagram.status]))).toEqual({
      'broken.draftcanvas': 'unreadable',
      'docs/gone.draftcanvas': 'removed',
      'docs/same.draftcanvas': 'unchanged',
      'docs/shop.draftcanvas': 'changed',
      'new.draftcanvas': 'added',
    });
    // The shared store is a warning: it fails the review only when asked to.
    expect((await main(['review', '--repo', work, '--base', 'main', '--fail-on', 'warning'])).code).toBe(1);
    expect(result.stdout).toBe((await main(['review', '--repo', work, '--base', 'main'])).stdout);
  });

  it('refuses a base it cannot read, and a folder that is not a repository', async () => {
    expect(await main(['review', '--repo', join(dir, 'reviewed'), '--base', 'no-such-branch'])).toMatchObject({ code: 3 });
    expect(await main(['review', '--repo', join(dir, 'reviewed'), '--base', '--upload-pack=x'])).toMatchObject({ code: 3 });
    expect(await main(['review', '--repo', repo, '--base', 'main'])).toMatchObject({ code: 3 });
    expect(await main(['review', '--repo', repo])).toMatchObject({ code: 2 });
    expect(await main(['review', '--repo', join(dir, 'reviewed'), '--base', 'main', '-o', join(dir, 'x.draftcanvas')])).toMatchObject({ code: 2 });
  });
});

describe('draftcanvas on a diagram where every part is drawn once', () => {
  // Every line and every report here was recorded before a part could be drawn again. Text that
  // people read in CI logs and JSON that scripts parse must not change for a diagram like this.
  const pinned = join(dir, 'pinned');
  mkdirSync(pinned, { recursive: true });
  const store = join(pinned, 'store.draftcanvas');
  writeFileSync(store, serializeDocument(plainStore()));
  const rulesFile = join(pinned, 'rules.json');
  writeFileSync(
    rulesFile,
    JSON.stringify({
      version: 1,
      rules: [
        { id: 'no-web-to-db', type: 'must-not-depend', from: { name: 'Web' }, to: { kind: ['database'] }, transitive: true },
        { id: 'no-direct', type: 'must-not-depend', from: { name: 'Billing' }, to: { kind: ['database'] } },
        { id: 'through-web', type: 'must-go-through', from: { kind: ['actor'] }, to: { kind: ['service'] }, via: { name: 'Audit' } },
        { id: 'no-loops', type: 'no-cycle', among: { boundary: 'Store' } },
        { id: 'one-writer', type: 'no-shared-store', store: {} },
        { id: 'edge', type: 'crossing-only-via', boundary: 'Store', via: { name: 'Web' } },
        { id: 'tech', type: 'must-have', of: { kind: ['service'] }, require: 'technology' },
        { id: 'cited', type: 'must-have', of: { kind: ['service'] }, require: 'evidence', severity: 'info' },
      ],
      waivers: [],
    }),
  );
  const text = async (...args: string[]) => scrubDir((await main(args)).stdout, pinned);
  /** A JSON report as one value: the folder and the tool's version, which are not the diagram's, taken out. */
  const report = async (...args: string[]) => {
    const parsed = JSON.parse((await main([...args, '--json'])).stdout);
    parsed.tool.version = 'x';
    // As it always was but for the document format it names, which moves with every new field.
    if (parsed.diagram) parsed.diagram.format = 38;
    return fingerprint(scrubDir(JSON.stringify(parsed), pinned));
  };

  it('prints inspect as it always has', async () => {
    expect(await text('inspect', store)).toBe(
      [
        "Store — <dir>/store.draftcanvas",
        "2 views · 10 parts · 1 boundary · 11 relations",
        "",
        "Top view",
        "  Shopper  [actor, person]",
        "  Web  [service]",
        "  Orders  [service]  Spring Boot 3",
        "  Orders DB  [database]  PostgreSQL 16",
        "  Billing  [service]",
        "  Stock  [service]",
        "  Order events  [queue]",
        "  Audit  [service]",
        "  Shopper → Web  http",
        "  Web → Orders  http",
        "  Orders → Orders DB  readsWrites",
        "  Billing → Orders DB  writes",
        "  Orders → Billing  calls",
        "  Billing → Stock  calls",
        "  Stock → Orders  calls",
        "  Orders → Order events  publishes",
        "  Orders → Audit  publishes",
        "  Web — Audit  uses",
        "",
        "Inside Orders",
        "  Handler  [component]",
        "  Repository  [component]",
        "  Handler → Repository  calls",
      ].join('\n') + '\n',
    );
    expect(await report('inspect', store)).toBe('466ad994fe8c49c4');
  });

  it('prints check as it always has', async () => {
    expect(await text('check', store, '--config', rulesFile, '--today', '2026-01-01')).toBe(
      [
        "Store — <dir>/store.draftcanvas",
        "2 views · 10 parts · 11 relations · 8 rules",
        "Evidence was not checked: name the repository with --repo.",
        "",
        "error   rule/edge",
        "        \"Orders\" and \"Order events\" are connected across \"Store\" without going through what rule \"edge\" allows.",
        "error   rule/edge",
        "        \"Orders\" and \"Audit\" are connected across \"Store\" without going through what rule \"edge\" allows.",
        "error   rule/no-direct",
        "        \"Billing\" depends on \"Orders DB\", which rule \"no-direct\" forbids.",
        "error   rule/no-loops",
        "        \"Billing\", \"Orders\", \"Stock\" form a loop, which rule \"no-loops\" forbids.",
        "error   rule/no-web-to-db",
        "        \"Web\" reaches \"Orders DB\", which rule \"no-web-to-db\" forbids.",
        "error   rule/one-writer",
        "        \"Orders DB\" is written by \"Orders\", \"Billing\"; rule \"one-writer\" allows one writer.",
        "error   rule/tech",
        "        \"Web\" has no technology, which rule \"tech\" requires.",
        "error   rule/tech",
        "        \"Audit\" has no technology, which rule \"tech\" requires.",
        "error   rule/tech",
        "        \"Stock\" has no technology, which rule \"tech\" requires.",
        "error   rule/tech",
        "        \"Billing\" has no technology, which rule \"tech\" requires.",
        "error   rule/through-web",
        "        \"Shopper\" reaches \"Web\" directly; rule \"through-web\" says it goes through something else.",
        "warning model/dependency-cycle",
        "        \"Billing\", \"Orders\", \"Stock\" call each other in a loop, as drawn.",
        "warning review/shared-database",
        "        \"Orders\" and \"Billing\" both write to database \"Orders DB\".",
        "info    rule/cited",
        "        \"Audit\" has no evidence, which rule \"cited\" requires.",
        "info    rule/cited",
        "        \"Billing\" has no evidence, which rule \"cited\" requires.",
        "info    rule/cited",
        "        \"Stock\" has no evidence, which rule \"cited\" requires.",
        "info    rule/cited",
        "        \"Web\" has no evidence, which rule \"cited\" requires.",
        "",
        "11 errors, 2 warnings, 4 notes.",
      ].join('\n') + '\n',
    );
    expect(await report('check', store, '--config', rulesFile, '--today', '2026-01-01')).toBe('40845f9dfe20e299');
    expect(JSON.parse((await main(['check', store, '--json'])).stdout).checked).toEqual({ views: 2, parts: 10, relations: 11 });
  });

  it('prints impact as it always has', async () => {
    expect(await text('impact', store, 'Orders')).toBe(
      [
        "Orders — part in Store",
        "Read from the drawing: what is drawn as connected, not what was measured.",
        "",
        "Contains:    Handler, Repository",
        "Reaches:     Orders DB, Billing, Order events, Audit, Stock, Web",
        "Reached by:  Web, Stock, Shopper, Audit, Billing",
        "Crosses:     Store to Order events",
        "Crosses:     Store to Audit",
        "Shares:      Orders DB with Billing",
        "Shares:      Audit with Web",
        "",
        "If it stops",
        "  Orders is down. Nothing drawn carries on without it.",
        "  ? Stock and Web wait on Orders, and nothing drawn says what happens instead.",
        "  - Billing waits on something that is failing, so the failure travels back up the chain.",
        "  - Shopper is at the start of a chain that waits on Orders.",
        "  ? Billing also writes to Orders DB. If that comes before the step that waits on Stock, it has already happened when that step fails; the drawing doesn't say which comes first, or what undoes it.",
        "  - Everything that reaches Orders DB comes through Orders.",
        "  ? Orders is drawn as a single instance, so nothing takes over when it goes.",
      ].join('\n') + '\n',
    );
    expect(await report('impact', store, 'orders')).toBe('f8860249d5ec55f8');
  });

  it('prints diff as it always has', async () => {
    const pruned = reshaped(plainStore(), (node) => (node.id === 'audit' ? null : node.id === 'stock' ? { ...node, text: 'Inventory' } : node));
    const later = join(pinned, 'later.draftcanvas');
    writeFileSync(later, serializeDocument({ ...pruned, nodes: [...pruned.nodes, shape('mail', 'service', 'Mailer')], edges: [...pruned.edges, line('o-m', 'orders', 'mail')] }));
    expect(await text('diff', store, later)).toBe(
      [
        "Add Mailer and 1 connection, remove Audit and 2 connections and update 1 shape",
        "  + Added Service “Mailer”",
        "  + Added connection Orders → Mailer",
        "  - Removed Service “Audit”",
        "  - Removed connection Ellipse → Audit",
        "  - Removed connection Web → Audit",
        "  ~ Changed Service “Inventory”: text",
        "",
        "Architecture",
        "  \"Stock\" is now called \"Inventory\".",
        "  Added service \"Mailer\".",
        "  Service \"Audit\" is no longer in the drawing.",
        "  \"Orders\" now has a relation to \"Mailer\" (calls).",
        "  The new relation from \"Orders\" to \"Mailer\" crosses \"Store\".",
      ].join('\n') + '\n',
    );
  });
});

describe('draftcanvas on a diagram that draws a part in more than one view', () => {
  const thrice = diagram('thrice.draftcanvas', storeDrawnThrice());

  it('lists the part once, with where it is drawn, and counts the connections its relations draw', async () => {
    const result = await main(['inspect', thrice]);
    expect(result.stdout.split('\n').slice(1).join('\n')).toBe(
      [
        '3 views · 5 parts · 0 boundaries · 5 relations · 3 connections',
        '',
        'Top view',
        '  Orders  [service]  Spring Boot 3  (also drawn inside Billing, inside Shop)',
        '  Ledger  [database]  (also drawn inside Billing, inside Shop)',
        '  Shop  [service]',
        '  Billing  [service]',
        '  Orders → Ledger  writes',
        '  Shop → Orders  calls',
        '',
        'Inside Shop',
        '  Cart  [component]',
        '  Orders  (the same part as the one in the top view)',
        '  Ledger  (the same part as the one in the top view)',
        '  Orders → Ledger  writes',
        '  Cart → Orders  calls',
        '',
        'Inside Billing',
        '  Orders  (the same part as the one in the top view)',
        '  Ledger  (the same part as the one in the top view)',
        '  Orders → Ledger  writes',
        '',
      ].join('\n'),
    );
  });

  it('adds what a shared part needs to the JSON, under the same schema', async () => {
    const json = JSON.parse((await main(['inspect', thrice, '--json'])).stdout);
    expect(json.schema).toBe('draftcanvas.inspect/1');
    expect(json.parts.map((part: { id: string }) => part.id)).toEqual(['orders', 'ledger', 'shop', 'billing', 'cart']);
    expect(json.parts[0]).toMatchObject({
      id: 'orders',
      same: 'orders',
      shape: 'orders',
      appearances: [
        { id: 'orders', room: [], boundaries: [] },
        { id: 'orders-billing', room: ['billing'], owner: 'billing', boundaries: [] },
        { id: 'orders-shop', room: ['shop'], owner: 'shop', boundaries: [] },
      ],
    });
    expect(json.parts[2]).not.toHaveProperty('same');
    expect(json.relations).toHaveLength(5);
    expect(json.connections).toBe(3);
    expect(json.relations[2]).toMatchObject({ id: 'shop-o-l', from: 'orders', to: 'ledger', fromShape: 'orders-shop', toShape: 'ledger-shop' });
    expect(json.views.map((view: { parts: number }) => view.parts)).toEqual([4, 3, 2]);

    const check = JSON.parse((await main(['check', thrice, '--json'])).stdout);
    expect(check.schema).toBe('draftcanvas.check/1');
    expect(check.checked).toEqual({ views: 3, parts: 5, relations: 5, connections: 3 });
    expect((await main(['check', thrice])).stdout).toContain('3 views · 5 parts · 5 relations · 3 connections');

    // A line with no arrow is one connection in the count.
    const base = storeDrawnThrice();
    const plain = diagram('thrice-plain.draftcanvas', { ...base, edges: [...base.edges, line('s-b', 'shop', 'billing', 'uses', { directed: false })] });
    expect(JSON.parse((await main(['inspect', plain, '--json'])).stdout).connections).toBe(4);
    expect(JSON.parse((await main(['check', plain, '--json'])).stdout).checked).toMatchObject({ relations: 6, connections: 4 });
    expect((await main(['inspect', plain])).stdout).toContain('6 relations · 4 connections');
  });

  it('answers impact for the part, by its label or by any of its drawings', async () => {
    const byLabel = await main(['impact', thrice, 'Orders']);
    expect(byLabel.code).toBe(0);
    expect(byLabel.stdout).toContain('Drawn:       in the top view, inside Billing, inside Shop\nReaches:     Ledger\nReached by:  Shop, Cart\n');
    expect(byLabel.stdout).toContain('If it stops (as drawn in the top view)');
    const byDrawing = JSON.parse((await main(['impact', thrice, 'orders-shop', '--json'])).stdout);
    expect(byDrawing).toMatchObject({ schema: 'draftcanvas.impact/1', id: 'orders', same: 'orders', shape: 'orders', downstream: { ids: ['ledger'], total: 1 }, upstream: { ids: ['shop', 'cart'], total: 2 }, outage: { room: ['shop'] } });
    expect(byDrawing.appearances).toHaveLength(3);
    expect((await main(['impact', thrice, 'orders-billing'])).stdout).toContain('If it stops (as drawn inside Billing)');
  });

  it('says a part was drawn again or a drawing removed, not a part added or removed', async () => {
    const fewer = diagram('fewer.draftcanvas', reshaped(storeDrawnThrice(), (node) => (node.id === 'orders-billing' || node.id === 'ledger-billing' ? null : node)));
    const drawn = await main(['diff', fewer, thrice]);
    expect(drawn.stdout).toContain('Architecture\n  "Orders" is now also drawn inside "Billing".\n  "Ledger" is now also drawn inside "Billing".\n  "Orders" and "Ledger" were already connected; the relation is now also drawn inside "Billing" (writes).\n');
    const json = JSON.parse((await main(['diff', thrice, fewer, '--json'])).stdout);
    expect(json.architecture.map((change: { kind: string }) => change.kind)).toEqual(['drawing-removed', 'drawing-removed', 'relation-drawing-removed']);
  });
});

