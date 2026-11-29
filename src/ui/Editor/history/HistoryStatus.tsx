import { useEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { answerHistoryIdentity, captureRevisionNow, openHistorySettings, setHistoryDetailsOpen, setTimelineOpen } from '../../../commands/evolution';
import { reportOutcome as report } from '../../../commands/evolution';
import { isImeKeyEvent, overlayAboveCanvasIsOpen } from '../../../lib/isEditableTarget';
import { useEvolutionStore, type CaptureState, type RemoteState } from '../../../store/evolution/evolutionStore';
import { addMilestone } from '../../../store/evolution/historyView';
import { resolveUnfinished } from '../../../store/evolution/operations';
import { Button } from '../../common/Button';
import { Icon } from '../../common/Icon';
import { Tooltip } from '../../common/Tooltip';
import { HistorySettingsDialog } from './HistorySettingsDialog';
import './history.css';

/**
 * History's one control: a timeline icon beside the diagram's name. It grows a short label only
 * when something wants the person — history paused, a question, an operation still to finish.
 * Recording, waiting and being up to date say nothing until the icon is clicked.
 *
 * The popover is a menu, not a notice. It does not open itself, and it never asks for a "Got it".
 */

type Tone = 'quiet' | 'attention' | 'danger';

const HEALTHY = new Set<CaptureState['kind']>(['empty', 'pending', 'capturing', 'up-to-date']);

function summary(capture: CaptureState): { label: string | null; tone: Tone; describe: string } {
  switch (capture.kind) {
    case 'off':
      return { label: null, tone: 'quiet', describe: 'History is paused for this diagram.' };
    case 'unavailable':
      return { label: 'History unavailable', tone: 'attention', describe: capture.message };
    case 'elsewhere':
      return { label: null, tone: 'quiet', describe: 'Another tab is keeping this diagram’s history. It shows here read-only.' };
    case 'identity':
      return {
        label: 'Continue history?',
        tone: 'attention',
        describe: capture.relation === 'moved' ? `This looks like “${capture.title}”, moved.` : `This looks like a copy of “${capture.title}”.`,
      };
    case 'empty':
    case 'up-to-date':
    case 'pending':
    case 'capturing':
      return { label: null, tone: 'quiet', describe: 'Earlier versions of this diagram' };
    case 'failed':
      return {
        label: capture.quota ? 'History paused: storage full' : 'History paused',
        tone: 'danger',
        describe: `${capture.message} Your diagram is still saved; only its history is waiting.`,
      };
  }
}

/** The short label an unfinished operation wears on the icon and on its button. */
export function unfinishedVerb(kind: string): string {
  switch (kind) {
    case 'switch':
      return 'Finish switching';
    case 'merge':
      return 'Finish merging';
    case 'fast-forward':
      return 'Finish bringing it in';
    default:
      return 'Finish restoring';
  }
}

/** Remote facts that belong in the menu. Publishing and "current" are not said here. */
function remoteLine(remote: RemoteState): string | null {
  switch (remote.kind) {
    case 'incoming':
      return `${remote.behind} revision${remote.behind === 1 ? '' : 's'} available from the remote`;
    case 'diverged':
      return 'This device and the remote have both changed';
    case 'offline':
      return 'Remote unreachable · history is kept here meanwhile';
    case 'failed':
      return remote.message;
    default:
      return null;
  }
}

const PRIVACY = 'History keeps earlier versions of this diagram on this device — including things you later delete. You can pause it, export it or remove it in Settings → History.';

export function HistoryStatus() {
  const { capture, remote, altName, open, repoId, unfinished, suggestion } = useEvolutionStore(
    useShallow((state) => ({
      unfinished: state.unfinished,
      suggestion: state.milestoneSuggestion,
      capture: state.capture,
      remote: state.remote,
      altName: state.altName,
      open: state.detailsOpen,
      repoId: state.repoId,
    })),
  );
  const ref = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [privacy, setPrivacy] = useState(false);
  // Closing forgets the privacy paragraph on this render, so the next open starts closed.
  if (!open && privacy) setPrivacy(false);

  useEffect(() => {
    if (!open) return;
    panel.current?.querySelector<HTMLElement>('button')?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || isImeKeyEvent(event)) return;
      // A menu or dialog stacked above this closes first, on its own Escape.
      if (overlayAboveCanvasIsOpen()) return;
      // Claimed in the capture phase, as every canvas popover claims it: heard in the bubble phase
      // and left to go on, the same press also reached the editor's own Escape, which cleared the
      // selection — or, with nothing selected inside a shape, backed out of it.
      event.stopPropagation();
      setHistoryDetailsOpen(false);
      ref.current?.focus();
    };
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!panel.current?.contains(target) && !ref.current?.contains(target)) setHistoryDetailsOpen(false);
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onPointer, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onPointer, true);
    };
  }, [open]);

  if (capture.kind === 'off' && capture.reason !== 'diagram') return <HistorySettingsDialog />;
  const unfinishedLabel = unfinished ? unfinishedVerb(unfinished.kind) : null;
  const { label: captureLabel, tone: captureTone, describe } = summary(capture);
  const label = unfinishedLabel ?? captureLabel;
  const tone: Tone = unfinished ? 'attention' : captureTone;
  const remoteText = remoteLine(remote);
  const healthy = HEALTHY.has(capture.kind) && !unfinished;
  const announce = tone === 'danger' || tone === 'attention' ? (label ?? '') : '';

  return (
    <span className="dc-history-status" data-tone={tone} data-capture={capture.kind}>
      <Tooltip
        content={{
          title: label ?? 'History',
          description: healthy ? 'Earlier versions of this diagram' : describe,
        }}
      >
        {(tip) => (
          <button
            ref={ref}
            type="button"
            className="dc-history-chip"
            aria-haspopup="dialog"
            aria-expanded={open}
            aria-label={label ? `History: ${label}` : 'History'}
            onClick={() => setHistoryDetailsOpen(!open)}
            {...tip}
          >
            <Icon name="timeline" size={14} />
            {label && <span className="dc-history-chip-label">{label}</span>}
          </button>
        )}
      </Tooltip>
      <span className="dc-sr-only" role="status">
        {announce}
      </span>
      {open && (
        // Its buttons own the bare keys while focus is in it (`data-dc-keyboard-region`): a letter
        // would otherwise drop a shape, and Delete would delete the canvas selection behind it.
        <div ref={panel} className="dc-history-details" role="dialog" aria-label="History" data-dc-keyboard-region="">
          <div className="dc-history-details-title">
            <Icon name="timeline" size={15} />
            History{altName ? <span className="dc-history-details-alt"> · {altName}</span> : null}
          </div>
          {!healthy && <p className="dc-history-details-line">{unfinished?.reason ?? describe}</p>}
          {remoteText && <p className="dc-history-details-meta">{remoteText}</p>}
          {capture.kind === 'identity' && (
            <div className="dc-history-details-actions">
              <Button variant="solid" onClick={() => answerHistoryIdentity(true)}>
                Continue its history
              </Button>
              <Button variant="quiet" onClick={() => answerHistoryIdentity(false)}>
                Start new history
              </Button>
            </div>
          )}
          {suggestion && (
            <div className="dc-history-note" role="group" aria-label="Suggested milestone">
              <p>An agent suggests naming a revision “{suggestion.name}”.</p>
              <Button
                variant="solid"
                onClick={() => {
                  useEvolutionStore.setState({ milestoneSuggestion: null });
                  void addMilestone(suggestion.revision, suggestion.name).catch(() => undefined);
                }}
              >
                Name this revision
              </Button>
              <Button variant="quiet" onClick={() => useEvolutionStore.setState({ milestoneSuggestion: null })}>
                Dismiss
              </Button>
            </div>
          )}
          {unfinished && (
            <div className="dc-history-details-actions">
              <Button variant="solid" onClick={() => void resolveUnfinished(true).then(report)}>
                {unfinishedLabel}
              </Button>
              <Button variant="quiet" onClick={() => void resolveUnfinished(false).then(report)}>
                Keep the diagram as it is
              </Button>
            </div>
          )}
          {capture.kind === 'failed' && (
            <div className="dc-history-details-actions">
              <Button variant="quiet" onClick={captureRevisionNow}>
                Try again
              </Button>
            </div>
          )}
          <div className="dc-history-details-actions">
            {repoId && (
              <Button variant="quiet" icon="timeline" onClick={() => setTimelineOpen(true)}>
                View timeline
              </Button>
            )}
            <Button variant="quiet" onClick={() => openHistorySettings(true)}>
              History settings
            </Button>
            <Button variant="quiet" icon="info" aria-expanded={privacy} aria-label="About history" onClick={() => setPrivacy((shown) => !shown)} />
          </div>
          {privacy && <p className="dc-history-details-line">{PRIVACY}</p>}
        </div>
      )}
      <HistorySettingsDialog />
    </span>
  );
}
