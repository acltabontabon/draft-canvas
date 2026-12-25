import { readPreference, writePreference } from './preferences';
import type { UiStore } from '../store/uiStore';

const KEY = 'clipboard-permission';

function isClipboardReadAvailable(): boolean {
  return typeof navigator.clipboard?.readText === 'function';
}

function getPreference(): 'granted' | 'denied' | 'unknown' {
  const raw = readPreference(KEY);
  return raw === 'granted' || raw === 'denied' ? raw : 'unknown';
}

/**
 * The clipboard's text and whether it holds a picture instead, or `null` when it could not be read.
 * Read once: Firefox and Safari ask for each read with a Paste button of their own, and `readText`
 * says nothing of a picture, which then took a second one.
 */
async function readClipboard(): Promise<{ text: string; picture: boolean } | null> {
  const { clipboard } = navigator;
  try {
    if (typeof clipboard.read !== 'function') {
      const text = await clipboard.readText();
      return typeof text === 'string' ? { text, picture: false } : null; // a stub that returns nothing
    }
    const items = await clipboard.read();
    const plain = items.find((item) => item.types.includes('text/plain'));
    const text = plain ? await (await plain.getType('text/plain')).text() : '';
    return { text, picture: text === '' && items.some((item) => item.types.some((type) => type.startsWith('image/'))) };
  } catch {
    // Permission denied, insecure context, or a rejecting stub.
    return null;
  }
}

/**
 * What is on the clipboard, for the two call sites with no real `ClipboardEvent` to read from: the
 * context-menu and command-palette "Paste" commands (see `commands/registry.ts`). Plain Cmd/Ctrl+V
 * never goes through here at all: it reads a native paste event's `clipboardData` directly (see
 * `EditorScreen.tsx`), which needs no permission.
 *
 * Never throws. Denied, unavailable or dismissed is an empty answer, and a paste with nothing to go
 * by puts down what this tab copied last.
 *
 * `navigator.permissions.query({name: 'clipboard-read'})` is deliberately not used as a source of
 * truth here — Firefox and Safari don't reliably support querying that permission name, so state
 * is inferred instead from our own dialog's outcome and from whether a real read went through.
 */
export async function requestClipboardRead(ui: Pick<UiStore, 'notify' | 'requestClipboardPermission'>): Promise<{ text?: string; picture?: boolean }> {
  if (!isClipboardReadAvailable()) return {}; // nothing to ask permission for

  // Never asked — show the small explanation before ever touching navigator.clipboard. Asked before
  // (either way): skip it and just try. A remembered "denied" is not final — a dismissed browser
  // prompt in Firefox/Safari rejects the read once, and the user may since have allowed it in site
  // settings — so every explicit Paste gets a real attempt, and a success flips the preference back.
  // "Not now" or dismissed is not persisted; ask again next explicit action.
  if (getPreference() === 'unknown' && !(await ui.requestClipboardPermission())) return {};

  const held = await readClipboard();
  writePreference(KEY, held ? 'granted' : 'denied');
  if (!held) ui.notify('Clipboard access is blocked by your browser.');
  return held ?? {};
}
