import { beforeEach, describe, expect, it } from 'vitest';
import { createDocument, createEdge, createNode } from '../src/document/factory';
import { LIMITS } from '../src/document/limits';
import { addEdges, addNodes } from '../src/document/operations';
import { CUT_SHORT, useEditorStore } from '../src/store/editorStore';
import { useUiStore } from '../src/store/uiStore';

/** What is typed past a field's limit goes, as a load would drop it: never without a word. */
describe('words longer than their field', () => {
  const store = useEditorStore;
  const said = () => useUiStore.getState().toasts.filter((toast) => toast.message === CUT_SHORT).length;

  beforeEach(() => {
    const nodes = ['a', 'b'].map((text, i) => createNode({ type: 'service', x: i * 400, y: 0, text }));
    store.getState().setDocument(addEdges(addNodes(createDocument('Shop'), nodes), [createEdge({ source: nodes[0]!.id, target: nodes[1]!.id })]));
    useUiStore.setState({ toasts: [] });
  });

  it('says that the end was cut, on a shape, a connector, a flow and the diagram’s own name', () => {
    const { nodes, edges } = store.getState().document;
    const flowId = store.getState().createFlow('Checkout')!;
    const writes: ((text: string) => void)[] = [
      (text) => store.getState().updateNodeText(nodes[0]!.id, text),
      (text) => store.getState().updateEdgeLabel(edges[0]!.id, text),
      (text) => store.getState().setEdgeCondition(edges[0]!.id, text),
      (text) => store.getState().setEdgeResponse(edges[0]!.id, text),
      (text) => store.getState().renameFlow(flowId, text),
      (text) => store.getState().rename(text),
    ];
    for (const write of writes) {
      useUiStore.setState({ toasts: [] });
      write('Orders');
      expect(said(), String(write)).toBe(0);
      write('x'.repeat(LIMITS.maxTextLength + 1));
      expect(said(), String(write)).toBe(1);
    }
    expect(store.getState().document.nodes[0]!.text).toHaveLength(LIMITS.maxTextLength);
  });
});
