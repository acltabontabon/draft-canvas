import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const prefs = new Map<string, string>();
vi.mock('../src/lib/preferences', () => ({
  readPreference: (key: string) => prefs.get(key) ?? null,
  writePreference: (key: string, value: string) => void prefs.set(key, value),
  retirePreferences: () => {},
}));

const { minimumWorkspace, RETURN_MARGIN } = await import('../src/capability/policy');
const { installCapabilityWatch, SETTLE_MS } = await import('../src/store/capabilityWatch');
const { useUiStore } = await import('../src/store/uiStore');

const ui = useUiStore;
const ROOMY = { width: 1280, height: 800, coarse: false };
const SMALL = { width: 390, height: 844, coarse: true };

let measure = ROOMY;
let stop: () => void;
const resize = (next: typeof ROOMY) => {
  measure = next;
  window.dispatchEvent(new Event('resize'));
};

beforeEach(() => {
  vi.useFakeTimers();
  measure = ROOMY;
  ui.setState({ workspace: 'adequate' });
});

afterEach(() => {
  stop?.();
  window.document.body.replaceChildren();
  vi.useRealTimers();
});

describe('watching the window', () => {
  it('knows before it returns: nothing is rendered ahead of the first answer', () => {
    measure = SMALL;
    stop = installCapabilityWatch(() => measure);
    expect(ui.getState().workspace).toBe('constrained');
  });

  it('lets the minimum itself decide the first look, whatever was assumed before', () => {
    ui.setState({ workspace: 'constrained' });
    const { width, height } = minimumWorkspace(false);
    // Exactly the minimum: adequate on a first look, though not enough to come back from constrained.
    measure = { width, height, coarse: false };
    stop = installCapabilityWatch(() => measure);
    expect(ui.getState().workspace).toBe('adequate');
  });

  it('believes a size once it has held, and changes once for a window being dragged', () => {
    stop = installCapabilityWatch(() => measure);
    const seen: string[] = [];
    const unsubscribe = ui.subscribe((state, previous) => {
      if (state.workspace !== previous.workspace) seen.push(state.workspace);
    });
    for (const width of [1100, 900, 700, 500, 390]) {
      resize({ width, height: 800, coarse: false });
      vi.advanceTimersByTime(SETTLE_MS - 1);
    }
    expect(seen).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(seen).toEqual(['constrained']);
    unsubscribe();
  });

  it('waits the same in both directions, and comes back only past the margin', () => {
    stop = installCapabilityWatch(() => measure);
    resize(SMALL);
    vi.advanceTimersByTime(SETTLE_MS);
    expect(ui.getState().workspace).toBe('constrained');
    const { width, height } = minimumWorkspace(false);
    resize({ width: width + 1, height: height + 1, coarse: false });
    vi.advanceTimersByTime(SETTLE_MS);
    expect(ui.getState().workspace).toBe('constrained');
    resize({ width: width + RETURN_MARGIN, height: height + RETURN_MARGIN, coarse: false });
    vi.advanceTimersByTime(SETTLE_MS - 1);
    expect(ui.getState().workspace).toBe('constrained');
    vi.advanceTimersByTime(1);
    expect(ui.getState().workspace).toBe('adequate');
  });

  it('ignores a tab that reports no size while it is hidden', () => {
    stop = installCapabilityWatch(() => measure);
    resize({ width: 0, height: 0, coarse: false });
    vi.advanceTimersByTime(SETTLE_MS);
    expect(ui.getState().workspace).toBe('adequate');
  });

  it('follows the pointer when it is the only thing that changed', () => {
    // 720 by 520 holds the editor with a mouse and not with a finger.
    measure = { width: 720, height: 520, coarse: false };
    stop = installCapabilityWatch(() => measure);
    expect(ui.getState().workspace).toBe('adequate');
    resize({ width: 720, height: 520, coarse: true });
    vi.advanceTimersByTime(SETTLE_MS);
    expect(ui.getState().workspace).toBe('constrained');
  });
});

describe('an on-screen keyboard', () => {
  const field = () => {
    const input = window.document.createElement('textarea');
    window.document.body.append(input);
    input.focus();
    return input;
  };
  /** Tall enough for a touch editor; a keyboard takes the lower part of it. */
  const TABLET = { width: 1024, height: 768, coarse: true };
  const KEYBOARD_UP = { width: 1024, height: 400, coarse: true };

  it('is not a smaller workspace: the editor is not taken away for beginning to type', () => {
    measure = TABLET;
    stop = installCapabilityWatch(() => measure);
    field();
    resize(KEYBOARD_UP);
    vi.advanceTimersByTime(SETTLE_MS * 3);
    expect(ui.getState().workspace).toBe('adequate');
  });

  it('is forgotten when it goes away again', () => {
    measure = TABLET;
    stop = installCapabilityWatch(() => measure);
    const input = field();
    resize(KEYBOARD_UP);
    vi.advanceTimersByTime(SETTLE_MS);
    resize(TABLET);
    vi.advanceTimersByTime(SETTLE_MS);
    input.blur();
    vi.advanceTimersByTime(SETTLE_MS);
    expect(ui.getState().workspace).toBe('adequate');
  });

  it('is looked at again when the field is left: a window that really is that short is judged then', () => {
    measure = TABLET;
    stop = installCapabilityWatch(() => measure);
    const input = field();
    resize(KEYBOARD_UP);
    vi.advanceTimersByTime(SETTLE_MS);
    expect(ui.getState().workspace).toBe('adequate');
    input.blur();
    window.dispatchEvent(new Event('focusout'));
    vi.advanceTimersByTime(SETTLE_MS);
    expect(ui.getState().workspace).toBe('constrained');
  });

  it('is not what a change of width is: turning the device while typing is judged at once', () => {
    measure = TABLET;
    stop = installCapabilityWatch(() => measure);
    field();
    resize({ width: 600, height: 400, coarse: true });
    vi.advanceTimersByTime(SETTLE_MS);
    expect(ui.getState().workspace).toBe('constrained');
  });
});
