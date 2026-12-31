import { useReactFlow, useViewportStore as useReactFlowStore, type Viewport } from '@xyflow/react';
import { Fragment, useEffect, useRef, useState } from 'react';
import { CAMERA_MS } from '../../../camera/moves';
import { focusBoundsInView } from '../../../commands/search';
import { samePath } from '../../../depth/tree';
import { shownNodes } from '../../../document/folding';
import { boundsOf } from '../../../document/geometry';
import { motionMs } from '../../../lib/motion';
import { isImeKeyEvent, overlayAboveCanvasIsOpen } from '../../../lib/isEditableTarget';
import { isInteracting, useEditorStore } from '../../../store/editorStore';
import { useUiStore } from '../../../store/uiStore';
import { useAuthoring } from '../../../store/authoring';
import { Button } from '../../common/Button';
import { cancelPreview, commitPreview, previewWords } from './actions';
import { useShowBesidePanel } from './showBeside';

/**
 * Add or Cancel for what a person chose from a connected source: the ghost on the canvas
 * (`SourcePreviewLayer`) is what would be added, and nothing is until Add, which is one undo step.
 * Shapes that were already there do not move.
 *
 * The preview is of one diagram: an edit under it (an undo, a collaborator, the person's own)
 * drops it, as `ArrangeBar` drops its own. Enter adds and Escape cancels from anywhere but a text
 * field, a dialog or a menu.
 *
 * The camera is the preview's to move and so the preview's to put back, as it is Arrange's: new
 * shapes are put where there is room, which is often off screen, so the view is fitted to the
 * diagram as it would be. Cancel returns to the view the person had; Add moves it so that what was
 * added is beside the Sources panel and not under it (`showBeside.ts`), and selects nothing. The
 * panel steps aside while the preview is up (`SourcesPanel`): the diagram is what is being judged.
 */
export function SourcePreviewBar() {
  const preview = useUiStore((state) => state.sourcePreview);
  const authoring = useAuthoring();
  const stale = useEditorStore((state) => preview !== null && (state.revision !== preview.revision || !authoring));
  const locked = useUiStore((state) => Boolean(state.readOnly || state.flowTrace));
  const [busy, setBusy] = useState(false);
  const { setViewport, getViewport } = useReactFlow();
  const showBeside = useShowBesidePanel();
  const viewWidth = useReactFlowStore((state) => state.width);
  const viewHeight = useReactFlowStore((state) => state.height);
  /** The view the person had when the preview opened, in the room it opened in. */
  const origin = useRef<Viewport | null>(null);
  // Which preview's notes were asked for in full: another preview starts from the one line again.
  const [notesOf, setNotesOf] = useState<unknown>(null);
  const allNotes = preview !== null && notesOf === preview;
  const goBack = () => {
    const now = useUiStore.getState().sourcePreview;
    // Taken inside a shape to see it: the way back out puts the camera back itself. And looked
    // into another view since: the camera there is the person's own.
    if (origin.current && now && !now.inside && samePath(useEditorStore.getState().path, now.path)) void setViewport(origin.current, { duration: motionMs(CAMERA_MS.nudge) });
  };

  useEffect(() => {
    if (!preview) {
      origin.current = null;
      return;
    }
    if (preview.committing || !samePath(useEditorStore.getState().path, preview.path)) return;
    origin.current ??= getViewport();
    focusBoundsInView({ viewWidth, viewHeight, setViewport }, boundsOf(shownNodes(preview.nodes)));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- framed once per preview, not on every pane resize
  }, [preview]);

  useEffect(() => {
    if (!preview || preview.committing || !(stale || locked)) return;
    // The diagram changed under the preview: the view goes back with it. Not `cancelPreview`: the
    // person is in whichever room the change left them, and stays there.
    goBack();
    useUiStore.getState().setSourcePreview(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- acts once, when the preview goes stale
  }, [preview, stale, locked]);

  const cancel = () => {
    goBack();
    void cancelPreview();
  };

  const add = async () => {
    if (busy) return;
    // A drag in progress holds the diagram: the preview stays up until it is let go.
    if (isInteracting()) return useUiStore.getState().notify('Finish what you are dragging first, then add.');
    setBusy(true);
    try {
      const added = await commitPreview();
      // The panel comes back as the preview goes: what was added is moved clear of it, so the
      // person is looking at it and not at the panel over it.
      if (added && added.length > 0) void showBeside(added);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!preview) return;
    const onKey = (event: KeyboardEvent) => {
      if (isImeKeyEvent(event) || overlayAboveCanvasIsOpen()) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
      if (event.key === 'Enter' && !(target instanceof HTMLButtonElement) && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        event.stopPropagation();
        void add();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (!useUiStore.getState().sourcePreview?.committing) cancel();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `add` reads the preview afresh
  }, [preview]);

  if (!preview || locked || (stale && !preview.committing)) return null;
  const notes = preview.notes ?? [];
  return (
    <Fragment>
      <div className="dc-tidy-bar dc-sources-bar" role="region" aria-label="Add from source preview">
        <span className="dc-tidy-bar-text" role="status">
          {preview.title ? (
            <>
              <strong>{preview.title}</strong>
              <span className="dc-tidy-bar-summary">{previewWords(preview)}</span>
            </>
          ) : (
            <strong>{previewWords(preview)}</strong>
          )}
          {/* The view on screen shows only its own part. A view inside a shape that is there can be
              looked into now; one inside a shape that is itself new has nowhere to look yet. */}
          {preview.within && <span className="dc-tidy-bar-summary">{preview.within.unseen ? 'Look inside after adding' : 'Look inside to see them'}</span>}
        </span>
        <span className="dc-tidy-bar-actions">
          <Button variant="quiet" disabled={busy} title="Add nothing (Esc)" onClick={cancel}>
            Cancel
          </Button>
          <Button variant="solid" disabled={busy} aria-busy={busy || undefined} title="Add these as one undo step (Enter)" onClick={() => void add()}>
            Add
          </Button>
        </span>
      </div>
      {notes.length > 0 && (
        <div className="dc-tidy-bar-notes dc-sources-bar-notes" role="status">
          Some of it is placed differently: {allNotes || notes.length === 1 ? notes.join(' ') : notes[0]}
          {!allNotes && notes.length > 1 && (
            <>
              {' '}
              <button type="button" className="dc-sources-inline" aria-expanded={false} onClick={() => setNotesOf(preview)}>
                and {notes.length - 1} more
              </button>
            </>
          )}
        </div>
      )}
    </Fragment>
  );
}
