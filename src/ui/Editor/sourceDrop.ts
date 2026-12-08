import { useCollabStore } from '../../store/collabStore';
import { useUiStore } from '../../store/uiStore';
import { notifyLoadFailure } from '../common/notifyLoadFailure';
import type { SourceDrop } from './sources/drop';

/** The browser's handle for a dropped item, where it gives one (Chromium). */
type HandledItem = DataTransferItem & { getAsFileSystemHandle?: () => Promise<unknown> };

/** How a discovery snapshot begins (`snapshotText`): read from its first bytes, not parsed. */
const SNAPSHOT_START = /^\s*\{\s*"schema"\s*:\s*"draftcanvas\.discovery\//;

/**
 * What a drop on the editor hands over for Connected sources, asked inside the drop's event (its
 * items are emptied once the event returns): one folder, or one `.json` file that may be a discovery
 * snapshot. `null` for anything else, which the editor's own import takes as before, and in a live
 * session as a guest, where the list of sources is the owner's.
 */
export function sourceDropOf(transfer: DataTransfer | null): SourceDrop | null {
  const items = transfer?.items;
  if (!items || items.length !== 1) return null;
  const item = items[0] as HandledItem;
  if (item.kind !== 'file') return null;
  const collab = useCollabStore.getState();
  if (collab.role === 'guest' && collab.status !== 'ended') return null;
  if (item.webkitGetAsEntry?.()?.isDirectory === true) return { folder: true, handle: item.getAsFileSystemHandle?.() ?? null, file: null };
  const file = item.getAsFile();
  return file && /\.json$/i.test(file.name) ? { folder: false, handle: null, file } : null;
}

/**
 * A folder of source, or a snapshot file, dropped on the editor connects it: the way into Connected
 * sources that needs no menu. A `.json` file that is not a snapshot goes to `otherwise`, the
 * editor's import, exactly as it would have. The work is the Sources chunk's (`sources/drop.ts`),
 * loaded only for a drop that is one, so the editor's own bundle carries only this.
 *
 * The desktop shell takes files dropped on its window itself (`lifecycle.rs` opens them), so there
 * the page sees no file drop and the shell's own behaviour stands.
 */
export async function takeSourceDrop(drop: SourceDrop, otherwise: (file: File) => void): Promise<void> {
  if (!drop.folder && drop.file && !SNAPSHOT_START.test(await drop.file.slice(0, 256).text().catch(() => ''))) return otherwise(drop.file);
  // Either failure is said, never left as an unhandled rejection behind a drop that did nothing:
  // the chunk not loading (offline after an update), or the source not being kept on this device.
  let sources: typeof import('./sources');
  try {
    sources = await import('./sources');
  } catch (error) {
    notifyLoadFailure(error, 'The source couldn’t be connected. Check your connection and try again.');
    return;
  }
  try {
    await sources.takeDrop(drop);
  } catch {
    useUiStore.getState().notify('The source couldn’t be kept on this device.', 'error');
  }
}
