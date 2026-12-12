import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { builtinFindings } from '../src/checks/rules';
import { roomsOf } from '../src/depth/tree';
import { escapeLegacyText, migrateToCurrent } from '../src/document/migrate';
import { CURRENT_VERSION, type DraftDocument } from '../src/document/types';
import { parseDocument, realRepairs } from '../src/document/validate';
import { deserializeDocument, serializeDocument } from '../src/export/project';
import { modelOf } from '../src/model/model';
import { renderDocumentSvg } from '../src/render/svg/document';

/**
 * Real files written by Draft Canvas 1.x (see `fixtures/v1-files/README.md` for where each one came
 * from) must open in 2.x meaning what they meant: the same shapes, connectors, flows, steps, open
 * points and rooms under the same ids and words, nothing 2.x-only made up for them, and a file that
 * settles after one pass. They are copied byte for byte from the 1.x line and never regenerated.
 */

const DIR = join(__dirname, 'fixtures', 'v1-files');

/** The last document format a 1.x build reads (`CURRENT_VERSION` on `main`, release 1.22.1). */
const V1_LAST_VERSION = 34;

type Raw = Record<string, unknown>;

const FILES = readdirSync(DIR)
  .filter((name) => name.endsWith('.draftcanvas'))
  .sort();

const isRecord = (value: unknown): value is Raw => !!value && typeof value === 'object' && !Array.isArray(value);
const list = (value: unknown): Raw[] => (Array.isArray(value) ? value.filter(isRecord) : []);

/** Every graph of a raw file, outermost first: the file itself and each non-empty `inside`. */
function rawGraphs(file: Raw): Raw[] {
  const graphs: Raw[] = [];
  const visit = (graph: Raw) => {
    graphs.push(graph);
    for (const node of list(graph.nodes)) {
      if (isRecord(node.inside) && list(node.inside.nodes).length > 0) visit(node.inside);
    }
  };
  visit(file);
  return graphs;
}

interface Census {
  shapes: number;
  connectors: number;
  flows: number;
  steps: number;
  openPoints: number;
  rooms: number;
  ink: number;
  attachments: number;
  linkedJunctions: number;
}

function rawCensus(file: Raw): Census {
  const graphs = rawGraphs(file);
  const nodes = graphs.flatMap((g) => list(g.nodes));
  const edges = graphs.flatMap((g) => list(g.edges));
  const flows = graphs.flatMap((g) => list(g.flows));
  return {
    shapes: nodes.length,
    connectors: edges.length,
    flows: flows.length,
    steps: flows.reduce((sum, flow) => sum + list(flow.steps).length, 0),
    openPoints: list(file.openPoints).length,
    rooms: graphs.length - 1,
    ink: graphs.reduce((sum, g) => sum + list(g.ink).length, 0),
    attachments: [...nodes, ...edges].reduce((sum, el) => sum + list(el.attachments).length, 0),
    linkedJunctions: nodes.filter((n) => typeof n.link === 'string').length,
  };
}

function parsedCensus(file: DraftDocument): Census {
  const rooms = roomsOf(file);
  const nodes = rooms.flatMap((r) => r.graph.nodes);
  const edges = rooms.flatMap((r) => r.graph.edges);
  const flows = rooms.flatMap((r) => r.graph.flows);
  return {
    shapes: nodes.length,
    connectors: edges.length,
    flows: flows.length,
    steps: flows.reduce((sum, flow) => sum + flow.steps.length, 0),
    openPoints: file.openPoints?.length ?? 0,
    rooms: rooms.length - 1,
    ink: rooms.reduce((sum, r) => sum + (r.graph.ink?.length ?? 0), 0),
    attachments: [...nodes, ...edges].reduce((sum, el) => sum + (el.attachments?.length ?? 0), 0),
    linkedJunctions: nodes.filter((n) => typeof n.link === 'string').length,
  };
}

/**
 * Fields 2.x added. Each one found in the output must have been in the 1.x file at the same place.
 * Places are written with ids for elements that have one, so a reordered list still matches.
 */
const TWO_X_FIELDS = new Set([
  'same', 'ownName', 'proposed', 'sources', 'evidence', 'confirmed', 'owner', 'links',
  'note', 'frame', 'enter', 'show', 'buildUp', 'replies', 'style',
]);

