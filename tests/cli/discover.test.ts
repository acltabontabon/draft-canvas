// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { cliSourceId } from '../../cli/commands';
import { main, parseArgs } from '../../cli/main';
import { fingerprint } from '../../src/checks';
import { createDocument, createEdge, createNode } from '../../src/document/factory';
import { withSources } from '../../src/document/sources';
import { parseSnapshot, type Snapshot } from '../../src/discovery';
import { serializeDocument } from '../../src/export/project';
import { scrubDir, symlinksAllowed } from '../platform';
import pkg from '../../package.json' with { type: 'json' };

const dir = mkdtempSync(join(tmpdir(), 'draftcanvas-discover-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const COMPOSE = [
  'services:',
  '  orders-api:',
  '    image: shop/orders',
  '    environment:',
  '      DB_PASSWORD: hunter2-not-kept',
  '    ports: ["8080:8080"]',
  '    depends_on: [db, cache]',
  '  db:',
  '    image: postgres:16',
  '  cache:',
  '    image: redis',
  '  mailer:',
  '    depends_on:',
  '      db:',
  '        condition: service_healthy',
  '',
].join('\n');

/** A repository as a checkout has it: a Compose file, two kinds of project, and things that must never be read. */
function repository(name: string): string {
  const repo = join(dir, name);
  mkdirSync(join(repo, 'src'), { recursive: true });
  mkdirSync(join(repo, 'deploy'), { recursive: true });
  mkdirSync(join(repo, 'services', 'billing'), { recursive: true });
  mkdirSync(join(repo, 'node_modules', 'pkg'), { recursive: true });
  mkdirSync(join(repo, '.git'), { recursive: true });
  writeFileSync(join(repo, 'src', 'api.ts'), 'export class OrdersApi {}\n');
  writeFileSync(join(repo, 'docker-compose.yml'), COMPOSE);
  writeFileSync(join(repo, 'deploy', 'compose.prod.yaml'), '{ broken');
  writeFileSync(join(repo, 'package.json'), '{ "name": "shop", "scripts": { "postinstall": "touch /tmp/draftcanvas-should-never-run" } }');
  writeFileSync(join(repo, 'services', 'billing', 'pom.xml'), '<project><artifactId>billing</artifactId></project>');
  writeFileSync(join(repo, 'node_modules', 'pkg', 'package.json'), '{}');
  writeFileSync(join(repo, '.git', 'config'), '[remote "origin"]\n\turl = https://token-never-read@example.invalid/shop.git\n');
  writeFileSync(join(repo, '.env'), 'STRIPE_KEY=sk_live_never_read\n');
  return repo;
}

const repo = repository('shop');
const read = (path: string): Snapshot => {
  const parsed = parseSnapshot(JSON.parse(readFileSync(path, 'utf8')));
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.snapshot;
};
const everything = (root: string): string[] => readdirSync(root, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name)).sort();

