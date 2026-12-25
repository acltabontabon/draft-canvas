import { Fragment, useEffect, useRef, useState, type CSSProperties } from 'react';
import { shownShortcut, useKeymap } from '../../commands/keymap';
import { isCanvasEmpty } from '../../document/operations';
import { MOD_SYMBOL, plainShortcut } from '../../lib/platform';
import { DEV_PRESETS, type Preset } from '../../lib/presets';
import { fileOf, useEditorStore, viewLevel } from '../../store/editorStore';
import { useUiStore } from '../../store/uiStore';
import { useAuthoring } from '../../store/authoring';
import { ownerAt, viewOf } from '../../depth/tree';
import { looksLikeSystemOverview } from '../../depth/level';
import { displayNameFor } from '../../document/factory';
import { StarterTile } from '../Library/StarterTile';
import { InkedWords } from '../Library/InkedWords';
import { prefersReducedMotion } from '../../lib/motion';
import { useShallow } from 'zustand/react/shallow';
import { useGalleryStore } from '../../store/galleryStore';
import '../Gallery/starters.css';

/** How long the layer lingers after the canvas stops being empty, matching `canvas.css`. */
const EXIT_MS = 170;

/**
 * A quiet invitation above five small architecture sketches. `StarterTile` draws the catalog's
 * real topologies; the full collection is a click away, or searchable in the command palette.
 *
 * Only the controls take pointer events; the surrounding copy is decoration over a canvas that
 * must stay double-clickable everywhere else.
 */
interface EmptyStateProps {
  /** Runs the palette's own starter command — see `EditorScreen`. */
  onAddStarter: (id: string) => void;
  /** Puts a shape down the way its key does. */
  onPlace: (preset: Preset) => void;
}

/** The shapes most diagrams begin with, each said by its key and pressed as well as typed. */
const FIRST_SHAPES = ['service', 'database', 'queue'].map((id) => DEV_PRESETS.find((preset) => preset.id === id)!);

export function EmptyState({ onAddStarter, onPlace }: EmptyStateProps) {
  const empty = useEditorStore((state) => isCanvasEmpty(state.document));
  const authoring = useAuthoring();
  const armed = useUiStore((state) => state.armed);
  // A change shown before it is written (rows ticked in a source, an agent's work, a proposal under
  // review) is drawn on this same canvas: the invitation showed through its shapes until it was
  // added, as if nothing were there. Nothing is in the document yet, but the page is not blank. Nor is
  // it with an earlier version on it, which is just what somebody opens after deleting everything.
  const previewing = useUiStore((state) => state.sourcePreview !== null || state.agentPreview !== null || state.proposalPreview !== null || state.historyLens);
  // Choosing a tool hands the whole canvas back to drawing, including the space under the cards.
  const visible = empty && authoring && armed === null && !previewing;
  /** The shape whose inside this is, when the canvas is showing one. */
  const insideOf = useEditorStore((state) => {
    if (state.path.length === 0) return null;
    const owner = ownerAt(fileOf(state), state.path);
    return owner ? displayNameFor(owner) : 'this shape';
  });

  /*
   * `lingering` holds the layer on screen for one fade after the canvas stops being empty. Driven
   * by the store rather than by anything a user did here, so there is no earlier place to derive it.
   */
  const [lingering, setLingering] = useState(false);
  const wasVisible = useRef(visible);

  /* oxlint-disable react/set-state-in-effect -- what changed is a store transition, not an event
     this component handled, so there is no earlier place to derive the flag from. */
  useEffect(() => {
    const left = wasVisible.current && !visible;
    wasVisible.current = visible;
    if (visible) return;
    // Only something that was actually on screen has anything to fade out — mounting into
    // a full canvas, or into present mode, must not fade in a layer nobody saw.
    if (!left || prefersReducedMotion()) return;
    setLingering(true);
    const timer = setTimeout(() => setLingering(false), EXIT_MS);
    return () => clearTimeout(timer);
  }, [visible]);
  /* oxlint-enable react/set-state-in-effect */

  const mounted = visible || lingering;
  if (!mounted) return null;
  // Inside a shape the question is narrower, and so is the answer: this is one system's insides,
  // not a blank page, and offering a whole architecture to drop in here would be answering a
  // question nobody asked. Just the room's own name and what belongs in it.
  if (insideOf) return <EmptyRoom name={insideOf} leaving={!visible} />;
  return <EmptyCanvas onAddStarter={onAddStarter} onPlace={onPlace} leaving={!visible} />;
}

/** The empty inside of a shape: its name, and the one question worth answering there. */
function EmptyRoom({ name, leaving }: { name: string; leaving: boolean }) {
  return (
    <div className="dc-empty dc-empty-room" data-leaving={leaving ? 'true' : undefined}>
      <span className="dc-empty-crops" aria-hidden="true">
        <span data-at="nw" />
        <span data-at="ne" />
        <span data-at="se" />
        <span data-at="sw" />
      </span>
      <div className="dc-empty-room-note">
        <p className="dc-empty-title">What runs inside {name}?</p>
        <p className="dc-empty-hint">
          Draw it here. {MOD_SYMBOL}↑ goes back out.
        </p>
        <ContextOffer />
      </div>
    </div>
  );
}

