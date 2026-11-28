/**
 * Going to a shape somewhere else in the file, and what that leaves behind: the room entered, the
 * camera flown, the arrival lit, a place on the history to come back by, and a presentation's
 * telling kept for the way back. And the way back itself: Back and Forward along that history.
 *
 * One journey for everything that takes someone to another place in the diagram. A linked Junction
 * followed to where it continues (`commands/junctions.ts`) and a part followed to where else it is
 * drawn (`commands/appearances.ts`) both arrive here, so each frames the destination the same way,
 * flies the same journey and leaves the same trail. What is at the destination, and how it is put
 * in words, is the caller's; this file reads the stores and moves the camera. It changes no
 * document: travelling is navigation, never an edit.
 *
 * One move at a time. Within the room on screen the camera glides or flies (`junctions/journey`).
 * Into another room, where the camera stops is worked out from the file before anything moves and
 * handed to the room change as its landing (`uiStore.arrival`), so the picture of stepping through
 * the shape ends on it; nothing flies a second move after the room has landed.
 */
import { SCOPE_MS } from '../camera/moves';
import { inView, type Insets, type View } from '../camera/view';
import { fitCamera } from '../canvas/depthCamera';
import { canGoBack, canGoForward, EMPTY_PLACES, peekStop, step, travel, withoutStop, type Stop } from '../depth/history';
import { resolvePath, samePath, viewOf, type DepthPath } from '../depth/tree';
import type { DraftDocument, DraftViewport } from '../document/types';
import { junctionContext, type JunctionContext } from '../junctions/destination';
import { arrivalFrame, journeyOf, type Journey } from '../junctions/journey';
import { announce } from '../lib/announce';
import { motionMs } from '../lib/motion';
import { PRESENTATION_INSETS } from '../presentation/useFlowPlayback';
import { fileOf, useEditorStore } from '../store/editorStore';
import { useUiStore } from '../store/uiStore';
import { navigateToRoom } from './depthNavigation';
import { abandonTelling, keepTelling, resumeTelling, tellingOf } from './telling';
import type { Command, CommandContext } from './types';

/** Room the editor's own chrome needs: the toolbar above, the status bar and the trail below. */
const EDIT_INSETS: Insets = { top: 64, right: 56, bottom: 88, left: 56 };
/** `FlowPanel`'s footprint while it is open (`canvas/canvasFrame.ts`): 12 + 300 + 12. */
const FLOW_PANEL = 324;

/** How far into the journey the arrival ring starts, so it is opening as the camera settles. */
const ARRIVAL_LEAD = 0.72;
/** How long the arrival stays lit. Matches `dc-junction-arrive` in `canvas.css`. */
export const ARRIVAL_MS = 1100;

function insetsFor(ctx: CommandContext): Insets {
  if (ctx.editor.mode === 'present') return PRESENTATION_INSETS;
  return ctx.ui.flowPanelOpen ? { ...EDIT_INSETS, right: FLOW_PANEL } : EDIT_INSETS;
}

/** The context as it is now: a command's own `ctx` is a snapshot from before any room change. */
export function fresh(ctx: CommandContext): CommandContext {
  return { ...ctx, editor: useEditorStore.getState(), ui: useUiStore.getState() };
}

let arrivalTimer: ReturnType<typeof setTimeout> | null = null;
let flashTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Lights a shape as the camera settles on it, a move of `ms` after it set off. One arrival at a
 * time: a second journey started before the first has landed takes the ring with it rather than
 * leaving two.
 */
export function lightArrival(id: string, ms: number): void {
  if (arrivalTimer) clearTimeout(arrivalTimer);
  if (flashTimer) clearTimeout(flashTimer);
  const ui = useUiStore.getState();
  ui.setJumpFlashId(null);
  arrivalTimer = setTimeout(
    () => {
      arrivalTimer = null;
      useUiStore.getState().setJumpFlashId(id);
      flashTimer = setTimeout(() => {
        flashTimer = null;
        if (useUiStore.getState().jumpFlashId === id) useUiStore.getState().setJumpFlashId(null);
      }, ARRIVAL_MS);
    },
    // The journey as the camera takes it: under reduced motion the camera jumps at once (`calm`), and
    // a delay worked out from the full journey lit the ring up to 600 ms after the jump.
    Math.round(motionMs(ms) * ARRIVAL_LEAD),
  );
}

/**
 * Moves the camera along `journey`, within the room on screen. A presenter's guided framing steps
 * aside: this is their move. A room change still being flown is ended first, where it lands: its
 * picture is drawn for a camera that stays put, and a move under it was two at once.
 */
export function fly(ctx: CommandContext, to: DraftViewport, journey: Journey): void {
  if (journey.kind === 'none') return;
  if (useUiStore.getState().depthTransition) useUiStore.getState().setDepthTransition(null);
  if (ctx.editor.mode === 'present' && ctx.ui.presentation.framing !== 'manual') ctx.ui.setPresentation({ framing: 'manual' });
  void ctx.camera.setViewport(to, { duration: journey.duration, interpolate: journey.interpolate, ease: journey.ease });
}