describe('draftcanvas discover', () => {
  it('says what it takes', async () => {
    const help = (await main(['--help'])).stdout;
    expect(help).toContain('draftcanvas discover --repo <folder> [--scope <sub-path>] [--name <display name>] [--previous <snapshot.json>] --output <snapshot.json>');
    expect(help).toContain('draftcanvas discover --compare <earlier.json> <later.json> [--json]');
    expect(parseArgs(['discover', '--compare', 'a.json', 'b.json', '--json'])).toEqual({ command: 'discover', args: { positional: ['b.json'], flags: { compare: 'a.json', json: true } } });
    expect((await main(['launch'])).stderr).toBe('Unknown command "launch". Try: inspect, check, impact, diff, review, changes, render, discover.\n');
  });

  it('writes a snapshot, and only the snapshot', async () => {
    const before = everything(repo);
    const output = join(dir, 'first.json');
    const result = await main(['discover', '--repo', repo, '--output', output]);
    // Five listed, not six: `.env` is there and is not so much as listed, as in the app.
    expect(result).toEqual({ code: 0, stdout: 'shop: 6 facts, 3 links from 3 files read, of 5 listed.\nNot read to the end: 1 unsupported.\n', stderr: '' });
    // Nothing in the repository was written, and no script in it ran.
    expect(everything(repo)).toEqual(before);
    expect(existsSync('/tmp/draftcanvas-should-never-run')).toBe(false);

    const snapshot = read(output);
    expect(snapshot.source).toEqual({ id: cliSourceId('shop'), name: 'shop' });
    expect(snapshot.providers).toEqual([{ id: 'asyncapi', version: 1 }, { id: 'compose', version: 1 }, { id: 'manifest', version: 1 }, { id: 'openapi', version: 1 }, { id: 'spring', version: 3 }]);
    expect(snapshot.listing).toEqual({ complete: true, files: 5 });
    expect(snapshot.revision).toEqual({ content: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(snapshot.units.map((unit) => [unit.path, unit.provider, unit.state])).toEqual([
      ['deploy/compose.prod.yaml', 'compose', 'unsupported'],
      ['docker-compose.yml', 'compose', 'scanned'],
      ['package.json', 'manifest', 'scanned'],
      ['services/billing/pom.xml', 'manifest', 'scanned'],
      // Read by the Spring Boot reader too, for the modules it lists: it lists none. Four units, three files read.
      ['services/billing/pom.xml', 'spring', 'scanned'],
    ]);
    expect(snapshot.facts.map((fact) => `${fact.kind} ${fact.name}`).sort()).toEqual(['application mailer', 'application orders-api', 'module billing', 'module shop', 'store cache', 'store db']);
    // Never a value, a port, an absolute path, or anything from a folder that is not read.
    const text = readFileSync(output, 'utf8');
    expect(text).not.toMatch(/hunter2|8080|sk_live|token-never-read|example\.invalid|postinstall|artifactId|node_modules|\.git/);
    expect(text).not.toContain(dir);
    expect(text.endsWith('}\n')).toBe(true);
  });

  it('writes the same bytes on a second run, apart from when it ran', async () => {
    const one = join(dir, 'same-1.json');
    const two = join(dir, 'same-2.json');
    await main(['discover', '--repo', repo, '--output', one]);
    await main(['discover', '--repo', repo, '--output', two]);
    const withoutTaken = (path: string) => JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), taken: null });
    expect(withoutTaken(two)).toBe(withoutTaken(one));
    // And the same from a copy of the repository somewhere else: nothing of where it is gets in.
    const copy = repository('elsewhere');
    const three = join(dir, 'same-3.json');
    await main(['discover', '--repo', copy, '--name', 'shop', '--output', three]);
    expect(withoutTaken(three)).toBe(withoutTaken(one));
  });

  it('names the source as told, and gives it an id that is plainly a terminal run’s', async () => {
    const output = join(dir, 'named.json');
    await main(['discover', '--repo', repo, '--name', 'Shop platform', '--output', output]);
    const snapshot = read(output);
    expect(snapshot.source).toEqual({ id: cliSourceId('Shop platform'), name: 'Shop platform' });
    expect(snapshot.source.id).toMatch(/^cli_[0-9a-f]{16}$/);
    // Never the shape of an id the editor mints for a connected source.
    expect(snapshot.source.id.startsWith('src')).toBe(false);
    expect(cliSourceId('Shop platform')).not.toBe(cliSourceId('shop'));
  });

  it('keeps to a scope, and refuses one that leads out', async () => {
    const output = join(dir, 'scoped.json');
    const result = await main(['discover', '--repo', repo, '--scope', 'services', '--output', output]);
    expect(result.stdout).toBe('shop (services): 1 fact, 0 links from 1 file read, of 1 listed.\n');
    const snapshot = read(output);
    expect(snapshot.scope).toBe('services');
    expect(snapshot.units.map((unit) => [unit.path, unit.provider])).toEqual([['services/billing/pom.xml', 'manifest'], ['services/billing/pom.xml', 'spring']]);
    for (const scope of ['..', '../elsewhere', '/etc', 'services/../../x']) {
      expect(await main(['discover', '--repo', repo, '--scope', scope, '--output', output]), scope).toEqual({ code: 2, stdout: '', stderr: '--scope takes a folder inside the repository, as a relative path.\n' });
    }
  });

  it.skipIf(!symlinksAllowed)('never reads through a link that leaves the repository', async () => {
    const linked = repository('linked');
    writeFileSync(join(dir, 'outside-compose.yml'), 'services:\n  leaked-service: {}\n');
    symlinkSync(join(dir, 'outside-compose.yml'), join(linked, 'compose.yml'));
    const output = join(dir, 'linked.json');
    expect((await main(['discover', '--repo', linked, '--output', output])).code).toBe(0);
    expect(readFileSync(output, 'utf8')).not.toContain('leaked-service');
  });

  it('says a file read last time is no longer there, by comparison with the earlier snapshot', async () => {
    const moving = repository('moving');
    const first = join(dir, 'moving-1.json');
    const second = join(dir, 'moving-2.json');
    await main(['discover', '--repo', moving, '--output', first]);
    rmSync(join(moving, 'services', 'billing', 'pom.xml'));
    writeFileSync(join(moving, 'docker-compose.yml'), COMPOSE.replace('  mailer:', '  notifier:'));
    const result = await main(['discover', '--repo', moving, '--previous', first, '--output', second]);
    expect(result.stdout).toBe('moving: 5 facts, 3 links from 2 files read, of 4 listed.\nNot read to the end: 1 unsupported.\n1 file read last time is no longer there.\n');
    expect(read(second).units.find((unit) => unit.path === 'services/billing/pom.xml')).toEqual({ path: 'services/billing/pom.xml', provider: 'manifest', state: 'absent' });

    const compared = await main(['discover', '--compare', first, second]);
    expect(compared.code).toBe(0);
    expect(compared.stderr).toBe('');
    expect(compared.stdout).toBe(
      [
        `moving — ${first} and ${second}`,
        'Facts: 1 new, 2 no longer found, 0 changed, 4 the same, 0 not compared.',
        'Links: 1 new, 1 no longer found, 0 changed, 2 the same, 0 not compared.',
        '',
        'new               application "notifier"  docker-compose.yml:12',
        'new               "notifier" depends "db"  docker-compose.yml:12',
        'no longer found   application "mailer"  docker-compose.yml:12',
        'no longer found   "mailer" depends "db"  docker-compose.yml:12',
        'no longer found   module "billing"  services/billing/pom.xml',
        '',
      ].join('\n'),
    );
    expect(compared.stdout).not.toMatch(/removed|deleted|violation|regression/i);

    const json = JSON.parse((await main(['discover', '--compare', first, second, '--json'])).stdout);
    expect(json.schema).toBe('draftcanvas.discovery-compare/1');
    expect(json.tool.name).toBe('draftcanvas');
    expect(json).toMatchObject({ source: 'same', scope: 'same', providers: 'same', reader: 'same', conclusive: true, notes: [] });
    expect(json.counts.facts).toEqual({ new: 1, gone: 2, changed: 0, same: 4, inconclusive: 0 });
    expect(json.facts.filter((item: { standing: string }) => item.standing === 'gone').map((item: { before: { name: string } }) => item.before.name).sort()).toEqual(['billing', 'mailer']);
  });

  it('exits 0 on a comparison that cannot be settled: an open answer is not a finding', async () => {
    const whole = join(dir, 'open-whole.json');
    const part = join(dir, 'open-part.json');
    await main(['discover', '--repo', repo, '--output', whole]);
    await main(['discover', '--repo', repo, '--scope', 'services', '--output', part]);
    const result = await main(['discover', '--compare', whole, part]);
    expect(result.code).toBe(0);
    // What is inside both scopes is compared; the rest is left open.
    expect(result.stdout).toContain('Facts: 0 new, 0 no longer found, 0 changed, 1 the same, 5 not compared.');
    expect(result.stdout).toContain('The two reads covered different parts of the source. Only what is inside both is compared.');
    // Two names are two sources: nothing in one is held against the other.
    const other = join(dir, 'open-other.json');
    await main(['discover', '--repo', repo, '--name', 'another', '--output', other]);
    const apart = await main(['discover', '--compare', whole, other, '--json']);
    expect(apart.code).toBe(0);
    expect(JSON.parse(apart.stdout)).toMatchObject({ source: 'different', conclusive: false });
  });

  it('exits 2 for input that is wrong and 3 for what it could not finish', async () => {
    const output = join(dir, 'never.json');
    const first = join(dir, 'usage-first.json');
    await main(['discover', '--repo', repo, '--output', first]);
    const usage: [string[], string][] = [
      [['discover', '--output', output], 'Name the folder to read: --repo <folder>.\n'],
      [['discover', '--repo', repo], 'Name the file to write the snapshot to: --output <snapshot.json>.\n'],
      [['discover', '--repo', repo, '--output', output, '--json'], 'Unknown option --json.\n'],
      [['discover', '--repo', repo, '--output', join(dir, 'out.draftcanvas')], 'The output would be written as a diagram. Give it another name.\n'],
      [['discover', '--repo', repo, '--previous', join(dir, 'nope.json'), '--output', output], `${join(dir, 'nope.json')} could not be read.\n`],
      [['discover', '--repo', repo, '--name', 'another', '--previous', first, '--output', output], 'The earlier snapshot is of another source.\n'],
      [['discover', '--compare', first], 'Name the later snapshot: a snapshot file written by discover.\n'],
      [['discover', '--compare', first, first, '--repo', repo], 'Unknown option --repo.\n'],
    ];
    for (const [args, stderr] of usage) expect(await main(args), args.join(' ')).toEqual({ code: 2, stdout: '', stderr });
    expect(existsSync(output)).toBe(false);

    expect(await main(['discover', '--repo', join(dir, 'no-such-folder'), '--output', output])).toMatchObject({ code: 3, stdout: '' });
    expect(await main(['discover', '--repo', repo, '--output', join(dir, 'no-such-folder', 'out.json')])).toMatchObject({ code: 3, stdout: '' });
  });

  it('refuses a snapshot file that is not one, without repeating what is in it', async () => {
    const good = join(dir, 'good.json');
    await main(['discover', '--repo', repo, '--output', good]);
    const value = JSON.parse(readFileSync(good, 'utf8'));
    const bad: [string, string, string][] = [
      ['not-json.json', '{ nope', 'is not valid JSON.'],
      ['a-diagram.json', serializeDocument(createDocument('Not a snapshot')), 'This is not a discovery snapshot.'],
      ['newer.json', JSON.stringify({ ...value, schema: 'draftcanvas.discovery/9' }), 'The snapshot was written in a format this version does not read.'],
      ['absolute.json', JSON.stringify({ ...value, units: [{ path: '/etc/passwd', provider: 'compose', state: 'scanned' }] }), 'The snapshot is not readable at units/0.'],
      ['secret.json', JSON.stringify({ ...value, facts: [{ ...value.facts[0], name: 'AKIAIOSFODNN7EXAMPLE' }], links: [] }), 'The snapshot is not readable at facts/0.'],
    ];
    for (const [name, content, reason] of bad) {
      const path = join(dir, name);
      writeFileSync(path, content);
      const result = await main(['discover', '--compare', good, path]);
      expect(result, name).toMatchObject({ code: 2, stdout: '' });
      expect(result.stderr, name).toContain(reason);
      expect(result.stderr).not.toMatch(/AKIA|passwd/);
    }
  });
});

