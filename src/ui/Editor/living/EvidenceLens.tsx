import { Fragment, useEffect, useRef, useState } from 'react';
import type { KeptAspect } from '../../../document/intent';
import { lensKey, lensSummary, PLACE_WORDS, READING_WORDS, type LensMark, type LensPlace } from '../../../living/lens';
import { fileOf, useEditorStore } from '../../../store/editorStore';
import { closeEvidenceLens, lensFor } from '../../../store/living/lens';
import { watchLens } from '../../../store/living/lensRead';
import { useLivingStore } from '../../../store/livingStore';
import { useUiStore } from '../../../store/uiStore';
import { Button } from '../../common/Button';
import lensCss from '../../../styles/evidence-lens.css?inline';

const KEPT_WORDS: Readonly<Record<KeptAspect, string>> = {
  kind: 'its kind',
  name: 'its name',
  presence: 'itself',
  technology: 'its technology',
  meaning: 'its meaning',
};

const placeWords = (place: LensPlace): string => {
  const where = `${place.path}${place.symbol ? ` · ${place.symbol}` : ''}`;
  if (place.state === 'moved' && place.to) return `${where} — ${PLACE_WORDS.moved} ${place.to.path}${place.to.symbol ? ` · ${place.to.symbol}` : ''}`;
  return `${where} — ${PLACE_WORDS[place.state]}`;
};

/**
 * The Evidence lens's bar: what the diagram's drawings cite and how they stand, in one line, with
 * the references of the drawing picked on the canvas and what the person left out listed above it.
 * Mounted only while the lens is on (`uiStore.sourceLens`), with its stylesheet. It changes nothing:
 * every choice about a change is made in the review.
 */
export function EvidenceLens() {
  const at = useUiStore((state) => state.sourceLens?.at);
  const file = useEditorStore(fileOf);
  const bySource = useLivingStore((state) => state.bySource);
  const held = useLivingStore((state) => state.lens);
  const lens = lensFor(file, bySource, held);
  const mark = at === undefined ? undefined : lens.marks.find((candidate) => lensKey(candidate.subject) === at);
  const [listed, setListed] = useState(false);
  const bar = useRef<HTMLDivElement>(null);
  const focused = useRef(false);

  // What intent holds back is worked out while the lens is on, and again when the records change.
  useEffect(() => watchLens(), []);

  // The lens is where the person is now: focus comes to the bar once, so the keyboard is in it.
  useEffect(() => {
    if (focused.current || !bar.current) return;
    focused.current = true;
    bar.current.focus({ preventScroll: true });
  });

  // Esc lets go of the drawing picked first, then of the lens.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const ui = useUiStore.getState();
      if (ui.sourceLens?.at !== undefined) ui.setSourceLens({});
      else closeEvidenceLens();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const leftOut = lens.leftOut;
  return (
    <Fragment>
      <style data-dc-lens="">{lensCss}</style>
      {/* One landmark for the lens: the bar, and above it what is listed for a drawing or left out. */}
      <div ref={bar} tabIndex={-1} className="dc-lens" role="region" aria-label="Evidence lens">
        {mark && !listed && <MarkCard mark={mark} />}
        {listed && leftOut.length > 0 && (
          <div className="dc-lens-card" role="group" aria-label="Left out of this diagram">
            <p className="dc-lens-card-title">Left out of this diagram</p>
            <p className="dc-lens-card-note">Still read and compared. Not offered as a change.</p>
            <ul className="dc-lens-list">
              {leftOut.map((entry, index) => (
                <li key={`${entry.source}:${index}`}>{entry.says}</li>
              ))}
            </ul>
          </div>
        )}
        <div className="dc-tidy-bar dc-lens-bar">
          <span className="dc-tidy-bar-text" role="status">
            <strong>Evidence</strong>
            <span className="dc-tidy-bar-summary" title={lensSummary(lens)}>
              {lensSummary(lens)}
            </span>
          </span>
          <span className="dc-tidy-bar-actions">
            {leftOut.length > 0 && (
              <Button variant="quiet" aria-expanded={listed} title="What is new in a source and was left out of this diagram" onClick={() => setListed((open) => !open)}>
                Left out
              </Button>
            )}
            <Button variant="quiet" title="Open the Sources panel" onClick={() => useUiStore.getState().setSourcesPanelOpen(true)}>
              Sources
            </Button>
            <button type="button" className="dc-lens-close" aria-label="Close the Evidence lens (Esc)" onClick={closeEvidenceLens}>
              ×
            </button>
          </span>
        </div>
      </div>
    </Fragment>
  );
}

function MarkCard({ mark }: { mark: LensMark }) {
  const name = mark.label || (mark.subject.kind === 'edge' ? 'This connector' : 'This shape');
  return (
    <div className="dc-lens-card" role="group" aria-label={`What ${name} cites`} data-reading={mark.reading}>
      <p className="dc-lens-card-title">
        <span className="dc-lens-card-name">{name}</span>
        <span className="dc-lens-card-reading">{READING_WORDS[mark.reading]}</span>
      </p>
      {mark.says.map((sentence) => (
        <p key={sentence} className="dc-lens-card-says">
          {sentence}
        </p>
      ))}
      <ul className="dc-lens-list">
        {mark.places.map((place, index) => (
          <li key={index} data-state={place.state}>
            <span className="dc-lens-place">{placeWords(place)}</span>
            <span className="dc-lens-from">
              {place.sourceName}
              {place.by === 'hand' ? ' · written by hand' : ''}
            </span>
          </li>
        ))}
      </ul>
      {mark.kept.length > 0 && (
        <p className="dc-lens-card-note">
          Kept as drawn: {mark.kept.map((aspect) => KEPT_WORDS[aspect]).join(', ')}.{mark.held.length > 0 ? ' Still read and compared:' : ''}
        </p>
      )}
      {mark.held.map((sentence) => (
        <p key={sentence} className="dc-lens-card-says">
          {sentence}
        </p>
      ))}
      {mark.later && <p className="dc-lens-card-note">Put off for later on this device.</p>}
    </div>
  );
}
