// @vitest-environment node
import * as fs from 'node:fs';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import git from 'isomorphic-git';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { changes, changesMarkdown, cliSourceId, type SourceOutline } from '../../cli/changes';
import { main } from '../../cli/main';
import { revisionReader } from '../../cli/revision';
import { fileSystemReader, hasSecondName } from '../../cli/repo';
import { overviewOf } from '../../src/agent/discovered';
import { discover, PROVIDERS, REPO_LIMITS } from '../../src/discovery';
import { withAspect } from '../../src/document/intent';
import { updateNode } from '../../src/document/operations';
import type { DraftDocument } from '../../src/document/types';
import { serializeDocument } from '../../src/export/project';
import type { Drift } from '../../src/living/contract';
import { drawn, nodesOf, READ_TIMEOUT, SOURCE } from '../living/support';

/**
 * `draftcanvas changes`: the repository read at a base revision and as it is in the folder, set
 * against the diagrams connected to it. The same records the editor reviews, and never a change.
 */

const dir = mkdtempSync(join(tmpdir(), 'draftcanvas-changes-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const FIXTURE = join(import.meta.dirname, '..', 'fixtures', 'sources', 'spring', 'shop');
const PAYMENTS_BUILD = 'payments-service/build.gradle.kts';
const PAYMENTS_SETTINGS = 'payments-service/src/main/resources/application.properties';
const ORDER_EMAILS = 'notifications/src/main/java/com/shop/notifications/email/OrderEmails.java';
const DIAGRAM = 'docs/shop.draftcanvas';
const author = { name: 'T', email: 't@example.test', timestamp: 0, timezoneOffset: 0 };

const work = join(dir, 'shop');
let diagram: DraftDocument;

const filesUnder = (root: string, at = ''): string[] =>
  readdirSync(join(root, at), { withFileTypes: true }).flatMap((entry) => {
    const path = at ? `${at}/${entry.name}` : entry.name;
    if (entry.name === '.git') return [];
    return entry.isDirectory() ? filesUnder(root, path) : [path];
  });

const edit = (path: string, change: (text: string) => string): void => writeFileSync(join(work, path), change(readFileSync(join(work, path), 'utf8')));
const restore = (path: string): void => cpSync(join(FIXTURE, path), join(work, path));
const json = async (...args: string[]): Promise<{ schema: string; commit: string; diagrams: { path: string; status: string; source?: { id: string }; drift?: Drift; problem?: string }[] }> => {
  const result = await main(['changes', '--repo', work, '--base', 'main', '--json', ...args]);
  expect(result.stderr).toBe('');
  return JSON.parse(result.stdout);
};

beforeAll(async () => {
  cpSync(FIXTURE, work, { recursive: true });
  // A file every reader of a source leaves alone, and one a `.gitignore` hides though Git tracks it.
  writeFileSync(join(work, '.gitignore'), 'generated/\n');
  mkdirSync(join(work, 'generated'), { recursive: true });
  writeFileSync(join(work, 'generated/compose.yaml'), 'services:\n  hidden:\n    image: postgres:16\n');
  const baseline = await discover(fileSystemReader(work, REPO_LIMITS, 'source'), { source: SOURCE, providers: PROVIDERS, now: () => 0 });
  diagram = drawn(baseline, { facts: overviewOf(baseline), links: baseline.links.map((link) => link.id) });
  mkdirSync(join(work, 'docs'), { recursive: true });
  writeFileSync(join(work, DIAGRAM), serializeDocument(diagram));
  await git.init({ fs, dir: work, defaultBranch: 'main' });
  for (const path of filesUnder(work)) await git.add({ fs, dir: work, filepath: path, force: true });
  await git.commit({ fs, dir: work, message: 'base', author });
}, READ_TIMEOUT);

describe('draftcanvas changes', () => {
  it('reads a commit to the same snapshot as the folder it was made from', async () => {
    const commit = await git.resolveRef({ fs, dir: work, ref: 'main' });
    const about = { source: SOURCE, providers: PROVIDERS, now: () => 0 };
    const atBase = await discover(revisionReader(work, commit), about);
    const inFolder = await discover(fileSystemReader(work, REPO_LIMITS, 'source'), about);
    expect(atBase.revision.content).toBe(inFolder.revision.content);
    expect(atBase.facts).toEqual(inFolder.facts);
    expect(atBase.links).toEqual(inFolder.links);
    expect(atBase.listing).toEqual(inFolder.listing);
    // What a `.gitignore` hides is not read from a commit either, though Git tracks it there.
    const reader = revisionReader(work, commit);
    expect((await reader.list()).paths).not.toContain('generated/compose.yaml');
    expect(await reader.read('generated/compose.yaml')).toEqual({ status: 'unreadable', detail: 'refused' });
    expect(await reader.read('no/such/file.txt')).toEqual({ status: 'missing' });
    expect(await reader.read('../outside')).toEqual({ status: 'outside' });
    expect(atBase.facts.some((fact) => fact.name === 'hidden')).toBe(false);
  }, READ_TIMEOUT);

  it('passes over a file the folder holds under a second name, as the folder\'s reader does', async () => {
    const commit = await git.resolveRef({ fs, dir: work, ref: 'main' });
    const about = { source: SOURCE, providers: PROVIDERS, now: () => 0 };
    const other = join(dir, 'second-name');
    fs.linkSync(join(work, PAYMENTS_SETTINGS), other);
    try {
      const inFolder = await discover(fileSystemReader(work, REPO_LIMITS, 'source'), about);
      expect(inFolder.units.some((unit) => unit.path === PAYMENTS_SETTINGS)).toBe(false);
      const atBase = await discover(revisionReader(work, commit, REPO_LIMITS, { passOver: (path) => hasSecondName(work, path) }), about);
      expect(atBase.listing).toEqual(inFolder.listing);
      expect(atBase.facts).toEqual(inFolder.facts);
      // And `changes` says nothing of it: the file is where it was, under two names.
      const result = await json();
      expect(result.diagrams[0]!.drift!.records).toEqual([]);
    } finally {
      rmSync(other);
    }
  });

  it('says when the base was not read to its end, and says it is complete in its JSON', async () => {
    const result = await changes({ folder: work, base: 'main' });
    const compared = result.diagrams.find((diagram) => diagram.status === 'compared')!;
    expect(compared.baseComplete).toBe(true);
    expect(changesMarkdown(result)).not.toContain('was not read to its end: what it did not read');
    const partial = { ...result, diagrams: result.diagrams.map((diagram) => (diagram === compared ? { ...diagram, baseComplete: false } : diagram)) };
    expect(changesMarkdown(partial)).toContain('main was not read to its end: what it did not read is compared with nothing.');
  });

  it('raises nothing while the source reads as it did at the base', async () => {
    const result = await main(['changes', '--repo', work, '--base', 'main']);
    expect(result).toMatchObject({ code: 0, stderr: '' });
    expect(result.stdout).toContain('## Source changes');
    expect(result.stdout).toContain('### docs/shop.draftcanvas — shop');
    expect(result.stdout).toContain('Nothing this diagram draws reads differently.');
    expect(result.stdout).toMatch(/Compared with `main` \([0-9a-f]{12}\)\. Read from source as written/);
    const report = await json();
    expect(report.schema).toBe('draftcanvas.changes/1');
    expect(report.diagrams).toHaveLength(1);
    expect(report.diagrams[0]).toMatchObject({ path: DIAGRAM, status: 'compared', source: { id: SOURCE.id } });
    expect(report.diagrams[0]!.drift!.records).toEqual([]);
    // A diagram is connected: the source is not also read on its own.
    expect(report).not.toHaveProperty('outline');
  }, READ_TIMEOUT);

  it('says what the working tree reads differently, in the records the editor reviews', async () => {
    edit(PAYMENTS_BUILD, (text) => text.replace('    implementation("org.springframework.boot:spring-boot-starter-data-mongodb")\n', ''));
    edit(PAYMENTS_SETTINGS, (text) => text.replace('spring.data.mongodb.uri=mongodb://payments-mongo.internal:27017/payments\n', ''));
    edit(ORDER_EMAILS, (text) => text.replace('    @KafkaListener(topics = "payments.settled"', '    @KafkaListener(topics = "fraud.flagged.v1", groupId = "notifications")\n    public void flagged(String orderId) {\n    }\n\n    @KafkaListener(topics = "payments.settled"'));
    try {
      const report = await json();
      const says = report.diagrams[0]!.drift!.records.map((record) => record.says);
      expect(says).toContain('“payments-mongo.internal” is no longer found in shop.');
      expect(says).toContain('“fraud.flagged.v1” is new in shop.');
      expect(report.diagrams[0]!.drift!.standing).toBe('same');
      expect(report.diagrams[0]!.drift!.baseline?.commit).toBe(report.commit);

      const words = (await main(['changes', join(work, DIAGRAM), '--repo', work, '--base', 'main'])).stdout;
      expect(words).toContain('**To review**');
      expect(words).toContain('“payments\\-mongo.internal” is no longer found in shop.');
      expect(words).toContain('“fraud.flagged.v1” is new in shop.');
      expect(words).toContain(`\`${ORDER_EMAILS}\``);
      // A path is a code span, where a backslash would be shown as one: nothing in it is escaped.
      expect(words).toContain('`payments-service/build.gradle.kts` and 2 more');
      expect(words).not.toMatch(/\b(removed|deleted|broken|drift|stale|outdated|wrong|should|likely)\b/i);
      // The same report twice, and nothing written anywhere: the diagram is as it was.
      expect((await main(['changes', join(work, DIAGRAM), '--repo', work, '--base', 'main'])).stdout).toBe(words);
      expect(readFileSync(join(work, DIAGRAM), 'utf8')).toBe(serializeDocument(diagram));

      const output = join(dir, 'changes.md');
      expect(await main(['changes', '--repo', work, '--base', 'main', '--output', output])).toEqual({ code: 0, stdout: '', stderr: '' });
      expect(readFileSync(output, 'utf8')).toBe(words);
    } finally {
      for (const path of [PAYMENTS_BUILD, PAYMENTS_SETTINGS, ORDER_EMAILS]) restore(path);
    }
  }, READ_TIMEOUT);

  it('keeps to what the diagram keeps as drawn, and says it was read', async () => {
    const store = nodesOf(diagram).find((node) => node.text === 'payments-mongo.internal')!;
    writeFileSync(join(work, DIAGRAM), serializeDocument(updateNode(diagram, store.id, withAspect(store, 'node', 'presence', true))));
    edit(PAYMENTS_BUILD, (text) => text.replace('    implementation("org.springframework.boot:spring-boot-starter-data-mongodb")\n', ''));
    edit(PAYMENTS_SETTINGS, (text) => text.replace('spring.data.mongodb.uri=mongodb://payments-mongo.internal:27017/payments\n', ''));
    try {
      const drift = (await json()).diagrams[0]!.drift!;
      expect(drift.records.filter((record) => record.kind === 'part-gone')).toEqual([]);
      expect(drift.quiet.kept).toBeGreaterThan(0);
      expect((await main(['changes', '--repo', work, '--base', 'main'])).stdout).toMatch(/\*\*Read, and raising nothing\*\*\n\n- \d+ differences? on something kept as drawn\./);
    } finally {
      for (const path of [PAYMENTS_BUILD, PAYMENTS_SETTINGS]) restore(path);
      writeFileSync(join(work, DIAGRAM), serializeDocument(diagram));
    }
  }, READ_TIMEOUT);

  it('pairs a file that moved with its bytes, and raises nothing for it', async () => {
    const moved = ORDER_EMAILS.replace('/email/OrderEmails.java', '/email/OrderEmails2.java');
    cpSync(join(work, ORDER_EMAILS), join(work, moved));
    rmSync(join(work, ORDER_EMAILS));
    try {
      const drift = (await json()).diagrams[0]!.drift!;
      expect(drift.records.filter((record) => record.kind === 'part-gone' || record.kind === 'link-gone')).toEqual([]);
    } finally {
      rmSync(join(work, moved));
      restore(ORDER_EMAILS);
    }
  }, READ_TIMEOUT);

  it('says which diagrams it did not compare, and why', async () => {
    const two: DraftDocument = { ...diagram, sources: [SOURCE, { id: 'src_other', name: 'other' }] };
    writeFileSync(join(work, 'docs/two.draftcanvas'), serializeDocument(two));
    writeFileSync(join(work, 'docs/plain.draftcanvas'), serializeDocument({ ...diagram, sources: undefined } as DraftDocument));
    try {
      const report = await json();
      expect(report.diagrams.map((entry) => [entry.path, entry.status])).toEqual([
        ['docs/plain.draftcanvas', 'unconnected'],
        [DIAGRAM, 'compared'],
        ['docs/two.draftcanvas', 'unmatched'],
      ]);
      const words = (await main(['changes', '--repo', work, '--base', 'main'])).stdout;
      expect(words).toContain('Not compared: it lists 2 connected sources: say which one this folder is with \\-\\-source.');
      expect(words).toContain('1 diagram lists no connected source.');
      // Named, the folder is that source in every diagram that lists it.
      const named = await json('--source', 'shop');
      expect(named.diagrams.filter((entry) => entry.status === 'compared').map((entry) => entry.path)).toEqual([DIAGRAM, 'docs/two.draftcanvas']);
      // A diagram asked for by name that cannot be compared is wrong input.
      expect(await main(['changes', join(work, 'docs/two.draftcanvas'), '--repo', work, '--base', 'main'])).toMatchObject({ code: 2, stdout: '', stderr: expect.stringContaining('say which one this folder is with --source') });
      expect(await main(['changes', join(work, 'docs/plain.draftcanvas'), '--repo', work, '--base', 'main'])).toMatchObject({ code: 2, stderr: expect.stringContaining('it lists no connected source') });
      expect(await main(['changes', join(work, 'docs/two.draftcanvas'), '--repo', work, '--base', 'main', '--source', SOURCE.id])).toMatchObject({ code: 0 });
    } finally {
      rmSync(join(work, 'docs/two.draftcanvas'));
      rmSync(join(work, 'docs/plain.draftcanvas'));
    }
  }, READ_TIMEOUT);

  it('refuses wrong input and anything that could run a program', async () => {
    expect(await main(['changes', '--repo', work])).toMatchObject({ code: 2 });
    expect(await main(['changes', '--repo', work, '--base', 'no-such-branch'])).toMatchObject({ code: 3 });
    expect(await main(['changes', '--repo', work, '--base', '--upload-pack=x'])).toMatchObject({ code: 3 });
    expect(await main(['changes', '--repo', work, '--base', 'main', '--scope', '../elsewhere'])).toMatchObject({ code: 2 });
    expect(await main(['changes', join(dir, 'elsewhere.draftcanvas'), '--repo', work, '--base', 'main'])).toMatchObject({ code: 2 });
    expect(await main(['changes', '--repo', work, '--base', 'main', '--fail-on', 'error'])).toMatchObject({ code: 2 });
    expect(await main(['changes', '--repo', work, '--base', 'main', '-o', join(dir, 'x.draftcanvas')])).toMatchObject({ code: 2 });
    expect(await main(['changes', '--repo', dir, '--base', 'main'])).toMatchObject({ code: 3 });
    // --brief shortens the Markdown, and has no say over the data.
    expect(await main(['changes', '--repo', work, '--base', 'main', '--brief', '--json'])).toMatchObject({ code: 2, stderr: expect.stringContaining('--brief') });
  }, READ_TIMEOUT);

  it('writes one line with --brief when nothing is to be looked at, and the whole report when something is', async () => {
    const quiet = await main(['changes', '--repo', work, '--base', 'main', '--brief']);
    expect(quiet).toMatchObject({ code: 0, stderr: '' });
    expect(quiet.stdout).toMatch(/^\*\*Source changes:\*\* nothing the connected diagram draws reads differently from `main` \([0-9a-f]{12}\)\.\n$/);
    edit(ORDER_EMAILS, (text) => text.replace('    @KafkaListener(topics = "payments.settled"', '    @KafkaListener(topics = "fraud.flagged.v1", groupId = "notifications")\n    public void flagged(String orderId) {\n    }\n\n    @KafkaListener(topics = "payments.settled"'));
    try {
      const said = (await main(['changes', '--repo', work, '--base', 'main', '--brief'])).stdout;
      expect(said).toBe((await main(['changes', '--repo', work, '--base', 'main'])).stdout);
      expect(said).toContain('## Source changes');
    } finally {
      restore(ORDER_EMAILS);
    }
    // A diagram that could not be compared is something to look at: never folded into one line.
    writeFileSync(join(work, 'docs/two.draftcanvas'), serializeDocument({ ...diagram, sources: [SOURCE, { id: 'src_other', name: 'other' }] }));
    try {
      expect((await main(['changes', '--repo', work, '--base', 'main', '--brief'])).stdout).toContain('Not compared: it lists 2 connected sources');
    } finally {
      rmSync(join(work, 'docs/two.draftcanvas'));
    }
  }, READ_TIMEOUT);

  it('says a sentence once, with each place it was read, when two records say the same thing', async () => {
    const result = await changes({ folder: work, base: 'main' });
    const compared = result.diagrams.find((entry) => entry.status === 'compared')!;
    const record = (id: string, path: string): Drift['records'][number] => ({ id, fingerprint: id, source: SOURCE.id, kind: 'part-new', certainty: 'confirmed', subjects: [], says: '“billing” is new in shop.', refs: [{ path }] });
    const twice = { ...result, diagrams: [{ ...compared, drift: { ...compared.drift!, records: [record('c_1', 'billing/pom.xml'), record('c_2', 'pom.xml'), { ...record('c_3', 'docker-compose.yml'), says: '“cache” is new in shop.' }] } }] };
    const words = changesMarkdown(twice);
    // Two lines for three records, and the count is of lines: what a person reads.
    expect(words).toContain('**To review** (2)');
    expect(words).toContain('- “billing” is new in shop. — `billing/pom.xml`, `pom.xml`\n');
    expect(words).toContain('- “cache” is new in shop. — `docker-compose.yml`\n');
    expect(words.match(/“billing” is new/g)).toHaveLength(1);
  }, READ_TIMEOUT);
});

/**
 * A file a reader does not read to its end can never be compared, so what is drawn from it is a
 * "could not be compared" record every time. A pull request is about what it changed: where that
 * file is the same at the base as in the folder, the record is counted and not listed.
 */
describe('draftcanvas changes, where a file is not read to its end', () => {
  const odd = join(dir, 'odd');
  // One service with a name that is not kept: the Compose reader says the file is not fully accounted for.
  const COMPOSE = ['services:', '  "db password=hunter2":', '    image: postgres', '  web:', '    image: nginx', ''].join('\n');
  const run = (...args: string[]) => main(['changes', '--repo', odd, '--base', 'main', ...args]);

  beforeAll(async () => {
    mkdirSync(join(odd, 'docs'), { recursive: true });
    writeFileSync(join(odd, 'compose.yaml'), COMPOSE);
    writeFileSync(join(odd, 'README.md'), 'Odd.\n');
    const baseline = await discover(fileSystemReader(odd, REPO_LIMITS, 'source'), { source: SOURCE, providers: PROVIDERS, now: () => 0 });
    expect(baseline.units.find((unit) => unit.path === 'compose.yaml')).toMatchObject({ state: 'unresolved' });
    writeFileSync(join(odd, 'docs/odd.draftcanvas'), serializeDocument(drawn(baseline, { facts: overviewOf(baseline), links: [] })));
    await git.init({ fs, dir: odd, defaultBranch: 'main' });
    for (const path of filesUnder(odd)) await git.add({ fs, dir: odd, filepath: path });
    await git.commit({ fs, dir: odd, message: 'base', author });
  }, READ_TIMEOUT);

  it('counts what could not be compared and did not change, and does not list it', async () => {
    writeFileSync(join(odd, 'README.md'), 'Odd, and described.\n');
    try {
      const report = JSON.parse((await run('--json')).stdout) as { diagrams: { untouched?: string[]; drift: Drift }[] };
      const records = report.diagrams[0]!.drift.records;
      // The record is the editor's own, and is still in the data.
      expect(records.map((record) => [record.certainty, record.says])).toEqual([['unknown', '“web” could not be compared. A file it was read from was not read to its end in one of the reads.']]);
      expect(report.diagrams[0]!.untouched).toEqual([records[0]!.id]);
      const words = (await run()).stdout;
      expect(words).not.toContain('**Could not be compared**');
      expect(words).toContain('Nothing this diagram draws reads differently.');
      // Said all the same: a file that is not read to its end is never an all-clear.
      expect(words).toContain('- 1 drawn from a file that is not read to its end, and the same as at the base: not compared.');
      expect((await run('--brief')).stdout).toMatch(/^\*\*Source changes:\*\* nothing the connected diagram draws reads differently from `main`/);
    } finally {
      writeFileSync(join(odd, 'README.md'), 'Odd.\n');
    }
  }, READ_TIMEOUT);

  it('lists it when the change touches the file it is read from', async () => {
    writeFileSync(join(odd, 'compose.yaml'), COMPOSE.replace('image: nginx', 'image: nginx:1.27'));
    try {
      const report = JSON.parse((await run('--json')).stdout) as { diagrams: { untouched?: string[]; drift: Drift }[] };
      expect(report.diagrams[0]!.untouched).toBeUndefined();
      const words = (await run('--brief')).stdout;
      expect(words).toContain('**Could not be compared** (1)');
      expect(words).toContain('“web” could not be compared.');
    } finally {
      writeFileSync(join(odd, 'compose.yaml'), COMPOSE);
    }
  }, READ_TIMEOUT);
});

/**
 * A repository nobody has drawn: no diagram, or none connected to a source. The source is read on
 * its own, and what reads differently among the parts of the system is said in a few lines.
 */
describe('draftcanvas changes, where no diagram is connected to a source', () => {
  const bare = join(dir, 'bare');
  const COMPOSE = ['services:', '  web:', '    image: nginx:1.27', '    depends_on:', '      - api', '  api:', '    build: ./api', ''].join('\n');
  const WITH_CACHE = `${COMPOSE.replace('    build: ./api\n', '    build: ./api\n    depends_on:\n      - cache\n')}  cache:\n    image: redis:7\n`;
  const run = (...args: string[]) => main(['changes', '--repo', bare, '--base', 'main', ...args]);
  const outlineOf = async (...args: string[]): Promise<SourceOutline | undefined> => (JSON.parse((await run('--json', ...args)).stdout) as { outline?: SourceOutline }).outline;

  beforeAll(async () => {
    mkdirSync(bare, { recursive: true });
    writeFileSync(join(bare, 'compose.yaml'), COMPOSE);
    writeFileSync(join(bare, 'README.md'), 'Bare.\n');
    await git.init({ fs, dir: bare, defaultBranch: 'main' });
    for (const path of filesUnder(bare)) await git.add({ fs, dir: bare, filepath: path });
    await git.commit({ fs, dir: bare, message: 'base', author });
  }, READ_TIMEOUT);

  it('is one line with --brief while nothing among the parts reads differently, and asks for nothing', async () => {
    writeFileSync(join(bare, 'README.md'), 'Bare, and described.\n');
    try {
      const brief = await run('--brief');
      expect(brief).toMatchObject({ code: 0, stderr: '' });
      expect(brief.stdout).toMatch(/^\*\*Source changes:\*\* no diagram here is connected to a source\. Read on its own, nothing among the parts of bare or between them reads differently from `main` \([0-9a-f]{12}\)\.\n$/);
      const whole = (await run()).stdout;
      expect(whole).toContain('No diagram here is connected to a source, so bare was read on its own');
      expect(whole).toContain('Nothing among them reads differently.');
      expect(whole).not.toContain('Draft Canvas can draw');
      const outline = await outlineOf();
      expect(outline).toMatchObject({ source: { id: cliSourceId('bare'), name: 'bare' }, lines: [], more: 0, uncompared: 0, uncomparedIn: [], untouched: 0, parts: { before: 2, now: 2 }, complete: { base: true, now: true } });
    } finally {
      writeFileSync(join(bare, 'README.md'), 'Bare.\n');
    }
  }, READ_TIMEOUT);

  it('says what reads differently between the parts, where it was read, and how to draw it', async () => {
    writeFileSync(join(bare, 'compose.yaml'), WITH_CACHE);
    try {
      const said = await run('--brief');
      expect(said).toMatchObject({ code: 0, stderr: '' });
      expect(said.stdout).toBe((await run()).stdout);
      expect(said.stdout).toContain('## Source changes');
      expect(said.stdout).toContain('**Reads differently** (1)');
      expect(said.stdout).toContain('- “api” depends on “cache” is new in bare. — `compose.yaml`');
      // The part the relationship names is not said a second time.
      expect(said.stdout).not.toContain('- “cache” is new');
      expect(said.stdout).toContain('Draft Canvas can draw what was read here: connect this folder as a source and choose what to add ([how](https://draftcanvas.dev/docs/connected-sources/#connect-a-source)).');
      expect(said.stdout).toMatch(/Compared with `main` \([0-9a-f]{12}\)\. Read from source as written; nothing here was measured, and no diagram was changed\.\n$/);
      const outline = await outlineOf();
      expect(outline!.lines).toMatchObject([{ kind: 'link-new', certainty: 'confirmed', says: '“api” depends on “cache” is new in bare.', refs: [{ path: 'compose.yaml' }] }]);
    } finally {
      writeFileSync(join(bare, 'compose.yaml'), COMPOSE);
    }
  }, READ_TIMEOUT);

  it('keeps the list short, and counts the rest', async () => {
    const many = Array.from({ length: 15 }, (_, index) => `  worker-${String(index).padStart(2, '0')}:\n    image: busybox\n`).join('');
    writeFileSync(join(bare, 'compose.yaml'), COMPOSE + many);
    try {
      const said = (await run()).stdout;
      expect(said).toContain('**Reads differently** (15)');
      expect(said.split('\n').filter((line) => line.startsWith('- “worker'))).toHaveLength(12);
      expect(said).toContain('- …and 3 more');
      // The data holds every line.
      expect((await outlineOf())!.lines).toHaveLength(15);
    } finally {
      writeFileSync(join(bare, 'compose.yaml'), COMPOSE);
    }
  }, READ_TIMEOUT);

  it('reads the source on its own beside a diagram that lists no source, and never for one asked about by name', async () => {
    mkdirSync(join(bare, 'docs'), { recursive: true });
    writeFileSync(join(bare, 'docs/plain.draftcanvas'), serializeDocument({ ...diagram, sources: undefined } as DraftDocument));
    writeFileSync(join(bare, 'compose.yaml'), WITH_CACHE);
    try {
      const report = JSON.parse((await run('--json')).stdout) as { diagrams: { status: string }[]; outline?: SourceOutline };
      expect(report.diagrams.map((entry) => entry.status)).toEqual(['unconnected']);
      expect(report.outline!.lines.map((line) => line.says)).toEqual(['“api” depends on “cache” is new in bare.']);
      expect(await run(join(bare, 'docs/plain.draftcanvas'))).toMatchObject({ code: 2, stdout: '', stderr: expect.stringContaining('it lists no connected source') });
      // A diagram that names a source, however many, is somebody's connection: it is said, and the source is not read on its own.
      writeFileSync(join(bare, 'docs/two.draftcanvas'), serializeDocument({ ...diagram, sources: [SOURCE, { id: 'src_other', name: 'other' }] }));
      const two = JSON.parse((await run('--json')).stdout) as { outline?: SourceOutline };
      expect(two).not.toHaveProperty('outline');
      expect((await run()).stdout).toContain('Not compared: it lists 2 connected sources');
    } finally {
      rmSync(join(bare, 'docs'), { recursive: true, force: true });
      writeFileSync(join(bare, 'compose.yaml'), COMPOSE);
    }
  }, READ_TIMEOUT);

  it('never takes a file it did not read to its end for an all-clear, nor for something gone', async () => {
    // A service name that is not kept: the Compose reader says the file is not fully accounted for.
    const ODD = `${COMPOSE}  "db password=hunter2":\n    image: postgres\n`;
    const odd = join(dir, 'odder');
    mkdirSync(odd, { recursive: true });
    writeFileSync(join(odd, 'compose.yaml'), ODD);
    writeFileSync(join(odd, 'README.md'), 'Odd.\n');
    await git.init({ fs, dir: odd, defaultBranch: 'main' });
    for (const path of filesUnder(odd)) await git.add({ fs, dir: odd, filepath: path });
    await git.commit({ fs, dir: odd, message: 'base', author });
    const at = (...args: string[]) => main(['changes', '--repo', odd, '--base', 'main', ...args]);
    // A change that does not touch the file: counted, said, and still one line in a summary.
    writeFileSync(join(odd, 'README.md'), 'Odd, and described.\n');
    const untouched = (await at()).stdout;
    expect(untouched).toContain('Nothing among them reads differently.');
    expect(untouched).toMatch(/\d+ read from a file that is not read to its end, and the same as at the base: not compared\./);
    expect((await at('--brief')).stdout).toMatch(/^\*\*Source changes:\*\* no diagram here is connected to a source\. Read on its own, nothing among the parts of odder /);
    // One that does: a service taken out of it is not compared, and is never said to be gone.
    writeFileSync(join(odd, 'compose.yaml'), ODD.replace('  api:\n    build: ./api\n', '').replace('    depends_on:\n      - api\n', ''));
    const touched = (await at('--brief')).stdout;
    expect(touched).toContain('## Source changes');
    expect(touched).not.toContain('no longer found');
    // With the file, so a reader who has never seen the tool knows where to look.
    expect(touched).toMatch(/\d+ could not be compared: a file (it was|they were) read from was not read to its end in one of the two reads\. — `compose\.yaml`\n/);
  }, READ_TIMEOUT);

  it('says there was nothing of the kind to compare where no reader finds a part of a system', async () => {
    const notes = join(dir, 'notes');
    mkdirSync(notes, { recursive: true });
    writeFileSync(join(notes, 'README.md'), 'Notes.\n');
    await git.init({ fs, dir: notes, defaultBranch: 'main' });
    await git.add({ fs, dir: notes, filepath: 'README.md' });
    await git.commit({ fs, dir: notes, message: 'base', author });
    writeFileSync(join(notes, 'README.md'), 'Notes, longer.\n');
    const brief = (await main(['changes', '--repo', notes, '--base', 'main', '--brief'])).stdout;
    expect(brief).toMatch(/^\*\*Source changes:\*\* no diagram here is connected to a source, and nothing read from the source names a part of a system to compare with `main` \([0-9a-f]{12}\)\.\n$/);
    expect((await main(['changes', '--repo', notes, '--base', 'main'])).stdout).toContain('Nothing read from the source names one of those, so there was nothing to compare.');
  }, READ_TIMEOUT);
});
