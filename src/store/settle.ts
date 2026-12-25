/**
 * What the editor holds outside the diagram: the field being typed in, and whatever a component
 * keeps back for a moment (a nudge waiting for its frame, an attachment card's text). It is put in the
 * diagram by whoever is about to save it for the last time, close it or show it in the viewer, each
 * inside the store's `settling`.
 *
 * Asked for by name and never by an event of the page: on the window itself, listeners run in the order
 * they were added, so a handler of the editor's own `pagehide` came after the one that saves.
 *
 * Imports no store: `useDocumentSession.ts` is on Home too, where the editor is not loaded.
 */
import { leaveField } from '../lib/leaveField';

const settlers = new Set<() => void>();

/**
 * Registers what must be written before the editor is left. Called synchronously, inside a settlement.
 * Returns the function that unregisters it.
 */
export function onSettle(run: () => void): () => void {
  settlers.add(run);
  return () => void settlers.delete(run);
}

/** Leaves the field, which commits it, then runs whatever else was registered: the last edits of the editor. */
export function putInHand(): void {
  leaveField();
  for (const run of [...settlers]) run();
}
