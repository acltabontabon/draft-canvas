/**
 * The headless commands. Each takes parsed arguments and returns what to print and the exit code,
 * so a test calls the same function the terminal does.
 *
 * Exit codes are part of the interface:
 *
 * - `0`: it ran, and nothing was found at or above the threshold.
 * - `1`: it ran, and findings reached the threshold (`check`).
 * - `2`: the input was wrong: an unknown option, a file that is not a diagram.
 * - `3`: it could not finish: a folder that can't be read, an output that can't be written.
 *
 * No command changes a diagram. `render`, `review`, `changes` and `discover` write only the output file they are given.
 */

import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { checkDiagram, builtinFindings, countBySeverity, impactOf, parseConfig, proposedLines, proposedSection, reaches, sortFindings, SEVERITIES, type CheckConfig, type CheckReport, type Finding, type ProposedSection, type RepoReader, type Severity } from '../src/checks';
import { viewOf } from '../src/depth/tree';
import { candidatesAcross, candidateWords, keyWords } from '../src/discovery/across';
import { compareSnapshots, comparisonText, discover as runDiscovery, DiscoveryError, DISCOVERY_LIMITS, normalizeScope, parseSnapshot, PROVIDERS, REPO_LIMITS, shortHash, snapshotText, type Snapshot } from '../src/discovery';
import { LIMITS } from '../src/document/limits';
import { CURRENT_VERSION, type DraftDocument } from '../src/document/types';
import { realRepairs } from '../src/document/validate';
import { describe } from '../src/evolution/summary';
import { isEmptyDiff, semanticDiff } from '../src/evolution/diff';
import { deserializeDocument } from '../src/export/project';
import { architectureChangesOf, connectionCount, drawingsOf, labelOf, modelOf, partOf, type ArchModel, type Entity } from '../src/model';
import { renderDocumentSvg } from '../src/render/svg/document';
import { changes as changesOf, changesMarkdown, CHANGES_SCHEMA } from './changes';
import { excluding, fileSystemReader, pathInside, RepoError } from './repo';
import { review as reviewRepo, reviewMarkdown, ReviewError } from './review';

export const EXIT = { ok: 0, findings: 1, usage: 2, failed: 3 } as const;

export interface Outcome {
  code: number;
  stdout: string;
  stderr: string;
}

export interface Args {
  positional: string[];
  flags: Record<string, string | true>;
}

class UsageError extends Error {}
class Failure extends Error {}

const out = (stdout: string, code: number = EXIT.ok): Outcome => ({ code, stdout: stdout.endsWith('\n') ? stdout : `${stdout}\n`, stderr: '' });

/** Runs one command, turning what goes wrong into the documented exit codes. */
export async function run(command: string, args: Args, version: string): Promise<Outcome> {
  try {
    switch (command) {
      case 'inspect':
        return inspect(args, version);
      case 'check':
        return await check(args, version);
      case 'diff':
        return diff(args, version);
      case 'impact':
        return impact(args, version);
      case 'review':
        return await review(args, version);
      case 'changes':
        return await changes(args, version);
      case 'render':
        return render(args);
      case 'discover':
        return await discoverCommand(args, version);
      default:
        throw new UsageError(`Unknown command "${command}". Try: inspect, check, impact, diff, review, changes, render, discover.`);
    }
  } catch (error) {
    if (error instanceof UsageError) return { code: EXIT.usage, stdout: '', stderr: `${error.message}\n` };
    if (error instanceof Failure || error instanceof RepoError || error instanceof ReviewError) return { code: EXIT.failed, stdout: '', stderr: `${error.message}\n` };
    return { code: EXIT.failed, stdout: '', stderr: `draftcanvas could not finish: ${error instanceof Error ? error.message : String(error)}\n` };
  }
}

interface Loaded {
  path: string;
  document: DraftDocument;
  /** What had to be put right to open it. An older format brought up to date is not one. */
  repairs: string[];
}

function load(path: string | undefined, what = 'a diagram'): Loaded {
  if (!path) throw new UsageError(`Name ${what}: a .draftcanvas file.`);
  const text = regularFile(path, LIMITS.maxFileBytes, 'a diagram');
  const parsed = deserializeDocument(text);
  if (!parsed.ok) throw new UsageError(`${printable(path)}: ${parsed.error}`);
  return { path, document: parsed.document, repairs: realRepairs(parsed.repairs) };
}

/**
 * The text of a file named on the command line. Only a regular file is opened: a pipe, a device or
 * a folder would be read until it ended, and some never do. Its size is known before it is read.
 */
