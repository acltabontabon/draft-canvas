import { cloneDocumentAsNew } from '../../document/factory';
import { useMemo } from 'react';
import { createPortal } from 'react-dom';
import type { LibraryEntry } from '../../library/types';
import { awarenessWords } from '../../living/review';
import { reviewWhenRead } from '../../store/living/review';
import { warmExplorer } from './DesktopExplorer';
import { LibraryBrand } from '../../ui/Library/LibraryBrand';
import { LibraryWorkspace } from '../../ui/Library/workspace/LibraryWorkspace';
import type { WorkspaceActions } from '../../ui/Library/workspace/actions';
import { libraryHost } from '../../host/library';
import { DesktopError, type Handle } from '../api';
import type { DesktopLibrary } from '../libraryHost';
import type { DesktopController } from '../controller';
import { projectFilePath } from '../paths';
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
 * sidebar) and shown in its folder; a draft is discarded after the shell asks. A project's folder is
 * kept in step by the controller (watching, coming back to the window, and a look when it comes into
 * view), so nothing here asks a person to scan; Refresh in its menu is the way out when something was
 * missed, and Disconnect takes it off the list and leaves its files.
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

  // Files with edits that were never saved to them: the shell kept those when the app closed, and
  // names each by where it is, as Home's shelf does.
  const unsaved = new Set(state.recovery.flatMap((entry) => (entry.origin.kind === 'file' ? [entry.origin.displayPath] : [])));
  const hasUnsaved = (entry: LibraryEntry) => {
    const folder = entry.origin === 'file' && entry.relPath !== undefined ? state.projects.find((project) => project.info.handle === entry.root)?.info.displayPath : undefined;
    return folder !== undefined && unsaved.has(projectFilePath(folder, entry.relPath!));
  };
  const actions = useMemo<WorkspaceActions>(
    () => ({
      // In the project on screen, in the folder on screen; anywhere else a Quick Draft, saved where a person says.
      newDiagram: (place) => void (place ? controller.newCanvasIn(place.project, place.folder ?? '') : controller.newQuickDraft()),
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
      // Edits to a file that were never saved (kept by the shell when the app closed): said before anything else.
      noteOf: (entry) => [hasUnsaved(entry) ? 'Unsaved changes' : '', awarenessWords(livingOf(entry))].filter(Boolean).join(' · ') || null,
      needsAttention: (entry) => (livingOf(entry)?.pending ?? 0) > 0,
      // A saved version opens as a new Quick Draft; the file it came from is untouched.
      openVersionCopy: (_entry, document, title) => void controller.newQuickDraft(cloneDocumentAsNew(document, title)),
      addProject: { label: 'Add project…', run: onAddProject, warm: warmExplorer },
      // The files opened lately are the shell's list: forgetting them is offered where they are listed.
      ...(state.recents.some((item) => item.kind === 'file') ? { recentMenu: [{ label: 'Clear recent', run: () => void controller.clearRecents() }] } : {}),
      visitProject: (project) => controller.visitProject(project),
      // Asked for by a person: the folder is listed again and the library looks too, even when the
      // listing came back the same (which otherwise tells the library there is nothing to do).
      refreshProject: (project) => void controller.scanProjects([project], { again: true }).then(() => (libraryHost() as DesktopLibrary | null)?.scan(project)),
      projectPath: (project) => state.projects.find((candidate) => candidate.info.handle === project)?.info.displayPath,
      projectMenu: (project) => [{ label: 'Disconnect project…', careful: true, run: () => void controller.disconnectProject(project) }],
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
