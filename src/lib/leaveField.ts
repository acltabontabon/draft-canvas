import { isEditableTarget } from './isEditableTarget';

/**
 * Leaves the field being typed in. A field keeps its words by being left (it writes them on `blur`),
 * so anything about to take the page or the diagram away does this first: a field removed with the
 * cursor in it says nothing, and the words went with it.
 */
export function leaveField(): void {
  const active = typeof document === 'undefined' ? null : document.activeElement;
  if (active instanceof HTMLElement && isEditableTarget(active)) active.blur();
}
