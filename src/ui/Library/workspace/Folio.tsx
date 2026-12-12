import type { LibraryEntry, LibraryProject, LibrarySnapshot } from '../../../library/types';
import { Button } from '../../common/Button';
import { DiagramPreview } from '../DiagramPreview';
import { titleOf } from './model';

interface FolioProps {
  project: LibraryProject;
  snapshot: LibrarySnapshot;
  onOpen: (entry: LibraryEntry) => void;
  onClearStart: () => void;
}

/**
 * Where a project starts (#285), when someone chose a diagram for that: shown first, above the
 * rest. What is known about the project is the page heading's to say, and pinning it is in its
 * menu; a project nobody chose a start for gets nothing here, and nothing asks for one.
 */
export function Folio({ project, snapshot, onOpen, onClearStart }: FolioProps) {
  const start = project.folio?.entry ? snapshot.entries.find((entry) => entry.id === project.folio!.entry) : undefined;
  if (start && start.available && start.meta.deleted === undefined) {
    return (
      <section className="dc-ws-folio" aria-label={`About ${project.name}`}>
        <div className="dc-ws-folio-start">
          <button type="button" className="dc-ws-folio-open" aria-label={`Start here: open ${titleOf(start)}`} onClick={() => onOpen(start)}>
            <DiagramPreview entryId={start.id} shape={start.shape} />
          </button>
          <div className="dc-ws-folio-start-text">
            <span className="dc-ws-folio-eyebrow">Start here</span>
            <span className="dc-ws-folio-title" title={titleOf(start)}>{titleOf(start)}</span>
            <span className="dc-ws-folio-actions">
              <Button variant="quiet" icon="forward" onClick={() => onOpen(start)}>
                Open
              </Button>
              <Button variant="quiet" onClick={onClearStart}>
                No longer start here
              </Button>
            </span>
          </div>
        </div>
      </section>
    );
  }
  // Chosen once and not here now: said, and another can be chosen; nothing is guessed.
  return start || project.folio?.entry ? (
    <section className="dc-ws-folio" aria-label={`About ${project.name}`}>
      <p className="dc-ws-folio-note">
        The diagram this project starts at isn’t where it was. Choose another with <strong>Start here</strong> in a diagram’s menu.{' '}
        <button type="button" className="dc-ws-link" onClick={onClearStart}>
          Forget it
        </button>
      </p>
    </section>
  ) : null;
}