function regularFile(path: string, max: number, what: string): string {
  try {
    const info = statSync(path);
    if (!info.isFile()) throw new UsageError(`${printable(path)} is not a file.`);
    if (info.size > max) throw new UsageError(`${printable(path)} is too large to be ${what}.`);
    return readFileSync(path, 'utf8');
  } catch (error) {
    if (error instanceof UsageError) throw error;
    throw new UsageError(`${printable(path)} could not be read.`);
  }
}

function only(args: Args, allowed: readonly string[]): void {
  for (const flag of Object.keys(args.flags)) if (!allowed.includes(flag)) throw new UsageError(`Unknown option --${flag}.`);
}

function text(args: Args, flag: string): string | undefined {
  const value = args.flags[flag];
  if (value === true) throw new UsageError(`--${flag} needs a value.`);
  return value;
}

function write(args: Args, input: string, content: string): Outcome {
  const target = text(args, 'output');
  if (!target) return out(content);
  if (input && resolve(target) === resolve(input)) throw new UsageError('The output would overwrite the diagram.');
  if (target.endsWith('.draftcanvas')) throw new UsageError('The output would be written as a diagram. Give it another name.');
  try {
    writeFileSync(target, content);
  } catch {
    throw new Failure(`${target} could not be written.`);
  }
  return { code: EXIT.ok, stdout: '', stderr: '' };
}

/**
 * How a command reads the diagram: what exists, or with `--with-proposed` the design as it would be,
 * proposed parts and relations included.
 */
function reading(args: Args): { proposed: boolean } {
  return { proposed: args.flags['with-proposed'] === true };
}

/** The `proposed` field of a report, added only when the diagram proposes something. */
function proposedField(section: ProposedSection | undefined): { proposed: ProposedSection } | Record<string, never> {
  return section ? { proposed: section } : {};
}

function repairFindings(repairs: readonly string[]): Finding[] {
  if (repairs.length === 0) return [];
  return [
    {
      id: 'file-repaired',
      rule: 'file/repaired',
      class: 'advisory',
      severity: 'warning',
      subjects: [],
      message: `The file needed ${repairs.length} repair${repairs.length === 1 ? '' : 's'} to open: ${repairs.slice(0, 3).join(' ')}${repairs.length > 3 ? ' …' : ''}`,
    },
  ];
}

// --- inspect ---------------------------------------------------------------------------------

/**
 * How many connections the relations draw (`connectionCount`), when that is not plain from the
 * relations: a part drawn in more than one view has a relation for each connector drawn, so the
 * same dependency is listed once for each view it is drawn in. Absent when every part is drawn once.
 */
function connectionsField(model: ArchModel): { connections: number } | Record<string, never> {
  return model.aliases.size > 0 ? { connections: connectionCount(model) } : {};
}

function modelJson(model: ArchModel) {
  return {
    views: model.rooms.map((room) => ({ path: room.path, level: room.level ?? null, parts: room.entities.length, boundaries: room.boundaries.length, relations: room.relations.length })),
    parts: [...model.entities.values()],
    boundaries: [...model.boundaries.values()],
    relations: model.relations,
    ...connectionsField(model),
    unread: model.unread,
  };
}

/** Where a view is, as a sentence says it: "in the top view", or "inside" the shape that owns it. */
function whereOf(model: ArchModel, path: readonly string[]): string {
  if (path.length === 0) return 'in the top view';
  const owner = partOf(model, path[path.length - 1]!);
  return `inside ${owner ? labelOf(owner) : path.join('/')}`;
}

