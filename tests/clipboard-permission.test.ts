import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UiStore } from '../src/store/uiStore';

// Node's own experimental `globalThis.localStorage` shadows jsdom's implementation in this
// environment (unrelated to app code) — a tiny in-memory fake stands in for `lib/preferences.ts`
// so this test exercises `requestClipboardRead`'s actual branching, same pattern as
// `personality-preference.test.tsx`.
const prefs = new Map<string, string>();
vi.mock('../src/lib/preferences', () => ({
  readPreference: (key: string) => prefs.get(key) ?? null,
  writePreference: (key: string, value: string) => void prefs.set(key, value),
}));

const { requestClipboardRead } = await import('../src/lib/clipboardPermission');

/**
 * A clipboard holding `text`, or one the browser refuses to read (`null`). `readText` is there and
 * must be left alone: in Firefox and Safari a second read is a second Paste button to press.
 */
function fakeClipboard(text: string | null, others: { types: string[] }[] = []) {
  const read = vi.fn(async () => {
    if (text === null) throw new Error('denied');
    return [...(text === '' ? [] : [{ types: ['text/html', 'text/plain'], getType: async () => ({ text: async () => text }) }]), ...others];
  });
  vi.stubGlobal('navigator', { ...navigator, clipboard: { read, readText: vi.fn(() => Promise.reject(new Error('asked twice'))) } });
  return read;
}

function fakeUi(allow: boolean) {
  return {
    notify: vi.fn(),
    requestClipboardPermission: vi.fn().mockResolvedValue(allow),
  } as unknown as UiStore;
}

describe('requestClipboardRead', () => {
  beforeEach(() => {
    prefs.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('does nothing when the Clipboard API is unavailable — no dialog, no read, no notify', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: undefined });
    const ui = fakeUi(true);

    await requestClipboardRead(ui);

    expect(ui.requestClipboardPermission).not.toHaveBeenCalled();
    expect(ui.notify).not.toHaveBeenCalled();
  });

  it('never asked + Allow + success: shows the dialog, reads, and persists "granted"', async () => {
    const read = fakeClipboard('shapes');
    const ui = fakeUi(true);

    await requestClipboardRead(ui);

    expect(ui.requestClipboardPermission).toHaveBeenCalledOnce();
    expect(read).toHaveBeenCalledOnce();
    expect(prefs.get('clipboard-permission')).toBe('granted');
    expect(ui.notify).not.toHaveBeenCalled();
  });

  it('never asked + Allow + failure: persists "denied" and shows the graceful message', async () => {
    fakeClipboard(null);
    const ui = fakeUi(true);

    await requestClipboardRead(ui);

    expect(prefs.get('clipboard-permission')).toBe('denied');
    expect(ui.notify).toHaveBeenCalledWith('Clipboard access is blocked by your browser.');
  });

  it('never asked + Not now: reads nothing, persists nothing, notifies nothing', async () => {
    const read = fakeClipboard('shapes');
    const ui = fakeUi(false);

    await requestClipboardRead(ui);

    expect(read).not.toHaveBeenCalled();
    expect(prefs.has('clipboard-permission')).toBe(false);
    expect(ui.notify).not.toHaveBeenCalled();
  });

  it('already granted: skips the dialog and reads directly', async () => {
    prefs.set('clipboard-permission', 'granted');
    const read = fakeClipboard('shapes');
    const ui = fakeUi(true);

    await requestClipboardRead(ui);

    expect(ui.requestClipboardPermission).not.toHaveBeenCalled();
    expect(read).toHaveBeenCalledOnce();
    expect(ui.notify).not.toHaveBeenCalled();
  });

  it('already granted but the read now fails: flips the preference to "denied" and notifies', async () => {
    prefs.set('clipboard-permission', 'granted');
    fakeClipboard(null);
    const ui = fakeUi(true);

    await requestClipboardRead(ui);

    expect(prefs.get('clipboard-permission')).toBe('denied');
    expect(ui.notify).toHaveBeenCalledWith('Clipboard access is blocked by your browser.');
  });

  it('previously denied: skips the dialog but still tries the read, and notifies if it fails again', async () => {
    prefs.set('clipboard-permission', 'denied');
    const read = fakeClipboard(null);
    const ui = fakeUi(true);

    await requestClipboardRead(ui);

    expect(ui.requestClipboardPermission).not.toHaveBeenCalled();
    expect(read).toHaveBeenCalledOnce();
    expect(prefs.get('clipboard-permission')).toBe('denied');
    expect(ui.notify).toHaveBeenCalledWith('Clipboard access is blocked by your browser.');
  });

  it('previously denied but the read now succeeds: recovers to "granted" without a notice', async () => {
    prefs.set('clipboard-permission', 'denied');
    fakeClipboard('shapes');
    const ui = fakeUi(true);

    await requestClipboardRead(ui);

    expect(prefs.get('clipboard-permission')).toBe('granted');
    expect(ui.notify).not.toHaveBeenCalled();
  });

  it('answers with what was there, a picture told from an empty clipboard', async () => {
    prefs.set('clipboard-permission', 'granted');
    fakeClipboard('graph TD');
    expect(await requestClipboardRead(fakeUi(true))).toEqual({ text: 'graph TD', picture: false });
    fakeClipboard('', [{ types: ['image/png'] }]);
    expect(await requestClipboardRead(fakeUi(true))).toEqual({ text: '', picture: true });
    fakeClipboard(null);
    expect(await requestClipboardRead(fakeUi(true))).toEqual({});
  });
});

describe('uiStore.requestClipboardPermission', () => {
  it('a second ask while the dialog is up settles with the same answer as the first', async () => {
    const { useUiStore } = await import('../src/store/uiStore');
    const first = useUiStore.getState().requestClipboardPermission();
    const second = useUiStore.getState().requestClipboardPermission();
    useUiStore.getState().resolveClipboardPermissionRequest(true);
    await expect(Promise.all([first, second])).resolves.toEqual([true, true]);
    expect(useUiStore.getState().clipboardPermissionRequest).toBeNull();
  });
});

describe('ClipboardPermissionDialog', () => {
  it('an ask left unanswered when the editor unmounts resolves as "not now"', async () => {
    const { createElement } = await import('react');
    const { act, render } = await import('@testing-library/react');
    const { useUiStore } = await import('../src/store/uiStore');
    const { ClipboardPermissionDialog } = await import('../src/ui/common/ClipboardPermissionDialog');

    const view = render(createElement(ClipboardPermissionDialog));
    let answer: Promise<boolean>;
    act(() => {
      answer = useUiStore.getState().requestClipboardPermission();
    });
    expect(view.getByRole('alertdialog')).toBeTruthy();

    view.unmount();
    await expect(answer!).resolves.toBe(false);
    expect(useUiStore.getState().clipboardPermissionRequest).toBeNull();
  });
});
