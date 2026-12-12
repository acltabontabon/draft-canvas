/**
 * Whether the evidence a diagram cites is still where it says: the file exists, the cited line is
 * in it, the cited name is in it.
 *
 * What this can honestly say is narrow, and the findings keep to it. A name found in a file means
 * the anchor is intact. It does not mean the code defines, calls or handles anything, and nothing
 * here says a relationship is verified. A name no longer found means the evidence no longer
 * supports what it was attached to; whether the architecture changed or only the code moved is for
 * a person to say, so a file found under the same name elsewhere is offered, never assumed.
 */

import type { DraftDocument, DraftEdge, DraftNode, SourceEvidence } from '../document/types';
import { roomsOf } from '../depth/tree';
import { evidenceKey, labelOf, modelOf } from '../model/model';
import { finding, type Finding, type Severity } from './finding';
import { normalizeRepoPath, REPO_LIMITS, type ReadResult, type RepoListing, type RepoReader } from '../discovery/reader';

/** A name still in the file but this many lines or more from where it was cited has moved. */
const LINE_SLACK = 40;

interface Cited {
  /** Shape or connector id. */
  id: string;
  /** How a sentence names it. */
  label: string;
  room: readonly string[];
  evidence: SourceEvidence;
  index: number;
  /**
   * For evidence on a drawing of a part drawn in more than one view: what the part is known by,
   * and what tells this entry from the part's others. The entry is the part's, whichever drawing
   * carries it, so the finding about it is known by these and not by the drawing.
   */
  part?: { id: string; selector: string };
}

export interface AnchorReport {
  findings: Finding[];
  /** Evidence entries looked at. */
  checked: number;
  /** Entries whose file, line and name were all found. */
  intact: number;
  /** Entries that are another source's to hold, so were not held against this one. Absent when there are none. */
  notChecked?: number;
}

export interface AnchorOptions {
  /**
   * The connected source the reader reads (an id in the document's `sources`). With it, only
   * references that name this source are checked. Without it, only references that name none are.
   */
  source?: string;
}

/**
 * Whether a reference is this run's to check: one read from a connected source is held against
 * that source and no other, and one that names no source is held against a folder nobody said was
 * a source. A reference checked against another repository's files would be found intact, or gone,
 * by accident of what that repository happens to hold.
 */
export function inRun(evidence: SourceEvidence, options: AnchorOptions = {}): boolean {
  return options.source === undefined ? evidence.source === undefined : evidence.source === options.source;
}

