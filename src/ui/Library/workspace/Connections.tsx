import { useEffect, useState } from 'react';
import { useLibraryHost } from '../../../host/library';
import type { LibraryEntry, LibrarySnapshot } from '../../../library/types';
import { relativeTime } from '../../../lib/relativeTime';
import { Button } from '../../common/Button';
import { DiagramPreview } from '../DiagramPreview';
import { titleOf } from './model';
import { relationsOf, type Relation, type RelationKind } from './relations';

interface ConnectionsProps {
  /** The diagram the view started at. */
  start: string;
  snapshot: LibrarySnapshot;
  onOpen: (entry: LibraryEntry) => void;
  onClose: () => void;
}

const GROUPS: { kind: RelationKind; title: string; empty: string }[] = [
  { kind: 'names', title: 'Names the same parts', empty: 'No other diagram names two of the same parts.' },
  { kind: 'source', title: 'Connected to the same source', empty: 'No other diagram is connected to a source this one is.' },
  { kind: 'project', title: 'In the same project', empty: 'Not in a project, or alone in it.' },
];

/**
 * Connections (#288): one diagram in the middle and what relates to it, grouped by why, each said as
 * a fact. Choosing one puts it in the middle (one step out at a time, never the whole library at
 * once), Back retraces, Reset returns to where it started, Open opens. Lists, read in order by a
 * screen reader and walked by keyboard; nothing moves on its own.
 */
export function Connections({ start, snapshot, onOpen, onClose }: ConnectionsProps) {
  const host = useLibraryHost();
  const [trail, setTrail] = useState<string[]>([start]);
  const centreId = trail[trail.length - 1]!;
  const centre = snapshot.entries.find((entry) => entry.id === centreId);
  const [relations, setRelations] = useState<{ id: string; list: Relation[] } | null>(null);

  useEffect(() => {
    setTrail([start]);
  }, [start]);
  useEffect(() => {
    if (!host || !centre) return;
    let live = true;
    void relationsOf(host, centre).then((list) => {
      if (live) setRelations({ id: centre.id, list });
    });
    return () => {
      live = false;
    };
  }, [host, centre]);

  if (!centre) {
    return (
      <section className="dc-ws-connections" aria-label="Connections">
        <p className="dc-ws-empty">That diagram isn’t in the library any more.</p>
        <Button variant="quiet" onClick={onClose}>
          Back to the list
        </Button>
      </section>
    );
  }
  const known = relations?.id === centre.id ? relations.list : null;
  const unread = !centre.facts;
  return (
    <section className="dc-ws-connections" aria-label={`Connections of ${titleOf(centre)}`}>
      <div className="dc-ws-connections-bar">
        <Button variant="quiet" icon="back" disabled={trail.length < 2} onClick={() => setTrail((now) => now.slice(0, -1))}>
          Back
        </Button>
        <Button variant="quiet" disabled={trail.length < 2} onClick={() => setTrail([start])}>
          Reset
        </Button>
        <span className="dc-ws-connections-hint">Same names, sources and projects, as drawn: not proof that two diagrams show the same thing.</span>
        <Button variant="quiet" onClick={onClose}>
          Back to the list
        </Button>
      </div>
      <div className="dc-ws-connections-body">
        <div className="dc-ws-connections-centre">
          <button type="button" className="dc-ws-connections-card" onClick={() => onOpen(centre)}>
            <DiagramPreview entryId={centre.id} shape={centre.shape} />
            <span className="dc-sr-only">Open </span>
            <span className="dc-ws-connections-name">{titleOf(centre)}</span>{' '}
            <span className="dc-ws-connections-meta">edited {relativeTime(centre.updatedAt)}</span>
          </button>
          {unread && <p className="dc-ws-connections-note">Not read yet: what it names and is connected to will show once it has been.</p>}
        </div>
        <div className="dc-ws-connections-groups">
          {GROUPS.map((group) => {
            const items = (known ?? []).filter((relation) => relation.kind === group.kind);
            return (
              <div key={group.kind} className="dc-ws-connections-group" role="group" aria-labelledby={`dc-conn-${group.kind}`}>
                <h3 id={`dc-conn-${group.kind}`} className="dc-ws-connections-title">
                  {group.title}
                  {items.length > 0 && <span className="dc-ws-rail-count">{items.length}</span>}
                </h3>
                {known === null ? (
                  <p className="dc-ws-connections-note">Looking…</p>
                ) : items.length === 0 ? (
                  <p className="dc-ws-connections-note">{group.empty}</p>
                ) : (
                  <ul>
                    {items.map((relation) => (
                      <li key={relation.entry.id}>
                        <button
                          type="button"
                          className="dc-ws-connections-item"
                          onClick={() => setTrail((now) => [...now, relation.entry.id])}
                        >
                          <DiagramPreview entryId={relation.entry.id} shape={relation.entry.shape} />
                          <span className="dc-ws-connections-item-text">
                            <span className="dc-ws-connections-name">{titleOf(relation.entry)}</span>{' '}
                            <span className="dc-ws-connections-meta">{relation.why}</span>
                            <span className="dc-sr-only">. Show its connections</span>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
