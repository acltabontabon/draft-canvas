import { beforeEach, describe, expect, it, vi } from 'vitest';

// The real preference module over a stand-in `localStorage`, as `retired-preferences.test.ts` does:
// what is checked here is exactly what is left in storage.
const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => void store.set(key, value),
  removeItem: (key: string) => void store.delete(key),
  clear: () => store.clear(),
});

/** The app starting up: the UI store hydrates as its module loads, then `App` retires old keys. */
async function start() {
  vi.resetModules();
  const { useUiStore } = await import('../src/store/uiStore');
  const { retirePreferences } = await import('../src/lib/preferences');
  retirePreferences();
  return useUiStore;
}

const DEFAULTS = { penColor: 'graphite', highlighterColor: 'yellow', penSize: 'm', highlighterSize: 'm' };

/**
 * 1.x kept the Pencil's settings as `smart|penColor|highlighterColor|penSize|highlighterSize`
 * under `ink`. Smart Ink is gone in 2.0: the inks and widths someone chose come along, the mode
 * does not, and nothing about it is written back.
 */
describe('the Pencil’s settings from 1.x', () => {
  beforeEach(() => store.clear());

  it.each([
    ['with Smart Ink selected', '1|red|green|l|s'],
    ['with Sketch selected', '0|red|green|l|s'],
  ])('keeps the inks and widths of someone who last drew %s, and drops the mode', async (_, saved) => {
    store.set('draft-canvas.ink', saved);
    const ui = await start();
    expect(ui.getState().inkPrefs).toEqual({ penColor: 'red', highlighterColor: 'green', penSize: 'l', highlighterSize: 's' });
    expect(store.get('draft-canvas.pencil')).toBe('red|green|l|s');
    expect(store.has('draft-canvas.ink')).toBe(false);
    // P, or the toolbar, picks up the one pen there is.
    ui.getState().setPencil('pen');
    expect(ui.getState().pencil).toBe('pen');
  });

  it('reads them the same on the next start, from the current key alone', async () => {
    store.set('draft-canvas.ink', '1|blue|red|s|l');
    await start();
    const ui = await start();
    expect(ui.getState().inkPrefs).toEqual({ penColor: 'blue', highlighterColor: 'red', penSize: 's', highlighterSize: 'l' });
    expect(store.get('draft-canvas.pencil')).toBe('blue|red|s|l');
    expect(store.has('draft-canvas.ink')).toBe(false);
  });

  it('writes a changed ink without any field for a mode', async () => {
    store.set('draft-canvas.ink', '1|graphite|yellow|m|m');
    const ui = await start();
    ui.getState().setInkPrefs({ penColor: 'green', penSize: 'l' });
    expect(store.get('draft-canvas.pencil')).toBe('green|yellow|l|m');
    expect(ui.getState().inkPrefs).not.toHaveProperty('smart');
  });

  it('prefers what 2.x saved over what 1.x left', async () => {
    store.set('draft-canvas.ink', '1|red|green|l|s');
    store.set('draft-canvas.pencil', 'blue|yellow|s|m');
    const ui = await start();
    expect(ui.getState().inkPrefs).toEqual({ penColor: 'blue', highlighterColor: 'yellow', penSize: 's', highlighterSize: 'm' });
  });

  it.each([
    ['nothing saved', undefined],
    ['only the mode', '1'],
    ['a value it cannot read', '1|chartreuse|<script>|xl|'],
    ['an empty value', ''],
  ])('falls back to the defaults with %s', async (_, saved) => {
    if (saved !== undefined) store.set('draft-canvas.ink', saved);
    const ui = await start();
    expect(ui.getState().inkPrefs).toEqual(DEFAULTS);
  });

  it('keeps the fields it can read beside one it cannot', async () => {
    store.set('draft-canvas.ink', '1|red|nope|l|m');
    const ui = await start();
    expect(ui.getState().inkPrefs).toEqual({ ...DEFAULTS, penColor: 'red', penSize: 'l' });
  });
});
