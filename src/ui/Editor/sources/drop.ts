import { MAX_SNAPSHOT_BYTES } from '../../../sources/storage';
import { connectFolder, importSnapshotAsSource, probeSource } from '../../../store/sourcesStore';
import { useUiStore } from '../../../store/uiStore';

/** What one drop on the editor handed over, taken while its event lasted (`sourceDrop.ts`). */
export interface SourceDrop {
  /** Whether what was dropped is a folder. */
  folder: boolean;
  /** The browser's handle to a dropped folder, where it gives one (`getAsFileSystemHandle`). */
  handle: Promise<unknown> | null;
  /** A dropped snapshot file. */
  file: File | null;
}

const isFolderHandle = (value: unknown) => typeof value === 'object' && value !== null && (value as { kind?: unknown }).kind === 'directory';

/**
 * A folder dropped on the editor is connected as a source, as if it had been picked in the
 * browser's own dialog; a snapshot file is brought in as the panel's **Import a snapshot…** does.
 * Either way the Sources panel opens on what came in. A folder this browser hands over no handle
 * for, or one it cannot keep, opens the panel on its connect step, which says what can be done here.
 */
export async function takeDrop(drop: SourceDrop): Promise<void> {
  const ui = useUiStore.getState();
  if (drop.folder) {
    const handed = drop.handle ? await drop.handle.catch(() => null) : null;
    const made = isFolderHandle(handed) ? await connectFolder({ folder: handed }).catch(() => null) : null;
    if (!made) return useUiStore.getState().setSourcesPanelOpen(true, 'connect');
    useUiStore.getState().setSourcesPanelOpen(true, made.id);
    void probeSource(made.id);
    return;
  }
  const file = drop.file;
  if (!file) return;
  if (file.size > MAX_SNAPSHOT_BYTES) return ui.notify('The snapshot is too large.', 'error');
  let text: string;
  try {
    text = await file.text();
  } catch {
    return ui.notify('That file could not be read.', 'error');
  }
  const result = await importSnapshotAsSource(text);
  if (!result.ok) return ui.notify(result.error, 'error');
  useUiStore.getState().setSourcesPanelOpen(true, result.sourceId);
}
