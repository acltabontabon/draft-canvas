import { describe, expect, it } from 'vitest';
import { createDocument, createEdge, createNode } from '../src/document/factory';
import { LIMITS } from '../src/document/limits';
import { migrateToCurrent } from '../src/document/migrate';
import { addEdges, addNodes } from '../src/document/operations';
import { existingOf, hasProposed, proposedIn, proposedStanding, withProposed } from '../src/document/proposed';
import { cleanOwner, parseLinks, webAddress } from '../src/document/partContext';
import { CURRENT_VERSION, type DraftDocument, type DraftEdge, type DraftNode } from '../src/document/types';
import { normalizeDocument, parseDocument } from '../src/document/validate';
import { describeEdge } from '../src/edges/describe';
import { maskBounds, proposedStrokes } from '../src/edges/proposed';
import { serializeDocument } from '../src/export/project';
import { describeContext, describeNode, naturalArchitectureSize, PROPOSED_WORD, sizingContext } from '../src/nodes/describe';
import { buildUpOf } from '../src/presentation/buildUp';
import { drawnProposedIn, unseenForShow } from '../src/presentation/proposedShown';
import type { Shape } from '../src/render/displayList';
import { renderDocumentSvg } from '../src/render/svg/document';
import { getMeasurer } from '../src/render/text/measure';
import { DARK, LIGHT } from '../src/render/theme/tokens';

function store(): DraftDocument {
  const doc = createDocument('Store');
  const withNodes = addNodes(doc, [
    { ...createNode({ id: 'orders', type: 'service', x: 0, y: 0 }), text: 'Orders' },
    { ...createNode({ id: 'payments', type: 'service', x: 320, y: 0 }), text: 'Payments' },
    { ...createNode({ id: 'db', type: 'database', x: 320, y: 220 }), text: 'Payments DB' },
    { ...createNode({ id: 'note', type: 'note', x: 0, y: 300 }), text: 'A note' },
  ]);
  return addEdges(withNodes, [
    createEdge({ id: 'charges', source: 'orders', target: 'payments' }),
    createEdge({ id: 'stores', source: 'payments', target: 'db' }),
  ]);
}

function opened(result: ReturnType<typeof normalizeDocument>): DraftDocument {
  if (!result.ok) throw new Error(result.error);
  return result.document;
}

const node = (doc: DraftDocument, id: string) => doc.nodes.find((entry) => entry.id === id)!;
const edge = (doc: DraftDocument, id: string) => doc.edges.find((entry) => entry.id === id)!;