function twoXPlaces(value: unknown, at = '$', out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    value.forEach((item, index) => {
      const key = isRecord(item) && typeof item.id === 'string' ? item.id : String(index);
      twoXPlaces(item, `${at}[${key}]`, out);
    });
  } else if (isRecord(value)) {
    for (const [key, child] of Object.entries(value)) {
      if (TWO_X_FIELDS.has(key)) out.add(`${at}.${key}`);
      // Inside a style everything is the style's own vocabulary (a scheme's `note` colour, say).
      if (key !== 'style') twoXPlaces(child, `${at}.${key}`, out);
    }
  }
  return out;
}

/** The words a 1.x file holds, by element id, as 2.x should read them. */
function rawWords(file: Raw): Map<string, string | undefined> {
  const version = typeof file.version === 'number' ? file.version : 1;
  const words = new Map<string, string | undefined>();
  // v21 made Text Markdown: Text written before it is escaped so it reads the same (`migrate.ts`).
  const text = (item: Raw) =>
    version <= 20 && item.type === 'text' && typeof item.text === 'string' && item.text !== ''
      ? escapeLegacyText(item.text)
      : (item.text as string | undefined);
  for (const graph of rawGraphs(file)) {
    for (const node of list(graph.nodes)) {
      words.set(`node:${node.id}`, text(node));
      for (const att of list(node.attachments)) words.set(`att:${att.id}`, text(att));
    }
    for (const edge of list(graph.edges)) {
      let label = edge.label as string | undefined;
      // v18 turned a `writes` connector labelled "reads / writes" into `readsWrites`, label cleared.
      const writes = edge.semantic === 'writes' || (version <= 13 && edge.semantic === 'projects');
      if (version <= 17 && writes && typeof label === 'string' && /^reads\s*\/\s*writes$/i.test(label.trim())) label = undefined;
      words.set(`edge:${edge.id}`, label);
      for (const att of list(edge.attachments)) words.set(`att:${att.id}`, text(att));
    }
    for (const flow of list(graph.flows)) {
      words.set(`flow:${flow.id}`, flow.title as string | undefined);
      for (const step of list(flow.steps)) words.set(`step:${flow.id}/${step.id}`, step.caption as string | undefined);
    }
  }
  for (const point of list(file.openPoints)) words.set(`point:${point.id}`, point.context as string | undefined);
  return words;
}

function parsedWords(file: DraftDocument): Map<string, string | undefined> {
  const words = new Map<string, string | undefined>();
  for (const { graph } of roomsOf(file)) {
    for (const node of graph.nodes) {
      words.set(`node:${node.id}`, node.text);
      for (const att of node.attachments ?? []) words.set(`att:${att.id}`, att.text);
    }
    for (const edge of graph.edges) {
      words.set(`edge:${edge.id}`, edge.label);
      for (const att of edge.attachments ?? []) words.set(`att:${att.id}`, att.text);
    }
    for (const flow of graph.flows) {
      words.set(`flow:${flow.id}`, flow.title);
      for (const step of flow.steps) words.set(`step:${flow.id}/${step.id}`, step.caption);
    }
  }
  for (const point of file.openPoints ?? []) words.set(`point:${point.id}`, point.context);
  return words;
}

/** Empty text and absent text are the same statement; the file format writes neither. */
const plain = (map: Map<string, string | undefined>) =>
  Object.fromEntries([...map].map(([key, value]) => [key, value === '' ? undefined : value]));

function open(name: string) {
  const text = readFileSync(join(DIR, name), 'utf8');
  const raw = JSON.parse(text) as Raw;
  const parsed = parseDocument(text);
  if (!parsed.ok) throw new Error(`${name}: ${parsed.error}`);
  return { raw, document: parsed.document, repairs: parsed.repairs };
}

