import { useState } from 'react';
import type { LibrarySnapshot } from '../../../library/types';
import { Icon, type IconName } from '../../common/Icon';
import { compareText, fold } from '../../../library/tokens';
import { foldersIn, scopeKey, SMART, type Scope, type SmartId } from './model';

const BUILT_IN: { kind: 'everything' | 'recent' | 'pinned' | 'drafts' | 'archive'; label: string; icon: IconName }[] = [
  { kind: 'everything', label: 'Everything', icon: 'listBullet' },
  { kind: 'recent', label: 'Recent', icon: 'timeline' },
  { kind: 'pinned', label: 'Pinned', icon: 'check' },
  { kind: 'drafts', label: 'Drafts', icon: 'file' },
  { kind: 'archive', label: 'Archive', icon: 'layers' },
];

const SMART_ICONS: Record<SmartId, IconName> = {
  unfinished: 'pencil',
  architecture: 'overview',
  interactions: 'flow',
  code: 'code',
  attention: 'alert',
  older: 'timeline',
  duplicates: 'copy',
};

interface RailProps {
  snapshot: LibrarySnapshot;
  counts: Map<string, number>;
  scope: Scope;
  onScope: (scope: Scope) => void;
  onNewCollection: (name: string) => void;
  onNewProject?: () => void;
  onCollectionMenu: (id: string, anchor: HTMLElement) => void;
  /** What is in Recently deleted: the rail lists it only while there is something there. */
  deletedCount: number;
  /** Projects take dropped cards (`[data-drop-project]`), when the host moves files that way. */
  dropTargets?: boolean;
  dropState?: (project: string) => string | undefined;
}

/**
 * The Library's rail, shown on request (Browse): the built-in places, then projects and the
 * collections a person made. A project shows its folders once it is the one being looked at.
 */
export function Rail({ snapshot, counts, scope, onScope, onNewCollection, onNewProject, onCollectionMenu, deletedCount, dropTargets, dropState }: RailProps) {
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const current = scopeKey(scope);
  const item = (key: string, label: string, icon: IconName, go: () => void, extra?: Record<string, string>) => {
    const count = counts.get(key.split('/')[0]!) ?? 0;
    return (
      <button key={key} type="button" className="dc-ws-rail-item" aria-current={current === key ? 'page' : undefined} onClick={go} {...extra}>
        <Icon name={icon} size={14} />
        <span className="dc-ws-rail-label" title={label.length > 24 ? label : undefined}>{label}</span>
        {count > 0 && <span className="dc-ws-rail-count">{count}</span>}
      </button>
    );
  };
  const folders = scope.kind === 'project' ? foldersIn(snapshot, scope.id, scope.folder) : [];
  return (
    <nav className="dc-ws-rail" aria-label="Library">
      <div className="dc-ws-rail-group">
        {BUILT_IN.map((place) => item(place.kind, place.label, place.icon, () => onScope({ kind: place.kind })))}
        {(deletedCount > 0 || scope.kind === 'deleted') && (
          <button type="button" className="dc-ws-rail-item" aria-current={current === 'deleted' ? 'page' : undefined} onClick={() => onScope({ kind: 'deleted' })}>
            <Icon name="trash" size={14} />
            <span className="dc-ws-rail-label">Recently deleted</span>
            {deletedCount > 0 && <span className="dc-ws-rail-count">{deletedCount}</span>}
          </button>
        )}
      </div>
      {SMART.some((smart) => (counts.get(`smart:${smart.id}`) ?? 0) > 0 || current === `smart:${smart.id}`) && (
        <div className="dc-ws-rail-group">
          <h2 className="dc-ws-rail-heading">Smart</h2>
          {SMART.filter((smart) => (counts.get(`smart:${smart.id}`) ?? 0) > 0 || current === `smart:${smart.id}`).map((smart) =>
            item(`smart:${smart.id}`, smart.label, SMART_ICONS[smart.id], () => onScope({ kind: 'smart', id: smart.id })),
          )}
        </div>
      )}
      {(snapshot.projects.length > 0 || onNewProject) && (
        <div className="dc-ws-rail-group">
          <h2 className="dc-ws-rail-heading">Projects</h2>
          {/* Pinned projects first, then by name. */}
          {[...snapshot.projects].sort((a, b) => Number(b.folio?.pinned === true) - Number(a.folio?.pinned === true) || compareText(fold(a.name), fold(b.name))).map((project) => (
            <div key={project.id}>
              {item(`project:${project.id}`, project.name, 'folder', () => onScope({ kind: 'project', id: project.id }), dropTargets ? { 'data-drop-project': project.id, ...(dropState?.(project.id) ? { 'data-drop': dropState(project.id)! } : {}) } : undefined)}
              {scope.kind === 'project' && scope.id === project.id && folders.length > 0 && (
                <div className="dc-ws-rail-folders">
                  {folders.map((folder) => {
                    const path = scope.folder ? `${scope.folder}/${folder}` : folder;
                    return (
                      <button key={path} type="button" className="dc-ws-rail-item dc-ws-rail-folder" onClick={() => onScope({ kind: 'project', id: project.id, folder: path })}>
                        <Icon name="folder" size={12} />
                        <span className="dc-ws-rail-label">{folder}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          ))}
          {onNewProject && (
            <button type="button" className="dc-ws-rail-item dc-ws-rail-add" onClick={onNewProject}>
              <Icon name="plus" size={14} />
              <span className="dc-ws-rail-label">New project</span>
            </button>
          )}
        </div>
      )}
      <div className="dc-ws-rail-group">
        <h2 className="dc-ws-rail-heading">Collections</h2>
        {snapshot.collections.map((collection) => (
          <div key={collection.id} className="dc-ws-rail-row" onContextMenu={(event) => {
            event.preventDefault();
            onCollectionMenu(collection.id, event.currentTarget);
          }}>
            {item(`collection:${collection.id}`, collection.name, 'copy', () => onScope({ kind: 'collection', id: collection.id }))}
          </div>
        ))}
        {naming ? (
          <form
            className="dc-ws-rail-new"
            onSubmit={(event) => {
              event.preventDefault();
              if (name.trim()) onNewCollection(name);
              setNaming(false);
              setName('');
            }}
          >
            <input
              autoFocus
              className="dc-ws-rail-input"
              aria-label="Name the new collection"
              placeholder="Name it"
              maxLength={80}
              value={name}
              onChange={(event) => setName(event.target.value)}
              onBlur={() => setNaming(false)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.stopPropagation();
                  setNaming(false);
                }
              }}
            />
          </form>
        ) : (
          <button type="button" className="dc-ws-rail-item dc-ws-rail-add" onClick={() => setNaming(true)}>
            <Icon name="plus" size={14} />
            <span className="dc-ws-rail-label">New collection</span>
          </button>
        )}
      </div>
    </nav>
  );
}
