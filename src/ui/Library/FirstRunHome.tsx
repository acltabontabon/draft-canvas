import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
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
import { libraryHost } from '../../host/library';
import { ProjectNameDialog } from './ProjectDialogs';
/** Where a shelf's "View all" opens the Library. */
type LibraryView = { kind: 'recent' | 'all' | 'unorganized' | 'project' | 'deleted'; projectId?: string };
import { useFocusAfterDelete } from './useFocusAfterDelete';
import './home-shelf.css';

type HomeView = 'drafts' | 'recent' | 'projects';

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
  const rootRef = useRef<HTMLDivElement>(null);
  const shelfRef = useRef<HTMLElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const importHintId = useId();
  const [chosen, setChosen] = useState<HomeView | null>(null);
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
  const sources: { id: HomeView; label: string }[] = [
    ...(hasDiagrams ? [{ id: 'drafts' as const, label: 'Drafts' }, { id: 'recent' as const, label: 'Recent' }] : []),
    { id: 'projects', label: 'Projects' },
  ];
  const active = sources.find((source) => source.id === chosen) ?? sources[0]!;
  const showTabs = sources.length > 1;
  const recent = useMemo(() => [...session.library].sort((a, b) => b.updatedAt - a.updatedAt), [session.library]);
  const total = active.id === 'projects' ? session.projects.length : session.library.length;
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
      if ((event.key === '/' || (event.key === 'f' && (event.metaKey || event.ctrlKey))) && currentActions.current.hasDiagrams) {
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
    if (!host || !libraryEntry || !host.removable(libraryEntry)) {
      setDeleting(entry);
      return;
    }
    const moved = host.remove([entry.id]).then(async (done) => {
      if (!done) {
        useUiStore.getState().notify('That couldn’t be moved to Recently deleted.', 'error');
        return;
      }
      await session.refreshLibrary();
      useUiStore.getState().notify(`Moved ${entry.title} to Recently deleted`, 'info', { label: 'Undo', run: () => void host.restore([entry.id]).then(() => session.refreshLibrary()) });
    });
    focusAfterDelete(entry.id, recent.findIndex((candidate) => candidate.id === entry.id), moved);
  };
  const focusRow = () => rowRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
  const onTabKey = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      const next = sources[index + (event.key === 'ArrowRight' ? 1 : -1)];
      if (!next) return;
      event.preventDefault();
      setChosen(next.id);
      rootRef.current?.querySelector<HTMLButtonElement>(`[data-home-source="${next.id}"]`)?.focus();
    } else if (event.key === 'ArrowDown') { event.preventDefault(); focusRow(); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); sheetRef.current?.focus(); }
  };
  const onTileKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    const tiles = [...(rowRef.current?.querySelectorAll<HTMLButtonElement>('.dc-home-draft') ?? [])];
    const index = tiles.indexOf(event.currentTarget);
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      const next = tiles[index + (event.key === 'ArrowRight' ? 1 : -1)];
      if (next) { event.preventDefault(); next.focus(); }
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      (rootRef.current?.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]') ?? sheetRef.current)?.focus();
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
          start={
            <button ref={sheetRef} type="button" className="dc-web-start"
              onClick={() => void session.newDocument()}
              onKeyDown={(event) => {
                if (event.key !== 'ArrowDown') return;
                event.preventDefault();
                const tab = rootRef.current?.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]');
                if (tab) tab.focus(); else focusRow();
              }}>
              <span className="dc-web-start-mark" aria-hidden="true"><Icon name="plus" size={28} /></span>
              {/* Named by what it shows, hint included: a name of its own that left the hint out is
                  one a person speaking what they see cannot use. */}
              <span className="dc-web-start-name">Quick Draft<Icon name="forward" size={18} /></span>{' '}
              <span className="dc-web-start-hint">No title needed. Just begin.</span>
            </button>
          }
          example={<Button variant="quiet" icon="flow" onClick={() => void session.newDocument(undefined, 'example')}>Try an example</Button>}
          importFile={<Button variant="quiet" icon="upload" onClick={onImport} aria-describedby={importHintId}>Import a file</Button>}
        />
        <span id={importHintId} className="dc-sr-only">Opens a .draftcanvas, .json or secure .dcenc file, an editable PNG or SVG export, a Mermaid flowchart, or a library backup ZIP to restore.</span>
        <section className="dc-home-shelf" ref={shelfRef} aria-label="Your sketch shelf">
          <header className="dc-home-shelf-head">
            {showTabs && <div role="tablist" aria-label="Show">
              {sources.map((source, index) => <button key={source.id} type="button" role="tab" id={`dc-home-tab-${source.id}`} data-home-source={source.id}
                aria-selected={active.id === source.id} aria-controls="dc-home-shelf-row" tabIndex={active.id === source.id ? 0 : -1}
                onClick={() => setChosen(source.id)} onKeyDown={(event) => onTabKey(event, index)}>{source.label}</button>)}
            </div>}
            <div className="dc-home-shelf-actions">
              {active.id === 'projects' && total > 0 && <Button variant="quiet" icon="plus" onPointerEnter={warmModal} onFocus={warmModal} onClick={() => setCreating(true)}>New project</Button>}
              {total > 0 && <button type="button" className="dc-home-view-all" onClick={() => onBrowse({ kind: active.id === 'recent' ? 'recent' : 'all' })}>View all <span>{total}</span><Icon name="forward" size={13} /></button>}
            </div>
          </header>
          <div className="dc-home-shelf-row" id="dc-home-shelf-row" ref={rowRef} style={{ gridTemplateColumns: `repeat(${capacity}, minmax(0, 1fr))` }}
            role={showTabs ? 'tabpanel' : 'group'} aria-labelledby={showTabs ? `dc-home-tab-${active.id}` : undefined} aria-label={showTabs ? undefined : active.label}>
            {active.id === 'projects' ? session.projects.slice(0, capacity).map((project) => {
              const diagrams = recent.filter((entry) => entry.projectId === project.id);
              return <button type="button" className="dc-home-draft" key={project.id} aria-label={`Show the ${project.name} project`} onKeyDown={onTileKey} onClick={() => onBrowse({ kind: 'project', projectId: project.id })}>
                {diagrams[0] ? <DiagramPreview entryId={diagrams[0].id} shape={diagrams[0].shape} /> : <span className="dc-gallery-preview"><Icon name="folder" size={38} /></span>}
                <span className="dc-home-draft-name">{project.name}</span><span className="dc-home-draft-meta">{diagrams.length ? `${diagrams.length} ${diagrams.length === 1 ? 'diagram' : 'diagrams'}` : 'No diagrams yet'}</span>
              </button>;
            }) : recent.slice(0, capacity).map((entry) => <div className="dc-home-card" key={entry.id}>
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
                <DiagramPreview entryId={entry.id} shape={entry.shape} paper />{' '}<span className="dc-home-draft-name">{entry.title}</span>{' '}
                <span className="dc-home-draft-meta" data-living={(awareness.get(entry.id)?.pending ?? 0) > 0 ? 'true' : undefined}>
                  {[relativeTime(entry.updatedAt), awarenessWords(awareness.get(entry.id))].filter(Boolean).join(' · ')}
                </span>
              </button>
              {/* Tucked into the paper's corner: there on hover or focus, always there on touch. */}
              <div className="dc-home-card-actions">
                <Button icon="pencil" variant="quiet" aria-label={`Rename ${entry.title}`} title="Rename" onPointerEnter={warmModal} onFocus={warmModal} onClick={() => setRenaming(entry)} />
                <Button icon="copy" variant="quiet" aria-label={`Duplicate ${entry.title}`} title="Duplicate" onClick={() => void session.duplicateDocument(entry.id)} />
                <Button icon="trash" variant="quiet" aria-label={`Delete ${entry.title}`} title="Delete" onPointerEnter={warmModal} onFocus={warmModal} onClick={() => remove(entry)} />
              </div>
            </div>)}
            {active.id === 'projects' && session.projects.length === 0 && <div className="dc-home-project-welcome">
              <span className="dc-home-project-art" aria-hidden="true"><Icon name="folder" size={56} /></span>
              <div><h2>A home for related ideas.</h2><p>Keep diagrams together in a project.</p></div>
              <Button variant="quiet" icon="plus" onPointerEnter={warmModal} onFocus={warmModal} onClick={() => setCreating(true)}>New project</Button>
            </div>}
          </div>
        </section>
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
