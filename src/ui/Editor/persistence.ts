import { useEffect, useState } from 'react';
import type { DesktopDoc } from '../../desktop/store';
import { useDesktopState } from '../../desktop/useDesktop';
import { hostKind } from '../../host/hostInfo';
import type { SessionRole } from '../../store/collabStore';
import { useCollabStore } from '../../store/collabStore';
import { useEditorStore } from '../../store/editorStore';
import { useUiStore } from '../../store/uiStore';
import type { SaveFailure } from '../../storage/saveFailure';
import type { SaveState } from '../../storage/autosave';

/**
 * How the open diagram is being kept, as the chrome may say it.
 *
 * The mark and the strip read this and nothing else about saving. Autosave, the desktop file and
 * a live session are unchanged; this only decides which of their facts is worth a pixel.
 * `signal` is the raw state, for tests (`data-save`). It is not a visible label.
 */

/** Nothing is said about a save that finishes sooner than this. */
export const SLOW_SAVE_MS = 700;

export type SaveSignal = 'idle' | 'dirty' | 'saving' | 'saved' | 'error';

/** What the reserved slot beside the title holds. `empty` still occupies its width. */
export type SaveSlot = 'empty' | 'dirty' | 'saving' | 'sending';

export type SaveAside = 'read-only' | 'live' | 'not-saved' | 'save';

export type SaveException =
  | { kind: 'error'; label: string; message?: string; failure?: SaveFailure }
  | { kind: 'conflict'; conflict: 'changed' | 'deleted' }
  | { kind: 'memory' }
  | { kind: 'disk'; outside: 'changed' | 'missing'; name: string };

export interface Persistence {
  signal: SaveSignal;
  slot: SaveSlot;
  aside: SaveAside | null;
  exception: SaveException | null;
}

export interface PersistenceFacts {
  durable: boolean;
  save: SaveState;
  role: SessionRole;
  /** Edits a guest has not had acknowledged yet. */
  unconfirmed: number;
  /** A collaborator's copy left on screen after the session. */
  leftCopy: boolean;
  /** The page is the desktop app, so `doc` is the file. */
  desktop: boolean;
  doc: DesktopDoc;
  saving: boolean;
}

const FAILURE_LABELS: Record<SaveFailure, string> = {
  full: 'Storage full — not saved',
  closed: 'Storage disconnected — not saved',
  other: 'Couldn’t save',
};

function errorOf(save: SaveState): SaveException {
  return {
    kind: 'error',
    label: save.failure ? FAILURE_LABELS[save.failure] : (save.message ?? 'Couldn’t save locally'),
    ...(save.message ? { message: save.message } : {}),
    ...(save.failure ? { failure: save.failure } : {}),
  };
}

function desktopSlot(dirty: boolean, saving: boolean): { signal: SaveSignal; slot: SaveSlot } {
  if (saving) return { signal: 'saving', slot: 'saving' };
  if (dirty) return { signal: 'dirty', slot: 'dirty' };
  return { signal: 'saved', slot: 'empty' };
}

/** The one mapping from the stores' facts to what the chrome may show. */
export function persistenceOf(facts: PersistenceFacts): Persistence {
  const { save } = facts;
  // A guest's copy is not this browser's file, whatever the desktop or the autosave last said.
  if (facts.role === 'guest') {
    const sending = facts.unconfirmed > 0;
    return { signal: sending ? 'saving' : 'saved', slot: sending ? 'sending' : 'empty', aside: 'live', exception: null };
  }
  // The session ended and the copy stayed. The banner above the canvas is the way to keep it.
  if (facts.leftCopy) {
    return { signal: 'dirty', slot: 'empty', aside: 'not-saved', exception: null };
  }
  if (facts.desktop && facts.doc.kind !== 'none') {
    if (facts.doc.kind === 'quick') {
      const mark = desktopSlot(facts.doc.dirty, facts.saving);
      return { ...mark, aside: 'save', exception: null };
    }
    const mark = desktopSlot(facts.doc.dirty, facts.saving);
    const aside = facts.doc.readOnly ? 'read-only' : null;
    if (facts.doc.outside) {
      return { ...mark, signal: 'error', aside, exception: { kind: 'disk', outside: facts.doc.outside, name: facts.doc.name } };
    }
    return { ...mark, aside, exception: null };
  }
  if (!facts.durable) {
    return { signal: 'error', slot: 'empty', aside: null, exception: { kind: 'memory' } };
  }
  if (save.conflict) {
    return { signal: 'error', slot: 'empty', aside: null, exception: { kind: 'conflict', conflict: save.conflict } };
  }
  if (save.status === 'error') {
    return { signal: 'error', slot: 'empty', aside: null, exception: errorOf(save) };
  }
  const slot: SaveSlot = save.status === 'dirty' ? 'dirty' : save.status === 'saving' ? 'saving' : 'empty';
  return { signal: save.status, slot, aside: null, exception: null };
}

/**
 * What the title says about persistence when it is focused. Not a live region: an unsaved dot is
 * not news on every keystroke, and neither is a save that is merely underway.
 */
export function persistenceDescription(persistence: Persistence, slow: boolean, liveNote: string | null): string {
  const parts: string[] = [];
  if (persistence.aside === 'read-only') parts.push('Read-only');
  if (persistence.aside === 'live' && liveNote) parts.push(liveNote);
  if (persistence.aside === 'not-saved') parts.push('This copy isn’t saved anywhere.');
  if (persistence.slot === 'dirty') parts.push('Unsaved changes');
  if (slow && persistence.slot === 'saving') parts.push('Saving…');
  if (slow && persistence.slot === 'sending') parts.push('Sending…');
  return parts.join('. ');
}

/** The open diagram's persistence. Desktop facts are read always and applied only on the desktop. */
export function usePersistence(durable: boolean): Persistence {
  const save = useEditorStore((state) => state.save);
  const role = useCollabStore((state) => state.role);
  const unconfirmed = useCollabStore((state) => state.unconfirmed);
  const leftCopy = useUiStore((state) => state.readOnly?.collaborative === true);
  const { doc, saving } = useDesktopState();
  return persistenceOf({
    durable,
    save,
    role,
    unconfirmed,
    leftCopy,
    desktop: __DESKTOP__ && hostKind() === 'desktop',
    doc,
    saving,
  });
}

/**
 * True only after `active` has stayed true for `SLOW_SAVE_MS`. Clearing `active` hides it at once,
 * so a save that lands quickly never flashes "Saving…".
 */
export function useSlowSaving(active: boolean): boolean {
  const [slow, setSlow] = useState(false);
  // Reset during render, not in the effect: ending a save hides "Saving…" on this same paint,
  // and a setState inside the effect is a second render the lint rejects.
  const [wasActive, setWasActive] = useState(active);
  if (active !== wasActive) {
    setWasActive(active);
    setSlow(false);
  }
  useEffect(() => {
    if (!active) return;
    const id = window.setTimeout(() => setSlow(true), SLOW_SAVE_MS);
    return () => window.clearTimeout(id);
  }, [active]);
  // `slow` lags one paint behind `active` becoming false; the flag is what the chrome reads.
  return active && slow;
}