/**
 * `draftcanvas check` reads Compose files through the reader discovery now owns. Its report for a
 * diagram is held to what it printed before that: the text byte for byte, and the JSON byte for
 * byte but for the one field that names the document format, which moved from 36 to 37.
 */
describe('draftcanvas check prints what it did before discovery read Compose files', () => {
  const pinned = repository('pinned');
  writeFileSync(join(pinned, 'package.json'), '{}');
  const base = createDocument('Shop');
  const document = {
    ...base,
    metadata: { ...base.metadata, id: 'shop', createdAt: 0, updatedAt: 0 },
    nodes: [
      createNode({ id: 'web', type: 'service', text: 'Web', x: 0, y: 0 }),
      {
        ...createNode({ id: 'api', type: 'service', text: 'Orders API', x: 300, y: 0 }),
        evidence: [
          { path: 'src/api.ts', basis: 'observed' as const, symbol: 'OrdersApi', line: 1 },
          { path: 'docker-compose.yml', basis: 'observed' as const, symbol: 'orders-api' },
          { path: 'deploy/compose.prod.yaml', basis: 'inferred' as const },
          { path: 'src/gone.ts', basis: 'observed' as const },
        ],
      },
      createNode({ id: 'db', type: 'database', databaseKind: 'sql', text: 'db', x: 600, y: 0 }),
      createNode({ id: 'cache', type: 'database', databaseKind: 'cache', text: 'Cache', x: 600, y: 200 }),
    ],
    edges: [createEdge({ id: 'e1', source: 'web', target: 'api', semantic: 'http', semanticsOrigin: 'explicit' }), createEdge({ id: 'e2', source: 'api', target: 'db', semantic: 'readsWrites', semanticsOrigin: 'explicit' })],
  };
  const file = join(dir, 'shop.draftcanvas');
  writeFileSync(file, serializeDocument(document));
  const scrub = (text: string) => scrubDir(text, dir);

  it('as text, byte for byte', async () => {
    const result = await main(['check', file, '--repo', pinned, '--today', '2026-01-01']);
    expect(result.code).toBe(1);
    expect(scrub(result.stdout)).toBe(
      [
        'Shop — <dir>/shop.draftcanvas',
        '1 view · 4 parts · 2 relations · 4 evidence entries, 3 intact',
        '',
        'error   evidence/missing-file',
        '        Evidence for "Orders API": src/gone.ts is no longer in the repository.',
        'info    compose/undrawn-dependency',
        '        docker-compose.yml says "orders-api" depends on "cache", and nothing is drawn between "Orders API" and "Cache".',
        '        Read from docker-compose.yml; 3 of its 4 services matched a part by name or by cited evidence.',
        'info    compose/undrawn-service',
        '        docker-compose.yml declares a service "mailer" that no part of the diagram is named for.',
        '        Read from docker-compose.yml; 3 of its 4 services matched a part by name or by cited evidence.',
        'info    compose/unreadable',
        '        deploy/compose.prod.yaml is cited as evidence but could not be read as a Compose file.',
        'info    review/unconnected',
        '        "Cache" has no connections in this view.',
        '',
        '1 error, 0 warnings, 4 notes.',
        '',
      ].join('\n'),
    );
  });

  it('as JSON, byte for byte but for the document format it names', async () => {
    const result = await main(['check', file, '--repo', pinned, '--today', '2026-01-01', '--json']);
    expect(result.code).toBe(1);
    const printed = scrub(result.stdout);
    // The report names the build that wrote it. That is the one thing here a release changes, so it
    // is read as the version the pinned report was printed by: the first prerelease of everything
    // (2.0.0-rc.1) failed this test on four more characters and nothing else.
    const tool = `"tool": {\n    "name": "draftcanvas",\n    "version": ${JSON.stringify(pkg.version)}\n  }`;
    expect(printed).toContain(tool);
    const json = printed.replace(tool, tool.replace(JSON.stringify(pkg.version), '"1.22.1"'));
    expect(json.match(/"format": \d+/g)).toEqual(['"format": 41']);
    // The hash of the report the commit before printed, which said `"format": 36` and was otherwise this.
    expect(json.length).toBe(2480);
    expect(fingerprint(json.replace('"format": 41', '"format": 36'))).toBe('130ef9aa24452da1');
  });
});

