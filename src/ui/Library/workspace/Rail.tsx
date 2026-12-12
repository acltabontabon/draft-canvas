import { useState, type ReactNode } from 'react';
import type { LibrarySnapshot } from '../../../library/types';
import { Icon, type IconName } from '../../common/Icon';
import { compareText, fold } from '../../../library/tokens';
import { foldersIn, PLACES, projectReachable, scopeKey, SMART, type Scope, type SmartId } from './model';

const BUILT_IN: { kind: 'everything' | 'recent' | 'pinned' | 'drafts' | 'archive'; icon: IconName }[] = [
  { kind: 'everything', icon: 'grid' },
  { kind: 'recent', icon: 'timeline' },
  { kind: 'pinned', icon: 'pin' },
  { kind: 'drafts', icon: 'pencil' },
  { kind: 'archive', icon: 'archive' },
];

const SMART_ICONS: Record<SmartId, IconName> = {
  unfinished: 'quote',
  architecture: 'overview',
  interactions: 'flow',
  code: 'code',
  attention: 'alert',
  older: 'file',
  duplicates: 'copy',
};

interface RailProps {
  snapshot: LibrarySnapshot;
  counts: Map<string, number>;
  scope: Scope;
  onScope: (scope: Scope) => void;
  onNewCollection: (name: string) => void;
  /** Adding a project, beside the Projects heading: the one place the Library offers it. */
  addProject?: { label: string; run(): void; warm?(): void };
  onCollectionMenu: (id: string, anchor: HTMLElement) => void;
  onProjectMenu: (id: string, anchor: HTMLElement) => void;
  /** What is in Recently deleted: the sidebar lists it only while there is something there. */
  deletedCount: number;
  /** Projects take dropped cards (`[data-drop-project]`), when the host moves files that way. */
  dropTargets?: boolean;
  dropState?: (project: string) => string | undefined;
}

/**
 * The Library's sidebar: an index of where diagrams are looked at from. Places every library has,
 * then the smart views (rules, listed only while they hold something), the projects (where files
 * are) and the collections a person made. Counts are given where they tell something a name does
 * not: how much a project or a collection holds.
 */
