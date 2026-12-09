import { useCallback, useEffect, useRef, useState } from 'react';
import { chordOf, chordOfShortcut, heldModifiers, reservedReason, shortcutOfChord, type Chord } from '../../commands/chords';
import { assignKey, chosenKeyFor, commandForChord, ownerOf, resetKey, shownShortcut, type KeyOwner } from '../../commands/keymap';
import { plainShortcut } from '../../lib/platform';

/**
 * Giving a command a key by pressing it: the one recorder behind ⌘K's rows and the shortcuts sheet.
 *
 * While a command is being recorded every key press is the recorder's. A chord nobody has is kept at
 * once; one another command has is held up (`pending`) until Enter says to take it; one that cannot
 * be given says why and waits for another. Escape leaves things as they were, and Backspace puts
 * the command back on its built-in key.
 *
 * The surface owns the listener (each has its own capture-phase key handling to fit into) and hands
 * the events here; this holds the state and the rules, so the two cannot come to differ.
 */
export interface KeyRecording {
  id: string;
  title: string;
  /** The command's built-in shortcut, as the registry writes it: what Backspace goes back to. */
  builtIn: string | undefined;
  /** Modifiers held right now, echoed so the recorder is seen to be listening. */
  held: string[];
  /** A key another command has. Enter takes it; any other chord replaces the question. */
  pending: { chord: Chord; shortcut: string; owner: KeyOwner } | null;
  /** Why the last chord was not taken. */
  note: string;
}

/** How long a row shows that its key has just changed. */
const FRESH_MS = 1600;

export interface KeyRecorder {
  recording: KeyRecording | null;
  /** The command whose key changed a moment ago, for the row to show it. */
  fresh: string | null;
  start: (id: string, title: string, builtIn: string | undefined) => void;
  cancel: () => void;
  /** A keydown while recording. `true` when the recorder took it, which is always while recording. */
  onKeyDown: (event: KeyboardEvent) => boolean;
  onKeyUp: (event: KeyboardEvent) => void;
}

export function useKeyRecorder(announce: (message: string) => void): KeyRecorder {
  const [recording, setRecording] = useState<KeyRecording | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  const live = useRef(recording);
  live.current = recording;
  const freshTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(freshTimer.current), []);

  const finish = useCallback(
    (id: string, message: string) => {
      setRecording(null);
      setFresh(id);
      window.clearTimeout(freshTimer.current);
      freshTimer.current = window.setTimeout(() => setFresh(null), FRESH_MS);
      announce(message);
    },
    [announce],
  );

  const start = useCallback((id: string, title: string, builtIn: string | undefined) => {
    setRecording({ id, title, builtIn, held: [], pending: null, note: '' });
  }, []);
  const cancel = useCallback(() => setRecording(null), []);

  const give = useCallback(
    (now: KeyRecording, chord: Chord) => {
      const result = assignKey(now.id, chord);
      if (!result.ok) {
        setRecording({ ...now, held: [], pending: null, note: result.reason });
        return;
      }
      finish(now.id, `${now.title} is now ${plainShortcut(shortcutOfChord(chord))}.`);
    },
    [finish],
  );

  const onKeyDown = useCallback(
    (event: KeyboardEvent): boolean => {
      const now = live.current;
      if (!now) return false;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return true;
      const unmodified = !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
      if (unmodified && event.key === 'Escape') {
        setRecording(null);
        return true;
      }
      if (unmodified && event.key === 'Enter' && now.pending) {
        give(now, now.pending.chord);
        return true;
      }
      if (unmodified && (event.key === 'Backspace' || event.key === 'Delete')) {
        if (!chosenKeyFor(now.id)) {
          setRecording(null);
          return true;
        }
        resetKey(now.id);
        const back = shownShortcut(now.id, now.builtIn);
        finish(now.id, back ? `${now.title} is back on ${plainShortcut(back)}.` : `${now.title} has no key now.`);
        return true;
      }
      const chord = chordOf(event);
      if (!chord) {
        setRecording({ ...now, held: heldModifiers(event) });
        return true;
      }
      const reason = reservedReason(chord);
      if (reason) {
        setRecording({ ...now, held: [], pending: null, note: `${plainShortcut(shortcutOfChord(chord))} ${reason}` });
        return true;
      }
      // The key it already has: nothing to change, and nothing to ask.
      if (chord === chosenKeyFor(now.id)) {
        setRecording(null);
        return true;
      }
      const owner = ownerOf(chord, now.id);
      if (owner) setRecording({ ...now, held: [], note: '', pending: { chord, shortcut: shortcutOfChord(chord), owner } });
      else give(now, chord);
      return true;
    },
    [finish, give],
  );

  const onKeyUp = useCallback((event: KeyboardEvent) => {
    const now = live.current;
    if (!now) return;
    const held = heldModifiers(event);
    if (held.join(' ') !== now.held.join(' ')) setRecording({ ...now, held });
  }, []);

  return { recording, fresh, start, cancel, onKeyDown, onKeyUp };
}

/** What the recorder says under the list while it waits: what to press, and what the last press met. */
export function recorderLine(recording: KeyRecording): string {
  if (recording.pending) {
    const keys = plainShortcut(recording.pending.shortcut);
    return `${keys} already runs ${recording.pending.owner.title}. Press Enter to give it to ${recording.title} instead, or try other keys.`;
  }
  if (recording.note) return recording.note;
  if (!chosenKeyFor(recording.id)) return `Press the keys you want for ${recording.title}.`;
  // Its built-in key comes back unless that has since been given to another command.
  const builtIn = recording.builtIn ? chordOfShortcut(recording.builtIn) : null;
  const back = recording.builtIn && !(builtIn && commandForChord(builtIn)) ? `puts ${plainShortcut(recording.builtIn)} back` : 'takes the key away';
  return `Press the keys you want for ${recording.title}. Backspace ${back}.`;
}
