import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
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
import { Menu } from '../../ui/Library/workspace/Menu';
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
import { curate, type Candidate } from './curate';
import { fitHome, type HomeFit } from './homeFit';
import './desktop.css';

type TileSpec = BrowseTile;

/** What Home draws from: the diagrams to come back to (curated for the room there is) and the projects. */
interface Shelf {
  work: Candidate<TileSpec>[];
  /** How many of the work are files opened lately, which is what "Clear recent" forgets. */
  recents: number;
  projects: TileSpec[];
}

/**
 * The shared Living Canvas scene, with native file actions and a glance at the person's own work.
 * The work to come back to and the projects sit side by side beneath it, as much of each as the
 * window has room for (`homeFit.ts`), so Home is one view and "View all" is the way to the rest.
 * Before there is any, the scene has the page to itself.
 *
 * It knows names and dates first. A file's drawing is read only once its tile is on screen, a
 * handful at a time, and never through anything that would count as opening it.
 */
export function DesktopHome() {
  const state = useDesktopState();
  const controller = useDesktopController();
  const rootRef = useRef<HTMLDivElement>(null);
  const topRef = useRef<HTMLElement>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  const actionRef = useRef<HTMLButtonElement>(null);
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

  const host = useLibraryHost();
  const snapshot = useSyncExternalStore((listener) => host?.subscribe(listener) ?? (() => {}), () => host?.snapshot() ?? null);
  const shelf = useMemo(() => shelfFor(state, controller, snapshot, (scope) => setBrowse(scope)), [state, controller, snapshot]);

  // How much of Home the window holds. Browsing unmounts the stage; coming back measures it again.
  const fit = useHomeFit(rootRef, topRef, noticeRef, shelf.work.length, shelf.projects.length, browse !== null || !state.listed);
  const work = curate(shelf.work, fit.workCount);
  const projects = shelf.projects.slice(0, fit.projectCount);

  // The projects in the row are listed (names and dates) so their stacks can be drawn; the rest wait.
  const rowProjects = projects.map((tile) => tile.entryKey.slice('projects:'.length)).join('|');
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
  const focusRow = (row: HTMLElement | undefined, last = false) => {
    const tiles = [...(row?.querySelectorAll<HTMLButtonElement>('.dc-starter') ?? [])];
    (last ? tiles.at(-1) : tiles[0] ?? row?.querySelector<HTMLButtonElement>('button'))?.focus();
  };
  /**
   * ←/→ walk a row, and carry on into the next shelf where it sits beside this one; ↑/↓ go between
   * shelves that are stacked, and ↑ from the first is Quick Draft.
   */
  const onTileKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    const all = rows();
    const row = all.findIndex((candidate) => candidate.contains(event.currentTarget));
    const tiles = [...(all[row]?.querySelectorAll<HTMLButtonElement>('.dc-starter') ?? [])];
    const at = tiles.indexOf(event.currentTarget);
    const beside = fit.layout === 'split';
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      const forward = event.key === 'ArrowRight';
      const next = tiles[at + (forward ? 1 : -1)];
      event.preventDefault();
      if (next) next.focus();
      else if (beside) focusRow(all[row + (forward ? 1 : -1)], !forward);
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      const down = event.key === 'ArrowDown';
      if (!beside && all[row + (down ? 1 : -1)]) focusRow(all[row + (down ? 1 : -1)]);
      else if (!down) actionRef.current?.focus();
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

  const addProject = (
    <Button variant="quiet" icon="plus" className="dc-desk-project-add" onPointerEnter={warmExplorer} onFocus={warmExplorer} onKeyDown={onTileKey} onClick={() => setAddingProject(true)}>
      Add project…
    </Button>
  );

  return (
    <div
      className="dc-desk"
      ref={rootRef}
      data-mode={!state.listed ? 'pending' : returning ? 'returning' : 'first'}
      data-scrolls={fit.scrolls ? '' : undefined}
      style={
        {
          '--sheet': `${fit.sheet}px`,
          '--tile': `${fit.tile}px`,
          '--card': `${fit.card}px`,
          '--air': `${fit.air}px`,
          '--column': `${fit.column}px`,
        } as CSSProperties
      }
    >
      <div className="dc-desk-canvas" aria-hidden="true" />
      <header className="dc-desk-top" ref={topRef}>
        <LibraryBrand />
        <div className="dc-desk-top-actions">
          <UpdateChip placement="home" />
          {hasDiagrams && <Button variant="quiet" icon="search" title={`Search the library (${chord(mac, 'K')})`} aria-label="Search the library" onClick={() => useUiStore.getState().setUniversalSearchOpen(true)} />}
        </div>
      </header>

      {/* Once after a new major version (`MajorWelcome.tsx`). */}
      <div className="dc-desk-notice" ref={noticeRef}>
        <DesktopMajorWelcome source={controller as Parameters<typeof DesktopMajorWelcome>[0]['source']} />
      </div>

      <main className="dc-desk-stage" data-layout={fit.layout} data-shelves={[work.length > 0 ? 'work' : '', projects.length > 0 ? 'projects' : ''].filter(Boolean).join(' ') || undefined}>
        {/* Nothing is drawn until Home knows whether this is a first run: then the right hero arrives once. */}
        {state.listed && (
          <>
            <LivingCanvas
              scale={fit.hero}
              eyebrow={fit.eyebrow}
              subtitle={fit.subtitle}
              note={fit.note}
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
                    const first = rows()[0];
                    if (first) focusRow(first);
                    else rootRef.current?.querySelector<HTMLButtonElement>('.dc-desk-bare button')?.focus();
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

            {fit.layout === 'bare' ? (
              <div className="dc-desk-bare" role="group" aria-label="Projects">
                <p>Ideas belong together.</p>
                {addProject}
              </div>
            ) : (
              <div className="dc-desk-shelf">
                {work.length > 0 && (
                  <Ledger
                    id="work"
                    label="Continue working"
                    viewAll={{ label: 'View all diagrams', run: () => setBrowse('all') }}
                    menu={shelf.recents > 0 ? { label: 'More for recent work', items: [{ label: 'Clear recent', run: () => void controller.clearRecents() }] } : undefined}
                  >
                    <div className="dc-desk-row" data-source="work" style={{ '--shelf-columns': fit.workCount } as CSSProperties}>
                      {work.map((tile, i) => (
                        <DocTile key={`work:${tile.entryKey}`} {...tile} shelf index={i} onKeyDown={onTileKey} />
                      ))}
                    </div>
                  </Ledger>
                )}
                {(projects.length > 0 || work.length > 0) && (
                  <Ledger
                    id="projects"
                    label="Projects"
                    action={projects.length > 0 ? addProject : undefined}
                    viewAll={projects.length > 0 ? { label: 'View all projects', run: () => setBrowse('all') } : undefined}
                  >
                    {projects.length > 0 ? (
                      <div className="dc-desk-row" data-source="projects" style={{ '--shelf-columns': fit.projectCount } as CSSProperties}>
                        {projects.map((tile, i) => (
                          <DocTile key={`projects:${tile.entryKey}`} {...tile} shelf index={i} onKeyDown={onTileKey} />
                        ))}
                      </div>
                    ) : (
                      <div className="dc-desk-invite">
                        <span className="dc-desk-invite-art" aria-hidden="true" />
                        <p>Ideas belong together.</p>
                        {addProject}
                      </div>
                    )}
                  </Ledger>
                )}
              </div>
            )}
          </>
        )}
      </main>
      {search}
    </div>
  );
}

