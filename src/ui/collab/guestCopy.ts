import { cloneDocumentAsNew } from '../../document/factory';
import type { DraftDocument } from '../../document/types';
import { hostKind } from '../../host/hostInfo';
import type { DocumentSession } from '../../store/useDocumentSession';

function onDesktop(): boolean {
  return __DESKTOP__ && hostKind() === 'desktop';
}

/**
 * How a live session's copy is put on screen. In a browser, `openCollaborative` (never stored, never
 * autosaved). In the desktop app the canvas otherwise belongs to whatever file the shell has open, and
 * every edit is posted to it, so the shell first settles that file — asking about unsaved changes, as
 * leaving it always does — and then holds nothing (`DesktopController.enterGuest`): no edit of the
 * owner's diagram can reach a file, recovery copy or history of this device's. `false` when the person
 * chose to stay with their own diagram.
 */
export function collaborativeOpener(session: DocumentSession): (document: DraftDocument) => Promise<boolean> {
  if (!onDesktop()) return session.openCollaborative;
  return async (document) => {
    const { getDesktopController } = await import('../../desktop/useDesktop');
    if (!(await getDesktopController().enterGuest())) return false;
    return session.openCollaborative(document);
  };
}

/**
 * Keep a copy of a live session's diagram: a new, independent diagram of the person's own. In a browser
 * it joins the library; in the desktop app it becomes a Quick Draft, kept the way any unsaved canvas is
 * until it is saved to a file.
 */
export async function keepCollaborativeCopy(session: DocumentSession): Promise<void> {
  if (!onDesktop()) return session.makeEditableCopy();
  const [{ fileOf, useEditorStore }, { getDesktopController }] = await Promise.all([import('../../store/editorStore'), import('../../desktop/useDesktop')]);
  const file = fileOf(useEditorStore.getState());
  await getDesktopController().newQuickDraft(cloneDocumentAsNew(file, file.metadata.title));
}
