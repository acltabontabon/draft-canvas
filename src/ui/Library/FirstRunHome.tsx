import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react';
import { namedKey } from '../../commands/chords';
import type { Awareness } from '../../living/contract';
import { awarenessWords } from '../../living/review';
import { reviewWhenRead } from '../../store/living/review';
import type { DraftSummary } from '../../document/types';
import type { DocumentSession } from '../../store/useDocumentSession';
import { isImeKeyEvent } from '../../lib/isEditableTarget';
import { relativeTime } from '../../lib/relativeTime';
import { worthBackingUp } from '../../storage/backupStatus';
import { warmModal } from '../common/modalLoader';
import { Button } from '../common/Button';
import { Icon } from '../common/Icon';
import { LibraryBrand } from './LibraryBrand';
import { LocalNote } from './LocalNote';
import { WebHomeScene } from './WebHomeScene';
import { DeleteDialog, RenameDialog } from './DiagramDialogs';
import { DiagramPreview } from './DiagramPreview';
import { MOD_SYMBOL } from '../../lib/platform';
import { useUiStore } from '../../store/uiStore';
import { libraryHost, useLibraryHost } from '../../host/library';
import { titleOf } from './workspace/model';
import { ProjectNameDialog } from './ProjectDialogs';
/** Where a shelf's "View all" opens the Library. */
type LibraryView = { kind: 'recent' | 'all' | 'unorganized' | 'project' | 'deleted'; projectId?: string };
import { useFocusAfterDelete } from './useFocusAfterDelete';
import './home-shelf.css';


/** The web welcome and returning Home use a browser sketchbook and compact gallery shelf.
 * Browser diagrams are local drafts; Recent orders them by their most recent edit. */
