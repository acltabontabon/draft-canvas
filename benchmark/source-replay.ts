/**
 * Replays the merged pull requests of a repository through discovery: for each one, the source is
 * read at the commit before it and at the commit it left, as `draftcanvas changes` reads a base
 * revision (`cli/revision.ts`), and the two snapshots are compared (`discovery/diff.ts`).
 *
 * Each is then set against the diagram a team would have had at the earlier commit: the overview
 * discovery offers, drawn and connected, with every relationship it found. What `draftcanvas
 * changes` would have written for that pull request is what comes out (`living/drift.ts`). And
 * against no diagram at all: the few lines a repository nobody has drawn would get
 * (`living/outline.ts`).
 *
 * It is how the readers are measured on code this project did not write: how often a pull request
 * reads as a change, what each record says, how long a read takes and which limits it met. It
 * judges nothing. Whether a record is one a reviewer wants is for a person to say, reading the
 * output beside the pull request.
 *
 *   npm run replay:sources -- --repo <clone> [--count 40] [--every] [--verbose] [--output <replay.json>]
 *
 * `<clone>` is a checkout with history (`git clone --no-checkout` is enough: nothing is read from
 * the folder). A pull request is a commit on the first-parent line whose subject names one, as a
 * squash or a merge writes it; `--every` takes every commit on that line instead. `--verbose` also
 * lists every fact and link that reads differently, drawn or not. Nothing from the repository is
 * run, and nothing is written but the output file.
 */

import * as fs from 'node:fs';
import { resolve } from 'node:path';
import git from 'isomorphic-git';
import { driftFor, readBoth } from '../cli/changes';
import { revisionReader } from '../cli/revision';
import { overviewOf, projectDiscovery } from '../src/agent/discovered';
import { applyUpdate } from '../src/agent/patch';
import { compareSnapshots, shortHash, type Compared, type Fact, type Link, type Snapshot, type Standing } from '../src/discovery';
import { createDocument } from '../src/document/factory';
import { withSources } from '../src/document/sources';
import type { DraftDocument } from '../src/document/types';
import type { Drift } from '../src/living/contract';
import { outlineOf } from '../src/living/outline';
import { StaticTextMeasurer, setMeasurer } from '../src/render/text/measure';

export const REPLAY_SCHEMA = 'draftcanvas.source-replay/1';

export interface ReplayRecord {
  standing: Exclude<Standing, 'same'>;
  what: 'fact' | 'link';
  kind: string;
  /** A fact's name, or a link's two ends by name. */
  says: string;
  by: string;
  path?: string;
  line?: number;
  /** The reader's version differs between the two reads. */
  reader?: true;
  why?: string;
}

/** One line of what `changes` would have written for the diagram drawn at the earlier commit. */
export interface DrawnRecord {
  certainty: string;
  kind: string;
  says: string;
  path?: string;
  /** Not listed by `changes`: it could not be compared, and its files are the same at both commits. */
  untouched?: true;
}

export interface ReplayedCommit {
  commit: string;
  parent: string;
  subject: string;
  /** Both reads together, and the comparison with the diagram. */
  ms: { read: number; drift: number };
  listing: { base: Snapshot['listing']; head: Snapshot['listing'] };
  /** Files each side did not read to the end, by state: a limit met, a file not understood. */
  unread: { base: Record<string, number>; head: Record<string, number> };
  facts: Record<Standing, number>;
  links: Record<Standing, number>;
  records: ReplayRecord[];
  /** Against the diagram drawn at the earlier commit: its records, and what was read and left quiet. */
  drawn: { shapes: number; connectors: number; records: DrawnRecord[]; quiet: Drift['quiet']; notes: readonly string[] };
  /** With no diagram: the lines `changes` would have written, and what it counted without listing. */
  outline: { lines: { kind: string; certainty: string; says: string; path?: string }[]; uncompared: number; untouched: number; parts: { before: number; now: number } };
}

const PULL_REQUEST = /\(#\d+\)\s*$|^Merge pull request #\d+/;

function unreadOf(snapshot: Snapshot): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const unit of snapshot.units) if (unit.state !== 'scanned' && unit.state !== 'absent') counts[unit.state] = (counts[unit.state] ?? 0) + 1;
  return counts;
}

