/**
 * The offline shell, kept in step with the storage fence.
 *
 * Opening `draft-canvas` at v5 shuts every 1.x tab out of it. If the shell a reload is answered
 * from were still 1.x's, a fenced tab reloading (or a new tab, or an offline one) would get 1.x
 * back, and 1.x can no longer open storage. So before v5 is opened, this build's service worker is
 * registered and given a moment to finish installing; once v5 is open, it is asked to take over,
 * so the next load of any tab is this build. Nothing is reloaded by force: open tabs carry on, are
 * told, and reload when the person chooses.
 *
 * Best-effort like the rest of the worker code: no service workers, offline, or a worker that is
 * slow to install never holds storage back for longer than the timeout.
 */

/** Where vite-plugin-pwa puts the worker it generates, and the scope it registers it for. */
const SHELL_SCRIPT = './sw.js';
const SHELL_SCOPE = './';

/** How long opening storage waits for the shell to install before going ahead anyway. */
export const SHELL_INSTALL_WAIT_MS = 6000;

let activatedHere = false;

/** This tab activated the shell itself, right after the fence. Its own page is this build already:
 *  the worker taking over is not "updated in another tab", and is no reason to reload. */
export function shellActivatedHere(): boolean {
  return activatedHere;
}

function workersAvailable(): boolean {
  return import.meta.env.PROD && !__DESKTOP__ && typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
}

function withTimeout(work: Promise<unknown>, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    void work.catch(() => undefined).finally(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}

/** Resolves once `worker` has finished installing, one way or the other. */
function installed(worker: ServiceWorker): Promise<void> {
  return new Promise((resolve) => {
    const settled = () => worker.state !== 'parsed' && worker.state !== 'installing';
    if (settled()) {
      resolve();
      return;
    }
    const check = () => {
      if (!settled()) return;
      worker.removeEventListener('statechange', check);
      resolve();
    };
    worker.addEventListener('statechange', check);
  });
}

/**
 * Whether some build's shell was here before this page load: one that could answer the next load.
 * It controls this page, or its registration has a worker that is active or waiting. False where
 * there are no service workers to answer anything. When the browser can't say, the answer is yes:
 * the caller then waits for this build's shell, which is the safe side.
 *
 * A registration with a worker that is only installing is not one: it is this visit's own first
 * install, begun by the page a moment ago (`lib/serviceWorker.ts` registers on load, which can come
 * before storage is opened). Counted as an earlier shell, it made every first visit wait for
 * itself.
 */
export async function earlierShellHere(): Promise<boolean> {
  if (!workersAvailable()) return false;
  try {
    if (navigator.serviceWorker.controller) return true;
    const registration = await navigator.serviceWorker.getRegistration(SHELL_SCOPE);
    return registration !== undefined && (registration.active !== null || registration.waiting !== null);
  } catch {
    return true;
  }
}

/**
 * Registers this build's worker and waits, at most `timeoutMs`, for it to be installed (waiting or
 * active). Without service workers, or offline, it returns at once: storage opens regardless.
 */
export async function ensureShellInstalled(timeoutMs = SHELL_INSTALL_WAIT_MS): Promise<void> {
  if (!workersAvailable() || navigator.onLine === false) return;
  await withTimeout(
    (async () => {
      const registration = await navigator.serviceWorker.register(SHELL_SCRIPT, { scope: SHELL_SCOPE });
      // An existing registration is not checked again by `register`: ask, so a 1.x worker that is
      // still the newest one the browser knows is replaced by this build's.
      if (!registration.installing) await registration.update().catch(() => undefined);
      const worker = registration.installing;
      if (worker) await installed(worker);
    })(),
    timeoutMs,
  );
}

/**
 * After v5 is open: asks the installed (or still installing) worker to take over now instead of
 * waiting for every 1.x tab to close. The `SKIP_WAITING` message is what Workbox's generated worker
 * answers. Pages it then controls are told by the existing "updated in another tab" toast.
 */
export async function activateShell(): Promise<void> {
  if (!workersAvailable()) return;
  try {
    const registration = await navigator.serviceWorker.getRegistration(SHELL_SCOPE);
    if (!registration) return;
    if (!registration.installing && !registration.waiting) await registration.update().catch(() => undefined);
    const worker = registration.installing ?? registration.waiting;
    if (!worker) return;
    activatedHere = true;
    worker.postMessage({ type: 'SKIP_WAITING' });
  } catch {
    // Offline availability is a bonus: the worker activates on its own once 1.x tabs are closed.
  }
}
