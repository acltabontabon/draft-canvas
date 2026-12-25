import { useEffect, useRef } from 'react';
import { useShallow } from 'zustand/react/shallow';
import {
  acknowledgeHistoryNote,
  answerHistoryIdentity,
  captureRevisionNow,
  openHistorySettings,
  setHistoryDetailsOpen,
  setTimelineOpen,
} from '../../../commands/evolution';
import { relativeTime } from '../../../lib/relativeTime';
import { useEvolutionStore } from '../../../store/evolution/evolutionStore';
import { Button } from '../../common/Button';
import { Icon } from '../../common/Icon';
import { Tooltip } from '../../common/Tooltip';
import { resolveUnfinished } from '../../../store/evolution/operations';
import { addMilestone } from '../../../store/evolution/historyView';
import { reportOutcome as report } from '../../../commands/evolution';
import { AmbientPopover } from '../ambient/AmbientPopover';
import { HistorySettingsDialog } from './HistorySettingsDialog';
import { journalOf, summary } from './journal';
import './history.css';

interface HistoryStatusProps {
  /**
   * Where the diagram itself is kept, in one sentence ("Saved in this browser. Nothing is uploaded."):
   * the canvas's corner no longer spells it out while nothing needs doing, so the journal does,
   * beside what history keeps.
   */
  kept?: string;
}

/**
 * Canvas Evolution's place in the canvas's corner: a quiet glyph while history is simply being
 * kept, words only when something wants the person — a question, a pause, a failure. No toast for a
 * revision, ever.
 *
 * Opened, it is a small journal of the diagram (`journal.ts`): where it is now, what is kept from
 * before, and the way into the full timeline. It is an entry point, never a second timeline.
 */
export function HistoryStatus({ kept }: HistoryStatusProps) {
  const { capture, remote, tipAt, tipIsFirst, revisions, altName, firstUse, open, repoId, unfinished, suggestion } = useEvolutionStore(
    useShallow((state) => ({
      unfinished: state.unfinished,
      suggestion: state.milestoneSuggestion,
      capture: state.capture,
      remote: state.remote,
      tipAt: state.tipAt,
      tipIsFirst: state.tipIsFirst,
      revisions: state.revisions,
      altName: state.altName,
      firstUse: state.firstUse,
      open: state.detailsOpen,
      repoId: state.repoId,
    })),
  );
  const ref = useRef<HTMLButtonElement>(null);

  // What the first-use note used to ask a "Got it" for is said in the journal every time it opens,
  // in its foot: having opened it once is having read it.
  useEffect(() => {
    if (open && firstUse) acknowledgeHistoryNote();
  }, [open, firstUse]);

  if (capture.kind === 'off' && capture.reason !== 'diagram') return <HistorySettingsDialog />;
  const { label, tone, describe } = summary(capture);
  const earlier = repoId !== null && capture.kind !== 'empty' && !(tipIsFirst && capture.kind === 'up-to-date');
  const entries = journalOf({ capture, remote, when: tipAt ? relativeTime(tipAt) : null, revisions, earlier });
  const announce = tone === 'danger' || tone === 'attention' ? (label ?? '') : '';
  const keeping = capture.kind !== 'off' && capture.kind !== 'unavailable';

  return (
    <span className="dc-history-status" data-tone={tone} data-capture={capture.kind}>
      <Tooltip content={{ title: label ?? 'History', description: describe }}>
        {(tip) => (
          <button
            ref={ref}
            type="button"
            className="dc-history-chip"
            aria-haspopup="dialog"
            aria-expanded={open}
            aria-label={`History: ${label ?? describe}`}
            onClick={() => setHistoryDetailsOpen(!open)}
            {...tip}
          >
            <Icon name="timeline" size={15} />
            {label && <span className="dc-history-chip-label">{label}</span>}
            {(firstUse || unfinished || suggestion || tone === 'pending') && !label && <span className="dc-history-chip-dot" data-attention={unfinished || suggestion ? 'true' : undefined} aria-hidden="true" />}
          </button>
        )}
      </Tooltip>
      <span className="dc-sr-only" role="status">
        {announce}
      </span>
      {open && (
        <AmbientPopover label="History" trigger={ref} onClose={() => setHistoryDetailsOpen(false)} align="start" className="dc-history-details">
          <div className="dc-journal-head">
            <span className="dc-ambient-heading dc-journal-heading">History.</span>
            {altName && <span className="dc-journal-alt">{altName}</span>}
          </div>
          <p className="dc-journal-lede">This diagram, over time.</p>
          <ol className="dc-journal">
            {entries.map((entry) => (
              <li key={entry.at} className="dc-journal-entry" data-at={entry.at} data-tone={entry.tone}>
                <span className="dc-journal-mark" aria-hidden="true" />
                <span className="dc-journal-title">{entry.title}</span>
                {entry.detail && <span className="dc-journal-detail">{entry.detail}</span>}
              </li>
            ))}
          </ol>
          {capture.kind === 'identity' && (
            <div className="dc-journal-ask" role="group" aria-label="Continue history">
              <Button variant="solid" onClick={() => answerHistoryIdentity(true)}>
                Continue its history
              </Button>
              <Button variant="quiet" onClick={() => answerHistoryIdentity(false)}>
                Start new history
              </Button>
            </div>
          )}
          {suggestion && (
            <div className="dc-journal-ask" role="group" aria-label="Suggested milestone">
              <p>An agent suggests naming a revision “{suggestion.name}”.</p>
              <Button
                variant="solid"
                onClick={() => {
                  useEvolutionStore.setState({ milestoneSuggestion: null });
                  void addMilestone(suggestion.revision, suggestion.name).catch(() => undefined);
                }}
              >
                Name it
              </Button>
              <Button variant="quiet" onClick={() => useEvolutionStore.setState({ milestoneSuggestion: null })}>
                Dismiss
              </Button>
            </div>
          )}
          {unfinished && (
            <div className="dc-journal-ask" role="group" aria-label="Unfinished">
              <p>{unfinished.reason}</p>
              <Button variant="solid" onClick={() => void resolveUnfinished(true).then(report)}>
                {unfinished.kind === 'switch' ? 'Finish switching' : unfinished.kind === 'merge' ? 'Finish merging' : unfinished.kind === 'fast-forward' ? 'Finish bringing it in' : 'Finish restoring'}
              </Button>
              <Button variant="quiet" onClick={() => void resolveUnfinished(false).then(report)}>
                Keep the diagram as it is
              </Button>
            </div>
          )}
          <div className="dc-ambient-actions">
            {repoId && (
              <button type="button" className="dc-ambient-action" data-lead="" onClick={() => setTimelineOpen(true)}>
                <span>Explore timeline</span>
                <Icon name="forward" size={14} />
              </button>
            )}
            {(capture.kind === 'pending' || capture.kind === 'failed') && (
              <button type="button" className="dc-ambient-action" onClick={captureRevisionNow}>
                <span>{capture.kind === 'failed' ? 'Try again' : 'Add to history now'}</span>
              </button>
            )}
            <button type="button" className="dc-ambient-action" onClick={() => openHistorySettings(true)}>
              <span>History settings…</span>
              <Icon name="sliders" size={14} />
            </button>
          </div>
          {(kept || keeping) && (
            <p className="dc-journal-note">
              {kept}
              {kept && keeping ? ' ' : null}
              {keeping ? 'History keeps earlier versions on this device, including things you later delete.' : null}
            </p>
          )}
        </AmbientPopover>
      )}
      <HistorySettingsDialog />
    </span>
  );
}