function recordsOf(facts: readonly Compared<Fact>[], links: readonly Compared<Link>[]): ReplayRecord[] {
  const names = new Map<string, string>();
  for (const item of facts) names.set(item.id, (item.after ?? item.before)!.name);
  const end = (id: Link['to']): string => (typeof id === 'string' ? (names.get(id) ?? id) : `${id.unresolved} (not resolved)`);
  const out: ReplayRecord[] = [];
  const add = (item: Compared<Fact | Link>, what: 'fact' | 'link'): void => {
    if (item.standing === 'same') return;
    const shown = (item.after ?? item.before)!;
    const ref = shown.refs[0];
    out.push({
      standing: item.standing,
      what,
      kind: shown.kind,
      says: 'name' in shown ? shown.name : `${end(shown.from)} → ${end(shown.to)}`,
      by: shown.by,
      ...(ref ? { path: ref.path, ...(ref.line === undefined ? {} : { line: ref.line }) } : {}),
      ...(item.reader ? { reader: true as const } : {}),
      ...(item.why ? { why: item.why } : {}),
    });
  };
  for (const item of facts) add(item, 'fact');
  for (const item of links) add(item, 'link');
  return out;
}

/**
 * The diagram a team would have at `snapshot`: the overview drawn, with every relationship found
 * between what is drawn. Laying one out is the slow part of a replay and no part of what is
 * measured, so a diagram is kept for as long as the next pull request starts from the same reading.
 */
const drawings = new Map<string, DraftDocument>();
function drawnAt(snapshot: Snapshot): DraftDocument {
  const key = `${snapshot.source.id}\u0000${snapshot.revision.content}`;
  const held = drawings.get(key);
  if (held) return held;
  let file = withSources(createDocument(snapshot.source.name), [{ id: snapshot.source.id, name: snapshot.source.name }]);
  const projection = projectDiscovery(file, snapshot, { facts: overviewOf(snapshot), links: snapshot.links.map((link) => link.id) });
  for (const request of projection.requests) file = applyUpdate(file, request.view, request.ops, undefined).file;
  if (drawings.size >= 8) drawings.clear();
  drawings.set(key, file);
  return file;
}

export async function replayCommit(dir: string, commit: string, parent: string, subject: string, name: string): Promise<ReplayedCommit> {
  const source = { id: `cli_${shortHash('cli-source', name)}`, name };
  const before = revisionReader(dir, parent);
  const now = revisionReader(dir, commit);
  let started = performance.now();
  // Read as `changes` reads: the base, then the later commit handed the earlier snapshot, so a file that is gone can be said so.
  const reading = await readBoth(before, now, { source, scope: '', commit: parent, listedNow: (await now.list()).paths, sizeNow: (path) => now.size(path) });
  const readMs = performance.now() - started;
  const { baseline: base, current: head } = reading;
  const comparison = compareSnapshots(base, head);
  const file = drawnAt(base);
  // Timed from here: drawing the stand-in diagram is no part of what `changes` does.
  started = performance.now();
  const { drift, untouched } = await driftFor(file, source.id, reading);
  const driftMs = performance.now() - started;
  const quiet = new Set(untouched);
  const { uncompared: open, ...outline } = outlineOf({ baseline: base, current: head, files: reading.files });
  let steady = 0;
  for (const paths of open) if (paths.length > 0 && (await Promise.all(paths.map((path) => reading.steady(path)))).every(Boolean)) steady += 1;
  return {
    commit,
    parent,
    subject,
    ms: { read: Math.round(readMs), drift: Math.round(driftMs) },
    listing: { base: base.listing, head: head.listing },
    unread: { base: unreadOf(base), head: unreadOf(head) },
    facts: comparison.counts.facts,
    links: comparison.counts.links,
    records: recordsOf(comparison.facts, comparison.links),
    drawn: {
      shapes: file.nodes.length,
      connectors: file.edges.length,
      records: drift.records.map((record) => ({ certainty: record.certainty, kind: record.kind, says: record.says, ...(record.refs[0] ? { path: record.refs[0].path } : {}), ...(quiet.has(record.id) ? { untouched: true as const } : {}) })),
      quiet: drift.quiet,
      notes: drift.notes,
    },
    outline: {
      lines: outline.lines.map((line) => ({ kind: line.kind, certainty: line.certainty, says: line.says, ...(line.refs[0] ? { path: line.refs[0].path } : {}) })),
      uncompared: open.length - steady,
      untouched: steady,
      parts: outline.parts,
    },
  };
}

