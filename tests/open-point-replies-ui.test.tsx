import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const prefs = new Map<string, string>();
vi.mock('../src/lib/preferences', () => ({
  readPreference: (key: string) => prefs.get(key) ?? null,
  writePreference: (key: string, value: string) => void prefs.set(key, value),
  removePreference: (key: string) => void prefs.delete(key),
}));

const { createDocument, createNode } = await import('../src/document/factory');
const { addOpenPoint, addOpenPointReply, createOpenPoint } = await import('../src/document/openPoints');
const { addNodes } = await import('../src/document/operations');
const { useEditorStore } = await import('../src/store/editorStore');
const { OpenPointReplies } = await import('../src/canvas/OpenPointReplies');
const { replyAuthorName, replyTag, whenWritten } = await import('../src/canvas/replyAuthor');

function seed(id = 'diagram-1') {
  const file = addNodes({ ...createDocument('Replies'), metadata: { ...createDocument('Replies').metadata, id } }, [createNode({ id: 'n_a', type: 'service', x: 0, y: 0 })]);
  const withPoint = addOpenPoint(file, { ...createOpenPoint('awaiting', [{ kind: 'node', id: 'n_a' }])!, id: 'op_1' });
  useEditorStore.setState({ document: withPoint, path: [], history: { past: [], future: [] } });
}

const point = () => useEditorStore.getState().document.openPoints[0]!;

beforeEach(() => {
  prefs.clear();
  seed();
});

describe('who a reply is from', () => {
  it('keeps nothing on the device until a reply is written, then one tag per diagram', () => {
    expect(replyTag('diagram-1')).toBeNull();
    expect(prefs.size).toBe(0);
    const tag = replyTag('diagram-1', true)!;
    expect(tag).toMatch(/^[0-9a-f]{8}$/);
    expect(replyTag('diagram-1')).toBe(tag);
    expect(replyTag('diagram-2')).not.toBe(tag);
  });

  it('signs with the name this device goes by in sessions, when it has one', () => {
    expect(replyAuthorName()).toBeUndefined();
    prefs.set('collab.name', 'Ada');
    expect(replyAuthorName()).toBe('Ada');
  });

  it('says when, as short as it can', () => {
    const now = new Date(2026, 10, 29, 15, 0).getTime();
    expect(whenWritten(new Date(2026, 10, 29, 9, 5).getTime(), now)).not.toMatch(/2026/);
    expect(whenWritten(new Date(2026, 2, 3).getTime(), now)).not.toMatch(/2026/);
    expect(whenWritten(new Date(2025, 2, 3).getTime(), now)).toMatch(/2025/);
  });
});

describe('replying', () => {
  it('sends a reply on Enter, keeps Shift+Enter as a new line, and offers Edit only on its own', () => {
    prefs.set('collab.name', 'Ada');
    const { rerender } = render(<OpenPointReplies point={point()} readOnly={false} field="open" />);
    const field = screen.getByRole('textbox', { name: 'Reply to this point' });
    fireEvent.change(field, { target: { value: 'Async, I think.' } });
    fireEvent.keyDown(field, { key: 'Enter', shiftKey: true });
    expect(point().replies).toBeUndefined();
    fireEvent.keyDown(field, { key: 'Enter' });
    const mine = point().replies![0]!;
    expect(mine).toMatchObject({ by: 'Ada', text: 'Async, I think.' });
    expect(mine.id.startsWith(`rp_${replyTag('diagram-1')}_`)).toBe(true);

    useEditorStore.setState({ document: addOpenPointReply(useEditorStore.getState().document, 'op_1', { id: 'rp_elsewhere_1', by: 'Grace', text: 'Sync.', at: mine.at + 1 }) });
    rerender(<OpenPointReplies point={point()} readOnly={false} field="open" />);
    expect(screen.getAllByRole('button', { name: 'Edit reply' })).toHaveLength(1);
    expect(screen.getByText('Sync.')).toBeTruthy();
    expect(screen.getByTitle('Its id says this device wrote it. Anyone with the file can still change it.')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Delete reply' }));
    expect(point().replies!.map((reply) => reply.text)).toEqual(['Sync.']);
  });

  it('keeps a reply not sent yet for when the point is opened again', () => {
    const field = () => screen.getByRole('textbox', { name: 'Reply to this point' });
    const first = render(<OpenPointReplies point={point()} readOnly={false} field="open" />);
    fireEvent.change(field(), { target: { value: 'They retry for a day.' } });
    // A click anywhere else puts the popover away.
    first.unmount();
    // The list, which shows no field until one is asked for, shows the one with words in it.
    const list = render(<OpenPointReplies point={point()} readOnly={false} field="asked" />);
    expect(field()).toHaveValue('They retry for a day.');
    expect(field()).not.toHaveFocus();
    list.unmount();
    // Sent, there is nothing left over.
    const again = render(<OpenPointReplies point={point()} readOnly={false} field="open" />);
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(point().replies?.map((reply) => reply.text)).toEqual(['They retry for a day.']);
    again.unmount();
    render(<OpenPointReplies point={point()} readOnly={false} field="open" />);
    expect(field()).toHaveValue('');
  });

  it('shows the replies and nothing to change them with when read-only', () => {
    useEditorStore.setState({ document: addOpenPointReply(useEditorStore.getState().document, 'op_1', { id: 'rp_x_1', text: 'Read me.', at: Date.UTC(2026, 0, 1) }) });
    render(<OpenPointReplies point={point()} readOnly field="open" />);
    expect(screen.getByText('Read me.')).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('asks before showing a reply field where the list is for reading first', () => {
    render(<OpenPointReplies point={point()} readOnly={false} field="asked" />);
    expect(screen.queryByRole('textbox')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }));
    expect(screen.getByRole('textbox', { name: 'Reply to this point' })).toBeTruthy();
  });
});