export function Rail({ snapshot, counts, scope, onScope, onNewCollection, addProject, onCollectionMenu, onProjectMenu, deletedCount, dropTargets, dropState }: RailProps) {
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const current = scopeKey(scope);
  const item = (key: string, label: string, icon: IconName, go: () => void, options: { count?: boolean; extra?: Record<string, string>; after?: ReactNode } = {}) => {
    const count = options.count ? (counts.get(key.split('/')[0]!) ?? 0) : 0;
    return (
      <button key={key} type="button" className="dc-ws-rail-item" aria-current={current === key ? 'page' : undefined} onClick={go} {...options.extra}>
        <Icon name={icon} size={14} />
        <span className="dc-ws-rail-label" title={label.length > 22 ? label : undefined}>{label}</span>
        {options.after}
        {count > 0 && <span className="dc-ws-rail-count">{count}</span>}
      </button>
    );
  };
  // The project on screen shows its top folders, and under the one being looked at, the folders in it:
  // the way down. The page's own heading is the way back up.
  const topFolders = scope.kind === 'project' ? foldersIn(snapshot, scope.id) : [];
  const inFolders = scope.kind === 'project' && scope.folder ? foldersIn(snapshot, scope.id, scope.folder) : [];
  const folderItem = (project: string, path: string, name: string, deep = false) => (
    <button
      key={path}
      type="button"
      className="dc-ws-rail-item dc-ws-rail-folder"
      data-deep={deep ? '' : undefined}
      aria-current={current === `project:${project}/${path}` ? 'page' : undefined}
      onClick={() => onScope({ kind: 'project', id: project, folder: path })}
    >
      <span className="dc-ws-rail-label" title={name.length > 22 ? name : undefined}>{name}</span>
    </button>
  );
  const smart = SMART.filter((candidate) => (counts.get(`smart:${candidate.id}`) ?? 0) > 0 || current === `smart:${candidate.id}`);
  return (
    <nav className="dc-ws-rail" id="dc-ws-rail" aria-label="Library">
      <div className="dc-ws-rail-group">{BUILT_IN.map((place) => item(place.kind, PLACES[place.kind], place.icon, () => onScope({ kind: place.kind })))}</div>
      {smart.length > 0 && (
        <div className="dc-ws-rail-group">
          <div className="dc-ws-rail-head">
            <h2 className="dc-ws-rail-heading">Smart views</h2>
          </div>
          {smart.map((candidate) => item(`smart:${candidate.id}`, candidate.label, SMART_ICONS[candidate.id], () => onScope({ kind: 'smart', id: candidate.id })))}
        </div>
      )}
      {(snapshot.projects.length > 0 || addProject) && (
        <div className="dc-ws-rail-group">
          <div className="dc-ws-rail-head">
            <h2 className="dc-ws-rail-heading">Projects</h2>
            {addProject && (
              <button type="button" className="dc-ws-rail-plus" aria-label={addProject.label} title={addProject.label} onPointerEnter={addProject.warm} onFocus={addProject.warm} onClick={addProject.run}>
                <Icon name="plus" size={14} />
              </button>
            )}
          </div>
          {/* Pinned projects first, then by name. */}
          {[...snapshot.projects].sort((a, b) => Number(b.folio?.pinned === true) - Number(a.folio?.pinned === true) || compareText(fold(a.name), fold(b.name))).map((project) => {
            const away = !projectReachable(snapshot, project.id);
            return (
              <div
                key={project.id}
                onContextMenu={(event) => {
                  event.preventDefault();
                  onProjectMenu(project.id, event.currentTarget);
                }}
              >
                {item(`project:${project.id}`, project.name, 'folder', () => onScope({ kind: 'project', id: project.id }), {
                  count: !away,
                  extra: { ...(dropTargets ? { 'data-drop-project': project.id, ...(dropState?.(project.id) ? { 'data-drop': dropState(project.id)! } : {}) } : {}), ...(away ? { 'data-away': '' } : {}) },
                  // Said, not only dimmed: a project whose folder can't be reached right now.
                  after: away ? (
                    <span className="dc-ws-rail-away" title="Can’t be reached right now">
                      <span className="dc-sr-only">, can’t be reached right now</span>
                    </span>
                  ) : undefined,
                })}
                {scope.kind === 'project' && scope.id === project.id && topFolders.length > 0 && (
                  <div className="dc-ws-rail-folders">
                    {topFolders.map((folder) => {
                      const within = scope.folder === folder || scope.folder?.startsWith(`${folder}/`);
                      return (
                        <div key={folder}>
                          {folderItem(project.id, folder, folder)}
                          {within && scope.folder !== folder && folderItem(project.id, scope.folder!, scope.folder!.slice(folder.length + 1), true)}
                          {within && inFolders.map((inner) => folderItem(project.id, `${scope.folder}/${inner}`, inner, true))}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      <div className="dc-ws-rail-group">
        <div className="dc-ws-rail-head">
          <h2 className="dc-ws-rail-heading">Collections</h2>
          <button type="button" className="dc-ws-rail-plus" aria-label="New collection" title="New collection" onClick={() => setNaming(true)}>
            <Icon name="plus" size={14} />
          </button>
        </div>
        {snapshot.collections.map((collection) => (
          <div
            key={collection.id}
            className="dc-ws-rail-row"
            onContextMenu={(event) => {
              event.preventDefault();
              onCollectionMenu(collection.id, event.currentTarget);
            }}
          >
            {/* A saved search finds what it lists, so it has no count of its own to give. */}
            {item(`collection:${collection.id}`, collection.name, collection.rule ? 'search' : 'layers', () => onScope({ kind: 'collection', id: collection.id }), { count: !collection.rule })}
          </div>
        ))}
        {naming && (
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
        )}
      </div>
      {(deletedCount > 0 || scope.kind === 'deleted') && (
        <div className="dc-ws-rail-group dc-ws-rail-last">
          <button type="button" className="dc-ws-rail-item dc-ws-rail-quiet" aria-current={current === 'deleted' ? 'page' : undefined} onClick={() => onScope({ kind: 'deleted' })}>
            <Icon name="trash" size={14} />
            <span className="dc-ws-rail-label">{PLACES.deleted}</span>
            {deletedCount > 0 && <span className="dc-ws-rail-count">{deletedCount}</span>}
          </button>
        </div>
      )}
    </nav>
  );
}