function samePath(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

/** The other views a part is drawn in, for a part drawn in more than one. */
function alsoDrawn(model: ArchModel, part: Entity, path: readonly string[]): string[] {
  return drawingsOf(part)
    .filter((drawing) => !samePath(drawing.room, path))
    .map((drawing) => whereOf(model, drawing.room));
}

function inspect(args: Args, version: string): Outcome {
  only(args, ['json', 'with-proposed']);
  const { path, document } = load(args.positional[0]);
  const read = reading(args);
  const model = modelOf(document, read);
  const proposed = proposedSection(document, read);
  if (args.flags.json) {
    return out(JSON.stringify({ schema: 'draftcanvas.inspect/1', tool: { name: 'draftcanvas', version }, diagram: { path, title: document.metadata.title, format: CURRENT_VERSION }, ...modelJson(model), ...proposedField(proposed) }, null, 2));
  }
  const connections = connectionsField(model).connections;
  const lines = [
    `${document.metadata.title} — ${path}`,
    `${plural(model.rooms.length, 'view')} · ${plural(model.entities.size, 'part')} · ${plural(model.boundaries.size, 'boundary', 'boundaries')} · ${plural(model.relations.length, 'relation')}${connections === undefined ? '' : ` · ${plural(connections, 'connection')}`}`,
    '',
  ];
  for (const room of model.rooms) {
    const owner = room.path.length ? partOf(model, room.path[room.path.length - 1]!) : undefined;
    lines.push(`${room.path.length ? `Inside ${owner ? labelOf(owner) : room.path.join('/')}` : 'Top view'}${room.level ? ` (${room.level})` : ''}`);
    for (const id of room.entities) {
      const part = model.entities.get(id)!;
      // A part drawn in several views is described once, where its stand-in is, and named in the others.
      if (part.appearances && !samePath(part.room, room.path)) {
        lines.push(`  ${labelOf(part)}  (the same part as the one ${whereOf(model, part.room)})`);
        continue;
      }
      const role = part.c4 && part.c4.role !== 'unspecified' ? `, ${part.c4.role}` : '';
      const elsewhere = part.appearances ? alsoDrawn(model, part, room.path) : [];
      lines.push(`  ${labelOf(part)}  [${part.category}${role}]${part.technology ? `  ${part.technology}` : ''}${elsewhere.length ? `  (also drawn ${elsewhere.join(', ')})` : ''}${part.proposed ? '  (proposed)' : ''}`);
    }
    for (const relation of model.relations) {
      if (!room.relations.includes(relation.id)) continue;
      const end = (id: string) => {
        const part = model.entities.get(id) ?? model.boundaries.get(id);
        return part ? labelOf(part) : id;
      };
      lines.push(`  ${end(relation.from)} ${relation.directed ? '→' : '—'} ${end(relation.to)}${relation.semantic ? `  ${relation.semantic}` : ''}${relation.async ? ' (async)' : ''}${relation.proposed ? ' (proposed)' : ''}`);
    }
    lines.push('');
  }
  if (model.unread.length) lines.push(`${plural(model.unread.length, 'connector')} not read as a relation.`);
  if (proposed && !proposed.included) lines.push(...(model.unread.length ? [''] : []), ...proposedLines(proposed));
  return out(lines.join('\n').trimEnd());
}

// --- check -----------------------------------------------------------------------------------

/** The rule file: the one `--config` names, else `draftcanvas.json` at the top of `--repo`, else none. */
async function configFor(args: Args, repo: RepoReader | undefined): Promise<{ config?: CheckConfig; from?: string }> {
  const named = text(args, 'config');
  let source: string | undefined;
  let from: string | undefined;
  if (named) {
    source = regularFile(named, 1024 * 1024, 'a rule file');
    from = named;
  } else if (repo) {
    const read = await repo.read('draftcanvas.json');
    if (read.status === 'ok') {
      source = read.text;
      from = 'draftcanvas.json';
    } else if (read.status !== 'missing') {
      throw new UsageError('draftcanvas.json in the repository could not be read as a rule file.');
    }
  }
  if (source === undefined) return {};
  let raw: unknown;
  try {
    raw = JSON.parse(source);
  } catch {
    throw new UsageError(`${from} is not valid JSON.`);
  }
  const parsed = parseConfig(raw);
  if (!parsed.ok) throw new UsageError(`${from} is not a valid rule file:\n${parsed.errors.slice(0, 20).map((line) => `  ${line}`).join('\n')}`);
  return { config: parsed.config, from };
}

/**
 * The connected source `--source` names: by its id, or by its name when exactly one source of the
 * diagram is called that. Two connections are two sources, so a name two of them share picks neither.
 */
function sourceFor(document: DraftDocument, wanted: string): string {
  const sources = document.sources ?? [];
  if (sources.some((source) => source.id === wanted)) return wanted;
  const named = sources.filter((source) => source.name === wanted);
  if (named.length === 1) return named[0]!.id;
  if (named.length > 1) throw new UsageError(`${named.length} connected sources are called "${printable(wanted)}". Use an id: ${named.map((source) => printable(source.id)).join(', ')}.`);
  const listed = sources.length ? ` This diagram lists: ${sources.map((source) => `${printable(source.name)} (${printable(source.id)})`).join(', ')}.` : ' This diagram lists none.';
  throw new UsageError(`No connected source has the id or the name "${printable(wanted)}".${listed}`);
}

async function check(args: Args, version: string): Promise<Outcome> {
  only(args, ['json', 'repo', 'fail-on', 'config', 'today', 'source', 'with-proposed']);
  const threshold = text(args, 'fail-on') ?? 'error';
  if (threshold !== 'never' && !(SEVERITIES as readonly string[]).includes(threshold)) throw new UsageError('--fail-on takes error, warning, info or never.');
  const { path, document, repairs } = load(args.positional[0]);
  const folder = text(args, 'repo');
  const wanted = text(args, 'source');
  if (wanted !== undefined && !folder) throw new UsageError('--source says which source the folder is: name the folder with --repo.');
  const source = wanted === undefined ? undefined : sourceFor(document, wanted);
  const repo = folder ? fileSystemReader(folder) : undefined;
  const { config, from } = await configFor(args, repo);
  // The day decides which waivers have expired. `--today` pins it, so a report can be reproduced.
  const today = text(args, 'today') ?? new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) throw new UsageError('--today takes a date as YYYY-MM-DD.');
  const report = await checkDiagram(document, { ...(repo ? { repo } : {}), ...(source ? { source } : {}), ...(config ? { config } : {}), today, ...reading(args) });
  const findings = sortFindings([...repairFindings(repairs), ...report.findings]);
  const counts = countBySeverity(findings);
  const failed = threshold !== 'never' && reaches(findings, threshold as Severity);
  // A check that could not read what it was asked to has not passed, whatever the threshold.
  const broken = findings.some((entry) => entry.rule === 'evidence/reader-failed');
  const code = broken ? EXIT.failed : failed ? EXIT.findings : EXIT.ok;

  if (args.flags.json) {
    return out(JSON.stringify({ schema: 'draftcanvas.check/1', tool: { name: 'draftcanvas', version }, diagram: { path, title: document.metadata.title, format: CURRENT_VERSION }, ...(from ? { rules: from } : {}), checked: report.checked, counts, findings, waived: report.waived, ...proposedField(report.proposed) }, null, 2), code);
  }
  return out(checkText(document, path, { ...report, findings, counts }, !!folder), code);
}

