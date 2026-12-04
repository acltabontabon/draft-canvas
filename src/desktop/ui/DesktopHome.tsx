import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { isImeKeyEvent } from '../../lib/isEditableTarget';
import { relativeTime } from '../../lib/relativeTime';
import { Button } from '../../ui/common/Button';
import { UniversalSearch } from '../../ui/Library/search/UniversalSearch';
import { useSearchShortcut } from '../../ui/Library/search/useSearchShortcut';
import { useUiStore } from '../../store/uiStore';
import { useLibraryHost } from '../../host/library';
import type { LibraryEntry, LibrarySnapshot } from '../../library/types';
import { titleOf } from '../../ui/Library/workspace/model';
import { Icon } from '../../ui/common/Icon';
import { LibraryBrand } from '../../ui/Library/LibraryBrand';
import { DesktopMajorWelcome } from '../../ui/Library/MajorWelcome';
import { LivingCanvas } from '../../ui/Library/LivingCanvas';
import type { ProjectFile } from '../api';
import { desktopStore } from '../store';
import type { DesktopController } from '../controller';
import type { DesktopState, ProjectState } from '../store';
import { useDesktopController, useDesktopState } from '../useDesktop';
import { DeskLibrary } from './DeskLibrary';
import type { BrowseScope, BrowseTile } from './tiles';
import { DocTile } from './DocTile';
import { warmExplorer } from './DesktopExplorer';
import { draftTile, pinnedTile, recentTile } from './tiles';
import { UpdateChip } from './Updates';
import './desktop.css';

const SHELF_GAP = 20;
const TILE_WIDTH = 210;
/** However wide the window, one row stays one glance. */
const MAX_TILES = 5;

type TileSpec = BrowseTile;

/** One thing the shelf can show: the drafts, the recent files, the open projects. */
interface Source {
  id: string;
  label: string;
  tiles: TileSpec[];
  /** The shelf header's link into the complete library view. */
  more?: { label: string; description: string; run: () => void };
  /** A line of the source's own actions, under the previews. */
  aside?: ReactNode;
  /** What the row says when there is nothing in it. */
  empty?: string;
}

/**
 * The shared Living Canvas scene, with native file actions and a row of the person's own work.
 * Drafts and Recent appear while they have work; Projects stays discoverable before a folder is linked.
 *
 * It knows names and dates first. A file's drawing is read only once its tile is on screen, a
 * handful at a time, and never through anything that would count as opening it.
 */
