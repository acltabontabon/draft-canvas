import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  enteredHere,
  FULLSCREEN_SETTLE_MS,
  fullscreenAvailable,
  isFullscreen,
  leaveIfEntered,
  onFullscreenChange,
  setFullscreen,
  setFullscreenHost,
  syncFullscreen,
  toggleFullscreen,
  type FullscreenHost,
} from '../src/lib/fullscreen';

/**
 * The window made the whole screen for a presentation, and given back afterwards: through the
 * browser's own API on the page, or through the desktop shell where there is one. It only undoes
 * what it did, and a refusal is an answer, not an error.
 */
type Page = Document & { fullscreenElement: Element | null; fullscreenEnabled: boolean };
const page = document as Page;
const root = document.documentElement;

function browser(options: { enabled?: boolean; refuses?: boolean } = {}) {
  let element: Element | null = null;
  Object.defineProperty(page, 'fullscreenEnabled', { configurable: true, get: () => options.enabled ?? true });
  Object.defineProperty(page, 'fullscreenElement', { configurable: true, get: () => element });
  const change = (to: Element | null) => {
    element = to;
    document.dispatchEvent(new Event('fullscreenchange'));
  };
  root.requestFullscreen = vi.fn(async () => {
    if (options.refuses) throw new TypeError('Permissions check failed');
    change(root);
  });
  page.exitFullscreen = vi.fn(async () => change(null));
  return { change };
}

beforeEach(() => {
  setFullscreenHost(null);
});

afterEach(async () => {
  setFullscreenHost(null);
  for (const key of ['fullscreenEnabled', 'fullscreenElement'] as const) delete (page as unknown as Record<string, unknown>)[key];
  delete (root as unknown as Record<string, unknown>).requestFullscreen;
  delete (page as unknown as Record<string, unknown>).exitFullscreen;
});

describe('in a browser', () => {
  it('is offered only where the page may ask for it', () => {
    expect(fullscreenAvailable()).toBe(false);
    browser({ enabled: false });
    expect(fullscreenAvailable()).toBe(false);
    browser();
    expect(fullscreenAvailable()).toBe(true);
  });

  it('takes the whole screen and gives it back', async () => {
    browser();
    expect(isFullscreen()).toBe(false);
    expect(await setFullscreen(true)).toBe(true);
    expect(root.requestFullscreen).toHaveBeenCalledTimes(1);
    expect(isFullscreen()).toBe(true);
    // Asked for what it already is: nothing is asked of the browser.
    expect(await setFullscreen(true)).toBe(true);
    expect(root.requestFullscreen).toHaveBeenCalledTimes(1);
    expect(await toggleFullscreen()).toBe(false);
    expect(page.exitFullscreen).toHaveBeenCalledTimes(1);
  });

  it('answers a refusal with how the window is, and throws nothing', async () => {
    browser({ refuses: true });
    await expect(setFullscreen(true)).resolves.toBe(false);
    expect(isFullscreen()).toBe(false);
  });

  it('gives the screen back at the end only if it took it', async () => {
    const { change } = browser();
    // Someone made the window fullscreen themselves, before presenting.
    change(root);
    await leaveIfEntered();
    expect(page.exitFullscreen).not.toHaveBeenCalled();
    expect(isFullscreen()).toBe(true);
    change(null);

    await setFullscreen(true);
    await leaveIfEntered();
    expect(page.exitFullscreen).toHaveBeenCalledTimes(1);
    expect(isFullscreen()).toBe(false);
  });

  it('forgets it took the screen once the browser has given it back by its own means', async () => {
    const { change } = browser();
    const heard = vi.fn();
    const stop = onFullscreenChange(heard);
    await setFullscreen(true);
    // Escape, or the browser's own key: nobody asked this module.
    change(null);
    expect(heard).toHaveBeenCalledTimes(2);
    // Then fullscreen again by the person's own hand: not ours to leave.
    change(root);
    await leaveIfEntered();
    expect(page.exitFullscreen).not.toHaveBeenCalled();
    stop();
    change(null);
    expect(heard).toHaveBeenCalledTimes(3);
  });
});

