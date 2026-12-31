import { landingCamera, type AskedLanding, type Refit } from '../canvas/depthCamera';
import { cameraNow, settled, type Standing } from '../canvas/liveCamera';
import { lastAt, peekStop, standingAt, travel, type Stop } from '../depth/history';
import { canCreateInside, hasInside, ownerAt, samePath, viewOf, type DepthPath } from '../depth/tree';
import { displayNameFor } from '../document/factory';
import { drawnLookup, shownNodes } from '../document/folding';
import { boundsOf } from '../document/geometry';
import { LIMITS } from '../document/limits';
import type { DraftDocument, DraftViewport } from '../document/types';
import { isEditableTarget } from '../lib/isEditableTarget';
import { prefersReducedMotion } from '../lib/motion';
import { roomShown } from '../presentation/shown';
import { dimensionShown } from '../store/classView';
import { fileOf, useEditorStore, type EditorStore } from '../store/editorStore';
import { proposedSetOf } from '../store/proposed';
import { useUiStore } from '../store/uiStore';
import { pictureRoom, takePicture, rectOfEntrance, rectOfRoom, type ScreenRect } from './depthRects';
import { flash, focusNodes, jumpCamera } from './search';
import { hasTelling, keepTelling, resumeTelling, tellingOf, type Telling } from './telling';
import type { CommandContext } from './types';

/**
 * Stepping into or out of a shape, from wherever it is asked for — a shortcut, a command, the
 * context menu, the depth map.
 *
 * Two things happen here that the store deliberately does not do. First, whatever is being typed
 * is let go of: a label only reaches the document when its field blurs, and navigating swaps the
 * room the canvas is drawing, so the text would otherwise be committed to a room nobody is looking
 * at. Second, the shape's rectangle is measured *before* the move and handed to the transition, so
 * the room can appear to grow out of the shape it belongs to — a picture of what just happened,
 * played after the fact, which nothing else waits on.
 *
 * Kept out of `EditorScreen.tsx` so that file exports only its component, which is what keeps Fast
 * Refresh working for the editor.
 */
async function commitEditing(): Promise<void> {
  const active = document.activeElement;
  if (!isEditableTarget(active)) return;
  (active as HTMLElement).blur();
  // One tick for React to run the blur handler that writes the text.
  await new Promise((resolve) => window.setTimeout(resolve, 0));
}

function play(direction: 'in' | 'out', nodeId: string, from: ScreenRect | null): void {
  if (prefersReducedMotion()) return;
  useUiStore.getState().setDepthTransition({ id: Date.now(), direction, nodeId, from });
}

/**
 * Where the camera is as a room is left, to write on the history. The canvas says when there is one
 * (`liveCamera.ts`): the store's own `liveViewport` hears a person's gestures and nothing else, so a
 * view arrived at by Fit, by a jump or by a step of a presentation would be remembered as wherever
 * the last drag ended. Without a canvas (a headless caller) that is the best there is.
 */
function standingIn(state: EditorStore, given?: Standing): Standing {
  return given ?? cameraNow() ?? { camera: state.liveViewport ?? state.document.viewport, view: { width: 0, height: 0 } };
}

/** How a room is named on the history: the shape whose inside it is, or the top level. */
export function roomLabel(file: DraftDocument, path: DepthPath): string {
  const owner = path.length > 0 ? ownerAt(file, path) : undefined;
  return owner ? `inside ${displayNameFor(owner)}` : 'the top level';
}

/** The camera a room will be arrived in with, for the history: the landing asked for, else Fit to view. */
function landedIn(room: DraftDocument, standing: Standing, landing: AskedLanding | null, path: DepthPath): DraftViewport {
  const { view } = standing;
  if (view.width > 0 && view.height > 0) return landingCamera(shownNodes(room.nodes), view, landing, path.length > 0) ?? room.viewport;
  return landing?.camera ?? room.viewport;
}

/**
 * Writes one move on the history (`depth/history.ts`): the one place a stop is pushed for stepping
 * into a shape, stepping out, and going to a room or an element elsewhere. (`travel.ts` writes its
 * own, for a journey it has the words for.) Anything being presented in the place left is kept
 * with it, to carry on with on the way back.
 */
function record(documentId: string, from: Stop, to: Stop, telling: Telling | undefined): void {
  const ui = useUiStore.getState();
  ui.setPlaces(travel(ui.places, documentId, from, to));
  if (telling) keepTelling(from, telling);
}

