import { useEffect, useRef } from 'react';
import { useReactFlow } from '@xyflow/react';
import { placingNote } from '../../commands/appearances';
import { focusCanvas } from '../../canvas/canvasFocus';
import { forgetTrail, stepTrail, trailState } from '../../commands/travel';
import type { CommandContext } from '../../commands/types';
import { nodeIndex } from '../../store/selectors';
import { junctionOf } from '../../junctions/groups';
import { EMPTY_PLACES, holdsJump } from '../../depth/history';
import { fileOf, useEditorStore } from '../../store/editorStore';
import { useUiStore } from '../../store/uiStore';
import { Icon } from '../common/Icon';
import { Tooltip, TooltipGroup } from '../common/Tooltip';

/**
 * The way back from a jump (a Junction followed, a part followed to where else it is drawn, a
 * search result or a finding in another view), and forward again.
 *
 * It exists only while there is somewhere to go and a jump took you there: nothing is added to the
 * canvas until one has been made, and Close forgets the history and takes the bar with it. Stepping
 * into a shape and back out is on the same history, and Back and Forward go through those places
 * too once the bar is here; alone, they ask for no bar, since ⌘↑ is already the way back
 * (`holdsJump`). Each button says where it leads. It stays through a presentation, where it is how
 * a presenter returns to the story, and steps back with the rest of the chrome when Appearance
 * takes the editor over (`data-studio`).
 */
export function JunctionTrail({ buildCommandContext }: { buildCommandContext: () => CommandContext }) {
  const documentId = useEditorStore((state) => state.document.metadata.id);
  const places = useUiStore((state) => state.places);
  const presenting = useEditorStore((state) => state.mode === 'present');
  // A history laid in another diagram is not this one's: it is dropped as soon as this one is on screen.
  useEffect(() => {
    if (places.documentId !== null && places.documentId !== documentId) useUiStore.getState().setPlaces(EMPTY_PLACES);
  }, [places.documentId, documentId]);

  const bar = useRef<HTMLElement>(null);
  const { back, forward } = trailState({ editor: useEditorStore.getState(), ui: useUiStore.getState() });
  if ((!back && !forward) || !holdsJump(places, documentId)) return null;
  // At either end of the history the button pressed turns off, and a button turned off lets the
  // keyboard drop to the page: it goes to the way that is left, or to the canvas when the bar goes.
  const step = (by: -1 | 1) =>
    void stepTrail(buildCommandContext(), by).finally(() =>
      requestAnimationFrame(() => {
        if (document.activeElement && document.activeElement !== document.body) return;
        const left = bar.current?.querySelector<HTMLButtonElement>('.dc-junction-trail-step:not(:disabled)');
        if (left) left.focus({ preventScroll: true });
        else focusCanvas();
      }),
    );
  const forget = () => {
    forgetTrail();
    focusCanvas();
  };

  return (
    <nav ref={bar} className="dc-junction-trail" aria-label="Where you have been" data-presenting={presenting ? 'true' : undefined}>
      <TooltipGroup>
        <Tooltip content={{ title: back ? `Back to ${back.label}` : 'Nothing to go back to', shortcut: 'Shift G' }}>
          {(tip) => (
            <button type="button" className="dc-junction-trail-step" {...tip} disabled={!back} aria-label={back ? `Go back to ${back.label}` : 'Go back'} onClick={() => step(-1)}>
              <Icon name="arrowLeft" size={14} />
              {back && <span className="dc-junction-trail-label">{back.label}</span>}
            </button>
          )}
        </Tooltip>
        <Tooltip content={{ title: forward ? `Forward to ${forward.label}` : 'Nothing to go forward to', shortcut: 'Alt G' }}>
          {(tip) => (
            <button type="button" className="dc-junction-trail-step" {...tip} disabled={!forward} aria-label={forward ? `Go forward to ${forward.label}` : 'Go forward'} onClick={() => step(1)}>
              {/* With nowhere back to go, forward is the one way there is, and says where it leads. */}
              {forward && !back && <span className="dc-junction-trail-label">{forward.label}</span>}
              <Icon name="forward" size={14} />
            </button>
          )}
        </Tooltip>
        <Tooltip content={{ title: 'Forget where I have been' }}>
          {(tip) => (
            <button type="button" className="dc-junction-trail-close" {...tip} aria-label="Forget where you have been" onClick={forget}>
              <Icon name="close" size={12} />
            </button>
          )}
        </Tooltip>
      </TooltipGroup>
    </nav>
  );
}

/**
 * Something in hand (`uiStore.junctionPlacing`): a linked Junction's counterpart, or a part being
 * drawn in another view. One bar for both, since only one thing is in hand at a time; it stays
 * through a move to another room, which is where either is usually wanted.
 */
export function JunctionPlacing() {
  const part = useUiStore((state) => state.junctionPlacing?.part === true);
  return part ? <PartInHand /> : <CounterpartInHand />;
}

/**
 * A part in hand: says where to take it, and once it is somewhere it can go, that a click places
 * it; where it cannot go, why. The box it will take follows the pointer only in a view that will
 * take it, so a click that would place nothing is never made to look like one that would.
 */
