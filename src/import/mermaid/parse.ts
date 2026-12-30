/**
 * A hand-written reader for Mermaid flowcharts — `flowchart TD` / `graph LR` and what they draw —
 * that produces the agent's `create_diagram` payload rather than a document. The agent's pipeline
 * (`agent/input.ts` validates, `agent/compile.ts` lays out) already turns "shapes, relationships,
 * groups, a direction" into a readable diagram; a second layout path for imports would drift from it.
 *
 * Framework-free and dependency-free on purpose: Mermaid's own parser is a Jison grammar with a DOM
 * renderer attached, and what Draft Canvas needs is one list of elements and one of arrows. Anything
 * the grammar says that this diagram cannot draw is kept, named, in `unsupported` — never silently
 * dropped, never a reason to refuse the rest.
 *
 * Input is untrusted (a paste, a dropped file): every list is capped at what one agent request may
 * carry, so a hostile 10k-node file is refused in one pass rather than laid out for a minute.
 */

import { LIMITS } from '../../document/limits';
import { CONTROL_CHARS, cleanTitle } from '../../document/sanitize';
import { DEFAULT_IMPORT_TITLE, frontMatterTitle, HEADER, MERMAID_TEXT_LIMIT, otherFencedBlocks, stripPreamble, unfence } from './sniff';

export { looksLikeMermaid } from './sniff';

export interface MermaidElement {
  id: string;
  type: 'service' | 'database' | 'queue' | 'person' | 'junction';
  label: string;
  group?: string;
}

export interface MermaidRelationship {
  id: string;
  from: string;
  to: string;
  label?: string;
  async?: boolean;
  directed?: boolean;
}

export interface MermaidGroup {
  id: string;
  label: string;
  kind: 'group';
  parent?: string;
}

/** The `create_diagram` payload (`agent/input.ts`'s `CreateSpec`, as JSON) a flowchart becomes. */
export interface MermaidCreate {
  title: string;
  nodes: MermaidElement[];
  relationships: MermaidRelationship[];
  groups: MermaidGroup[];
  layout: { direction: 'right' | 'down'; allowDegraded: true };
}

export type MermaidParse = { ok: true; create: MermaidCreate; unsupported: string[] } | { ok: false; error: string };

/** The same bounds as `AGENT_LIMITS` (`agent/input.ts`); `tests/import-mermaid.test.ts` keeps them equal. */
export const MERMAID_LIMITS = {
  nodes: 300,
  relationships: 600,
  groups: 60,
  /** Boundaries nested deeper than a file keeps (`LIMITS.maxGroupDepth`) would be repaired away on the next open. */
  groupDepth: LIMITS.maxGroupDepth,
  labelLength: 120,
  relationshipLabelLength: 80,
  groupLabelLength: 80,
  /** Text past this is not a flowchart anyone drew by hand; refused before any line is read. */
  textLength: MERMAID_TEXT_LIMIT,
} as const;

const DIRECTIONS: Record<string, { direction: 'right' | 'down'; note?: string }> = {
  TD: { direction: 'down' },
  TB: { direction: 'down' },
  LR: { direction: 'right' },
  RL: { direction: 'right', note: 'direction RL (drawn left to right)' },
  BT: { direction: 'down', note: 'direction BT (drawn top to bottom)' },
};

/**
 * A shape's id, in the letters Mermaid takes: `order-service`, `src/app` and `app:web` are ids as
 * much as `A` is. A hyphen belongs to it unless it begins an arrow, and so does an equals sign.
 */
