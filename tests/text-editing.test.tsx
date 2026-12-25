import { act, fireEvent, render } from '@testing-library/react';
import { ReactFlowProvider } from '@xyflow/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { createDocument, createNode } from '../src/document/factory';
import { addNodes } from '../src/document/operations';
import { DraftNodeView } from '../src/canvas/DraftNodeView';
import { __resetInteraction, useEditorStore } from '../src/store/editorStore';
import { useUiStore } from '../src/store/uiStore';
import { describeContext, describeNode, naturalTextHeight, NOTE_AUTO_MAX_HEIGHT, TEXT_AUTO_MAX_HEIGHT } from '../src/nodes/describe';
import { LIGHT } from '../src/render/theme/tokens';

/**
 * Multiline is first-class for Text (not a rare Shift+Enter escape hatch): plain Enter inserts a
 * newline and stays in editing, the same Cmd/Ctrl+Enter-commits convention Note already uses.
 * These exercise the real `DraftNodeView` keydown handler, not just the store, since the bug this
 * guards is specifically about which key exits editing.
 */
function mount(node: ReturnType<typeof createNode>) {
  const doc = addNodes(createDocument('Text editing'), [node]);
  useEditorStore.getState().setDocument(doc);
  useUiStore.getState().requestEdit(node.id);
  const utils = render(
    <ReactFlowProvider>
      <DraftNodeView
        id={node.id}
        selected={true}
        width={node.width}
        height={node.height}
        positionAbsoluteX={0}
        positionAbsoluteY={0}
        dragging={false}
        type="draft"
        data={{ id: node.id }}
        zIndex={0}
        isConnectable
        selectable
        draggable
        deletable
      />
    </ReactFlowProvider>,
  );
  const editor = () => utils.container.querySelector('textarea.dc-node-editor');
  return { ...utils, editor };
}

describe('Text editing — Enter is a newline, Cmd/Ctrl+Enter commits', () => {
  beforeEach(() => {
    __resetInteraction();
    useUiStore.setState({ editRequestId: null });
  });

  it('plain Enter stays in editing and does not commit', () => {
    const node = createNode({ type: 'text', x: 0, y: 0, text: '' });
    const { editor } = mount(node);
    expect(editor()).not.toBeNull();

    fireEvent.change(editor()!, { target: { value: 'First line' } });
    fireEvent.keyDown(editor()!, { key: 'Enter' });

    expect(editor()).not.toBeNull(); // still editing
    expect(useEditorStore.getState().document.nodes[0]!.text).toBe('');
  });

  it('Cmd/Ctrl+Enter commits and exits editing', () => {
    const node = createNode({ type: 'text', x: 0, y: 0, text: '' });
    const { editor } = mount(node);

    fireEvent.change(editor()!, { target: { value: 'First line\nSecond line' } });
    fireEvent.keyDown(editor()!, { key: 'Enter', metaKey: true });

    expect(editor()).toBeNull(); // exited editing
    expect(useEditorStore.getState().document.nodes[0]!.text).toBe('First line\nSecond line');
  });

  it('a node/service label is untouched: plain Enter still commits, Shift+Enter still newlines', () => {
    const node = createNode({ type: 'service', x: 0, y: 0, text: 'API' });
    const { editor } = mount(node);

    fireEvent.change(editor()!, { target: { value: 'Renamed' } });
    fireEvent.keyDown(editor()!, { key: 'Enter', shiftKey: true });
    expect(editor()).not.toBeNull(); // Shift+Enter still stays in editing for a label

    fireEvent.keyDown(editor()!, { key: 'Enter' });
    expect(editor()).toBeNull(); // plain Enter still commits for a label
    expect(useEditorStore.getState().document.nodes[0]!.text).toBe('Renamed');
  });

  // Was: ⌘Z right after putting a shape down did nothing, since its name field had the keyboard.
  it('takes the last step back from a name nobody has typed in, and the typing back from one they have', () => {
    const node = createNode({ type: 'service', x: 0, y: 0, text: 'API' });
    const { editor } = mount(node);
    act(() => useEditorStore.getState().updateNodeText(node.id, 'Orders'));
    act(() => useUiStore.getState().requestEdit(node.id));
    fireEvent.input(editor()!, { target: { value: 'Orders and' } });
    // The field's own undo, which jsdom has none of: what matters is that the diagram's is left alone.
    fireEvent.keyDown(editor()!, { key: 'z', metaKey: true });
    expect(editor()).not.toBeNull();
    expect(useEditorStore.getState().document.nodes[0]!.text).toBe('Orders');

    fireEvent.keyDown(editor()!, { key: 'Escape' });
    act(() => useUiStore.getState().requestEdit(null));
    act(() => useUiStore.getState().requestEdit(node.id));
    fireEvent.keyDown(editor()!, { key: 'z', metaKey: true });
    expect(editor()).toBeNull();
    expect(useEditorStore.getState().document.nodes[0]!.text).toBe('API');
  });

  it('Escape on Text keeps what was typed, and the box ends at the height the document holds', () => {
    const node = createNode({ type: 'text', x: 0, y: 0, text: 'Heading' });
    const { editor, container } = mount(node);
    const box = () => container.querySelector<HTMLElement>('.dc-node')!;

    // jsdom has no layout: stand in for a textarea whose typed lines no longer fit.
    Object.defineProperty(editor()!, 'scrollHeight', { configurable: true, value: node.height + 80 });
    fireEvent.change(editor()!, { target: { value: 'Heading\nmore\nand more' } });
    fireEvent.input(editor()!);
    expect(box().style.height).toBe(`${node.height + 80}px`);

    fireEvent.keyDown(editor()!, { key: 'Escape' });

    expect(editor()).toBeNull();
    const stored = useEditorStore.getState().document.nodes[0]!;
    expect(stored.text).toBe('Heading\nmore\nand more');
    // Committed at the height the words need as drawn — Markdown renders shorter or taller than
    // its source, so the editor's own grown height is not what's kept.
    expect(stored.height).toBe(naturalTextHeight(node, stored.text!, describeContext(LIGHT)));
    expect(stored.height).toBeGreaterThan(node.height);
  });
});


