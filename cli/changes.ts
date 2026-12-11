/**
 * `draftcanvas changes`: what a change to the source means for the diagrams connected to it, for a
 * pull request.
 *
 * It reads the repository twice, as a connected source is read: once at a base revision, straight
 * from the object store (`revision.ts`), and once as it is in the folder. The first stands for what
 * was reviewed, the second for what the source reads as now, and the two are set against each
 * diagram by the comparison the editor runs (`src/living/drift.ts`): the same change records, in
 * the same words. The terminal remembers nothing, so nothing here was put off for later and no
 * reference was resolved before: every record is one to look at.
 *
 * One thing is said differently here than in the editor. Something drawn from a file a reader does
 * not read to its end can never be compared, so the editor lists it every time. A pull request is
 * about what it changed: where that file is the same at the base as in the folder, and everything
 * read from it reads the same, the record is counted among what raised nothing and not listed
 * (`untouched`). It is still said, so an unread file never passes for an all-clear.
 *
 * It changes no diagram and writes nothing but the report. A record is something to read, never a
 * failure: this exits 0 whatever it found.
 *
 * The report is Markdown meant for a job summary or a comment, so every name in it is escaped
 * (`review.ts`'s `md`): a label or a path from a fork is someone else's text.
 */

import { createHash } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { compareSnapshots, discover, DiscoveryError, PROVIDERS, REPO_LIMITS, type Snapshot } from '../src/discovery';
import { LIMITS } from '../src/document/limits';
import type { DocumentSource, DraftDocument } from '../src/document/types';
import { deserializeDocument } from '../src/export/project';
import type { ChangeRecord, Drift } from '../src/living/contract';
import { driftOf } from '../src/living/drift';
import { fileSystemReader, hasSecondName } from './repo';
import { baseOf, md, ReviewError } from './review';
import { revisionReader, type RevisionReader } from './revision';
import type { RepoReader } from '../src/checks/evidence/reader';

/** Diagrams compared in one run; the rest are counted. */
const MAX_DIAGRAMS = 200;
/** Records of each kind listed for one diagram. */
const MAX_LINES = 40;
/** Files hashed to tell one that moved with its bytes; past it, a move is told by its name alone. */
const MAX_HASHED = 2_000;

export const CHANGES_SCHEMA = 'draftcanvas.changes/1';

export interface DiagramChanges {
  path: string;
  status: 'compared' | 'unconnected' | 'unmatched' | 'unreadable';
  /** Why it was not compared, when it was not. */
  problem?: string;
  /** The connected source the folder was read as. */
  source?: { id: string; name: string };
  drift?: Drift;
  /**
   * The ids of records that could not be compared and are no doing of this change: every file each
   * was read from is the same at the base as in the folder, and reads the same. Counted, not listed.
   */
  untouched?: string[];
  /**
   * Whether the base revision was read to its end. When it was not, what it did not read is
   * compared with nothing, so those records say "could not be compared" rather than "new in".
   */
  baseComplete?: boolean;
}

export interface Changes {
  base: string;
  /** The commit `base` resolved to. */
  commit: string;
  scope: string;
  diagrams: DiagramChanges[];
  /** Diagrams left out because there were more than are compared. */
  skipped: number;
  /** The folder has more files than are listed, so a diagram may have been missed. */
  incomplete: boolean;
}

export interface ChangesOptions {
  folder: string;
  base: string;
  /** One diagram, as a path inside the folder; every diagram in the folder without it. */
  diagram?: string;
  /** Which of a diagram's connected sources the folder is: an id or a name. */
  source?: string;
  scope?: string;
}

/** The content of a file as a token: the same for the same bytes, wherever it is. */
const tokenOf = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

/**
 * The tokens that tell a file that moved with its bytes (`drift.ts`'s `exactMoves`), worked out
 * for as few files as can decide it: the files the base reading rests on that the folder no longer
 * lists, and the files listed now that have the size of one of them. Every other file gets no
 * token, which pairs nothing. Nothing is hashed when no file the reading rests on went away.
 * `sizeNow` is the size in bytes of a file listed now, without reading it.
 */
