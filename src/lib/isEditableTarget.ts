/**
 * Whether an event's target is a text-editing surface that should keep owning the keyboard/native
 * context menu — a node's inline text editor, an edge label input, a popover field, the command
 * palette's search box. Every such surface in this app is a plain `<textarea>`/`<input>`, never
 * `contentEditable`-as-set, but the property is still checked for any future surface that might use
 * it. Shared by `EditorScreen.tsx`'s keyboard guard and `Canvas.tsx`'s right-click handlers so the
 * two can never drift on what counts as "typing into a field."
 */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target instanceof HTMLInputElement) return !NON_TEXT_INPUT_TYPES.has(target.type);
  return target.isContentEditable || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT';
}

/** Inputs nobody types into. A focused checkbox (Chrome focuses one when its label is clicked) must
 *  not switch every editor shortcut off the way a text field rightly does. (Range and radio inputs stay
 *  editable: their arrow keys are their own.) */
const NON_TEXT_INPUT_TYPES: ReadonlySet<string> = new Set([
  'checkbox',
  'color',
  'button',
  'submit',
  'reset',
  'file',
  'image',
]);

/** Whether words are typed into it. A slider, a choice and a list keep their keys (`isEditableTarget`)
 *  and take no words. */
export function takesWords(target: EventTarget | null): boolean {
  return isEditableTarget(target) && !(target instanceof HTMLSelectElement) && !(target instanceof HTMLInputElement && ['range', 'radio'].includes(target.type));
}

const CONTROL_SELECTOR =
  'button, a[href], summary, input[type="checkbox"], [role="button"], [role="link"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="option"], [role="tab"], [role="radio"], [role="checkbox"], [role="switch"], [role="slider"]';

/**
 * Whether an event's target is a control that Enter/Space activate on their own. A global
 * shortcut claiming those keys (and calling `preventDefault`) would cancel the click the user
 * meant — Enter on a focused inspector button starting a text edit instead, Space on a focused
 * "Previous" advancing the presentation.
 */
export function isActivatableTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(CONTROL_SELECTOR) !== null;
}

/**
 * Whether an event's target sits inside a surface that owns its own keys while it has focus — a
 * panel docked beside a canvas that is still live. The editor's bare-key shortcuts (a
 * letter drops a shape, Backspace deletes, Escape deselects) stand down there; its ⌘ chords don't.
 * Mark such a surface with `data-dc-keyboard-region`.
 */
export function isInOwnKeyboardRegion(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('[data-dc-keyboard-region]') !== null;
}

/** A dialog: `Modal`'s own mark, or `aria-modal` on the few that are drawn without it. */
export const MODAL_SELECTOR = '[data-dc-modal], [aria-modal="true"]';

/** Whether a modal dialog is up: the editor's shortcuts, chords as well as bare keys, stand down. */
export function modalIsOpen(): boolean {
  return document.querySelector(MODAL_SELECTOR) !== null;
}

/**
 * Whether something that stacks above the canvas's own popovers is open — a modal, the command
 * palette, or a menu. Those popovers listen for Escape on `window` in the capture phase, and
 * `stopPropagation` can't stop a sibling listener on that same target, so without this one Escape in
 * ⌘K closed the palette and the attachment card behind it together.
 */
export function overlayAboveCanvasIsOpen(): boolean {
  return document.querySelector(`${MODAL_SELECTOR}, [role="menu"]`) !== null;
}

/** Whether `pasted` put in at the caret would not fit the length this field stops at. */
export function runsOver(target: EventTarget | null, pasted: string): boolean {
  if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) || target.maxLength < 0) return false;
  const replaced = (target.selectionEnd ?? 0) - (target.selectionStart ?? 0);
  return target.value.length - replaced + pasted.length > target.maxLength;
}

/** An Enter/Escape that is part of an IME composition (confirming or cancelling a conversion). */
export function isImeKeyEvent(event: { isComposing?: boolean; keyCode?: number; nativeEvent?: { isComposing?: boolean } }): boolean {
  return event.isComposing === true || event.nativeEvent?.isComposing === true || event.keyCode === 229;
}

/** Whether this ⌘C/⌘X/⌘A belongs to the page's own text — a panel's text, or text selected in a
 *  dialog — rather than to the canvas selection. */
export function isTextChord(event: KeyboardEvent): boolean {
  if (isInOwnKeyboardRegion(event.target)) return true;
  // Clicking plain text (not a control) leaves focus on the page itself.
  if (event.target !== document.body) return false;
  const selected = window.getSelection();
  return Boolean(selected && !selected.isCollapsed && selected.anchorNode?.parentElement?.closest('[data-dc-keyboard-region]'));
}
