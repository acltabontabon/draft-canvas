import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { drawnAsShape } from '../../../agent/discovered';
import { acrossDecisionOf, candidatesAcross, candidateWords, isCandidateId, keyWords, withDecisions, type AcrossDecision, type Candidate, type Decided } from '../../../discovery/across';
import { baseName, type Fact, type Ref, type Snapshot } from '../../../discovery/contract';
import type { DocumentSource } from '../../../document/types';
import { announce } from '../../../lib/announce';
import { ACROSS_LET_GO, decideAcross, reconsiderAcross, useSourcesStore } from '../../../store/sourcesStore';
import { previewConfirm } from './actions';

/**
 * Across sources: what in one connected source may talk to what in another, put side by side
 * where both declare the same explicit key, for the person to decide on (`discovery/across.ts`).
 *
 * At the top of the Sources panel, only when the diagram lists two sources or more with a read of
 * each, and closed until opened: its heading says how many candidates are still to look at, and
 * nothing else. Each row is a sentence about the two ends, the key under it in a few quiet words,
 * and on expand where each side says it and why the two were put side by side. Nothing is
 * confirmed for the person, and nothing is drawn before it is shown (`previewConfirm`). A decision
 * is the person's and this device's (`sources/storage.ts`, under the source of the first end),
 * never the diagram's; each can be taken back, and one whose candidate is no longer offered after
 * a read is said to be, until it is cleared.
 */

const NO_SOURCES: readonly DocumentSource[] = [];

/** The latest read of each listed source, in the diagram's order: `undefined` while fewer than two have one. */
function useLatest(sources: readonly DocumentSource[]): readonly Snapshot[] | undefined {
  const snapshots = useSourcesStore((state) => state.snapshots);
  return useMemo(() => {
    const latest = sources.map((source) => snapshots[source.id]?.latest).filter((snapshot): snapshot is Snapshot => snapshot !== undefined);
    return latest.length >= 2 ? latest : undefined;
  }, [snapshots, sources]);
}

/** Every decision this device keeps about candidates of these sources, by candidate id. */
function useDecisions(sources: readonly DocumentSource[]): ReadonlyMap<string, AcrossDecision> {
  const records = useSourcesStore((state) => state.records);
  return useMemo(() => {
    const out = new Map<string, AcrossDecision>();
    for (const source of sources) {
      for (const [key, value] of Object.entries(records[source.id]?.decisions ?? {})) {
        if (!isCandidateId(key)) continue;
        const decision = acrossDecisionOf(value, key);
        // Kept under the source of its first end, and only about sources this diagram lists.
        if (decision && decision.from.source === source.id && sources.some((entry) => entry.id === decision.to.source)) out.set(key, decision);
      }
    }
    return out;
  }, [records, sources]);
}

