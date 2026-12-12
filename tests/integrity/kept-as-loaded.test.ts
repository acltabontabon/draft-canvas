import { beforeEach, describe, expect, it } from 'vitest';
import { createDocument, createEdge, createNode } from '../../src/document/factory';
import { CURRENT_VERSION } from '../../src/document/types';
import { parseDocument } from '../../src/document/validate';
import { __resetInteraction, fileOf, useEditorStore } from '../../src/store/editorStore';
import { sequenceActions } from '../../src/store/sequenceActions';
import { brokenInvariants, reloadDifferences } from './support';

const store = useEditorStore;

describe('a file that names an empty parent', () => {
  it('opens with the link dropped, like any other parent that is not there', () => {
    const opened = parseDocument({
      format: 'draft-canvas',
      version: CURRENT_VERSION,
      metadata: { id: 'd', title: 'Empty parent', createdAt: 1, updatedAt: 1 },
      nodes: [{ id: 'a', type: 'service', x: 0, y: 0, width: 160, height: 80, z: 0, parentId: '' }],
      edges: [],
      flows: [],
    });
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    // Kept, it was skipped by the pass that resolves parents and written back on every save.
    expect(brokenInvariants(opened.document)).toEqual([]);
    expect('parentId' in opened.document.nodes[0]!).toBe(false);
  });
});

describe('find and replace', () => {
  beforeEach(() => __resetInteraction());

  function open() {
    const a = createNode({ type: 'service', x: 0, y: 0, text: 'Checkout' });
    const b = createNode({ type: 'database', x: 400, y: 0, text: 'Ledger' });
    const spaced = createEdge({ source: a.id, target: b.id });
    const emptied = createEdge({ source: b.id, target: a.id });
    store.getState().setDocument({
      ...createDocument('Replace'),
      nodes: [a, b],
      edges: [{ ...spaced, label: 'Orders written' }, { ...emptied, label: 'Orders' }],
    });
    return { a, b, spaced, emptied };
  }

  it('leaves connector labels as a load keeps them: trimmed, and none at all when nothing is left', () => {
    const { spaced, emptied } = open();
    expect(store.getState().findAndReplace('Orders', '')).toBe(2);
    const file = fileOf(store.getState());
    const label = (id: string) => file.edges.find((edge) => edge.id === id);
    // Stored as replaced they were ' written' and '', and the next open changed both.
    expect(reloadDifferences(file)).toEqual([]);
    expect(label(spaced.id)!.label).toBe('written');
    expect('label' in label(emptied.id)!).toBe(false);
  });

  it('leaves a sequence as a load keeps it when a name is replaced away', () => {
    const { a, b } = open();
    const sequence = sequenceActions.createFromShapes([a.id, b.id])!;
    expect(sequence).toBeTruthy();
    store.getState().findAndReplace('Checkout', '');
    expect(reloadDifferences(fileOf(store.getState()))).toEqual([]);
  });
});
