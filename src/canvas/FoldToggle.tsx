import { memo } from 'react';
import { Icon } from '../ui/common/Icon';
import { useEditorStore } from '../store/editorStore';

/** What the button takes of the end of an open boundary's header, with the mark of its open points beside it. */
export const FOLD_ROOM = 56;

/**
 * The button at the end of a boundary's name that draws it collapsed, or opens it again.
 *
 * On a collapsed one it is always there: nothing else about a card says that there is more behind it. On an
 * open one it shows while the boundary is under the pointer or selected (`canvas.css`), so a diagram at rest
 * is as it was. The canvas's alone: never in an export, and never while the diagram is read or presented.
 */
export const FoldToggle = memo(function FoldToggle({ id, name, folded, selected, at }: {
  id: string;
  name: string;
  folded: boolean;
  selected: boolean;
  /** Where in the header: at its end; `beside` the mark an open boundary's open points have in that corner;
   *  or `under` the header, where the name takes all of it. */
  at: 'end' | 'beside' | 'under';
}) {
  const verb = folded ? 'Expand' : 'Collapse';
  return (
    <button
      type="button"
      className="dc-fold-toggle nodrag"
      title={verb}
      aria-label={`${verb} ${name}`}
      aria-expanded={!folded}
      data-at={at === 'end' ? undefined : at}
      // The canvas is one Tab stop; only the selected node's own controls join the order after it.
      tabIndex={selected ? 0 : -1}
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        useEditorStore.getState().collapseBoundaries([id], !folded);
      }}
    >
      <Icon name={folded ? 'forward' : 'down'} size={13} />
    </button>
  );
});
