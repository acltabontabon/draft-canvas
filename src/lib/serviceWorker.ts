import { registerSW } from 'virtual:pwa-register';
import { shellActivatedHere } from './shellFence';

/** A long-lived tab still hears about a deploy: the browser otherwise only checks on navigation. */
const UPDATE_CHECK_MS = 60 * 60 * 1000;

export interface ServiceWorkerCallbacks {
  /** A new version has downloaded and is waiting. */
  onUpdateReady: () => void;
  /** Another tab activated the new version. This page still runs the old one, and its requests for
   *  code it hasn't loaded yet may now fail — it should offer a reload rather than be reloaded. */
  onUpdatedElsewhere: () => void;
  /** The saves before an update reload didn't all land. This tab is left running — reloading now
   *  would throw that work away — and `reloadAnyway` is what an explicit second choice calls. */
  onUnsavedWork?: (reloadAnyway: () => void) => void;
}

/**
 * Registers the offline app-shell Service Worker and reports back once a new version has finished
 * downloading, without ever activating it itself. The returned function is the only thing that
 * does — see About's update action, `ui/About/parts.tsx` — and it reloads only the tab it was called from,
 * after that tab's saves have landed. Every other open tab is told, and keeps its work on screen.
 *
 * Best-effort like the rest of `src/lib/`: unsupported browsers and registration failures are
 * silently ignored rather than surfaced to the user, since offline availability is a bonus, not a
 * requirement.
 */
export function initServiceWorker(
  callbacks: ServiceWorkerCallbacks,
  beforeReload: () => Promise<boolean | void> = async () => {},
): (() => void) | null {
  if (!('serviceWorker' in navigator)) return null;

  let requestedHere = false;
  let registered: ServiceWorkerRegistration | undefined;
  try {
    const updateSW = registerSW({
      immediate: false,
      onNeedRefresh: callbacks.onUpdateReady,
      // Without this, vite-plugin-pwa reloads *every* tab that had seen the update the moment any one
      // of them activates it — mid-edit, undo history and all.
      onNeedReload: () => {
        if (requestedHere) window.location.reload();
        // This tab took the shell over itself, right after opening storage at its new version: the
        // page is that build already, so there is nothing to tell it.
        else if (!shellActivatedHere()) callbacks.onUpdatedElsewhere();
      },
      onRegisteredSW: (_url, registration) => {
        if (!registration) return;
        registered = registration;
        setInterval(() => void registration.update().catch(() => {}), UPDATE_CHECK_MS);
      },
    });
    const reload = () => {
      requestedHere = true;
      // Another tab may have applied the update already: no worker is waiting, so asking one to take
      // over would answer nothing and the button would do nothing. The new build is active; just reload.
      if (registered && !registered.waiting) window.location.reload();
      else void updateSW(true);
    };
    return () => {
      void beforeReload()
        .catch(() => false)
        .then((saved) => {
          if (saved === false && callbacks.onUnsavedWork) callbacks.onUnsavedWork(reload);
          else reload();
        });
    };
  } catch {
    return null;
  }
}

/**
 * The "Reload app" of last resort (the error boundary). A plain `location.reload()` brings back the
 * same build: a worker that has already downloaded a newer one keeps waiting until every tab is
 * gone, so a crash caused by a stale chunk reloaded into the very same crash. The waiting worker is
 * asked to take over first (Workbox's `SKIP_WAITING` message), the reload follows once it controls
 * the page — or after a moment, if there was nothing waiting or it never answered.
 */
export function reloadApp(): void {
  const reload = () => window.location.reload();
  if (!('serviceWorker' in navigator)) {
    reload();
    return;
  }
  navigator.serviceWorker
    .getRegistration()
    .then((registration) => {
      const waiting = registration?.waiting;
      if (!waiting) return;
      return new Promise<void>((resolve) => {
        const done = () => {
          navigator.serviceWorker.removeEventListener('controllerchange', done);
          clearTimeout(fallback);
          resolve();
        };
        navigator.serviceWorker.addEventListener('controllerchange', done);
        waiting.postMessage({ type: 'SKIP_WAITING' });
        const fallback = setTimeout(done, 2000);
      });
    })
    .catch(() => undefined)
    .finally(reload);
}