/** One shelf of Home: a quiet heading with what can be done to the shelf, and its row beneath. */
function Ledger({ id, label, viewAll, action, menu, children }: {
  id: string;
  label: string;
  viewAll?: { label: string; run: () => void };
  action?: ReactNode;
  /** What can be done to the shelf itself, kept out of sight until asked for. */
  menu?: { label: string; items: { label: string; run: () => void }[] };
  children: ReactNode;
}) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  return (
    <div className="dc-desk-ledger" data-source={id} role="group" aria-labelledby={`dc-desk-${id}`}>
      <header className="dc-desk-shelf-head">
        <h2 id={`dc-desk-${id}`} className="dc-desk-shelf-title">{label}</h2>
        <div className="dc-desk-shelf-actions">
          {action}
          {viewAll && (
            <button type="button" className="dc-desk-view-all" aria-label={viewAll.label} onClick={viewAll.run}>
              View all <Icon name="forward" size={13} />
            </button>
          )}
          {menu && (
            <button
              type="button"
              className="dc-desk-more"
              aria-label={menu.label}
              aria-haspopup="menu"
              aria-expanded={at !== null}
              onClick={(event) => {
                const box = event.currentTarget.getBoundingClientRect();
                setAt({ x: box.right - 200, y: box.bottom + 6 });
              }}
            >
              <Icon name="more" size={15} />
            </button>
          )}
        </div>
      </header>
      {children}
      {menu && at && <Menu at={at} items={menu.items} label={menu.label} onClose={() => setAt(null)} />}
    </div>
  );
}

/** There is something to come back to: a draft, a file opened before, a project. */
function hasWork(state: DesktopState): boolean {
  return state.recovery.length > 0 || state.projects.length > 0 || state.recents.some((item) => item.kind === 'file');
}