function checkText(document: DraftDocument, path: string, report: CheckReport, withRepo: boolean): string {
  const { checked } = report;
  const cited = modelOf(document, { proposed: report.proposed?.included === true });
  const anyEvidence = [...cited.entities.values()].some((part) => part.evidence.length) || cited.relations.some((relation) => relation.evidence.length);
  const lines = [`${document.metadata.title} — ${path}`];
  lines.push(
    `${plural(checked.views, 'view')} · ${plural(checked.parts, 'part')} · ${plural(checked.relations, 'relation')}` +
      (checked.connections !== undefined ? ` · ${plural(checked.connections, 'connection')}` : '') +
      (checked.evidence ? ` · ${plural(checked.evidence.cited + (checked.evidence.notChecked ?? 0), 'evidence entry', 'evidence entries')}, ${checked.evidence.intact} intact${checked.evidence.notChecked ? `, ${checked.evidence.notChecked} not checked` : ''}` : '') +
      (checked.rules !== undefined ? ` · ${plural(checked.rules, 'rule')}` : ''),
  );
  if (!withRepo && anyEvidence) lines.push('Evidence was not checked: name the repository with --repo.');
  lines.push('');
  for (const entry of report.findings) {
    lines.push(`${entry.severity.padEnd(7)} ${entry.rule}`);
    lines.push(`        ${entry.message}`);
    if (entry.scope) lines.push(`        ${entry.scope}`);
  }
  if (report.findings.length) lines.push('');
  const { error, warning, info } = report.counts;
  lines.push(report.findings.length === 0 ? 'Nothing found.' : `${plural(error, 'error')}, ${plural(warning, 'warning')}, ${plural(info, 'note')}.`);
  if (report.waived.length) lines.push(`${plural(report.waived.length, 'finding')} waived: ${report.waived.map((entry) => entry.id).join(', ')}.`);
  if (report.proposed) lines.push('', ...proposedLines(report.proposed));
  return lines.join('\n');
}

// --- diff ------------------------------------------------------------------------------------