describe('the proposed mark, in the file', () => {
  it('is kept on architecture shapes and connectors, and dropped from anything else', () => {
    const raw = JSON.parse(serializeDocument(store()));
    for (const entry of raw.nodes) entry.proposed = true;
    raw.edges[0].proposed = true;
    raw.edges[1].proposed = 'yes';
    const document = opened(normalizeDocument(raw));
    expect(node(document, 'payments').proposed).toBe(true);
    expect(node(document, 'db').proposed).toBe(true);
    expect(node(document, 'note').proposed).toBeUndefined();
    expect(edge(document, 'charges').proposed).toBe(true);
    expect(edge(document, 'stores').proposed).toBeUndefined();
  });

  it('reads one element at a time: a shared part proposed here and existing there is valid as drawn', () => {
    const doc = withProposed(store(), { nodes: ['payments'] }, true);
    const raw = JSON.parse(serializeDocument(doc));
    raw.nodes.find((entry: DraftNode) => entry.id === 'payments').same = 'orders';
    const document = opened(normalizeDocument(raw));
    expect(node(document, 'payments').proposed).toBe(true);
    expect(node(document, 'payments').same).toBe('orders');
  });

  it('is written in its place, after the fields it follows, and read back the same', () => {
    const doc = withProposed(store(), { nodes: ['payments'], edges: ['charges'] }, true);
    const text = serializeDocument(doc);
    const json = JSON.parse(text);
    const keys = Object.keys(json.nodes.find((entry: DraftNode) => entry.id === 'payments'));
    expect(keys.at(-1)).toBe('proposed');
    const edgeKeys = Object.keys(json.edges.find((entry: DraftEdge) => entry.id === 'charges'));
    expect(edgeKeys.indexOf('proposed')).toBeGreaterThan(edgeKeys.indexOf('directed'));
    const back = parseDocument(text);
    if (!back.ok) throw new Error(back.error);
    expect(serializeDocument(back.document)).toBe(text);
  });

  it('came with a format the version before opens unchanged into', () => {
    expect(CURRENT_VERSION).toBeGreaterThanOrEqual(39);
    const old = { ...JSON.parse(serializeDocument(store())), version: 38 };
    const { doc, applied } = migrateToCurrent(old);
    // Every step from v38 on changes nothing in a file that does not use what it added.
    expect(applied).toEqual(Array.from({ length: CURRENT_VERSION - 38 }, (_, index) => 38 + index));
    expect({ ...doc, version: 38 }).toEqual(old);
  });

  it('is one undo step to set on a selection, and only on what can carry it', () => {
    const doc = store();
    const marked = withProposed(doc, { nodes: ['payments', 'note'], edges: ['charges'] }, true);
    expect(node(marked, 'payments').proposed).toBe(true);
    expect(node(marked, 'note').proposed).toBeUndefined();
    expect(edge(marked, 'charges').proposed).toBe(true);
    expect(proposedStanding(marked, { nodes: ['payments', 'note'], edges: ['charges'] })).toEqual({ markable: 2, proposed: 2 });
    expect(withProposed(marked, { nodes: ['payments'], edges: ['charges'] }, true)).toBe(marked);
    const back = withProposed(marked, { nodes: ['payments'], edges: ['charges'] }, false);
    expect('proposed' in node(back, 'payments')).toBe(false);
    expect('proposed' in edge(back, 'charges')).toBe(false);
  });
});

describe('what exists', () => {
  it('is the same file, at no cost, when nothing is proposed', () => {
    const doc = store();
    expect(existingOf(doc)).toBe(doc);
    expect(hasProposed(doc)).toBe(false);
    expect(proposedIn(doc).nodes.size).toBe(0);
  });

  it('leaves out a proposed part and every connector to it, marked or not', () => {
    const doc = withProposed(store(), { nodes: ['payments'] }, true);
    const set = proposedIn(doc);
    expect([...set.nodes]).toEqual(['payments']);
    expect([...set.edges].sort()).toEqual(['charges', 'stores']);
    const existing = existingOf(doc);
    expect(existing.nodes.map((entry) => entry.id)).toEqual(['orders', 'db', 'note']);
    expect(existing.edges).toEqual([]);
    // What nothing changed is the same object, so a reading memoized on it keeps its answer.
    expect(node(existing, 'orders')).toBe(node(doc, 'orders'));
  });

  it('keeps a part drawn as existing anywhere: a proposed drawing of it is only a drawing', () => {
    const doc = store();
    const nodes = doc.nodes.map((entry) => (entry.id === 'payments' ? { ...entry, same: 'orders', proposed: true as const } : entry.id === 'orders' ? { ...entry, same: 'orders' } : entry));
    const shared = { ...doc, nodes };
    const set = proposedIn(shared);
    expect(set.nodes.size).toBe(0);
    expect([...set.existsElsewhere]).toEqual(['payments']);
    expect('proposed' in node(existingOf(shared), 'payments')).toBe(false);
  });
});

