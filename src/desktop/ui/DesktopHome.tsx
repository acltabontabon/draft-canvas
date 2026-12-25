import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { namedKey } from '../../commands/chords';
import { isImeKeyEvent } from '../../lib/isEditableTarget';
import { relativeTime } from '../../lib/relativeTime';
import { Button } from '../../ui/common/Button';
import { UniversalSearch } from '../../ui/Library/search/UniversalSearch';
import { aboutSearchCommands } from '../../ui/Library/search/aboutCommands';
import { useSearchShortcut } from '../../ui/Library/search/useSearchShortcut';
import { useUiStore } from '../../store/uiStore';
import { useLibraryHost } from '../../host/library';
import type { LibraryEntry, LibrarySnapshot } from '../../library/types';
import { titleOf } from '../../ui/Library/workspace/model';
import { Icon } from '../../ui/common/Icon';
import { LibraryBrand } from '../../ui/Library/LibraryBrand';
import { DesktopMajorWelcome } from '../../ui/Library/MajorWelcome';
import { LivingCanvas } from '../../ui/Library/LivingCanvas';
import { todaysThought } from '../../ui/Library/headline/rotation';
import type { ProjectFile } from '../api';
import { projectFilePath } from '../paths';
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
 * The shared Living Canvas scene, with native file actions, and beneath it one shelf of the
 * person's own work: the diagrams to come back to and the projects, each group only as wide as
 * what is in it, centred together (`homeFit.ts` says how many the window holds). Before there is
 * any, the scene has the page to itself. Everything else (all of it, adding a project, what was
 * deleted) is the Library's, one press away in the header.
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
  // Today's headline, asked for once as Home is entered and kept while it is on screen: it changes
  // between visits on different days, never under someone's eyes.
  const [thought] = useState(todaysThought);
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
  // Sized for what `curate` can show (the work and at most one blank page), never for every blank
  // draft: those would take room from projects and then not be drawn.
  const showable = useMemo(() => curate(shelf.work, Infinity).length, [shelf.work]);
  const fit = useHomeFit(rootRef, topRef, noticeRef, showable, shelf.projects.length, thought.lines.length, browse !== null || !state.listed);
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
      if (hasDiagrams && namedKey(event).toLowerCase() === 'f' && (mac ? event.metaKey : event.ctrlKey) && !document.querySelector('[role="dialog"]')) {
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

  const tiles = () => [...(rootRef.current?.querySelectorAll<HTMLButtonElement>('.dc-desk-shelf .dc-starter') ?? [])];
  /** ←/→ walk the shelf, diagrams and then projects; ↑ is Quick Draft. */
  const onTileKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    const all = tiles();
    const at = all.indexOf(event.currentTarget);
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      all[at + (event.key === 'ArrowRight' ? 1 : -1)]?.focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      actionRef.current?.focus();
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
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
        { id: 'library', title: 'Open the Library', keywords: 'all diagrams projects browse view', run: () => setBrowse('all') },
        { id: 'add-project', title: 'Add project…', keywords: 'folder link', run: () => setAddingProject(true) },
        ...(shelf.recents > 0 ? [{ id: 'clear-recent', title: 'Clear recent', keywords: 'forget files opened lately', run: () => void controller.clearRecents() }] : []),
        ...aboutSearchCommands(),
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
      data-scrolls={fit.scrolls ? '' : undefined}
      style={{ '--sheet': `${fit.sheet}px`, '--tile': `${fit.tile}px`, '--air': `${fit.air}px` } as CSSProperties}
    >
      <div className="dc-desk-canvas" aria-hidden="true" />
      <header className="dc-desk-top" ref={topRef}>
        <LibraryBrand />
        <div className="dc-desk-top-actions">
          <UpdateChip placement="home" />
          {/* The one way to everything kept: all diagrams, projects (and adding one), what was deleted. */}
          <Button variant="quiet" icon="layers" className="dc-desk-library" title={`Everything you keep (${chord(mac, 'F')} to find)`} onClick={() => setBrowse('all')}>
            Library
          </Button>
          {hasDiagrams && <Button variant="quiet" icon="search" title={`Search the library (${chord(mac, 'K')})`} aria-label="Search the library" onClick={() => useUiStore.getState().setUniversalSearchOpen(true)} />}
        </div>
      </header>

      {/* Once after a new major version (`MajorWelcome.tsx`). */}
      <div className="dc-desk-notice" ref={noticeRef}>
        <DesktopMajorWelcome source={controller as Parameters<typeof DesktopMajorWelcome>[0]['source']} />
      </div>

      <main className="dc-desk-stage" data-layout={fit.layout}>
        {/* Nothing is drawn until Home knows whether this is a first run: then the right hero arrives once. */}
        {state.listed && (
          <>
            <LivingCanvas
              thought={thought}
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
                    tiles()[0]?.focus();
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

            {/* The shelf: what was left on the desk. Each group is as wide as what is in it, and the
                two are centred as one; with nothing to come back to there is no shelf at all. */}
            {fit.layout === 'shelf' && (
              <div className="dc-desk-shelf">
                {work.length > 0 && (
                  <Group id="work" label="Continue working">
                    {work.map((tile, i) => (
                      <DocTile key={`work:${tile.entryKey}`} {...tile} shelf index={i} onKeyDown={onTileKey} />
                    ))}
                  </Group>
                )}
                {work.length > 0 && projects.length > 0 && <span className="dc-desk-shelf-rule" aria-hidden="true" />}
                {projects.length > 0 && (
                  <Group id="projects" label="Projects">
                    {projects.map((tile, i) => (
                      <DocTile key={`projects:${tile.entryKey}`} {...tile} shelf index={work.length + i} onKeyDown={onTileKey} />
                    ))}
                  </Group>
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

/** One group on the shelf: a small label over the tiles it names, as wide as they are. */
function Group({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="dc-desk-ledger" data-source={id} role="group" aria-labelledby={`dc-desk-${id}`}>
      <h2 id={`dc-desk-${id}`} className="dc-desk-shelf-title">{label}</h2>
      <div className="dc-desk-row" data-source={id}>{children}</div>
    </div>
  );
}

/** There is something to come back to: a draft, a file opened before, a project. */
function hasWork(state: DesktopState): boolean {
  return state.recovery.length > 0 || state.projects.length > 0 || state.recents.some((item) => item.kind === 'file');
}

/**
 * How much of Home this window holds, kept up to date as it is resized, zoomed or given a notice.
 * It measures the room under Home's own header, and how many lines the headline takes in this
 * machine's type, and hands both to the pure `fitHome`; the answer is worked out before anything
 * is painted, so the page is never seen being fitted.
 */
function useHomeFit(
  rootRef: RefObject<HTMLElement | null>,
  topRef: RefObject<HTMLElement | null>,
  noticeRef: RefObject<HTMLElement | null>,
  work: number,
  projects: number,
  lines: number,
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
  // The headline was composed for `lines` lines, but type is the machine's: where its serif runs
  // wider (no Iowan, no Palatino) a line can wrap. So the lines it really takes are counted once it
  // is laid out, and the fit is given that. The count only ever goes up for one window width: a
  // smaller hero might fit the line again, and going back would only wrap it again.
  const [taken, setTaken] = useState({ width: room.width, lines });
  const held = taken.width === room.width ? Math.max(lines, taken.lines) : lines;
  const fit = useMemo(() => fitHome({ ...room, work, projects, lines: held }), [room, work, projects, held]);
  useLayoutEffect(() => {
    const headline = rootRef.current?.querySelector<HTMLElement>('.dc-headline');
    if (away || !headline) return;
    const line = parseFloat(getComputedStyle(headline).lineHeight);
    if (!(line > 0)) return;
    const counted = Math.min(4, Math.round(headline.offsetHeight / line));
    if (counted > held) setTaken({ width: room.width, lines: counted });
  }, [rootRef, away, room.width, held, fit]);
  return fit;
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
    pinnedFiles.map((entry) => projectFilePath(state.projects.find((project) => project.info.handle === entry.root)?.info.displayPath ?? '', entry.relPath ?? '')),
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
