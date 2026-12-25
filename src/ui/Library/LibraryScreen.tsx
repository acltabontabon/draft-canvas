import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type DragEvent } from 'react';
import { useLibraryHost } from '../../host/library';
import { launchChoice, setLaunchChoice, type LaunchChoice } from '../../lib/launch';
import type { Awareness } from '../../living/contract';
import { awarenessWords } from '../../living/review';
import { reviewWhenRead } from '../../store/living/review';
import { readSecureProjectFile } from '../../export/secureProject';
import { IMPORT_ACCEPT, routeImportFile, unsupportedNotice } from '../../import/route';
import { importSeveral } from '../common/importFiles';
import type { DraftSummary, Project } from '../../document/types';
import { cloneDocumentAsNew } from '../../document/factory';
import type { LibraryEntry } from '../../library/types';
import type { NormalizeResult } from '../../document/validate';
import { isImeKeyEvent } from '../../lib/isEditableTarget';
import { useUiStore } from '../../store/uiStore';
import type { DocumentSession } from '../../store/useDocumentSession';
import { Button } from '../common/Button';
import { LoadingMark } from '../common/DrawingLoader';
import { Modal } from '../common/LazyModal';
import { notifyLoadFailure } from '../common/notifyLoadFailure';
import { FirstRunHome } from './FirstRunHome';
import { RenameDialog } from './DiagramDialogs';
import { LibraryBrand } from './LibraryBrand';
import { LocalNote } from './LocalNote';
import { backUpLibrary, looksLikeBackup, restoreLibrary } from './backupActions';
import { importRepairsNotice } from '../common/importRepairs';
import { MovedHouseNotice } from './MovedHouseNotice';
import { PreviewIntro } from './PreviewIntro';
import { WebMajorWelcome } from './MajorWelcome';
import { PREVIEW } from '../../product';
import { hostKind } from '../../host/hostInfo';
import { worthBackingUp } from '../../storage/backupStatus';
import { offersHandoff } from '../../storage/handoff';
import { BLOCKED_BY_OLDER_TAB, onStorageBlocked } from '../../storage/upgradeFence';
import { DeleteProjectDialog, ProjectNameDialog } from './ProjectDialogs';
import { LibraryWorkspace } from './workspace/LibraryWorkspace';
import { titleOf } from './workspace/model';
import { compareText, fold } from '../../library/tokens';
import type { WorkspaceActions } from './workspace/actions';
import { UniversalSearch } from './search/UniversalSearch';
import { aboutSearchCommands } from './search/aboutCommands';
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
  const scope = useUiStore((state) => state.libraryWorkspace.scope);
  const setWorkspace = useUiStore((state) => state.setLibraryWorkspace);
  /** New and imported canvases land in the project being looked at — on the shelf you'll go back to. */
  const viewProject = scope.kind === 'project' ? scope.id : undefined;
  const fileInput = useRef<HTMLInputElement>(null);
  const restoreInput = useRef<HTMLInputElement>(null);
  /** A browser project being made, renamed or deleted from the Library. */
  const [projectAsk, setProjectAsk] = useState<{ kind: 'new' } | { kind: 'rename' | 'delete'; project: Project } | null>(null);
  const [renaming, setRenaming] = useState<DraftSummary | null>(null);
  const [securePendingFile, setSecurePendingFile] = useState<File | null>(null);
  // What each diagram's connected sources said when last read on this device: one pass over what is kept.
  const [awareness, setAwareness] = useState<ReadonlyMap<string, Awareness>>(() => new Map());
  // Needs attention: changes from its sources wait to be reviewed. Kept stable while they don't change.
  const needsAttention = useMemo(() => (entry: LibraryEntry) => (awareness.get(entry.id)?.pending ?? 0) > 0, [awareness]);
  useEffect(() => {
    let live = true;
    // Loaded with the read: what the device keeps of sources is no part of the library's own code.
    void import('../../sources/storage').then((storage) => storage.listAwareness()).then((read) => live && setAwareness(read));
    return () => {
      live = false;
    };
  }, [session.library]);

  // A project can vanish out from under the Library (deleted from another tab): show Everything
  // rather than an empty list under a name that no longer exists.
  useEffect(() => {
    if (scope.kind === 'project' && !session.projects.some((project) => project.id === scope.id)) setWorkspace({ scope: { kind: 'everything' } });
  }, [session.projects, scope, setWorkspace]);

  useRelativeTimeTick();

  // Nothing stored at all: not an empty library but a first run, which gets its own screen.
  // Something in Recently deleted keeps the Library reachable, even with nothing else left; and the
  // library's own list counts too, which hears of a restore before the session's list does.
  const libraryHostNow = useLibraryHost();
  const subscribe = (listener: () => void) => libraryHostNow?.subscribe(listener) ?? (() => {});
  const deletedCount = useSyncExternalStore(subscribe, () => libraryHostNow?.snapshot().entries.filter((entry) => entry.meta.deleted !== undefined).length ?? 0);
  const listedCount = useSyncExternalStore(subscribe, () => libraryHostNow?.snapshot().entries.length ?? 0);
  const firstRun = session.library.length === 0 && session.projects.length === 0 && listedCount === 0;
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

  const onImport = async (files: readonly File[]) => {
    const [file] = files;
    if (!file) return;
    if (files.length > 1) return importSeveral(files, session, viewProject);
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
      void onImport([...event.dataTransfer.files]);
    },
  };

  const [launch, setLaunch] = useState<LaunchChoice>(launchChoice);
  const chooseLaunch = (choice: LaunchChoice) => {
    setLaunchChoice(choice);
    setLaunch(choice);
    useUiStore.getState().notify(choice === 'last' ? 'Draft Canvas will open the diagram you had open last.' : 'Draft Canvas will open on Home.');
  };
  // The library's search (⌘K): the same on Home and in the gallery, with the few commands Home has.
  const drawable = useUiStore((state) => state.workspace === 'adequate');
  const searchCommands = useMemo<SearchCommand[]>(
    () => [
      // Offered where there is room to draw: a blank diagram in the viewer is nothing to read.
      ...(drawable ? [{ id: 'quick-draft', title: 'New Quick Draft', keywords: 'new canvas diagram blank', run: () => void session.newDocument() }] : []),
      { id: 'example', title: 'Try an example', keywords: 'starter sample', run: () => void session.newDocument(undefined, 'example') },
      { id: 'import', title: 'Import a file…', keywords: 'open upload mermaid', run: () => fileInput.current?.click() },
      // What this browser opens on (`lib/launch.ts`): said as what choosing it will do.
      launch === 'last'
        ? { id: 'launch-home', title: 'Open on Home when Draft Canvas starts', keywords: 'startup launch restore last diagram home', run: () => chooseLaunch('home') }
        : { id: 'launch-last', title: 'Open the last diagram when Draft Canvas starts', keywords: 'startup launch restore continue where left off', run: () => chooseLaunch('last') },
      ...aboutSearchCommands(),
    ],
    [session, launch, drawable],
  );
  useSearchShortcut();
  const search = (
    <UniversalSearch
      commands={searchCommands}
      onOpenProject={(projectId) => {
        setWorkspace({ scope: { kind: 'project', id: projectId }, query: '', focused: 0, scrollTop: 0 });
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
      multiple
      hidden
      onChange={(event) => {
        void onImport([...(event.target.files ?? [])]);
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
        <FirstRunHome session={session} notice={movedNotice} deletedCount={deletedCount} onImport={() => fileInput.current?.click()} onBrowse={(next, search) => {
          setWorkspace({
            scope: next.kind === 'project' && next.projectId ? { kind: 'project', id: next.projectId } : { kind: next.kind === 'recent' ? 'recent' : next.kind === 'unorganized' ? 'drafts' : next.kind === 'deleted' ? 'deleted' : 'everything' },
            query: '',
            focused: 0,
            scrollTop: 0,
          });
          setBrowsing(true);
          if (search) requestAnimationFrame(() => document.querySelector<HTMLInputElement>('.dc-ws-search input')?.focus());
        }} />
        {fileInputElement}
        {secureImport}
        {search}
      </div>
    );
  }

  const summaryOf = (id: string) => session.library.find((summary) => summary.id === id) ?? null;
  const actions: WorkspaceActions = {
    // A browser's project is a grouping, with no folders: a new diagram is in it or in none.
    newDiagram: (place) => void session.newDocument(undefined, undefined, place?.project),
    rename: (entry) => {
      // By the name on its card: one still untitled is shown by what is drawn in it, and a dialog that
      // said "Untitled diagram" looked like it was about some other one.
      const summary = summaryOf(entry.id);
      setRenaming(summary && { ...summary, title: titleOf(entry) });
    },
    duplicate: (entry) => void session.duplicateDocument(entry.id),
    moveTargets: (entry) => [
      { label: 'No project', checked: !entry.project, run: () => void session.moveDocumentToProject(entry.id, undefined) },
      ...[...session.projects]
        .sort((a, b) => compareText(fold(a.name), fold(b.name)))
        .map((project) => ({ label: project.name, checked: entry.project === project.id, run: () => void session.moveDocumentToProject(entry.id, project.id) })),
    ],
    addProject: { label: 'New project', run: () => setProjectAsk({ kind: 'new' }) },
    noteOf: (entry) => awarenessWords(awareness.get(entry.id)) || null,
    needsAttention,
    // A copy with an id of its own: the diagram it came from is untouched.
    openVersionCopy: (_entry, document, title) => void session.adoptDocument(cloneDocumentAsNew(document, title)),
    // Changes waiting from its sources: it opens on reviewing them, as the card said.
    beforeOpen: (entry) => {
      if ((awareness.get(entry.id)?.pending ?? 0) > 0) reviewWhenRead();
    },
    notice: movedNotice,
    projectMenu: (id) => {
      const project = session.projects.find((candidate) => candidate.id === id);
      return project
        ? [
            { label: 'Rename project…', run: () => setProjectAsk({ kind: 'rename', project }) },
            { label: 'Delete project…', careful: true, run: () => setProjectAsk({ kind: 'delete', project }) },
          ]
        : [];
    },
    // What is done to the whole library, in every view's menu rather than always on screen.
    libraryMenu: [
      { label: 'Import…', run: () => fileInput.current?.click() },
      // The whole Library in one file and back: only where a repository stands behind it.
      ...(session.repository
        ? [
            { label: 'Back up all diagrams', run: () => void backUpLibrary(session.repository!, notify) },
            { label: 'Restore from backup…', run: () => restoreInput.current?.click() },
          ]
        : []),
      // Draft Canvas Preview's way to copy diagrams to Stable (`BringToStable.tsx`).
      ...(PREVIEW && !__DESKTOP__ && hostKind() === null && session.repository && session.library.length > 0 ? [{ label: 'Bring to Stable…', run: () => useUiStore.getState().setBringToStableOpen(true) }] : []),
    ],
    footer: <LocalNote durable={session.durable} repository={session.repository} backupWorthwhile={worthBackingUp(session.library)} />,
  };

  return (
    <div className="dc-library-workspace" {...dropProps}>
      <LibraryWorkspace actions={actions} brand={<LibraryBrand />} onClose={() => setBrowsing(false)} />
      {fileInputElement}
      {restoreInputElement}
      {search}

      {projectAsk?.kind === 'new' && (
        <ProjectNameDialog
          title="New project"
          submitLabel="Create"
          submitIcon="plus"
          initialValue=""
          onClose={() => setProjectAsk(null)}
          onSubmit={(name) => {
            setProjectAsk(null);
            void session.createProject(name).then((project) => {
              if (project) setWorkspace({ scope: { kind: 'project', id: project.id }, focused: 0, scrollTop: 0 });
            });
          }}
        />
      )}
      {projectAsk?.kind === 'rename' && (
        <ProjectNameDialog
          title="Rename project"
          submitLabel="Rename"
          submitIcon="check"
          initialValue={projectAsk.project.name}
          onClose={() => setProjectAsk(null)}
          onSubmit={(name) => {
            void session.renameProject(projectAsk.project.id, name);
            setProjectAsk(null);
          }}
        />
      )}
      {projectAsk?.kind === 'delete' && (
        <DeleteProjectDialog
          project={projectAsk.project}
          onClose={() => setProjectAsk(null)}
          onDelete={() => {
            void session.deleteProject(projectAsk.project.id);
            setWorkspace({ scope: { kind: 'everything' } });
            setProjectAsk(null);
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
      {/* Waiting, not stuck: once an older tab is known to hold storage, nothing here is on its way. */}
      {!blocked && <LoadingMark size="line" />}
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
