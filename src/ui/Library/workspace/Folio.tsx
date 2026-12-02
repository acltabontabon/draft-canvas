import type { LibraryEntry, LibraryProject, LibrarySnapshot } from '../../../library/types';
import { relativeTime } from '../../../lib/relativeTime';
import { Button } from '../../common/Button';
import { DiagramPreview } from '../DiagramPreview';
import { titleOf } from './model';

interface FolioProps {
  project: LibraryProject;
  snapshot: LibrarySnapshot;
  onOpen: (entry: LibraryEntry) => void;
  onPin: (pinned: boolean) => void;
  onClearStart: () => void;
}

/**
 * The top of a project's view (#285): the diagram it starts at, when someone chose one, and what is
 * known about the project, as facts. A project of three sketches gets the same, smaller: nothing
 * here asks for a start, a cover or a source before it is useful.
 */
export function Folio({ project, snapshot, onOpen, onPin, onClearStart }: FolioProps) {
  const inProject = snapshot.entries.filter((entry) => entry.project === project.id && entry.meta.deleted === undefined && entry.meta.archived === undefined);
  const available = inProject.filter((entry) => entry.available);
  const start = project.folio?.entry ? snapshot.entries.find((entry) => entry.id === project.folio!.entry) : undefined;
  const coverage = snapshot.coverage.find((root) => root.root === project.id);
  const read = available.filter((entry) => entry.facts).length;
  const sources = [...new Set(available.flatMap((entry) => entry.facts?.sources ?? []))].sort();
  const latest = available.reduce<LibraryEntry | undefined>((best, entry) => (!best || entry.updatedAt > best.updatedAt ? entry : best), undefined);
  const facts = [
    `${available.length} ${available.length === 1 ? 'diagram' : 'diagrams'}`,
    // Coverage is said where it matters: a project still being read, or one not read to its end.
    coverage && coverage.state !== 'complete' ? `${coverage.listed} found so far` : read < available.length ? `${read} of ${available.length} read` : '',
    latest ? `last edited ${relativeTime(latest.updatedAt)}` : '',
  ].filter(Boolean);
  const pinned = project.folio?.pinned === true;
  return (
    <section className="dc-ws-folio" aria-label={`About ${project.name}`}>
      {start && start.available && start.meta.deleted === undefined ? (
        <div className="dc-ws-folio-start">
          <button type="button" className="dc-ws-folio-open" aria-label={`Start here: open ${titleOf(start)}`} onClick={() => onOpen(start)}>
            <DiagramPreview entryId={start.id} shape={start.shape} />
          </button>
          <div className="dc-ws-folio-start-text">
            <span className="dc-ws-folio-eyebrow">Start here</span>
            <span className="dc-ws-folio-title">{titleOf(start)}</span>
            <span className="dc-ws-folio-actions">
              <Button variant="solid" icon="forward" onClick={() => onOpen(start)}>
                Open
              </Button>
              <Button variant="quiet" onClick={onClearStart}>
                No longer start here
              </Button>
            </span>
          </div>
        </div>
      ) : start || project.folio?.entry ? (
        // Chosen once and not here now: said, and another can be chosen; nothing is guessed.
        <p className="dc-ws-folio-note">
          The diagram this project starts at isn’t where it was. Choose another with <strong>Start here</strong> in a diagram’s menu.{' '}
          <button type="button" className="dc-ws-chip-clear" onClick={onClearStart}>
            Forget it
          </button>
        </p>
      ) : null}
      <p className="dc-ws-folio-facts">
        {facts.join(' · ')}
        {sources.length > 0 && <> · Connected to {sources.join(', ')}</>}{' '}
        <button type="button" className="dc-ws-chip-clear" aria-pressed={pinned} onClick={() => onPin(!pinned)}>
          {pinned ? 'Unpin project' : 'Pin project'}
        </button>
      </p>
    </section>
  );
}
