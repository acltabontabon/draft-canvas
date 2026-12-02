import { useEffect, useId, useMemo, useRef, useState, type DragEvent } from 'react';
import type { Awareness } from '../../living/contract';
import { awarenessWords } from '../../living/review';
import { reviewWhenRead } from '../../store/living/review';
import { readSecureProjectFile } from '../../export/secureProject';
import { IMPORT_ACCEPT, routeImportFile, unsupportedNotice } from '../../import/route';
import type { DraftSummary } from '../../document/types';
import type { NormalizeResult } from '../../document/validate';
import { isEditableTarget, isImeKeyEvent } from '../../lib/isEditableTarget';
import { useUiStore } from '../../store/uiStore';
import type { DocumentSession } from '../../store/useDocumentSession';
import { Button } from '../common/Button';
import { Icon } from '../common/Icon';
import { Modal } from '../common/LazyModal';
import { notifyLoadFailure } from '../common/notifyLoadFailure';
import { FirstRunHome } from './FirstRunHome';
import { relativeTime } from '../../lib/relativeTime';
import { DeleteDialog, RenameDialog } from './DiagramDialogs';
import { DiagramPreview } from './DiagramPreview';
import { GalleryHeading } from './GalleryHeading';
import { LibraryBrand } from './LibraryBrand';
import { LocalNote } from './LocalNote';
import { backUpLibrary, looksLikeBackup, restoreLibrary } from './backupActions';
import { importRepairsNotice } from '../common/importRepairs';
import { MoveToProjectMenu } from './MoveToProjectMenu';
import { MovedHouseNotice } from './MovedHouseNotice';
import { PreviewIntro } from './PreviewIntro';
import { WebMajorWelcome } from './MajorWelcome';
import { PREVIEW } from '../../product';
import { hostKind } from '../../host/hostInfo';
import { worthBackingUp } from '../../storage/backupStatus';
import { offersHandoff } from '../../storage/handoff';
import { BLOCKED_BY_OLDER_TAB, onStorageBlocked } from '../../storage/upgradeFence';
import { ProjectSidebar } from './ProjectSidebar';
import { headingFor, visibleCanvases, type LibrarySort } from './libraryFilter';
import { useFocusAfterDelete } from './useFocusAfterDelete';
import { UniversalSearch } from './search/UniversalSearch';
import type { SearchCommand } from './search/results';
import { useSearchShortcut } from './search/useSearchShortcut';

/**
 * The web Home and Canvas Gallery: local diagrams, optionally grouped into projects.
 * Home offers a browser sketchbook and a small shelf; Browse expands the collection.
 *
 * Deliberately still not a file manager. One flat, optional grouping — no
 * nested folders, no required setup before creating a canvas — plus local
 * search and sort, so it stays scannable at dozens or hundreds of diagrams.
 *
 * It is also the only page most people see before deciding what Draft Canvas
 * is, so the product introduces itself here — but by being itself, not by
 * describing itself: a preview of each diagram's topology in a gallery, with the same visual family
 * as desktop. Search and optional project grouping stay local.
 */