export function FirstRunHome({ session, notice, onImport, onBrowse, deletedCount = 0 }: {
  /** Diagrams in Recently deleted: a way there is shown only while there are some. */
  deletedCount?: number;
  session: DocumentSession;
  /** Shown under the brand row — the old address's moved-house notice. */
  notice?: ReactNode;
  onImport: () => void;
  onBrowse: (view: LibraryView, search?: boolean) => void;
}) {
  const sheetRef = useRef<HTMLButtonElement>(null);
  // Whether this window has room to draw in (`capability/policy.ts`). Where it has not, a blank
  // diagram would open in the viewer with nothing to read: Home says where drawing happens instead,
  // and opening, importing and the example stay.
  const drawable = useUiStore((state) => state.workspace === 'adequate');
  const rootRef = useRef<HTMLDivElement>(null);
  const shelfRef = useRef<HTMLDivElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const importHintId = useId();
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState<DraftSummary | null>(null);
  const [deleting, setDeleting] = useState<DraftSummary | null>(null);
  const [capacity, setCapacity] = useState(3);
  // What each diagram's connected sources said when last read here, loaded with the read: what the
  // device keeps of sources is no part of Home's own code.
  const [awareness, setAwareness] = useState<ReadonlyMap<string, Awareness>>(() => new Map());
  useEffect(() => {
    let live = true;
    void import('../../sources/storage').then((storage) => storage.listAwareness()).then((read) => live && setAwareness(read));
    return () => {
      live = false;
    };
  }, [session.library]);
  const hasDiagrams = session.library.length > 0;
  // What the library knows beyond the stored list: pins, and names worked out from drawings.
  const host = useLibraryHost();
  const snapshot = useSyncExternalStore((listener) => host?.subscribe(listener) ?? (() => {}), () => host?.snapshot() ?? null);
  /** Continue working: pinned first (latest pin first), then by last activity, edited or opened. */
  const recent = useMemo(() => {
    const byId = new Map(snapshot?.entries.map((entry) => [entry.id, entry]) ?? []);
    const pinned = (summary: DraftSummary) => byId.get(summary.id)?.meta.pinned ?? -1;
    const activity = (summary: DraftSummary) => Math.max(summary.updatedAt, byId.get(summary.id)?.meta.openedAt ?? 0);
    return [...session.library].sort((a, b) => pinned(b) - pinned(a) || activity(b) - activity(a) || (a.id < b.id ? -1 : 1));
  }, [session.library, snapshot]);
  // Pinned projects first, then as they were.
  const projects = useMemo(() => {
    const pinned = (id: string) => snapshot?.projects.find((project) => project.id === id)?.folio?.pinned === true;
    return [...session.projects].sort((a, b) => Number(pinned(b.id)) - Number(pinned(a.id)));
  }, [session.projects, snapshot]);
  const nameOf = (summary: DraftSummary) => {
    const entry = snapshot?.entries.find((candidate) => candidate.id === summary.id);
    return entry ? titleOf(entry) : summary.title;
  };
  const currentActions = useRef({ session, onBrowse, hasDiagrams });
  useLayoutEffect(() => { currentActions.current = { session, onBrowse, hasDiagrams }; });

  useLayoutEffect(() => {
    const shelf = shelfRef.current;
    if (!shelf || typeof ResizeObserver === 'undefined') return;
    const measure = () => setCapacity(Math.max(1, Math.min(5, Math.floor((shelf.clientWidth + 20) / 230))));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(shelf);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.repeat || event.defaultPrevented || isImeKeyEvent(event)) return;
      if (document.querySelector('[role="dialog"]')) return;
      if (event.target !== document.body && event.target !== document.documentElement) return;
      // Enter is deliberately not claimed here: with nothing focused it used to start a blank
      // canvas, so a stray press (a key left over from another window, a dismissed dialog) added an
      // "Untitled diagram". Quick Draft starts one on Enter when it has focus, like any button.
      if ((event.key === '/' || (namedKey(event).toLowerCase() === 'f' && (event.metaKey || event.ctrlKey))) && currentActions.current.hasDiagrams) {
        event.preventDefault();
        currentActions.current.onBrowse({ kind: 'all' }, true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const focusAfterDelete = useFocusAfterDelete(session.library, (index) => {
    const tiles = rowRef.current?.querySelectorAll<HTMLButtonElement>('.dc-home-draft') ?? [];
    return tiles[Math.min(index, tiles.length - 1)] ?? sheetRef.current;
  });

  // Deleting goes to Recently deleted, with Undo; only where the library's own store can't be used
  // is it asked about and deleted for good, as before.
  const remove = (entry: DraftSummary) => {
    const host = libraryHost();
    const libraryEntry = host?.entry(entry.id);
    // Not listed yet (made a moment ago, while the library waited) is still a browser diagram the
    // library can keep a tombstone for; only a library that can't write asks and deletes for good.
    if (!host || host.snapshot().readOnly || (libraryEntry && !host.removable(libraryEntry))) {
      setDeleting({ ...entry, title: nameOf(entry) });
      return;
    }
    const moved = host.remove([entry.id]).then(async (done) => {
      if (!done) {
        useUiStore.getState().notify('That couldn’t be moved to Recently deleted.', 'error');
        return;
      }
      await session.refreshLibrary();
      useUiStore.getState().notify(`Moved ${nameOf(entry)} to Recently deleted`, 'info', { label: 'Undo', run: () => void host.restore([entry.id]).then(() => session.refreshLibrary()) });
    });
    focusAfterDelete(entry.id, recent.findIndex((candidate) => candidate.id === entry.id), moved);
  };
  const projectRowRef = useRef<HTMLDivElement>(null);
  const rows = () => [rowRef.current, projectRowRef.current].filter((row): row is HTMLDivElement => row !== null);
  const focusRow = () => rows()[0]?.querySelector<HTMLButtonElement>('.dc-home-draft')?.focus();
  /** Arrows walk a row; up and down go between the rows, and up from the first is Quick Draft. */
  const onTileKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    const all = rows();
    const row = all.findIndex((candidate) => candidate.contains(event.currentTarget));
    const tiles = [...(all[row]?.querySelectorAll<HTMLButtonElement>('.dc-home-draft') ?? [])];
    const index = tiles.indexOf(event.currentTarget);
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      const next = tiles[index + (event.key === 'ArrowRight' ? 1 : -1)];
      if (next) { event.preventDefault(); next.focus(); }
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      const to = all[row + (event.key === 'ArrowDown' ? 1 : -1)];
      if (to) (to.querySelector<HTMLButtonElement>('.dc-home-draft') ?? to.querySelector<HTMLButtonElement>('button'))?.focus();
      else if (event.key === 'ArrowUp') sheetRef.current?.focus();
    }
  };

  return (
    <div className="dc-home dc-web-home" ref={rootRef}>
      {/* The page's main landmark, as the Library's own view has. */}
      <main className="dc-home-inner">
        <header className="dc-home-head">
          <LibraryBrand />
          {hasDiagrams && <Button variant="quiet" icon="search" title={`Search the library (${MOD_SYMBOL}K)`} aria-label="Search the library" onClick={() => useUiStore.getState().setUniversalSearchOpen(true)} />}
        </header>
        {notice}
        <WebHomeScene
          start={!drawable ? (
            <p className="dc-web-start dc-web-start-reading">
              <span className="dc-web-start-name">Made for a larger screen</span>{' '}
              <span className="dc-web-start-hint">Draw there. Open and read your diagrams here.</span>
            </p>
          ) : (
            <button ref={sheetRef} type="button" className="dc-web-start"
              onClick={() => void session.newDocument()}
              onKeyDown={(event) => {
                if (event.key !== 'ArrowDown') return;
                event.preventDefault();
                if (rows()[0]?.querySelector('.dc-home-draft')) focusRow();
                else projectRowRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
              }}>
              <span className="dc-web-start-mark" aria-hidden="true"><Icon name="plus" size={28} /></span>
              {/* Named by what it shows, hint included: a name of its own that left the hint out is
                  one a person speaking what they see cannot use. */}
              <span className="dc-web-start-name">Quick Draft<Icon name="forward" size={18} /></span>{' '}
              <span className="dc-web-start-hint">No title needed. Just begin.</span>
            </button>
          )}
          example={<Button variant="quiet" icon="flow" onClick={() => void session.newDocument(undefined, 'example')}>Try an example</Button>}
          importFile={<Button variant="quiet" icon="upload" onClick={onImport} aria-describedby={importHintId}>Import a file</Button>}
        />
        <span id={importHintId} className="dc-sr-only">Opens a .draftcanvas, .json or secure .dcenc file, an editable PNG or SVG export, a Mermaid flowchart, or a library backup ZIP to restore.</span>
        {/* Continue working and Projects together, no tabs: the work first, pinned on top. Labelled
            groups, not nested <section> regions: those crashed Firefox's page on a theme change. */}
        <div className="dc-home-shelf" ref={shelfRef}>
          {hasDiagrams && <div className="dc-home-ledger" role="group" aria-labelledby="dc-home-continue">
            <header className="dc-home-shelf-head">
              <h2 id="dc-home-continue" className="dc-home-shelf-title">Continue working</h2>
              <div className="dc-home-shelf-actions">
                <button type="button" className="dc-home-view-all" onClick={() => onBrowse({ kind: 'all' })}>View all <span>{session.library.length}</span><Icon name="forward" size={13} /></button>
              </div>
            </header>
            <div className="dc-home-shelf-row" ref={rowRef} style={{ gridTemplateColumns: `repeat(${capacity}, minmax(0, 1fr))` }}>
              {recent.slice(0, capacity).map((entry) => {
                const name = nameOf(entry);
                const pinned = snapshot?.entries.find((candidate) => candidate.id === entry.id)?.meta.pinned !== undefined;
                return <div className="dc-home-card" key={entry.id}>
                  {/* Named by what it shows, as the Library's cards are: "Open …" left out the "2 days ago"
                      under the name, which someone speaking what they see could not use (WCAG 2.5.3). The
                      spaces keep the parts of that name apart however it is read; the column hides them. */}
                  <button
                    type="button"
                    className="dc-home-draft"
                    onKeyDown={onTileKey}
                    onClick={() => {
                      // Changes waiting from its sources: it opens on reviewing them, as the tile said.
                      if ((awareness.get(entry.id)?.pending ?? 0) > 0) reviewWhenRead();
                      void session.openDocument(entry.id);
                    }}
                  >
                    <DiagramPreview entryId={entry.id} shape={entry.shape} paper />{' '}<span className="dc-home-draft-name">{name}</span>{' '}
                    <span className="dc-home-draft-meta" data-living={(awareness.get(entry.id)?.pending ?? 0) > 0 ? 'true' : undefined}>
                      {[pinned ? 'Pinned' : '', relativeTime(entry.updatedAt), awarenessWords(awareness.get(entry.id))].filter(Boolean).join(' · ')}
                    </span>
                  </button>
                  {/* Tucked into the paper's corner: there on hover or focus, always there on touch. */}
                  <div className="dc-home-card-actions">
                    <Button icon="pencil" variant="quiet" aria-label={`Rename ${name}`} title="Rename" onPointerEnter={warmModal} onFocus={warmModal} onClick={() => setRenaming({ ...entry, title: name })} />
                    <Button icon="copy" variant="quiet" aria-label={`Duplicate ${name}`} title="Duplicate" onClick={() => void session.duplicateDocument(entry.id)} />
                    <Button icon="trash" variant="quiet" aria-label={`Delete ${name}`} title="Delete" onPointerEnter={warmModal} onFocus={warmModal} onClick={() => remove(entry)} />
                  </div>
                </div>;
              })}
            </div>
          </div>}
          <div className="dc-home-ledger" role="group" aria-labelledby="dc-home-projects">
            <header className="dc-home-shelf-head">
              <h2 id="dc-home-projects" className="dc-home-shelf-title">Projects</h2>
              <div className="dc-home-shelf-actions">
                {session.projects.length > 0 && <Button variant="quiet" icon="plus" onPointerEnter={warmModal} onFocus={warmModal} onClick={() => setCreating(true)}>New project</Button>}
                {session.projects.length > capacity && <button type="button" className="dc-home-view-all" onClick={() => onBrowse({ kind: 'all' })}>View all <span>{session.projects.length}</span><Icon name="forward" size={13} /></button>}
              </div>
            </header>
            <div className="dc-home-shelf-row" ref={projectRowRef} style={{ gridTemplateColumns: `repeat(${capacity}, minmax(0, 1fr))` }}>
              {projects.slice(0, capacity).map((project) => {
                const diagrams = recent.filter((entry) => entry.projectId === project.id);
                // Its cover: the one chosen, else where it starts, else its newest drawing.
                const folio = snapshot?.projects.find((candidate) => candidate.id === project.id)?.folio;
                const cover = diagrams.find((entry) => entry.id === folio?.cover) ?? diagrams.find((entry) => entry.id === folio?.entry) ?? [...diagrams].sort((a, b) => b.updatedAt - a.updatedAt)[0];
                return <button type="button" className="dc-home-draft dc-home-folio" data-stack={Math.min(diagrams.length, 3)} key={project.id} aria-label={`Show the ${project.name} project`} onKeyDown={onTileKey} onClick={() => onBrowse({ kind: 'project', projectId: project.id })}>
                  {cover ? <DiagramPreview entryId={cover.id} shape={cover.shape} /> : <span className="dc-gallery-preview"><Icon name="folder" size={38} /></span>}
                  <span className="dc-home-draft-name">{project.name}</span><span className="dc-home-draft-meta">{diagrams.length ? `${diagrams.length} ${diagrams.length === 1 ? 'diagram' : 'diagrams'}` : 'No diagrams yet'}</span>
                </button>;
              })}
              {session.projects.length === 0 && <div className="dc-home-project-welcome">
                <span className="dc-home-project-art" aria-hidden="true"><Icon name="folder" size={56} /></span>
                <div><h3>A home for related ideas.</h3><p>Keep diagrams together in a project.</p></div>
                <Button variant="quiet" icon="plus" onPointerEnter={warmModal} onFocus={warmModal} onKeyDown={onTileKey} onClick={() => setCreating(true)}>New project</Button>
              </div>}
            </div>
          </div>
        </div>
        {(!session.durable || hasDiagrams) && <div className={session.durable ? 'dc-home-status' : 'dc-home-warn'}><LocalNote durable={session.durable} repository={session.repository} backupWorthwhile={worthBackingUp(session.library)} /></div>}
        {deletedCount > 0 && <button type="button" className="dc-home-view-all dc-home-deleted" onClick={() => onBrowse({ kind: 'deleted' })}>Recently deleted <span>{deletedCount}</span><Icon name="forward" size={13} /></button>}
      </main>
      {creating && <ProjectNameDialog title="New project" submitLabel="Create" submitIcon="plus" initialValue="" onClose={() => setCreating(false)}
        onSubmit={(name) => { void session.createProject(name); setCreating(false); }} />}
      {renaming && <RenameDialog entry={renaming} onClose={() => setRenaming(null)}
        onSubmit={(title) => { void session.renameDocument(renaming.id, title); setRenaming(null); }} />}
      {deleting && <DeleteDialog entry={deleting} onClose={() => setDeleting(null)}
        onConfirm={() => {
          // The trash button the dialog would return focus to is gone with its card, so land on
          // the card that took its place, or on Quick Draft when the shelf is now empty.
          focusAfterDelete(deleting.id, recent.findIndex((entry) => entry.id === deleting.id), session.deleteDocument(deleting.id));
          setDeleting(null);
        }} />}
    </div>
  );
}
