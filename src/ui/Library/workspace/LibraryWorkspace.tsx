import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { namedKey } from '../../../commands/chords';
import { openEntry, useLibraryHost } from '../../../host/library';
import { RULE_QUERY_MAX, type SavedSearch } from '../../../library/meta';
import type { SearchHit } from '../../../library/searchIndex';
import type { DeletedItem, LibraryEntry, LibrarySnapshot } from '../../../library/types';
import { readPreference, writePreference } from '../../../lib/preferences';
import { relativeTime } from '../../../lib/relativeTime';
import { useUiStore } from '../../../store/uiStore';
import { Button } from '../../common/Button';
import { LoadingMark } from '../../common/DrawingLoader';
import { Icon } from '../../common/Icon';
import { ProjectNameDialog } from '../ProjectDialogs';
import { coverageLine } from '../search/results';
import type { WorkspaceActions } from './actions';
import { Cards } from './Cards';
import { Menu, type MenuEntry, type MenuItem } from './Menu';
import { counts as countsOf, dayLabel, duplicateKey, duplicatesOf, headingOf, listing, newDiagramPlace, projectReachable, scopeKey, SMART, syncNote, titleOf, waiting, whenOf, whereOf, type Scope, type Sort, type TimeRange } from './model';
import { Connections } from './Connections';
import { Folio } from './Folio';
import { QuickLook } from './QuickLook';
import { Rail } from './Rail';
import { RecentlyDeleted } from './RecentlyDeleted';
import { SelectionBar } from './SelectionBar';
import './workspace.css';

const EMPTY: LibrarySnapshot = { entries: [], projects: [], collections: [], coverage: [], readOnly: true };

