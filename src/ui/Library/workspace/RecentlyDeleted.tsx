import { useState } from 'react';
import type { DeletedItem } from '../../../library/types';
import { relativeTime } from '../../../lib/relativeTime';
import { Button } from '../../common/Button';
import { Modal } from '../../common/Modal';

interface RecentlyDeletedProps {
  items: readonly DeletedItem[];
  /** Where a browser diagram goes back to, by its project's name. */
  projectName: (id: string | undefined) => string | undefined;
  onRestore: (item: DeletedItem) => void;
  onPurge: (item: DeletedItem) => void;
}

const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/**
 * Recently deleted: what was deleted in the last 30 days, each with when it goes for good, put back
 * with Restore or deleted at once after a confirmation. One at a time; nothing here empties it all.
 */
export function RecentlyDeleted({ items, projectName, onRestore, onPurge }: RecentlyDeletedProps) {
  const [asking, setAsking] = useState<DeletedItem | null>(null);
  return (
    <section className="dc-ws-deleted" aria-label="Recently deleted">
      <p className="dc-ws-deleted-note">Diagrams here are deleted for good 30 days after they were deleted. Restore puts one back where it was.</p>
      {items.length === 0 ? (
        <p className="dc-ws-empty">Nothing has been deleted.</p>
      ) : (
        <ul className="dc-ws-deleted-list">
          {items.map((item) => {
            const where = projectName(item.project);
            return (
              <li key={item.id} className="dc-ws-deleted-row">
                <span className="dc-ws-deleted-text">
                  <span className="dc-ws-deleted-title">{item.title}</span>{' '}
                  <span className="dc-ws-deleted-meta">
                    {[where, `Deleted ${relativeTime(item.deletedAt)}`, `goes for good on ${day(item.expiresAt)}`].filter(Boolean).join(' · ')}
                  </span>
                </span>
                <Button variant="quiet" icon="undo" aria-label={`Restore ${item.title}`} onClick={() => onRestore(item)}>
                  Restore
                </Button>
                <Button variant="quiet" aria-label={`Delete ${item.title} now`} onClick={() => setAsking(item)}>
                  Delete now…
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      {asking && (
        <Modal
          title="Delete for good?"
          onClose={() => setAsking(null)}
          footer={
            <>
              <Button variant="quiet" onClick={() => setAsking(null)}>
                Cancel
              </Button>
              <Button
                variant="danger"
                icon="trash"
                onClick={() => {
                  onPurge(asking);
                  setAsking(null);
                }}
              >
                Delete for good
              </Button>
            </>
          }
        >
          <p>
            <strong>{asking.title}</strong> will be deleted from this device. This can’t be undone.
          </p>
        </Modal>
      )}
    </section>
  );
}