function diff(args: Args, version: string): Outcome {
  only(args, ['json', 'with-proposed']);
  const before = load(args.positional[0], 'the earlier diagram');
  const after = load(args.positional[1], 'the later diagram');
  const changes = semanticDiff(before.document, after.document);
  const description = describe(changes);
  // What exists, before and after, unless the design as it would be is asked for.
  const read = reading(args);
  const architecture = architectureChangesOf(before.document, after.document, read);
  const was = new Map(builtinFindings(before.document, undefined, read).map((entry) => [entry.id, entry]));
  const now = new Map(builtinFindings(after.document, undefined, read).map((entry) => [entry.id, entry]));
  const proposed = proposedSection(after.document, read);
  const introduced = sortFindings([...now.values()].filter((entry) => !was.has(entry.id)));
  const resolved = sortFindings([...was.values()].filter((entry) => !now.has(entry.id)));

  if (args.flags.json) {
    return out(
      JSON.stringify(
        {
          schema: 'draftcanvas.diff/1',
          tool: { name: 'draftcanvas', version },
          before: { path: before.path, title: before.document.metadata.title },
          after: { path: after.path, title: after.document.metadata.title },
          summary: isEmptyDiff(changes) ? 'No changes.' : description.summary,
          architecture,
          categories: changes.categories,
          elements: changes.elements,
          file: changes.file,
          findings: { introduced, resolved },
          ...proposedField(proposed),
        },
        null,
        2,
      ),
    );
  }
  // An unchanged diagram has a summary too (it is worded for a history entry); say the plain thing.
  const lines = isEmptyDiff(changes) ? ['No changes.'] : [description.summary, ...description.body.map((line) => `  ${line}`)];
  if (!isEmptyDiff(changes)) {
    lines.push('', 'Architecture');
    if (architecture.length) lines.push(...architecture.map((change) => `  ${change.text}`));
    else lines.push('  No change to the architecture: layout, style or annotation only.');
  }
  if (introduced.length) lines.push('', 'New findings', ...introduced.map((entry) => `  ${entry.severity.padEnd(7)} ${entry.message}`));
  if (resolved.length) lines.push('', 'No longer found', ...resolved.map((entry) => `  ${entry.message}`));
  if (proposed) lines.push('', ...proposedLines(proposed));
  return out(lines.join('\n'));
}

// --- impact ----------------------------------------------------------------------------------

/**
 * The part `wanted` names: by id, or by its label when exactly one part carries it. An id is a
 * shape's, any drawing of the part, or what the part is known by; a part drawn in several views
 * is one part, so its label names it however often it is drawn.
 */
function partFor(model: ArchModel, wanted: string | undefined): string {
  if (!wanted) throw new UsageError('Name the part: its id, or its label in quotes.');
  if (partOf(model, wanted) || model.boundaries.has(wanted)) return wanted;
  const all = [...model.entities.values(), ...model.boundaries.values()];
  const plain = (name: string) => name.trim().toLowerCase();
  const named = all.filter((part) => part.name && plain(part.name) === plain(wanted));
  if (named.length === 1) return named[0]!.id;
  if (named.length > 1) throw new UsageError(`${named.length} parts are called "${wanted}". Use an id: ${named.map((part) => part.id).join(', ')}.`);
  throw new UsageError(`No part has the id or the label "${wanted}". See inspect for what the diagram holds.`);
}

function impact(args: Args, version: string): Outcome {
  only(args, ['json', 'with-proposed']);
  const { path, document } = load(args.positional[0]);
  const read = reading(args);
  const model = modelOf(document, read);
  const wanted = args.positional[1];
  // A part only proposed is not there to ask about in what exists: say how to read it.
  if (!read.proposed && wanted && !partOf(model, wanted) && !model.boundaries.has(wanted)) {
    const whole = modelOf(document, { proposed: true });
    const plain = (name: string) => name.trim().toLowerCase();
    if (partOf(whole, wanted)?.proposed || [...whole.entities.values()].some((part) => part.proposed && part.name && plain(part.name) === plain(wanted))) {
      throw new UsageError(`"${wanted}" is proposed, not part of what exists. Add --with-proposed to read the design with it.`);
    }
  }
  const report = impactOf(document, partFor(model, wanted), model, read)!;
  if (args.flags.json) {
    return out(JSON.stringify({ schema: 'draftcanvas.impact/1', tool: { name: 'draftcanvas', version }, diagram: { path, title: document.metadata.title, format: CURRENT_VERSION }, ...report, ...proposedField(proposedSection(document, read)) }, null, 2));
  }
  // An id here is what a part is known by, a boundary, or the shape that owns a view.
  const name = (id: string) => {
    const part = partOf(model, id) ?? model.boundaries.get(id);
    return part ? labelOf(part) : id;
  };
  const listed = (ids: readonly string[], total = ids.length) => (ids.length ? `${ids.slice(0, 12).map(name).join(', ')}${total > 12 ? ` and ${total - 12} more` : ''}` : 'nothing');
  const lines = [`${report.name} — ${report.kind === 'boundary' ? 'boundary' : 'part'} in ${document.metadata.title}`, report.basis, ''];
  if (report.appearances) lines.push(`Drawn:       ${report.appearances.map((drawing) => whereOf(model, drawing.room)).join(', ')}`);
  if (report.inside.length) lines.push(`Inside:      ${listed(report.inside)}`);
  if (report.contains.length) lines.push(`Contains:    ${listed(report.contains)}`);
  lines.push(`Reaches:     ${listed(report.downstream.ids, report.downstream.total)}${report.downstream.truncated ? ' (and possibly more)' : ''}`);
  lines.push(`Reached by:  ${listed(report.upstream.ids, report.upstream.total)}${report.upstream.truncated ? ' (and possibly more)' : ''}`);
  for (const crossing of report.crossings) lines.push(`Crosses:     ${listed(crossing.boundaries)} to ${name(crossing.other)}`);
  for (const shared of report.shares) lines.push(`Shares:      ${name(shared.id)} with ${listed(shared.with)}`);
  if (report.flows.length) lines.push(`Flows:       ${report.flows.map((flow) => flow.title || 'Untitled flow').join(', ')}`);
  if (report.openPoints.length) lines.push(`Open points: ${report.openPoints.length}`);
  if (report.outage) {
    lines.push('', report.outage.room ? `If it stops (as drawn ${whereOf(model, report.outage.room)})` : 'If it stops', `  ${report.outage.headline}`);
    for (const note of report.outage.notes.slice(0, 12)) lines.push(`  ${note.tone === 'question' ? '?' : note.tone === 'shield' ? '+' : '-'} ${note.text}`);
    for (const flow of report.outage.flows) if (flow.state !== 'unaffected') lines.push(`  ${flow.title || 'Untitled flow'}: ${flow.note}`);
  } else {
    lines.push('', 'The drawing says nothing about what happens if it stops.');
  }
  return out(lines.join('\n'));
}

