/**
 * Where moving through a diagram has taken you, so you can go back.
 *
 * A browser's history, for one diagram: a list of places and which one you are at. Every way of
 * going somewhere writes here: stepping into a shape and back out of it, following a linked
 * Junction or a part to where else it is drawn, a search result, a finding in another view. Going
 * records where you left from, drops any places ahead (you went somewhere new), and adds where you
 * arrive. Back and forward move along the list, and write down where the camera was as you leave a
 * place, so coming back to it puts you exactly where you were.
 *
 * It began as the trail Junction travel left (`junctions/trail.ts`), and stepping into a shape kept
 * no history at all: coming back out always landed on Fit to view. One list now, so the way back is
 * the same whichever way you went.
 *
 * It is navigation and nothing else: session-local, bounded, never saved, never undone, never
 * shared, and it never touches the document. Pure: each function returns the next history.
 */
import type { DraftViewport } from '../document/types';
import { samePath, type DepthPath } from './tree';

/** How many places are remembered; the oldest are forgotten first. */
export const PLACES_LIMIT = 50;

/**
 * How a place came to be remembered. `room`: one end of a step into a shape or back out of it.
 * `jump`: one end of a journey to somewhere named, wherever it is. The controls for going back are
 * only shown once there has been a jump: stepping in and out has its own way back (⌘↑).
 */
export type StopKind = 'room' | 'jump';

export interface Stop {
  /** The room, as owner node ids from the file inward. */
  path: DepthPath;
  /** The camera there. */
  camera: DraftViewport;
  /** The shape that was gone from or arrived at here, when there was one: what to point out on return. */
  focusId?: string;
  kind: StopKind;
  /** How the place is named in the controls: "A · Payment Execution". */
  label: string;
}

export interface Places {
  /** The diagram the history belongs to. A history read against any other diagram is empty. */
  documentId: string | null;
  stops: readonly Stop[];
  /** Where you are in `stops`; `-1` when there are none. */
  index: number;
}

export const EMPTY_PLACES: Places = Object.freeze({ documentId: null, stops: Object.freeze([]) as readonly Stop[], index: -1 });

/** The history as it applies to `documentId`: itself, or empty when it was laid in another diagram. */
function forDocument(places: Places, documentId: string): Places {
  return places.documentId === documentId ? places : { documentId, stops: [], index: -1 };
}

/**
 * Records one journey: leaving `from`, arriving at `to`.
 *
 * `from` replaces the place you were at (the camera may have moved since you arrived there), unless
 * you had wandered to another room, in which case it is a new place after it. Anything ahead is
 * dropped, as in any history: forward only ever means "back to where I just came from".
 */
export function travel(places: Places, documentId: string, from: Stop, to: Stop): Places {
  const current = forDocument(places, documentId);
  const kept = current.stops.slice(0, current.index + 1);
  const here = kept[kept.length - 1];
  if (here && samePath(here.path, from.path)) kept[kept.length - 1] = leaving(here, from);
  else kept.push(from);
  kept.push(to);
  const stops = kept.length > PLACES_LIMIT ? kept.slice(kept.length - PLACES_LIMIT) : kept;
  return { documentId, stops, index: stops.length - 1 };
}

/**
 * The place you were at, as it is written down on leaving it. The camera is the one you leave with.
 * What the place was about stays: a jump to Orders that is then stepped in from was replaced
 * wholesale by "a room that was left", and came back with no shape to point out, a room's name for
 * a label, and no jump left to ask for the way-back controls. Only a leaving that names a shape of
 * its own (a Junction followed from here) says something newer about the place.
 */
function leaving(here: Stop, from: Stop): Stop {
  if (here.kind !== 'jump' || from.focusId !== undefined) return from;
  return { ...from, kind: 'jump', ...(here.focusId === undefined ? {} : { focusId: here.focusId }), label: here.label };
}

export function canGoBack(places: Places, documentId: string): boolean {
  return places.documentId === documentId && places.index > 0;
}

export function canGoForward(places: Places, documentId: string): boolean {
  return places.documentId === documentId && places.index >= 0 && places.index < places.stops.length - 1;
}

