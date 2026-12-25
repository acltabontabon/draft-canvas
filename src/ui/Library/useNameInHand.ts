import { useCallback } from 'react';

/** A naming dialog's field, ready to type in: focused, with the name it holds selected, so a new one
 *  is typed over it. Once, as it opens: a later click in it puts the caret where it was pressed. */
export function useNameInHand(): (input: HTMLInputElement | null) => void {
  return useCallback((input) => {
    input?.focus();
    input?.select();
  }, []);
}
