/**
 * Words being typed on the canvas that are not in the diagram yet.
 *
 * A field puts its words in the diagram when it is left: one edit, one undo step, and Escape can
 * still take a name back. Until then they were in the page and nowhere else, so a browser that quit
 * or a tab closed in the middle of a paragraph took all of it, while the corner said "Saved locally".
 *
 * So what is *saved* meanwhile is the diagram as it would be were the field left now. Nothing else
 * hears of the words before that: not the canvas, the history, a collaborator or an export. Taken back
 * with Escape, they are taken out of the saved copy too. Fields hold them with `useWordsInHand`.
 *
 * Imports no store: `useDocumentSession.ts` is on Home too, where the editor is not loaded.
 */
import type { DraftDocument } from '../document/types';

/** Puts the words where leaving the field would, in the room they are being typed in. */
export type PutWords = (room: DraftDocument) => DraftDocument;

interface Room {
  document: DraftDocument;
  path: readonly string[];
}

/** How long typing rests before what has been typed is saved. */
const PAUSE_MS = 500;
/** And how long somebody who never rests waits. */
const MAX_WAIT_MS = 3000;

let held: { put: PutWords; at: string } | null = null;
let since = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
/** Whether a copy with the words in it may have been saved. */
let told = false;
const listeners = new Set<() => void>();

const placeOf = ({ document, path }: Room): string => [document.metadata.id, ...path].join('/');

function tell(): void {
  timer = null;
  since = 0;
  told = held !== null;
  for (const listener of [...listeners]) listener();
}

/** The words as they now stand, typed in the room on screen. */
export function holdWords(put: PutWords, room: Room): void {
  held = { put, at: placeOf(room) };
  const now = Date.now();
  since ||= now;
  if (timer !== null) clearTimeout(timer);
  timer = setTimeout(tell, Math.max(0, Math.min(PAUSE_MS, since + MAX_WAIT_MS - now)));
}

/** The field has been left, its words in the diagram or taken back. */
export function letGoOfWords(): void {
  if (held === null) return;
  held = null;
  if (timer !== null) clearTimeout(timer);
  timer = null;
  since = 0;
  // The saved copy is brought back to the diagram as it is.
  if (told) tell();
}

/** Saves the words as they are now rather than when the typing rests: the page is being hidden. */
export function saveWordsNow(): void {
  if (timer === null) return;
  clearTimeout(timer);
  tell();
}

/** Called when what should be saved has changed because of words being typed. Returns the function that stops it. */
export function onWordsHeld(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** The room as it should be saved right now: with the words being typed in it. For whoever saves it. */
export function withWordsInHand<S extends Room>(state: S): S {
  if (held === null || held.at !== placeOf(state)) return state;
  // Something else had it saved before the typing rested: taken back after that, the words stayed
  // in the saved copy.
  told = true;
  return { ...state, document: held.put(state.document) };
}