/**
 * A reference read from one connected source says nothing about another repository. `check --repo`
 * holds a reference against the folder it is given only when the reference is that source's.
 */
describe('draftcanvas check holds a reference only against its own source', () => {
  const shop = join(dir, 'two-shop');
  const billing = join(dir, 'two-billing');
  for (const folder of [shop, billing]) mkdirSync(join(folder, 'src'), { recursive: true });
  writeFileSync(join(shop, 'pom.xml'), '<project><artifactId>shop</artifactId></project>\n');
  writeFileSync(join(shop, 'src', 'Shop.java'), 'class Shop {}\n');
  writeFileSync(join(shop, 'README.md'), '# Shop\n');
  // Billing has a pom.xml too, and no Ledger.java any more.
  writeFileSync(join(billing, 'pom.xml'), '<project><artifactId>billing</artifactId></project>\n');
  const base = createDocument('Two sources');
  const document = withSources(
    {
      ...base,
      metadata: { ...base.metadata, id: 'two', createdAt: 0, updatedAt: 0 },
      nodes: [
        { ...createNode({ id: 'shop', type: 'service', text: 'Shop', x: 0, y: 0 }), evidence: [{ path: 'pom.xml', basis: 'observed' as const, symbol: 'shop', source: 'src_shop', via: 'manifest/1' }, { path: 'src/Shop.java', basis: 'observed' as const, symbol: 'Shop', source: 'src_shop' }] },
        { ...createNode({ id: 'billing', type: 'service', text: 'Billing', x: 300, y: 0 }), evidence: [{ path: 'pom.xml', basis: 'observed' as const, symbol: 'billing', source: 'src_billing', via: 'manifest/1' }, { path: 'src/Ledger.java', basis: 'observed' as const, source: 'src_billing' }] },
        { ...createNode({ id: 'docs', type: 'service', text: 'Docs', x: 600, y: 0 }), evidence: [{ path: 'README.md', basis: 'observed' as const }] },
      ],
      edges: [createEdge({ id: 'e1', source: 'shop', target: 'billing', semantic: 'http', semanticsOrigin: 'explicit' }), createEdge({ id: 'e2', source: 'billing', target: 'docs', semantic: 'http', semanticsOrigin: 'explicit' })],
    },
    [
      { id: 'src_shop', name: 'shop' },
      { id: 'src_billing', name: 'billing' },
    ],
  );
  const file = join(dir, 'two.draftcanvas');
  writeFileSync(file, serializeDocument(document));
  const check = async (...args: string[]) => {
    const result = await main(['check', file, '--today', '2026-01-01', '--json', ...args]);
    return { code: result.code, stderr: result.stderr, report: result.stdout ? JSON.parse(result.stdout) : undefined };
  };
  const about = (report: { findings: { rule: string; subjects: string[]; message: string }[] }, rule: string) => report.findings.filter((entry) => entry.rule.startsWith(rule));

  it('checks only references that name no source when no source is named, and says the rest were not checked', async () => {
    const { code, report } = await check('--repo', shop);
    // Billing's Ledger.java is not in Shop's folder: said of neither, because it was never Shop's to hold.
    expect(code).toBe(0);
    expect(about(report, 'evidence/missing-file')).toEqual([]);
    expect(report.checked.evidence).toEqual({ cited: 1, intact: 1, notChecked: 4 });
    expect(about(report, 'evidence/not-checked')).toMatchObject([{ class: 'unsupported', severity: 'info', subjects: [], message: '4 evidence entries cite a connected source (billing, shop) and were not checked against this folder. Check each source against its own: --repo <its folder> --source <its name>.' }]);
    const text = await main(['check', file, '--repo', shop, '--today', '2026-01-01']);
    expect(text.code).toBe(0);
    expect(text.stdout).toContain('5 evidence entries, 1 intact, 4 not checked');
  });

  it('checks a source’s references against that source’s folder, and no other’s', async () => {
    const forShop = await check('--repo', shop, '--source', 'shop');
    expect(forShop.code).toBe(0);
    expect(forShop.report.checked.evidence).toEqual({ cited: 2, intact: 2, notChecked: 3 });
    expect(about(forShop.report, 'evidence/missing')).toEqual([]);

    const forBilling = await check('--repo', billing, '--source', 'src_billing');
    expect(forBilling.code).toBe(1);
    expect(forBilling.report.checked.evidence).toEqual({ cited: 2, intact: 1, notChecked: 3 });
    expect(about(forBilling.report, 'evidence/missing-file').map((entry) => entry.subjects)).toEqual([['billing']]);
    // What a run did not check, it says, with whose it was.
    expect(about(forBilling.report, 'evidence/not-checked')[0]!.message).toBe('3 evidence entries were not checked in this run: 2 cite another connected source (shop), 1 names no source. Check each source against its own folder, and the ones that name none without --source.');
  });

  it('refuses a source it cannot tell, and --source with no folder', async () => {
    expect(await main(['check', file, '--repo', shop, '--source', 'warehouse'])).toEqual({ code: 2, stdout: '', stderr: 'No connected source has the id or the name "warehouse". This diagram lists: billing (src_billing), shop (src_shop).\n' });
    expect(await main(['check', file, '--source', 'shop'])).toEqual({ code: 2, stdout: '', stderr: '--source says which source the folder is: name the folder with --repo.\n' });
    const twins = join(dir, 'twins.draftcanvas');
    writeFileSync(twins, serializeDocument(withSources(document, [{ id: 'src_a', name: 'shop' }, { id: 'src_b', name: 'shop' }])));
    expect(await main(['check', twins, '--repo', shop, '--source', 'shop'])).toEqual({ code: 2, stdout: '', stderr: '2 connected sources are called "shop". Use an id: src_a, src_b.\n' });
    expect((await main(['check', twins, '--repo', shop, '--source', 'src_a'])).code).toBe(0);
  });
});

