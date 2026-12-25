import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { APP_TITLE } from './product';
import { initServiceWorker } from './lib/serviceWorker';
import { flushAllAutosaves } from './storage/autosave';
import { useUiStore } from './store/uiStore';
import { installCapabilityWatch } from './store/capabilityWatch';
import { applyPointerFamily } from './lib/pointerFamily';
import { whenStyled } from './lib/whenStyled';

import '@xyflow/react/dist/base.css';
import './styles/tokens.css';
import './styles/app.css';
import './styles/share.css';
// `canvas.css` is not here: it styles only the editor, so `EditorScreen` imports it and it ships in
// the editor's lazy chunk instead of holding up the Library's first paint.

const container = document.getElementById('root');
if (!container) throw new Error('Missing #root element.');

// In the desktop app the shell is up before the first paint, so the first thing shown is Home or
// the file the OS opened. `__DESKTOP__` is false in the web build, which drops all of this. The same
// build opened from a LAN link, in someone else's browser, has no shell: it runs as the web app.
if (__DESKTOP__) {
  const { insideDesktopShell } = await import('./desktop/tauri/shell');
  if (insideDesktopShell()) {
    const { bootDesktop } = await import('./desktop/boot');
    await bootDesktop();
  }
}

whenStyled(() => {
  // Measured before anything is rendered: whether this window has room for the editor is known by
  // the first paint (`capability/policy.ts`), so Home offers only what the window can do and a
  // diagram opens as the editor or the viewer, never as one and then the other.
  installCapabilityWatch();

  // Whose pointer shows over the canvas, on the root before the first paint: the stylesheet reads it.
  applyPointerFamily();

  createRoot(container).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
});

/** A reload with unsaved work would silently drop it (a pending cross-tab conflict, a full disk, a
 *  closed connection) — so it stays a choice the user makes, with Export still one click away. */
function warnUnsavedBeforeReload(reloadAnyway: () => void): void {
  useUiStore.getState().notify("Your latest changes aren’t saved. Export the diagram first, or reload anyway.", 'error', {
    label: 'Reload anyway',
    run: reloadAnyway,
  });
}

// Preview names itself in the tab and window title from the first paint (the HTML says Stable's).
document.title = APP_TITLE;

// Offline app-shell caching. Registered after the initial render so
// it never delays first paint; the returned activate function only ever runs
// on the user's own explicit "Reload to update" action (see `ui/About/parts.tsx`).
const activateUpdate = initServiceWorker(
  {
    onUpdateReady: () => useUiStore.getState().setUpdateReady(),
    onUpdatedElsewhere: () =>
      useUiStore.getState().notify('Draft Canvas was updated in another tab.', 'info', {
        label: 'Reload',
        run: () =>
          void flushAllAutosaves().then((saved) => {
            const reload = () => window.location.reload();
            if (saved) reload();
            else warnUnsavedBeforeReload(reload);
          }),
      }),
    onUnsavedWork: warnUnsavedBeforeReload,
  },
  flushAllAutosaves,
);
useUiStore.getState().registerActivateUpdate(activateUpdate);