/** The place back (`-1`) or forward (`1`) would go to, without going. */
export function peekStop(places: Places, documentId: string, direction: -1 | 1): Stop | undefined {
  if (places.documentId !== documentId) return undefined;
  return places.stops[places.index + direction];
}

/** The place you are at, as the history has it. */
export function currentStop(places: Places, documentId: string): Stop | undefined {
  return places.documentId === documentId ? places.stops[places.index] : undefined;
}

/**
 * The place you are at, when the history has it right: its current place is the room at `path`.
 * It is wrong after any room change it did not make (someone found in another room, a presenter
 * followed, an undo that reaches into another room, a collaborator's change), and what it remembers
 * is then about an older visit: not where you have just been.
 */
export function standingAt(places: Places, documentId: string, path: DepthPath): Stop | undefined {
  const here = currentStop(places, documentId);
  return here && samePath(here.path, path) ? here : undefined;
}

/**
 * Whether anything here was a jump. Stepping into shapes and back out leaves a history too, but
 * asks for no controls: they appear with the first journey that ⌘↑ alone would not undo.
 */
export function holdsJump(places: Places, documentId: string): boolean {
  return places.documentId === documentId && places.stops.some((stop) => stop.kind === 'jump');
}

/**
 * The last time you were in the room at `path`, looking back from where you are: what coming back
 * out to it restores. Never a place ahead, which is somewhere you went back from.
 */
export function lastAt(places: Places, documentId: string, path: DepthPath): Stop | undefined {
  if (places.documentId !== documentId) return undefined;
  for (let at = places.index; at >= 0; at -= 1) {
    const stop = places.stops[at]!;
    if (samePath(stop.path, path)) return stop;
  }
  return undefined;
}

export interface Step {
  places: Places;
  /** Where to go. */
  stop: Stop;
}

/**
 * Moves one place along the history. `here` is where the camera is as you leave: it is written on the
 * place you are leaving, so the opposite step returns to this exact view. `null` at either end.
 */
export function step(places: Places, documentId: string, direction: -1 | 1, here: Pick<Stop, 'path' | 'camera'>): Step | null {
  if (places.documentId !== documentId) return null;
  const target = places.stops[places.index + direction];
  const leaving = places.stops[places.index];
  if (!target || !leaving) return null;
  const stops = places.stops.slice();
  // Only when still in that place's room: a camera from another room would mean nothing there.
  if (samePath(leaving.path, here.path)) stops[places.index] = { ...leaving, camera: here.camera };
  return { places: { documentId, stops, index: places.index + direction }, stop: target };
}

/**
 * Back, from somewhere the history did not take you: to the place it last knew you at, which is
 * where you were. `here` (where you are now) is written after it, so Forward returns there, and
 * anything that was ahead is dropped, as for any new place. `null` with no place to go back to.
 */
export function stepBackFrom(places: Places, documentId: string, here: Stop): Step | null {
  const known = currentStop(places, documentId);
  if (!known) return null;
  return { places: { documentId, stops: [...places.stops.slice(0, places.index + 1), here], index: places.index }, stop: known };
}

/**
 * The history with only the places `keep` asks for, and the one you are at, which is how the way
 * to the others is still found. Empty when nothing is asked for: then there is nothing to keep
 * a place for.
 */
export function keeping(places: Places, keep: (stop: Stop) => boolean): Places {
  const here = places.stops[places.index];
  if (!here || !places.stops.some(keep)) return EMPTY_PLACES;
  const stops = places.stops.filter((stop) => stop === here || keep(stop));
  return { documentId: places.documentId, stops, index: stops.indexOf(here) };
}

/**
 * The history without a place that turned out to be gone (its room was deleted). The position moves
 * so that it still names the place you are actually at.
 */
export function withoutStop(places: Places, gone: Stop): Places {
  const at = places.stops.indexOf(gone);
  if (at < 0) return places;
  const stops = places.stops.filter((stop) => stop !== gone);
  if (stops.length === 0) return { documentId: places.documentId, stops, index: -1 };
  const index = Math.min(stops.length - 1, at <= places.index ? Math.max(0, places.index - 1) : places.index);
  return { documentId: places.documentId, stops, index };
}