// --- review ----------------------------------------------------------------------------------

async function review(args: Args, version: string): Promise<Outcome> {
  only(args, ['json', 'repo', 'base', 'fail-on', 'output']);
  const base = text(args, 'base');
  if (!base) throw new UsageError('Name the revision to compare with: --base main.');
  const threshold = text(args, 'fail-on') ?? 'error';
  if (threshold !== 'never' && !(SEVERITIES as readonly string[]).includes(threshold)) throw new UsageError('--fail-on takes error, warning, info or never.');
  const result = await reviewRepo(text(args, 'repo') ?? '.', base);
  const introduced = result.diagrams.flatMap((diagram) => diagram.introduced);
  const code = threshold !== 'never' && reaches(introduced, threshold as Severity) ? EXIT.findings : EXIT.ok;
  const content = args.flags.json ? `${JSON.stringify({ schema: 'draftcanvas.review/1', tool: { name: 'draftcanvas', version }, ...result }, null, 2)}\n` : reviewMarkdown(result);
  const written = write(args, '', content);
  return { ...written, code };
}

// --- changes ---------------------------------------------------------------------------------

async function changes(args: Args, version: string): Promise<Outcome> {
  only(args, ['json', 'repo', 'base', 'source', 'scope', 'output', 'brief']);
  const base = text(args, 'base');
  if (!base) throw new UsageError('Name the revision to compare with: --base main.');
  if (args.flags.brief && args.flags.json) throw new UsageError('--brief shortens the Markdown report: it has no say over --json.');
  const folder = text(args, 'repo') ?? '.';
  const scope = normalizeScope(text(args, 'scope') ?? '');
  if (scope === null) throw new UsageError('--scope takes a folder inside the repository, as a relative path.');
  if (args.positional.length > 1) throw new UsageError('changes takes one diagram, or none for every diagram in the repository.');
  let diagram: string | undefined;
  if (args.positional[0] !== undefined) {
    const inside = pathInside(folder, args.positional[0]);
    if (inside === null) throw new UsageError(`${printable(args.positional[0])} is not inside ${printable(folder)}: a diagram is compared with the repository it is kept in.`);
    diagram = inside;
  }
  const source = text(args, 'source');
  const result = await changesOf({ folder, base, scope, ...(diagram === undefined ? {} : { diagram }), ...(source === undefined ? {} : { source }) });
  // A diagram named on its own that could not be compared is wrong input, said as the reason it gave.
  const named = diagram === undefined ? undefined : result.diagrams[0];
  if (named && named.status !== 'compared') throw new UsageError(`${printable(named.path)} was not compared: ${printable(named.problem ?? 'it could not be read')}.`);
  // A record is something to read, never a failure: this exits 0 whatever it found.
  const content = args.flags.json ? `${JSON.stringify({ schema: CHANGES_SCHEMA, tool: { name: 'draftcanvas', version }, ...result }, null, 2)}\n` : changesMarkdown(result, { brief: args.flags.brief === true });
  return write(args, '', content);
}