export async function checkAnchors(file: DraftDocument, reader: RepoReader, listing?: RepoListing, options: AnchorOptions = {}): Promise<AnchorReport> {
  const all = citedIn(file);
  const cited = all.filter((entry) => inRun(entry.evidence, options));
  const findings: Finding[] = [];
  const left = all.length - cited.length;
  if (left > 0) findings.push(notChecked(file, all.filter((entry) => !inRun(entry.evidence, options)), options));
  if (cited.length === 0) return { findings, checked: 0, intact: 0, ...(left > 0 ? { notChecked: left } : {}) };

  const files = listing ?? (await reader.list());
  const byName = new Map<string, string[]>();
  for (const path of files.paths) {
    const name = baseName(path);
    const list = byName.get(name);
    if (list) list.push(path);
    else byName.set(name, [path]);
  }

  const reads = new Map<string, ReadResult>();
  let budget = REPO_LIMITS.maxReads;
  let outOfBudget = 0;
  let intact = 0;

  for (const entry of cited) {
    const where = entry.room.length ? { room: [...entry.room] } : {};
    const path = normalizeRepoPath(entry.evidence.path);
    const base = entry.part
      ? { subjects: [entry.id], identity: [entry.part.id], selector: entry.part.selector, ...where }
      : { subjects: [entry.id], selector: `${entry.index}:${entry.evidence.path}`, ...where };
    const ref = (at?: number) => [{ path: path ?? entry.evidence.path, ...(entry.evidence.symbol ? { symbol: entry.evidence.symbol } : {}), ...(at ? { line: at } : entry.evidence.line ? { line: entry.evidence.line } : {}) }];
    // An inference a person never confirmed is not grounds for failing a build.
    const strong: Severity = entry.evidence.basis === 'observed' ? 'error' : 'warning';

    if (!path) {
      findings.push(finding({ ...base, rule: 'evidence/unsupported-path', class: 'unsupported', severity: 'info', message: `Evidence for ${entry.label} names a path that is not inside the repository, so it was not read.` }));
      continue;
    }

    let result = reads.get(path);
    if (!result) {
      if (budget <= 0) {
        outOfBudget += 1;
        continue;
      }
      budget -= 1;
      result = await reader.read(path);
      reads.set(path, result);
    }

    if (result.status === 'missing') {
      const elsewhere = (byName.get(baseName(path)) ?? []).filter((other) => other !== path);
      if (files.truncated) {
        findings.push(finding({ ...base, rule: 'evidence/missing-file', class: 'potential-drift', severity: 'warning', message: `Evidence for ${entry.label}: ${path} was not found, but the repository was not listed in full, so it may only have moved.`, evidence: ref() }));
      } else if (elsewhere.length === 0) {
        findings.push(finding({ ...base, rule: 'evidence/missing-file', class: 'drift', severity: strong, message: `Evidence for ${entry.label}: ${path} is no longer in the repository.`, evidence: ref() }));
      } else if (elsewhere.length === 1) {
        findings.push(finding({ ...base, rule: 'evidence/moved-file', class: 'potential-drift', severity: 'warning', message: `Evidence for ${entry.label}: ${path} is gone, and a file of the same name is at ${elsewhere[0]}. It may have moved.`, evidence: ref() }));
      } else {
        findings.push(finding({ ...base, rule: 'evidence/moved-file', class: 'ambiguous', severity: 'warning', message: `Evidence for ${entry.label}: ${path} is gone, and ${elsewhere.length} files share its name (${elsewhere.slice(0, 3).join(', ')}${elsewhere.length > 3 ? ', …' : ''}). Which one it became can't be told.`, evidence: ref() }));
      }
      continue;
    }
    if (result.status !== 'ok') {
      const why = result.status === 'too-large' ? 'is larger than is read' : result.status === 'binary' ? 'is not text' : result.status === 'outside' ? 'leads outside the repository' : 'could not be read';
      findings.push(
        finding({
          ...base,
          rule: 'evidence/unread-file',
          class: result.status === 'unreadable' ? 'tool-error' : 'unsupported',
          severity: result.status === 'unreadable' ? 'warning' : 'info',
          message: `Evidence for ${entry.label}: ${path} ${why}, so it was not checked.`,
          evidence: ref(),
        }),
      );
      continue;
    }

    const lines = result.text.split('\n');
    const { symbol, line } = entry.evidence;
    if (symbol) {
      const found = linesNaming(lines, symbol);
      if (found.length === 0) {
        findings.push(finding({ ...base, rule: 'evidence/missing-symbol', class: 'drift', severity: strong, message: `Evidence for ${entry.label}: "${clip(symbol)}" is no longer in ${path}.`, evidence: ref() }));
        continue;
      }
      if (line !== undefined && !found.some((at) => Math.abs(at - line) < LINE_SLACK)) {
        const nearest = found.reduce((best, at) => (Math.abs(at - line) < Math.abs(best - line) ? at : best));
        findings.push(finding({ ...base, rule: 'evidence/moved-symbol', class: 'stale', severity: 'info', message: `Evidence for ${entry.label}: "${clip(symbol)}" is still in ${path}, now at line ${nearest} rather than ${line}.`, evidence: ref(nearest) }));
        continue;
      }
    } else if (line !== undefined && line > lines.length) {
      findings.push(finding({ ...base, rule: 'evidence/line-out-of-range', class: 'stale', severity: 'info', message: `Evidence for ${entry.label}: ${path} now has ${lines.length} line${lines.length === 1 ? '' : 's'}, and line ${line} was cited.`, evidence: ref() }));
      continue;
    }
    intact += 1;
  }

  if (outOfBudget > 0) {
    findings.push(finding({ rule: 'evidence/incomplete', class: 'tool-error', severity: 'warning', subjects: [], message: `${outOfBudget} evidence ${outOfBudget === 1 ? 'entry was' : 'entries were'} not checked: more than ${REPO_LIMITS.maxReads} files would have had to be read.` }));
  }
  return { findings, checked: cited.length, intact, ...(left > 0 ? { notChecked: left } : {}) };
}

/**
 * Every evidence entry in the file, room by room, shapes before connectors.
 *
 * A part drawn in more than one view cites what any of its drawings cites, each entry once: one
 * that is exactly another on the same part is checked where the lowest shape id carries it, and not
 * again for each view it was copied to.
 */