export function LibraryScreen({ session }: { session: DocumentSession }) {
  const browsing = useUiStore((state) => state.libraryBrowsing);
  const setBrowsing = useUiStore((state) => state.setLibraryBrowsing);
  const notify = useUiStore((state) => state.notify);
  const searchQuery = useUiStore((state) => state.librarySearchQuery);
  const setSearchQuery = useUiStore((state) => state.setLibrarySearchQuery);
  const sort = useUiStore((state) => state.librarySort);
  const setSort = useUiStore((state) => state.setLibrarySort);
  const view = useUiStore((state) => state.libraryView);
  /** New and imported canvases land in the project being looked at — on the shelf you'll go back to. */
  const viewProject = view.kind === 'project' ? view.projectId : undefined;
  const setView = useUiStore((state) => state.setLibraryView);
  const moveMenuOpenFor = useUiStore((state) => state.moveMenuOpenFor);
  const setMoveMenuOpenFor = useUiStore((state) => state.setMoveMenuOpenFor);
  const fileInput = useRef<HTMLInputElement>(null);
  const restoreInput = useRef<HTMLInputElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLElement>(null);
  const [confirmDelete, setConfirmDelete] = useState<DraftSummary | null>(null);
  const [renaming, setRenaming] = useState<DraftSummary | null>(null);
  const [securePendingFile, setSecurePendingFile] = useState<File | null>(null);
  // What each diagram's connected sources said when last read on this device: one pass over what is kept.
  const [awareness, setAwareness] = useState<ReadonlyMap<string, Awareness>>(() => new Map());
  useEffect(() => {
    let live = true;
    // Loaded with the read: what the device keeps of sources is no part of the library's own code.
    void import('../../sources/storage').then((storage) => storage.listAwareness()).then((read) => live && setAwareness(read));
    return () => {
      live = false;
    };
  }, [session.library]);

  // A project can vanish out from under the current view (deleted from
  // another tab, or a stale selection after this session's own delete
  // already redirects) — fall back to the default view rather than showing
  // an empty list under a project name that no longer exists.
  useEffect(() => {
    if (view.kind === 'project' && !session.projects.some((project) => project.id === view.projectId)) {
      setView({ kind: 'recent' });
    }
  }, [session.projects, setView, view]);

  // `/` reaches the search box from anywhere on the page that isn't already
  // taking keys — the one shortcut this screen has, and the one every
  // developer tool teaches. Never while a dialog is up, nor while a row's Move menu is open: its
  // window-level listener keeps taking Space, Enter and arrows, so typing into search moved the diagram.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!browsing || event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return;
      if (!searchInput.current) return;
      if (isEditableTarget(event.target)) return;
      if (document.querySelector('[role="dialog"]')) return;
      if (useUiStore.getState().moveMenuOpenFor !== null) return;
      event.preventDefault();
      searchInput.current?.focus();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [browsing]);

  useEffect(() => {
    if (!browsing) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || isImeKeyEvent(event) || document.querySelector('[role="dialog"]')) return;
      if (searchQuery) setSearchQuery(''); else setBrowsing(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [browsing, searchQuery, setSearchQuery, setBrowsing]);

  // The open Move menu is store state, so it would outlive this screen — and reopen on the same row
  // the next time the Library mounts.
  useEffect(() => () => useUiStore.getState().setMoveMenuOpenFor(null), []);

  useRelativeTimeTick();

  const searching = searchQuery.trim().length > 0;
  // Filtering and sorting the whole library is otherwise real work to redo every render —
  // `useRelativeTimeTick` alone forces one every 60 seconds, with nothing about the library,
  // search, or sort actually changing.
  const canvases = useMemo(
    () => visibleCanvases(session.library, session.projects, view, searchQuery, sort),
    [session.library, session.projects, view, searchQuery, sort],
  );
  const focusAfterDelete = useFocusAfterDelete(session.library, (index) => {
    const rows = listRef.current?.querySelectorAll<HTMLElement>('.dc-library-item') ?? [];
    return rows[Math.min(index, rows.length - 1)] ?? searchInput.current;
  });
  const heading = headingFor(view, session.projects, searching);
  // Nothing stored at all: not an empty library but a first run, which gets its own screen.
  const firstRun = session.library.length === 0 && session.projects.length === 0;
  // A nav with nothing to navigate: no canvases and no projects means the
  // sidebar would be three views of the same empty list.
  const showSidebar = !firstRun;
  useEffect(() => {
    if (firstRun && browsing) setBrowsing(false);
  }, [firstRun, browsing, setBrowsing]);

  // The editor's old address: Draft Canvas lives elsewhere now, and this Library can be sent there.
  const movedNotice = !__DESKTOP__ && hostKind() === null && offersHandoff() && session.repository ? (
    <MovedHouseNotice repository={session.repository} hasDocuments={session.library.length > 0} />
  ) : // Draft Canvas Preview on the web, once: its storage is its own origin's, apart from Stable's. A
    // desktop prerelease shares the installed app's data, so it gets no such introduction.
    PREVIEW && !__DESKTOP__ && hostKind() === null ? (
      <PreviewIntro hasDiagrams={session.library.length > 0} />
    ) : // Stable after a new major version, once (`MajorWelcome.tsx`).
    !__DESKTOP__ && hostKind() === null && session.repository ? (
      <WebMajorWelcome repository={session.repository} />
    ) : null;

  const finishImport = async (result: NormalizeResult) => {
    if (!result.ok) {
      notify(result.error, 'error');
      return;
    }
    const repaired = importRepairsNotice(result.repairs);
    if (repaired) notify(repaired);
    // Imported into a project's view, it belongs to that project, as a new canvas made there does.
    const document = result.document.metadata.projectId === undefined && viewProject
      ? { ...result.document, metadata: { ...result.document.metadata, projectId: viewProject } }
      : result.document;
    await session.adoptDocument(document);
  };

  // Restore adds, never replaces: every diagram in the archive arrives beside what is here, a
  // taken id becoming a copy — so the list and the project nav are simply refreshed afterwards.
  const onRestore = async (file: File | undefined) => {
    if (!file || !session.repository) return;
    const result = await restoreLibrary(session.repository, file, notify);
    if (!result) return;
    await session.refreshProjects();
    await session.refreshLibrary();
  };

  const onImport = async (file: File | undefined) => {
    if (!file) return;
    // A library backup is not a diagram: read as one, a valid ZIP was called invalid JSON. It goes to
    // Restore instead — the only way in from a first-run Home, which has no Restore button (#172).
    if (await looksLikeBackup(file)) {
      if (session.repository) await onRestore(file);
      else notify('That is a library backup, which can’t be restored here.', 'error');
      return;
    }
    try {
      // What the file is — a document, an encrypted one, a Mermaid flowchart, an editable image — is
      // decided in one place for every entry point (`import/route.ts`).
      const routed = await routeImportFile(file);
      if (routed.kind === 'secure') {
        // Reading it needs a passphrase first — hand off to the prompt below
        // rather than reading (and failing) here.
        setSecurePendingFile(file);
        return;
      }
      // Named before the document opens, so what was left out is read once, not found later.
      const notice = unsupportedNotice(routed.unsupported ?? []);
      if (notice) notify(notice);
      await finishImport(routed.result);
    } catch (error) {
      // The picture and flowchart readers load on demand; the drop and the picker don't wait on this.
      notifyLoadFailure(error, 'That file couldn’t be imported. Check your connection and try again.');
    }
  };

  // A file dropped anywhere on the Library imports the same way the button does. `dragover` must be
  // claimed or the browser opens the file in place of the app.
  const dropProps = {
    onDragOver: (event: DragEvent) => {
      if (Array.from(event.dataTransfer.types).includes('Files')) event.preventDefault();
    },
    onDrop: (event: DragEvent) => {
      if (!Array.from(event.dataTransfer.types).includes('Files')) return;
      event.preventDefault();
      // A dialog is portalled out of this element but its events still bubble here through React —
      // a file let go over one must not import (or open) behind it.
      if (event.target instanceof Element && event.target.closest('.dc-modal-backdrop')) return;
      void onImport(event.dataTransfer.files[0]);
    },
  };

  // The library's search (⌘K): the same on Home and in the gallery, with the few commands Home has.
  const searchCommands = useMemo<SearchCommand[]>(
    () => [
      { id: 'quick-draft', title: 'New Quick Draft', keywords: 'new canvas diagram blank', run: () => void session.newDocument() },
      { id: 'example', title: 'Try an example', keywords: 'starter sample', run: () => void session.newDocument(undefined, 'example') },
      { id: 'import', title: 'Import a file…', keywords: 'open upload mermaid', run: () => fileInput.current?.click() },
    ],
    [session],
  );
  useSearchShortcut();
  const search = (
    <UniversalSearch
      commands={searchCommands}
      onOpenProject={(projectId) => {
        setView({ kind: 'project', projectId });
        setSearchQuery('');
        setBrowsing(true);
      }}
    />
  );

  const fileInputElement = (
    <input
      ref={fileInput}
      type="file"
      // A backup too: Import is where someone with only a ZIP and an empty Home will look.
      accept={`${IMPORT_ACCEPT},.zip,application/zip`}
      hidden
      onChange={(event) => {
        void onImport(event.target.files?.[0]);
        event.target.value = '';
      }}
    />
  );

  const restoreInputElement = (
    <input
      ref={restoreInput}
      type="file"
      accept=".zip,application/zip"
      aria-label="Backup file"
      hidden
      onChange={(event) => {
        void onRestore(event.target.files?.[0]);
        event.target.value = '';
      }}
    />
  );

  const secureImport = securePendingFile && (
    <SecureImportPrompt
      file={securePendingFile}
      onCancel={() => setSecurePendingFile(null)}
      onSubmit={async (passphrase) => {
        // The prompt stays up (showing it's working) until the file opens; a wrong passphrase is said
        // there, with the file still chosen, instead of closing it and making the user pick it again.
        const result = await readSecureProjectFile(securePendingFile, passphrase);
        if (!result.ok) return result.error;
        setSecurePendingFile(null);
        await finishImport(result);
        return null;
      }}
    />
  );

  // Until storage answers, nothing is known about which home this is — show the name and wait,
  // rather than flashing the library at someone about to see first-run (or the reverse).
  if (!session.ready) {
    return (
      <div className="dc-library">
        <div className="dc-library-inner">
          <header className="dc-library-header">
            <LibraryBrand />
          </header>
          <StorageOpening />
        </div>
      </div>
    );
  }

  if (!browsing || firstRun) {
    return (
      <div style={{ display: 'contents' }} {...dropProps}>
        <FirstRunHome session={session} notice={movedNotice} onImport={() => fileInput.current?.click()} onBrowse={(next, search) => {
          setView(next);
          setSearchQuery('');
          setBrowsing(true);
          if (search) requestAnimationFrame(() => searchInput.current?.focus());
        }} />
        {fileInputElement}
        {secureImport}
        {search}
      </div>
    );
  }

  return (
    <div className="dc-library" {...dropProps}>
      <main className="dc-library-inner">
        <header className="dc-library-header">
          <LibraryBrand />
          <Button variant="quiet" icon="back" onClick={() => { setBrowsing(false); setSearchQuery(''); }}>Home</Button>
        </header>

        {movedNotice}

        <GalleryHeading action={
          <Button variant="solid" icon="plus" onClick={() => void session.newDocument(undefined, undefined, viewProject)}>
            New canvas
          </Button>
        } />

        {showSidebar && (
          <ProjectSidebar session={session} library={session.library} view={view} onViewChange={setView} />
        )}

        <div className="dc-library-toolbar">
          {session.library.length > 0 && <label className="dc-library-search">
            <Icon name="search" size={14} />
            <input
              ref={searchInput}
              type="search"
              placeholder="Search diagrams…"
              aria-label="Search diagrams"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
            />
            {!searching && <kbd aria-hidden="true">/</kbd>}
          </label>}
          <div className="dc-library-actions">
            {/* The whole Library in one file and back — only where a repository stands behind it. */}
            {session.repository && (
              <>
                <Button
                  variant="quiet"
                  icon="export"
                  aria-label="Back up all diagrams"
                  onClick={() => void backUpLibrary(session.repository!, notify)}
                >
                  Back up
                </Button>
                <Button variant="quiet" icon="file" aria-label="Restore from backup…" onClick={() => restoreInput.current?.click()}>
                  Restore…
                </Button>
              </>
            )}
            <Button variant="quiet" icon="upload" onClick={() => fileInput.current?.click()}>
              Import
            </Button>
            {/* Draft Canvas Preview's way to copy diagrams to Stable (`BringToStable.tsx`). */}
            {PREVIEW && !__DESKTOP__ && hostKind() === null && session.repository && session.library.length > 0 && (
              <Button variant="quiet" icon="forward" onClick={() => useUiStore.getState().setBringToStableOpen(true)}>
                Bring to Stable…
              </Button>
            )}
          </div>
        </div>

        {fileInputElement}
        {restoreInputElement}
        {search}

        <div className="dc-library-body">
          <section className="dc-library-list" ref={listRef}>
            <div className="dc-library-list-head">
              <div className="dc-library-list-head-left">
                <h2>{heading}</h2>
                <span className="dc-library-count" aria-live="polite">
                  {searching ? `${canvases.length} of ${session.library.length}` : `${canvases.length} ${canvases.length === 1 ? 'diagram' : 'diagrams'}`}
                </span>
              </div>
              {!(view.kind === 'recent' && !searching) && (
                <select
                  className="dc-select dc-library-sort"
                  aria-label="Sort diagrams"
                  value={sort}
                  onChange={(event) => setSort(event.target.value as LibrarySort)}
                >
                  <option value="updatedAt">Last edited</option>
                  <option value="createdAt">Created</option>
                  <option value="name">Name</option>
                </select>
              )}
            </div>

            {session.library.length === 0 && <div className="dc-library-empty"><p>Nothing here yet.</p><Button variant="quiet" onClick={() => void session.newDocument()}>Start drawing</Button></div>}

            {session.library.length > 0 && canvases.length === 0 && (
              <div className="dc-library-empty">
                {searching ? (
                  <>
                    <p>No diagrams match &ldquo;{searchQuery.trim()}&rdquo;.</p>
                    <Button variant="quiet" icon="close" onClick={() => setSearchQuery('')}>
                      Clear search
                    </Button>
                  </>
                ) : (
                  <p>Nothing here yet.</p>
                )}
              </div>
            )}

            <ul className="dc-gallery-grid">
              {canvases.map((entry) => (
                <li key={entry.id} className="dc-gallery-card">
                  <button
                    type="button"
                    className="dc-library-item dc-gallery-open"
                    title={entry.title.length > 40 ? entry.title : undefined}
                    // How much of a title gets cut off depends on the viewport, not only its length:
                    // a shorter one that still ellipsizes gets its tooltip the moment it's hovered.
                    onPointerEnter={(event) => {
                      // Always assigned: set once and never cleared, it outlived a resize that stopped the cut.
                      const title = event.currentTarget.querySelector('.dc-library-item-title');
                      event.currentTarget.title = title && title.scrollWidth > title.clientWidth ? entry.title : '';
                    }}
                    onClick={() => {
                      // Changes waiting from its sources: it opens on reviewing them, as the card said.
                      if ((awareness.get(entry.id)?.pending ?? 0) > 0) reviewWhenRead();
                      void session.openDocument(entry.id);
                    }}
                  >
                    <DiagramPreview entryId={entry.id} shape={entry.shape} />
                    <span className="dc-library-item-text">
                      <span className="dc-library-item-title">{entry.title}</span>
                      {/* Element and connector counts used to live here. They said nothing anyone
                          was deciding between two rows on — the fingerprint already shows how big
                          and how tangled a canvas is, and shows it faster. */}
                      <span className="dc-library-item-meta" data-living={(awareness.get(entry.id)?.pending ?? 0) > 0 ? 'true' : undefined}>
                        {[relativeTime(entry.updatedAt), awarenessWords(awareness.get(entry.id))].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                  </button>
                  <div className="dc-library-item-actions">
                    <Button
                      icon="pencil"
                      variant="quiet"
                      aria-label={`Rename ${entry.title}`}
                      title="Rename"
                      onClick={() => setRenaming(entry)}
                    />
                    <Button
                      icon="copy"
                      variant="quiet"
                      aria-label={`Duplicate ${entry.title}`}
                      title="Duplicate"
                      onClick={() => void session.duplicateDocument(entry.id)}
                    />
                    <span className="dc-move-menu-anchor">
                      <Button
                        icon="folder"
                        variant="quiet"
                        aria-label={`Move ${entry.title} to a project`}
                        title="Move to a project"
                        aria-haspopup="menu"
                        aria-expanded={moveMenuOpenFor === entry.id}
                        onClick={() => setMoveMenuOpenFor(moveMenuOpenFor === entry.id ? null : entry.id)}
                      />
                      {moveMenuOpenFor === entry.id && (
                        <MoveToProjectMenu
                          currentProjectId={entry.projectId}
                          projects={session.projects}
                          onMove={(projectId) => void session.moveDocumentToProject(entry.id, projectId)}
                          onClose={() => setMoveMenuOpenFor(null)}
                        />
                      )}
                    </span>
                    <Button
                      icon="trash"
                      variant="quiet"
                      aria-label={`Delete ${entry.title}`}
                      title="Delete"
                      onClick={() => setConfirmDelete(entry)}
                    />
                  </div>
                </li>
              ))}
            </ul>
          </section>
        </div>

        <footer className="dc-library-foot">
          <LocalNote durable={session.durable} repository={session.repository} backupWorthwhile={worthBackingUp(session.library)} />
        </footer>
      </main>

      {confirmDelete && (
        <DeleteDialog
          entry={confirmDelete}
          onClose={() => setConfirmDelete(null)}
          onConfirm={() => {
            // The dialog hands focus back to the row's trash button, which the delete then
            // removes, so land on the row that took its place once the list has re-rendered.
            focusAfterDelete(confirmDelete.id, canvases.findIndex((entry) => entry.id === confirmDelete.id), session.deleteDocument(confirmDelete.id));
            setConfirmDelete(null);
          }}
        />
      )}

      {renaming && (
        <RenameDialog
          entry={renaming}
          onClose={() => setRenaming(null)}
          onSubmit={(title) => {
            void session.renameDocument(renaming.id, title);
            setRenaming(null);
          }}
        />
      )}

      {secureImport}
    </div>
  );
}

/**
 * "2 minutes ago" is computed at render, so a list left on screen would say
 * "just now" forever. One re-render a minute keeps it honest — and none at
 * all while the tab is hidden, where nobody is reading it.
 */
function useRelativeTimeTick(): void {
  const [, setTick] = useState(0);
  useEffect(() => {
    let timer: number | undefined;
    const stop = () => {
      if (timer !== undefined) window.clearInterval(timer);
      timer = undefined;
    };
    const start = () => {
      stop();
      timer = window.setInterval(() => setTick((tick) => tick + 1), 60_000);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        setTick((tick) => tick + 1);
        start();
      } else {
        stop();
      }
    };
    start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);
}

/** How long opening storage may take before it's worth a hint about why it hasn't. */
const SLOW_STORAGE_MS = 4000;

/**
 * Opening normally takes a moment. When it doesn't, the usual cause is an older Draft Canvas tab
 * holding the database open while this build needs to upgrade it — which waits, silently, until
 * that tab closes.
 */
function StorageOpening() {
  const [slow, setSlow] = useState(false);
  // Known for certain, not guessed from the time: a tab older than 1.10 is holding storage open.
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => setSlow(true), SLOW_STORAGE_MS);
    const stop = onStorageBlocked(setBlocked);
    return () => {
      window.clearTimeout(id);
      stop();
    };
  }, []);
  return (
    <p className="dc-muted dc-library-empty" role="status">
      {blocked
        ? BLOCKED_BY_OLDER_TAB
        : slow
          ? 'Still opening local storage… If Draft Canvas is open in another tab, close or reload that tab.'
          : 'Opening local storage…'}
    </p>
  );
}

