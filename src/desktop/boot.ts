import { setFileSaver } from '../export/download';
import { DesktopLibrary } from './libraryHost';
import { setEntryOpener, setLibraryHost } from '../host/library';
import { installDesktopRelays } from './relay';
import { launchChoice } from '../lib/launch';
import { registerDesktopHost } from '../host/hostInfo';
import { startArrange } from '../commands/arrange';
import { logDiagnostic } from '../lib/diagnostics';
import { useUiStore } from '../store/uiStore';
import { authoringNow } from '../store/authoring';
import { DesktopError, type DesktopApi } from './api';
import { createHostLink } from './channel';
import { dispatchEditCommand } from './commands';
import { DesktopController, type DesktopUi } from './controller';
import { desktopStore } from './store';
import { createExplorerSaver } from './saveExplorer';
import { createTauriApi } from './tauri/api';
import { installDesktopHistory } from './history';
import { installRemoteHistory } from './remoteHistory';
import { installDesktopSources } from './sources';
import { setDesktopController } from './useDesktop';
import { installWebviewMenu } from './webviewMenu';
import { setSourceEditorReach } from '../store/sourceEditor';
import { setFullscreenHost } from '../lib/fullscreen';

/** Exports go through the shell's Save dialog. Cancelling it rejects the way the export dialog expects a cancel to. */
function fileSaverFor(api: DesktopApi) {
  return async (blob: Blob, fileName: string): Promise<void> => {
    const dot = fileName.lastIndexOf('.');
    const extension = dot > 0 ? fileName.slice(dot + 1) : '';
    const filters = extension ? [{ name: extension.toUpperCase(), extensions: [extension] }] : [];
    try {
      if (!(await api.exportFile(fileName, filters, new Uint8Array(await blob.arrayBuffer())))) {
        throw new DOMException('The export was cancelled.', 'AbortError');
      }
    } catch (error) {
      if (error instanceof DesktopError) throw new Error(error.message);
      throw error;
    }
  };
}

const ui: DesktopUi = {
  openAbout: () => useUiStore.getState().setAboutOpen(true),
  openShortcuts: () => useUiStore.getState().setShortcutsOpen(true),
  openSettings: () => desktopStore.update({ settingsOpen: true }),
  notify: (message, action) => useUiStore.getState().notify(message, 'info', action),
  editCommand: dispatchEditCommand,
  canvasCommand: (command) => {
    const ui = useUiStore.getState();
    // With a diagram open the canvas's settings are beside it, in Appearance, not in a dialog over it.
    // Only where a diagram is being drawn: the viewer and a presentation have no panel to open.
    if (command === 'canvas-settings') return authoringNow() ? ui.setStylePanelOpen(true, 'canvas') : undefined;
    if (command === 'find-replace') return ui.setFindReplaceOpen(true);
    if (command === 'commands') return ui.setCommandPaletteOpen(true);
    // Arrange shows its result first, whichever way it is asked for: the same preview the palette opens.
    void startArrange();
  },
  openMove: () => {
    const { doc } = desktopStore.getSnapshot();
    if (doc.kind === 'file') desktopStore.update({ moveTarget: { file: { kind: 'open' } } });
    // A draft has no file to move yet; saving it is what puts it somewhere.
    else if (doc.kind === 'quick') useUiStore.getState().notify('Save this draft to a file first, then move it to a project.');
  },
  openRename: () => {
    const { doc } = desktopStore.getSnapshot();
    if (doc.kind === 'file') {
      desktopStore.update({ renameTarget: { kind: 'open' } });
      return;
    }
    // A draft has no file to rename yet: its name is its diagram title, so "Rename draft" is editing
    // that, the same field Home's suggestion for the first Save reads from.
    if (doc.kind === 'quick') {
      const input = document.querySelector<HTMLInputElement>('.dc-title-input');
      if (input) {
        input.focus();
        input.select();
      } else {
        useUiStore.getState().notify('Nothing is open to rename yet.');
      }
    }
  },
};

/**
 * Starts the desktop shell's half of the app before anything renders, so the first thing shown is
 * Home (or the file the OS asked for) rather than the browser's Library. If the shell can't be
 * reached the app falls back to being the web app in a window, which still works — and says why.
 */