function citedIn(file: DraftDocument): Cited[] {
  const out: Cited[] = [];
  // `file` is already the reading asked for (what exists, or with what is proposed): its parts are
  // all to be read, so the model is asked for everything in it.
  const model = modelOf(file, { proposed: true });
  // For each part drawn more than once, the drawing and position that speaks for each of its entries.
  const speakers = new Map<string, Map<string, { shape: string; index: number; selector: string }>>();
  if (model.aliases.size > 0) {
    const cited = new Map<string, readonly SourceEvidence[]>();
    for (const room of roomsOf(file)) for (const node of room.graph.nodes) if (node.evidence?.length && model.aliases.has(node.id)) cited.set(node.id, node.evidence);
    const places = new Map<string, number>();
    for (const [shape, entries] of [...cited].sort(([a], [b]) => (a < b ? -1 : 1))) {
      const part = model.aliases.get(shape)!;
      const known = speakers.get(part) ?? new Map<string, { shape: string; index: number; selector: string }>();
      speakers.set(part, known);
      entries.forEach((evidence, index) => {
        const key = evidenceKey(evidence);
        if (known.has(key)) return;
        // Two entries that cite the same place and differ in something else are told apart by their order.
        const place = `${evidence.path}#${evidence.symbol ?? ''}:${evidence.line ?? ''}`;
        const nth = (places.get(`${part}\u0000${place}`) ?? 0) + 1;
        places.set(`${part}\u0000${place}`, nth);
        known.set(key, { shape, index, selector: nth > 1 ? `${place}~${nth}` : place });
      });
    }
  }
  for (const room of roomsOf(file)) {
    const byId = new Map(room.graph.nodes.map((node) => [node.id, node]));
    for (const node of room.graph.nodes) {
      const part = model.aliases.get(node.id);
      const entity = part === undefined ? undefined : model.entities.get(part);
      node.evidence?.forEach((evidence, index) => {
        if (!entity) return void out.push({ id: node.id, label: nodeLabel(node), room: room.path, evidence, index });
        const speaker = speakers.get(entity.id)?.get(evidenceKey(evidence));
        if (!speaker || speaker.shape !== node.id || speaker.index !== index) return;
        out.push({ id: node.id, label: entity.name ? `"${clip(entity.name)}"` : labelOf(entity), room: room.path, evidence, index, part: { id: entity.id, selector: speaker.selector } });
      });
    }
    for (const edge of room.graph.edges) {
      edge.evidence?.forEach((evidence, index) => out.push({ id: edge.id, label: edgeLabel(edge, byId), room: room.path, evidence, index }));
    }
  }
  return out;
}

/**
 * One finding for every reference that was another run's to check: how many, whose they are, and
 * how to check them. It is a statement of what this run covered, never a failure of the diagram.
 */
function notChecked(file: DraftDocument, entries: readonly Cited[], options: AnchorOptions): Finding {
  const named = new Map((file.sources ?? []).map((source) => [source.id, source.name]));
  const ids = [...new Set(entries.map((entry) => entry.evidence.source).filter((id): id is string => id !== undefined))];
  const names = ids.map((id) => clip(named.get(id) ?? id)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const sourced = entries.filter((entry) => entry.evidence.source !== undefined).length;
  const plain = entries.length - sourced;
  const count = (n: number) => `${n} evidence ${n === 1 ? 'entry' : 'entries'}`;
  const message =
    options.source === undefined
      ? `${count(sourced)} ${sourced === 1 ? 'cites' : 'cite'} a connected source (${names.join(', ')}) and ${sourced === 1 ? 'was' : 'were'} not checked against this folder. Check each source against its own: --repo <its folder> --source <its name>.`
      : `${count(entries.length)} ${entries.length === 1 ? 'was' : 'were'} not checked in this run: ${[sourced > 0 ? `${sourced} ${sourced === 1 ? 'cites' : 'cite'} another connected source (${names.join(', ')})` : '', plain > 0 ? `${plain} ${plain === 1 ? 'names' : 'name'} no source` : ''].filter(Boolean).join(', ')}. Check each source against its own folder, and the ones that name none without --source.`;
  return finding({ rule: 'evidence/not-checked', class: 'unsupported', severity: 'info', subjects: [], selector: options.source ?? '', message });
}

function nodeLabel(node: DraftNode | undefined): string {
  const text = node?.text?.split('\n')[0]?.trim();
  if (text) return `"${clip(text)}"`;
  return node ? `an unnamed ${node.type === 'group' ? 'boundary' : node.type === 'ellipse' ? 'junction' : node.type}` : 'a missing shape';
}

function edgeLabel(edge: DraftEdge, byId: ReadonlyMap<string, DraftNode>): string {
  return `the connector from ${nodeLabel(byId.get(edge.source))} to ${nodeLabel(byId.get(edge.target))}`;
}

function clip(text: string): string {
  return text.length > 60 ? `${text.slice(0, 59)}…` : text;
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

/**
 * The 1-based lines that name `symbol` as a whole token: not as part of a longer identifier. A
 * symbol that starts or ends with punctuation (`POST /orders`, `Orders.place()`) is matched as
 * written at that end.
 */
export function linesNaming(lines: readonly string[], symbol: string): number[] {
  const needle = symbol.trim();
  if (!needle) return [];
  const word = /[A-Za-z0-9_$]/;
  const before = word.test(needle[0]!) ? '(?<![A-Za-z0-9_$])' : '';
  const after = word.test(needle[needle.length - 1]!) ? '(?![A-Za-z0-9_$])' : '';
  const pattern = new RegExp(before + needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + after);
  const found: number[] = [];
  lines.forEach((line, index) => {
    if (pattern.test(line)) found.push(index + 1);
  });
  return found;
}
