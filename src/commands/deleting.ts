import { totals } from '../depth/tree';
import { displayNameFor } from '../document/factory';
import type { HistoryEntry } from '../history/HistoryStack';
import { count } from '../lib/plural';
import { nodeIndex } from '../store/selectors';
import { useEditorStore } from '../store/editorStore';
import { latestStep, noticeWithUndo } from './undoNotice';

/** From how many shapes on, clearing the canvas is worth a word: one or two are drawn again. */
const WORTH_SAYING = 3;

/**
 * Deletes what is selected (`keepLines` joins the connectors through it back up). A delete that took
 * more than was picked, or all there was, says so and offers to take it back. A boundary goes with
 * everything in it, and a shape with everything inside it: nothing left on the canvas shows how much
 * that was, and somebody who thought they were removing a frame found out later.
 */
export function deleteSelected({ keepLines = false }: { keepLines?: boolean } = {}): void {
  const { document, selection, deleteSelection, deleteSelectionKeepingLines } = useEditorStore.getState();
  const before = latestStep();
  const picked = selection.nodes.flatMap((id) => nodeIndex(document.nodes).get(id) ?? []);
  if (keepLines) deleteSelectionKeepingLines();
  else deleteSelection();
  const step = latestStep();
  if (!step || step === before) return;
  const said = wentWith(picked, step);
  if (said) noticeWithUndo(said, step);
}

/** What went that nobody pointed at, or `null` when it was only what was picked. */
function wentWith(picked: readonly Parameters<typeof displayNameFor>[0][], step: HistoryEntry): string | null {
  const gone = totals(step.before).nodes - totals(step.after).nodes;
  const more = gone - picked.length;
  if (more > 0 && picked.length === 1) {
    const [node] = picked;
    const rest = more === 1 ? 'the shape' : `the ${count(more, 'shape')}`;
    return `Deleted “${displayNameFor(node!)}” and ${rest} ${node!.type === 'group' ? 'in' : 'inside'} it.`;
  }
  if (more > 0) return `Deleted ${count(gone, 'shape')}.`;
  return gone >= WORTH_SAYING && useEditorStore.getState().document.nodes.length === 0 ? `Deleted all ${count(gone, 'shape')}.` : null;
}
