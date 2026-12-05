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
 * It changes no diagram and writes nothing but the report. A record is something to read, never a
 * failure: this exits 0 whatever it found.
 *
 * The report is Markdown meant for a job summary or a comment, so every name in it is escaped
 * (`review.ts`'s `md`): a label or a path from a fork is someone else's text.
 */

import { createHash } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { discover, DiscoveryError, PROVIDERS, REPO_LIMITS, type Snapshot } from '../src/discovery';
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
 */
async function tokensFor(before: RevisionReader, baseline: Snapshot, now: RepoReader, root: string, listedNow: readonly string[]): Promise<{ before: [string, string][]; now: [string, string][] }> {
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
      let size: number;
      try {
        size = lstatSync(join(root, ...path.split('/'))).size;
      } catch {
        continue;
      }
      if (!sizes.has(size)) continue;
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
  const readings = new Map<string, Promise<{ baseline: Snapshot; current: Snapshot; files: { before: [string, string][]; now: [string, string][] } }>>();
  const readingFor = (source: DocumentSource) => {
    const key = `${source.id}\u0000${source.name}`;
    let held = readings.get(key);
    if (!held) {
      held = (async () => {
        const about = { source: { id: source.id, name: source.name }, scope, providers: PROVIDERS };
        const baseline = await discover(before, { ...about, revision: { commit } });
        const current = await discover(now, { ...about, previous: baseline });
        return { baseline, current, files: await tokensFor(before, baseline, now, dir, listing.paths) };
      })();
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
    let reading: Awaited<ReturnType<typeof readingFor>>;
    try {
      reading = await readingFor(source);
    } catch (error) {
      if (error instanceof DiscoveryError) throw new ReviewError(error.message);
      throw error;
    }
    const drift = driftOf({
      file: parsed.document,
      source: source.id,
      standing: 'same',
      current: reading.current,
      currentFiles: reading.files.now,
      baseline: { snapshot: reading.baseline, files: reading.files.before },
    });
    diagrams.push({ path, status: 'compared', source: { id: source.id, name: source.name }, drift, baseComplete: reading.baseline.listing.complete });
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

/** Where a record was read: its first place, and how many more. */
function where(record: ChangeRecord): string {
  const [first, ...rest] = record.refs;
  if (!first) return '';
  return ` — ${code(first.path)}${rest.length > 0 ? ` and ${rest.length} more` : ''}`;
}

/** What was left quiet, in sentences: said so a reader knows it was read, never as something to do. */
function quietLines(drift: Drift): string[] {
  const out: string[] = [];
  const quiet = drift.quiet;
  if (quiet.relocated.length > 0) out.push(`${plural(quiet.relocated.length, 'reference')} moved with what ${quiet.relocated.length === 1 ? 'it cites' : 'they cite'} and still ${quiet.relocated.length === 1 ? 'resolves' : 'resolve'}.`);
  if (quiet.kept > 0) out.push(`${plural(quiet.kept, 'difference')} on something kept as drawn.`);
  if (quiet.leftOut > 0) out.push(`${quiet.leftOut} new in the source and left out of this diagram.`);
  if (quiet.planned > 0) out.push(`${quiet.planned} about something drawn as proposed.`);
  const unrelated = quiet.unrelated.facts + quiet.unrelated.links;
  if (unrelated > 0) out.push(`${unrelated} new in the source with no connection to what this diagram draws.`);
  return out;
}

export function changesMarkdown(result: Changes): string {
  const lines = ['## Source changes', ''];
  const compared = result.diagrams.filter((diagram) => diagram.status === 'compared');
  const partial = result.incomplete ? 'The folder has more files than are listed, so a diagram or a source file may be missing here.' : undefined;
  const footer = `Compared with ${code(result.base, 80)} (${result.commit.slice(0, 12)})${result.scope ? `, inside ${code(result.scope, 200)}` : ''}. Read from source as written; nothing here was measured, and no diagram was changed.`;
  if (result.diagrams.length === 0) {
    lines.push('No diagram here is connected to a source.', ...(partial ? ['', partial] : []), '', footer);
    return `${lines.join('\n')}\n`;
  }
  const list = (records: readonly ChangeRecord[]) => {
    for (const record of records.slice(0, MAX_LINES)) lines.push(`- ${md(record.says, 400)}${where(record)}`);
    if (records.length > MAX_LINES) lines.push(`- …and ${records.length - MAX_LINES} more`);
  };
  for (const diagram of result.diagrams) {
    if (diagram.status === 'unconnected') continue;
    lines.push(`### ${md(diagram.path)}${diagram.source ? ` — ${md(diagram.source.name, 120)}` : ''}`, '');
    if (diagram.status !== 'compared' || !diagram.drift) {
      lines.push(`Not compared: ${md(diagram.problem ?? 'it could not be read', 400)}.`, '');
      continue;
    }
    const drift = diagram.drift;
    const certain = drift.records.filter((record) => record.certainty === 'confirmed');
    const potential = drift.records.filter((record) => record.certainty === 'potential');
    const unknown = drift.records.filter((record) => record.certainty === 'unknown');
    if (drift.records.length === 0) lines.push('Nothing this diagram draws reads differently.', '');
    if (certain.length > 0) {
      lines.push(`**To review** (${certain.length})`, '');
      list(certain);
      lines.push('');
    }
    if (potential.length > 0) {
      lines.push(`**To look at one at a time** (${potential.length})`, '');
      list(potential);
      lines.push('');
    }
    if (unknown.length > 0) {
      lines.push(`**Could not be compared** (${unknown.length})`, '');
      list(unknown);
      lines.push('');
    }
    const quiet = quietLines(drift);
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