/**
 * How much of Home this window holds, kept up to date as it is resized, zoomed or given a notice.
 * It measures the room under Home's own header and hands it to the pure `fitHome`; the first
 * answer is worked out before anything is painted, so the page is never seen being fitted.
 */
function useHomeFit(
  rootRef: RefObject<HTMLElement | null>,
  topRef: RefObject<HTMLElement | null>,
  noticeRef: RefObject<HTMLElement | null>,
  work: number,
  projects: number,
  away: boolean,
): HomeFit {
  const [room, setRoom] = useState({ width: 1280, height: 664 });
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (away || !root || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const header = (topRef.current?.offsetHeight ?? 0) + (noticeRef.current?.offsetHeight ?? 0);
      setRoom((was) => {
        const next = { width: root.clientWidth, height: root.clientHeight - header };
        return was.width === next.width && was.height === next.height ? was : next;
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    // A notice arriving or leaving changes the room without changing the window.
    if (noticeRef.current) observer.observe(noticeRef.current);
    return () => observer.disconnect();
  }, [rootRef, topRef, noticeRef, away]);
  return useMemo(() => fitHome({ ...room, work, projects }), [room, work, projects]);
}

/** A shortcut the way the platform writes one: ⇧⌘N on a Mac, Ctrl+Shift+N elsewhere. */
function chord(mac: boolean, key: string, shift = false): string {
  if (mac) return `${shift ? '⇧' : ''}⌘${key}`;
  return `Ctrl+${shift ? 'Shift+' : ''}${key}`;
}

/**
 * What Home draws from: the diagrams to come back to (pinned first, then drafts and files by when
 * they were last touched; a draft nothing is drawn on goes behind the rest, `curate.ts`) and the
 * projects (pinned first, each covered by its chosen cover, else where it starts, else its newest).
 * Nothing is removed from either: Home only chooses how much of them to show.
 */
function shelfFor(
  state: DesktopState,
  controller: DesktopController,
  snapshot: LibrarySnapshot | null,
  showAll: (scope: BrowseScope) => void,
): Shelf {
  const entries = snapshot?.entries ?? [];
  const draftEntry = new Map(entries.filter((entry) => entry.draft).map((entry) => [entry.draft!, entry]));
  const live = (entry: LibraryEntry) => entry.available && entry.meta.archived === undefined && entry.meta.deleted === undefined;
  const projectName = (root: string) => state.projects.find((project) => project.info.handle === root)?.info.name;
  const folioOf = (root: string) => snapshot?.projects.find((project) => project.id === root)?.folio;

  // Drafts by what the library calls them; pinned ones keep their pin's order.
  const drafts = state.recovery.map((entry) => {
    const known = draftEntry.get(entry.id);
    const tile = draftTile(entry, controller, known ? titleOf(known) : undefined);
    return { item: tile, pinned: known && live(known) ? known.meta.pinned : undefined, when: tile.when ?? 0, untouched: known?.shape !== undefined && known.shape.nodes.length === 0 };
  });
  const recent = state.recents.filter((item) => item.kind === 'file').map((item) => {
    const tile = recentTile(item, controller);
    return { item: tile, pinned: undefined as number | undefined, when: tile.when ?? 0, untouched: false };
  });
  // A pinned diagram in a project is on Home though it was not opened lately; a recent file that is
  // the same file is shown once, as the pinned one.
  const pinnedFiles = entries.filter((entry) => entry.origin === 'file' && entry.meta.pinned !== undefined && live(entry));
  const pinnedPaths = new Set(
    pinnedFiles.map((entry) => `${state.projects.find((project) => project.info.handle === entry.root)?.info.displayPath ?? ''}/${entry.relPath ?? ''}`),
  );
  const pinned = pinnedFiles.map((entry) => {
    const tile = pinnedTile(entry, titleOf(entry), projectName(entry.root), controller);
    return { item: tile, pinned: entry.meta.pinned, when: tile.when ?? 0, untouched: false };
  });
  const kept = recent.filter((item) => !pinnedPaths.has(item.item.file && 'displayPath' in item.item.file ? item.item.file.displayPath : ''));

  return {
    work: [...pinned, ...drafts, ...kept],
    recents: kept.length,
    projects: [...state.projects]
      .sort((a, b) => Number(folioOf(b.info.handle)?.pinned === true) - Number(folioOf(a.info.handle)?.pinned === true))
      .map((project) => {
        const folio = folioOf(project.info.handle);
        const chosen = entries.find((entry) => entry.id === folio?.cover && entry.available) ?? entries.find((entry) => entry.id === folio?.entry && entry.available);
        return projectCard(project, () => showAll({ project: project.info.handle, relPath: '' }), controller, chosen?.relPath);
      }),
  };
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
