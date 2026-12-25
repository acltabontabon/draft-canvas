/**
 * Schema v15's C4 text — `description` and `technology` on architecture shapes: read, kept, drawn,
 * and kept at every room level, exactly like every other node field.
 */
import { describe, expect, it } from 'vitest';
import { CURRENT_VERSION, DRAFT_FORMAT, type DraftNode } from '../src/document/types';
import { parseDocument, realRepairs } from '../src/document/validate';
import { createNode } from '../src/document/factory';
import { describeContext, describeNode, naturalArchitectureSize } from '../src/nodes/describe';
import { LIGHT } from '../src/render/theme/tokens';
import { renderDocumentSvg } from '../src/render/svg/document';
import { createDocument } from '../src/document/factory';
import { walkGraphs } from '../src/depth/tree';
import { useEditorStore } from '../src/store/editorStore';
import { useUiStore } from '../src/store/uiStore';

const shape = (id: string, extra: Record<string, unknown> = {}) => ({ id, type: 'service', x: 0, y: 0, width: 176, height: 68, z: 0, text: id, ...extra });

function file(version: number, node: Record<string, unknown>) {
  // The node sits at the root and three rooms deep, each level holding its own copy.
  const room = (depth: number): Record<string, unknown> => ({
    nodes: [{ ...node, id: `${node.id}-${depth}`, ...(depth < 3 ? { inside: room(depth + 1) } : {}) }],
    edges: [],
    flows: [],
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  return {
    format: DRAFT_FORMAT,
    version,
    metadata: { id: 'd1', title: 'C4', createdAt: 0, updatedAt: 0 },
    nodes: [{ ...node, inside: room(1) }],
    edges: [],
    flows: [],
    settings: { showSequence: true, grid: 'dots', background: { enabled: false, fit: 'cover', dim: 0.55, blur: 0 } },
  };
}

describe('C4 text in the document (v15)', () => {
  it('opens a v14 file unchanged, at the current version', () => {
    const result = parseDocument(JSON.stringify(file(14, shape('api'))));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.version).toBe(CURRENT_VERSION);
    expect(result.repairs).toEqual([`Upgraded document format from v14 to v${CURRENT_VERSION}.`]);
    expect(result.document.nodes[0]?.description).toBeUndefined();
  });

  // A share link, a desktop file and an import all say "opened with repairs" from these: an older
  // file brought up to this version's format must not read as a damaged one.
  it('counts bringing an older file up to date as no repair', () => {
    const result = parseDocument(JSON.stringify(file(14, shape('api'))));
    expect(result.ok && realRepairs(result.repairs)).toEqual([]);
    expect(realRepairs(['Upgraded document format from v14 to v34.', 'Dropped 1 connector to a missing shape.'])).toEqual(['Dropped 1 connector to a missing shape.']);
  });

  it('keeps description and technology at the root and in every room below it', () => {
    const result = parseDocument(JSON.stringify(file(15, shape('api', { description: 'Takes orders.', technology: 'Spring Boot' }))));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const seen: DraftNode[] = [];
    walkGraphs(result.document, (graph) => seen.push(...graph.nodes));
    expect(seen).toHaveLength(4);
    for (const node of seen) expect(node).toMatchObject({ description: 'Takes orders.', technology: 'Spring Boot' });
  });

  it('keeps them only on architecture shapes, trimmed, one line of technology, within limits', () => {
    const raw: { nodes: unknown[] } = file(15, shape('api'));
    raw.nodes = [
      shape('svc', { description: '  Takes orders.  ', technology: 'Spring\nBoot  3' }),
      { ...shape('note'), type: 'note', description: 'not a C4 element', technology: 'x' },
      shape('long', { technology: 'x'.repeat(200), description: 'y'.repeat(1000) }),
    ];
    const result = parseDocument(JSON.stringify(raw));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const [svc, note, long] = result.document.nodes;
    expect(svc).toMatchObject({ description: 'Takes orders.', technology: 'Spring Boot 3' });
    expect(note?.description).toBeUndefined();
    expect(long?.technology?.length).toBe(60);
    expect(long?.description?.length).toBe(280);
  });

  it('refuses to be opened by a reader older than the fields (the version moved)', () => {
    const newer = { ...file(15, shape('api')), version: CURRENT_VERSION + 1 };
    const result = parseDocument(JSON.stringify(newer));
    expect(result.ok).toBe(false);
  });
});

describe('C4 text on the canvas', () => {
  const ctx = describeContext(LIGHT);
  const texts = (node: DraftNode) =>
    describeNode(node, ctx).shapes.flatMap((s) => (s.t === 'text' ? [s.layout.lines.map((l) => l.text).join(' ')] : []));

  it('draws nothing new for a shape without it', () => {
    const plain = createNode({ type: 'service', x: 0, y: 0, text: 'Orders API' });
    expect(texts(plain)).toEqual(['Orders API']);
  });

  for (const type of ['service', 'database', 'queue', 'actor', 'component'] as const) {
    it(`draws name, description and a generic technology mark on a ${type}`, () => {
      const node = createNode({ type, x: 0, y: 0, text: 'Orders', technology: 'Custom SQL engine', description: 'Every order, append-only.' });
      const natural = naturalArchitectureSize(node, ctx);
      expect(natural.fits).toBe(true);
      const drawn = texts({ ...node, width: natural.width, height: natural.height }).join('').replace(/\s+/g, '');
      expect(drawn).toContain('Orders');
      expect(drawn).not.toContain('[CustomSQLengine]');
      expect(describeNode(node, ctx).shapes).toContainEqual(expect.objectContaining({ t: 'group', title: 'Custom SQL engine' }));
      expect(drawn).toContain('Everyorder,append-only.');
    });
  }

  it('exports the same text to SVG as it draws', () => {
    const node = createNode({ type: 'service', x: 0, y: 0, text: 'Orders API', technology: 'Kotlin', description: 'Takes orders.' });
    const sized = { ...node, ...naturalArchitectureSize(node, ctx) };
    const doc = { ...createDocument('C4'), nodes: [sized] };
    const { svg } = renderDocumentSvg(doc, { theme: 'light' } as never);
    expect(svg).toContain('<title>Kotlin</title>');
    expect(svg).toContain('Takes orders.');
  });
});

describe('C4 text grows a shape only when growing shows it', () => {
  const edit = (node: DraftNode, patch: { technology?: string; description?: string }) => {
    useEditorStore.setState({ document: { ...createDocument('C4'), nodes: [node] }, path: [], outer: null, history: { past: [], future: [] } });
    useEditorStore.getState().setNodeC4Text(node.id, patch);
    return useEditorStore.getState().document.nodes[0]!;
  };

  it('grows a named shape to fit its detail', () => {
    const node = createNode({ type: 'service', x: 0, y: 0, text: 'Orders API' });
    const grown = edit(node, { description: 'Takes orders from the shop and hands each one to fulfilment, once.' });
    expect(grown.height).toBeGreaterThan(node.height);
  });

  it('leaves an unnamed shape the size it was', () => {
    const queue = createNode({ type: 'queue', x: 0, y: 0 });
    expect(edit(queue, { technology: 'RabbitMQ' })).toMatchObject({ width: queue.width, height: queue.height });
  });

  it('keeps a long custom technology in details without growing the shape', () => {
    const service = createNode({ type: 'service', x: 0, y: 0, text: 'Orders API' });
    const long = edit(service, { technology: 'Spring Boot 3 on Kubernetes with Istio and Envoy sidecars' });
    expect(long).toMatchObject({ width: service.width, height: service.height, technology: 'Spring Boot 3 on Kubernetes with Istio and Envoy sidecars' });
    const texts = describeNode(long, describeContext(LIGHT)).shapes.filter((s) => s.t === 'text');
    expect(texts.every((s) => !s.layout.truncated)).toBe(true);
  });
});

describe('edited shape names fit without shortening', () => {
  it('explicitly fits an existing small box without changing its name or where its middle is', () => {
    const node = createNode({ type: 'service', x: 100, y: 200, text: 'LongArchitectureName'.repeat(8) });
    useEditorStore.setState({ document: { ...createDocument('Saved names'), nodes: [node] }, path: [], outer: null, history: { past: [], future: [] }, selection: { nodes: [node.id], edges: [] } });
    expect(describeNode(node, describeContext(LIGHT)).shapes.some((s) => s.t === 'text' && s.layout.truncated)).toBe(true);
    useEditorStore.getState().fitSelectedLabels();
    const grown = useEditorStore.getState().document.nodes[0]!;
    expect(grown.text).toBe(node.text);
    expect(Math.abs(grown.x + grown.width / 2 - node.x - node.width / 2)).toBeLessThan(0.51);
    expect(Math.abs(grown.y + grown.height / 2 - node.y - node.height / 2)).toBeLessThan(0.51);
    expect(describeNode(grown, describeContext(LIGHT)).shapes.every((s) => s.t !== 'text' || !s.layout.truncated)).toBe(true);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document.nodes[0]).toEqual(node);
  });

  // Was: asked for by name where there was nothing to do, it did nothing and said nothing.
  it('says so when there is nothing to fit', () => {
    const node = createNode({ type: 'service', x: 0, y: 0, text: 'Orders' });
    useEditorStore.setState({ document: { ...createDocument('Fits'), nodes: [node] }, path: [], outer: null, history: { past: [], future: [] }, selection: { nodes: [node.id], edges: [] } });
    useEditorStore.getState().fitSelectedLabels();
    expect(useEditorStore.getState().document.nodes[0]).toBe(node);
    expect(useUiStore.getState().toasts.at(-1)?.message).toBe('This shape already shows all its words.');
  });

  for (const type of ['service', 'database', 'queue', 'actor', 'component', 'group'] as const) {
    it(`shows a long ${type} name in full and undoes its size with the name`, () => {
      const node = createNode({ type, x: 0, y: 0, text: 'Original' });
      const title = 'LongArchitectureName'.repeat(20);
      useEditorStore.setState({ document: { ...createDocument('Names'), nodes: [node] }, path: [], outer: null, history: { past: [], future: [] } });
      useEditorStore.getState().updateNodeText(node.id, title);
      const grown = useEditorStore.getState().document.nodes[0]!;
      const labels = describeNode(grown, describeContext(LIGHT)).shapes.filter((s) => s.t === 'text').filter((s) => s.role === 'label');
      expect(labels.length).toBeGreaterThan(0);
      expect(labels.every((s) => !s.layout.truncated)).toBe(true);
      expect(labels.flatMap((s) => s.layout.lines.map((line) => line.text)).join('')).toBe(title);
      expect(grown.width >= node.width && grown.height >= node.height).toBe(true);
      useEditorStore.getState().undo();
      expect(useEditorStore.getState().document.nodes[0]).toEqual(node);
    });
  }
});