describe('what exists, inside what is proposed', () => {
  it('does not count a drawing inside a proposed shape, which goes with it, as one that exists', () => {
    const inner = { nodes: [{ ...createNode({ id: 'orders-in', type: 'service', x: 0, y: 0 }), text: 'Orders', same: 'orders' }], edges: [], flows: [], viewport: { x: 0, y: 0, zoom: 1 } };
    const doc = store();
    const file = { ...doc, nodes: doc.nodes.map((entry) => (entry.id === 'orders' ? { ...entry, same: 'orders', proposed: true as const } : entry.id === 'payments' ? { ...entry, proposed: true as const, inside: inner } : entry)) };
    const set = proposedIn(file);
    expect(set.existsElsewhere.has('orders')).toBe(false);
    expect(set.nodes.has('orders')).toBe(true);
    expect(existingOf(file).nodes.map((entry) => entry.id)).toEqual(['db', 'note']);
    // Inside a proposed drawing of a part that exists, the inside stays, and so does what it draws.
    const kept = { ...file, nodes: [...file.nodes.map((entry) => (entry.id === 'payments' ? { ...entry, same: 'pay' } : entry)), { ...createNode({ id: 'pay-top', type: 'service', x: 0, y: 600 }), text: 'Payments', same: 'pay' }] };
    expect(proposedIn(kept).existsElsewhere.has('orders')).toBe(true);
  });
});

describe('a sentence of context', () => {
  it('takes web addresses only, each once, at most five', () => {
    expect(webAddress('https://example.com/runbook')).toBe('https://example.com/runbook');
    expect(webAddress('http://example.com')).toBe('http://example.com/');
    for (const refused of ['javascript:alert(1)', 'data:text/html,hi', 'file:///etc/passwd', 'ftp://example.com', 'https://user:pass@example.com', 'https://exa mple.com', 'mailto:a@example.com', '//example.com', `https://example.com/${'a'.repeat(LIMITS.maxLinkUrlLength)}`]) {
      expect(webAddress(refused), refused).toBeUndefined();
    }
    const many = Array.from({ length: 9 }, (_, index) => ({ url: `https://example.com/${index}`, title: `  Note\u0007 ${index}  ` }));
    const links = parseLinks([{ url: 'https://example.com/0' }, ...many, { url: 'javascript:alert(1)' }, 'https://example.com/raw'])!;
    expect(links).toHaveLength(LIMITS.maxNodeLinks);
    expect(links.map((link) => link.url)).toEqual(['https://example.com/0', 'https://example.com/1', 'https://example.com/2', 'https://example.com/3', 'https://example.com/4']);
    expect(links[1]!.title).toBe('Note 1');
    expect(parseLinks([{ url: 'javascript:alert(1)' }])).toBeUndefined();
  });

  it('keeps who looks after a part as one short line', () => {
    expect(cleanOwner('  Payments\n team  ')).toBe('Payments team');
    expect(cleanOwner('   ')).toBeUndefined();
    expect(cleanOwner(7)).toBeUndefined();
    expect(cleanOwner('x'.repeat(500))).toHaveLength(LIMITS.maxOwnerLength);
  });

  it('is kept on architecture shapes only', () => {
    const raw = JSON.parse(serializeDocument(store()));
    for (const entry of raw.nodes) Object.assign(entry, { owner: 'Payments team', links: [{ url: 'https://example.com' }] });
    const document = opened(normalizeDocument(raw));
    expect(node(document, 'payments').owner).toBe('Payments team');
    expect(node(document, 'payments').links).toEqual([{ url: 'https://example.com/' }]);
    expect(node(document, 'note').owner).toBeUndefined();
    expect(node(document, 'note').links).toBeUndefined();
  });
});

/** Every shape's geometry, with the treatment's own additions and the fills it washes left out. */
function geometry(shapes: readonly Shape[]): unknown[] {
  return shapes
    .filter((shape) => !(shape.t === 'group' && shape.clip && 'paths' in shape.clip) && !(shape.t === 'text' && shape.layout.lines[0]?.text === PROPOSED_WORD))
    .map((shape) => {
      if (shape.t === 'group') return { ...shape, children: geometry(shape.children) };
      if (shape.t === 'rect' || shape.t === 'ellipse' || shape.t === 'path') return { ...shape, fill: shape.fill ? 'fill' : undefined };
      return shape;
    });
}