export async function tokensFor(before: RevisionReader, baseline: Snapshot, now: RepoReader, sizeNow: (path: string) => number | undefined | Promise<number | undefined>, listedNow: readonly string[]): Promise<{ before: [string, string][]; now: [string, string][] }> {
  const here = new Set(listedNow);
  const rested = [...new Set(baseline.units.map((unit) => unit.path))].sort();
  const went = rested.filter((path) => !here.has(path));
  const beforeTokens = new Map<string, string>();
  const sizes = new Set<number>();
  if (went.length <= MAX_HASHED) {
    for (const path of went) {
      const read = await before.read(path);
      if (read.status !== 'ok') continue;
      beforeTokens.set(path, tokenOf(read.text));
      sizes.add(Buffer.byteLength(read.text, 'utf8'));
    }
  }
  const nowTokens = new Map<string, string>();
  if (sizes.size > 0) {
    const was = new Set(rested);
    let hashed = 0;
    for (const path of listedNow) {
      if (was.has(path)) continue;
      const size = await sizeNow(path);
      if (size === undefined || !sizes.has(size)) continue;
      if ((hashed += 1) > MAX_HASHED) {
        // Too many to tell apart by content: no file is said to have moved by its bytes.
        nowTokens.clear();
        beforeTokens.clear();
        break;
      }
      const read = await now.read(path);
      if (read.status === 'ok') nowTokens.set(path, tokenOf(read.text));
    }
  }
  return { before: rested.map((path) => [path, beforeTokens.get(path) ?? '']), now: listedNow.map((path) => [path, nowTokens.get(path) ?? '']) };
}

/** One source read twice: at the base revision and as it is now. */
export interface Reading {
  baseline: Snapshot;
  current: Snapshot;
  files: { before: [string, string][]; now: [string, string][] };
  /**
   * Whether `path` says the same at the base as now: the same text, and every fact and link read
   * from it reading the same in both. A file one side could not read is not steady.
   */
  steady(path: string): Promise<boolean>;
}

export interface ReadingOptions {
  source: { id: string; name: string };
  scope: string;
  /** The commit the base is read at. */
  commit: string;
  /** The files listed now, and the size of one without reading it. */
  listedNow: readonly string[];
  sizeNow: (path: string) => number | undefined | Promise<number | undefined>;
}

/** Reads the source at the base (`before`) and as it is (`now`), the later reading handed the earlier. */
export async function readBoth(before: RevisionReader, now: RepoReader, options: ReadingOptions): Promise<Reading> {
  const about = { source: options.source, scope: options.scope, providers: PROVIDERS };
  const baseline = await discover(before, { ...about, revision: { commit: options.commit } });
  const current = await discover(now, { ...about, previous: baseline });
  const files = await tokensFor(before, baseline, now, options.sizeNow, options.listedNow);
  /** Files something was read from differently: a finding only one reading has, or one that reads another way. */
  let differing: Set<string> | undefined;
  const differ = (): Set<string> => {
    if (differing) return differing;
    differing = new Set();
    const comparison = compareSnapshots(baseline, current);
    for (const item of [...comparison.facts, ...comparison.links]) {
      if (item.before && item.after && JSON.stringify(item.before) === JSON.stringify(item.after)) continue;
      for (const ref of [...(item.before?.refs ?? []), ...(item.after?.refs ?? [])]) differing.add(ref.path);
    }
    return differing;
  };
  const asked = new Map<string, Promise<boolean>>();
  const steady = (path: string): Promise<boolean> => {
    let answer = asked.get(path);
    if (!answer) {
      answer = differ().has(path)
        ? Promise.resolve(false)
        : Promise.all([before.read(path), now.read(path)]).then(([was, is]) => was.status === 'ok' && is.status === 'ok' && was.text === is.text);
      asked.set(path, answer);
    }
    return answer;
  };
  return { baseline, current, files, steady };
}

