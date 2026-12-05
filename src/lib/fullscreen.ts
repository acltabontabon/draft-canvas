/**
 * The window, made the whole screen for a presentation, and given back afterwards.
 *
 * Two ways there. In a browser it is the Fullscreen API on the page's root, which a browser grants
 * only from a press or a key (so nothing here enters it unasked). In the desktop app the page's own
 * API is not the window's: the shell is asked instead, through a host the desktop boot hands over
 * (`setFullscreenHost`), which keeps `@tauri-apps/*` where it belongs.
 *
 * It only ever undoes what it did. A window that was already the whole screen when a presentation
 * began is left that way when it ends (`leaveIfEntered`): taking someone out of a fullscreen they
 * chose would be this module deciding how they like their window.
 */
export interface FullscreenHost {
  /** Whether the window is the whole screen now. */
  get(): Promise<boolean>;
  /** Make it so, or give the screen back. Answers with how the window is afterwards. */
  set(on: boolean): Promise<boolean>;
}

type Listener = () => void;

let host: FullscreenHost | null = null;
/**
 * What the shell last said, where there is one: asking it is not instant, and a control needs an
 * answer to draw. It can be out of date, because a window is also made fullscreen by the system's
 * own means (a menu, a title-bar button, a key), which tell nobody here: so nothing is decided on
 * it. Every change asks the shell first, and `syncFullscreen` brings it up to date.
 */
let hostOn = false;
/** Whether the fullscreen now in force is one this module entered. */
let entered = false;
/**
 * How long a window asked to be the whole screen may take to get there before the shell's "no" is
 * believed again. macOS animates the change (about 0.7 s), and a shell asked in the meantime says
 * it is not fullscreen yet: taken at its word, that forgot the fullscreen was ours, so leaving
 * Present within the animation left the window the whole screen.
 */
export const FULLSCREEN_SETTLE_MS = 1500;
/** Until when a host "off" is not believed, after this module asked for "on" (0: not waiting). */
let settlingUntil = 0;
const settling = (): boolean => settlingUntil > Date.now();
const listeners = new Set<Listener>();

interface VendorDocument extends Document {
  webkitFullscreenEnabled?: boolean;
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
}
interface VendorElement extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
}

const page = (): VendorDocument | null => (typeof document === 'undefined' ? null : (document as VendorDocument));

function tell(): void {
  for (const listener of listeners) listener();
}

/** Takes the shell's word for how the window is, and says so to whoever is listening if it changed. */
function heardFromHost(from: FullscreenHost, on: boolean): void {
  if (host !== from) return;
  // Still on its way to the whole screen it was asked for: "not yet" is not "left".
  if (!on && settling()) return;
  // Not fullscreen any more, by whatever means: nothing of ours is in force.
  if (!on) entered = false;
  if (hostOn === on) return;
  hostOn = on;
  tell();
}

/** Set by the desktop boot, once; `null` in a browser. */
export function setFullscreenHost(next: FullscreenHost | null): void {
  host = next;
  hostOn = false;
  entered = false;
  settlingUntil = 0;
  void syncFullscreen();
}

/**
 * Asks the shell how the window is now, where there is one: called when a control that shows the
 * state comes up. In a browser there is nothing to ask, since the page hears every change itself.
 */
export async function syncFullscreen(): Promise<boolean> {
  const asked = host;
  if (!asked) return isFullscreen();
  try {
    heardFromHost(asked, await asked.get());
  } catch {
    // No answer: what was last heard stands.
  }
  return isFullscreen();
}

/** Whether the window can be made the whole screen from here at all: where it cannot, nothing offers it. */
export function fullscreenAvailable(): boolean {
  if (host) return true;
  const doc = page();
  if (!doc) return false;
  const root = doc.documentElement as VendorElement;
  return (doc.fullscreenEnabled ?? doc.webkitFullscreenEnabled ?? false) && typeof (root.requestFullscreen ?? root.webkitRequestFullscreen) === 'function';
}

/** Whether the window is the whole screen now. */
export function isFullscreen(): boolean {
  if (host) return hostOn;
  const doc = page();
  return !!doc && (doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null) !== null;
}

/**
 * Makes the window the whole screen, or gives the screen back. Answers with how it is afterwards:
 * a browser may refuse (no press behind the call, a policy), and a refusal is not an error here.
 */
export async function setFullscreen(on: boolean): Promise<boolean> {
  try {
    if (host) {
      const asked = host;
      // How it is now, from the shell itself: a window already the whole screen by the person's
      // own hand is not one this module entered, and is not asked for again.
      const was = await asked.get();
      // Asked to give the screen back while it is still on its way there: the shell's "not
      // fullscreen" is the animation, not the window, so it is asked all the same.
      const onItsWay = !on && settling();
      if (was === on && !onItsWay) {
        heardFromHost(asked, was);
        return was;
      }
      settlingUntil = on ? Date.now() + FULLSCREEN_SETTLE_MS : 0;
      const now = await asked.set(on);
      if (host === asked) {
        entered = now && on;
        // Refused: there is nothing on its way.
        if (on && !now) settlingUntil = 0;
        heardFromHost(asked, now);
      }
      return now;
    }
    if (on === isFullscreen()) return on;
    const doc = page();
    if (!doc) return false;
    if (on) {
      const root = doc.documentElement as VendorElement;
      await (root.requestFullscreen ?? root.webkitRequestFullscreen)?.call(root);
      entered = isFullscreen();
    } else {
      await (doc.exitFullscreen ?? doc.webkitExitFullscreen)?.call(doc);
      entered = false;
    }
  } catch {
    // Refused: the window is as it was, which is what is answered.
  }
  return isFullscreen();
}

/** The other way from how it is now. */
export async function toggleFullscreen(): Promise<boolean> {
  // In a browser nothing is waited on before the request: it is granted only to a press or a key,
  // and some browsers count only what happens in the same turn as one.
  if (!host) return setFullscreen(!isFullscreen());
  return setFullscreen(!(await syncFullscreen()));
}

/**
 * Whether the fullscreen now in force is one this module entered: a viewer the window made the
 * whole screen is held as the viewer while it lasts (`commands/experience.ts`), since the size it
 * now has is the fullscreen's, not the window's.
 */
export function enteredHere(): boolean {
  return entered;
}

/** Gives the screen back only if this module took it: a fullscreen someone chose themselves stays. */
export async function leaveIfEntered(): Promise<void> {
  if (!entered) return;
  if (!(await syncFullscreen())) {
    entered = false;
    return;
  }
  await setFullscreen(false);
}

/**
 * Hears every change, whoever made it: the browser's own key and Escape leave fullscreen without
 * asking anyone, and a control that shows the state has to follow.
 */
export function onFullscreenChange(listener: Listener): () => void {
  listeners.add(listener);
  const doc = page();
  const heard = () => {
    // Left by the browser's own means: nothing of ours is in force any more.
    if (!isFullscreen()) entered = false;
    listener();
  };
  doc?.addEventListener('fullscreenchange', heard);
  doc?.addEventListener('webkitfullscreenchange', heard);
  return () => {
    listeners.delete(listener);
    doc?.removeEventListener('fullscreenchange', heard);
    doc?.removeEventListener('webkitfullscreenchange', heard);
  };
}
