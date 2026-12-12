import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getDesktopController, setDesktopController } from '../../src/desktop/useDesktop';
import { desktopStore } from '../../src/desktop/store';
import { GeneralSettings } from '../../src/desktop/ui/settings/GeneralSettings';
import { setFileSaver } from '../../src/export/download';
import { registerDesktopHost } from '../../src/host/hostInfo';
import { setSourceAccess, setSourceDocumentKey } from '../../src/sources/reach';
import { setSourceEditorReach, sourceEditorReach, sourceEditorState, subscribeSourceEditor } from '../../src/store/sourceEditor';
import { useUiStore } from '../../src/store/uiStore';
import { createHarness, type Harness } from './harness';

/**
 * Opening a file of a connected source in the person's editor, as the desktop app wires it at
 * start: the page says which source, which file and which line, and the shell does the rest, for
 * an editor the person agreed to in the shell's own dialog.
 */

const shell = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock('../../src/desktop/tauri/api', () => ({ createTauriApi: shell.create }));
vi.mock('../../src/desktop/history', () => ({ installDesktopHistory: vi.fn() }));
vi.mock('../../src/desktop/remoteHistory', () => ({ installRemoteHistory: vi.fn() }));

const { bootDesktop } = await import('../../src/desktop/boot');

const AT_REST = { closeBehavior: 'ask' as const, autoCheckUpdates: true, sourceEditor: 'none' as const };

async function boot(): Promise<Harness> {
  const h = createHarness();
  shell.create.mockReturnValue(h.api);
  await bootDesktop();
  return h;
}

afterEach(() => {
  cleanup();
  registerDesktopHost(null);
  setFileSaver(null);
  setDesktopController(null);
  setSourceEditorReach(null);
  setSourceAccess(undefined);
  setSourceDocumentKey(null);
  desktopStore.update({ settings: AT_REST, settingsOpen: false, settingsCategory: 'general' });
  useUiStore.setState({ toasts: [] });
  vi.restoreAllMocks();
});

describe('the way to the person\'s editor, set as the desktop app starts', () => {
  it('says whether an editor is chosen, and tells whoever is watching when that changes', async () => {
    const h = await boot();
    expect(sourceEditorState()).toBe('choose');
    const told = vi.fn();
    const stop = subscribeSourceEditor(told);

    expect(await getDesktopController().setSourceEditor('vscode')).toBe('confirmed');
    expect(h.api.settingsSet).toHaveBeenCalledWith({ sourceEditor: 'vscode' });
    expect(sourceEditorState()).toBe('open');
    expect(told).toHaveBeenCalled();
    stop();
  });

  it('opens a file by the document the shell knows, a handle the shell gave, and a path inside the source', async () => {
    const h = await boot();
    const reach = sourceEditorReach()!;
    // Nothing is open: there is no document to say, and the shell is not asked.
    expect(await reach.open('src_shop', 'orders/pom.xml', 12)).toBe(false);
    expect(h.api.sourceResolve).not.toHaveBeenCalled();

    await getDesktopController().newQuickDraft();
    const doc = getDesktopController().sourceDocument()!.doc;
    // No folder is connected for that source here.
    expect(await reach.open('src_shop', 'orders/pom.xml', 12)).toBe(false);
    expect(h.api.sourceResolve).toHaveBeenLastCalledWith(doc, 'src_shop');
    expect(h.api.sourceOpenInEditor).not.toHaveBeenCalled();

    h.api.sourceResolve.mockResolvedValue({ handle: 's_1', name: 'shop', reachable: true } as never);
    expect(await reach.open('src_shop', 'orders/pom.xml', 12)).toBe(true);
    expect(h.api.sourceOpenInEditor).toHaveBeenLastCalledWith(doc, 's_1', 'orders/pom.xml', 12);
    // Every argument is one of: what the shell gave, the source's id, a path inside it, a line.
    expect(JSON.stringify(h.api.sourceOpenInEditor.mock.calls)).not.toMatch(/vscode|file:|\/Users\//);

    // The shell refuses (no editor chosen, too soon after the last, a file it will not open): said as a no.
    vi.spyOn(console, 'error').mockImplementation(() => {});
    h.api.sourceOpenInEditor.mockRejectedValueOnce(new Error('refused'));
    expect(await reach.open('src_shop', 'orders/pom.xml')).toBe(false);
  });

  it('shows the setting where an editor is chosen', async () => {
    await boot();
    sourceEditorReach()!.choose();
    expect(desktopStore.getSnapshot()).toMatchObject({ settingsOpen: true, settingsCategory: 'general' });
  });

  it('is not there when the shell could not be reached', async () => {
    const h = createHarness();
    h.api.hostReady.mockRejectedValueOnce(new Error('no shell'));
    shell.create.mockReturnValue(h.api);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    setSourceEditorReach({ chosen: () => true, subscribe: () => () => {}, open: async () => true, choose: () => {} });

    await bootDesktop();

    expect(sourceEditorReach()).toBeNull();
    expect(sourceEditorState()).toBe('none');
  });
});

describe('Settings → General: the editor a source\'s files open in', () => {
  const select = () => screen.getByLabelText('Open source files in') as HTMLSelectElement;

  it('shows the setting as it is after the person answered the shell\'s dialog, never before', async () => {
    const h = await boot();
    render(<GeneralSettings />);
    expect(select().value).toBe('none');

    // The shell is asking the person, in a dialog of its own. Until they answer, the row is as it was.
    let answer: (settings: typeof AT_REST | { closeBehavior: 'ask'; autoCheckUpdates: boolean; sourceEditor: 'zed' }) => void = () => {};
    h.api.settingsSet.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)) as never);
    fireEvent.change(select(), { target: { value: 'zed' } });
    expect(h.api.settingsSet).toHaveBeenLastCalledWith({ sourceEditor: 'zed' });
    expect(select().value).toBe('none');

    // They said no: the shell answers with the setting unchanged, and so is the row.
    await act(async () => answer(AT_REST));
    expect(select().value).toBe('none');
    expect(sourceEditorState()).toBe('choose');

    // They said yes.
    fireEvent.change(select(), { target: { value: 'zed' } });
    await act(async () => {});
    expect(select().value).toBe('zed');
    expect(sourceEditorState()).toBe('open');
  });
});
