import { isEditableTarget } from '../lib/isEditableTarget';

/**
 * The desktop window is the app, not a page. Right-clicking anywhere Draft Canvas has no menu of
 * its own (Home, the toolbar, a panel's empty space) showed the webview's instead: Back, Refresh,
 * Save as, Print. None of those means anything here, and Refresh throws away what is on screen.
 *
 * So the webview's menu is declined everywhere but in a text field, which keeps the system's own
 * (cut, copy, paste, spelling): the same line `isEditableTarget` draws for the canvas's right-click.
 * Declined on `window`, after every handler of the app's own has run, and never stopped: a place
 * that has a menu still gets the event and shows it.
 *
 * While developing, Shift with the right-click lets the webview's menu through, for Inspect.
 */
function declineWebviewMenu(event: MouseEvent): void {
  if (isEditableTarget(event.target)) return;
  if (import.meta.env.DEV && event.shiftKey) return;
  event.preventDefault();
}

let installed = false;

/** Idempotent, and for the life of the window. */
export function installWebviewMenu(): void {
  if (installed) return;
  installed = true;
  window.addEventListener('contextmenu', declineWebviewMenu);
}