describe('inline shape editors', () => {
  it.each([
    ['note', NOTE_AUTO_MAX_HEIGHT],
    ['text', TEXT_AUTO_MAX_HEIGHT],
  ] as const)('typing into a manually tall %s never shrinks its box to the automatic cap', (type, cap) => {
    const node = createNode({ type, x: 0, y: 0, height: cap + 100, text: 'Existing content' });
    const { editor, container } = mount(node);
    Object.defineProperty(editor()!, 'scrollHeight', { configurable: true, value: cap + 200 });
    fireEvent.input(editor()!);
    expect(container.querySelector<HTMLElement>('.dc-node')!.style.height).toBe(`${node.height}px`);
    fireEvent.keyDown(editor()!, { key: 'Escape' });
    expect(useEditorStore.getState().document.nodes[0]!.height).toBe(node.height);
  });

  it.each([
    { type: 'service', serviceKind: 'api' },
    { type: 'component', componentKind: 'adapter' },
    { type: 'database', databaseKind: 'sql' },
    { type: 'queue', queueKind: 'topic' },
    { type: 'actor', actorKind: 'device' },
  ] as const)('edits $type names at their drawn label rather than over their glyph', (variant) => {
    const node = createNode({ ...variant, x: 0, y: 0, text: 'Orders', height: 120 });
    const label = describeNode(node, describeContext(LIGHT)).shapes.find((shape) => shape.t === 'text' && shape.role === 'label');
    expect(label?.t).toBe('text');
    if (label?.t !== 'text') return;
    const { editor } = mount(node);
    const field = editor() as HTMLTextAreaElement;
    expect(Number.parseFloat(field.style.top)).toBeCloseTo(label.y);
    expect(Number.parseFloat(field.style.height)).toBeGreaterThanOrEqual(label.layout.height);
    expect(Number.parseFloat(field.style.left) + Number.parseFloat(field.style.width) / 2).toBeCloseTo(label.x);
  });
});
