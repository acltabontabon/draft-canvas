import { readPreference, writePreference } from './preferences';

/**
 * Whose pointer shows over the canvas: Draft Canvas's own family (`styles/cursors.css`), or the
 * system's everywhere.
 *
 * A device preference and nothing more. The family is drawn at one size, and on Windows a page's own
 * cursor does not grow with the pointer size a person set for their system; someone who enlarged or
 * recoloured theirs needs a way to keep it. The choice is one attribute on the root, which the
 * stylesheet reads: with `data-pointer='system'` no cursor property is defined, and every rule that
 * asks for one shows its keyword instead. Nothing here listens, measures or runs again.
 */
export type PointerFamily = 'canvas' | 'system';

const KEY = 'pointer';

export function pointerFamily(): PointerFamily {
  return readPreference(KEY) === 'system' ? 'system' : 'canvas';
}

/** Puts the choice where the stylesheet reads it. Called once as the app starts, and on a change. */
export function applyPointerFamily(family: PointerFamily = pointerFamily()): void {
  const root = globalThis.document?.documentElement;
  if (!root) return;
  if (family === 'system') root.setAttribute('data-pointer', 'system');
  else root.removeAttribute('data-pointer');
}

export function setPointerFamily(family: PointerFamily): void {
  writePreference(KEY, family);
  applyPointerFamily(family);
}