/** How one room change is to be made, by whoever asked for it. */
interface Step {
  /**
   * Asked for by itself (⌘↓, ⌘↑, a Depth plate), not as a leg of a longer journey: it is written
   * on the history, what is being presented is kept and picked up again, and the camera comes back
   * to the view the room was left with.
   */
  own: boolean;
  /** For a leg of a journey: the camera to land with, or `null` for Fit to view. */
  landing?: AskedLanding | null;
  /** Where the camera is, from a caller that holds one. */
  standing?: Standing;
  /**
   * A step of a walkthrough going inside a shape, or coming back out (`commands/presentation.ts`).
   * A room change like any other asked for by itself: written on the history, with what was being
   * told kept with the place left. But the walkthrough says where it lands (`landing`) and what is
   * told on arrival (`arrive`), so nothing kept in the room arrived in is picked up in its place.
   */
  authored?: {
    /** Writes what is told in the room arrived in, in the same breath as the room change. */
    arrive: () => void;
    /** Coming back out onto the step that went inside: the view it was left with, when the history has it. */
    resume?: boolean;
    /**
     * Whether the presentation that asked is still under way, asked once the wait for a field being
     * typed in is over. Present left in that tick used to be followed by the room change all the
     * same: Escape, and then the editor inside a shape nobody had opened.
     */
    still: () => boolean;
  };
}

async function stepIn(nodeId: string, how: Step): Promise<boolean> {
  await commitEditing();
  if (how.authored && !how.authored.still()) return false;
  const entrance = rectOfEntrance(nodeId);
  const state = useEditorStore.getState();
  const ui = useUiStore.getState();
  const documentId = state.document.metadata.id;
  const path = [...state.path, nodeId];
  const standing = how.own ? standingIn(state, how.standing) : null;
  const telling = how.own ? tellingOf(state) : undefined;
  // Something was being presented in there when it was last left: it is picked up again, in the
  // view it was being told in. Any other step in lands on Fit to view, as it always has. Only while
  // the history has where you are right (`standingAt`): what it remembers of that room is otherwise
  // from before a room change it never saw.
  const known = how.own && state.mode === 'present' && standingAt(ui.places, documentId, state.path) !== undefined;
  const left = known ? lastAt(ui.places, documentId, path) : undefined;
  const told = !how.authored && left && hasTelling(left) ? left : undefined;
  const landing = how.authored ? (how.landing ?? null) : how.own ? (told ? { camera: told.camera } : null) : (how.landing ?? null);
  // Flown as the audience was seeing it (`presentation/shown.ts`): what a built-up telling has not
  // reached left out, and each part at the strength its step gave it. Drawn whole and plain, going
  // inside a shape showed everything still to come, at full strength, for the length of the move.
  if (!prefersReducedMotion()) {
    const shown = roomShown(state);
    pictureRoom({ grid: true, room: shown.room, selectedFlowId: state.selectedFlowId, shown, proposedEdges: proposedSetOf(state).edges, classes: dimensionShown(state, useUiStore.getState().classView) });
  }
  // Before the room changes: whatever lands it reads this as it does (`canvas/arrival.ts`).
  ui.setArrival(landing ? { path, ...landing } : null);
  if (!useEditorStore.getState().enterInside(nodeId)) {
    takePicture(); // dropped: a move that didn't happen keeps no picture of the room
    ui.setArrival(null);
    return false;
  }
  if (standing) {
    const file = fileOf(useEditorStore.getState());
    record(
      documentId,
      { path: state.path, camera: standing.camera, kind: 'room', label: roomLabel(file, state.path) },
      { path, camera: landedIn(useEditorStore.getState().document, standing, landing, path), kind: 'room', label: roomLabel(file, path) },
      telling,
    );
  }
  if (told) resumeTelling(told);
  how.authored?.arrive();
  if (entrance) play('in', nodeId, entrance);
  else takePicture();
  return true;
}