/** When a diagram was edited, as the Filter menu offers it (under "Edited") and as its chip says it. */
const RANGES: { value: TimeRange; label: string; chip: string }[] = [
  { value: 'any', label: 'Any time', chip: 'Any time' },
  { value: 'today', label: 'Today', chip: 'Edited today' },
  { value: 'week', label: 'This week', chip: 'Edited this week' },
  { value: 'month', label: 'This month', chip: 'Edited this month' },
  { value: 'older', label: 'Longer ago', chip: 'Edited over a month ago' },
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

/** True once `active` has lasted `ms`: for what is worth saying only if it goes on (reading a large project). */
function useLasting(active: boolean, ms: number): boolean {
  const [lasted, setLasted] = useState(false);
  useEffect(() => {
    if (!active) {
      setLasted(false);
      return;
    }
    const timer = window.setTimeout(() => setLasted(true), ms);
    return () => window.clearTimeout(timer);
  }, [active, ms]);
  return active && lasted;
}

const plural = (count: number, one: string) => `${count} ${count === 1 ? one : `${one}s`}`;

interface LibraryWorkspaceProps {
  actions: WorkspaceActions;
  /** The way back to Home: Escape with nothing selected, and the breadcrumb. */
  onClose: () => void;
  /** The app's brand mark, at the start of the header. */
  brand: ReactNode;
}

/**
 * The Library: an archive of real drawings, looked at from one place at a time. The page is named
 * for that place (a project, a collection, Recent) and says what is known of it; one row finds,
 * filters, orders and switches between the gallery and the index; one button makes a diagram, where
 * the place can hold one; and what is done to the place itself is in its menu. Keeping a project in
 * step with its folder is the host's work and is said only when something is wrong. Shared by the
 * browser and the desktop app; what differs comes in as `actions`.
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
  const [railPreference, setRailPreference] = usePreference('library-rail', ['shown', 'hidden'] as const, 'shown');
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
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; items: MenuEntry[]; label: string } | null>(null);
  // Which diagram is looked at, by id: its place in the list moves when the list does (a name accepted in
  // Unfinished thoughts takes it out of that view, another tab archives one), and a place would then
  // look at a different diagram, or at none while the keys stayed taken.
  const [look, setLook] = useState<{ id: string; at: number; from: DOMRect | null } | null>(null);
  /** Naming a collection: a new one (for these entries, if any) or one renamed. */
  const [naming, setNaming] = useState<{ kind: 'new'; for: readonly LibraryEntry[] } | { kind: 'rename'; id: string; name: string } | { kind: 'saved'; rule: SavedSearch } | null>(null);
  const [deleted, setDeleted] = useState<readonly DeletedItem[]>([]);
  const [hits, setHits] = useState<{ query: string; ids: string[]; why: Map<string, string>; at: Map<string, { elementId: string; room: readonly string[] }>; read: number; listed: number } | null>(null);
  const scroller = useRef<HTMLElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const now = useMemo(() => Date.now(), [snapshot]);

  const viewScope = view.scope as Scope;
  // A saved search lists what it finds everywhere, narrowed by anything typed on top of it.
  const saved = viewScope.kind === 'collection' ? snapshot.collections.find((collection) => collection.id === viewScope.id)?.rule : undefined;
  // Connections lists nothing of its own: typing there searches everything.
  const scope: Scope = saved || viewScope.kind === 'connections' ? { kind: 'everything' } : viewScope;
  const query = [saved?.query.trim(), view.query.trim()].filter(Boolean).join(' ');
  // A project filter for a project that is gone (disconnected, deleted) matches nothing, and no menu
  // or chip offers it any more: listed by, it would leave the page empty with no way back.
  const liveFilters = useMemo(() => {
    const raw = view.filters as { projects: string[]; range: TimeRange };
    const live = raw.projects.filter((id) => snapshot.projects.some((project) => project.id === id));
    return live.length === raw.projects.length ? raw : { ...raw, projects: live };
  }, [view.filters, snapshot.projects]);
  const filters = saved ? { projects: saved.projects, range: saved.range } : liveFilters;
  useEffect(() => {
    if (!host || !query) return;
    let live = true;
    void host.search(query, { limit: 500, archived: true }).then((reply) => {
      if (!live || !reply) return;
      const why = new Map<string, string>();
      const at = new Map<string, { elementId: string; room: readonly string[] }>();
      const ids: string[] = [];
      for (const hit of reply.result.hits) {
        if (why.has(hit.id)) continue;
        why.set(hit.id, whyOf(hit));
        // Found by something drawn in it: opening it goes there, as the card says where.
        if (hit.elementId && hit.room && hit.tier.startsWith('label')) at.set(hit.id, { elementId: hit.elementId, room: hit.room });
        ids.push(hit.id);
      }
      setHits({ query, ids, why, at, read: reply.read, listed: reply.listed });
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
    void openEntry(entry.id, found?.at.get(entry.id)).then((opened) => {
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
    // Pinning pins only what was not pinned: pinned again, one already there moved to the end of the pins.
    const asked = pinned ? ids : ids.filter((id) => !were.includes(id));
    void update([{ op: pinned ? 'unpin' : 'pin', ids: asked }], `${pinned ? 'Unpinned' : 'Pinned'} ${ids.length === 1 ? titleOf(entries[0]!) : `${ids.length} diagrams`}`, pinned ? [{ op: 'pin', ids }] : [{ op: 'unpin', ids: ids.filter((id) => !were.includes(id)) }]);
  };
  const archiveAll = (entries: readonly LibraryEntry[]) => {
    const ids = entries.map((entry) => entry.id);
    const archived = entries.every((entry) => entry.meta.archived !== undefined);
    // Undo puts back only what was put away: a collection lists archived diagrams beside the others.
    const were = entries.filter((entry) => entry.meta.archived !== undefined).map((entry) => entry.id);
    void update([{ op: archived ? 'unarchive' : 'archive', ids }], `${archived ? 'Took' : 'Archived'} ${ids.length === 1 ? titleOf(entries[0]!) : `${ids.length} diagrams`}${archived ? ' out of Archive' : ''}`, [{ op: archived ? 'archive' : 'unarchive', ids: archived ? ids : ids.filter((id) => !were.includes(id)) }]);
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

  const lookAt = look ? (shown.entries[look.at]?.id === look.id ? look.at : shown.entries.findIndex((entry) => entry.id === look.id)) : -1;
  // The diagram looked at left the list: the look goes with it.
  useEffect(() => {
    if (look && lookAt < 0) setLook(null);
  }, [look, lookAt]);

  const quickLook = (entry: LibraryEntry) => {
    const at = shown.entries.indexOf(entry);
    const tile = document.querySelector(`.dc-ws-card[data-index="${at}"] .dc-gallery-preview, .dc-ws-card[data-index="${at}"]`);
    setLook({ id: entry.id, at, from: tile?.getBoundingClientRect() ?? null });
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
      } else if ((event.metaKey || event.ctrlKey) && namedKey(event).toLowerCase() === 'a' && !typing) {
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
  // Where the Library is, in its own name and numbers (`headingOf`): never the whole library's beside a project's.
  const viewKeyed = JSON.stringify(viewScope);
  const heading = useMemo(
    () => headingOf(snapshot, viewScope, now, relativeTime, context),
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [snapshot, viewKeyed, now, context],
  );
  const narrowed = !saved && viewScope.kind !== 'everything' && viewScope.kind !== 'connections';
  const summary = query
    ? `${shown.entries.length} ${shown.entries.length === 1 ? 'diagram matches' : 'diagrams match'} “${query}”${narrowed ? ` in ${heading.title}` : ''}${shown.inArchive > 0 ? ` · ${shown.inArchive} more in Archive` : ''}`
    : null;
  // What is being searched or filtered can be kept as a collection that keeps finding it.
  const projectsFiltered = viewScope.kind === 'project' ? [] : liveFilters.projects;
  const range = RANGES.find((candidate) => candidate.value === view.filters.range)!;
  const filtering = !saved && (projectsFiltered.length > 0 || view.filters.range !== 'any');
  const savable = !saved && (viewScope.kind === 'everything' || viewScope.kind === 'recent') && (view.query.trim() !== '' || filtering);
  // A smart view says the rule it lists by, and, until every diagram is read, that it can't say more.
  // Counted as the sync note counts it: a diagram that will never be read (names only, unreadable,
  // too large, a Recent file outside every project) is not one still to read.
  const unread = waiting(snapshot);
  const smartRule =
    scope.kind === 'smart' && scope.id !== 'unfinished' && scope.id !== 'older' && scope.id !== 'attention' && unread > 0
      ? `${SMART.find((smart) => smart.id === scope.id)?.rule} Among the diagrams read so far; ${unread} still to read.`
      : scope.kind === 'smart'
        ? SMART.find((smart) => smart.id === scope.id)?.rule
        : null;
  const facts = saved ? [`${plural(shown.entries.length, 'diagram')} found`, `Lists whatever matches ${saved.query ? `“${saved.query}”` : 'its filters'}, as diagrams change`] : heading.facts;

  // Keeping a project in step with its folder is the host's (`visitProject`), told as one comes into
  // view; what there is to say about it (`syncNote`) is said in passing, and reading only if it goes on.
  const visited = viewScope.kind === 'project' ? viewScope.id : null;
  // Read through a ref: the host's actions are rebuilt on each of its store's changes, and a visit
  // is due when a project comes into view, not whenever anything else on the desktop moves.
  const visitProject = useRef(actions.visitProject);
  useEffect(() => {
    visitProject.current = actions.visitProject;
  });
  useEffect(() => {
    if (visited) visitProject.current?.(visited);
  }, [visited]);
  // A project or collection that was here and is gone (disconnected, deleted, removed in another
  // window) leaves nothing to stand on: back to everything. Only one seen since the Library opened,
  // so a place asked for before its listing arrives is waited for, not left.
  const known = useRef(new Set<string>());
  const placeKey = viewScope.kind === 'project' ? `project:${viewScope.id}` : viewScope.kind === 'collection' ? `collection:${viewScope.id}` : null;
  useEffect(() => {
    const now = new Set([...snapshot.projects.map((project) => `project:${project.id}`), ...snapshot.collections.map((collection) => `collection:${collection.id}`)]);
    if (placeKey && !now.has(placeKey) && known.current.has(placeKey)) setView({ scope: { kind: 'everything' }, focused: 0, scrollTop: 0 });
    for (const key of now) known.current.add(key);
  }, [snapshot, placeKey, setView]);
  const sync = useMemo(
    () => syncNote(snapshot, viewScope),
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [snapshot, viewKeyed],
  );
  const lasting = useLasting(sync?.tone === 'quiet', 1200);
  const syncShown = sync && (sync.tone === 'caution' || lasting) ? sync : null;

  // One way to make a diagram, wherever the page is: in the project on screen, else the host's own start.
  const place = newDiagramPlace(viewScope);
  const placeAway = place !== null && place !== 'default' && !projectReachable(snapshot, place.project);
  const placeWords = place === null || place === 'default' ? undefined : placeAway ? `${projectName(place.project) ?? 'This project'} can’t be reached right now` : `In ${[projectName(place.project), place.folder].filter(Boolean).join(' / ')}`;

  const menuUnder = (anchor: HTMLElement, items: MenuEntry[], label: string, align: 'left' | 'right' = 'left') => {
    const rect = anchor.getBoundingClientRect();
    setMenu({ at: { x: align === 'right' ? rect.right - 220 : rect.left, y: rect.bottom + 4 }, items, label });
  };
  /** What is done to a project itself: pinning it, looking at its folder again, and what the host adds. */
  const projectItems = (id: string): MenuEntry[] => {
    const project = snapshot.projects.find((candidate) => candidate.id === id);
    if (!project) return [];
    const pinned = project.folio?.pinned === true;
    const own: MenuEntry[] = [];
    if (host && !snapshot.readOnly) own.push({ label: pinned ? 'Unpin project' : 'Pin project', run: () => void host.setFolio(id, { pinned: !pinned }) });
    if (actions.refreshProject) own.push({ label: 'Refresh', run: () => actions.refreshProject!(id) });
    const more = actions.projectMenu?.(id) ?? [];
    return [...own, ...(own.length > 0 && more.length > 0 ? (['separator'] as const) : []), ...more];
  };
  const collectionOwn = (id: string): MenuEntry[] => {
    const collection = snapshot.collections.find((candidate) => candidate.id === id);
    return [
      { label: 'Rename…', run: () => setNaming({ kind: 'rename', id, name: collection?.name ?? '' }) },
      {
        label: 'Remove collection',
        careful: true,
        run: () => {
          void host?.deleteCollection(id);
          if (viewScope.kind === 'collection' && viewScope.id === id) go({ kind: 'everything' });
        },
      },
    ];
  };
  // The page's menu: what is done to the place on screen, then what this host does to the library.
  const own: MenuEntry[] = viewScope.kind === 'project' ? projectItems(viewScope.id) : viewScope.kind === 'collection' ? collectionOwn(viewScope.id) : viewScope.kind === 'recent' ? (actions.recentMenu ?? []) : [];
  const libraryMenu = actions.libraryMenu ?? [];
  const pageMenu: MenuEntry[] = [...own, ...(own.length > 0 && libraryMenu.length > 0 ? (['separator'] as const) : []), ...libraryMenu];
  const pageMenuLabel = `${viewScope.kind === 'project' && own.length > 0 ? 'Project' : viewScope.kind === 'collection' ? 'Collection' : 'Library'} options`;

  const setFilters = (next: { projects: readonly string[]; range: TimeRange }) => setView({ filters: next, focused: 0 });
  const filterMenu: MenuEntry[] = [
    { heading: 'Edited' },
    ...RANGES.map((option) => ({ label: option.label, checked: option.value === view.filters.range, run: () => setFilters({ ...view.filters, range: option.value }) })),
    // Inside a project there is one project: nothing to choose between.
    ...(viewScope.kind !== 'project' && snapshot.projects.length > 0
      ? ([
          'separator',
          { heading: 'Project' },
          ...snapshot.projects.map((project) => {
            const on = view.filters.projects.includes(project.id);
            return { label: project.name, checked: on, run: () => setFilters({ ...view.filters, projects: on ? view.filters.projects.filter((id) => id !== project.id) : [...view.filters.projects, project.id] }) };
          }),
        ] as MenuEntry[])
      : []),
  ];
  // The order is the view's own where it has one: a search's best match first, Recent by what was touched last.
  const fixedOrder = query ? 'Best match' : scope.kind === 'recent' ? 'Latest first' : scope.kind === 'smart' && scope.id === 'duplicates' ? 'Copies together' : null;
  const orderLabel = fixedOrder ?? SORTS.find((option) => option.value === sort)!.label;
  const byOpening = !query && (scope.kind === 'recent' || sort === 'opened');
  const listed = scope.kind !== 'deleted' && !(viewScope.kind === 'connections' && !query);

  const emptyWords = (): [string, string] => {
    if (!host || snapshot === EMPTY) return ['Opening your library…', ''];
    if (query && !found) return ['Searching…', ''];
    if (query) return ['Nothing here goes by that name.', narrowed ? `Try part of a word, or look beyond ${heading.title}.` : 'Try part of a word, or the name of something drawn in it.'];
    if (filtering) return ['Nothing matches these filters.', 'Remove one to see more.'];
    switch (viewScope.kind) {
      case 'archive':
        return ['Nothing is archived.', 'Archiving hides a diagram from everywhere else, and keeps it.'];
      case 'pinned':
        return ['Nothing is pinned yet.', 'Pin a diagram from its menu to keep it first.'];
      case 'collection':
        return saved ? ['Nothing matches this saved search yet.', 'It lists a diagram as soon as one does.'] : ['This collection is empty.', 'Add diagrams to it from their menu.'];
      case 'recent':
        return ['Nothing lately.', `What is opened or edited shows here for ${14} days.`];
      case 'project':
        return placeAway ? ['Nothing to show right now.', 'Its diagrams are listed again once the folder can be reached.'] : ['No diagrams here yet.', place ? 'New diagram starts one in this folder.' : ''];
      default:
        return ['Nothing here yet.', place ? 'New diagram starts one.' : ''];
    }
  };

  const saveAsCollection = (
    <button
      type="button"
      className="dc-ws-link"
      onClick={() => setNaming({ kind: 'saved', rule: { query: view.query.trim(), projects: [...liveFilters.projects], range: liveFilters.range } })}
    >
      Save as collection…
    </button>
  );
  const sideToggle = (
    <button
      type="button"
      className="dc-ws-side-toggle"
      aria-expanded={rail === 'shown'}
      aria-controls="dc-ws-rail"
      title={rail === 'shown' ? 'Hide the sidebar' : 'Show the sidebar'}
      onClick={() => setRail(rail === 'shown' ? 'hidden' : 'shown')}
    >
      <Icon name="sidebar" size={16} />
      <span className="dc-ws-side-toggle-label">Browse</span>
    </button>
  );
  const railElement = (
    <Rail
      snapshot={snapshot}
      counts={counts}
      scope={viewScope}
      onScope={go}
      deletedCount={deleted.length}
      dropTargets={Boolean(actions.drag)}
      dropState={actions.drag?.dropState}
      onNewCollection={(name) => void host?.createCollection(name)}
      addProject={actions.addProject}
      onProjectMenu={(id, anchor) => {
        const items = projectItems(id);
        if (items.length > 0) menuUnder(anchor, items, `Actions for ${projectName(id) ?? 'this project'}`);
      }}
      onCollectionMenu={(id, anchor) => menuUnder(anchor, collectionOwn(id), `Actions for ${snapshot.collections.find((candidate) => candidate.id === id)?.name ?? 'this collection'}`)}
    />
  );
  const [emptyTitle, emptyHint] = listed && shown.entries.length === 0 ? emptyWords() : ['', ''];
  // The two of those that are a wait and not an answer: the library still being read, a search still running.
  const emptyWaiting = !host || snapshot === EMPTY || (Boolean(query) && !found);

  return (
    <div className="dc-ws" data-rail={rail === 'shown' ? '' : undefined}>
      <header className="dc-ws-header">
        {brand}
        <nav className="dc-ws-crumbs" aria-label="Where you are">
          <span className="dc-ws-crumb" aria-hidden="true">/</span>
          <button type="button" className="dc-ws-crumb-link dc-ws-crumb-home" onClick={onClose}>
            Home
          </button>
          <span className="dc-ws-crumb" aria-hidden="true">/</span>
          {/* The Library is where every view is looked at from: pressing it is the way back to all of it. */}
          <button type="button" className="dc-ws-crumb-link" aria-current={viewScope.kind === 'everything' ? 'page' : undefined} onClick={() => go({ kind: 'everything' })}>
            Library
          </button>
        </nav>
      </header>
      <div className="dc-ws-body">
        {narrow ? (
          floating && (
            <>
              <div className="dc-ws-scrim" aria-hidden="true" onClick={() => setFloating(false)} />
              {railElement}
            </>
          )
        ) : (
          <aside className="dc-ws-side">
            {sideToggle}
            {rail === 'shown' && railElement}
          </aside>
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
          <div className="dc-ws-heading">
            <div className="dc-ws-heading-text">
              <p className="dc-ws-eyebrow">
                {/* A folder says what it is in, each step a way back up; anything else says what kind of place it is. */}
                {heading.trail.map((step, at) => (
                  <span key={scopeKey(step.scope)}>
                    {at > 0 && <span aria-hidden="true"> / </span>}
                    <button type="button" className="dc-ws-eyebrow-link" onClick={() => go(step.scope)}>
                      {step.label}
                    </button>
                  </span>
                ))}
                {heading.trail.length === 0 && heading.eyebrow}
              </p>
              <h1 className="dc-ws-title" title={(viewScope.kind === 'project' && actions.projectPath?.(viewScope.id)) || (heading.title.length > 28 ? heading.title : undefined)}>
                {heading.title}
              </h1>
              {(facts.length > 0 || syncShown) && (
                <p className="dc-ws-facts">
                  {facts.join(' · ')}
                  {syncShown && (
                    <span className="dc-ws-sync" data-tone={syncShown.tone} role="status">
                      {facts.length > 0 && <span aria-hidden="true"> · </span>}
                      {syncShown.text}
                      {syncShown.retry && actions.refreshProject && (
                        <>
                          {' '}
                          <button type="button" className="dc-ws-link" onClick={() => actions.refreshProject!(syncShown.retry!)}>
                            Look again
                          </button>
                        </>
                      )}
                    </span>
                  )}
                </p>
              )}
              {smartRule && <p className="dc-ws-rule">{smartRule}</p>}
            </div>
            <div className="dc-ws-heading-actions">
              {/* A new diagram is drawn, so it is offered where there is room to draw (`capability/policy.ts`).
                  The desktop app's window is never smaller than that. */}
              {place !== null && (__DESKTOP__ || drawable) && (
                <Button variant="solid" icon="plus" disabled={placeAway} title={placeWords} onClick={() => actions.newDiagram(place === 'default' ? undefined : place)}>
                  New diagram
                </Button>
              )}
              {pageMenu.length > 0 && (
                <Button variant="quiet" icon="more" className="dc-ws-more" aria-label={pageMenuLabel} title={pageMenuLabel} aria-haspopup="menu" onClick={(event) => menuUnder(event.currentTarget, pageMenu, pageMenuLabel, 'right')} />
              )}
            </div>
          </div>
          {/* Recently deleted is listed by the host and has nothing to find or order; in a narrow
              window the row stays for the sidebar's control alone. */}
          {(scope.kind !== 'deleted' || narrow) && (
            <div className="dc-ws-toolbar">
              {narrow && sideToggle}
              {scope.kind !== 'deleted' && (
                <>
                  <label className="dc-ws-search">
                    <Icon name="search" size={16} />
                    <input
                      ref={searchInput}
                      type="search"
                      placeholder={
                        saved || viewScope.kind === 'everything' || viewScope.kind === 'connections'
                          ? 'Find a diagram, a shape, a project'
                          : viewScope.kind === 'project'
                            ? 'Find something in this project…'
                            : viewScope.kind === 'collection'
                              ? 'Find something in this collection…'
                              : `Find something in ${heading.title}…`
                      }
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
                  {!saved && (
                    <Button variant="quiet" icon="sliders" active={filtering} aria-haspopup="menu" onClick={(event) => menuUnder(event.currentTarget, filterMenu, 'Filter')}>
                      Filter
                    </Button>
                  )}
                  <Button
                    variant="quiet"
                    className="dc-ws-order"
                    aria-haspopup="menu"
                    aria-label={`Order: ${orderLabel}`}
                    disabled={fixedOrder !== null}
                    onClick={(event) => menuUnder(event.currentTarget, SORTS.map((option) => ({ label: option.label, checked: option.value === sort, run: () => setSort(option.value) })), 'Order')}
                  >
                    {orderLabel}
                    <Icon name="down" size={12} />
                  </Button>
                  <span className="dc-ws-modes" role="group" aria-label="Show as">
                    <Button variant="quiet" icon="grid" aria-label="Gallery" title="Gallery" active={mode === 'grid'} onClick={() => setMode('grid')} />
                    <Button variant="quiet" icon="rows" aria-label="List" title="List" active={mode === 'list'} onClick={() => setMode('list')} />
                  </span>
                </>
              )}
            </div>
          )}
          {filtering && scope.kind !== 'deleted' && (
            <div className="dc-ws-chips" role="group" aria-label="Filters">
              {!saved && view.filters.range !== 'any' && (
                <button type="button" className="dc-ws-chip" aria-label={`Remove filter: ${range.chip}`} onClick={() => setFilters({ ...view.filters, range: 'any' })}>
                  {range.chip}
                  <Icon name="close" size={11} />
                </button>
              )}
              {projectsFiltered.map((id) => (
                <button key={id} type="button" className="dc-ws-chip" aria-label={`Remove filter: ${projectName(id)}`} onClick={() => setFilters({ ...view.filters, projects: view.filters.projects.filter((candidate) => candidate !== id) })}>
                  {projectName(id)}
                  <Icon name="close" size={11} />
                </button>
              ))}
              {Number(view.filters.range !== 'any') + projectsFiltered.length > 1 && (
                <button type="button" className="dc-ws-link" onClick={() => setFilters({ projects: [], range: 'any' })}>
                  Clear filters
                </button>
              )}
              {savable && !summary && saveAsCollection}
            </div>
          )}
          {(summary || coverage) && (
            <p className="dc-ws-summary" role="status">
              {[summary, coverage].filter(Boolean).join(' · ')}
              {query && narrowed && (
                <>
                  {' '}
                  <button type="button" className="dc-ws-link" onClick={() => go({ kind: 'everything' })}>
                    Search everything
                  </button>
                </>
              )}
              {/* A search worth keeping is kept from where it is counted. */}
              {savable && summary && <> {saveAsCollection}</>}
            </p>
          )}
          {/* Keyed by the place: going somewhere else is a new page arriving, not this one rearranged. */}
          <div className="dc-ws-content" key={scopeKey(viewScope)}>
            {viewScope.kind === 'project' && !viewScope.folder && !query && host && (() => {
              const project = snapshot.projects.find((candidate) => candidate.id === viewScope.id);
              return project ? <Folio project={project} snapshot={snapshot} onOpen={open} onClearStart={() => void host.setFolio(project.id, { entry: null })} /> : null;
            })()}
            {viewScope.kind === 'connections' && !query ? (
              <Connections start={viewScope.id} snapshot={snapshot} onOpen={open} onClose={() => go(connectionsFrom)} />
            ) : scope.kind === 'deleted' ? (
              <RecentlyDeleted items={deleted} projectName={projectName} onRestore={(item) => void restoreItem(item)} onPurge={(item) => void purgeItem(item)} />
            ) : shown.entries.length === 0 ? (
              <div className="dc-ws-empty">
                <p className="dc-ws-empty-title">{emptyWaiting && <LoadingMark size="line" />}{emptyTitle}</p>
                {emptyHint && <p className="dc-ws-empty-hint">{emptyHint}</p>}
              </div>
            ) : (
              <Cards
                entries={shown.entries}
                mode={mode}
                selected={selected}
                why={duplicateWhy ?? found?.why ?? new Map()}
                where={(entry) => whereOf(entry, scope, projectName)}
                when={(entry) => whenOf(entry, byOpening, relativeTime)}
                noteOf={actions.noteOf}
                scroller={scroller}
                focused={view.focused}
                onFocused={(focused) => setView({ focused })}
                events={{ open, quickLook, menu: entryMenu, select, pointerDown: actions.drag?.onPointerDown }}
              />
            )}
          </div>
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
                // What was typed and filtered is the collection's now: not put on top of it again.
                go({ kind: 'collection', id: made.id });
                setView({ query: '', filters: { projects: [], range: 'any' } });
              });
            else
              void host.createCollection(name).then((made) => {
                if (made && asked.for.length > 0) void host.update([{ op: 'addTo', ids: asked.for.map((entry) => entry.id), collection: made.id }]);
              });
          }}
        />
      )}
      {menu && <Menu key={`${menu.label}:${menu.at.x}:${menu.at.y}`} at={menu.at} items={menu.items} label={menu.label} onClose={() => setMenu(null)} />}
      {look && lookAt >= 0 && (
        <QuickLook
          entries={shown.entries}
          at={lookAt}
          from={look.from}
          projectName={projectName}
          onMove={(at) => {
            const next = shown.entries[at];
            if (next) setLook({ id: next.id, at, from: null });
          }}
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