export function AcrossSection({ sources = NO_SOURCES, readOnly }: { sources?: readonly DocumentSource[]; readOnly: boolean }) {
  const latest = useLatest(sources);
  const decisions = useDecisions(sources);
  const listed = useMemo(() => sources.map((source) => ({ id: source.id, name: source.name })), [sources]);
  const reading = useMemo(() => (latest ? candidatesAcross(latest, { listed }) : null), [latest, listed]);
  const letGo = useSourcesStore((state) => sources.reduce((sum, source) => sum + (typeof state.records[source.id]?.decisions[ACROSS_LET_GO] === 'number' ? (state.records[source.id]!.decisions[ACROSS_LET_GO] as number) : 0), 0));
  const split = useMemo(() => (reading ? withDecisions(reading.candidates, decisions) : null), [reading, decisions]);
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  const section = useRef<HTMLElement>(null);
  // A decision moves its row (to Decided, or back): the button pressed goes with it, and the
  // keyboard goes on to the next row still to look at, or to the heading.
  const refocus = () =>
    requestAnimationFrame(() => {
      const root = section.current;
      if (!root || root.contains(document.activeElement)) return;
      (root.querySelector<HTMLElement>('.dc-sources-across-sentence') ?? root.querySelector<HTMLElement>('.dc-sources-across-toggle'))?.focus({ preventScroll: true });
    });
  if (!latest || !split || !reading) return null;
  const count = split.open.length;
  return (
    <section ref={section} className="dc-sources-across" aria-labelledby={`${bodyId}-title`}>
      <h3 className="dc-sources-across-head">
        <button type="button" id={`${bodyId}-title`} className="dc-sources-across-toggle" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen(!open)}>
          <span className="dc-sources-across-twist" aria-hidden="true" data-open={open || undefined} />
          <span>Across sources</span>
          <span className="dc-sources-across-count">{count === 0 ? 'nothing to look at' : `${count} to look at`}</span>
        </button>
      </h3>
      {open && (
        <div id={bodyId} className="dc-sources-across-body">
          {reading.candidates.length === 0 && reading.notes.length === 0 ? (
            <p className="dc-sources-line">Nothing read in one source names something read in another by a key both declare.</p>
          ) : count === 0 ? null : (
            <ul className="dc-sources-across-list">
              {split.open.map((candidate) => (
                <CandidateRow key={candidate.id} candidate={candidate} snapshots={latest} readOnly={readOnly} onDecided={refocus} />
              ))}
            </ul>
          )}
          {reading.notes.map((said) => (
            <p key={said} className="dc-sources-line">
              {said}
            </p>
          ))}
          {reading.partial && <p className="dc-sources-line">Only part of what was read was compared: there was more of it than one comparison takes.</p>}
          {split.decided.length > 0 && <DecidedRows decided={split.decided} readOnly={readOnly} onDecided={refocus} />}
          {letGo > 0 && <p className="dc-sources-line">{letGo === 1 ? 'One earlier decision was let go to make room for newer ones.' : `${letGo} earlier decisions were let go to make room for newer ones.`}</p>}
        </div>
      )}
    </section>
  );
}

const placeOf = (ref: Ref): string => `${baseName(ref.path)}${ref.line ? `:${ref.line}` : ''}`;

/** The facts of the other source a candidate's end could be instead: applications that draw a shape, the one offered aside. */
function othersFor(candidate: Candidate, snapshots: readonly Snapshot[]): Fact[] {
  const snapshot = snapshots.find((entry) => entry.source.id === candidate.to.source);
  if (!snapshot) return [];
  // Applications of code: a document of the source is a choice only where the end offered is one.
  const fits = (fact: Fact): boolean => fact.by === 'spring' || (candidate.to.specification === true && fact.by === 'openapi');
  return snapshot.facts.filter((fact) => fact.kind === 'application' && fits(fact) && fact.id !== candidate.to.fact && drawnAsShape(fact, snapshot)).sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
}

