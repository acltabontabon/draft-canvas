/**
 * A diagram's connected sources and the references that name them, as the file holds them (format
 * 37): an id and a name each and nothing else, root-only, the same bytes every time; and what each
 * way out of the app does with source references.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readDiagram } from '../src/agent/read';
import { embed, viewOf } from '../src/depth/tree';
import { decodeClipboard, encodeClipboard } from '../src/document/clipboardCodec';
import { EVIDENCE_LIMIT, isEvidence, parseEvidence } from '../src/document/evidence';
import { cloneDocumentAsNew, createDocument, createEdge, createNode } from '../src/document/factory';
import { LIMITS } from '../src/document/limits';
import { addEdges, addNodes, extractFragment, pasteFragment } from '../src/document/operations';
import { canonicalSources, citingKnownSources, normalizeSources, withoutSourceReferences, withSources } from '../src/document/sources';
import { CURRENT_VERSION, type DraftDocument, type SourceEvidence } from '../src/document/types';
import { parseDocument } from '../src/document/validate';
import { DEFAULT_DOCS_SETTINGS } from '../src/export/docs/marker';
import { docsBundle } from '../src/export/docs/bundle';
import { documentChunk, readDocumentFromPng, readDocumentFromSvg, withDocumentChunk, withDocumentMetadata } from '../src/export/editable';
import { serializeDocument, serializeWithoutSources } from '../src/export/project';
import { unzipFiles } from '../src/export/zip';
import { historyText } from '../src/evolution/snapshot';
import { crc32 } from '../src/render/png/phys';
import { renderDocumentSvg } from '../src/render/svg/document';
import { buildBackup } from '../src/storage/backup';
import { MemoryRepository } from '../src/storage/MemoryRepository';
import { evidenceKey, modelOf } from '../src/model';
import { decodeShareLink, encodeShareLink } from '../src/share/link';
import { __resetInteraction, fileOf, useEditorStore } from '../src/store/editorStore';

// No icon fetches in a unit test: the picture is the renderer's alone.
vi.mock('../src/nodes/technology', async (original) => ({ ...(await original<object>()), loadTechnologyIcons: vi.fn(async () => {}) }));

/** The smallest PNG there is: signature, IHDR, one IDAT, IEND. */
function tinyPng(): Uint8Array<ArrayBuffer> {
  const chunk = (type: string, data: number[]) => {
    const body = new Uint8Array(4 + data.length);
    body.set([...type].map((c) => c.charCodeAt(0)), 0);
    body.set(data, 4);
    const out = new Uint8Array(4 + body.length + 4);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    out.set(body, 4);
    view.setUint32(4 + body.length, crc32(body));
    return out;
  };
  const parts = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', [0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]), chunk('IDAT', [0x78, 0x9c, 0x63, 0x60, 0x00, 0x00, 0x00, 0x02, 0x00, 0x01]), chunk('IEND', [])];
  const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const seen = (path: string, extra: Partial<SourceEvidence> = {}): SourceEvidence => ({ path, basis: 'observed', ...extra });
const FULL: SourceEvidence = { path: 'src/orders/Api.java', basis: 'inferred', symbol: 'OrdersApi', commit: 'a1b2c3d', line: 12, explanation: 'Declared as a controller.', source: 'src_shop', dirty: true, via: 'spring/1' };

function cited(): DraftDocument {
  let file = createDocument('Cited');
  file = { ...file, metadata: { ...file.metadata, id: 'd_cited', createdAt: 1, updatedAt: 2 } };
  file = addNodes(file, [
    { ...createNode({ id: 'n_api', type: 'service', text: 'Orders API', x: 0, y: 0 }), evidence: [FULL, seen('deploy/compose.yml', { source: 'src_ops', via: 'compose/1' })] },
    createNode({ id: 'n_db', type: 'database', text: 'Orders DB', x: 400, y: 0 }),
  ]);
  file = addEdges(file, [{ ...createEdge({ id: 'e_rw', source: 'n_api', target: 'n_db' }), evidence: [seen('src/orders/Repo.java', { source: 'src_shop' })] }]);
  file = embed(file, ['n_api'], { ...viewOf(file, ['n_api'])!, nodes: [{ ...createNode({ id: 'n_ctl', type: 'component', text: 'Controller', x: 0, y: 0 }), evidence: [seen('src/orders/Controller.java', { source: 'src_shop' })] }] });
  return withSources(file, [
    { id: 'src_shop', name: 'shop' },
    { id: 'src_ops', name: 'ops' },
  ]);
}

const reopened = (file: DraftDocument): DraftDocument => {
  const parsed = parseDocument(serializeDocument(file));
  if (!parsed.ok) throw new Error(parsed.error);
  expect(parsed.repairs).toEqual([]);
  return parsed.document;
};
const mentions = (text: string): boolean => /evidence|"sources"|src_shop|src_ops|Api\.java|compose\.yml|Repo\.java|Controller\.java|a1b2c3d|spring\/1/.test(text);

describe('document format 37, and 38 after it', () => {
  it('writes the sources and the references that name them, and reads them back the same', () => {
    expect(CURRENT_VERSION).toBeGreaterThanOrEqual(38);
    const file = cited();
    const text = serializeDocument(file);
    const json = JSON.parse(text);
    expect(json.version).toBe(CURRENT_VERSION);
    // Id order, id then name, at the end of the file: the one written form.
    expect(json.sources).toEqual([{ id: 'src_ops', name: 'ops' }, { id: 'src_shop', name: 'shop' }]);
    expect(Object.keys(json).at(-1)).toBe('sources');
    expect(Object.keys(json.sources[0])).toEqual(['id', 'name']);
    expect(json.nodes[0].evidence[0]).toEqual({ basis: 'inferred', commit: 'a1b2c3d', dirty: true, explanation: 'Declared as a controller.', line: 12, path: 'src/orders/Api.java', source: 'src_shop', symbol: 'OrdersApi', via: 'spring/1' });
    const back = reopened(file);
    expect(back.sources).toEqual(json.sources);
    expect(back.nodes[0]!.evidence).toEqual(file.nodes[0]!.evidence);
    expect(back.nodes[0]!.inside!.nodes[0]!.evidence).toEqual([seen('src/orders/Controller.java', { source: 'src_shop' })]);
    expect(serializeDocument(back)).toBe(text);
  });

  it('writes a diagram that is connected to nothing exactly as it always did', () => {
    const plain = addNodes(createDocument('Plain'), [{ ...createNode({ id: 'n', type: 'service', x: 0, y: 0 }), evidence: [seen('src/a.ts', { symbol: 'A', line: 3 })] }]);
    const text = serializeDocument(plain);
    expect(text).not.toContain('"sources"');
    expect('sources' in reopened(plain)).toBe(false);
    expect(JSON.parse(text).nodes[0].evidence).toEqual([{ basis: 'observed', line: 3, path: 'src/a.ts', symbol: 'A' }]);
    expect('sources' in withSources(cited(), [])).toBe(false);
    expect('sources' in withSources(cited(), undefined)).toBe(false);
  });

  it('opens a file from the version before with nothing to change in it', () => {
    const plain = addNodes(createDocument('Before'), [{ ...createNode({ id: 'n', type: 'service', x: 0, y: 0 }), evidence: [seen('src/a.ts')] }]);
    const old = { ...JSON.parse(serializeDocument(plain)), version: 36 };
    const parsed = parseDocument(JSON.stringify(old));
    if (!parsed.ok) throw new Error(parsed.error);
    expect(parsed.document.version).toBe(CURRENT_VERSION);
    expect(serializeDocument(parsed.document)).toBe(serializeDocument(plain));
    // And a file from a build that knows more than this one is refused, not half-read.
    expect(parseDocument(JSON.stringify({ ...old, version: CURRENT_VERSION + 1 })).ok).toBe(false);
  });

  it('keeps the list in one order however it was put together', () => {
    const a = withSources(createDocument('A'), [{ id: 'src_b', name: 'b' }, { id: 'src_a', name: 'a' }, { id: 'src_c', name: 'c' }]);
    const b = withSources(createDocument('A'), [{ id: 'src_c', name: 'c' }, { id: 'src_a', name: 'a' }, { id: 'src_b', name: 'b' }]);
    expect(a.sources).toEqual(b.sources);
    expect(a.sources!.map((source) => source.id)).toEqual(['src_a', 'src_b', 'src_c']);
    expect(canonicalSources([{ name: 'z', id: 'src_z' }, { name: 'a', id: 'src_a' }])).toEqual([{ id: 'src_a', name: 'a' }, { id: 'src_z', name: 'z' }]);
    expect(canonicalSources([])).toBeUndefined();
    // The same list is the same file: nothing to save, nothing to undo.
    expect(withSources(a, [{ id: 'src_c', name: 'c' }, { id: 'src_b', name: 'b' }, { id: 'src_a', name: 'a' }])).toBe(a);
  });

  it('keeps an id and a name of each source, and nothing else that is written beside them', () => {
    const hostile = [
      { id: 'src_ok', name: '  shop\u0007\n  api  ', path: '/Users/someone/shop', remote: 'git@example.com:shop/shop.git', commit: 'a1b2c3d', url: 'https://token@example.com' },
      { id: 'src_ok', name: 'the same id again' },
      { id: '', name: 'no id' },
      { id: ' padded ', name: 'x' },
      { id: 'ctl\u0000', name: 'x' },
      { id: 'x'.repeat(LIMITS.maxIdLength + 1), name: 'x' },
      { name: 'no id at all' },
      'src_string',
      null,
      ['src_array'],
      { id: 'src_long', name: 'n'.repeat(500) },
      { id: 'src_unnamed' },
      { id: 'src_number', name: 42 },
    ];
    const { sources, repairs } = normalizeSources(hostile);
    expect(sources).toEqual([
      { id: 'src_long', name: 'n'.repeat(LIMITS.maxSourceNameLength) },
      { id: 'src_number', name: 'Source' },
      { id: 'src_ok', name: 'shop api' },
      { id: 'src_unnamed', name: 'Source' },
    ]);
    expect(repairs).toHaveLength(1);
    expect(JSON.stringify(sources)).not.toMatch(/Users|git@|a1b2c3d|token/);
    // Through a file, the same.
    const parsed = parseDocument(JSON.stringify({ ...JSON.parse(serializeDocument(createDocument('H'))), sources: hostile }));
    expect(parsed.ok && parsed.document.sources).toEqual(sources);
    expect(normalizeSources('nope')).toEqual({ repairs: ['Left out a list of connected sources that couldn’t be read.'] });
    expect(normalizeSources({ __proto__: { length: 3 } }).sources).toBeUndefined();
    expect(normalizeSources(undefined)).toEqual({ repairs: [] });
  });

  it('bounds the list, without walking a huge one', () => {
    const many = Array.from({ length: 1000 }, (_unused, index) => ({ id: `src_${String(index).padStart(4, '0')}`, name: `s${index}` }));
    const { sources, repairs } = normalizeSources(many);
    expect(sources).toHaveLength(LIMITS.maxSources);
    expect(repairs[0]).toContain(String(1000 - LIMITS.maxSources));
    let touched = 0;
    const huge = new Proxy(new Array(5_000_000), { get: (target, key) => (typeof key === 'string' && /^\d+$/.test(key) && (touched += 1), Reflect.get(target, key)) });
    normalizeSources(huge);
    expect(touched).toBeLessThanOrEqual(LIMITS.maxSources * 4);
  });

  it('reads sources at the root only, and carries them back out of a room', () => {
    const file = cited();
    // A room is handed the file's list, and nothing inside a shape can carry one of its own.
    const room = viewOf(file, ['n_api'])!;
    expect(room.sources).toBe(file.sources);
    const withInner = JSON.parse(serializeDocument(file));
    withInner.nodes[0].inside.sources = [{ id: 'src_inner', name: 'inner' }];
    const parsed = parseDocument(JSON.stringify(withInner));
    expect(parsed.ok && JSON.stringify(parsed.document.nodes[0]!.inside)).not.toContain('src_inner');

    // Connected, renamed and disconnected while inside a shape: it is the file's.
    const added = embed(file, ['n_api'], withSources(room, [...room.sources!, { id: 'src_new', name: 'new' }]));
    expect(added.sources!.map((source) => source.id)).toEqual(['src_new', 'src_ops', 'src_shop']);
    expect(added.nodes[0]!.inside!.nodes).toBe(file.nodes[0]!.inside!.nodes);
    const cleared = embed(file, ['n_api'], withSources(room, []));
    expect('sources' in cleared).toBe(false);
    // Nothing changed is nothing changed, at any depth.
    expect(embed(file, ['n_api'], room)).toBe(file);
  });

  it('holds an entry to its new fields as strictly as to the old ones', () => {
    expect(isEvidence(FULL)).toBe(true);
    for (const bad of [
      { ...FULL, source: '' },
      { ...FULL, source: ' src ' },
      { ...FULL, source: 'src\u0000' },
      { ...FULL, source: 'x'.repeat(LIMITS.maxIdLength + 1) },
      { ...FULL, source: 12 },
      { ...FULL, dirty: false },
      { ...FULL, dirty: 'true' },
      { ...FULL, via: 'Spring/1' },
      { ...FULL, via: 'spring' },
      { ...FULL, via: 'spring/0' },
      { ...FULL, via: 'spring/1; rm -rf /' },
      { ...FULL, via: '../../etc/1' },
      { ...FULL, root: '/Users/someone/shop' },
      { ...FULL, basis: 'runtime' },
    ]) {
      expect(isEvidence(bad), JSON.stringify(bad)).toBe(false);
    }
    expect(parseEvidence(Array.from({ length: 20 }, (_unused, index) => seen(`f${index}.ts`, { source: 'src_shop' })))).toHaveLength(EVIDENCE_LIMIT);
  });

  it('keeps each reference its own: the same place cited from two sources is two entries', () => {
    const one = seen('docker-compose.yml', { symbol: 'db', source: 'src_shop', via: 'compose/1' });
    const two = seen('docker-compose.yml', { symbol: 'db', source: 'src_ops', via: 'compose/1' });
    expect(evidenceKey(one)).not.toBe(evidenceKey(two));
    expect(evidenceKey(one)).not.toBe(evidenceKey({ ...one, dirty: true }));
    expect(evidenceKey(one)).not.toBe(evidenceKey({ ...one, via: 'compose/2' }));
    const file = addNodes(createDocument('Two'), [{ ...createNode({ id: 'n', type: 'database', text: 'db', x: 0, y: 0 }), evidence: [one, two] }]);
    expect(reopened(file).nodes[0]!.evidence).toEqual([one, two]);
    expect(modelOf(file).entities.get('n')!.evidence).toEqual([one, two]);
  });

  it('duplicates a diagram with its list of sources as it is, under a new diagram id: the names survive, a connection does not', () => {
    // What Duplicate, an import of an id already stored, and a shared link's copy all do today.
    const original = cited();
    const copy = cloneDocumentAsNew(original, 'Copy');
    expect(copy.metadata.id).not.toBe(original.metadata.id);
    // The same ids and names, and nothing else: there is nothing else in a file to copy.
    expect(copy.sources).toEqual([{ id: 'src_ops', name: 'ops' }, { id: 'src_shop', name: 'shop' }]);
    expect(copy.sources).not.toBe(original.sources);
    expect(copy.nodes[0]!.evidence).toEqual(original.nodes[0]!.evidence);
    // So a source's id alone does not say which diagram's connection it is: only with the diagram's id does it.
    const connection = (file: DraftDocument) => file.sources!.map((source) => `${file.metadata.id}/${source.id}`);
    expect(connection(copy).some((key) => connection(original).includes(key))).toBe(false);
  });
});

describe('in the editor', () => {
  const store = useEditorStore;
  beforeEach(() => {
    __resetInteraction();
    store.setState({ document: addNodes(createDocument('Editor'), [createNode({ id: 'n', type: 'service', x: 0, y: 0, text: 'A' })]), path: [], outer: null, liveViewport: null, history: { past: [], future: [] }, selection: { nodes: [], edges: [] }, clipboard: null, revision: 0 });
  });

  it('takes connecting a source as an edit: one undo step, and none when nothing changed', () => {
    const connect = () => store.getState().apply('Connect a source', (doc) => withSources(doc, [...(doc.sources ?? []), { id: 'src_shop', name: 'shop' }]));
    connect();
    // Dropped as a write that changed nothing if the store did not know the field.
    expect(fileOf(store.getState()).sources).toEqual([{ id: 'src_shop', name: 'shop' }]);
    expect(store.getState().history.past).toHaveLength(1);
    connect();
    expect(store.getState().history.past).toHaveLength(1);
    store.getState().undo();
    expect('sources' in fileOf(store.getState())).toBe(false);
    store.getState().redo();
    expect(fileOf(store.getState()).sources).toEqual([{ id: 'src_shop', name: 'shop' }]);
  });
});

describe('what leaves the app, and what it carries of source references', () => {
  it('a read-only link carries none unless the person asked for them in that link', async () => {
    const file = cited();
    const before = serializeDocument(file);
    const plain = await encodeShareLink(file, 'https://example.test/app/');
    if (!('url' in plain)) throw new Error('Expected a link');
    const opened = await decodeShareLink(new URL(plain.url).hash);
    if (!opened?.ok) throw new Error('Expected the shared diagram');
    expect(mentions(serializeDocument(opened.document))).toBe(false);
    expect(opened.document.nodes).toHaveLength(2);
    expect(opened.document.nodes[0]!.inside!.nodes).toHaveLength(1);

    const chosen = await encodeShareLink(file, 'https://example.test/app/', undefined, undefined, { sources: true });
    if (!('url' in chosen)) throw new Error('Expected a link');
    const withThem = await decodeShareLink(new URL(chosen.url).hash);
    if (!withThem?.ok) throw new Error('Expected the shared diagram');
    expect(withThem.document.sources).toEqual([{ id: 'src_ops', name: 'ops' }, { id: 'src_shop', name: 'shop' }]);
    expect(withThem.document.nodes[0]!.evidence).toEqual(file.nodes[0]!.evidence);
    // A protected link is the same choice, encrypted.
    const secret = await encodeShareLink(file, 'https://example.test/app/', undefined, 'correct horse battery');
    if (!('url' in secret)) throw new Error('Expected a link');
    const unlocked = await decodeShareLink(new URL(secret.url).hash, 'correct horse battery');
    expect(unlocked?.ok && mentions(serializeDocument(unlocked.document))).toBe(false);
    // Making a link never changes the diagram.
    expect(serializeDocument(file)).toBe(before);
  });

  it('a copy exported without source references carries none, and the file itself carries them all', () => {
    const file = cited();
    const before = serializeDocument(file);
    const copy = serializeWithoutSources(file);
    expect(mentions(copy)).toBe(false);
    const parsed = parseDocument(copy);
    if (!parsed.ok) throw new Error(parsed.error);
    expect(parsed.repairs).toEqual([]);
    // Everything else is the diagram it was.
    expect(serializeDocument(parsed.document)).toBe(serializeDocument(withoutSourceReferences(file)));
    expect(parsed.document.nodes[0]!.inside!.nodes[0]!.text).toBe('Controller');
    expect(serializeDocument(file)).toBe(before);
    expect(mentions(before)).toBe(true);
  });

  it('an editable picture carries the diagram without its source references, unless they were asked for', () => {
    const file = cited();
    const before = serializeDocument(file);
    const picture = renderDocumentSvg(file).svg;
    const decoder = new TextDecoder();

    const svg = withDocumentMetadata(picture, file);
    expect(mentions(svg)).toBe(false);
    const fromSvg = readDocumentFromSvg(svg);
    if (!fromSvg?.ok) throw new Error('Expected the diagram back');
    expect(serializeDocument(fromSvg.document)).toBe(serializeWithoutSources(file));
    expect(fromSvg.document.nodes[0]!.inside!.nodes[0]!.text).toBe('Controller');

    const png = withDocumentChunk(tinyPng(), file);
    expect(mentions(decoder.decode(png))).toBe(false);
    expect(mentions(decoder.decode(documentChunk(file)))).toBe(false);
    const fromPng = readDocumentFromPng(png);
    expect(fromPng?.ok && serializeDocument(fromPng.document)).toBe(serializeWithoutSources(file));

    // Asked for, in this picture: the whole file, as it always was.
    const withThem = readDocumentFromSvg(withDocumentMetadata(picture, file, { sources: true }));
    expect(withThem?.ok && serializeDocument(withThem.document)).toBe(before);
    const pngWithThem = readDocumentFromPng(withDocumentChunk(tinyPng(), file, { sources: true }));
    expect(pngWithThem?.ok && serializeDocument(pngWithThem.document)).toBe(before);
    expect(serializeDocument(file)).toBe(before);
  });

  it('Use in docs hands over the picture and a source without source references, unless they were asked for', async () => {
    const file = cited();
    const before = serializeDocument(file);
    const decoder = new TextDecoder();
    const entries = unzipFiles(await docsBundle(file, DEFAULT_DOCS_SETTINGS));
    for (const entry of entries) expect(mentions(decoder.decode(entry.data)), entry.name).toBe(false);
    const source = decoder.decode(entries.find((entry) => entry.name.endsWith('.draftcanvas'))!.data);
    expect(source).toBe(serializeWithoutSources(file));

    const chosen = unzipFiles(await docsBundle(file, DEFAULT_DOCS_SETTINGS, { sources: true }));
    expect(decoder.decode(chosen.find((entry) => entry.name.endsWith('.draftcanvas'))!.data)).toBe(before);
    // The picture itself never embeds the diagram, either way.
    expect(mentions(decoder.decode(chosen.find((entry) => entry.name.endsWith('.svg'))!.data))).toBe(false);
    expect(serializeDocument(file)).toBe(before);
  });

  it('a backup and a diagram\u2019s history are the person\u2019s own store, and keep every reference', async () => {
    const file = cited();
    const repository = new MemoryRepository();
    await repository.save(file);
    const { bytes } = await buildBackup(repository);
    const kept = new TextDecoder().decode(unzipFiles(bytes).find((entry) => entry.name.endsWith('.draftcanvas'))!.data);
    const restored = parseDocument(kept);
    if (!restored.ok) throw new Error(restored.error);
    expect(restored.document.sources).toEqual(file.sources);
    expect(restored.document.nodes[0]!.evidence).toEqual(file.nodes[0]!.evidence);
    // What history records of a revision, and so what publishing it to Git sends.
    const revision = parseDocument(historyText(file));
    if (!revision.ok) throw new Error(revision.error);
    expect(revision.document.sources).toEqual(file.sources);
    expect(revision.document.nodes[0]!.inside!.nodes[0]!.evidence).toEqual(file.nodes[0]!.inside!.nodes[0]!.evidence);
    expect(revision.document.edges[0]!.evidence).toEqual(file.edges[0]!.evidence);
  });

  it('a copied fragment never carries the list of sources, and a reference pasted into another diagram loses the id of a source that is not its own', () => {
    const file = cited();
    const fragment = extractFragment(file, ['n_api', 'n_db']);
    const text = encodeClipboard(fragment);
    expect(text).not.toContain('"sources"');
    const decoded = decodeClipboard(text)!;
    expect(decoded).not.toHaveProperty('sources');

    // Into the diagram it came from: every reference as it was.
    const home = pasteFragment(file, decoded, { x: 0, y: 300 });
    const pastedHome = home.doc.nodes.find((node) => home.nodeIds.includes(node.id) && node.type === 'service')!;
    expect(pastedHome.evidence).toEqual(file.nodes[0]!.evidence);

    // Into another diagram, connected to one source of the same id and not the other.
    const other = withSources(createDocument('Other'), [{ id: 'src_ops', name: 'their ops' }]);
    const away = pasteFragment(other, decoded, { x: 0, y: 0 });
    const pasted = away.doc.nodes.find((node) => node.type === 'service')!;
    expect(pasted.evidence).toEqual([
      // Where in the code it points is kept; whose source that is, is not.
      { path: 'src/orders/Api.java', basis: 'inferred', symbol: 'OrdersApi', commit: 'a1b2c3d', line: 12, explanation: 'Declared as a controller.', dirty: true, via: 'spring/1' },
      seen('deploy/compose.yml', { source: 'src_ops', via: 'compose/1' }),
    ]);
    expect(pasted.inside!.nodes[0]!.evidence).toEqual([seen('src/orders/Controller.java')]);
    expect(away.doc.edges[0]!.evidence).toEqual([seen('src/orders/Repo.java')]);
    // The other diagram's own list is its own: nothing was added to it.
    expect(away.doc.sources).toEqual([{ id: 'src_ops', name: 'their ops' }]);
    // Into a diagram connected to nothing.
    const bare = pasteFragment(createDocument('Bare'), decoded, { x: 0, y: 0 });
    expect(JSON.stringify(bare.doc)).not.toMatch(/src_shop|src_ops/);
    expect('sources' in bare.doc).toBe(false);
    // The fragment handed in is not changed by any of it.
    expect(decoded.nodes[0]!.evidence).toEqual(file.nodes[0]!.evidence);
    expect(citingKnownSources(decoded, file.sources)).toBe(decoded);
  });

  it('an agent’s read returns evidence where it always has, and the sources as an id and a name each', () => {
    const file = cited();
    const read = readDiagram(file, {}, 'f:1', 'd') as Record<string, unknown>;
    expect(read.sources).toEqual([{ id: 'src_ops', name: 'ops' }, { id: 'src_shop', name: 'shop' }]);
    const elements = read.elements as { id: string; evidence?: unknown }[];
    expect(elements.find((element) => element.id === 'n_api')!.evidence).toEqual(file.nodes[0]!.evidence);
    expect(elements.find((element) => element.id === 'n_db')).not.toHaveProperty('evidence');
    expect((read.relationships as { evidence?: unknown }[])[0]!.evidence).toEqual(file.edges[0]!.evidence);
    // Nowhere else in the read, and nothing but the two fields of a source.
    const { elements: _elements, relationships: _relationships, sources: _sources, ...rest } = read;
    expect(JSON.stringify(rest)).not.toMatch(/src_shop|src_ops|Api\.java|"evidence"/);
    // A diagram connected to nothing reads exactly as it did: no `sources` at all.
    expect(readDiagram(withoutSourceReferences(file), {}, 'f:1', 'd')).not.toHaveProperty('sources');
    // Read from inside a shape, the list is still the file's.
    expect((readDiagram(file, { view: { inside: ['n_api'] } }, 'f:1', 'd') as Record<string, unknown>).sources).toEqual(read.sources);
  });

  it('a diagnostic report carries no reference and no source, whatever a failure was about', async () => {
    vi.resetModules();
    const { logDiagnostic, diagnosticReport } = await import('../src/lib/diagnostics');
    // As the app is shipped: a development build prints what failed to its own console.
    vi.stubEnv('DEV', false);
    const output = vi.spyOn(console, 'error').mockImplementation(() => {});
    const file = cited();
    const error = new Error(`could not read ${FULL.path} of src_shop at a1b2c3d`);
    logDiagnostic(error, { operation: 'src_shop', documentId: 'src_shop', nodeIds: ['n_api'], edgeIds: ['e_rw'], ...({ sources: file.sources, evidence: file.nodes[0]!.evidence, source: 'src_shop' } as object) }, serializeDocument(file));
    const report = diagnosticReport();
    expect(mentions(report)).toBe(false);
    expect(JSON.stringify(output.mock.calls)).not.toMatch(/src_shop|Api\.java|a1b2c3d/);
    expect(Object.keys(JSON.parse(report).events[0]).sort()).not.toContain('sources');
    output.mockRestore();
    vi.unstubAllEnvs();
  });
});
