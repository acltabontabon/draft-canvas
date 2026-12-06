import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { openEntry, useLibraryHost } from '../../../host/library';
import { RULE_QUERY_MAX, type SavedSearch } from '../../../library/meta';
import type { SearchHit } from '../../../library/searchIndex';
import type { DeletedItem, LibraryEntry, LibrarySnapshot } from '../../../library/types';
import { MOD_SYMBOL } from '../../../lib/platform';
import { readPreference, writePreference } from '../../../lib/preferences';
import { useUiStore } from '../../../store/uiStore';
import { Button } from '../../common/Button';
import { Icon } from '../../common/Icon';
import { ProjectNameDialog } from '../ProjectDialogs';
import { coverageLine } from '../search/results';
import type { WorkspaceActions } from './actions';
import { Cards } from './Cards';
import { Menu, type MenuItem } from './Menu';
import { counts as countsOf, dayLabel, duplicateKey, duplicatesOf, listing, SMART, titleOf, type Scope, type Sort, type TimeRange } from './model';
import { Connections } from './Connections';
import { Folio } from './Folio';
import { QuickLook } from './QuickLook';
import { Rail } from './Rail';
import { RecentlyDeleted } from './RecentlyDeleted';
import { SelectionBar } from './SelectionBar';
import './workspace.css';

const EMPTY: LibrarySnapshot = { entries: [], projects: [], collections: [], coverage: [], readOnly: true };

const RANGES: { value: TimeRange; label: string }[] = [
  { value: 'any', label: 'Any time' },
  { value: 'today', label: 'Edited today' },
  { value: 'week', label: 'Edited this week' },
  { value: 'month', label: 'Edited this month' },
  { value: 'older', label: 'Older than a month' },
];

const SORTS: { value: Sort; label: string }[] = [
  { value: 'edited', label: 'Last edited' },
  { value: 'opened', label: 'Last opened' },
  { value: 'name', label: 'Name' },
];

/** Why a search found an entry, as the card's last line says it. */
function whyOf(hit: SearchHit): string {
  if (hit.elementId && hit.tier.startsWith('label')) return `${hit.detail ? 'Words' : 'Name'} “${hit.text}”${hit.roomName ? ` · inside ${hit.roomName}` : ''}`;
  if (hit.tier === 'kind') return `Has a ${hit.text}`;
  if (hit.tier === 'alias' && hit.alias) return `Matched “${hit.alias}”`;
  if (hit.tier.startsWith('title')) return 'Title matches';
  return 'Every word, across its names';
}

function usePreference<T extends string>(key: string, allowed: readonly T[], fallback: T): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => {
    const stored = readPreference(key);
    return allowed.includes(stored as T) ? (stored as T) : fallback;
  });
  return [
    value,
    (next: T) => {
      setValue(next);
      writePreference(key, next);
    },
  ];
}

interface LibraryWorkspaceProps {
  actions: WorkspaceActions;
  /** The way back to Home: Escape with nothing selected, and the breadcrumb. */
  onClose: () => void;
  /** The app's brand mark, at the start of the header. */
  brand: ReactNode;
}

/**
 * The Library (#282, composition A): a quiet gallery of real drawings with one search field. The
 * rail (Browse), filters (Filter), the list view and bulk actions appear only when asked for. Shared
 * by the browser and the desktop app; what differs comes in as `actions`.
 */