function SecureImportPrompt({
  file,
  onCancel,
  onSubmit,
}: {
  file: File;
  onCancel: () => void;
  /** Resolves with why the file couldn't be opened, or `null` once it has been. */
  onSubmit: (passphrase: string) => Promise<string | null>;
}) {
  const [passphrase, setPassphrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const errorId = useId();

  const submit = async () => {
    if (!passphrase || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    let failure: string | null = null;
    try {
      failure = await onSubmit(passphrase);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
    if (failure) {
      setError(failure);
      input.current?.select();
    }
  };

  return (
    <Modal
      title="Enter passphrase"
      width={420}
      // Escape, the backdrop and the X are inert while decrypting: the import still finishes, so
      // closing now would open the canvas the user just cancelled.
      onClose={busy ? () => {} : onCancel}
      footer={
        <>
          <Button variant="quiet" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button variant="solid" icon="upload" disabled={!passphrase || busy} onClick={() => void submit()}>
            {busy ? 'Decrypting…' : 'Import'}
          </Button>
        </>
      }
    >
      <p className="dc-muted">
        <strong>{file.name}</strong> is a secure Draft Canvas export. Enter the passphrase it was
        exported with to open it.
      </p>
      <label className="dc-field">
        <span>Passphrase</span>
        <input
          ref={input}
          autoFocus
          type="password"
          autoComplete="current-password"
          value={passphrase}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          onChange={(event) => {
            setPassphrase(event.target.value);
            setError(null);
          }}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === 'Enter' && !isImeKeyEvent(event)) void submit();
          }}
        />
      </label>
      {error && (
        <p id={errorId} className="dc-export-note" data-invalid="true" role="alert">
          {error}
        </p>
      )}
    </Modal>
  );
}
