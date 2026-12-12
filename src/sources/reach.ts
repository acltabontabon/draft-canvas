/**
 * How connected sources are reached in whatever the editor is running in: the desktop app's shell
 * once it is up (`desktop/sources.ts` sets it as the app starts), otherwise the browser's own
 * folder picker where it has one (`browserAccess.ts`), otherwise nothing, and a source comes in
 * only as a snapshot file.
 */

import type { SourceAccess } from './access';
import { browserSourceAccess } from './browserAccess';

let access: SourceAccess | null | undefined;

export function sourceAccess(): SourceAccess | null {
  if (access === undefined) access = browserSourceAccess();
  return access;
}

/** Set by the desktop app as it starts, and by tests. `undefined` goes back to what the browser offers. */
export function setSourceAccess(next: SourceAccess | null | undefined): void {
  access = next;
}

let documentKey: (() => string | null) | null = null;

/**
 * What this device keeps the open diagram's sources under. In a browser that is the diagram's own
 * id: the library keeps ids unique, and a duplicate is given a new one. The desktop app sets a
 * key of the working copy in its place (`desktop/sources.ts`), since a file copied outside the
 * app carries the id of the file it was copied from.
 */
export function sourceDocumentKey(diagramId: string): string {
  return (documentKey ? documentKey() : null) ?? diagramId;
}

/** Set by the desktop app as it starts, and by tests. `null` goes back to the diagram's own id. */
export function setSourceDocumentKey(provider: (() => string | null) | null): void {
  documentKey = provider;
}
