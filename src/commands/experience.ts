/**
 * Brings the viewer on screen, or takes it off, as the window and the person ask
 * (`desiredViewerIn`), when it is safe to. What is committed is `uiStore.viewerFor`.
 *
 * The two are kept apart on purpose. What is asked for can change at any moment: a window is
 * resized mid-drag, a phone is turned while a label is being typed. What is on screen, and the lock
 * that goes with it (`editingLockedIn`), changes only here, in one store write, once nothing is in
 * flight. So an edit under way is never cut off by a lock that arrived before it finished.
 *
 * The rules, each held by `tests/experience.test.ts`:
 *
 * - Permission is not delayed, and is not this module's to commit. Read-only access is the viewer
 *   by being set (`viewingIn`); this module only tidies up afterwards (`afterRevocation`).
 * - A change for a local reason (the window, the person's "View only") settles first: text being
 *   typed is committed, and a gesture in hand is left to end by its own rules. While it waits
 *   (`experiencePending`) nothing new is authored: the store refuses it (`authoringHeld`) and new
 *   input is not let through.
 * - A wait always ends. A release, a cancelled pointer, a lost capture, the window losing focus or
 *   being hidden all come back here; a gesture left open with no pointer down is closed.
 * - A change whose cause has gone is dropped, having changed nothing.
 * - A presentation or a walkthrough is not interrupted by the window: the change waits for it.
 * - Nor is a viewer shown for the window's size that was made the whole screen from here
 *   (`enteredHere`): the size it has is the fullscreen's, not the window's. Held while it lasts
 *   and, once given back, until the window's own size has been heard. A viewer the person asked
 *   for is not held: asking to edit is theirs to do, full screen or not.
 * - Nothing but the experience is written: not the selection, the room, the camera, the history
 *   or the file. Being in the viewer is not presenting, and this never says it is.
 */
import { enteredHere, FULLSCREEN_SETTLE_MS, onFullscreenChange } from '../lib/fullscreen';
import { isEditableTarget } from '../lib/isEditableTarget';
import { SETTLE_MS } from '../store/capabilityWatch';
import { beginSettlement, isInteracting, putDownAuthoring, settling, useEditorStore } from '../store/editorStore';
import { closeLens } from '../store/evolution/historyView';
import { desiredViewerIn, useUiStore } from '../store/uiStore';

/** Pointers that are down, by id. A change to the viewer waits while there is one. */
const pointers = new Set<number>();
/** Whether what last ended a gesture was a cancellation, not a release: an open gesture is then put back, not kept. */
let cancelled = false;
/** The settlement open across a release (a release is several events: pointerup, mouseup, click). */
let closeRelease: (() => void) | null = null;
let releaseTimer: ReturnType<typeof setTimeout> | null = null;
let reconciling = false;
/**
 * A fullscreen entered here has just been given back while it held the viewer. The window is going
 * back to its own size, which the workspace hears only once it settles (`capabilityWatch.ts`), and
 * the desktop animates first: until then the size last heard is still the whole screen's, and
 * believing it would show the editor for a moment. A new size ends the wait; this is the backstop
 * for a window that came back no smaller.
 */
let screenLeaving: ReturnType<typeof setTimeout> | null = null;
const SCREEN_LEFT_MS = FULLSCREEN_SETTLE_MS + SETTLE_MS;

function endScreenLeaving(): void {
  if (screenLeaving === null) return;
  clearTimeout(screenLeaving);
  screenLeaving = null;
}

const settlers = new Set<() => void>();
const cancellers = new Set<() => void>();

/**
 * Registers what must be written before the editor is left: work a component holds outside the
 * store that leaving a field does not commit (a nudge waiting for its frame, an attachment card's
 * text). Called synchronously, inside a settlement. Returns the function that unregisters it.
 */
export function onSettle(run: () => void): () => void {
  settlers.add(run);
  return () => void settlers.delete(run);
}

/**
 * Registers how a gesture the store cannot see is abandoned (a drag React Flow is tracking, a
 * connector being drawn from a handle). Called when access is taken away mid-gesture, after the
 * lock is on. Returns the function that unregisters it.
 */
export function onCancelGestures(run: () => void): () => void {
  cancellers.add(run);
  return () => void cancellers.delete(run);
}

function inFlight(): boolean {
  return pointers.size > 0 || isInteracting() || useUiStore.getState().interactionActive;
}

/** Commits the text in the field being left, and whatever else was registered, as the last edits of the editor. */
function settleNow(): void {
  settling(() => {
    const active = typeof document === 'undefined' ? null : document.activeElement;
    // A field commits what was typed when it is left, inside this call: the write is in the store
    // before the next line runs, and before any lock.
    if (active instanceof HTMLElement && isEditableTarget(active)) active.blur();
    for (const run of [...settlers]) run();
  });
}

/**
 * A gesture the store still holds open with no pointer down has nobody left to end it (a touch
 * the browser took over, a window that lost focus mid-drag). It is closed here, the way its own
 * handlers would have: put back if it was cancelled, kept as it stands if it was simply left.
 */
