import { useCallback, useEffect, useRef } from 'react';
import { useEditorStore } from './editorStore';
import { holdWords, letGoOfWords, type PutWords } from './wordsInHand';

/**
 * For a field of the canvas that keeps its words to itself until it is left (`wordsInHand.ts`): call
 * the function with what leaving it now would do, at every keystroke, and with `null` once it is left.
 * A field that goes away with its shape lets go by itself.
 */
export function useWordsInHand(): (put: PutWords | null) => void {
  const holding = useRef(false);
  const letGo = useCallback(() => {
    if (!holding.current) return;
    holding.current = false;
    letGoOfWords();
  }, []);
  useEffect(() => letGo, [letGo]);
  return useCallback(
    (put) => {
      if (put === null) return letGo();
      holding.current = true;
      holdWords(put, useEditorStore.getState());
    },
    [letGo],
  );
}
