import { cloneDocumentAsNew } from '../../document/factory';
import { useMemo } from 'react';
import { createPortal } from 'react-dom';
import type { LibraryEntry } from '../../library/types';
import { awarenessWords } from '../../living/review';
import { reviewWhenRead } from '../../store/living/review';
import { Button } from '../../ui/common/Button';
import { warmExplorer } from './DesktopExplorer';
import { LibraryBrand } from '../../ui/Library/LibraryBrand';
import { LibraryWorkspace } from '../../ui/Library/workspace/LibraryWorkspace';
import type { WorkspaceActions } from '../../ui/Library/workspace/actions';
import { DesktopError, type Handle } from '../api';
import type { DesktopController } from '../controller';
import { sourceKeyOf } from '../sources';
import { desktopStore, type DesktopState, type FileTarget } from '../store';
import { folderOfPath, resolveFileTarget } from './fileTargets';
import { useTileDrag } from './useTileDrag';

/** A library entry as the shell's file target: a project's file, by its place. Drafts are not files. */
function fileOf(entry: LibraryEntry): FileTarget | null {
  return entry.origin === 'file' && entry.relPath ? { kind: 'project', project: entry.root, relPath: entry.relPath, name: entry.name } : null;
}

/**
 * The desktop's Library: the shared one (`ui/Library/workspace/`) over the shell's library, with
 * what only files have. A file is renamed, moved (also by dropping its card on a project in the
 * rail) and shown in its folder; a draft is discarded after the shell asks; a project is scanned
 * again, forgotten (its files stay) or given a new canvas in the folder on screen.
 */
export function DeskLibrary({ state, controller, onClose, onAddProject }: { state: DesktopState; controller: DesktopController; onClose: () => void; onAddProject: () => void }) {
  // What its connected sources said: a draft's from what the device keeps, a project file's from its scan.
  const livingOf = (entry: LibraryEntry) =>
    entry.draft
      ? state.awareness.get(sourceKeyOf({ kind: 'draft', recoveryId: entry.draft }))
      : state.projects.find((project) => project.info.handle === entry.root)?.files.find((file) => file.relPath === entry.relPath)?.living;
  const canDrop = (entry: LibraryEntry, project: Handle) => {
    const file = fileOf(entry);
    const target = file && resolveFileTarget(file, state, controller);
    const into = state.projects.find((candidate) => candidate.info.handle === project);
    return Boolean(target && into && into.status !== 'missing' && folderOfPath(target.fromPath) !== into.info.displayPath);
  };
  const { drag, ghostRef, onPointerDown } = useTileDrag<LibraryEntry>({
    canDrop,
    onDrop: (entry, project, source) => {
      const file = fileOf(entry);
      const target = file && resolveFileTarget(file, state, controller);
      if (!file || !target) return;
      source.dataset.moving = '';
      target.move(project, false).catch((error: unknown) => {
        delete source.dataset.moving;
        desktopStore.update({
          moveTarget:
            error instanceof DesktopError && error.kind === 'AlreadyExists'
              ? { file, clash: project }
              : { file, failed: { project, message: error instanceof DesktopError ? error.message : 'Draft Canvas couldn’t move that file.' } },
        });
      });
    },
  });

  const actions = useMemo<WorkspaceActions>(
    () => ({
      newDiagram: (project) => void (project ? controller.newCanvasIn(project) : controller.newQuickDraft()),
      beforeOpen: (entry) => {
        if ((livingOf(entry)?.pending ?? 0) > 0) reviewWhenRead();
      },
      rename: (entry) => {
        const file = fileOf(entry);
        if (file) desktopStore.update({ renameTarget: file });
      },
      moveToProject: (entry) => {
        const file = fileOf(entry);
        if (file) desktopStore.update({ moveTarget: { file } });
      },
      reveal: (entry) => {
        if (entry.relPath && entry.origin === 'file') void controller.revealProjectFile(entry.root, entry.relPath);
      },
      trash: (entry) => {
        if (entry.origin === 'file' && entry.relPath) void controller.trashProjectFile(entry.root, entry.relPath);
      },
      noteOf: (entry) => awarenessWords(livingOf(entry)) || null,
      needsAttention: (entry) => (livingOf(entry)?.pending ?? 0) > 0,
      // A saved version opens as a new Quick Draft; the file it came from is untouched.
      openVersionCopy: (_entry, document, title) => void controller.newQuickDraft(cloneDocumentAsNew(document, title)),
      header: (
        <Button variant="quiet" icon="folder" onPointerEnter={warmExplorer} onFocus={warmExplorer} onClick={onAddProject}>
          Add project…
        </Button>
      ),
      // The files opened lately are the shell's list: forgetting them is offered where they are listed.
      ...(state.recents.some((item) => item.kind === 'file')
        ? {
            recentTools: (
              <Button variant="quiet" onClick={() => void controller.clearRecents()}>
                Clear recent
              </Button>
            ),
          }
        : {}),
      projectTools: (project, folder) => (
        <>
          <Button variant="quiet" icon="plus" onClick={() => void controller.newCanvasIn(project, folder ?? '')}>
            New canvas here
          </Button>
          <Button variant="quiet" icon="refresh" onClick={() => void controller.scanProjects([project], { again: true })}>
            Scan again
          </Button>
          <Button variant="quiet" onClick={() => void controller.forgetProject(project)}>
            Remove from Home
          </Button>
        </>
      ),
      drag: {
        onPointerDown: (event, entry, element) => {
          if ((event.target as HTMLElement).closest('.dc-ws-card-check, .dc-ws-card-more') || !fileOf(entry)) return;
          onPointerDown(event, entry, element);
        },
        ghost: null,
        dropState: (project) => (!drag ? undefined : drag.armed === project ? 'armed' : canDrop(drag.item, project) ? 'accepts' : 'refuses'),
      },
    }),
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [state, controller, onAddProject, onPointerDown, drag],
  );
  const ghostHost = typeof document === 'undefined' ? null : document.body;
  return (
    <>
      <LibraryWorkspace actions={actions} brand={<LibraryBrand />} onClose={onClose} />
      {drag &&
        ghostHost &&
        createPortal(
          <div className="dc-move-ghost dc-ws-ghost" ref={ghostRef} aria-hidden="true">
            {drag.item.name}
          </div>,
          ghostHost,
        )}
    </>
  );
}