function PartInHand() {
  const sourceId = useUiStore((state) => state.junctionPlacing?.sourceId);
  const { getZoom } = useReactFlow();
  const ghostRef = useRef<HTMLSpanElement>(null);

  // Read from the whole file: the person has usually changed rooms since picking it up. One
  // remembered answer (`placingNote`), the same object until what it says changes, so the bar is
  // drawn again when the view starts or stops taking the part and not on every edit or drag.
  const note = useEditorStore((state) => (sourceId ? placingNote(state, sourceId) : null));

  // The part was deleted while it was in hand: there is nothing left to place.
  useEffect(() => {
    if (sourceId && !note) useUiStore.getState().setJunctionPlacing(null);
  }, [sourceId, note]);

  const placeable = note !== null && note.refusal === null;
  const width = note?.width ?? 0;
  const height = note?.height ?? 0;
  useEffect(() => {
    if (!placeable || !width || !height) return;
    const onMove = (event: PointerEvent) => {
      const ghost = ghostRef.current;
      if (!ghost) return;
      const over = event.target instanceof Element && event.target.closest('.react-flow__pane, .react-flow__node') !== null;
      const zoom = getZoom();
      ghost.style.opacity = over ? '1' : '0';
      ghost.style.width = `${width * zoom}px`;
      ghost.style.height = `${height * zoom}px`;
      ghost.style.transform = `translate(${event.clientX - (width * zoom) / 2}px, ${event.clientY - (height * zoom) / 2}px)`;
    };
    window.addEventListener('pointermove', onMove);
    return () => window.removeEventListener('pointermove', onMove);
  }, [placeable, width, height, getZoom]);

  if (!note) return null;
  const name = <strong>{note.name}</strong>;
  return (
    <>
      <div className="dc-junction-placing" role="status" data-part="true" data-refused={note.refusal ?? undefined}>
        <span className="dc-same-placing-glyph" aria-hidden="true" />
        <span>
          {note.refusal === null ? (
            <>Click to place {name} here</>
          ) : note.refusal === 'own-view' ? (
            <>Go to the view where {name} should also appear, then click to place it</>
          ) : (
            <>
              {name} {note.says}
            </>
          )}
        </span>
        {/* For someone who got here without a pointer: said, since the bar has room to show one key. */}
        <span className="dc-sr-only">{placeable ? '. Press Enter to place it in the middle of this view, or Escape to stop.' : '. Press Escape to stop.'}</span>
        <kbd aria-hidden="true">Esc</kbd>
      </div>
      {placeable && <span ref={ghostRef} className="dc-junction-ghost" data-part="true" aria-hidden="true" />}
    </>
  );
}

/**
 * A counterpart in hand: says what the next click will do, and draws the Junction under the pointer
 * so where it will land is seen before it is put down. Written to the DOM directly — a pointer
 * move must not become a React render — and removed the moment the placing ends.
 */
function CounterpartInHand() {
  const placing = useUiStore((state) => state.junctionPlacing);
  const document = useEditorStore((state) => state.document);
  const path = useEditorStore((state) => state.path);
  const outer = useEditorStore((state) => state.outer);
  const { getZoom } = useReactFlow();
  const ghostRef = useRef<HTMLSpanElement>(null);

  // Where the source is drawn, or anywhere else in the file: the user may have changed rooms.
  const source = placing ? (nodeIndex(document.nodes).get(placing.sourceId) ?? junctionOf(fileOf({ document, path, outer }), placing.sourceId)?.node) : undefined;

  // The Junction it was to be linked to is gone: there is nothing left to place.
  useEffect(() => {
    if (placing && !source) useUiStore.getState().setJunctionPlacing(null);
  }, [placing, source]);

  const size = source ? Math.max(source.width, source.height) : 0;
  useEffect(() => {
    if (!placing || !size) return;
    const onMove = (event: PointerEvent) => {
      const ghost = ghostRef.current;
      if (!ghost) return;
      const over = event.target instanceof Element && event.target.closest('.react-flow__pane, .react-flow__node') !== null;
      const drawn = size * getZoom();
      ghost.style.opacity = over ? '1' : '0';
      ghost.style.width = `${drawn}px`;
      ghost.style.height = `${drawn}px`;
      ghost.style.transform = `translate(${event.clientX - drawn / 2}px, ${event.clientY - drawn / 2}px)`;
    };
    window.addEventListener('pointermove', onMove);
    return () => window.removeEventListener('pointermove', onMove);
  }, [placing, size, getZoom]);

  if (!placing || !source) return null;
  const label = source.text?.trim();
  return (
    <>
      <div className="dc-junction-placing" role="status">
        <span className="dc-junction-placing-glyph" aria-hidden="true">
          {label?.slice(0, 3)}
        </span>
        <span>
          Click where {label ? <strong>{label}</strong> : 'this junction'} continues
        </span>
        <kbd>Esc</kbd>
      </div>
      <span ref={ghostRef} className="dc-junction-ghost" aria-hidden="true" />
    </>
  );
}
