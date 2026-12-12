import { useEffect, useState } from 'react';
import { applyStandIn, BY_HAND_CHOICE, cancelStandIn, composeTitle, composingByHand, recompose } from '../../commands/standIn';
import { displayNameFor } from '../../document/factory';
import { isImeKeyEvent, overlayAboveCanvasIsOpen } from '../../lib/isEditableTarget';
import type { StandInReplication } from '../../resilience/plan';
import { useAuthoring } from '../../store/authoring';
import { useEditorStore } from '../../store/editorStore';
import { useUiStore } from '../../store/uiStore';
import { Button } from '../common/Button';

/**
 * The few choices for a replica, a standby or a peer being added, and the decision: the one place
 * it is applied. The canvas shows what would be added where it would go (`ComposePreviewLayer`);
 * this says where that is and what is said of it, and waits. Nothing has happened to the diagram
 * until Add, and Add is a single undo step.
 *
 * Where it goes is always shown, since placement here is part of the meaning. Beside it sit only
 * the choices that matter for the action in hand, each one something the action does not assume: a
 * replica is not taken to be next in line, a copy is not taken to wait or not to, a caller is not
 * taken to reach what is added. The rest is behind one disclosure.
 *
 * Enter adds and Escape cancels from anywhere but a text field. The preview is dropped the moment
 * the room it was worked out from changes. Always mounted, so that dropping it never depends on the
 * bar happening to be on screen.
 */

const COPIES: { value: StandInReplication; label: string; title: string }[] = [
  { value: 'unsaid', label: 'Copies to it', title: 'A copying connector is drawn. Whether a write waits for the copy is left unsaid.' },
  { value: 'sync', label: 'Synchronously', title: 'A write waits for the copy.' },
  { value: 'async', label: 'Asynchronously', title: 'The copy follows the write.' },
  { value: 'none', label: 'No copy', title: 'Nothing is drawn to copy to it.' },
];

export function ComposeBar() {
  const preview = useUiStore((state) => state.composePreview);
  const document = useEditorStore((state) => state.document);
  const path = useEditorStore((state) => state.path);
  const editing = useAuthoring();
  const locked = useUiStore((state) => Boolean(state.readOnly || state.flowTrace));
  const editable = editing && !locked;
  const stale = preview !== null && (!editable || document !== preview.base || path !== preview.path);
  const [more, setMore] = useState(false);

  useEffect(() => {
    if (stale) useUiStore.getState().setComposePreview(null);
  }, [stale]);

  useEffect(() => {
    if (!preview) {
      setMore(false);
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      // A dialog, the palette or a menu over the canvas owns these keys while it is up.
      if (isImeKeyEvent(event) || overlayAboveCanvasIsOpen()) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
      if (event.key === 'Enter' && !(target instanceof HTMLButtonElement) && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        event.stopPropagation();
        applyStandIn();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        cancelStandIn();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [preview]);

  if (!preview || stale) return null;
  const byHand = composingByHand(preview);
  const stateful = preview.base.nodes.some((node) => preview.of.includes(node.id) && (node.type === 'database' || node.type === 'queue'));
  const callerNames = preview.callers.map((id) => {
    const node = preview.base.nodes.find((entry) => entry.id === id);
    return node ? displayNameFor(node) : '';
  }).filter(Boolean);
  const pathLabel = callerNames.length === 0 ? '' : `Path from ${callerNames.length <= 2 ? callerNames.join(' and ') : `${callerNames.length} callers`}`;
  const copies = preview.as !== 'peer' && stateful;
  // The choice that matters most for each action sits in the bar; the others wait behind "More".
  const showTakeOver = preview.as === 'replica';
  const showCopiesInBar = copies && preview.as === 'replica';
  const showPathInBar = pathLabel !== '' && preview.as !== 'replica';
  const hidden = (copies && !showCopiesInBar) || (pathLabel !== '' && !showPathInBar);

  const copyControl = copies && (
    <label className="dc-compose-field" title={COPIES.find((entry) => entry.value === preview.replication)?.title}>
      <span>Copy</span>
      <select value={preview.replication} onChange={(event) => recompose({ replication: event.target.value as StandInReplication })}>
        {COPIES.map((entry) => (
          <option key={entry.value} value={entry.value}>{entry.label}</option>
        ))}
      </select>
    </label>
  );
  const pathControl = pathLabel !== '' && (
    <button
      type="button"
      className="dc-compose-toggle"
      aria-pressed={preview.paths}
      title={preview.as === 'peer' ? 'Draw the route these already use to what is added as well. Not assumed.' : 'Draw a path held in reserve to what is added. Not assumed.'}
      onClick={() => recompose({ paths: !preview.paths })}
    >
      {pathLabel}
    </button>
  );

  return (
    <div className="dc-tidy-bar dc-compose-bar" role="region" aria-label={`${composeTitle(preview)} preview`}>
      <div className="dc-compose-row">
        <span className="dc-tidy-bar-text" role="status">
          <strong>{composeTitle(preview)}</strong>
          {preview.refused && <span className="dc-tidy-bar-summary">{preview.refused}</span>}
          {byHand && !preview.view && !preview.refused && <span className="dc-tidy-bar-summary">Click where it goes.</span>}
        </span>
        <span className="dc-tidy-bar-actions">
          <Button variant="quiet" title="Keep the diagram as it is (Esc)" onClick={() => cancelStandIn()}>
            Cancel
          </Button>
          <Button variant="solid" disabled={!preview.view} title="Add it as one undo step (Enter)" onClick={() => applyStandIn()}>
            Add
          </Button>
        </span>
      </div>
      <div className="dc-compose-row dc-compose-choices">
        <div className="dc-compose-places" role="group" aria-label="Where it goes">
          {preview.choices.map((choice) => (
            <button key={choice.key} type="button" aria-pressed={preview.choice === choice.key} onClick={() => recompose({ choice: choice.key })}>
              {choice.label}
            </button>
          ))}
          <button type="button" aria-pressed={byHand} title="Click on the canvas where it goes" onClick={() => recompose({ choice: BY_HAND_CHOICE })}>
            By hand
          </button>
        </div>
        {showTakeOver && (
          <button
            type="button"
            className="dc-compose-toggle"
            aria-pressed={preview.canTakeOver}
            title="Say that this replica can take over from what it copies. Not assumed: a replica may be for reading or reporting only."
            onClick={() => recompose({ canTakeOver: !preview.canTakeOver })}
          >
            Can take over
          </button>
        )}
        {showCopiesInBar && copyControl}
        {showPathInBar && pathControl}
        {hidden && (
          <button type="button" className="dc-compose-more" aria-expanded={more} onClick={() => setMore(!more)}>
            {more ? 'Less' : 'More'}
          </button>
        )}
      </div>
      {hidden && more && (
        <div className="dc-compose-row dc-compose-choices">
          {!showCopiesInBar && copyControl}
          {!showPathInBar && pathControl}
        </div>
      )}
    </div>
  );
}