function CandidateRow({ candidate, snapshots, readOnly, onDecided }: { candidate: Candidate; snapshots: readonly Snapshot[]; readOnly: boolean; onDecided: () => void }) {
  const [expanded, setExpanded] = useState(false);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [why, setWhy] = useState('');
  const moreId = useId();
  const sentenceId = useId();
  useEffect(() => {
    if (why) announce(why);
  }, [why]);
  const others = useMemo(() => (picking ? othersFor(candidate, snapshots) : []), [picking, candidate, snapshots]);
  const act = async (work: () => Promise<{ ok: boolean; why?: string }>) => {
    if (busy) return;
    setBusy(true);
    setWhy('');
    try {
      const done = await work();
      if (!done.ok) setWhy(done.why ?? '');
      else onDecided();
    } finally {
      setBusy(false);
    }
  };
  const confirm = (to?: string) =>
    act(async () => {
      const shown = await previewConfirm({ candidate, ...(to ? { to } : {}) });
      return shown.shown ? { ok: true } : { ok: false, why: shown.why };
    });
  return (
    <li className="dc-sources-across-row">
      <button type="button" id={sentenceId} className="dc-sources-across-sentence" aria-expanded={expanded} aria-controls={moreId} onClick={() => setExpanded(!expanded)}>
        {candidateWords(candidate)}
      </button>
      <span className="dc-sources-across-key">{keyWords(candidate.key)}</span>
      {expanded && (
        <div id={moreId} className="dc-sources-row-more">
          <span className="dc-sources-refs">
            {candidate.evidence.from.slice(0, 2).map((ref) => (
              <span key={`f${ref.path}:${ref.line ?? ''}`} className="dc-sources-ref">
                {candidate.from.sourceName}: {placeOf(ref)}
              </span>
            ))}
            {candidate.evidence.to.slice(0, 2).map((ref) => (
              <span key={`t${ref.path}:${ref.line ?? ''}`} className="dc-sources-ref">
                {candidate.to.sourceName}: {placeOf(ref)}
              </span>
            ))}
          </span>
          <span>{candidate.why}</span>
        </div>
      )}
      {!readOnly && (
        <span className="dc-sources-across-actions">
          {/* Each row offers the same three: each says which candidate it is about. */}
          <button type="button" className="dc-sources-inline" disabled={busy} aria-describedby={sentenceId} title="Show what would be added, before anything is" onClick={() => void confirm()}>
            Confirm
          </button>
          <button type="button" className="dc-sources-inline" disabled={busy} aria-describedby={sentenceId} onClick={() => void act(async () => ({ ok: await decideAcross(candidate, 'ignored'), why: 'This could not be kept on this device.' }))}>
            Not the same
          </button>
          {candidate.kind !== 'same-thing' && (
            <button type="button" className="dc-sources-inline" disabled={busy} aria-expanded={picking} aria-describedby={sentenceId} onClick={() => setPicking(!picking)}>
              Pick another…
            </button>
          )}
        </span>
      )}
      {picking && (
        <div className="dc-sources-across-pick" role="group" aria-label={`Another end in ${candidate.to.sourceName}`}>
          {others.length === 0 ? (
            <span className="dc-sources-line">{candidate.to.sourceName} holds no other application to choose.</span>
          ) : (
            others.slice(0, 40).map((fact) => (
              <button key={fact.id} type="button" className="dc-sources-inline" disabled={busy} onClick={() => void confirm(fact.id)}>
                {fact.name}
              </button>
            ))
          )}
        </div>
      )}
      {why && <p className="dc-sources-note">{why}</p>}
    </li>
  );
}

const WHEN = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

function decidedWords(entry: Decided): string {
  const { decision } = entry;
  const when = WHEN.format(new Date(decision.at));
  if (decision.decided === 'ignored') return `Not the same, ${when}`;
  if (decision.decided === 'chosen') return `Joined to ${decision.chosen?.name ?? 'another'} instead, ${when}`;
  return `Confirmed ${when}`;
}

/** What was decided, under its own heading and closed until opened: each with what and when, and the way to take it back. */
function DecidedRows({ decided, readOnly, onDecided }: { decided: readonly Decided[]; readOnly: boolean; onDecided: () => void }) {
  return (
    <details className="dc-sources-across-decided">
      <summary>Decided</summary>
      <ul className="dc-sources-across-list">
        {decided.map((entry) => (
          <li key={entry.id} className="dc-sources-across-row" data-gone={entry.candidate ? undefined : ''}>
            {/* Still offered: in the words of what was read last. No longer offered: as it was when decided. */}
            <span className="dc-sources-across-sentence-text">{candidateWords(entry.candidate ?? entry.decision, entry.decision.decided === 'chosen' ? entry.decision.chosen?.name : undefined)}</span>
            <span className="dc-sources-across-key">
              {decidedWords(entry)}
              {entry.candidate ? '' : ' · no longer offered'}
            </span>
            {!readOnly && (
              <span className="dc-sources-across-actions">
                <button type="button" className="dc-sources-inline" title={entry.decision.decided === 'ignored' ? 'Offer it again' : 'Take the decision back; what was drawn stays as it is'} onClick={() => void reconsiderAcross(entry.id, entry.decision.from.source).then(onDecided)}>
                  {entry.candidate ? 'Reconsider' : 'Clear'}
                </button>
              </span>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}
