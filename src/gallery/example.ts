import { parseDocument } from '../document/validate';
import type { DraftDocument } from '../document/types';
import { canvasFromFile } from './canvas';
import exampleFile from './example/online-store.draftcanvas?raw';

/**
 * "Try an example": the one small diagram that shows what Draft Canvas is for. It ships with the
 * app, so it opens offline and on first run, before anyone has chosen to load the starters
 * gallery, and it is opened only when a person asks for it.
 *
 * A small online store: a top view to read at a glance, an application taken apart two views down,
 * one part drawn in two views, a walkthrough that goes inside and comes back out, and two shapes
 * that say where in a (made-up) repository they come from. Nothing in it tells the reader what to
 * click: each of those shows itself the way it would in a diagram of their own.
 * `tests/example-diagram.test.ts` holds what it must go on showing.
 */
export const EXAMPLE_TITLE = 'Online store';

export function exampleFileDocument(): DraftDocument {
  const parsed = parseDocument(exampleFile);
  if (!parsed.ok) throw new Error(`The bundled example does not open: ${parsed.error}`);
  return parsed.document;
}

/** A new canvas holding the example. */
export function exampleCanvas(): DraftDocument {
  return canvasFromFile(exampleFileDocument(), EXAMPLE_TITLE);
}