/** The commits to replay, newest first: up to `count` on the first-parent line from `HEAD`. */
export async function commitsOf(dir: string, count: number, every: boolean): Promise<{ commit: string; parent: string; subject: string }[]> {
  const out: { commit: string; parent: string; subject: string }[] = [];
  let oid: string | undefined = await git.resolveRef({ fs, dir, ref: 'HEAD' });
  while (oid && out.length < count) {
    let read;
    try {
      read = await git.readCommit({ fs, dir, oid });
    } catch {
      break; // The history this clone holds ends here.
    }
    const parent: string | undefined = read.commit.parent[0];
    const subject = read.commit.message.split('\n', 1)[0] ?? '';
    if (parent && (every || PULL_REQUEST.test(subject))) {
      // A shallow clone names a parent it does not hold.
      const held = await git.readCommit({ fs, dir, oid: parent }).then(
        () => true,
        () => false,
      );
      if (!held) break;
      out.push({ commit: oid, parent, subject });
    }
    oid = parent;
  }
  return out;
}

function flag(argv: readonly string[], name: string): string | undefined {
  const at = argv.indexOf(`--${name}`);
  return at === -1 ? undefined : argv[at + 1];
}

async function main(argv: readonly string[]): Promise<number> {
  const repo = flag(argv, 'repo');
  if (!repo) {
    console.error('Name the clone to replay: --repo <folder>.');
    return 2;
  }
  const dir = resolve(repo);
  const count = Number(flag(argv, 'count') ?? 40);
  if (!Number.isInteger(count) || count < 1 || count > 2000) {
    console.error('--count takes a whole number from 1 to 2000.');
    return 2;
  }
  const name = flag(argv, 'name') ?? dir.slice(dir.lastIndexOf('/') + 1);
  const verbose = argv.includes('--verbose');
  // No browser here, so text is measured from a fixed table, as the command-line tool measures it.
  setMeasurer(new StaticTextMeasurer());
  const commits = await commitsOf(dir, count, argv.includes('--every'));
  const replayed: ReplayedCommit[] = [];
  for (const { commit, parent, subject } of commits) {
    const one = await replayCommit(dir, commit, parent, subject, name);
    replayed.push(one);
    const listed = one.drawn.records.filter((record) => !record.untouched);
    const said = `${one.records.length} read differently, ${listed.length} for the diagram, ${one.outline.lines.length} with none`;
    console.log(`${commit.slice(0, 10)}  ${String(one.ms.read + one.ms.drift).padStart(6)} ms  ${said.padEnd(58)} ${subject.slice(0, 90)}`);
    if (verbose) for (const record of one.records) console.log(`    ${record.standing.padEnd(12)} ${record.what} ${record.kind}: ${record.says}${record.path ? `  ${record.path}${record.line ? `:${record.line}` : ''}` : ''}${record.reader ? '  (reader changed)' : ''}${record.why ? `  [${record.why}]` : ''}`);
    for (const record of listed) console.log(`    ${record.certainty.padEnd(10)} ${record.says}${record.path ? `  ${record.path}` : ''}`);
    for (const line of one.outline.lines) console.log(`    no diagram ${line.certainty === 'potential' ? '(potential) ' : ''}${line.says}${line.path ? `  ${line.path}` : ''}`);
    if (one.outline.uncompared > 0) console.log(`    no diagram ${one.outline.uncompared} could not be compared`);
  }
  const records = replayed.flatMap((one) => one.records);
  const by = (standing: ReplayRecord['standing']) => records.filter((record) => record.standing === standing).length;
  const drawn = replayed.flatMap((one) => one.drawn.records).filter((record) => !record.untouched);
  const sure = (certainty: string) => drawn.filter((record) => record.certainty === certainty).length;
  const times = replayed.map((one) => one.ms.read + one.ms.drift).sort((a, b) => a - b);
  console.log(`\n${replayed.length} replayed.`);
  console.log(`Read differently: ${replayed.filter((one) => one.records.length === 0).length} silent; ${by('new')} new, ${by('gone')} no longer found, ${by('changed')} changed, ${by('inconclusive')} not compared.`);
  console.log(`For the diagram:  ${replayed.filter((one) => one.drawn.records.every((record) => record.untouched)).length} silent; ${sure('confirmed')} to review, ${sure('potential')} to look at, ${sure('unknown')} could not be compared.`);
  const bare = replayed.map((one) => one.outline);
  console.log(`With no diagram:  ${bare.filter((one) => one.lines.length === 0 && one.uncompared === 0).length} silent; ${bare.reduce((sum, one) => sum + one.lines.length, 0)} lines, ${bare.filter((one) => one.uncompared > 0).length} with something not compared.`);
  if (times.length > 0) console.log(`Both reads and the comparison: median ${times[Math.floor(times.length / 2)]} ms, slowest ${times[times.length - 1]} ms.`);
  const output = flag(argv, 'output');
  if (output) fs.writeFileSync(output, `${JSON.stringify({ schema: REPLAY_SCHEMA, source: name, commits: replayed }, null, 2)}\n`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.dirname, 'source-replay.ts')) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 3;
    },
  );
}