export function LibraryWorkspace({ actions, onClose, brand }: LibraryWorkspaceProps) {
  const host = useLibraryHost();
  const snapshot = useSyncExternalStore(
    (listener) => host?.subscribe(listener) ?? (() => {}),
    () => host?.snapshot() ?? EMPTY,
  );
  const view = useUiStore((state) => state.libraryWorkspace);
  const setView = useUiStore((state) => state.setLibraryWorkspace);
  const [mode, setMode] = usePreference('library-mode', ['grid', 'list'] as const, 'grid');
  const [railPreference, setRailPreference] = usePreference('library-rail', ['shown', 'hidden'] as const, 'hidden');
  // A narrow window floats the rail over the list (see workspace.css). There it opens only when asked,
  // for that visit, and gives way to whatever is picked; the wide window's preference stays as it was.
  const narrow = useNarrow();
  const drawable = useUiStore((state) => state.workspace === 'adequate');
  const [floating, setFloating] = useState(false);
  const rail = narrow ? (floating ? 'shown' : 'hidden') : railPreference;
  const setRail = (next: 'shown' | 'hidden') => (narrow ? setFloating(next === 'shown') : setRailPreference(next));
  const [sort, setSort] = usePreference('library-order', ['edited', 'opened', 'name'] as const, 'edited');
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const [anchor, setAnchor] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; items: (MenuItem | 'separator')[]; label: string } | null>(null);
  const [look, setLook] = useState<{ at: number; from: DOMRect | null } | null>(null);
  /** Naming a collection: a new one (for these entries, if any) or one renamed. */
  const [naming, setNaming] = useState<{ kind: 'new'; for: readonly LibraryEntry[] } | { kind: 'rename'; id: string; name: string } | { kind: 'saved'; rule: SavedSearch } | null>(null);
  const [deleted, setDeleted] = useState<readonly DeletedItem[]>([]);
  const [hits, setHits] = useState<{ query: string; ids: string[]; why: Map<string, string>; read: number; listed: number } | null>(null);
  const scroller = useRef<HTMLElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const now = useMemo(() => Date.now(), [snapshot]);

  const viewScope = view.scope as Scope;
  // A saved search lists what it finds everywhere, narrowed by anything typed on top of it.
  const saved = viewScope.kind === 'collection' ? snapshot.collections.find((collection) => collection.id === viewScope.id)?.rule : undefined;
  // Connections lists nothing of its own: typing there searches everything.
  const scope: Scope = saved || viewScope.kind === 'connections' ? { kind: 'everything' } : viewScope;
  const query = [saved?.query.trim(), view.query.trim()].filter(Boolean).join(' ');
  const filters = saved ? { projects: saved.projects, range: saved.range } : (view.filters as { projects: string[]; range: TimeRange });
  useEffect(() => {
    if (!host || !query) return;
    let live = true;
    void host.search(query, { limit: 500, archived: true }).then((reply) => {
      if (!live || !reply) return;
      const why = new Map<string, string>();
      const ids: string[] = [];
      for (const hit of reply.result.hits) {
        if (why.has(hit.id)) continue;
        why.set(hit.id, whyOf(hit));
        ids.push(hit.id);
      }
      setHits({ query, ids, why, read: reply.read, listed: reply.listed });
    });
    return () => {
      live = false;
    };
  }, [host, query, snapshot]);
  // What is in Recently deleted, looked at again whenever the library changes.
  const [deletedRead, setDeletedRead] = useState(0);
  useEffect(() => {
    if (!host) return;
    let live = true;
    void host.deleted().then((items) => {
      if (live) setDeleted(items);
    });
    return () => {
      live = false;
    };
  }, [host, snapshot, deletedRead]);
  const found = query && hits?.query === query ? hits : null;
  // What the smart places need beyond the snapshot: the copies found, and what the host says waits.
  const duplicates = useMemo(() => duplicatesOf(snapshot), [snapshot]);
  const needsAttention = actions.needsAttention;
  const context = useMemo(() => ({ duplicates, attention: needsAttention }), [duplicates, needsAttention]);
  // `scope` and `filters` are rebuilt for a saved search each render: keyed by what they say.
  const scopeKeyed = JSON.stringify(scope);
  const filtersKeyed = JSON.stringify(filters);
  const shown = useMemo(
    () => listing(snapshot, scope, filters, sort, now, query ? (found?.ids ?? []) : undefined, context),
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [snapshot, scopeKeyed, filtersKeyed, sort, now, query, found, context],
  );
  const counts = useMemo(() => countsOf(snapshot, now, context), [snapshot, now, context]);
  // In Duplicates, each card says which others draw the same.
  const duplicateWhy = useMemo(() => {
    if (scope.kind !== 'smart' || scope.id !== 'duplicates') return null;
    const why = new Map<string, string>();
    const byId = new Map(snapshot.entries.map((entry) => [entry.id, entry]));
    for (const entry of shown.entries) {
      const found = duplicates.get(entry.id);
      if (!found) continue;
      const names = found.others.map((id) => byId.get(id)).filter((other): other is LibraryEntry => other !== undefined).map((other) => titleOf(other));
      why.set(entry.id, `${found.sameDiagram ? 'A copy of the same diagram as' : 'Draws the same as'} ${names.slice(0, 2).join(', ')}${names.length > 2 ? ` and ${names.length - 2} more` : ''}`);
    }
    return why;
  }, [scope, shown.entries, duplicates, snapshot.entries]);
  const projectName = useCallback((id: string | undefined) => (id ? snapshot.projects.find((project) => project.id === id)?.name : undefined), [snapshot.projects]);

  // Back where it was left: the scroll position, once the list is drawn.
  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = useUiStore.getState().libraryWorkspace.scrollTop;
  }, []);
  // A selection keeps only what is still listed.
  useEffect(() => {
    setSelected((current) => {
      const listed = new Set(shown.entries.map((entry) => entry.id));
      const kept = [...current].filter((id) => listed.has(id));
      return kept.length === current.size ? current : new Set(kept);
    });
  }, [shown.entries]);

  const railFloats = () => narrow && floating;
  // Connections are entered from a list and left back to it.
  const [connectionsFrom, setConnectionsFrom] = useState<Scope>({ kind: 'everything' });
  const showConnections = (entry: LibraryEntry) => {
    if (viewScope.kind !== 'connections') setConnectionsFrom(viewScope);
    setLook(null);
    go({ kind: 'connections', id: entry.id });
  };
  const go = (next: Scope) => {
    setView({ scope: next, focused: 0, scrollTop: 0 });
    if (scroller.current) scroller.current.scrollTop = 0;
    if (railFloats()) setFloating(false);
  };

  const open = (entry: LibraryEntry) => {
    setView({ scrollTop: scroller.current?.scrollTop ?? 0 });
    actions.beforeOpen?.(entry);
    void openEntry(entry.id).then((opened) => {
      if (!opened) useUiStore.getState().notify(`${titleOf(entry)} isn’t where it was. It may have been moved or its folder isn’t connected.`);
    });
  };

  const update = async (patches: Parameters<NonNullable<typeof host>['update']>[0], message: string, undo: Parameters<NonNullable<typeof host>['update']>[0]) => {
    if (!host) return;
    if (!(await host.update(patches))) {
      useUiStore.getState().notify('That couldn’t be saved on this device.', 'error');
      return;
    }
    useUiStore.getState().notify(message, 'info', { label: 'Undo', run: () => void host.update(undo) });
  };

  const pinAll = (entries: readonly LibraryEntry[]) => {
    const ids = entries.map((entry) => entry.id);
    const pinned = entries.every((entry) => entry.meta.pinned !== undefined);
    const were = entries.filter((entry) => entry.meta.pinned !== undefined).map((entry) => entry.id);
    void update([{ op: pinned ? 'unpin' : 'pin', ids }], `${pinned ? 'Unpinned' : 'Pinned'} ${ids.length === 1 ? titleOf(entries[0]!) : `${ids.length} diagrams`}`, pinned ? [{ op: 'pin', ids }] : [{ op: 'unpin', ids: ids.filter((id) => !were.includes(id)) }]);
  };
  const archiveAll = (entries: readonly LibraryEntry[]) => {
    const ids = entries.map((entry) => entry.id);
    const archived = entries.every((entry) => entry.meta.archived !== undefined);
    void update([{ op: archived ? 'unarchive' : 'archive', ids }], `${archived ? 'Took' : 'Archived'} ${ids.length === 1 ? titleOf(entries[0]!) : `${ids.length} diagrams`}${archived ? ' out of Archive' : ''}`, [{ op: archived ? 'archive' : 'unarchive', ids }]);
  };

  /** Moves diagrams to Recently deleted, with Undo. Only what the host can keep there. */
  const removeAll = async (entries: readonly LibraryEntry[]) => {
    if (!host) return;
    const removable = entries.filter((entry) => host.removable(entry));
    if (removable.length === 0) return;
    if (!(await host.remove(removable.map((entry) => entry.id)))) {
      useUiStore.getState().notify('That couldn’t be moved to Recently deleted.', 'error');
      return;
    }
    // Recently deleted's own ids: a browser's diagram's, a desktop draft's.
    const back = removable.map((entry) => entry.draft ?? entry.id);
    setDeletedRead((count) => count + 1);
    useUiStore.getState().notify(`Moved ${removable.length === 1 ? titleOf(removable[0]!) : `${removable.length} diagrams`} to Recently deleted`, 'info', {
      label: 'Undo',
      run: () =>
        void host.restore(back).then((done) => {
          setDeletedRead((count) => count + 1);
          if (!done) useUiStore.getState().notify('That couldn’t all be put back: some of it has already gone for good.', 'error');
        }),
    });
  };
  const restoreItem = async (item: DeletedItem) => {
    if (!host) return;
    const done = await host.restore([item.id]);
    setDeletedRead((count) => count + 1);
    if (done) {
      useUiStore.getState().notify(`Restored ${item.title}`, 'info');
      return;
    }
    // Deleted for good meanwhile (another tab, another window, its 30 days up): say so, not "Restored".
    const still = await host.deleted().then((items) => items.some((candidate) => candidate.id === item.id), () => true);
    useUiStore.getState().notify(still ? `${item.title} couldn’t be restored.` : `${item.title} has already been deleted for good.`, 'error');
  };
  const purgeItem = async (item: DeletedItem) => {
    if (!host) return;
    const gone = await host.purge([item.id]);
    setDeletedRead((count) => count + 1);
    // Not deleted: it was restored meanwhile (another tab, another window), and stays.
    if (gone.length === 0) useUiStore.getState().notify(`${item.title} is no longer in Recently deleted.`);
  };

  /** Collections to put entries in, ticked where all of them already are. */
  const collectionItems = (entries: readonly LibraryEntry[]): MenuItem[] => [
    ...snapshot.collections.map((collection) => {
      const all = entries.every((entry) => entry.meta.collections?.[collection.id] !== undefined);
      return {
        label: collection.name,
        checked: all,
        run: () => void host?.update([{ op: all ? 'removeFrom' : 'addTo', ids: entries.map((entry) => entry.id), collection: collection.id }]),
      };
    }),
    { label: 'New collection…', run: () => setNaming({ kind: 'new', for: entries }) },
  ];

  const entryMenu = (entry: LibraryEntry, at: { x: number; y: number }) => {
    const picked = selected.has(entry.id) ? shown.entries.filter((candidate) => selected.has(candidate.id)) : [entry];
    const one = picked.length === 1;
    // What the library keeps nothing about (a file outside any project) is opened, never organized.
    const targets = picked.filter((candidate) => candidate.organizable !== false);
    const items: (MenuItem | 'separator')[] = [
      { label: 'Open', run: () => open(entry) },
      { label: 'Quick Look', run: () => quickLook(entry) },
      ...(entry.organizable !== false ? [{ label: 'Show connections', run: () => showConnections(entry) }] : []),
      ...(targets.length > 0
        ? ([
            'separator',
            { label: targets.every((candidate) => candidate.meta.pinned !== undefined) ? 'Unpin' : 'Pin', run: () => pinAll(targets) },
            { label: targets.every((candidate) => candidate.meta.archived !== undefined) ? 'Take out of Archive' : 'Archive', run: () => archiveAll(targets) },
            { label: 'Add to collection…', run: () => setMenu({ at, items: collectionItems(targets), label: 'Collections' }) },
          ] as (MenuItem | 'separator')[])
        : []),
    ];
    if (one) {
      const own = [
        actions.rename && { label: 'Rename…', run: () => actions.rename!(entry) },
        actions.duplicate && { label: 'Duplicate', run: () => actions.duplicate!(entry) },
        actions.moveToProject && { label: 'Move to project…', run: () => actions.moveToProject!(entry) },
        actions.moveTargets && { label: 'Move to project…', run: () => setMenu({ at, items: actions.moveTargets!(entry), label: 'Move to project' }) },
        actions.reveal && { label: 'Show in folder', run: () => actions.reveal!(entry) },
      ].filter(Boolean) as MenuItem[];
      if (own.length > 0) items.push('separator', ...own);
    }
    // In a project: the diagram it starts at, and the one on its cover. Nothing moves on disk.
    const folio = entry.project ? snapshot.projects.find((project) => project.id === entry.project)?.folio : undefined;
    if (one && entry.project && entry.organizable !== false && host) {
      const project = entry.project;
      const starts = folio?.entry === entry.id;
      items.push(
        'separator',
        { label: starts ? 'No longer start here' : 'Start here', run: () => void host.setFolio(project, { entry: starts ? null : entry.id }) },
        { label: folio?.cover === entry.id ? 'No longer the cover' : 'Use as cover', run: () => void host.setFolio(project, { cover: folio?.cover === entry.id ? null : entry.id }) },
      );
    }
    // A copy kept on purpose: said once, for every drawing of that content it was offered with.
    const copy = duplicates.get(entry.id);
    if (one && copy && scope.kind === 'smart' && scope.id === 'duplicates') {
      items.push('separator', {
        label: 'Not a duplicate',
        run: () => void host?.update([{ op: 'dismiss', ids: [entry.id, ...copy.others], key: duplicateKey(copy.hash) }]),
      });
    }
    const removable = picked.filter((candidate) => host?.removable(candidate));
    if (removable.length === picked.length && removable.length > 0) items.push('separator', { label: 'Delete', run: () => void removeAll(removable) });
    else if (one && actions.trash && entry.origin === 'file' && entry.available) items.push('separator', { label: 'Move to Trash…', careful: true, run: () => actions.trash!(entry) });
    setMenu({ at, items, label: one ? `Actions for ${titleOf(entry)}` : `Actions for ${targets.length} diagrams` });
  };

  const quickLook = (entry: LibraryEntry) => {
    const at = shown.entries.indexOf(entry);
    const tile = document.querySelector(`.dc-ws-card[data-index="${at}"] .dc-gallery-preview, .dc-ws-card[data-index="${at}"]`);
    setLook({ at, from: tile?.getBoundingClientRect() ?? null });
  };

  const select = (entry: LibraryEntry, how: 'toggle' | 'range') => {
    setSelected((current) => {
      const next = new Set(current);
      if (how === 'range' && anchor) {
        const ids = shown.entries.map((candidate) => candidate.id);
        const [from, to] = [ids.indexOf(anchor), ids.indexOf(entry.id)].sort((a, b) => a - b);
        if (from! >= 0) for (const id of ids.slice(from, to! + 1)) next.add(id);
      } else if (next.has(entry.id)) next.delete(entry.id);
      else next.add(entry.id);
      return next;
    });
    setAnchor(entry.id);
  };

  // Escape: clears a selection first, then leaves for Home. ⌘A selects everything listed.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || document.querySelector('[role="dialog"], [role="menu"]')) return;
      const typing = event.target instanceof Element ? event.target.closest('input, textarea, select') : null;
      if (event.key === 'Escape') {
        if (typing && view.query) return;
        event.preventDefault();
        if (selected.size > 0) setSelected(new Set());
        else if (railFloats()) setFloating(false);
        else onClose();
      } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'a' && !typing) {
        event.preventDefault();
        setSelected(new Set(shown.entries.map((entry) => entry.id)));
      } else if (event.key === '/' && !typing && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        searchInput.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, shown.entries, onClose, view.query, narrow, floating]);

  const selectedEntries = shown.entries.filter((entry) => selected.has(entry.id) && entry.organizable !== false);
  const coverage = coverageLine(found ? { result: { hits: [], total: 0 }, read: found.read, listed: found.listed } : null, snapshot);
  const total = snapshot.entries.filter((entry) => entry.meta.archived === undefined && entry.meta.deleted === undefined && entry.available).length;
  const heading = `${total} ${total === 1 ? 'diagram' : 'diagrams'}${snapshot.projects.length > 0 ? ` · ${snapshot.projects.length} ${snapshot.projects.length === 1 ? 'project' : 'projects'}` : ''}`;
  const summary = query
    ? `${shown.entries.length} ${shown.entries.length === 1 ? 'diagram matches' : 'diagrams match'} “${query}”${shown.inArchive > 0 ? ` · ${shown.inArchive} more in Archive` : ''}`
    : null;
  // What is being searched or filtered can be kept as a collection that keeps finding it.
  const filtering = (view.filters.projects as string[]).length > 0 || view.filters.range !== 'any';
  const savable = !saved && (viewScope.kind === 'everything' || viewScope.kind === 'recent') && (view.query.trim() !== '' || filtering);
  // Where the Library is: a place, a project (and folder) or a collection.
  const scopeLabel =
    viewScope.kind === 'project'
      ? [projectName(viewScope.id) ?? 'Project', viewScope.folder].filter(Boolean).join(' / ')
      : viewScope.kind === 'collection'
        ? (snapshot.collections.find((collection) => collection.id === viewScope.id)?.name ?? 'Collection')
        : viewScope.kind === 'smart'
          ? (SMART.find((smart) => smart.id === viewScope.id)?.label ?? 'Library')
          : { everything: 'Everything', recent: 'Recent', pinned: 'Pinned', drafts: 'Drafts', archive: 'Archive', deleted: 'Recently deleted', connections: 'Connections' }[viewScope.kind];
  // A smart place says the rule it lists by, and, until every diagram is read, that it can't say more.
  const unread = snapshot.coverage.reduce((sum, root) => sum + Math.max(0, root.listed - root.read), 0);
  const smartRule =
    scope.kind === 'smart' && scope.id !== 'unfinished' && scope.id !== 'older' && scope.id !== 'attention' && unread > 0
      ? `${SMART.find((smart) => smart.id === scope.id)?.rule} Among the diagrams read so far; ${unread} still to read.`
      : scope.kind === 'smart'
        ? SMART.find((smart) => smart.id === scope.id)?.rule
        : null;
  const projectFilter = (view.filters.projects as string[]).map(projectName).filter(Boolean).join(', ');
  const range = RANGES.find((candidate) => candidate.value === view.filters.range)!;

  return (
    <div className="dc-ws" data-rail={rail === 'shown' ? '' : undefined}>
      <header className="dc-ws-header">
        {brand}
        <span className="dc-ws-crumb" aria-hidden="true">/</span>
        <button type="button" className="dc-ws-crumb-home" onClick={onClose}>
          Home
        </button>
        <span className="dc-ws-header-spacer" />
        {actions.header}
        {/* The shortcut is drawn by CSS from `data-shortcut`: a hint to the eye, not part of the button's name. */}
        <Button variant="quiet" icon="search" className="dc-ws-search-open" data-shortcut={`${MOD_SYMBOL}K`} aria-label="Search the library" title={`Search the library (${MOD_SYMBOL}K)`} onClick={() => useUiStore.getState().setUniversalSearchOpen(true)}>
          Search
        </Button>
      </header>
      <div className="dc-ws-body">
        {narrow && floating && <div className="dc-ws-scrim" aria-hidden="true" onClick={() => setFloating(false)} />}
        {rail === 'shown' && (
          <Rail
            snapshot={snapshot}
            counts={counts}
            scope={viewScope}
            onScope={go}
            deletedCount={deleted.length}
            dropTargets={Boolean(actions.drag)}
            dropState={actions.drag?.dropState}
            onNewCollection={(name) => void host?.createCollection(name)}
            onNewProject={actions.newProject}
            onCollectionMenu={(id, anchor) => {
              const rect = anchor.getBoundingClientRect();
              const collection = snapshot.collections.find((candidate) => candidate.id === id);
              setMenu({
                at: { x: rect.left + 24, y: rect.bottom },
                label: `Actions for ${collection?.name ?? 'this collection'}`,
                items: [
                  { label: 'Rename…', run: () => setNaming({ kind: 'rename', id, name: collection?.name ?? '' }) },
                  { label: 'Remove collection', careful: true, run: () => { void host?.deleteCollection(id); if (scope.kind === 'collection' && scope.id === id) go({ kind: 'everything' }); } },
                ],
              });
            }}
          />
        )}
        <main
          ref={scroller}
          className="dc-ws-main"
          onScroll={(event) => {
            const top = event.currentTarget.scrollTop;
            if (Math.abs(top - view.scrollTop) > 200) setView({ scrollTop: top });
          }}
        >
          {actions.notice}
          <div className="dc-ws-title-row">
            <h1 className="dc-ws-title">Library</h1>
            <span className="dc-ws-subtitle">{heading}</span>
            <span className="dc-ws-header-spacer" />
            {/* A new diagram is drawn, so it is offered where there is room to draw (`capability/policy.ts`).
                The desktop app's window is never smaller than that. */}
            {(__DESKTOP__ || drawable) && (
              <Button variant="solid" icon="plus" onClick={() => actions.newDiagram(scope.kind === 'project' ? scope.id : undefined)}>
                New diagram
              </Button>
            )}
          </div>
          <div className="dc-ws-toolbar">
            <label className="dc-ws-search">
              <Icon name="search" size={16} />
              <input
                ref={searchInput}
                type="search"
                placeholder="Find a diagram, a shape, a project"
                aria-label="Find in the library"
                value={view.query}
                // What is typed here can become a saved search, which holds at most this much.
                maxLength={RULE_QUERY_MAX}
                spellCheck={false}
                autoComplete="off"
                onChange={(event) => setView({ query: event.target.value, focused: 0 })}
                onKeyDown={(event) => {
                  if (event.key === 'Escape' && view.query) {
                    event.preventDefault();
                    setView({ query: '' });
                  } else if (event.key === 'ArrowDown') {
                    event.preventDefault();
                    scroller.current?.querySelector<HTMLElement>('.dc-ws-card-open[tabindex="0"]')?.focus();
                  }
                }}
              />
            </label>
            <Button variant="quiet" icon="listBullet" active={rail === 'shown'} onClick={() => setRail(rail === 'shown' ? 'hidden' : 'shown')}>
              Browse
            </Button>
            <Button variant="quiet" icon="sliders" active={view.filtering} onClick={() => setView({ filtering: !view.filtering })}>
              Filter
            </Button>
            <span className="dc-ws-modes" role="group" aria-label="Show as">
              <Button variant="quiet" icon="overview" aria-label="Gallery" active={mode === 'grid'} onClick={() => setMode('grid')} />
              <Button variant="quiet" icon="listNumber" aria-label="List" active={mode === 'list'} onClick={() => setMode('list')} />
            </span>
          </div>
          {view.filtering && (
            <div className="dc-ws-chips" role="group" aria-label="Filters">
              {snapshot.projects.length > 0 && (
                <button
                  type="button"
                  className="dc-ws-chip"
                  data-on={projectFilter ? '' : undefined}
                  aria-haspopup="menu"
                  onClick={(event) => {
                    const rect = event.currentTarget.getBoundingClientRect();
                    setMenu({
                      at: { x: rect.left, y: rect.bottom + 4 },
                      label: 'Projects',
                      items: snapshot.projects.map((project) => {
                        const on = view.filters.projects.includes(project.id);
                        return { label: project.name, checked: on, run: () => setView({ filters: { ...view.filters, projects: on ? view.filters.projects.filter((id) => id !== project.id) : [...view.filters.projects, project.id] } }) };
                      }),
                    });
                  }}
                >
                  {projectFilter ? `Project: ${projectFilter}` : 'Any project'}
                </button>
              )}
              <button
                type="button"
                className="dc-ws-chip"
                data-on={view.filters.range !== 'any' ? '' : undefined}
                aria-haspopup="menu"
                onClick={(event) => {
                  const rect = event.currentTarget.getBoundingClientRect();
                  setMenu({ at: { x: rect.left, y: rect.bottom + 4 }, label: 'When', items: RANGES.map((option) => ({ label: option.label, checked: option.value === view.filters.range, run: () => setView({ filters: { ...view.filters, range: option.value } }) })) });
                }}
              >
                {range.label}
              </button>
              {!query && (
                <button
                  type="button"
                  className="dc-ws-chip"
                  aria-haspopup="menu"
                  onClick={(event) => {
                    const rect = event.currentTarget.getBoundingClientRect();
                    setMenu({ at: { x: rect.left, y: rect.bottom + 4 }, label: 'Order', items: SORTS.map((option) => ({ label: option.label, checked: option.value === sort, run: () => setSort(option.value) })) });
                  }}
                >
                  {SORTS.find((option) => option.value === sort)!.label}
                </button>
              )}
              {(projectFilter || view.filters.range !== 'any') && (
                <button type="button" className="dc-ws-chip-clear" onClick={() => setView({ filters: { projects: [], range: 'any' } })}>
                  Clear filters
                </button>
              )}
            </div>
          )}
          <h2 className="dc-ws-scope">{scopeLabel}</h2>
          {smartRule && <p className="dc-ws-scope-rule">{smartRule}</p>}
          {viewScope.kind === 'project' && !viewScope.folder && !query && host && (() => {
            const project = snapshot.projects.find((candidate) => candidate.id === viewScope.id);
            return project ? (
              <Folio
                project={project}
                snapshot={snapshot}
                onOpen={open}
                onPin={(pinned) => void host.setFolio(project.id, { pinned })}
                onClearStart={() => void host.setFolio(project.id, { entry: null })}
              />
            ) : null;
          })()}
          {scope.kind === 'project' && actions.projectTools && <div className="dc-ws-project-tools">{actions.projectTools(scope.id, scope.folder)}</div>}
          {scope.kind === 'recent' && actions.recentTools && <div className="dc-ws-project-tools">{actions.recentTools}</div>}
          {(summary || coverage) && (
            <p className="dc-ws-summary" role="status">
              {[summary, coverage].filter(Boolean).join(' · ')}
            </p>
          )}
          {savable && (
            <button
              type="button"
              className="dc-ws-chip-clear"
              onClick={() => setNaming({ kind: 'saved', rule: { query: view.query.trim(), projects: [...(view.filters.projects as string[])], range: view.filters.range as TimeRange } })}
            >
              Save as collection…
            </button>
          )}
          {saved && <p className="dc-ws-scope-rule">A saved search: it lists whatever matches {saved.query ? `“${saved.query}”` : 'its filters'}, as diagrams change.</p>}
          {viewScope.kind === 'connections' && !query ? (
            <Connections start={viewScope.id} snapshot={snapshot} onOpen={open} onClose={() => go(connectionsFrom)} />
          ) : scope.kind === 'deleted' ? (
            <RecentlyDeleted items={deleted} projectName={projectName} onRestore={(item) => void restoreItem(item)} onPurge={(item) => void purgeItem(item)} />
          ) : shown.entries.length === 0 ? (
            <div className="dc-ws-empty">
              {!host || snapshot === EMPTY ? 'Opening your library…' : query && !found ? 'Searching…' : query ? 'Nothing here goes by that name. Try part of a word, or look in Everything.' : scope.kind === 'archive' ? 'Nothing is archived. Archiving hides a diagram from everywhere else and keeps it.' : scope.kind === 'pinned' ? 'Nothing is pinned yet. Pin a diagram to keep it first.' : scope.kind === 'collection' ? 'This collection is empty. Add diagrams from their menu.' : 'Nothing here yet.'}
            </div>
          ) : (
            <Cards
              entries={shown.entries}
              mode={mode}
              selected={selected}
              why={duplicateWhy ?? found?.why ?? new Map()}
              projectName={projectName}
              noteOf={actions.noteOf}
              scroller={scroller}
              focused={view.focused}
              onFocused={(focused) => setView({ focused })}
              events={{ open, quickLook, menu: entryMenu, select, pointerDown: actions.drag?.onPointerDown }}
            />
          )}
          {actions.footer && <footer className="dc-ws-footer">{actions.footer}</footer>}
        </main>
      </div>
      {selectedEntries.length > 0 && (
        <SelectionBar
          count={selectedEntries.length}
          allPinned={selectedEntries.every((entry) => entry.meta.pinned !== undefined)}
          allArchived={selectedEntries.every((entry) => entry.meta.archived !== undefined)}
          onPin={() => pinAll(selectedEntries)}
          onArchive={() => archiveAll(selectedEntries)}
          onCollect={(anchor) => {
            const rect = anchor.getBoundingClientRect();
            setMenu({ at: { x: rect.left, y: rect.top - 8 }, items: collectionItems(selectedEntries), label: 'Collections' });
          }}
          onDelete={host && selectedEntries.every((entry) => host.removable(entry)) ? () => void removeAll(selectedEntries) : undefined}
          onClear={() => setSelected(new Set())}
        />
      )}
      {naming && (
        <ProjectNameDialog
          title={naming.kind === 'new' ? 'New collection' : naming.kind === 'saved' ? 'Save as collection' : 'Rename collection'}
          submitLabel={naming.kind === 'rename' ? 'Rename' : naming.kind === 'saved' ? 'Save' : 'Create'}
          submitIcon={naming.kind === 'rename' ? 'check' : 'plus'}
          initialValue={naming.kind === 'rename' ? naming.name : naming.kind === 'saved' ? naming.rule.query : ''}
          onClose={() => setNaming(null)}
          onSubmit={(name) => {
            const asked = naming;
            setNaming(null);
            if (!host) return;
            if (asked.kind === 'rename') void host.renameCollection(asked.id, name);
            else if (asked.kind === 'saved')
              void host.createCollection(name, asked.rule).then((made) => {
                if (!made) return;
                // What was typed is the collection's now: not typed on top of it again.
                go({ kind: 'collection', id: made.id });
                setView({ query: '' });
              });
            else
              void host.createCollection(name).then((made) => {
                if (made && asked.for.length > 0) void host.update([{ op: 'addTo', ids: asked.for.map((entry) => entry.id), collection: made.id }]);
              });
          }}
        />
      )}
      {menu && <Menu key={`${menu.label}:${menu.at.x}:${menu.at.y}`} at={menu.at} items={menu.items} label={menu.label} onClose={() => setMenu(null)} />}
      {look && (
        <QuickLook
          entries={shown.entries}
          at={look.at}
          from={look.from}
          projectName={projectName}
          onMove={(at) => setLook({ at, from: null })}
          onConnections={showConnections}
          onOpen={(entry) => {
            setLook(null);
            open(entry);
          }}
          onOpenVersion={
            actions.openVersionCopy
              ? (entry, document, at) => {
                  setLook(null);
                  actions.openVersionCopy!(entry, document, `${titleOf(entry)} (as of ${dayLabel(at)})`);
                }
              : undefined
          }
          onClose={() => setLook(null)}
        />
      )}
      {actions.drag?.ghost}
    </div>
  );
}

const NARROW = '(max-width: 760px)';

/** Whether the window is narrow enough that the rail floats over the list (`workspace.css` says the same width). */
function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && (window.matchMedia?.(NARROW).matches ?? false));
  useEffect(() => {
    const query = window.matchMedia?.(NARROW);
    if (!query) return;
    const update = () => setNarrow(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return narrow;
}
