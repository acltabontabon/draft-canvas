import type { HistoryEntry } from '../history/HistoryStack';
import { useEditorStore } from '../store/editorStore';
import { useUiStore } from '../store/uiStore';

/** The step the next undo would take back. */
export const latestStep = (): HistoryEntry | undefined => useEditorStore.getState().history.past.at(-1);

/**
 * Says what was just done and offers to take it back, for as long as it is the latest step: after
 * anything else, Undo here would undo that, so the notice goes when the step does. With no step
 * (nothing was recorded) it only says it.
 */
export function noticeWithUndo(message: string, step: HistoryEntry | undefined): void {
  if (!step) return useUiStore.getState().notify(message);
  useUiStore.getState().notify(message, 'info', {
    label: 'Undo',
    run: () => {
      if (latestStep() === step) useEditorStore.getState().undo();
    },
  });
  const notice = useUiStore.getState().toasts.at(-1);
  const stop = useEditorStore.subscribe(() => {
    if (latestStep() === step) return;
    stop();
    if (notice) useUiStore.getState().dismiss(notice.id);
  });
}