export async function bootDesktop(): Promise<void> {
  // Before the shell is reached, and whether or not it is: this is a window of the app either way.
  installWebviewMenu();
  try {
    const nativeApi = createTauriApi();
    const api: DesktopApi = { ...nativeApi, saveAs: createExplorerSaver(nativeApi, desktopStore) };
    const { channel, link } = createHostLink();
    const controller = new DesktopController({ api, link, store: desktopStore, ui });
    setDesktopController(controller);
    registerDesktopHost({ channel, returnHome: () => void controller.returnHome() });
    setFileSaver(fileSaverFor(api));
    await controller.start();
    // The library Home lists and searches (`desktop/libraryHost.ts`): listed from what the shell
    // keeps, then each project scanned and read in the background, never holding up the window.
    const library = new DesktopLibrary(api);
    library.onDraftsChanged = () => void controller.refreshDrafts();
    setLibraryHost(library);
    controller.onDiskChanged((projects, overflow) => library.diskChanged(projects, overflow));
    setEntryOpener((entry) => {
      const recent = DesktopLibrary.recentHandle(entry);
      if (recent) return controller.openHandle(recent);
      return entry.draft ? controller.recover(entry.draft) : entry.relPath ? controller.openProjectFile(entry.root, entry.relPath) : Promise.resolve();
    });
    // Files opened outside any project, as Home's Recent row has them; and a project added or
    // forgotten lists the library again.
    let projects = desktopStore.getSnapshot().projects.map((project) => project.info.handle).join('|');
    // A project the controller listed again (after a move, a rename, a new canvas) is looked at again.
    const listed = new Map(desktopStore.getSnapshot().projects.map((project) => [project.info.handle, project.files]));
    // Home's drafts changed (one deleted, restored, saved): the library looks at drafts again.
    let drafts = desktopStore.getSnapshot().recovery;
    const feed = () => {
      const state = desktopStore.getSnapshot();
      if (state.recovery !== drafts) {
        drafts = state.recovery;
        library.diskChanged(['drafts'], false);
      }
      const changed = state.projects.filter((project) => listed.has(project.info.handle) && listed.get(project.info.handle) !== project.files).map((project) => project.info.handle);
      for (const project of state.projects) listed.set(project.info.handle, project.files);
      if (changed.length > 0) library.diskChanged(changed, false);
      library.setProjectPaths(new Map(state.projects.map((project) => [project.info.handle, project.info.displayPath])));
      library.setRecents(state.recents.filter((item) => item.kind === 'file').map((item) => ({ handle: item.handle, name: item.name, lastOpenedMs: item.lastOpenedMs, displayPath: item.displayPath })));
      const now = state.projects.map((project) => project.info.handle).join('|');
      if (now !== projects) {
        projects = now;
        void library.relist().then(() => library.refresh());
      }
    };
    desktopStore.subscribe(feed);
    feed();
    void library.start();
    // Before anything can start or join a session: the policy decides which connections may be made.
    await installDesktopRelays(api);
    // History is kept by the shell here, for whatever working copy the controller has open: set up
    // once the shell has answered, still before anything renders. Set up before, it outlived a
    // fallback, and the web app that came up recorded every diagram's history through a shell that
    // wasn't there.
    installDesktopHistory(api, () => controller.historyCopyKey());
    installRemoteHistory(api, () => controller.historyFile());
    // Connected sources are read by the shell here, never by the page's own folder picker.
    installDesktopSources(api, () => controller.sourceDocument(), () => controller.keepDraftForSources());
    // A reference into a source can be opened in the person's editor: the page says which source,
    // which file of it and which line, and the shell does the rest for the editor chosen in
    // Settings, or refuses. Nothing here names a program, a path on the machine or an address.
    setSourceEditorReach({
      chosen: () => desktopStore.getSnapshot().settings.sourceEditor !== 'none',
      subscribe: desktopStore.subscribe,
      open: async (sourceId, path, line) => {
        try {
          const doc = controller.sourceDocument()?.doc;
          const resolved = doc ? await api.sourceResolve(doc, sourceId) : null;
          if (!doc || !resolved) return false;
          await api.sourceOpenInEditor(doc, resolved.handle, path, line);
          return true;
        } catch (error) {
          logDiagnostic(error, { operation: 'desktop-source-open-in-editor' });
          return false;
        }
      },
      choose: () => desktopStore.update({ settingsOpen: true, settingsCategory: 'general' }),
    });
    // A presentation's Full screen is the window's here, not the page's: the shell is asked.
    setFullscreenHost({ get: () => api.windowFullscreen(), set: (on) => api.windowFullscreen(on) });
    // "When Draft Canvas opens: the last diagram" (Settings → General): only once everything above
    // is in place, and only when nothing was opened in the meantime (a file opened with the app wins).
    if (launchChoice() === 'last') void controller.restoreLast();
  } catch (error) {
    logDiagnostic(error, { operation: 'desktop-boot' });
    // No shell, so nothing opens a source's file: a reference is plain text, as in a browser.
    setSourceEditorReach(null);
    setFullscreenHost(null);
    setDesktopController(null);
    registerDesktopHost(null);
    setFileSaver(null);
    useUiStore.getState().notify(
      'Draft Canvas couldn’t start its desktop features, so files, projects and agent access aren’t available in this window, and diagrams are kept in its own storage. Restart Draft Canvas to try again.',
      'error',
    );
  }
}
