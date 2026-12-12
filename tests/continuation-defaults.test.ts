import { beforeEach, describe, expect, it } from 'vitest';
import { continuationsFor, materialize } from '../src/continuation';
import { storeConventionOf } from '../src/continuation/composition';
import { viewOf } from '../src/depth/tree';
import { createDocument, createEdge, createNode } from '../src/document/factory';
import { addEdges, addNodes } from '../src/document/operations';
import { technologyKindPatch } from '../src/document/technologyKind';
import type { DatabaseKind, DraftDocument, DraftNode } from '../src/document/types';
import { parseDocument } from '../src/document/validate';
import { serializeDocument } from '../src/export/project';
import { __resetInteraction, useEditorStore } from '../src/store/editorStore';
import { useUiStore } from '../src/store/uiStore';

/*
 * #19: a suggested Data Store takes the kind most of the view's Data Stores already are, only when
 * the view says so plainly, and says that it did. A convention of the drawing, never a checked fact.
 */

const store = (id: string, kind: DatabaseKind, x: number) => createNode({ id, type: 'database', databaseKind: kind, x, y: 400 });

function room(kinds: DatabaseKind[], extra: DraftNode[] = []): DraftDocument {
  const orders = createNode({ id: 'orders', type: 'service', x: 0, y: 0, text: 'Orders' });
  return addNodes(createDocument('Stores'), [orders, ...kinds.map((kind, i) => store(`s${i}`, kind, i * 200)), ...extra]);
}

const dataStore = (doc: DraftDocument, anchor = 'orders') => continuationsFor(doc, anchor, 'invoke').find((c) => c.ruleId === 'service-data-store')!;

describe('the kind most Data Stores here already are', () => {
  it.each([
    [['sql', 'sql', 'generic'], 'sql'],
    [['nosql', 'nosql', 'sql'], 'nosql'],
    [['sql', 'nosql'], 'generic'],
    [['sql'], 'generic'],
    [['sql', 'sql', 'generic', 'generic'], 'generic'],
    [['sql', 'sql', 'cache', 'table'], 'generic'],
    [[], 'generic'],
  ] as Array<[DatabaseKind[], DatabaseKind]>)('%j suggests %s', (kinds, expected) => {
    const doc = room(kinds);
    expect(storeConventionOf(doc.nodes)?.kind ?? 'generic').toBe(expected);
    const offer = materialize(doc, dataStore(doc))!;
    expect(offer.nodes[0]!.databaseKind).toBe(expected);
    expect(offer.nodes[0]!.kindOrigin).toBe(expected === 'generic' ? undefined : 'inferred');
  });

  it('says what it took, and only when it took something', () => {
    expect(dataStore(room(['sql', 'sql', 'generic'])).basis).toBe('SQL, like 2 of the 3 Data Stores in this view.');
    expect(dataStore(room(['sql', 'nosql'])).basis).toBeUndefined();
    // The authored reason stays the rule's own.
    expect(dataStore(room(['sql', 'sql'])).reason).toBe('Services usually own their data.');
  });

  it('counts only the view it is drawn in', () => {
    const inside = { nodes: [store('i0', 'nosql', 0), store('i1', 'nosql', 200), store('i2', 'nosql', 400)], edges: [], flows: [], viewport: { x: 0, y: 0, zoom: 1 } };
    const orders = { ...createNode({ id: 'orders', type: 'service', x: 0, y: 0, text: 'Orders' }), inside };
    const file = addNodes(createDocument('Rooms'), [orders, store('s0', 'sql', 0)]);
    expect(dataStore(file).basis).toBeUndefined();
    const below = viewOf(file, ['orders'])!;
    expect(storeConventionOf(below.nodes)?.kind).toBe('nosql');
  });

  it('keeps the relationship it always had, and the name', () => {
    const doc = room(['sql', 'sql', 'generic']);
    const offer = materialize(doc, dataStore(doc))!;
    expect(offer.edges[0]!.semantic).toBe('readsWrites');
    expect(offer.nodes[0]!.text).toBe('Data Store');
  });

  it('never changes a store already drawn, nor a kind the row names itself', () => {
    const doc = room(['sql', 'sql', 'generic']);
    const offer = materialize(doc, dataStore(doc))!;
    expect(offer.nodes).toHaveLength(1);
    const cache = continuationsFor(doc, 'orders', 'invoke').find((c) => c.ruleId === 'service-cache')!;
    expect(materialize(doc, cache)!.nodes[0]).toMatchObject({ databaseKind: 'cache' });
    expect(materialize(doc, cache)!.nodes[0]!.kindOrigin).toBeUndefined();
  });

  it('refreshes the suggestion when the room says something else, and not otherwise', () => {
    const doc = room(['sql', 'sql', 'generic']);
    const first = dataStore(doc);
    // Another shape elsewhere: the same suggestion, the same words.
    const busier = addNodes(doc, [createNode({ id: 'elsewhere', type: 'service', x: 900, y: 900 })]);
    expect(dataStore(busier).basis).toBe(first.basis);
    expect(dataStore(busier).neighborhoodKey).toBe(first.neighborhoodKey);
    // One more SQL store: the words change, but a dismissal at this shape still stands.
    const more = addNodes(doc, [store('s9', 'sql', 900)]);
    expect(dataStore(more).basis).toBe('SQL, like 3 of the 4 Data Stores in this view.');
    expect(dataStore(more).neighborhoodKey).toBe(first.neighborhoodKey);
  });
});

