import type { CaptureState, RemoteState } from '../../../store/evolution/evolutionStore';

/**
 * What the History popover says, worked out apart from how it is drawn (`HistoryStatus.tsx`).
 *
 * A short journal of the diagram, newest first: where it is now, then what is kept from before.
 * Each line is a fact about history and nothing more. Saving, keeping history and publishing stay
 * three things: "Current version" never means "saved", and a local revision is never "synced".
 */

export type Tone = 'quiet' | 'pending' | 'attention' | 'danger';

export interface JournalEntry {
  /** `now` is the version on screen; `earlier` is what history keeps from before it. */
  at: 'now' | 'earlier';
  title: string;
  detail: string | null;
  tone: Tone;
}

/** The chip's words (only when something wants the person) and the one sentence about the state. */
export function summary(capture: CaptureState): { label: string | null; tone: Tone; describe: string } {
  switch (capture.kind) {
    case 'off':
      return { label: null, tone: 'quiet', describe: capture.reason === 'diagram' ? 'History is paused for this diagram.' : 'History is off.' };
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
      return { label: null, tone: 'quiet', describe: 'No history yet. The next change starts it.' };
    case 'up-to-date':
      return { label: null, tone: 'quiet', describe: 'Every change is in this diagram’s history.' };
    case 'pending':
      return { label: null, tone: 'pending', describe: 'Recent changes will be added to history in a moment.' };
    case 'capturing':
      return { label: null, tone: 'pending', describe: 'Adding recent changes to history…' };
    case 'failed':
      return {
        label: capture.quota ? 'History paused: storage full' : 'History paused',
        tone: 'danger',
        describe: `${capture.message} Your diagram is still saved; only its history is waiting.`,
      };
  }
}

export function remoteLine(remote: RemoteState): string | null {
  switch (remote.kind) {
    case 'none':
      return null;
    case 'not-published':
      return remote.ahead > 0 ? `Not published · ${remote.ahead} revision${remote.ahead === 1 ? '' : 's'} only on this device` : 'Published copy is current';
    case 'publishing':
      return 'Publishing…';
    case 'published':
      return 'Published copy is current';
    case 'incoming':
      return `${remote.behind} revision${remote.behind === 1 ? '' : 's'} available from the remote`;
    case 'diverged':
      return 'This device and the remote have both changed';
    case 'offline':
      return 'Remote unreachable · history is kept here meanwhile';
    case 'failed':
      return remote.message;
  }
}

/**
 * The journal's lines. `when` is how long ago the newest revision was added ("3 minutes ago"), when
 * there is one; `revisions` how many this session added; `earlier` whether history holds a version
 * from before the one on screen.
 */
export function journalOf(input: {
  capture: CaptureState;
  remote: RemoteState;
  when: string | null;
  revisions: number;
  earlier: boolean;
}): JournalEntry[] {
  const { capture, remote, when, revisions, earlier } = input;
  const { label, tone, describe } = summary(capture);
  const now = ((): JournalEntry => {
    switch (capture.kind) {
      case 'up-to-date':
        return { at: 'now', title: 'Current version', detail: when ? `Added ${when}` : describe, tone };
      case 'pending':
        return { at: 'now', title: 'Current version', detail: 'Joins history in a moment', tone };
      case 'capturing':
        return { at: 'now', title: 'Current version', detail: 'Adding to history…', tone };
      case 'empty':
        return { at: 'now', title: 'Nothing kept yet', detail: 'The next change starts this diagram’s history.', tone };
      case 'off':
        return { at: 'now', title: 'Paused', detail: describe, tone };
      case 'elsewhere':
        return { at: 'now', title: 'Kept in another tab', detail: 'It shows here read-only.', tone };
      default:
        return { at: 'now', title: label ?? 'History', detail: describe, tone };
    }
  })();
  if (!earlier) return [now];
  const remoteText = remoteLine(remote);
  const local = revisions > 0 ? `${revisions} new this session · on this device` : 'On this device';
  return [now, { at: 'earlier', title: 'Earlier versions', detail: remoteText ? `${local} · ${remoteText}` : local, tone: 'quiet' }];
}