/**
 * Where the camera stops for a shape in `room`, arrived at from another room: the frame Junction
 * travel gives it (`arrivalFrame`), judged against the view the room would otherwise open on, Fit
 * to view. Worked out from the file before anything moves, so the room change lands there itself.
 * Without a shape the room is arrived at as a room always is, and there is nothing to ask for.
 */
function landingIn(room: DraftDocument, context: JunctionContext | undefined, view: View, insets: Insets): { camera: DraftViewport; asked: boolean } {
  const opens = fitCamera(room.nodes, view) ?? room.viewport;
  if (!context) return { camera: opens, asked: false };
  return { camera: arrivalFrame(context.bounds, context.node, opens, view, insets).camera, asked: true };
}

/**
 * A place to go to: a shape, the room it is in, and what the trail calls the place. Without an
 * `id` the place is the room itself, arrived at the way the room is always arrived at.
 */
export interface TravelTarget {
  id?: string;
  path: DepthPath;
  /** How the place is named on the trail, unless `arrived` finds better words once there. */
  label: string;
}

export interface TravelOptions {
  /**
   * Where this was followed from, when it was from a shape: what Back returns to and points out.
   * Without one (a search result), where you were is remembered all the same.
   */
  from?: { id: string; label: string };
  /**
   * Asked with what surrounds the shape at the destination: the words to announce, and the trail's
   * name for the place when it depends on what was found.
   */
  arrived?: (context: JunctionContext) => { label?: string; says?: string };
}

/**
 * Goes to a shape, wherever in the file it is: enters its room, frames it with what it is wired
 * to, lights it as the camera settles, and leaves a place on the trail to come back by. A
 * presentation being told where the journey started is kept for the way back. Nothing is left
 * selected. `false` when nothing moved: the room could not be entered, or the shape was gone from
 * it by the time it was.
 *
 * A target with no shape is a room to stand in ("Go to where it's detailed"): entered as any room
 * is, with the camera its own arrival gives it, and the same place left on the trail, so Back
 * returns to the shape it was followed from.
 */
export async function travelTo(ctx: CommandContext, target: TravelTarget, options: TravelOptions = {}): Promise<boolean> {
  const start = fresh(ctx);
  const from = start.camera.getViewport();
  const view = { width: start.camera.viewWidth, height: start.camera.viewHeight };
  const here: Stop = {
    path: start.editor.path,
    camera: from,
    kind: 'jump',
    ...(options.from ? { focusId: options.from.id } : {}),
    label: options.from?.label ?? 'Where you were',
  };
  start.ui.setJunctionPeek(null);
  if (start.ui.contextMenu) start.ui.setContextMenu(null);
  const crossing = !samePath(start.editor.path, target.path);
  const telling = crossing ? tellingOf(start.editor) : undefined;

  // Already standing in the room asked for, and no shape in it to go to: nowhere to travel.
  if (!target.id && !crossing) return false;
  // The destination as the file has it now, read before anything moves: where the camera stops is
  // decided here, so a room change lands on it. It used to enter the room, wait two frames for it
  // to land on Fit to view, and fly on from there: two moves, the second over the first.
  const room = crossing ? viewOf(fileOf(start.editor), target.path) : start.editor.document;
  const context = room && target.id ? junctionContext(room, target.id) : undefined;
  if (!room || (target.id && !context)) return false;

  let camera: DraftViewport;
  let took: number;
  if (crossing) {
    const landing = landingIn(room, context, view, insetsFor(start));
    if (!(await navigateToRoom(target.path, { landing: landing.asked ? landing.camera : undefined, unrecorded: true }))) return false;
    camera = landing.camera;
    took = SCOPE_MS;
  } else {
    const arrival = arrivalFrame(context!.bounds, context!.node, from, view, insetsFor(start));
    const journey = journeyOf(from, arrival.camera, view);
    fly(start, arrival.camera, journey);
    camera = arrival.camera;
    took = journey.duration;
  }
  const there = fresh(start);
  // Deleted while the room was being entered, by this person's undo or somebody else's edit.
  if (target.id && !there.editor.document.nodes.some((node) => node.id === target.id)) return false;

  const found = context ? options.arrived?.(context) : undefined;
  const documentId = there.editor.document.metadata.id;
  there.ui.setPlaces(
    travel(there.ui.places, documentId, here, { path: target.path, camera, kind: 'jump', ...(target.id ? { focusId: target.id } : {}), label: found?.label ?? target.label }),
  );
  if (telling) keepTelling(here, telling);
  // Nothing is left selected: what was selected is off screen now, where Delete must not find it,
  // and selecting the destination would put its inspector over the place just arrived at. The Go
  // key carries on from here all the same (`junctionKey`).
  if (there.editor.selection.nodes.length > 0 || there.editor.selection.edges.length > 0) there.editor.setSelection({ nodes: [], edges: [] });
  if (target.id) lightArrival(target.id, took);

  if (found?.says) announce(found.says);
  return true;
}

