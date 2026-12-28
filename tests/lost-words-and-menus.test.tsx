import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const preferences = vi.hoisted(() => new Map<string, string>());
vi.mock('../src/lib/preferences', () => ({
  readPreference: (key: string) => preferences.get(key) ?? null,
  writePreference: (key: string, value: string) => void preferences.set(key, value),
  removePreference: (key: string) => void preferences.delete(key),
}));

const service = vi.hoisted(() => ({
  paused: false,
  usage: vi.fn(async () => 1024),
  sharedWith: vi.fn(async () => 0),
  removeHistory: vi.fn(async () => undefined),
}));
vi.mock('../src/store/evolution/bridge', async (original) => ({ ...(await original<object>()), historyService: () => service }));

const addMilestone = vi.hoisted(() => vi.fn(async (_oid: string, _name: string) => undefined));
vi.mock('../src/store/evolution/historyView', async (original) => ({ ...(await original<object>()), addMilestone }));

import { useEvolutionStore } from '../src/store/evolution/evolutionStore';
import { useRelayStore } from '../src/store/relayStore';
import { RevisionActions } from '../src/ui/Editor/history/RevisionActions';
import { ToolbarMenu } from '../src/ui/Editor/toolbar/ToolbarMenu';
import { Menu } from '../src/ui/Library/workspace/Menu';
import { CollaborationSettings } from '../src/ui/settings/CollaborationSettings';
import { HistorySettings } from '../src/ui/settings/HistorySettings';

/**
 * What a person typed or asked for, kept or answered: a field left by clicking away, an action that
 * fails, a form sent twice, a menu longer than the window or left behind by it.
 */
beforeEach(() => {
  preferences.clear();
  vi.clearAllMocks();
});
afterEach(cleanup);

describe('Settings, History', () => {
  // Was: kept only when the field was left, which closing Settings with Escape never did.
  it('keeps the name revisions are recorded as while it is typed', () => {
    const { unmount } = render(<HistorySettings />);
    const [name] = screen.getAllByRole('textbox') as HTMLInputElement[];
    fireEvent.change(name!, { target: { value: 'Alex' } });
    unmount();
    expect([...preferences.values()]).toContain('Alex');
    render(<HistorySettings />);
    const [again] = screen.getAllByRole('textbox') as HTMLInputElement[];
    fireEvent.change(again!, { target: { value: '  ' } });
    expect([...preferences.values()]).not.toContain('Alex');
  });

  it('says so when a history could not be removed', async () => {
    useEvolutionStore.setState({ repoId: 'r1' } as never);
    service.removeHistory.mockRejectedValueOnce(new Error('AbortError'));
    render(<HistorySettings />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove this diagram’s history…' }));
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Remove history' })));
    expect(screen.getByRole('status').textContent).toBe('The history could not be removed. Try again.');
  });
});

describe('naming a revision', () => {
  it('is sent once, however often Enter is pressed, and can be tried again after it fails', async () => {
    let settle = (_error?: Error) => {};
    addMilestone.mockImplementation(() => new Promise<undefined>((resolve, reject) => (settle = (error) => (error ? reject(error) : resolve(undefined)))));
    render(<RevisionActions revision={{ oid: 'abc', parents: [], milestones: [], body: [], recordedBy: 'you' } as never} />);
    fireEvent.click(screen.getByRole('button', { name: 'More for this revision' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Name this revision…' }));
    const field = screen.getByRole('textbox', { name: 'Revision name' });
    fireEvent.change(field, { target: { value: 'Reviewed' } });
    fireEvent.submit(field.closest('form')!);
    fireEvent.submit(field.closest('form')!);
    expect(addMilestone).toHaveBeenCalledTimes(1);
    await act(async () => settle(new Error('Not now.')));
    expect(screen.getByRole('alert').textContent).toBe('Not now.');
    fireEvent.submit(field.closest('form')!);
    expect(addMilestone).toHaveBeenCalledTimes(2);
  });
});

describe('renaming a relay', () => {
  const rename = () => {
    act(() => useRelayStore.setState({ profiles: [{ id: 'r_abcdefgh', name: 'Ours', endpoint: 'wss://relay.example.com', auth: 'none', source: 'user', updatedAt: 1 }] }));
    render(<CollaborationSettings />);
    fireEvent.click(screen.getByRole('button', { name: 'Rename Ours' }));
    const field = screen.getByRole('textbox', { name: 'Relay name' });
    fireEvent.change(field, { target: { value: 'Office' } });
    return field;
  };
  const name = () => useRelayStore.getState().profiles[0]!.name;

  it('keeps the new name when the field is left', () => {
    fireEvent.blur(rename());
    expect(name()).toBe('Office');
    expect(screen.queryByRole('textbox', { name: 'Relay name' })).toBeNull();
  });

  it('keeps the old one on Escape, which closes the field alone', () => {
    const field = rename();
    const heard = vi.fn();
    window.addEventListener('keydown', heard);
    fireEvent.keyDown(field, { key: 'Escape' });
    window.removeEventListener('keydown', heard);
    expect(heard).not.toHaveBeenCalled();
    expect(name()).toBe('Ours');
    expect(screen.queryByRole('textbox', { name: 'Relay name' })).toBeNull();
  });
});

describe('menus and the window', () => {
  it('a Library menu closes when the window changes size under it', () => {
    const onClose = vi.fn();
    render(<Menu at={{ x: 900, y: 500 }} label="Actions" items={[{ label: 'Rename', run: vi.fn() }]} onClose={onClose} />);
    fireEvent(window, new Event('resize'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('a toolbar menu is never taller than the window, and keeps the keyboard’s row in view', async () => {
    const seen = vi.fn();
    Element.prototype.scrollIntoView = function (this: Element) {
      seen(this.textContent);
    };
    const items = Array.from({ length: 40 }, (_, i) => ({ id: `i${i}`, label: `Flow ${i + 1}`, onSelect: vi.fn() }));
    render(<ToolbarMenu label="What to present" anchorRect={{ x: 600, y: 10, width: 80, height: 32 } as DOMRect} trigger={null} items={items} onDismiss={vi.fn()} />);
    const menu = screen.getByRole('menu');
    expect(parseFloat(menu.style.maxHeight)).toBeLessThan(window.innerHeight);
    expect(parseFloat(menu.style.maxHeight)).toBeGreaterThan(0);
    act(() => void fireEvent.keyDown(window, { key: 'End' }));
    await waitFor(() => expect(seen).toHaveBeenLastCalledWith('Flow 40'));
  });
});