export function DesktopHome() {
  const state = useDesktopState();
  const controller = useDesktopController();
  const rootRef = useRef<HTMLDivElement>(null);
  const shelfRef = useRef<HTMLDivElement>(null);
  const actionRef = useRef<HTMLButtonElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const mac = state.platform !== 'windows' && state.platform !== 'linux';
  const returning = hasWork(state);
  const hasDiagrams = state.recovery.length > 0 || state.recents.some((item) => item.kind === 'file') || state.projects.some((project) => project.files.length > 0);
  // What each diagram's connected sources last said, for the tiles' lines: asked again whenever Home
  // is shown with different work on it.
  useEffect(() => {
    if (!hasDiagrams) return;
    controller.refreshAwareness();
    // And closed diagrams whose sources changed since are looked at, so their tiles say what waits.
    controller.lookAtClosedSources();
  }, [controller, hasDiagrams, state.recovery, state.recents, state.doc.kind]);

  const setAddingProject = (open: boolean) => desktopStore.update({ explorerMode: open ? 'project' : null });
  // Reopening Browse (after a diagram closed and Home remounted) lands back where it was left.
  const browsing = useUiStore((state) => state.libraryBrowsing);
  const browse = browsing ? true : null;
  /** Opens the Library on a place: Home's "View all" for a row, a project, a search. */
  const setBrowse = (scope: BrowseScope | null) => {
    const ui = useUiStore.getState();
    if (scope === null) {
      ui.setLibraryBrowsing(false);
      return;
    }
    ui.setLibraryWorkspace({
      scope: typeof scope === 'object' ? { kind: 'project', id: scope.project, folder: scope.relPath || undefined } : { kind: scope === 'unsaved' ? 'drafts' : scope === 'recent' ? 'recent' : 'everything' },
      query: '',
      focused: 0,
      scrollTop: 0,
    });
    ui.setLibraryBrowsing(true);
  };
  // Something in Recently deleted: a way there, only while it holds something.
  const host = useLibraryHost();
  const [deletedCount, setDeletedCount] = useState(0);
  useEffect(() => {
    let live = true;
    void host?.deleted().then((items) => {
      if (live) setDeletedCount(items.length);
    });
    return () => {
      live = false;
    };
  }, [host, state.recovery]);
  const showDeleted = () => {
    const ui = useUiStore.getState();
    ui.setLibraryWorkspace({ scope: { kind: 'deleted' }, query: '', focused: 0, scrollTop: 0 });
    ui.setLibraryBrowsing(true);
  };
  // Browsing unmounts the shelf; coming back is a new one to measure and observe.
  const capacity = useCapacity(shelfRef, TILE_WIDTH, browse !== null || !state.listed);

  const snapshot = useSyncExternalStore((listener) => host?.subscribe(listener) ?? (() => {}), () => host?.snapshot() ?? null);
  const sources = sourcesFor(state, controller, snapshot, {
    showAll: (scope) => setBrowse(scope),
  });

  // Every slot is a real preview. The library link lives in each row's header, so a stack of sheets
  // never competes with the person's drawings or takes their last preview's place.
  const room = Math.max(1, capacity);

  // The projects in the row are listed (names and dates) so their stacks can be drawn; the rest wait.
  const rowProjects = (sources.find((source) => source.id === 'projects')?.tiles ?? []).slice(0, room).map((tile) => tile.entryKey.slice('projects:'.length)).join('|');
  useEffect(() => {
    if (rowProjects) void controller.scanProjects(rowProjects.split('|'));
  }, [controller, rowProjects]);

  // Enter on an otherwise unfocused page starts drawing; ⌘F finds a diagram in everything.
  useEffect(() => {
    if (browse) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (hasDiagrams && event.key === 'f' && (mac ? event.metaKey : event.ctrlKey) && !document.querySelector('[role="dialog"]')) {
        event.preventDefault();
        setBrowse('all');
        requestAnimationFrame(() => document.querySelector<HTMLInputElement>('.dc-ws-search input')?.focus());
        return;
      }
      if (event.key !== 'Enter' || event.repeat || event.defaultPrevented || isImeKeyEvent(event)) return;
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      if (event.target !== document.body && event.target !== document.documentElement) return;
      if (document.querySelector('[role="dialog"]')) return;
      event.preventDefault();
      void controller.newQuickDraft();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [controller, browse, mac, hasDiagrams]);

  const rows = () => [...(rootRef.current?.querySelectorAll<HTMLElement>('.dc-desk-row') ?? [])];
  const focusRow = (row: HTMLElement | undefined) => (row?.querySelector<HTMLButtonElement>('.dc-starter') ?? row?.querySelector<HTMLButtonElement>('button'))?.focus();
  /** ←/→ walk a row; ↑/↓ go between the rows, and ↑ from the first is Quick Draft. */
  const onTileKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    const all = rows();
    const row = all.findIndex((candidate) => candidate.contains(event.currentTarget));
    const tiles = [...(all[row]?.querySelectorAll<HTMLButtonElement>('.dc-starter') ?? [])];
    const at = tiles.indexOf(event.currentTarget);
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      const next = tiles[at + (event.key === 'ArrowRight' ? 1 : -1)];
      if (!next) return;
      event.preventDefault();
      next.focus();
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      const to = all[row + (event.key === 'ArrowDown' ? 1 : -1)];
      if (to) focusRow(to);
      else if (event.key === 'ArrowUp') actionRef.current?.focus();
    }
  };

  // The library's search (⌘K / Ctrl+K), on Home and in Browse alike.
  useSearchShortcut();
  const search = (
    <UniversalSearch
      commands={[
        { id: 'quick-draft', title: 'New Quick Draft', keywords: 'new canvas diagram blank', run: () => void controller.newQuickDraft() },
        { id: 'example', title: 'Try an example', keywords: 'starter sample', run: () => void controller.newQuickDraft('example') },
        { id: 'open', title: 'Open file…', keywords: 'import', run: () => void controller.openFile() },
        { id: 'agent', title: 'Connect an agent…', keywords: 'mcp claude codex', run: () => desktopStore.update({ settingsOpen: true, settingsCategory: 'agents' }) },
      ]}
      onOpenProject={(project) => setBrowse({ project, relPath: '' })}
    />
  );

  if (browse) {
    return (
      <div className="dc-desk" ref={rootRef} data-browsing="">
        <div className="dc-desk-canvas" aria-hidden="true" />
        <UpdateChip placement="home" />
        <DeskLibrary state={state} controller={controller} onClose={() => setBrowse(null)} onAddProject={() => setAddingProject(true)} />
        {search}
      </div>
    );
  }

  return (
    <div
      className="dc-desk"
      ref={rootRef}
      data-mode={!state.listed ? 'pending' : returning ? 'returning' : 'first'}
    >
      <div className="dc-desk-canvas" aria-hidden="true" />
      <header className="dc-desk-top">
        <LibraryBrand />
        <div className="dc-desk-top-actions">
          <UpdateChip placement="home" />
          {hasDiagrams && <Button variant="quiet" icon="search" title={`Search the library (${chord(mac, 'K')})`} aria-label="Search the library" onClick={() => useUiStore.getState().setUniversalSearchOpen(true)} />}
        </div>
      </header>

      {/* Once after a new major version (`MajorWelcome.tsx`). */}
      <div className="dc-desk-notice">
        <DesktopMajorWelcome source={controller as Parameters<typeof DesktopMajorWelcome>[0]['source']} />
      </div>

      <main className="dc-desk-stage">
        {/* Nothing is drawn until Home knows whether this is a first run: then the right hero arrives once. */}
        {state.listed && (
          <>
            <LivingCanvas
              start={
                <button
                  ref={actionRef}
                  type="button"
                  className="dc-living-primary"
                  aria-label="New Quick Draft"
                  aria-describedby="dc-desk-action-hint"
                  aria-keyshortcuts={mac ? 'Meta+N' : 'Control+N'}
                  onClick={() => void controller.newQuickDraft()}
                  onKeyDown={(event) => {
                    if (event.key !== 'ArrowDown') return;
                    event.preventDefault();
                    focusRow(rows()[0]);
                  }}
                >
                  <Icon name="plus" size={16} />
                  <span className="dc-living-primary-text">
                    <span className="dc-living-primary-name">Quick Draft</span>
                    <span className="dc-living-primary-hint" id="dc-desk-action-hint">
                      No title needed. Just begin.
                    </span>
                  </span>
                  <kbd aria-hidden="true">{chord(mac, 'N')}</kbd>
                </button>
              }
              example={<Button variant="quiet" icon="flow" onClick={() => void controller.newQuickDraft('example')}>Try an example</Button>}
              open={<Button variant="quiet" icon="upload" onPointerEnter={warmExplorer} onFocus={warmExplorer} onClick={() => void controller.openFile()}>Open file…</Button>}
              companion={
                <Button variant="quiet" icon="agent" onClick={() => desktopStore.update({ settingsOpen: true, settingsCategory: 'agents' })}>
                  Connect an agent…
                </Button>
              }
            />

            {/* Continue working and Projects together, no tabs: the work first, pinned on top. */}
            <div className="dc-desk-shelf" ref={shelfRef}>
              {sources.map((source) => {
                const shown = source.tiles.slice(0, room);
                const empty = source.tiles.length === 0 ? source.empty : undefined;
                return (
                  <div key={source.id} className="dc-desk-ledger" role="group" aria-labelledby={`dc-desk-${source.id}`}>
                    <header className="dc-desk-shelf-head">
                      <h2 id={`dc-desk-${source.id}`} className="dc-desk-shelf-title">{source.label}</h2>
                      <div className="dc-desk-shelf-actions">
                        {source.id === 'projects' && source.tiles.length > 0 && (
                          <Button variant="quiet" icon="plus" className="dc-desk-project-add" onPointerEnter={warmExplorer} onFocus={warmExplorer} onClick={() => setAddingProject(true)}>Add project…</Button>
                        )}
                        {source.more && source.tiles.length > 0 && (
                          <button type="button" className="dc-desk-view-all" aria-label={source.more.label} title={source.more.description} onClick={source.more.run}>
                            View all <span>{source.tiles.length}</span><Icon name="forward" size={13} />
                          </button>
                        )}
                      </div>
                    </header>
                    <div
                      className="dc-desk-row"
                      ref={source.id === sources[0]?.id ? rowRef : undefined}
                      data-source={source.id}
                      style={{ '--shelf-columns': capacity } as CSSProperties}
                    >
                      {shown.map((tile, i) => (
                        <DocTile key={`${source.id}:${tile.entryKey}`} {...tile} shelf index={i} onKeyDown={onTileKey} />
                      ))}
                      {empty && (
                        <div className={source.id === 'projects' ? 'dc-desk-project-welcome' : 'dc-desk-empty'} key={`${source.id}:empty`}>
                          {source.id === 'projects' ? (
                            <>
                              <span className="dc-desk-project-art" aria-hidden="true"><Icon name="folder" size={56} /></span>
                              <div><h3>A home for related ideas.</h3><p>{empty}</p></div>
                              <Button variant="quiet" icon="plus" className="dc-desk-project-add" onPointerEnter={warmExplorer} onFocus={warmExplorer} onKeyDown={onTileKey} onClick={() => setAddingProject(true)}>Add project…</Button>
                            </>
                          ) : empty}
                        </div>
                      )}
                    </div>
                    {source.aside && source.tiles.length > 0 && <div className="dc-desk-aside">{source.aside}</div>}
                  </div>
                );
              })}
            </div>
          </>
        )}
        {deletedCount > 0 && (
          <button type="button" className="dc-desk-view-all dc-desk-deleted" onClick={showDeleted}>
            Recently deleted <span>{deletedCount}</span>
            <Icon name="forward" size={13} />
          </button>
        )}
      </main>
      {search}
    </div>
  );
}