const ID = /^[\p{L}\p{N}_./*+$#!?'%](?:[\p{L}\p{N}_./*+$#!?'%,]|-(?![->.])|=(?!=)|:(?!::))*/u;

/** Lines that style, link or script the drawing — Mermaid's, not the diagram's. The word is the whole
 *  first word: `style-guide --> App` is a shape. */
const IGNORED = /^(classDef|class|style|linkStyle|click|accTitle|accDescr|direction)(?=[\s:{]|$)/;
const IGNORED_NAMES: Record<string, string> = {
  classDef: 'classDef',
  class: 'class',
  style: 'style',
  linkStyle: 'linkStyle',
  click: 'click',
  accTitle: 'accTitle',
  accDescr: 'accDescr',
  direction: 'direction inside a subgraph',
};

/**
 * Shape brackets, longest opener first so `[[` is never read as `[`. Each maps to the element
 * type whose meaning is closest: a cylinder is a store, a subroutine a queue (a step handled
 * elsewhere), a circle an actor, a rhombus or hexagon a decision — drawn as a junction, the one
 * shape whose job is being where paths split.
 */
const SHAPES: { open: string; close: string; type: MermaidElement['type'] }[] = [
  { open: '(((', close: ')))', type: 'person' },
  { open: '[[', close: ']]', type: 'queue' },
  { open: '[(', close: ')]', type: 'database' },
  { open: '([', close: '])', type: 'service' },
  { open: '[/', close: '/]', type: 'service' },
  { open: '[/', close: '\\]', type: 'service' },
  { open: '[\\', close: '\\]', type: 'service' },
  { open: '[\\', close: '/]', type: 'service' },
  { open: '((', close: '))', type: 'person' },
  { open: '{{', close: '}}', type: 'junction' },
  { open: '[', close: ']', type: 'service' },
  { open: '(', close: ')', type: 'service' },
  { open: '{', close: '}', type: 'junction' },
  { open: '>', close: ']', type: 'service' },
];

/** How far the end of an arrow's words is looked for: a label is cut at 120 characters anyway. */
const TEXT_ARROW_SPAN = 600;
/**
 * How far a shape's closing bracket is looked for. An opener without its closer was read to the end
 * of the statement once per candidate shape and per `&`-joined node, so `A((( x ) & A((( x ) & …`
 * took seconds at 88 KB and minutes at the 512 KB cap. Labels are cut at 120 characters anyway, so
 * the same bound as a text arrow's leaves every label anyone wrote by hand readable.
 */
const BRACKET_SPAN = TEXT_ARROW_SPAN;
/**
 * A whole arrow: `-->`, `---`, `-.->`, `==>`, `--x`, `--o`, `<-->`, `~~~` and every longer spelling of
 * each, with or without spaces round it. Two strokes alone (`--`, `==`) are not one: they begin the
 * words of `A -- text --> B`, which was read as a shape called "text" when nothing stood between them.
 */
const PLAIN_ARROW = /^\s*(<|x|o)?(-{3,}|-{2}(?=[>xo])|={3,}|={2}(?=[>xo])|-\.+-|~{3,})([>xo])?/;
/**
 * The start of an arrow with words on it, and what ends them: a stroke of the same kind. Two dashes
 * with no head end them only where they stand alone, since `pre--paid` is a word.
 */
const TEXT_ARROW = /^\s*(<|x|o)?(--|-\.|==)/;
const TEXT_ARROW_END: Record<string, RegExp> = {
  '--': /(-{3,}|-{2}(?=[>xo])|\s-{2}(?=\s))([>xo])?/,
  '==': /(={3,}|={2}(?=[>xo])|\s={2}(?=\s))([>xo])?/,
  '-.': /(\.+-)([>xo])?/,
};
/** Mermaid 11 can name an arrow: `A e1@--> B`. Nothing here reads the name. */
const ARROW_ID = /^\s*[^\s"@|]{1,80}@(?=[-=~<xo])/;
const PIPE_LABEL = /^\s*\|([^|]*)\|/;

interface NodeRecord {
  id: string;
  type: MermaidElement['type'];
  label: string;
  /** Whether a bracket ever named it — a bare mention keeps the id as its text, as Mermaid does. */
  shaped: boolean;
  group?: string;
}

interface SubgraphRecord {
  id: string;
  label: string;
  parent?: string;
}

/** Thrown mid-read when a list passes its cap; caught once, so the message is the whole answer. */
class Limit extends Error {}

class Unsupported {
  readonly items: string[] = [];
  add(item: string) {
    if (!this.items.includes(item)) this.items.push(item);
  }
}

/** What a quoted label stands after: a shape's bracket, an arrow's `|` or first strokes, `label:`, `subgraph`. */
const BEFORE_LABEL = /(?:[[({|:]|\[[/\\]|[^-=]>|--|==|-\.|\bsubgraph)$/i;
/** What stands after one: whatever closes what it is in, a comment, or nothing more. */
const AFTER_LABEL = /^\s*(?:$|[\])}|/\\,;%=.-])/;

function beginsLabel(text: string, at: number): boolean {
  let end = at;
  while (end > 0 && /\s/.test(text[end - 1]!)) end -= 1;
  return BEFORE_LABEL.test(text.slice(Math.max(0, end - 9), end));
}

/**
 * Where the words quoted from the `"` at `at` end, or -1 where it quotes nothing: `5" pipe` is a
 * mark in the words it stands in, and every one of them used to be taken for half a pair. One that
 * begins a label ends at the next, over several lines only if the label ends there too; any other
 * is half of a pair when the brackets between the two are whole.
 */
function quoteEnd(text: string, at: number): number {
  const end = text.indexOf('"', at + 1);
  if (end === -1) return -1;
  const between = text.slice(at + 1, end);
  if (beginsLabel(text, at)) return !between.includes('\n') || AFTER_LABEL.test(text.slice(end + 1, end + 80)) ? end : -1;
  let depth = 0;
  let bars = 0;
  for (const ch of between) {
    if ('[({'.includes(ch)) depth += 1;
    else if ('])}'.includes(ch)) depth -= 1;
    else if (ch === '|') bars += 1;
    if (depth < 0) return -1;
  }
  return depth === 0 && bars % 2 === 0 ? end : -1;
}

/** Whether the `;` at `at` ends an entity (`&gt;`, `#35;`), and not `fill:#f9f` or `B & C`. */
function endsEntity(line: string, start: number, at: number): boolean {
  const entity = /(?:&?#\d+|[&#][a-z]{2,8});$/.exec(line.slice(Math.max(start, at - 12), at + 1))?.[0];
  if (!entity || IGNORED.test(line.slice(start, at).trimStart())) return false;
  const said = decodeEntities(entity);
  return said !== entity && said.replace(CONTROL_CHARS, '') !== '';
}

/**
 * Splits a line on `;` outside quotes, brackets and an arrow's `|label|` — `graph LR; A-->B;` is
 * three statements. The one that ends an entity is part of the words.
 */
function statementsOf(line: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let piped = false;
  let start = 0;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (ch === '"') i = Math.max(i, quoteEnd(line, i));
    else if (ch === '|' && depth === 0) piped = !piped;
    else if (piped) continue;
    else if (ch === '[' || ch === '(' || ch === '{') depth += 1;
    else if (ch === ']' || ch === ')' || ch === '}') depth = Math.max(0, depth - 1);
    else if (depth === 0 && ch === ';' && !endsEntity(line, start, i)) {
      out.push(line.slice(start, i));
      start = i + 1;
    }
  }
  out.push(line.slice(start));
  return out.map((s) => s.trim()).filter((s) => s.length > 0);
}

/** How many lines a quoted label may run over; past it, the quote is taken for a slip of its own line. */
const LABEL_LINES = 20;

/** Where a label begins that `line` does not end, or -1. */
function labelLeftOpen(line: string): number {
  for (let i = line.indexOf('"'); i !== -1; i = line.indexOf('"', i + 1)) {
    const end = quoteEnd(line, i);
    if (end === -1 && beginsLabel(line, i)) return i;
    i = Math.max(i, end);
  }
  return -1;
}

/** The lines of a chart, comments off, a label written over several of them kept in one piece. */
function linesOf(body: string): string[] {
  const lines = body.split(/\r?\n/);
  const out: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    let line = stripComment(lines[i]!);
    if (labelLeftOpen(line) !== -1) {
      let joined = line;
      for (let j = i + 1; j < lines.length && j - i < LABEL_LINES; j += 1) {
        joined += `\n${lines[j]}`;
        if (labelLeftOpen(joined) !== -1) continue;
        line = stripComment(joined);
        i = j;
        break;
      }
    }
    line = line.trim();
    if (line !== '') out.push(line);
  }
  return out;
}

/** A `%%` comment is the rest of the line, unless the `%%` sits inside a quoted label. */
function stripComment(line: string): string {
  const open = labelLeftOpen(line);
  const last = open === -1 ? line.length : open;
  for (let i = 0; i < last; i += 1) {
    const ch = line[i]!;
    if (ch === '"') i = Math.max(i, quoteEnd(line, i));
    else if (ch === '%' && line[i + 1] === '%') return line.slice(0, i);
  }
  return line;
}

/** A numeric entity as its character; one past Unicode (`#9999999;`) is left as written, not a crash. */
function codePoint(entity: string, code: string): string {
  const value = Number(code);
  return value <= 0x10ffff ? String.fromCodePoint(value) : entity;
}

const NAMED_ENTITIES = new Map(
  Object.entries({
    quot: '"', apos: "'", amp: '&', lt: '<', gt: '>', nbsp: ' ', copy: '©', reg: '®', trade: '™', deg: '°', middot: '·', bull: '•', hellip: '…',
    ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', larr: '←', rarr: '→', uarr: '↑', darr: '↓', harr: '↔', times: '×', ge: '≥', le: '≤', ne: '≠', euro: '€', pound: '£',
  }),
);

/**
 * One pass, so a decoded `&` never starts another entity: chained replaces turned `&amp;lt;` into `<`.
 * `&?` keeps `&#65;` whole; matching `#65;` alone left a stray `&`. Mermaid's own `#lt;` form is
 * what the flowchart export writes, so a round trip must read it back.
 */
function decodeEntities(text: string): string {
  return text.replace(/&?#(\d+);|[&#]([a-z]{2,8});/g, (entity: string, code?: string, name?: string) =>
    code === undefined ? NAMED_ENTITIES.get(name!) ?? entity : codePoint(entity, code),
  );
}

/**
 * Label text as the diagram shows it: quotes and backticks off, `<br>` a line break, other tags
 * gone. No more of it is read than a shape's brackets hold: the words between two pipes, or after
 * `subgraph`, may be any length, and tags are taken off one inside another.
 */
function cleanLabel(raw: string, unsupported: Unsupported): string {
  let text = raw.trim();
  if (text.length >= 2 && text.startsWith('"') && text.endsWith('"')) text = text.slice(1, -1);
  if (text.length >= 2 && text.startsWith('`') && text.endsWith('`')) text = text.slice(1, -1);
  text = text.slice(0, BRACKET_SPAN).replace(/<br\s*\/?>/gi, '\n');
  if (/<[a-z][^>]*>/i.test(text)) {
    unsupported.add('HTML in labels (tags removed)');
    // Until nothing changes: removing a tag can join its neighbours into a new one (`<<b>i>`).
    let previous;
    do {
      previous = text;
      text = text.replace(/<\/?[a-z][^>]*>/gi, '');
    } while (text !== previous);
  }
  // After decoding, since `#1;` decodes to one. The agent's reader strips these too, so a label of
  // nothing else reached it empty and refused the whole import; here it falls back to the id.
  return decodeEntities(text)
    .replace(CONTROL_CHARS, '')
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .trim();
}

function fit(text: string, max: number, unsupported: Unsupported): string {
  if (text.length <= max) return text;
  unsupported.add(`labels longer than ${max} characters (shortened)`);
  return `${text.slice(0, max - 1).trimEnd()}…`;
}

/**
 * Reads the text between a shape's brackets, honouring quotes so a `]` inside `"…"` does not end
 * the label. Returns the label and where the closer ends, or null when the closer does not come
 * within `BRACKET_SPAN`.
 */
function readBracketed(text: string, from: number, close: string): { raw: string; end: number } | null {
  const last = Math.min(text.length, from + BRACKET_SPAN);
  for (let i = from; i < last; i += 1) {
    if (text[i] === '"') i = Math.max(i, quoteEnd(text, i));
    else if (text.startsWith(close, i)) return { raw: text.slice(from, i), end: i + close.length };
  }
  return null;
}

interface NodeRef {
  id: string;
  type?: MermaidElement['type'];
  label?: string;
}

/** One node reference: an id, an optional shape with its label, an optional `:::class` or `@{…}`. */
function readNodeRef(text: string, unsupported: Unsupported): { ref: NodeRef; rest: string } | null {
  const trimmed = text.replace(/^\s+/, '');
  const id = ID.exec(trimmed)?.[0];
  if (!id) return null;
  let rest = trimmed.slice(id.length);
  const ref: NodeRef = { id };
  for (const shape of SHAPES) {
    if (!rest.startsWith(shape.open)) continue;
    const read = readBracketed(rest, shape.open.length, shape.close);
    if (!read) continue;
    ref.type = shape.type;
    ref.label = cleanLabel(read.raw, unsupported);
    // An unnamed circle is how the flowchart export draws a junction; a nameless actor says nothing.
    if (shape.open === '((' && !ref.label) ref.type = 'junction';
    rest = rest.slice(read.end);
    break;
  }
  const extended = /^@\{([^}]*)\}/.exec(rest);
  if (extended) {
    unsupported.add('@{ shape: … } node syntax (drawn as a plain shape)');
    const label = /label\s*:\s*("([^"]*)"|'([^']*)'|([^,}]+))/.exec(extended[1]!);
    if (label) ref.label = cleanLabel(label[2] ?? label[3] ?? label[4] ?? '', unsupported);
    ref.type ??= 'service';
    rest = rest.slice(extended[0].length);
  }
  const classed = /^:::[\p{L}\p{N}_-]+/u.exec(rest);
  if (classed) {
    unsupported.add(':::class on a shape');
    rest = rest.slice(classed[0].length);
  }
  return { ref, rest };
}

/** `A & B & C`: a group of nodes that all share the arrows around them. */
function readNodeGroup(text: string, unsupported: Unsupported): { refs: NodeRef[]; rest: string } | null {
  const refs: NodeRef[] = [];
  let rest = text;
  for (;;) {
    const read = readNodeRef(rest, unsupported);
    if (!read) return refs.length ? { refs, rest } : null;
    refs.push(read.ref);
    rest = read.rest;
    const amp = /^\s*&\s*/.exec(rest);
    if (!amp) return { refs, rest };
    rest = rest.slice(amp[0].length);
  }
}

/**
 * A second arrow between the same two shapes, folded into the first. Labels are joined (each said
 * once); the connector is solid and headed if either arrow was, since that is the stronger claim.
 */
function mergeArrow(into: Arrow, other: Arrow): void {
  if (other.label && !(into.label ?? '').split(' / ').includes(other.label)) into.label = into.label ? `${into.label} / ${other.label}` : other.label;
  into.dotted &&= other.dotted;
  into.headed ||= other.headed;
  into.bidirectional ||= other.bidirectional;
  into.marker ||= other.marker;
}

interface Arrow {
  label?: string;
  dotted: boolean;
  headed: boolean;
  bidirectional: boolean;
  marker: boolean;
  invisible: boolean;
}

/**
 * `-- words -->`, `-.words.->`, `== "words" ==>`: found by position, so a long run of anything costs
 * its length once. Words in quotes may hold an arrow of their own.
 */
function readArrowWords(text: string): { tail?: string; body: string; head?: string; raw: string; rest: string } | null {
  const opener = TEXT_ARROW.exec(text);
  if (!opener) return null;
  const from = opener[0].length;
  const span = text.slice(from, from + TEXT_ARROW_SPAN);
  const quoted = /^\s*"[^"]*"/.exec(span)?.[0].length ?? 0;
  const closer = TEXT_ARROW_END[opener[2]!]!.exec(span.slice(quoted));
  if (!closer) return null;
  const raw = span.slice(0, quoted + closer.index);
  if (raw.trim() === '') return null;
  return { tail: opener[1], body: `${opener[2]}${closer[1]}`, head: closer[2], raw, rest: text.slice(from + raw.length + closer[0].length) };
}