function closeOrphanedGesture(): void {
  if (pointers.size > 0) return;
  const editor = useEditorStore.getState();
  if (isInteracting()) {
    if (cancelled) editor.abandonInteraction();
    else settling(() => editor.endInteraction());
  }
  if (useUiStore.getState().interactionActive) useUiStore.getState().setInteractionActive(false);
}

/**
 * Brings the experience to what is asked for now, or leaves it and waits. Safe to call at any
 * time and any number of times: every trigger calls this one function, and it reads everything
 * afresh, so a request that went stale while it waited is simply not there any more.
 */
export function reconcileExperience(): void {
  if (reconciling) return;
  // A release is being handed to its listeners, and they are finishing the gesture: one of them
  // lowers `interactionActive` before it writes what the gesture did. Looked at once they are all
  // done (`finishRelease`), never in between.
  if (releaseTimer !== null) return;
  reconciling = true;
  try {
    const ui = useUiStore.getState();
    const want = desiredViewerIn(ui);
    if (want === ui.viewerFor) {
      // Nothing to change, so nothing is waiting: the window went back before the gesture ended.
      if (ui.experiencePending) ui.setExperiencePending(null);
      return;
    }
    // Already being read, by access or for another local reason: nothing is being drawn, so there
    // is nothing to settle and nothing on screen moves. The local reason is kept current all the
    // same, so that when access is given back, what the window and the person ask is already in
    // charge and the editor does not appear for a moment in a window too small for it.
    if (ui.readOnly !== null || (ui.viewerFor !== null && want !== null)) {
      ui.commitViewer(want);
      return;
    }
    const editor = useEditorStore.getState();
    if (want === null) {
      // The viewer holds nothing to settle. A walkthrough being read is not cut short by a window
      // that grew: this runs again when it ends. Nor is a viewer shown for the window's size that
      // grew because it was made the whole screen from here: this runs again when the screen is
      // given back. One the person asked for is left when they ask to edit, full screen or not.
      if (editor.flowPlayback.active) return;
      if (ui.viewerFor === 'workspace' && (enteredHere() || screenLeaving !== null)) return;
      ui.commitViewer(null);
      return;
    }
    // To the viewer, for a local reason. A presentation fills the window at any size and is the
    // presenter's to end.
    if (editor.mode === 'present') return;
    settleNow();
    closeOrphanedGesture();
    if (inFlight()) {
      if (!useUiStore.getState().experiencePending) useUiStore.getState().setExperiencePending({ reason: want });
      return;
    }
    putDownAuthoring();
    closeLens();
    useUiStore.getState().commitViewer(want);
  } finally {
    reconciling = false;
  }
}

/**
 * Access was taken away and the lock is already on. What was in hand is put back rather than
 * finished: authorization is never held open for an edit. Text being typed is not added.
 */
function afterRevocation(): void {
  const active = typeof document === 'undefined' ? null : document.activeElement;
  const typing = active instanceof HTMLElement && isEditableTarget(active) && active.closest('.dc-editor') !== null;
  for (const run of [...cancellers]) run();
  useEditorStore.getState().abandonInteraction();
  if (useUiStore.getState().interactionActive) useUiStore.getState().setInteractionActive(false);
  pointers.clear();
  if (typing) {
    // Leaving the field asks the store to write, and the store refuses: said, so the words are not
    // assumed to be in the diagram.
    (active as HTMLElement).blur();
    useUiStore.getState().notify('What you were typing was not added: this diagram is now view only.');
  }
  putDownAuthoring();
  closeLens();
  // A presentation run from the editor has no editor to go back to; the viewer is not presenting.
  if (useEditorStore.getState().mode === 'present') useEditorStore.getState().setMode('edit');
}

/** The release has been handed to every listener: what it wrote is in, so the settlement closes and the wait is looked at again. */
function finishRelease(): void {
  releaseTimer = null;
  closeRelease?.();
  closeRelease = null;
  reconcileExperience();
  cancelled = false;
}

/** A pointer went up, or was taken away: the gesture's own handlers may write (they are finishing it), then the wait is looked at again. */
function released(event: Event, wasCancelled: boolean): void {
  if (event instanceof PointerEvent) pointers.delete(event.pointerId);
  if (wasCancelled) cancelled = true;
  if (useUiStore.getState().experiencePending === null) return;
  closeRelease ??= beginSettlement();
  // After this task: a release reaches its handlers as several events (pointerup, then mouseup or
  // touchend, then click), and the drag's own listeners are on the later ones.
  releaseTimer ??= setTimeout(finishRelease, 0);
}

/** Every pointer is gone at once: the window lost focus or was hidden, and no release will be delivered. */
function abandoned(): void {
  if (pointers.size === 0 && useUiStore.getState().experiencePending === null) return;
  pointers.clear();
  cancelled = true;
  if (useUiStore.getState().experiencePending === null) return;
  releaseTimer ??= setTimeout(finishRelease, 0);
}