async function stepOut(depth: number | undefined, how: Step): Promise<boolean> {
  await commitEditing();
  if (how.authored && !how.authored.still()) return false;
  const state = useEditorStore.getState();
  if (state.path.length === 0) return false;
  const target = depth ?? state.path.length - 1;
  const owner = state.path[target];
  // Measured while it is still on screen: the climb closes from this frame onto the shape.
  const room = rectOfRoom();
  const ui = useUiStore.getState();
  const documentId = state.document.metadata.id;
  const path = state.path.slice(0, target);
  const standing = how.own ? standingIn(state, how.standing) : null;
  const telling = how.own ? tellingOf(state) : undefined;
  // The view the room being returned to was left with, the last time it was: coming back out puts
  // you where you were, as long as that view still shows the shape you are coming out of
  // (`landingCamera`). A presentation left there is picked up in its own frame, whatever it showed.
  //
  // Only while the history has where you are right. After a room change it did not make (someone
  // found in another room, a presenter followed, an undo that reached into another room), the last
  // view it holds of the room above is from an older visit: coming out of Billing landed on the
  // view Shop had been entered from. Then it is Fit to view, as it was before there was a history.
  const known = how.own && owner !== undefined && standingAt(ui.places, documentId, state.path) !== undefined;
  const left = known ? lastAt(ui.places, documentId, path) : undefined;
  const told = left && state.mode === 'present' && hasTelling(left);
  const landing = how.authored
    ? how.authored.resume && left
      ? { camera: left.camera }
      : (how.landing ?? null)
    : how.own
      ? left && owner
        ? { camera: left.camera, ...(told ? {} : { show: owner }) }
        : null
      : (how.landing ?? null);
  if (!prefersReducedMotion()) {
    const shown = roomShown(state);
    pictureRoom({ grid: false, room: shown.room, selectedFlowId: state.selectedFlowId, shown, proposedEdges: proposedSetOf(state).edges, classes: dimensionShown(state, useUiStore.getState().classView) });
  }
  ui.setArrival(landing ? { path, ...landing } : null);
  state.exitTo(target);
  // Refused (a drag or a resize is still under way): nothing moved, so nothing is selected or played.
  const after = useEditorStore.getState();
  if (!owner || after.path.length !== target) {
    takePicture(); // dropped, as above
    ui.setArrival(null);
    return false;
  }
  // The shape this room belongs to is back on screen, and the room closes onto it — followed frame
  // by frame, since the camera is still on its way there. It is left selected so ⌘↓ goes straight
  // back in — except while presenting, where a selection ring is not part of the picture.
  if (after.mode !== 'present') after.setSelection({ nodes: [owner], edges: [] });
  if (standing) {
    const file = fileOf(after);
    record(
      documentId,
      { path: state.path, camera: standing.camera, kind: 'room', label: roomLabel(file, state.path) },
      { path, camera: landedIn(after.document, standing, landing, after.path), kind: 'room', label: roomLabel(file, path) },
      telling,
    );
  }
  if (how.authored) how.authored.arrive();
  else if (left) resumeTelling(left);
  play('out', owner, room);
  return true;
}

/**
 * The shape whose inside was just come back out of, standing where that left you. While editing,
 * stepping out leaves that shape selected so ⌘↓ goes straight back in; while presenting nothing is
 * selected, so the history answers instead. Nothing once you have gone anywhere else since, and
 * nothing after a jump: only a step out (both places are `room` ones) is the other half of ⌘↓. It
 * used to answer after a jump out of a room one level down as well, which made ⌘↓ go back to
 * wherever a search result had been.
 */
export function shapeLeft(): string | undefined {
  const editor = useEditorStore.getState();
  const places = useUiStore.getState().places;
  const documentId = editor.document.metadata.id;
  const here = standingAt(places, documentId, editor.path);
  const before = peekStop(places, documentId, -1);
  if (!here || !before || here.kind !== 'room' || before.kind !== 'room') return undefined;
  if (before.path.length !== editor.path.length + 1 || !samePath(before.path.slice(0, -1), editor.path)) return undefined;
  const id = before.path[before.path.length - 1];
  return editor.document.nodes.some((node) => node.id === id) ? id : undefined;
}

/** Step into a shape's own architecture. */
export async function lookInside(nodeId: string): Promise<void> {
  await stepIn(nodeId, { own: true });
}

/**
 * A step of a walkthrough goes inside a shape: one room change, landing where the walkthrough says
 * (`null` is Fit to view), with `arrive` writing what is told there before anything is drawn.
 * `still` says whether the presentation that asked is still under way; with it over, nothing moves.
 */
export async function stepInside(nodeId: string, landing: AskedLanding | null, arrive: () => void, still: () => boolean): Promise<boolean> {
  return stepIn(nodeId, { own: true, landing, authored: { arrive, still } });
}

