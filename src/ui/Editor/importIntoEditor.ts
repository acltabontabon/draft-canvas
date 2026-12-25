/**
 * A file dropped on an open canvas. It is a whole diagram, so it goes into the Library and opens,
 * exactly as the Library's own Import does (`import/route.ts` decides what the file is for both).
 * Text, pasted or dropped, lands in the room being edited instead (`commands/pasting.ts`).
 */

import { routeImportFile, unsupportedNotice } from '../../import/route';
import { useUiStore } from '../../store/uiStore';
import type { DocumentSession } from '../../store/useDocumentSession';
import { importRepairsNotice } from '../common/importRepairs';
import { notifyLoadFailure } from '../common/notifyLoadFailure';

/** Imports a dropped file into the Library and opens it. Never rejects: its caller is a fire-and-forget drop handler. */
export async function importDroppedFile(file: File, session: DocumentSession): Promise<void> {
  try {
    await importFile(file, session);
  } catch (error) {
    notifyLoadFailure(error, 'That file couldn’t be imported. Check your connection and try again.');
  }
}

async function importFile(file: File, session: DocumentSession): Promise<void> {
  const notify = useUiStore.getState().notify;
  const routed = await routeImportFile(file);
  if (routed.kind === 'secure') {
    notify('An encrypted export asks for its passphrase in the Library: use Import there.');
    return;
  }
  if (!routed.result.ok) {
    notify(routed.result.error, 'error');
    return;
  }
  const repaired = importRepairsNotice(routed.result.repairs);
  if (repaired) notify(repaired);
  const notice = unsupportedNotice(routed.unsupported ?? []);
  if (notice) notify(notice);
  await session.adoptDocument(routed.result.document);
}

/** Whether a drag carries something this canvas can take — files, or text that might be a flowchart. */
export function dragCarriesImport(transfer: DataTransfer | null): boolean {
  if (!transfer) return false;
  const types = Array.from(transfer.types);
  return types.includes('Files') || types.includes('text/plain');
}