function readArrow(text: string, unsupported: Unsupported): { arrow: Arrow; rest: string } | null {
  let label: string | undefined;
  let rest = text.replace(ARROW_ID, '');
  let body: string;
  let head: string | undefined;
  let tail: string | undefined;
  const plain = PLAIN_ARROW.exec(rest);
  if (plain) {
    [, tail, body = '', head] = plain;
    rest = rest.slice(plain[0].length);
  } else {
    const words = readArrowWords(rest);
    if (!words) return null;
    ({ tail, body, head } = words);
    label = cleanLabel(words.raw, unsupported);
    rest = words.rest;
  }
  const piped = PIPE_LABEL.exec(rest);
  if (piped) {
    label = cleanLabel(piped[1]!, unsupported);
    rest = rest.slice(piped[0].length);
  }
  const arrow: Arrow = {
    label: label || undefined,
    dotted: body.includes('.'),
    headed: head !== undefined,
    bidirectional: tail !== undefined && head !== undefined,
    marker: head === 'x' || head === 'o' || tail === 'x' || tail === 'o',
    invisible: body.startsWith('~'),
  };
  return { arrow, rest };
}

const SUBGRAPH = /^subgraph(?=[\s"[]|$)/i;

/** `subgraph id [title]`, `subgraph "title"`, `subgraph A title with spaces`. */
function readSubgraphHeader(statement: string, unsupported: Unsupported): { id: string; label: string } {
  const text = statement.slice('subgraph'.length).trim();
  const bracketed = /^([^\s[]+)\s*\[(.*)\]\s*$/s.exec(text);
  if (bracketed) return { id: bracketed[1]!, label: cleanLabel(bracketed[2]!, unsupported) };
  const label = cleanLabel(text, unsupported);
  return { id: text, label };
}

/**
 * Reads a flowchart. Everything structural is kept; everything decorative is named in `unsupported`.
 * Refuses only what cannot be read at all: no `flowchart`/`graph` header, text past the limits.
 */
export function parseMermaidFlowchart(text: string): MermaidParse {
  if (typeof text !== 'string') return { ok: false, error: 'That is not text.' };
  if (text.length > MERMAID_LIMITS.textLength) {
    return { ok: false, error: `That text is ${(text.length / 1024).toFixed(0)} KB. Draft Canvas reads flowcharts up to ${MERMAID_LIMITS.textLength / 1024} KB.` };
  }
  const unsupported = new Unsupported();
  const unfenced = unfence(text);
  // One diagram per import: the rest of a Markdown file's Mermaid blocks are named, not dropped silently.
  const others = otherFencedBlocks(text);
  if (others > 0) unsupported.add(others === 1 ? 'another Mermaid block in the file (not imported)' : `${others} other Mermaid blocks in the file (not imported)`);
  const named = frontMatterTitle(unfenced);
  const title = named ? cleanLabel(named, unsupported) : undefined;
  const statements = linesOf(stripPreamble(unfenced)).flatMap(statementsOf);
  if (statements.length === 0) return { ok: false, error: 'There is no flowchart in that text.' };

  const header = HEADER.exec(statements[0]!);
  if (!header) {
    const word = statements[0]!.split(/\s+/)[0] ?? '';
    const kind = /^(sequenceDiagram|classDiagram|stateDiagram|erDiagram|gantt|pie|journey|gitGraph|mindmap|timeline|quadrantChart|requirementDiagram|C4Context|C4Container|C4Component|xychart|block|sankey|zenuml|packet|kanban|architecture)/i.exec(word);
    if (kind) return { ok: false, error: `Draft Canvas imports Mermaid flowcharts; that is a ${kind[1]}.` };
    return { ok: false, error: 'That text does not start with "flowchart" or "graph", so it is not a Mermaid flowchart.' };
  }
  const direction = DIRECTIONS[(header[1] ?? 'TD').toUpperCase()]!;
  if (direction.note) unsupported.add(direction.note);

  const nodes = new Map<string, NodeRecord>();
  const subgraphs = new Map<string, SubgraphRecord>();
  const relationships: { from: string; to: string; arrow: Arrow }[] = [];
  /** Where each ordered pair's one connector is in `relationships` — a diagram has one line per pair. */
  const pairAt = new Map<string, number>();
  const stack: string[] = [];
  /** Every subgraph the chart will name: an arrow may point at one before it is written, and was given
   *  a shape of its own that nothing in the chart says. */
  const boundaries = new Set(statements.filter((statement) => SUBGRAPH.test(statement)).map((statement) => readSubgraphHeader(statement, new Unsupported()).id));

  const declare = (ref: NodeRef): NodeRecord | null => {
    const group = stack.length ? stack[stack.length - 1] : undefined;
    let node = nodes.get(ref.id);
    if (!node) {
      if (boundaries.has(ref.id)) return null;
      if (nodes.size >= MERMAID_LIMITS.nodes) throw new Limit(`This flowchart has more than ${MERMAID_LIMITS.nodes} shapes; Draft Canvas imports up to ${MERMAID_LIMITS.nodes} at a time.`);
      node = { id: ref.id, type: ref.type ?? 'service', label: ref.label ?? ref.id, shaped: ref.type !== undefined, group };
      nodes.set(ref.id, node);
      return node;
    }
    // A later declaration with a shape is what Mermaid shows; a bare mention changes nothing. A
    // node first seen outside any subgraph joins the first one that names it, as Mermaid draws it.
    if (ref.type !== undefined) {
      node.type = ref.type;
      node.label = ref.label ?? node.label;
      node.shaped = true;
    }
    if (!node.group && group) node.group = group;
    return node;
  };

  try {
    /** Inside an `accDescr { … }` that runs over several lines: words about the chart, not its shapes. */
    let describing = false;
    for (const statement of statements.slice(1)) {
      if (describing || /^accDescr\s*\{/.test(statement)) {
        unsupported.add(IGNORED_NAMES.accDescr!);
        describing = !statement.includes('}');
        continue;
      }
      if (/^end$/i.test(statement)) {
        stack.pop();
        continue;
      }
      if (SUBGRAPH.test(statement)) {
        const { id, label } = readSubgraphHeader(statement, unsupported);
        if (stack.length >= MERMAID_LIMITS.groupDepth) {
          // Too deep to keep as a boundary: it still has an `end`, so it still takes a place on the
          // stack — as the boundary it sits in, so what is declared inside lands there.
          unsupported.add(`subgraphs nested more than ${MERMAID_LIMITS.groupDepth} deep (the shapes inside are kept in the ${MERMAID_LIMITS.groupDepth}th)`);
          stack.push(stack[stack.length - 1]!);
          continue;
        }
        if (!subgraphs.has(id)) {
          if (subgraphs.size >= MERMAID_LIMITS.groups) throw new Limit(`This flowchart has more than ${MERMAID_LIMITS.groups} subgraphs; Draft Canvas imports up to ${MERMAID_LIMITS.groups} at a time.`);
          subgraphs.set(id, { id, label: label || id, parent: stack.length ? stack[stack.length - 1] : undefined });
        }
        stack.push(id);
        continue;
      }
      const ignored = IGNORED.exec(statement);
      if (ignored) {
        unsupported.add(IGNORED_NAMES[ignored[1]!]!);
        continue;
      }
      const first = readNodeGroup(statement, unsupported);
      if (!first) {
        unsupported.add(`a line that couldn’t be read: "${statement.slice(0, 40)}"`);
        continue;
      }
      /** A shape, or the subgraph an arrow names: the arrow then ends at the boundary. */
      const end = (ref: NodeRef) => declare(ref) ?? { id: ref.id };
      let sources = first.refs.map(end);
      let rest = first.rest;
      for (;;) {
        const arrow = readArrow(rest, unsupported);
        if (!arrow) break;
        const next = readNodeGroup(arrow.rest, unsupported);
        if (!next) {
          unsupported.add(`an arrow with nothing after it: "${statement.slice(0, 40)}"`);
          break;
        }
        const targets = next.refs.map(end);
        for (const from of sources) {
          for (const to of targets) {
            if (arrow.arrow.invisible) {
              unsupported.add('invisible links (~~~)');
              continue;
            }
            // The agent's reader refuses a relationship to itself, and that refusal failed the
            // whole import for one retry loop.
            if (from.id === to.id) {
              unsupported.add(`${from.id.slice(0, 40)} → ${to.id.slice(0, 40)}: a connector from a shape to itself`);
              continue;
            }
            // A diagram draws one connector per ordered pair (the agent's reader refuses a second), and
            // Mermaid happily draws `A -->|read| B` beside `A -->|write| B`. They become one, labels
            // joined, and the import says so — refusing the whole chart over it was the old behaviour.
            const pair = `${from.id}\u0000${to.id}`;
            const earlier = pairAt.get(pair);
            if (earlier !== undefined) {
              mergeArrow(relationships[earlier]!.arrow, arrow.arrow);
              unsupported.add(`more than one arrow from ${from.id.slice(0, 40)} to ${to.id.slice(0, 40)} (drawn as one connector, labels joined)`);
              continue;
            }
            if (relationships.length >= MERMAID_LIMITS.relationships) throw new Limit(`This flowchart has more than ${MERMAID_LIMITS.relationships} arrows; Draft Canvas imports up to ${MERMAID_LIMITS.relationships} at a time.`);
            pairAt.set(pair, relationships.length);
            relationships.push({ from: from.id, to: to.id, arrow: { ...arrow.arrow } });
          }
        }
        sources = targets;
        rest = next.rest;
      }
      if (rest.trim() !== '') unsupported.add(`text after a shape that couldn’t be read: "${rest.trim().slice(0, 40)}"`);
    }
  } catch (error) {
    if (error instanceof Limit) return { ok: false, error: error.message };
    throw error;
  }

  if (nodes.size === 0) return { ok: false, error: 'That flowchart declares no shapes.' };

  // Mermaid ids are free text; the agent's are not. Every id is renumbered, in order of appearance,
  // and the labels carry the names.
  const nodeIds = new Map<string, string>();
  let n = 0;
  for (const id of nodes.keys()) nodeIds.set(id, `n${(n += 1)}`);
  const groupIds = new Map<string, string>();
  let g = 0;
  for (const id of subgraphs.keys()) groupIds.set(id, `g${(g += 1)}`);

  /** Whether `id` stands in the subgraph `inside`: an arrow between the two says nothing. */
  const standsIn = (id: string, inside: string) => {
    const seen = new Set<string>();
    for (let at = nodes.get(id)?.group ?? subgraphs.get(id)?.parent; at && !seen.has(at); at = subgraphs.get(at)?.parent) {
      if (at === inside) return true;
      seen.add(at);
    }
    return false;
  };
  const endOf = (id: string) => nodeIds.get(id) ?? groupIds.get(id);
  const drawable = relationships.filter(({ from, to }) => {
    if (!endOf(from) || !endOf(to)) unsupported.add('arrows to or from a subgraph nested too deep to keep');
    else if (standsIn(from, to) || standsIn(to, from)) unsupported.add('arrows between a subgraph and what is inside it');
    else return true;
    return false;
  });

  const groups: MermaidGroup[] = [];
  for (const sub of subgraphs.values()) {
    const group: MermaidGroup = { id: groupIds.get(sub.id)!, label: fit(sub.label, MERMAID_LIMITS.groupLabelLength, unsupported), kind: 'group' };
    if (sub.parent) group.parent = groupIds.get(sub.parent)!;
    groups.push(group);
  }

  const elements: MermaidElement[] = [];
  for (const node of nodes.values()) {
    const element: MermaidElement = { id: nodeIds.get(node.id)!, type: node.type, label: fit(node.label || node.id, MERMAID_LIMITS.labelLength, unsupported) };
    if (node.group) element.group = groupIds.get(node.group)!;
    elements.push(element);
  }

  let e = 0;
  const out: MermaidRelationship[] = drawable.map(({ from, to, arrow }) => {
    const relationship: MermaidRelationship = { id: `e${(e += 1)}`, from: endOf(from)!, to: endOf(to)! };
    if (arrow.label) relationship.label = fit(arrow.label, MERMAID_LIMITS.relationshipLabelLength, unsupported);
    if (arrow.dotted) relationship.async = true;
    if (!arrow.headed) relationship.directed = false;
    if (arrow.bidirectional) unsupported.add('two-headed arrows (drawn one way)');
    if (arrow.marker) unsupported.add('circle and cross arrowheads (drawn as plain arrows)');
    return relationship;
  });

  // A file name or a front-matter line can be any length; a title is held to what a diagram keeps.
  const heading = cleanTitle(title ?? '', DEFAULT_IMPORT_TITLE);
  if (title && heading !== title.trim()) unsupported.add(`a title longer than ${LIMITS.maxTitleLength} characters (shortened)`);
  return {
    ok: true,
    create: {
      title: heading,
      nodes: elements,
      relationships: out,
      groups,
      layout: { direction: direction.direction, allowDegraded: true },
    },
    unsupported: unsupported.items,
  };
}