/**
 * A walkthrough comes back out of the shape a step went inside: one room change. `resume` lands on
 * the view the room was left with, when the history still has it (back onto the step that went
 * inside); otherwise it lands on `landing`, the frame of the step being carried on with.
 */
export async function stepBackOut(landing: AskedLanding | null, arrive: () => void, still: () => boolean, resume = false): Promise<boolean> {
  return stepOut(undefined, { own: true, landing, authored: { arrive, resume, still } });
}

/** Climb back out — one room by default, or all the way out to `depth`. */
export async function backOut(depth?: number): Promise<void> {
  await stepOut(depth, { own: true });
}

/**
 * A room beside the one you are in: the inside of another shape in the room above (a Depth plate
 * on your own row). One journey, with one place on the history and one landing. It used to be a
 * step out and then a step in: two moves, two places, and while presenting the room above told its
 * flow again for the two frames between, to everyone following.
 */
export async function lookBeside(nodeId: string): Promise<void> {
  const { path } = useEditorStore.getState();
  if (path.length === 0) return;
  await navigateToRoom([...path.slice(0, -1), nodeId]);
}

/** Whether every room along `path` can be stood in, as the file is now. */
function enterable(file: DraftDocument, path: DepthPath): boolean {
  if (path.length > LIMITS.maxInsideDepth) return false;
  let nodes = file.nodes;
  for (const id of path) {
    const owner = nodes.find((node) => node.id === id);
    if (!owner || !(hasInside(owner) || canCreateInside(owner))) return false;
    nodes = owner.inside?.nodes ?? [];
  }
  return true;
}

/** Two frames: long enough for the canvas to have drawn the room just arrived in. */
function nextPaint(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame !== 'function' || !document.querySelector('.react-flow__viewport')) resolve();
    else requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}

/** How a journey to another room is to be made. */
export interface Going {
  /**
   * The camera to arrive with, in place of Fit to view: worked out by the caller from the room as
   * the file has it, before anything moves, so the room change lands there and nothing flies a
   * second move after it (`uiStore.arrival`).
   */
  landing?: DraftViewport;
  /** `landing` is a fit, to be worked out again for the pane the room lands in (`Refit`). */
  refit?: Refit;
  /** Left off the history: the caller writes the whole journey there itself (`travel.ts`). */
  unrecorded?: boolean;
  /** The shape gone to, to point out again when the history returns here. */
  focusId?: string;
  /** What the history calls the place arrived at; the room, when nothing better is known. */
  label?: string;
  /** Where the camera is, from a caller that holds one; the canvas is asked otherwise. */
  standing?: Standing;
}

/**
 * Stand in the room at `path`, from wherever you are. Out to the deepest room both paths share,
 * then down the rest of the way — each step is the ordinary navigation, so the room transitions
 * play exactly as they do by hand. `false` when the climb refused (a drag was still under way, or a
 * room stopped resolving) and you are somewhere else than asked.
 *
 * However many rooms it passes through, it is one place on the history: where you were, and where
 * you arrive.
 */
export async function navigateToRoom(path: readonly string[], going: Going = {}): Promise<boolean> {
  const before = useEditorStore.getState();
  const from = before.path;
  if (samePath(from, path)) return true;
  // The whole way is looked at before the first step of it. A journey that could not be finished
  // (a room deleted meanwhile, a shape that has no inside) used to climb out first and find that
  // out afterwards: `false`, but standing at the top with a history that still said the room left,
  // and whatever was being presented there ended. A journey that is refused changes nothing.
  if (!enterable(fileOf(before), path)) return false;
  const standing = going.unrecorded ? null : standingIn(before, going.standing);
  const telling = going.unrecorded ? undefined : tellingOf(before);
  const landing: AskedLanding | null = going.landing ? { camera: going.landing, ...(going.refit ? { refit: going.refit } : {}) } : null;
  let shared = 0;
  while (shared < from.length && shared < path.length && from[shared] === path[shared]) shared += 1;
  // Only the last leg lands on what was asked for: the rooms passed through on the way land as
  // rooms always do, and are gone again before anyone could be looking for something in them.
  const descends = path.length > shared;
  const climbs = from.length > shared;
  if (climbs && !(await stepOut(shared, { own: false, landing: descends ? null : landing }))) return false;
  // Out of one room and into another: the room between has to be drawn before the shape can be
  // stepped into from it, or there is no shape on screen for the room to open out of.
  if (climbs && descends) await nextPaint();
  for (let depth = shared; depth < path.length; depth += 1) {
    if (!(await stepIn(path[depth]!, { own: false, landing: depth === path.length - 1 ? landing : null }))) break;
  }
  const after = useEditorStore.getState();
  if (!samePath(after.path, path)) {
    useUiStore.getState().setArrival(null);
    return false;
  }
  if (standing) {
    const file = fileOf(after);
    record(
      after.document.metadata.id,
      { path: from, camera: standing.camera, kind: 'jump', label: 'Where you were' },
      { path: after.path, camera: landedIn(after.document, standing, landing, after.path), kind: 'jump', ...(going.focusId ? { focusId: going.focusId } : {}), label: going.label ?? roomLabel(file, path) },
      telling,
    );
  }
  return true;
}

