import type { DraftDocument } from '../../document/types';
import { routeImportFile, unsupportedNotice } from '../../import/route';
import { count } from '../../lib/plural';
import { storageFailureNotice } from '../../storage/saveFailure';
import { useUiStore } from '../../store/uiStore';
import type { DocumentSession } from '../../store/useDocumentSession';
import { looksLikeBackup } from '../Library/backupActions';
import { importRepairsNotice } from './importRepairs';
import { notifyLoadFailure } from './notifyLoadFailure';

/**
 * Several files brought in at once: every diagram among them goes into the Library, and none opens,
 * since there is no one of them to show. Only the first used to be read, and nothing said that the
 * others were not. `into` puts them in the project they were dropped on. Never rejects: its callers
 * are fire-and-forget drop handlers.
 */
export async function importSeveral(files: readonly File[], session: DocumentSession, into?: string): Promise<void> {
  const { notify } = useUiStore.getState();
  try {
    const read: DraftDocument[] = [];
    const repairs: string[] = [];
    const undrawn = new Set<string>();
    const left: { name: string; why: string }[] = [];
    for (const file of files) {
      if (await looksLikeBackup(file)) {
        left.push({ name: file.name, why: `“${file.name}” is an archive, not a diagram: import it on its own to restore a backup.` });
        continue;
      }
      const routed = await routeImportFile(file);
      if (routed.kind === 'secure') {
        left.push({ name: file.name, why: `“${file.name}” is encrypted, so it needs its passphrase: import it on its own.` });
      } else if (!routed.result.ok) {
        const { error } = routed.result;
        left.push({ name: file.name, why: error.includes(file.name) ? error : `“${file.name}” couldn’t be imported. ${error}` });
      } else {
        const { document } = routed.result;
        read.push(document.metadata.projectId === undefined && into ? { ...document, metadata: { ...document.metadata, projectId: into } } : document);
        const repaired = importRepairsNotice(routed.result.repairs);
        if (repaired) repairs.push(`“${document.metadata.title}”: ${repaired}`);
        for (const said of routed.unsupported ?? []) undrawn.add(said);
      }
    }
    const { kept, error } = read.length > 0 ? await session.keepDocuments(read) : { kept: 0, error: undefined };
    if (error !== undefined) notify(storageFailureNotice(kept > 0 ? `save ${count(read.length - kept, 'diagram')}` : 'save those diagrams', error), 'error');
    const others = left.length === 0 ? '' : left.length === 1 ? ` ${left[0]!.why}` : ` ${left.length} files couldn’t be imported: ${left.slice(0, 3).map(({ name }) => `“${name}”`).join(', ')}${left.length > 3 ? ` and ${left.length - 3} more` : ''}.`;
    if (kept > 0 || others) notify(`${kept > 0 ? `Imported ${count(kept, 'diagram')} into the Library.` : ''}${others}`.trim(), left.length > 0 ? 'error' : 'info');
    if (repairs.length > 0) notify(repairs.join(' '));
    // One line for all of them: charts that came together mostly leave out the same things.
    const notDrawn = kept > 0 ? unsupportedNotice([...undrawn]) : null;
    if (notDrawn) notify(notDrawn);
  } catch (error) {
    notifyLoadFailure(error, 'Those files couldn’t be imported. Check your connection and try again.');
  }
}