describe('in the desktop app', () => {
  function shell(start = false) {
    let on = start;
    const host: FullscreenHost = {
      get: vi.fn(async () => on),
      set: vi.fn(async (next: boolean) => (on = next)),
    };
    return host;
  }

  it('asks the shell, not the page', async () => {
    browser();
    const host = shell();
    setFullscreenHost(host);
    expect(fullscreenAvailable()).toBe(true);
    expect(await setFullscreen(true)).toBe(true);
    expect(host.set).toHaveBeenCalledWith(true);
    expect(root.requestFullscreen).not.toHaveBeenCalled();
    expect(isFullscreen()).toBe(true);
    await leaveIfEntered();
    expect(host.set).toHaveBeenLastCalledWith(false);
    expect(isFullscreen()).toBe(false);
  });

  it('learns how the window already is, and leaves a fullscreen it did not make', async () => {
    const host = shell(true);
    const heard = vi.fn();
    const stop = onFullscreenChange(heard);
    setFullscreenHost(host);
    await vi.waitFor(() => expect(isFullscreen()).toBe(true));
    expect(heard).toHaveBeenCalledTimes(1);
    await leaveIfEntered();
    expect(host.set).not.toHaveBeenCalled();
    stop();
  });

  it('does not take for its own a fullscreen the system made after it last asked', async () => {
    let on = false;
    const host: FullscreenHost = { get: vi.fn(async () => on), set: vi.fn(async (next: boolean) => (on = next)) };
    setFullscreenHost(host);
    await vi.waitFor(() => expect(host.get).toHaveBeenCalledTimes(1));
    // The system's own menu or key: nobody told this module.
    on = true;
    expect(isFullscreen()).toBe(false);
    expect(await setFullscreen(true)).toBe(true);
    expect(host.set).not.toHaveBeenCalled();
    expect(isFullscreen()).toBe(true);
    await leaveIfEntered();
    expect(host.set).not.toHaveBeenCalled();
    // Asked to change it, it does: the key means "the other way from how it is".
    expect(await toggleFullscreen()).toBe(false);
    expect(host.set).toHaveBeenCalledWith(false);
  });

  it('brings a control up to date when asked, and tells its listeners only of a change', async () => {
    let on = false;
    const host: FullscreenHost = { get: vi.fn(async () => on), set: vi.fn(async (next: boolean) => (on = next)) };
    setFullscreenHost(host);
    const heard = vi.fn();
    const stop = onFullscreenChange(heard);
    expect(await syncFullscreen()).toBe(false);
    expect(heard).not.toHaveBeenCalled();
    on = true;
    expect(await syncFullscreen()).toBe(true);
    expect(heard).toHaveBeenCalledTimes(1);
    stop();
  });

  it('leaves a fullscreen it asked for while the window is still on its way there', async () => {
    // macOS animates a window into full screen: the shell has said yes, and asked again in the
    // meantime it still says no. Believing that forgot the fullscreen was ours, so leaving Present
    // within the animation left the window the whole screen.
    let on = false;
    const host: FullscreenHost = { get: vi.fn(async () => on), set: vi.fn(async (next: boolean) => (on = !next && on, next)) };
    setFullscreenHost(host);
    await vi.waitFor(() => expect(host.get).toHaveBeenCalledTimes(1));
    expect(await setFullscreen(true)).toBe(true);
    expect(await syncFullscreen()).toBe(true);
    expect(enteredHere()).toBe(true);
    await leaveIfEntered();
    expect(host.set).toHaveBeenLastCalledWith(false);
    expect(enteredHere()).toBe(false);
  });

  it('believes the shell again once the window has had time to get there', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const host: FullscreenHost = { get: vi.fn(async () => false), set: vi.fn(async (next: boolean) => next) };
      setFullscreenHost(host);
      expect(await setFullscreen(true)).toBe(true);
      vi.setSystemTime(Date.now() + FULLSCREEN_SETTLE_MS + 1);
      // Left by the system's own means, after it got there: nothing of ours is in force.
      expect(await syncFullscreen()).toBe(false);
      expect(enteredHere()).toBe(false);
      await leaveIfEntered();
      expect(host.set).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('answers with what the shell says, when the shell does not do as asked', async () => {
    const host: FullscreenHost = { get: vi.fn(async () => false), set: vi.fn(async () => false) };
    setFullscreenHost(host);
    expect(await setFullscreen(true)).toBe(false);
    expect(isFullscreen()).toBe(false);
    await leaveIfEntered();
    expect(host.set).toHaveBeenCalledTimes(1);
  });
});