/** What an element is called on the history, and the box the camera frames to show it. */
function frameOf(room: DraftDocument, target: { kind: 'node' | 'edge'; id: string }): { bounds: ReturnType<typeof boundsOf>; name: string } | null {
  if (target.kind === 'node') {
    const node = room.nodes.find((candidate) => candidate.id === target.id);
    return node ? { bounds: boundsOf([drawnLookup(room.nodes).get(node.id)!]), name: displayNameFor(node) } : null;
  }
  const edge = room.edges.find((candidate) => candidate.id === target.id);
  if (!edge) return null;
  // A connector has no box of its own, so the camera frames what it runs between.
  const ends = room.nodes.filter((node) => node.id === edge.source || node.id === edge.target);
  const named = (id: string) => {
    const end = ends.find((node) => node.id === id);
    return end ? displayNameFor(end) : '?';
  };
  return { bounds: boundsOf(ends.map((node) => drawnLookup(room.nodes).get(node.id)!)), name: edge.label?.trim() || `${named(edge.source)} → ${named(edge.target)}` };
}

/**
 * Go to one element and make it obvious — wherever in the file it lives.
 *
 * The composition that was missing. `focusNodes` + `flash` has always been able to reach
 * something in the room you are standing in (it is how the palette's jump rows work), and
 * `lookInside`/`backOut` has always been able to change rooms; nothing put the two together, so
 * "go to the connector this action came from" had no answer when the connector was two rooms
 * down.
 *
 * In another room, where the camera stops is worked out from the file before anything moves and
 * handed to the room change as its landing: it used to change rooms, land on Fit to view, and then
 * fly a second move to the element over the first.
 *
 * The context is rebuilt rather than passed in, because the selection has to be made in the room
 * that is on screen *after* the climb, not the one that was there when the row was clicked.
 */
export async function navigateToElement(
  target: { kind: 'node' | 'edge'; id: string; path: readonly string[] },
  buildContext: () => CommandContext,
): Promise<void> {
  const start = buildContext();
  const crossing = !samePath(start.editor.path, target.path);
  const going: Going = {};
  if (crossing) {
    const file = fileOf(start.editor);
    const room = viewOf(file, target.path);
    const frame = room ? frameOf(room, target) : null;
    const view = { width: start.camera.viewWidth, height: start.camera.viewHeight };
    going.standing = { camera: settled(start.camera.getViewport()), view };
    going.landing = jumpCamera(frame?.bounds ?? null, view) ?? undefined;
    // A shape is pointed out again on the way back; a connector is not one the history can find.
    if (frame && target.kind === 'node') going.focusId = target.id;
    if (frame) going.label = `${frame.name} · ${roomLabel(file, target.path)}`;
  }
  // The climb refused (a drag was still under way, or a room stopped resolving): aiming the
  // camera at a room nobody is standing in would be worse than not moving at all.
  if (!(await navigateToRoom(target.path, going))) return;

  const ctx = buildContext();
  const document = ctx.editor.document;
  if (target.kind === 'node') {
    if (!document.nodes.some((node) => node.id === target.id)) return;
    ctx.editor.setSelection({ nodes: [target.id], edges: [] });
    if (!crossing) focusNodes(ctx, [target.id]);
  } else {
    const edge = document.edges.find((candidate) => candidate.id === target.id);
    if (!edge) return;
    ctx.editor.setSelection({ nodes: [], edges: [target.id] });
    // A connector has no box of its own, so the camera frames what it runs between.
    if (!crossing) focusNodes(ctx, [edge.source, edge.target]);
  }
  flash(ctx, target.id);
}