describe('draftcanvas discover and what it is pointed at', () => {
  const withoutTaken = (path: string) => JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), taken: null });

  it('gives the same snapshot when its own output is inside the repository, as the guide’s example has it', async () => {
    const inside = repository('inside');
    const output = join(inside, 'shop.discovery.json');
    const first = await main(['discover', '--repo', inside, '--name', 'shop', '--output', output]);
    const one = withoutTaken(output);
    const again = await main(['discover', '--repo', inside, '--name', 'shop', '--previous', output, '--output', output]);
    // The snapshot is not one of the repository's files: not listed the second time, and never read.
    expect(again.stdout).toBe(first.stdout);
    expect(withoutTaken(output)).toBe(one);
    expect(read(output).listing.files).toBe(5);
    // Nor is an earlier snapshot kept beside it.
    const earlier = join(inside, 'earlier.json');
    writeFileSync(earlier, readFileSync(output));
    rmSync(output);
    const third = join(dir, 'inside-third.json');
    await main(['discover', '--repo', inside, '--name', 'shop', '--previous', earlier, '--output', third]);
    expect(read(third).listing.files).toBe(5);
  });

  it('refuses to write the snapshot over a file it reads', async () => {
    const victim = repository('victim');
    const before = readFileSync(join(victim, 'docker-compose.yml'), 'utf8');
    for (const target of ['docker-compose.yml', 'package.json', join('services', 'billing', 'pom.xml')]) {
      expect(await main(['discover', '--repo', victim, '--output', join(victim, target)]), target).toEqual({ code: 2, stdout: '', stderr: 'The output would overwrite a file that is read. Give it another name.\n' });
    }
    expect(readFileSync(join(victim, 'docker-compose.yml'), 'utf8')).toBe(before);
    // Through another spelling of the same place, too.
    expect((await main(['discover', '--repo', victim, '--output', join(victim, 'services', '..', 'package.json')])).code).toBe(2);
  });

  it('reads --previous and --compare only from regular files: a pipe or a folder is refused at once', async () => {
    const good = join(dir, 'regular.json');
    await main(['discover', '--repo', repo, '--output', good]);
    const pipe = join(dir, 'a-pipe.json');
    execFileSync('mkfifo', [pipe]);
    for (const odd of [pipe, dir, '/dev/null', '/dev/zero']) {
      const started = Date.now();
      expect(await main(['discover', '--repo', repo, '--previous', odd, '--output', join(dir, 'never-2.json')]), odd).toMatchObject({ code: 2, stdout: '' });
      expect(await main(['discover', '--compare', good, odd]), odd).toMatchObject({ code: 2, stdout: '' });
      expect(await main(['discover', '--compare', odd, good]), odd).toMatchObject({ code: 2, stdout: '' });
      expect(await main(['check', odd]), odd).toMatchObject({ code: 2, stdout: '' });
      expect(Date.now() - started).toBeLessThan(2000);
    }
  });

  it('prints nothing a terminal would act on or a reader would not see, whatever a name holds', async () => {
    const output = join(dir, 'hidden.json');
    const name = 'shop\u001b[31m\u009b31m\u202edlrow\u200b\u0007';
    const result = await main(['discover', '--repo', repo, '--name', name, '--output', output]);
    expect(result.code).toBe(0);
    // The name is kept without what cannot be seen in it, and what is printed is plain.
    expect(read(output).source.name).toBe('shop[31m31mdlrow');
    expect(/[\p{C}\p{Default_Ignorable_Code_Point}]/u.test(result.stdout.replace(/\n/g, ''))).toBe(false);
    const compared = await main(['discover', '--compare', output, output]);
    expect(/[\p{C}\p{Default_Ignorable_Code_Point}]/u.test(compared.stdout.replace(/\n/g, ''))).toBe(false);
    // An argument that is not a file is named back with what it hides shown as codes.
    const missing = await main(['discover', '--compare', output, 'gone\u202etxt.json']);
    expect(missing.stderr).toBe('gone\\u{202e}txt.json could not be read.\n');
  });
});