/** The diagram's records against one reading, and which of them this change had no part in. */
export async function driftFor(file: DraftDocument, source: string, reading: Reading): Promise<{ drift: Drift; untouched: string[] }> {
  const drift = driftOf({ file, source, standing: 'same', current: reading.current, currentFiles: reading.files.now, baseline: { snapshot: reading.baseline, files: reading.files.before } });
  const untouched: string[] = [];
  for (const record of drift.records) {
    if (record.certainty !== 'unknown' || record.refs.length === 0) continue;
    const steady = await Promise.all(record.refs.map((ref) => reading.steady(ref.path)));
    if (steady.every(Boolean)) untouched.push(record.id);
  }
  return { drift, untouched };
}

/** The size of a file of the folder at `root`, or `undefined` when it is not there to ask. */
const sizeIn =
  (root: string) =>
  (path: string): number | undefined => {
    try {
      return lstatSync(join(root, ...path.split('/'))).size;
    } catch {
      return undefined;
    }
  };

/** The source of `document` the folder is read as, or why none is. */
function sourceOf(document: DraftDocument, wanted: string | undefined): DocumentSource | { status: 'unconnected' | 'unmatched'; problem: string } {
  const sources = document.sources ?? [];
  if (sources.length === 0) return { status: 'unconnected', problem: 'it lists no connected source' };
  if (wanted === undefined) {
    if (sources.length === 1) return sources[0]!;
    return { status: 'unmatched', problem: `it lists ${sources.length} connected sources: say which one this folder is with --source` };
  }
  const byId = sources.find((source) => source.id === wanted);
  if (byId) return byId;
  const named = sources.filter((source) => source.name === wanted);
  if (named.length === 1) return named[0]!;
  // Two connections are two sources: a name two of them share picks neither.
  if (named.length > 1) return { status: 'unmatched', problem: `${named.length} of its connected sources are called that: use an id` };
  return { status: 'unmatched', problem: 'none of its connected sources has that id or name' };
}

export async function changes(options: ChangesOptions): Promise<Changes> {
  const { dir, commit } = await baseOf(options.folder, options.base);
  const scope = options.scope ?? '';
  const now = fileSystemReader(dir, REPO_LIMITS, 'source');
  const before = revisionReader(dir, commit, REPO_LIMITS, { passOver: (path) => hasSecondName(dir, path) });
  const listing = await now.list();

  // Every diagram in the folder, as a diagram is found by whoever checks one: a file a `.gitignore`
  // hides is still a diagram someone asked about by name.
  let paths: string[];
  if (options.diagram !== undefined) paths = [options.diagram];
  else paths = (await fileSystemReader(dir).list()).paths.filter((path) => path.endsWith('.draftcanvas'));
  const cited = fileSystemReader(dir);

  /** One reading at the base and one of the folder for each source the folder is read as: usually one. */
  const readings = new Map<string, Promise<Reading>>();
  const readingFor = (source: DocumentSource) => {
    const key = `${source.id}\u0000${source.name}`;
    let held = readings.get(key);
    if (!held) {
      held = readBoth(before, now, { source: { id: source.id, name: source.name }, scope, commit, listedNow: listing.paths, sizeNow: sizeIn(dir) });
      readings.set(key, held);
    }
    return held;
  };

  const diagrams: DiagramChanges[] = [];
  for (const path of paths.slice(0, MAX_DIAGRAMS)) {
    const read = await cited.read(path);
    if (read.status !== 'ok') {
      diagrams.push({ path, status: 'unreadable', problem: read.status === 'missing' ? 'it is not in the folder' : read.status === 'too-large' ? 'it is too large to be a diagram' : 'it could not be read' });
      continue;
    }
    if (read.text.length > LIMITS.maxFileBytes) {
      diagrams.push({ path, status: 'unreadable', problem: 'it is too large to be a diagram' });
      continue;
    }
    const parsed = deserializeDocument(read.text);
    if (!parsed.ok) {
      diagrams.push({ path, status: 'unreadable', problem: parsed.error });
      continue;
    }
    const source = sourceOf(parsed.document, options.source);
    if ('status' in source) {
      diagrams.push({ path, ...source });
      continue;
    }
    let reading: Reading;
    try {
      reading = await readingFor(source);
    } catch (error) {
      if (error instanceof DiscoveryError) throw new ReviewError(error.message);
      throw error;
    }
    const { drift, untouched } = await driftFor(parsed.document, source.id, reading);
    diagrams.push({ path, status: 'compared', source: { id: source.id, name: source.name }, drift, ...(untouched.length > 0 ? { untouched } : {}), baseComplete: reading.baseline.listing.complete });
  }
  return { base: options.base, commit, scope, diagrams, skipped: Math.max(0, paths.length - MAX_DIAGRAMS), incomplete: listing.truncated };
}

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/**
 * A path as a code span: one line, of bounded length, with no backtick to end the span early.
 * Nothing inside a code span is read as markup, a link or a mention, so nothing else is escaped:
 * a backslash there would be shown as one.
 */
