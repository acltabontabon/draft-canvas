import { Icon } from '../../common/Icon';

interface SelectionBarProps {
  count: number;
  allPinned: boolean;
  allArchived: boolean;
  onPin: () => void;
  onArchive: () => void;
  onCollect: (anchor: HTMLElement) => void;
  /** When every selected diagram can go to Recently deleted. */
  onDelete?: () => void;
  onClear: () => void;
}

/**
 * What can be done to several diagrams at once, floating over the list while some are selected:
 * pin, archive, add to a collection, and move to Recently deleted. Everything here can be undone;
 * nothing here deletes a diagram for good.
 */
export function SelectionBar({ count, allPinned, allArchived, onPin, onArchive, onCollect, onDelete, onClear }: SelectionBarProps) {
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
      {onDelete && (
        <button type="button" className="dc-ws-selection-action" onClick={onDelete}>
          <Icon name="trash" size={14} />
          Delete
        </button>
      )}
      <button type="button" className="dc-ws-selection-clear" aria-label="Clear the selection" onClick={onClear}>
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}