describe('how a proposed drawing looks', () => {
  it('says PROPOSED at the floor for words, on a canvas where quiet words are only just quiet enough', async () => {
    const { contrast } = await import('../src/lib/colour');
    const word = (theme: typeof LIGHT) => {
      const shapes = describeNode({ ...node(store(), 'payments'), proposed: true }, describeContext(theme)).shapes;
      return shapes.find((shape): shape is Extract<Shape, { t: 'text' }> => shape.t === 'text' && shape.layout.lines[0]?.text === PROPOSED_WORD)!;
    };
    // The built-in themes' quiet words already read at that floor, and are kept.
    for (const theme of [LIGHT, DARK]) {
      expect(contrast(theme.textMuted, theme.canvas)).toBeGreaterThanOrEqual(4.5);
      expect(word(theme).fill).toBe(theme.textMuted);
    }
    // A style's quiet words held to 3:1 only: the word takes the canvas's own words instead.
    const faint = { ...LIGHT, textMuted: '#8d8d8d' };
    expect(contrast(faint.textMuted, faint.canvas)).toBeLessThan(4.5);
    expect(word(faint).fill).toBe(LIGHT.text);
  });

  for (const theme of [LIGHT, DARK]) {
    for (const style of ['clean', 'sketch'] as const) {
      it(`keeps every shape where it was, adding hatching and the word (${theme === LIGHT ? 'light' : 'dark'}, ${style})`, () => {
        const ctx = describeContext(theme, style);
        for (const id of ['payments', 'db']) {
          const plain = node(store(), id);
          const drawn = describeNode(plain, ctx);
          const proposed = describeNode({ ...plain, proposed: true }, ctx);
          expect(proposed.width).toBe(drawn.width);
          expect(proposed.height).toBe(drawn.height);
          expect(geometry(proposed.shapes)).toEqual(geometry(drawn.shapes));
          const json = JSON.stringify(proposed.shapes);
          expect(json).toContain('"paths"');
          expect(json).toContain(PROPOSED_WORD);
          // Never a dash: a dash says how a connector is read.
          expect(json.length > JSON.stringify(drawn.shapes).length).toBe(true);
          expect(JSON.stringify(proposed.shapes.filter((shape) => shape.t !== 'group'))).not.toContain('"dash"');
        }
      });
    }
  }

  it('never changes what a shape needs: its natural size is the same', () => {
    const ctx = sizingContext();
    const plain = { ...node(store(), 'payments'), text: 'A payments service with a long name', description: 'Charges cards for orders.' };
    expect(naturalArchitectureSize({ ...plain, proposed: true }, ctx)).toEqual(naturalArchitectureSize(plain, ctx));
  });

  it('draws a proposed connector as two lines over the same path, see-through between, with the same markers', () => {
    const doc = store();
    const byId = new Map(doc.nodes.map((entry) => [entry.id, entry]));
    const ctx = { theme: LIGHT, measurer: getMeasurer(), showSequence: false };
    const plain = describeEdge(edge(doc, 'charges'), byId, ctx)!;
    const marked = describeEdge(edge(doc, 'charges'), byId, { ...ctx, proposedEdges: new Set(['charges']) })!;
    const [casing, ends] = marked.line as Extract<Shape, { t: 'path' }>[];
    const [original] = plain.line as Extract<Shape, { t: 'path' }>[];
    expect(casing!.d).toBe(original!.d);
    expect(ends!.d).toBe(original!.d);
    // The markers are on a path of their own, outside the cut, and nothing draws the gap.
    expect(ends!.markerEnd).toBe(original!.markerEnd);
    expect(ends!.markerStart).toBe(original!.markerStart);
    expect(ends!.stroke).toBeUndefined();
    expect(casing!.markerEnd).toBeUndefined();
    expect(casing!.stroke!.color).toBe(original!.stroke!.color);
    expect(casing!.stroke!.dash).toEqual(original!.stroke!.dash);
    const widths = proposedStrokes(original!.stroke!.width);
    expect(casing!.stroke!.width).toBe(widths.casing);
    expect(casing!.hollow).toMatchObject({ width: widths.hollow, reach: widths.reach });
    expect(JSON.stringify(marked.line)).not.toContain(LIGHT.canvas);
    expect(marked.boxes).toEqual(plain.boxes);
  });

  it('cuts the gap with a mask in the export, its id scoped, the path inside its bounds', () => {
    const doc = withProposed(store(), { edges: ['charges'] }, true);
    const { svg } = renderDocumentSvg(doc, { theme: 'light', transparent: true, idScope: 'one' });
    const masks = [...svg.matchAll(/<mask id="([^"]+)"/gu)].map((match) => match[1]!);
    expect(masks).toHaveLength(1);
    expect(masks[0]).toMatch(/^one-/u);
    expect(svg).toContain(`mask="url(#${masks[0]})"`);
    expect(svg).not.toContain(`stroke="${LIGHT.canvas}"`);
    // A straight line has no height: the mask's region is the path's, padded, never its box.
    expect(maskBounds('M 10 20 L 300 20', 5)).toEqual({ x: 5, y: 15, width: 300, height: 10 });
    // Tight, curves inside their control points, a bridge's arc widened by its radius, relative steps followed.
    expect(maskBounds('M0 0 C 0 50, 100 50, 100 0', 0)).toEqual({ x: 0, y: 0, width: 100, height: 50 });
    expect(maskBounds('M 0 100 L 40 100 A 6 6 0 0 1 52 100 L 90 100', 0)).toEqual({ x: 0, y: 94, width: 90, height: 12 });
    expect(maskBounds('m 10 10 l 20 0 v 30 h -5', 0)).toEqual({ x: 10, y: 10, width: 20, height: 30 });
  });

  it('draws as proposed exactly the connectors what exists leaves out, in the canvas and an export', async () => {
    const { proposedSetOf } = await import('../src/store/proposed');
    // A proposed drawing of a part that exists in another view: its connector exists, so it is drawn plainly.
    const inner = { nodes: [{ ...createNode({ id: 'orders-in', type: 'service', x: 0, y: 0 }), text: 'Orders', same: 'orders', proposed: true as const }, { ...createNode({ id: 'ledger', type: 'database', x: 300, y: 0 }), text: 'Ledger' }], edges: [createEdge({ id: 'reads', source: 'orders-in', target: 'ledger' })], flows: [], viewport: { x: 0, y: 0, zoom: 1 } };
    const base = store();
    const file = { ...base, nodes: base.nodes.map((entry) => (entry.id === 'orders' ? { ...entry, same: 'orders' } : entry.id === 'payments' ? { ...entry, inside: inner } : entry)) };
    expect(existingOf(file)).not.toBe(file);
    expect(proposedSetOf({ document: inner as never, path: ['payments'], outer: file }).edges.has('reads')).toBe(false);
    const room = { ...file, nodes: inner.nodes, edges: inner.edges, flows: [] };
    expect(renderDocumentSvg(room, { theme: 'light', proposedEdges: proposedIn(file).edges }).svg).not.toContain('<mask');
    // A Junction that only led to a proposed part goes with it, and so does the way into it.
    const junction = { ...createNode({ id: 'j', type: 'ellipse', x: 160, y: 120 }) };
    const joined = addEdges(addNodes(withProposed(store(), { nodes: ['db'] }, true), [junction]), [createEdge({ id: 'into', source: 'orders', target: 'j' }), createEdge({ id: 'on', source: 'j', target: 'db' })]);
    const set = proposedSetOf({ document: joined, path: [], outer: null });
    expect([...set.edges].sort()).toEqual(['into', 'on', 'stores']);
    expect(existingOf(joined).edges.map((entry) => entry.id)).toEqual(['charges']);
    expect(renderDocumentSvg(joined, { theme: 'light' }).svg.match(/<mask /gu)).toHaveLength(3);
    // A drag hands over new shapes every frame: the answer is kept, not read again.
    const dragged = { ...joined, nodes: joined.nodes.map((entry) => (entry.id === 'orders' ? { ...entry, x: entry.x + 40 } : entry)) };
    expect(proposedSetOf({ document: dragged, path: [], outer: null })).toBe(set);
    const unmarked = withProposed(dragged, { nodes: ['db'] }, false);
    expect(proposedSetOf({ document: unmarked, path: [], outer: null }).edges.size).toBe(0);
  });

  it('draws a picture of one room as the canvas does when another room decides: a Junction preview and its cache', async () => {
    const { forgetPictures, junctionPicture, keptPicture } = await import('../src/canvas/junctionPreview');
    const { junctionContext } = await import('../src/junctions/destination');
    const { resolveStyle } = await import('../src/render/style/resolve');
    // Inside Payments, a proposed drawing of Orders, which exists at the top: its leg to the
    // Junction exists. Asked of the room alone, it would be drawn as proposed.
    const inner = { nodes: [{ ...createNode({ id: 'orders-in', type: 'service', x: 0, y: 0 }), text: 'Orders', same: 'orders', proposed: true as const }, { ...createNode({ id: 'j-in', type: 'ellipse', x: 300, y: 20 }), text: 'A' }], edges: [createEdge({ id: 'reads', source: 'orders-in', target: 'j-in' })], flows: [], viewport: { x: 0, y: 0, zoom: 1 } };
    const base = store();
    const file = { ...base, nodes: base.nodes.map((entry) => (entry.id === 'orders' ? { ...entry, same: 'orders' } : entry.id === 'payments' ? { ...entry, inside: inner } : entry)) };
    const room = { ...file, nodes: inner.nodes, edges: inner.edges, flows: [] } as DraftDocument;
    expect(proposedIn(room).edges.has('reads')).toBe(true);
    expect(proposedIn(file).edges.has('reads')).toBe(false);
    const style = resolveStyle(undefined, 'clean');
    const context = junctionContext(room, 'j-in')!;
    forgetPictures();
    expect(junctionPicture(room, context, style, 'light', proposedIn(file).edges).svg).not.toContain('<mask');
    // The kept picture answers only while the file's answer for its connectors is the same.
    expect(keptPicture('j-in', room, style, 'light', proposedIn(file).edges)).toBeDefined();
    expect(keptPicture('j-in', room, style, 'light', new Set(['reads']))).toBeUndefined();
    expect(junctionPicture(room, context, style, 'light', new Set(['reads'])).svg).toContain('<mask');
    // What the preview drew before it asked the file: the room's own answer, which the canvas does not draw.
    forgetPictures();
    expect(junctionPicture(room, context, style, 'light').svg).toContain('<mask');
    forgetPictures();
  });

  it('carries into an SVG export at the same size, and nowhere for a diagram that proposes nothing', () => {
    const doc = store();
    const plain = renderDocumentSvg(doc, { theme: 'light' });
    const marked = renderDocumentSvg(withProposed(doc, { nodes: ['payments'] }, true), { theme: 'light' });
    expect(marked.width).toBe(plain.width);
    expect(marked.height).toBe(plain.height);
    expect(marked.svg).toContain(PROPOSED_WORD);
    expect(marked.svg).toContain('clip-path');
    expect(plain.svg).not.toContain(PROPOSED_WORD);
  });
});