describe('an inferred kind', () => {
  beforeEach(() => {
    __resetInteraction();
    useUiStore.getState().resetContinuation();
    useUiStore.getState().setContinuationsEnabled(true);
  });

  it('is kept in the file, as inferred', () => {
    const doc = room(['sql', 'sql', 'generic']);
    const offer = materialize(doc, dataStore(doc))!;
    const saved = addNodes(doc, offer.nodes);
    const reopened = parseDocument(serializeDocument(saved));
    expect(reopened.ok && reopened.document.nodes.find((n) => n.id === offer.nodes[0]!.id)!.kindOrigin).toBe('inferred');
  });

  it('gives way to a technology set later, as a default would', () => {
    const node = { ...createNode({ type: 'database', databaseKind: 'sql', x: 0, y: 0 }), kindOrigin: 'inferred' as const };
    expect(technologyKindPatch(node, 'MongoDB')).toMatchObject({ databaseKind: 'nosql', kindOrigin: 'technology' });
    // A kind the person picked does not.
    expect(technologyKindPatch({ ...node, kindOrigin: undefined }, 'MongoDB')).toBeNull();
    // A technology that says nothing about the kind leaves the inferred one as it is.
    expect(technologyKindPatch(node, 'Something Unheard Of')).toBeNull();
  });

  it('is accepted as previewed, in one undo step, and becomes the person’s once they pick a kind', () => {
    const doc = addEdges(room(['sql', 'sql', 'generic']), [createEdge({ id: 'e', source: 'orders', target: 's0' })]);
    useEditorStore.setState({ document: doc, history: { past: [], future: [] }, selection: { nodes: [], edges: [] }, revision: 0 });
    const offer = { ...materialize(doc, dataStore(doc))!, trigger: 'select' as const };
    useEditorStore.getState().acceptContinuation(offer);
    const added = useEditorStore.getState().document.nodes.find((n) => n.id === offer.nodes[0]!.id)!;
    expect(added).toMatchObject({ databaseKind: 'sql', kindOrigin: 'inferred', text: 'Data Store' });
    expect(useEditorStore.getState().history.past).toHaveLength(1);
    useEditorStore.getState().updateNodeById(added.id, { databaseKind: 'nosql' });
    expect(useEditorStore.getState().document.nodes.find((n) => n.id === added.id)!.kindOrigin).toBeUndefined();
  });
});
