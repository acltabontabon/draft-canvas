import { Icon } from '../../common/Icon';

interface SelectionBarProps {
  count: number;
  allPinned: boolean;
  allArchived: boolean;
  onPin: () => void;
  onArchive: () => void;
  onCollect: (anchor: HTMLElement) => void;
  onClear: () => void;
}

/**
 * What can be done to several diagrams at once, floating over the list while some are selected:
 * pin, archive, add to a collection. All of it is organization only and can be undone; nothing here
 * removes, moves or changes a diagram.
 */
export function SelectionBar({ count, allPinned, allArchived, onPin, onArchive, onCollect, onClear }: SelectionBarProps) {
  return (
    <div className="dc-ws-selection" role="toolbar" aria-label={`${count} selected`}>
      <span className="dc-ws-selection-count" aria-live="polite">
        {count} selected
      </span>
      <button type="button" className="dc-ws-selection-action" onClick={onPin}>
        <Icon name="check" size={14} />
        {allPinned ? 'Unpin' : 'Pin'}
      </button>
      <button type="button" className="dc-ws-selection-action" onClick={onArchive}>
        <Icon name="layers" size={14} />
        {allArchived ? 'Take out of Archive' : 'Archive'}
      </button>
      <button type="button" className="dc-ws-selection-action" aria-haspopup="menu" onClick={(event) => onCollect(event.currentTarget)}>
        <Icon name="copy" size={14} />
        Add to collection…
      </button>
      <button type="button" className="dc-ws-selection-clear" aria-label="Clear the selection" onClick={onClear}>
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}