describe('Draft Canvas 1.x files open in 2.x', () => {
  it('has a representative set of 1.x files', () => {
    expect(FILES.length).toBeGreaterThanOrEqual(6);
    const versions = FILES.map((name) => (JSON.parse(readFileSync(join(DIR, name), 'utf8')) as Raw).version as number);
    expect(new Set(versions).size).toBeGreaterThanOrEqual(4);
    for (const version of versions) expect(version).toBeLessThanOrEqual(V1_LAST_VERSION);
  });

  describe.each(FILES)('%s', (name) => {
    it('opens without repairs, at the current version', () => {
      const { raw, document, repairs } = open(name);
      expect(raw.version).toBeLessThanOrEqual(V1_LAST_VERSION);
      expect(realRepairs(repairs)).toEqual([]);
      expect(JSON.parse(serializeDocument(document)).version).toBe(CURRENT_VERSION);
    });

    it('settles in one pass: migrating and parsing the saved file again changes nothing', () => {
      const { document } = open(name);
      const saved = serializeDocument(document);
      const again = migrateToCurrent(JSON.parse(saved) as Raw);
      expect(again.applied).toEqual([]);
      const reparsed = deserializeDocument(saved);
      if (!reparsed.ok) throw new Error(reparsed.error);
      expect(reparsed.repairs).toEqual([]);
      expect(serializeDocument(reparsed.document)).toBe(saved);
    });

    it('keeps what the drawing says: counts, ids and words', () => {
      const { raw, document } = open(name);
      expect(parsedCensus(document)).toEqual(rawCensus(raw));

      const graphs = rawGraphs(raw);
      const rooms = roomsOf(document);
      const ids = (items: { id: string }[]) => new Set(items.map((item) => item.id));
      const nodeIds = ids(rooms.flatMap((r) => r.graph.nodes));
      const edgeIds = ids(rooms.flatMap((r) => r.graph.edges));
      const flowIds = ids(rooms.flatMap((r) => r.graph.flows));
      for (const node of graphs.flatMap((g) => list(g.nodes))) expect(nodeIds).toContain(node.id);
      for (const edge of graphs.flatMap((g) => list(g.edges))) expect(edgeIds).toContain(edge.id);
      for (const flow of graphs.flatMap((g) => list(g.flows))) expect(flowIds).toContain(flow.id);
      const pointIds = ids(document.openPoints ?? []);
      for (const point of list(raw.openPoints)) expect(pointIds).toContain(point.id);

      expect(plain(parsedWords(document))).toEqual(plain(rawWords(raw)));
      expect(document.metadata.id).toBe((raw.metadata as Raw).id);
      expect(document.metadata.title).toBe((raw.metadata as Raw).title);
    });

    it('invents nothing 2.x added, and stamps no style', () => {
      const { raw, document } = open(name);
      const saved = JSON.parse(serializeDocument(document)) as Raw;
      const before = twoXPlaces(raw);
      const invented = [...twoXPlaces(saved)].filter((place) => !before.has(place));
      expect(invented).toEqual([]);
      if (raw.style === undefined) {
        expect(document.style).toBeUndefined();
        expect('style' in saved).toBe(false);
      } else {
        expect(saved.style).toEqual(raw.style);
      }
    });

    it('reads as an architecture, checks and draws', () => {
      const { document } = open(name);
      expect(() => modelOf(document)).not.toThrow();
      expect(() => builtinFindings(document)).not.toThrow();
      const { svg, width, height } = renderDocumentSvg(document);
      expect(svg.startsWith('<svg')).toBe(true);
      expect(width).toBeGreaterThan(0);
      expect(height).toBeGreaterThan(0);
    });
  });
});

describe('a 1.x build refuses a 2.x file', () => {
  // The 1.x reader is not in this tree (it lives on `main`), so this holds the two halves of its
  // refusal that are: 1.22.1's `migrateToCurrent` refuses any `version > 34` as `newer`, and every
  // file 2.x writes carries a version above that. The rule itself is unchanged here, shown below.
  it('writes a version no 1.x build reads', () => {
    expect(CURRENT_VERSION).toBeGreaterThan(V1_LAST_VERSION);
    for (const name of FILES) {
      expect(JSON.parse(serializeDocument(open(name).document)).version).toBeGreaterThan(V1_LAST_VERSION);
    }
  });

  it('refuses a file newer than the build as newer, not as damaged', () => {
    const saved = JSON.parse(serializeDocument(open(FILES[0]!).document)) as Raw;
    const result = parseDocument(JSON.stringify({ ...saved, version: CURRENT_VERSION + 1 }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('newer');
  });
});