/** There is something to come back to: a draft, a file opened before, a project. */
function hasWork(state: DesktopState): boolean {
  return state.recovery.length > 0 || state.projects.length > 0 || state.recents.some((item) => item.kind === 'file');
}

function useCapacity(shelfRef: RefObject<HTMLElement | null>, minimumWidth: number, away: boolean): number {
  const [capacity, setCapacity] = useState(MAX_TILES);
  useLayoutEffect(() => {
    const shelf = shelfRef.current;
    if (away || !shelf || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const fit = Math.floor((shelf.clientWidth + SHELF_GAP) / (minimumWidth + SHELF_GAP));
      setCapacity(Math.max(1, Math.min(MAX_TILES, fit)));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(shelf);
    return () => observer.disconnect();
  }, [shelfRef, minimumWidth, away]);
  return capacity;
}

/** A shortcut the way the platform writes one: ⇧⌘N on a Mac, Ctrl+Shift+N elsewhere. */
function chord(mac: boolean, key: string, shift = false): string {
  if (mac) return `${shift ? '⇧' : ''}⌘${key}`;
  return `Ctrl+${shift ? 'Shift+' : ''}${key}`;
}

/**
 * What Home shows, together and in this order: Continue working (pinned diagrams first, then the
 * drafts and files opened lately, newest first) and Projects. Continue working appears only while
 * it holds something; Projects stays, inviting a first one when there is none.
 */
function sourcesFor(
  state: DesktopState,
  controller: DesktopController,
  snapshot: LibrarySnapshot | null,
  { showAll }: { showAll: (scope: BrowseScope) => void },
): Source[] {
  const sources: Source[] = [];
  const entries = snapshot?.entries ?? [];
  const draftEntry = new Map(entries.filter((entry) => entry.draft).map((entry) => [entry.draft!, entry]));
  const live = (entry: LibraryEntry) => entry.available && entry.meta.archived === undefined && entry.meta.deleted === undefined;
  const projectName = (root: string) => state.projects.find((project) => project.info.handle === root)?.info.name;
  const folioOf = (root: string) => snapshot?.projects.find((project) => project.id === root)?.folio;

  // Drafts by what the library calls them; pinned ones keep their pin's order.
  const drafts = state.recovery.map((entry) => {
    const known = draftEntry.get(entry.id);
    return { tile: draftTile(entry, controller, known ? titleOf(known) : undefined), pinned: known && live(known) ? known.meta.pinned : undefined };
  });
  const recent = state.recents.filter((item) => item.kind === 'file').map((item) => ({ tile: recentTile(item, controller), pinned: undefined as number | undefined }));
  // A pinned diagram in a project is on Home though it was not opened lately; a recent file that is
  // the same file is shown once, as the pinned one.
  const pinnedFiles = entries.filter((entry) => entry.origin === 'file' && entry.meta.pinned !== undefined && live(entry));
  const pinnedPaths = new Set(
    pinnedFiles.map((entry) => `${state.projects.find((project) => project.info.handle === entry.root)?.info.displayPath ?? ''}/${entry.relPath ?? ''}`),
  );
  const pinned = pinnedFiles.map((entry) => ({ tile: pinnedTile(entry, titleOf(entry), projectName(entry.root), controller), pinned: entry.meta.pinned }));
  const work = [...pinned, ...drafts, ...recent.filter((item) => !pinnedPaths.has(item.tile.file && 'displayPath' in item.tile.file ? item.tile.file.displayPath : ''))].sort(
    (a, b) => (b.pinned ?? -1) - (a.pinned ?? -1) || (b.tile.when ?? 0) - (a.tile.when ?? 0),
  );

  if (work.length > 0) {
    sources.push({
      id: 'work',
      label: 'Continue working',
      tiles: work.map((item) => item.tile),
      more: { label: `All ${work.length}`, description: 'Everything in the Library', run: () => showAll('all') },
      ...(recent.length > 0
        ? {
            aside: (
              <Button variant="quiet" className="dc-desk-aside-action" onClick={() => void controller.clearRecents()}>
                Clear recent
              </Button>
            ),
          }
        : {}),
    });
  }

  sources.push({
    id: 'projects',
    label: 'Projects',
    empty: 'Link a folder to keep diagrams together as a project.',
    // Pinned projects first; each covered by its chosen cover, else where it starts, else its newest.
    tiles: [...state.projects]
      .sort((a, b) => Number(folioOf(b.info.handle)?.pinned === true) - Number(folioOf(a.info.handle)?.pinned === true))
      .map((project) => {
        const folio = folioOf(project.info.handle);
        const chosen = entries.find((entry) => entry.id === folio?.cover && entry.available) ?? entries.find((entry) => entry.id === folio?.entry && entry.available);
        return projectCard(project, () => showAll({ project: project.info.handle, relPath: '' }), controller, chosen?.relPath);
      }),
    more: {
      label: `All ${state.projects.length}`,
      description: `Every project, and every diagram in them`,
      run: () => showAll('all'),
    },
  });

  return sources;
}


/** A project in Home's row: a stack of its diagrams, the newest drawn on top; it opens in the browse view. */
function projectCard(project: ProjectState, open: () => void, controller: DesktopController, coverPath?: string): TileSpec {
  const { info } = project;
  const latest = project.files.reduce<ProjectFile | null>((best, file) => (!best || file.mtimeMs > best.mtimeMs ? file : best), null);
  // The folio's cover when it is listed; else the newest drawing, as before.
  const newest = project.files.find((file) => file.relPath === coverPath) ?? latest;
  const meta =
    project.status === 'missing'
      ? 'Not found'
      : project.status !== 'ready'
        ? ' '
        : latest
          ? `${project.files.length} ${project.files.length === 1 ? 'diagram' : 'diagrams'} · ${relativeTime(latest.mtimeMs)}`
          : 'No diagrams yet';
  return {
    entryKey: `projects:${info.handle}`,
    kind: 'project',
    stack: project.files.length,
    missing: project.status === 'missing',
    name: info.name,
    meta,
    label: `Show the ${info.name} project`,
    description: project.status === 'missing' ? `${info.displayPath} isn’t there right now` : info.displayPath,
    haystack: info.name.toLowerCase(),
    ...(newest
      ? {
          thumbnail: {
            key: `project:${info.handle}:${newest.relPath}:${newest.mtimeMs}:${newest.size}`,
            load: () => controller.peek({ kind: 'project', project: info.handle, relPath: newest.relPath }),
            place: { root: info.handle, relPath: newest.relPath },
          },
        }
      : {}),
    onOpen: open,
  };
}
