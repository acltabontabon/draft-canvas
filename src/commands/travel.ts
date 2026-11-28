/**
 * Going to a shape somewhere else in the file, and what that leaves behind: the room entered, the
 * camera flown, the arrival lit, a place on the trail to come back by, and a presentation's telling
 * kept for the way back.
 *
 * One journey for everything that takes someone to another place in the diagram. A linked Junction
 * followed to where it continues (`commands/junctions.ts`) and a part followed to where else it is
 * drawn (`commands/appearances.ts`) both arrive here, so each frames the destination the same way,
 * flies the same journey and leaves the same trail. What is at the destination, and how it is put
 * in words, is the caller's; this file reads the stores and moves the camera. It changes no
 * document: travelling is navigation, never an edit.
 */
import { playbackFlowOf } from '../document/sequenceFlow';
import type { DraftViewport } from '../document/types';
import { samePath, type DepthPath } from '../depth/tree';
import { junctionContext, type JunctionContext } from '../junctions/destination';
import { arrivalFrame, journeyOf, type Insets, type Journey } from '../junctions/journey';
import { travel, type TrailStop } from '../junctions/trail';
import { announce } from '../lib/announce';
import { motionMs } from '../lib/motion';
import { PRESENTATION_INSETS } from '../presentation/useFlowPlayback';
import { useEditorStore, type EditorStore, type FlowPlaybackState } from '../store/editorStore';
import { useUiStore } from '../store/uiStore';
import { navigateToRoom } from './depthNavigation';
import type { CommandContext } from './types';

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

/**
 * What was being presented in a place a journey left, kept with that place on the trail. A flow is
 * told in its own room: stepping into another lets its playback go, since nothing of it is there to
 * show. Coming back by the trail carries it on from the step it was on, as the guide promises; it
 * used to end there, flow bar and all. As transient as the trail: never saved, undone or shared.
 */
interface Telling {
  path: DepthPath;
  playback: Pick<FlowPlaybackState, 'flowId' | 'sequenceNodeId' | 'walk' | 'step' | 'stage'>;
  selectedFlowId: string | null;
}

const toldAt = new WeakMap<TrailStop, Telling>();

/** The presentation under way, if one is being told, to carry on with on the way back. */
export function tellingOf(editor: EditorStore): Telling | undefined {
  const { mode, flowPlayback, selectedFlowId, path } = editor;
  if (mode !== 'present' || !flowPlayback.active || flowPlayback.flowId === null) return undefined;
  const { flowId, sequenceNodeId, walk, step: at, stage } = flowPlayback;
  return { path, playback: { flowId, sequenceNodeId, walk, step: at, stage }, selectedFlowId };
}

/** Keeps what was being told with the place it was told in, for `resumeTelling` on the way back. */
export function keepTelling(stop: TrailStop, telling: Telling): void {
  toldAt.set(stop, telling);
}

/** Carries on with what was being told at `stop`, once back in its room, while presenting and if it is still there. */
export function resumeTelling(stop: TrailStop): void {
  const told = toldAt.get(stop);
  if (!told) return;
  toldAt.delete(stop);
  const editor = useEditorStore.getState();
  if (editor.mode !== 'present' || editor.flowPlayback.active || !samePath(editor.path, told.path)) return;
  const { flowId, sequenceNodeId, walk } = told.playback;
  if (!playbackFlowOf(editor.document, flowId, sequenceNodeId, walk)) return;
  editor.setFlowPlayback({ active: true, ...told.playback });
  if (told.selectedFlowId !== null && editor.document.flows.some((flow) => flow.id === told.selectedFlowId)) editor.setSelectedFlowId(told.selectedFlowId);
}

let arrivalTimer: ReturnType<typeof setTimeout> | null = null;
let flashTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Lights a shape as the camera settles on it. One arrival at a time: a second journey started
 * before the first has landed takes the ring with it rather than leaving two.
 */
export function lightArrival(id: string, journey: Journey): void {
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
    Math.round(motionMs(journey.duration) * ARRIVAL_LEAD),
  );
}

/** Moves the camera along `journey`. A presenter's guided framing steps aside: this is their move. */
export function fly(ctx: CommandContext, to: DraftViewport, journey: Journey): void {
  if (journey.kind === 'none') return;
  if (ctx.editor.mode === 'present' && ctx.ui.presentation.framing !== 'manual') ctx.ui.setPresentation({ framing: 'manual' });
  void ctx.camera.setViewport(to, { duration: journey.duration, interpolate: journey.interpolate, ease: journey.ease });
}

/** Two frames: long enough for the canvas to have drawn the room just entered and set its camera. */
function nextPaint(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame !== 'function') resolve();
    else requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}

/** Stands in `path`, and says where the camera is once there. `null` when the room refused. */
export async function enter(ctx: CommandContext, path: DepthPath): Promise<CommandContext | null> {
  if (samePath(ctx.editor.path, path)) return ctx;
  if (!(await navigateToRoom(path))) return null;
  // The room's own arrival (fit to view, and the picture of stepping in) sets the camera first.
  await nextPaint();
  return fresh(ctx);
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
   * Asked once the destination's room is on screen, with what surrounds the shape there: the words
   * to announce, and the trail's name for the place when it depends on what was found.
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
  const here: TrailStop = {
    path: start.editor.path,
    camera: start.camera.getViewport(),
    ...(options.from ? { junctionId: options.from.id } : {}),
    label: options.from?.label ?? 'Where you were',
  };
  start.ui.setJunctionPeek(null);
  if (start.ui.contextMenu) start.ui.setContextMenu(null);
  const telling = samePath(start.editor.path, target.path) ? undefined : tellingOf(start.editor);

  // Already standing in the room asked for, and no shape in it to go to: nowhere to travel.
  if (!target.id && samePath(start.editor.path, target.path)) return false;
  const there = await enter(start, target.path);
  if (!there) return false;
  const context = target.id ? junctionContext(there.editor.document, target.id) : undefined;
  // Deleted while the room was being entered, by this person's undo or somebody else's edit.
  if (target.id && !context) return false;

  let camera = there.camera.getViewport();
  let journey: Journey | undefined;
  if (context) {
    const view = { width: there.camera.viewWidth, height: there.camera.viewHeight };
    const arrival = arrivalFrame(context.bounds, context.node, camera, view, insetsFor(there));
    journey = journeyOf(camera, arrival.camera, view);
    fly(there, arrival.camera, journey);
    camera = arrival.camera;
  }

  const found = context ? options.arrived?.(context) : undefined;
  const documentId = there.editor.document.metadata.id;
  there.ui.setJunctionTrail(
    travel(there.ui.junctionTrail, documentId, here, { path: target.path, camera, ...(target.id ? { junctionId: target.id } : {}), label: found?.label ?? target.label }),
  );
  if (telling) keepTelling(here, telling);
  // Nothing is left selected: what was selected is off screen now, where Delete must not find it,
  // and selecting the destination would put its inspector over the place just arrived at. The Go
  // key carries on from here all the same (`junctionKey`).
  if (there.editor.selection.nodes.length > 0 || there.editor.selection.edges.length > 0) there.editor.setSelection({ nodes: [], edges: [] });
  if (target.id && journey) lightArrival(target.id, journey);

  if (found?.says) announce(found.says);
  return true;
}