// --- render ----------------------------------------------------------------------------------

/** The view `--view` names: owner ids from the top, joined with `/`. */
function viewFor(document: DraftDocument, args: Args): DraftDocument {
  const path = text(args, 'view');
  if (!path) return document;
  const view = viewOf(document, path.split('/').filter(Boolean));
  if (!view || view.nodes.length === 0) throw new UsageError(`No view at "${path}". Views are named by the ids of the shapes that own them (see inspect --json).`);
  return view;
}

function render(args: Args): Outcome {
  only(args, ['output', 'theme', 'view', 'transparent']);
  const { path, document } = load(args.positional[0]);
  const theme = text(args, 'theme') ?? 'light';
  if (theme !== 'light' && theme !== 'dark') throw new UsageError('--theme takes light or dark.');
  const view = viewFor(document, args);
  const { svg } = renderDocumentSvg(view, { theme, transparent: args.flags.transparent === true, idScope: text(args, 'view') ?? 'root' });
  return write(args, path, svg);
}

// --- discover --------------------------------------------------------------------------------

/**
 * The id a run from the terminal gives its source: worked out from the name alone, so two runs
 * under one name can be compared. It is not the id of a source connected in the editor, which is
 * minted when the connection is made, and it never stands in for one: the prefix says so.
 */
export function cliSourceId(name: string): string {
  return `cli_${shortHash('cli-source', name)}`;
}

function snapshotFrom(path: string | undefined, what: string): Snapshot {
  if (!path) throw new UsageError(`Name ${what}: a snapshot file written by discover.`);
  const source = regularFile(path, DISCOVERY_LIMITS.bytes, 'a snapshot');
  let raw: unknown;
  try {
    raw = JSON.parse(source);
  } catch {
    throw new UsageError(`${printable(path)} is not valid JSON.`);
  }
  const parsed = parseSnapshot(raw);
  if (!parsed.ok) throw new UsageError(`${printable(path)}: ${parsed.error}`);
  return parsed.snapshot;
}

async function discoverCommand(args: Args, version: string): Promise<Outcome> {
  if (args.flags.across !== undefined) return acrossCommand(args, version);
  if (args.flags.compare !== undefined) {
    only(args, ['compare', 'json']);
    const before = snapshotFrom(text(args, 'compare'), 'the earlier snapshot');
    const after = snapshotFrom(args.positional[0], 'the later snapshot');
    const comparison = compareSnapshots(before, after);
    // A difference is something to read, never a failure: this exits 0 whatever it found.
    if (args.flags.json) return out(JSON.stringify({ tool: { name: 'draftcanvas', version }, ...comparison }, null, 2));
    return out([`${before.source.name} — ${text(args, 'compare')} and ${args.positional[0]}`, ...comparisonText(comparison)].map(printable).join('\n'));
  }

  only(args, ['repo', 'scope', 'name', 'previous', 'output']);
  const folder = text(args, 'repo');
  if (!folder) throw new UsageError('Name the folder to read: --repo <folder>.');
  if (!text(args, 'output')) throw new UsageError('Name the file to write the snapshot to: --output <snapshot.json>.');
  const scope = normalizeScope(text(args, 'scope') ?? '');
  if (scope === null) throw new UsageError('--scope takes a folder inside the repository, as a relative path.');
  const name = text(args, 'name') ?? basename(resolve(folder));
  const previous = text(args, 'previous') ? snapshotFrom(text(args, 'previous'), 'the earlier snapshot') : undefined;
  // As a connected source is read anywhere: the same names refused, the same `.gitignore` kept to.
  const whole = fileSystemReader(folder, REPO_LIMITS, 'source');
  // The snapshot being written, and the earlier one handed in, may sit in the folder. They are not
  // the repository's files: left out of the listing, so the same repository reads the same whether
  // or not a snapshot of it is kept beside it.
  const output = pathInside(folder, text(args, 'output')!);
  const earlier = text(args, 'previous') ? pathInside(folder, text(args, 'previous')!) : null;
  // But never over a file a reader reads: that would replace part of the source with a snapshot of it.
  if (output !== null && PROVIDERS.some((provider) => provider.select([output]).length > 0)) throw new UsageError('The output would overwrite a file that is read. Give it another name.');
  const reader = excluding(whole, [output, earlier].filter((path): path is string => path !== null));
  let snapshot: Snapshot;
  try {
    snapshot = await runDiscovery(reader, { source: { id: cliSourceId(name), name }, scope, providers: PROVIDERS, ...(previous ? { previous } : {}) });
  } catch (error) {
    if (error instanceof DiscoveryError) throw new UsageError(error.message);
    throw error;
  }
  const written = write(args, '', snapshotText(snapshot));
  // Counted in files. A file two readers chose (a `pom.xml`, read for what kind of project it is
  // and for the modules it lists) has a unit from each, and is one file under each state it is in.
  const files = new Map<string, Set<string>>();
  for (const unit of snapshot.units) files.set(unit.state, (files.get(unit.state) ?? new Set()).add(unit.path));
  const states = new Map([...files].map(([state, paths]) => [state, paths.size]));
  const unread = [...states].filter(([state]) => state !== 'scanned' && state !== 'absent').map(([state, count]) => `${count} ${state}`);
  const lines = [
    `${snapshot.source.name}${snapshot.scope ? ` (${snapshot.scope})` : ''}: ${plural(snapshot.facts.length, 'fact')}, ${plural(snapshot.links.length, 'link')} from ${plural(states.get('scanned') ?? 0, 'file')} read, of ${snapshot.listing.files} listed.`,
    ...(snapshot.listing.refused ? [`${plural(snapshot.listing.refused, 'file')} ${snapshot.listing.refused === 1 ? 'has a path' : 'have paths'} that could not be kept as a location, and ${snapshot.listing.refused === 1 ? 'was' : 'were'} not read.`] : []),
    ...(snapshot.listing.complete ? [] : ['The listing was not complete: a file not listed may still be there.']),
    ...(unread.length ? [`Not read to the end: ${unread.join(', ')}.`] : []),
    ...(states.get('absent') ? [`${plural(states.get('absent')!, 'file')} read last time ${states.get('absent') === 1 ? 'is' : 'are'} no longer there.`] : []),
  ];
  return { ...written, stdout: `${lines.map(printable).join('\n')}\n` };
}