/** While a change waits, nothing new begins: a second gesture, a key, a paste, a drop. Escape stays, as the way to cancel the gesture in hand. */
function holdNewInput(event: Event): void {
  if (useUiStore.getState().experiencePending === null) return;
  if (event instanceof KeyboardEvent && event.key === 'Escape') return;
  // A second finger on the canvas is part of the gesture in hand (it ends a drag, it discards a stroke).
  if (event.type === 'pointerdown' && event.target instanceof Element && event.target.closest('.react-flow') !== null) return;
  event.preventDefault();
  event.stopImmediatePropagation();
}

let uninstall: (() => void) | null = null;

/**
 * Starts keeping the experience. Called once, before the first render (`main.tsx`), so a diagram
 * opened in a window too small to edit in never shows the editor first. Returns the function that
 * stops it (tests).
 */
export function installExperience(): () => void {
  if (uninstall) return uninstall;
  const target = typeof window === 'undefined' ? null : window;
  const down = (event: PointerEvent) => {
    holdNewInput(event);
    pointers.add(event.pointerId);
  };
  const up = (event: Event) => released(event, false);
  const cancel = (event: Event) => released(event, true);
  // A mouse that moves with no button down was released where no event was delivered.
  const move = (event: PointerEvent) => {
    if (event.pointerType === 'mouse' && event.buttons === 0 && pointers.has(event.pointerId)) released(event, false);
  };
  const hidden = () => {
    if (document.visibilityState === 'hidden') abandoned();
  };
  const listeners: [string, EventListener][] = [
    ['pointerdown', down as EventListener],
    ['pointerup', up],
    ['pointercancel', cancel],
    ['lostpointercapture', cancel],
    ['touchcancel', cancel],
    ['pointermove', move as EventListener],
    ['keydown', holdNewInput],
    ['paste', holdNewInput],
    ['cut', holdNewInput],
    ['drop', holdNewInput],
    ['dblclick', holdNewInput],
    ['contextmenu', holdNewInput],
  ];
  for (const [type, listener] of listeners) target?.addEventListener(type, listener, true);
  target?.addEventListener('blur', abandoned);
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', hidden);

  const stopUi = useUiStore.subscribe((state, previous) => {
    if (state.readOnly !== null && previous.readOnly === null) afterRevocation();
    // The window's own size, heard after a fullscreen was given back: nothing left to wait for.
    if (state.workspace !== previous.workspace) endScreenLeaving();
    if (
      state.workspace !== previous.workspace ||
      state.viewOnlyRequested !== previous.viewOnlyRequested ||
      state.readOnly !== previous.readOnly ||
      (previous.interactionActive && !state.interactionActive)
    ) {
      reconcileExperience();
    }
  });
  const stopEditor = useEditorStore.subscribe((state, previous) => {
    // Another diagram: what the person asked of the last one is not asked of this one, and a wait
    // begun there has nothing left to wait for (`setDocument` has put its gesture down).
    // The file's identity is on the file: `outer` while inside a shape, the document itself at the top.
    if ((state.outer ?? state.document).metadata.id !== (previous.outer ?? previous.document).metadata.id) {
      const ui = useUiStore.getState();
      // A pointer still down was down on the diagram that closed: nothing of this one is in hand.
      pointers.clear();
      if (ui.experiencePending) ui.setExperiencePending(null);
      if (ui.viewOnlyRequested) ui.setViewOnlyRequested(false);
      reconcileExperience();
      return;
    }
    // What held a change back has ended: a presentation was left, a walkthrough stopped.
    if ((previous.mode === 'present' && state.mode !== 'present') || (previous.flowPlayback.active && !state.flowPlayback.active)) reconcileExperience();
  });
  const stopScreen = onFullscreenChange(() => {
    // Given back while it held the viewer: wait for the window's own size (`screenLeaving`).
    const ui = useUiStore.getState();
    if (!enteredHere() && ui.readOnly === null && ui.viewerFor === 'workspace' && desiredViewerIn(ui) === null) {
      endScreenLeaving();
      screenLeaving = setTimeout(() => {
        screenLeaving = null;
        reconcileExperience();
      }, SCREEN_LEFT_MS);
    }
    reconcileExperience();
  });
  reconcileExperience();

  uninstall = () => {
    for (const [type, listener] of listeners) target?.removeEventListener(type, listener, true);
    target?.removeEventListener('blur', abandoned);
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', hidden);
    stopUi();
    stopEditor();
    stopScreen();
    endScreenLeaving();
    if (releaseTimer !== null) clearTimeout(releaseTimer);
    releaseTimer = null;
    closeRelease?.();
    closeRelease = null;
    pointers.clear();
    cancelled = false;
    uninstall = null;
  };
  return uninstall;
}

/**
 * "View only" and "Edit": the person's own choice to look without editing, in a window that could
 * edit. A request like any other reason, so it settles the same way; asking to edit again commits
 * at once, when the window and their access allow it.
 */
export function setViewOnly(requested: boolean): void {
  useUiStore.getState().setViewOnlyRequested(requested);
  reconcileExperience();
}