/**
 * The camera a place on the history is returned to with. The one it was left with, exactly; unless
 * the shape it was about has moved out of that view since, when the camera goes to where the shape
 * is now, at the zoom it was left at wherever that still reads (`arrivalFrame`).
 */
function cameraOf(stop: Stop, room: DraftDocument, view: View, insets: Insets): DraftViewport {
  const context = stop.focusId ? junctionContext(room, stop.focusId) : undefined;
  if (!context || view.width <= 0 || view.height <= 0 || inView(context.node, stop.camera, view)) return stop.camera;
  return arrivalFrame(context.bounds, context.node, stop.camera, view, insets).camera;
}

/** The room a place on the history is in, as the file has it now; nothing when it no longer resolves. */
function roomAt(file: DraftDocument, path: DepthPath): DraftDocument | undefined {
  return resolvePath(file, path).length === path.length ? viewOf(file, path) : undefined;
}

/**
 * One place back or forward along the history. The camera returns to exactly where it was, in the
 * room it was in, and the shape that was followed there is pointed out. `false` at either end, and
 * for a place that is gone: its room deleted since, or the shape it was about. That place is taken
 * off the history, so the next press goes past it.
 */
export async function stepTrail(ctx: CommandContext, direction: -1 | 1): Promise<boolean> {
  const start = fresh(ctx);
  const documentId = start.editor.document.metadata.id;
  const from = start.camera.getViewport();
  const moved = step(start.ui.places, documentId, direction, { path: start.editor.path, camera: from });
  if (!moved) return false;
  const stop = moved.stop;
  const leaving = !samePath(start.editor.path, stop.path);
  const room = leaving ? roomAt(fileOf(start.editor), stop.path) : start.editor.document;
  if (!room || (stop.focusId && !room.nodes.some((node) => node.id === stop.focusId))) {
    // The shape whose inside it was in has been deleted since, or the shape that was gone to.
    start.ui.setPlaces(withoutStop(start.ui.places, stop));
    abandonTelling(stop);
    start.ui.notify('That part of the diagram is no longer there.');
    return false;
  }
  start.ui.setJunctionPeek(null);
  const telling = leaving ? tellingOf(start.editor) : undefined;
  const view = { width: start.camera.viewWidth, height: start.camera.viewHeight };
  const camera = cameraOf(stop, room, view, insetsFor(start));

  let took: number;
  if (leaving) {
    // One move: the room change lands on the camera the place was left with.
    if (!(await navigateToRoom(stop.path, { landing: camera, unrecorded: true }))) return false;
    took = SCOPE_MS;
  } else {
    const journey = journeyOf(from, camera, view);
    fly(start, camera, journey);
    took = journey.duration;
  }
  const there = fresh(start);
  there.ui.setPlaces(moved.places);
  // Kept with the place being left as the history now holds it (`step` writes the camera on it).
  const left = moved.places.stops[start.ui.places.index];
  if (telling && left) keepTelling(left, telling);
  if (leaving) resumeTelling(stop);

  if (there.editor.selection.nodes.length > 0 || there.editor.selection.edges.length > 0) there.editor.setSelection({ nodes: [], edges: [] });
  if (stop.focusId && there.editor.document.nodes.some((node) => node.id === stop.focusId)) lightArrival(stop.focusId, took);
  announce(`${direction < 0 ? 'Back to' : 'Forward to'} ${stop.label}`);
  return true;
}

/** Whether Back and Forward have somewhere to go, and what they would say. */
export function trailState(ctx: Pick<CommandContext, 'editor' | 'ui'>): { back: Stop | undefined; forward: Stop | undefined } {
  // Both guarded: the shortcut sheet builds its catalogue from a stand-in context with neither.
  const documentId = ctx.editor.document?.metadata?.id;
  const places = ctx.ui.places ?? EMPTY_PLACES;
  if (!documentId) return { back: undefined, forward: undefined };
  return {
    back: canGoBack(places, documentId) ? peekStop(places, documentId, -1) : undefined,
    forward: canGoForward(places, documentId) ? peekStop(places, documentId, 1) : undefined,
  };
}

/** Back and Forward, wherever commands are listed — while editing, reading or presenting. */
export function trailCommands(ctx: CommandContext): Command[] {
  const { back, forward } = trailState(ctx);
  const commands: Command[] = [];
  if (back) {
    commands.push({
      id: 'junction-back',
      title: 'Go back',
      group: 'view',
      hint: back.label,
      keywords: ['junction', 'previous', 'return', 'history', 'navigate'],
      shortcut: 'Shift G',
      run: (inner) => void stepTrail(inner, -1),
    });
  }
  if (forward) {
    commands.push({
      id: 'junction-forward',
      title: 'Go forward',
      group: 'view',
      hint: forward.label,
      keywords: ['junction', 'next', 'history', 'navigate'],
      shortcut: 'Alt G',
      run: (inner) => void stepTrail(inner, 1),
    });
  }
  return commands;
}