/**
 * `discover --across a.json b.json …`: the candidates between snapshots of two sources or more, in
 * the words the Sources panel uses. There are no decisions here: the terminal keeps none, so every
 * candidate is one to look at. Nothing is joined, and this exits 0 whatever it found.
 */
function acrossCommand(args: Args, version: string): Outcome {
  only(args, ['across', 'json']);
  const paths = [text(args, 'across'), ...args.positional].filter((path): path is string => typeof path === 'string');
  if (paths.length < 2) throw new UsageError('Name two snapshots or more: --across <a.json> <b.json> […].');
  const snapshots = paths.map((path) => snapshotFrom(path, 'a snapshot'));
  const ids = new Set(snapshots.map((snapshot) => snapshot.source.id));
  // Two connections are two sources, and two snapshots of one source are not two.
  if (ids.size !== snapshots.length) throw new UsageError('Two of these snapshots are of the same source. Name one snapshot for each source.');
  const reading = candidatesAcross(snapshots);
  if (args.flags.json) {
    return out(
      JSON.stringify(
        {
          tool: { name: 'draftcanvas', version },
          schema: 'draftcanvas.discovery-across/1',
          sources: [...snapshots].sort((a, b) => (a.source.id < b.source.id ? -1 : 1)).map((snapshot) => ({ id: snapshot.source.id, name: snapshot.source.name })),
          partial: reading.partial,
          notes: reading.notes,
          candidates: reading.candidates,
        },
        null,
        2,
      ),
    );
  }
  const lines = [`Across ${plural(snapshots.length, 'source')}: ${reading.candidates.length === 0 ? 'nothing to look at.' : `${plural(reading.candidates.length, 'candidate')} to look at.`}`];
  for (const candidate of reading.candidates) {
    lines.push('', candidateWords(candidate), `  ${keyWords(candidate.key)}`);
    for (const ref of candidate.evidence.from.slice(0, 2)) lines.push(`  ${candidate.from.sourceName}: ${ref.path}${ref.line ? `:${ref.line}` : ''}`);
    for (const ref of candidate.evidence.to.slice(0, 2)) lines.push(`  ${candidate.to.sourceName}: ${ref.path}${ref.line ? `:${ref.line}` : ''}`);
    lines.push(`  ${candidate.why}`);
  }
  for (const said of reading.notes) lines.push('', said);
  if (reading.partial) lines.push('', 'Only part of what was read was compared: there was more of it than one comparison takes.');
  return out(lines.map(printable).join('\n'));
}

/**
 * `text` as it is safe to print: a terminal acts on control characters, and marks that turn the
 * direction of text or cannot be seen make one name read as another. Each is shown as its code.
 */
export function printable(text: string): string {
  return text.replace(/[\p{C}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu, (char) => `\\u{${char.codePointAt(0)!.toString(16)}}`);
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}