/**
 * The one question Draft Canvas ever asks about what a canvas is showing.
 *
 * Only here, only where the drawing outside is shaped like a system overview, and only while
 * nothing has been said about it — so it is an offer to name what someone has already drawn, not a
 * guess acted on behind their back. Answering yes says it of the canvas outside, which is what the
 * claim was about; this room then derives Containers from it, and the status bar says so. Saying
 * no puts it away for the session and nothing is written either way until someone answers.
 */
function ContextOffer() {
  const dismissed = useUiStore((state) => state.overviewOfferDismissed);
  const offered = useEditorStore((state) => {
    if (state.path.length === 0 || viewLevel(state) !== undefined) return false;
    const outside = state.path.length === 1 ? fileOf(state) : viewOf(fileOf(state), state.path.slice(0, -1));
    return outside ? looksLikeSystemOverview(outside) : false;
  });
  if (!offered || dismissed) return null;

  return (
    <p className="dc-empty-offer">
      <span>Looks like a system overview. Treat it as C4 context?</span>
      <button
        type="button"
        className="dc-empty-offer-yes"
        onClick={() => useEditorStore.getState().setOuterViewLevel(useEditorStore.getState().path.length - 1, 'context')}
      >
        Yes
      </button>
      <button type="button" className="dc-empty-offer-no" onClick={() => useUiStore.getState().dismissOverviewOffer()}>
        No thanks
      </button>
    </p>
  );
}

function EmptyCanvas({ onAddStarter, onPlace, leaving }: EmptyStateProps & { leaving: boolean }) {
  useKeymap();
  const enabled = useGalleryStore((state) => state.enabled);
  const featured = useGalleryStore(
    useShallow((state) => (state.snapshot?.starters ?? []).filter((s) => s.featured && s.availability === 'ready').slice(0, 5)),
  );
  // Once someone has chosen to load starters, an empty canvas shows them: the copy on this device,
  // read again from GitHub only when there is none yet or it is a day old.
  useEffect(() => {
    if (enabled) void useGalleryStore.getState().load();
  }, [enabled]);
  const browse = () => useGalleryStore.getState().openDialog();
  // The double-click chooser opens on the middle of this layer; the hint under it only peeked out
  // around the menu.
  const chooserOpen = useUiStore((state) => state.quickConnect !== null);

  return (
    <div className="dc-empty" data-leaving={leaving ? 'true' : undefined}>
      <div className="dc-empty-stage">
        {/* Read out like any other text: this is the only instruction a blank canvas carries, and a
            screen-reader user has no other way to learn that the keys exist. A polite status, not a
            dialog — nothing here takes focus or traps it. Out of the way (and out of the
            accessibility tree) while the first-shape chooser is open, which is drawn over it. */}
        <div className="dc-empty-start" role="status" data-chooser={chooserOpen ? 'true' : undefined}>
          <p className="dc-empty-title">Start <em><InkedWords>drawing.</InkedWords></em></p>
          <p className="dc-empty-keys">
            {FIRST_SHAPES.map((preset, index) => {
              const keys = shownShortcut(`add-${preset.id}`, preset.shortcut);
              return (
                <Fragment key={preset.id}>
                  {index > 0 && <span className="dc-empty-dot" aria-hidden="true" />}
                  {/* Not a tab stop: whoever is on the keyboard has the key itself. */}
                  <button type="button" tabIndex={-1} className="dc-empty-action dc-empty-key" onClick={() => onPlace(preset)}>
                    {keys && <kbd>{plainShortcut(keys)}</kbd>} {preset.label.toLowerCase()}
                  </button>
                </Fragment>
              );
            })}
          </p>
        </div>

        <div className="dc-empty-pick">
          {featured.length > 0 && (
            <>
              <p className="dc-empty-pick-label" aria-hidden="true">or start from</p>
              <div className="dc-empty-rows" role="group" aria-label="Suggested starters" style={{ '--count': featured.length } as CSSProperties}>
                {featured.map((starter, index) => (
                  <StarterTile key={starter.id} starter={starter} index={index} verb="Start from" onStart={onAddStarter} />
                ))}
              </div>
            </>
          )}
          {/* Everything else is one line of quiet text: the canvas is the subject here, and these
              are the margin notes beside it. */}
          <div className="dc-empty-footer">
            {featured.length > 0 ? (
              <button type="button" className="dc-empty-action" onClick={browse}>View all starters</button>
            ) : (
              <button type="button" className="dc-empty-action dc-empty-gallery" onClick={browse}>
                <span className="dc-empty-gallery-art" aria-hidden="true"><span /><span /></span>
                {/* A canvas too short for the whole line gets the short name (`canvas.css`); the
                    hidden one is `display: none`, so it is out of the accessible name too. */}
                <span className="dc-empty-gallery-long">{enabled ? 'Browse starters' : 'Browse the starters gallery'}</span>
                <span className="dc-empty-gallery-short">Browse starters</span>
              </button>
            )}
            <span className="dc-empty-dot" aria-hidden="true" />
            <button type="button" className="dc-empty-action" onClick={() => useUiStore.getState().requestExample()}>Try an example</button>
            <span className="dc-empty-search" aria-hidden="true">
              <span className="dc-empty-dot" />
              <span className="dc-empty-shortcut"><kbd>{plainShortcut(`${MOD_SYMBOL} K`)}</kbd> to search</span>
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