function code(text: string, max = 300): string {
  // oxlint-disable-next-line no-control-regex -- control characters are removed, not matched for meaning
  const line = text.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/`/g, "'").trim();
  return `\`${line.length > max ? `${line.slice(0, max - 1)}…` : line}\``;
}

/**
 * Where a sentence was read. One record: its first place, and how many more it has. Several records
 * that say the same thing (two readers that each found the new module): the place of each.
 */
function where(records: readonly ChangeRecord[]): string {
  if (records.length === 1) {
    const [first, ...rest] = records[0]!.refs;
    if (!first) return '';
    return ` — ${code(first.path)}${rest.length > 0 ? ` and ${rest.length} more` : ''}`;
  }
  const paths = [...new Set(records.flatMap((record) => (record.refs[0] ? [record.refs[0].path] : [])))];
  if (paths.length === 0) return '';
  return ` — ${paths.slice(0, 3).map((path) => code(path)).join(', ')}${paths.length > 3 ? ` and ${paths.length - 3} more` : ''}`;
}

/** Records as the lines they are said in: one line for each sentence, however many records say it. */
function sentences(records: readonly ChangeRecord[]): ChangeRecord[][] {
  const said = new Map<string, ChangeRecord[]>();
  for (const record of records) said.set(record.says, [...(said.get(record.says) ?? []), record]);
  return [...said.values()];
}

/** What was left quiet, in sentences: said so a reader knows it was read, never as something to do. */
function quietLines(drift: Drift, untouched: number): string[] {
  const out: string[] = [];
  const quiet = drift.quiet;
  if (quiet.relocated.length > 0) out.push(`${plural(quiet.relocated.length, 'reference')} moved with what ${quiet.relocated.length === 1 ? 'it cites' : 'they cite'} and still ${quiet.relocated.length === 1 ? 'resolves' : 'resolve'}.`);
  if (quiet.kept > 0) out.push(`${plural(quiet.kept, 'difference')} on something kept as drawn.`);
  if (quiet.leftOut > 0) out.push(`${quiet.leftOut} new in the source and left out of this diagram.`);
  if (quiet.planned > 0) out.push(`${quiet.planned} about something drawn as proposed.`);
  const unrelated = quiet.unrelated.facts + quiet.unrelated.links;
  if (unrelated > 0) out.push(`${unrelated} new in the source with no connection to what this diagram draws.`);
  // Said, never dropped: a file that is not read to its end is not an all-clear, even when nothing in it changed.
  if (untouched > 0) out.push(`${untouched} drawn from a file that is not read to its end, and the same as at the base: not compared.`);
  return out;
}

/** The records of a compared diagram that are listed, by how sure each is: all but the ones this change had no part in. */
function listedOf(diagram: DiagramChanges): { certain: ChangeRecord[]; potential: ChangeRecord[]; unknown: ChangeRecord[]; untouched: number } {
  const untouched = new Set(diagram.untouched ?? []);
  const records = (diagram.drift?.records ?? []).filter((record) => !untouched.has(record.id));
  return {
    certain: records.filter((record) => record.certainty === 'confirmed'),
    potential: records.filter((record) => record.certainty === 'potential'),
    unknown: records.filter((record) => record.certainty === 'unknown'),
    untouched: untouched.size,
  };
}

/**
 * Whether the whole report comes to "nothing to look at": every diagram was compared or lists no
 * source, both readings went to their end, and no record is listed.
 */