describe('a step that shows the design as it is', () => {
  // Orders charges Payments, which exists; the Payments DB it stores to is proposed.
  const told = () => {
    const doc = withProposed(store(), { nodes: ['db'] }, true);
    return {
      ...doc,
      flows: [{ id: 'f', title: 'Pay', steps: [{ id: 's1', edgeId: 'charges', show: 'existing' as const }, { id: 's2', edgeId: 'charges', show: 'proposed' as const }, { id: 's3', edgeId: 'charges' }, { id: 's4', edgeId: 'stores', show: 'existing' as const }] }],
    };
  };
  const playback = (step: number) => ({ active: true, flowId: 'f', step, phase: 'settled', stage: undefined }) as never;

  it('leaves what is drawn as proposed unseen, and nothing else', () => {
    const doc = told();
    const unseen = unseenForShow('existing', doc.nodes, doc.edges, proposedIn(doc));
    expect([...unseen.nodes]).toEqual(['db']);
    expect([...unseen.edges]).toEqual(['stores']);
    expect(unseenForShow('proposed', doc.nodes, doc.edges, proposedIn(doc)).nodes.size).toBe(0);
    expect(unseenForShow(undefined, doc.nodes, doc.edges, proposedIn(doc)).nodes.size).toBe(0);
  });

  it('is build-up by another name: unseen at that step, back at the next', () => {
    const doc = told();
    const first = buildUpOf({ document: doc, flowPlayback: playback(1) });
    expect(first?.unseenNodes.has('db')).toBe(true);
    expect(first?.unseenEdges.has('stores')).toBe(true);
    expect(first?.unseenEdges.has('charges')).toBe(false);
    expect(first?.arrivingNodes.size).toBe(0);
    expect(buildUpOf({ document: doc, flowPlayback: playback(2) })).toBeNull();
    expect(buildUpOf({ document: doc, flowPlayback: playback(3) })).toBeNull();
  });

  it('never hides what the step itself lights: its connector and both its ends', () => {
    const at = buildUpOf({ document: told(), flowPlayback: playback(4) });
    expect(at).toBeNull();
    // Lit by the step as an extra, a proposed part stays in the picture too.
    const doc = told();
    const extra = { ...doc, flows: [{ id: 'f', title: 'Pay', steps: [{ id: 's1', edgeId: 'charges', extraNodeIds: ['db'], show: 'existing' as const }] }] };
    const built = buildUpOf({ document: extra, flowPlayback: playback(1) });
    expect(built?.unseenNodes.has('db')).toBe(false);
    expect(built?.unseenEdges.has('stores')).toBe(true);
  });

  it('costs nothing in a view with nothing proposed', () => {
    const doc = store();
    const once = drawnProposedIn(doc.nodes, doc.edges, proposedIn(doc));
    expect(drawnProposedIn(doc.nodes, doc.edges, proposedIn(doc))).toBe(once);
    expect(once.nodes.size + once.edges.size).toBe(0);
  });
});

