import { useEffect, useState } from 'react';
import { loadReleaseNotes, releaseNotesNow } from '../../releases/notes';
import type { ReleaseNotes } from '../../releases/types';

/** Every release's notes, asked for once and shared: null until they arrive, `failed` when they could not. */
export function useReleaseNotes(): { notes: ReleaseNotes | null; failed: boolean; retry: () => void } {
  const [notes, setNotes] = useState(releaseNotesNow);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (notes) return;
    let live = true;
    loadReleaseNotes().then(
      (loaded) => {
        if (live) setNotes(loaded);
      },
      () => {
        if (live) setFailed(true);
      },
    );
    return () => {
      live = false;
    };
  }, [notes, attempt]);
  return {
    notes,
    failed,
    retry: () => {
      setFailed(false);
      setAttempt((count) => count + 1);
    },
  };
}