function nothingToSay(result: Changes): boolean {
  if (result.incomplete || result.skipped > 0) return false;
  return result.diagrams.every((diagram) => {
    if (diagram.status === 'unconnected') return true;
    if (diagram.status !== 'compared' || !diagram.drift) return false;
    const listed = listedOf(diagram);
    return listed.certain.length + listed.potential.length + listed.unknown.length === 0 && diagram.drift.notes.length === 0 && diagram.drift.current.complete && diagram.baseComplete !== false;
  });
}

export interface MarkdownOptions {
  /** One line in place of the report when nothing in it is to be looked at: for a job summary other reports share. */
  brief?: boolean;
}

export function changesMarkdown(result: Changes, options: MarkdownOptions = {}): string {
  const compared = result.diagrams.filter((diagram) => diagram.status === 'compared');
  const against = `${code(result.base, 80)} (${result.commit.slice(0, 12)})${result.scope ? `, inside ${code(result.scope, 200)}` : ''}`;
  if (options.brief && nothingToSay(result)) {
    if (compared.length === 0) return `**Source changes:** no diagram here is connected to a source, so nothing was compared with ${against}.\n`;
    return `**Source changes:** nothing ${compared.length === 1 ? 'the connected diagram draws' : `the ${compared.length} connected diagrams draw`} reads differently from ${against}.\n`;
  }
  const lines = ['## Source changes', ''];
  const partial = result.incomplete ? 'The folder has more files than are listed, so a diagram or a source file may be missing here.' : undefined;
  const footer = `Compared with ${against}. Read from source as written; nothing here was measured, and no diagram was changed.`;
  if (result.diagrams.length === 0) {
    lines.push('No diagram here is connected to a source.', ...(partial ? ['', partial] : []), '', footer);
    return `${lines.join('\n')}\n`;
  }
  /** One heading and its lines; the count is of lines, since records that say one thing are said once. */
  const list = (heading: string, records: readonly ChangeRecord[]) => {
    if (records.length === 0) return;
    const said = sentences(records);
    lines.push(`**${heading}** (${said.length})`, '');
    for (const group of said.slice(0, MAX_LINES)) lines.push(`- ${md(group[0]!.says, 400)}${where(group)}`);
    if (said.length > MAX_LINES) lines.push(`- …and ${said.length - MAX_LINES} more`);
    lines.push('');
  };
  for (const diagram of result.diagrams) {
    if (diagram.status === 'unconnected') continue;
    lines.push(`### ${md(diagram.path)}${diagram.source ? ` — ${md(diagram.source.name, 120)}` : ''}`, '');
    if (diagram.status !== 'compared' || !diagram.drift) {
      lines.push(`Not compared: ${md(diagram.problem ?? 'it could not be read', 400)}.`, '');
      continue;
    }
    const drift = diagram.drift;
    const { certain, potential, unknown, untouched } = listedOf(diagram);
    if (certain.length + potential.length + unknown.length === 0) lines.push('Nothing this diagram draws reads differently.', '');
    list('To review', certain);
    list('To look at one at a time', potential);
    list('Could not be compared', unknown);
    const quiet = quietLines(drift, untouched);
    if (quiet.length > 0) {
      lines.push('**Read, and raising nothing**', '');
      for (const line of quiet) lines.push(`- ${line}`);
      lines.push('');
    }
    for (const note of drift.notes) lines.push(md(note, 400), '');
    if (!drift.current.complete) lines.push('The folder was not read to its end: nothing unread is said to be gone.', '');
    if (diagram.baseComplete === false) lines.push(`${md(result.base, 120)} was not read to its end: what it did not read is compared with nothing.`, '');
  }
  const unconnected = result.diagrams.filter((diagram) => diagram.status === 'unconnected').length;
  if (compared.length === 0 && unconnected === result.diagrams.length) lines.push('No diagram here is connected to a source.', '');
  else if (unconnected > 0) lines.push(`${plural(unconnected, 'diagram')} ${unconnected === 1 ? 'lists' : 'list'} no connected source.`, '');
  if (result.skipped) lines.push(`${result.skipped} more diagram${result.skipped === 1 ? ' was' : 's were'} not compared.`, '');
  if (partial) lines.push(partial, '');
  lines.push(footer);
  return `${lines.join('\n')}\n`;
}
