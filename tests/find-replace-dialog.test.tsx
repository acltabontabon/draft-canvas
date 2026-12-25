import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/preferences', () => ({ readPreference: () => null, writePreference: () => {}, removePreference: () => {} }));

import { createDocument, createNode } from '../src/document/factory';
import { addNodes } from '../src/document/operations';
import { useEditorStore } from '../src/store/editorStore';
import { useUiStore } from '../src/store/uiStore';
import { FindReplaceDialog } from '../src/ui/Editor/FindReplaceDialog';

const names = () => useEditorStore.getState().document.nodes.map((node) => node.text);

describe('Find and replace', () => {
  beforeEach(() => {
    useEditorStore.getState().setDocument(addNodes(createDocument('Shop'), ['Orders API', 'Orders worker'].map((text, i) => createNode({ type: 'service', x: 300 * i, y: 0, text }))));
    useUiStore.setState({ toasts: [] });
  });

  it('goes on to the replacement on Enter, instead of replacing the word with nothing', async () => {
    const user = userEvent.setup();
    render(<FindReplaceDialog onClose={() => {}} />);
    await user.keyboard('Orders{Enter}');
    expect(names()).toEqual(['Orders API', 'Orders worker']);
    expect(screen.getByLabelText('Replace with')).toHaveFocus();
    await user.keyboard('Basket{Enter}');
    expect(names()).toEqual(['Basket API', 'Basket worker']);
    const [notice] = useUiStore.getState().toasts;
    expect(notice!.message).toBe('Replaced 2 occurrences of “Orders”.');
    notice!.action!.run();
    expect(names()).toEqual(['Orders API', 'Orders worker']);
  });

  it('calls it deleting when there is nothing to put there, and asks for that press', async () => {
    const user = userEvent.setup();
    render(<FindReplaceDialog onClose={() => {}} />);
    await user.keyboard('Orders {Enter}{Enter}');
    expect(names()).toEqual(['Orders API', 'Orders worker']);
    expect(screen.getByRole('button', { name: 'Delete all 2' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(names()).toEqual(['API', 'worker']);
  });
});