describe('what it costs a diagram that proposes nothing', () => {
  it('reads the same objects, builds nothing and mounts no stylesheet', async () => {
    const { modelOf } = await import('../src/model/model');
    const { readFileSync, readdirSync } = await import('node:fs');
    let doc = createDocument('Big');
    const nodes = Array.from({ length: 1500 }, (_, index) => ({ ...createNode({ id: `n${index}`, type: 'service', x: (index % 40) * 220, y: Math.floor(index / 40) * 160 }), text: `Part ${index}` }));
    doc = addNodes(doc, nodes);
    doc = addEdges(doc, nodes.slice(1).map((entry, index) => createEdge({ id: `e${index}`, source: nodes[index]!.id, target: entry.id })));
    // One pass, no copy: the same file, the same answer object, every time it is asked.
    expect(existingOf(doc)).toBe(doc);
    const set = proposedIn(doc);
    expect(proposedIn(doc)).toBe(set);
    expect(proposedIn({ ...doc })).toBe(set);
    // The model of what exists and the model with what is proposed are one model.
    expect(modelOf(doc)).toBe(modelOf(doc, { proposed: true }));
    // A step that says nothing about a proposed change builds nothing up.
    const told = { ...doc, flows: [{ id: 'f', title: 'F', steps: [{ id: 's', edgeId: 'e0' }] }] };
    expect(buildUpOf({ document: told, flowPlayback: { active: true, flowId: 'f', step: 1 } as never })).toBeNull();
    expect(drawnProposedIn(doc.nodes, doc.edges, proposedIn(doc)).nodes.size).toBe(0);
    // Nothing in an always-loaded sheet asks every shape whether it is proposed.
    const sheets = readdirSync('src/styles').filter((name) => name.endsWith('.css') && name !== 'buildUp.css');
    for (const name of sheets) {
      const css = readFileSync(`src/styles/${name}`, 'utf8');
      expect(/:has\([^)]*proposed/.test(css), name).toBe(false);
    }
  });
});
