import type { MouseEvent } from 'react';
import { keysFor } from '../../../commands/keymap';
import { canRedo, canUndo } from '../../../history/HistoryStack';
import { coarsePointer } from '../../../lib/pointer';
import { useAuthoring } from '../../../store/authoring';
import { useEditorStore } from '../../../store/editorStore';
import { Icon } from '../../common/Icon';
import { Tooltip } from '../../common/Tooltip';

/**
 * Taking the last change back, and putting it on again, for a finger.
 *
 * With a keyboard that is `⌘Z`, and the corner stays quiet: these buttons were taken off it for that.
 * A tablet has no `⌘Z` to press, and its only way back was a long press on empty canvas, which nothing
 * on screen suggests. They come with the first thing there is to take back and stay in place from then
 * on: the arrow under a finger must not move away between two presses.
 */
export function UndoButtons() {
  const authoring = useAuthoring();
  const back = useEditorStore((state) => canUndo(state.history));
  const again = useEditorStore((state) => canRedo(state.history));
  if (!coarsePointer() || !authoring || (!back && !again)) return null;
  const run = (able: boolean, act: () => void) => (event: MouseEvent<HTMLButtonElement>) => {
    if (able) act();
    // Pressed with a pointer it keeps no focus: Enter or Space next is meant for the canvas.
    if (event.detail > 0) event.currentTarget.blur();
  };
  return (
    <>
      <span className="dc-status-undo" role="group" aria-label="Undo and redo">
        <Tooltip content={{ title: 'Undo', shortcut: keysFor('undo') }}>
          {(tip) => (
            // `aria-disabled`, not `disabled`: the last undo would drop the focus of whoever pressed it by key.
            <button type="button" className="dc-undo-button" aria-label="Undo" aria-disabled={!back} onClick={run(back, () => useEditorStore.getState().undo())} {...tip}>
              <Icon name="undo" size={15} />
            </button>
          )}
        </Tooltip>
        <Tooltip content={{ title: 'Redo', shortcut: keysFor('redo') }}>
          {(tip) => (
            <button type="button" className="dc-undo-button" aria-label="Redo" aria-disabled={!again} onClick={run(again, () => useEditorStore.getState().redo())} {...tip}>
              <Icon name="redo" size={15} />
            </button>
          )}
        </Tooltip>
      </span>
      <span className="dc-inspector-divider" />
    </>
  );
}
