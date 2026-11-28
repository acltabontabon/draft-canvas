/**
 * One part, drawn in more than one view: drawing it again somewhere else, going to where else it
 * is, and making one drawing a thing of its own.
 *
 * Every way in — the palette, the right-click menu, the Go key, the shape's popover, a click on the
 * canvas with a part in hand — arrives here, so each one asks the same question of the same file
 * and says the same thing. What the drawings share and how they are kept in step is
 * `appearances/groups.ts`; the journey between them is the one a linked Junction takes
 * (`travel.ts`), with its trail and its arrival. This file reads the stores and calls their
 * actions; it changes no document itself.
 */
import { counterpartsOf, type Appearance } from '../appearances/groups';
import { detailOf, drawingOf, placingRefusal, whereOf, type PlacingRefusal } from '../appearances/places';
import { isArchitecture } from '../document/architectureShapes';
import { displayNameFor } from '../document/factory';
import type { DraftDocument, DraftNode } from '../document/types';
import { samePath, viewOf, type DepthPath } from '../depth/tree';
import { junctionContext } from '../junctions/destination';
import { EMPTY_TRAIL } from '../junctions/trail';
import { announce } from '../lib/announce';
import { count } from '../lib/plural';
import { fileOf, useEditorStore, type FileState } from '../store/editorStore';
import { editingLockedIn, useUiStore } from '../store/uiStore';
import { lookInside } from './depthNavigation';
import { placeCounterpart } from './junctions';
import { fresh, travelTo } from './travel';
import type { Command, CommandContext, CommandOption, CommandStage } from './types';

/** The commands a part drawn again offers, by id: what menus pick and the read-only list allows. */
export const DRAW_AGAIN = 'same-draw';
export const WHERE_ELSE = 'same-where';
export const SEPARATE = 'same-separate';

/** What the palette's picker and the screen reader call the question. */
const WHERE_PROMPT = 'Where else is this?';

/** `inside Shop` as it leads a row: `Inside Shop`. */
const sentence = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);

/** The Boundary a drawing sits in, when it sits in one: what tells two rows for one view apart. */
function sectionOf(file: DraftDocument, drawing: Appearance): string {
  const room = viewOf(file, drawing.path);
  const section = room ? junctionContext(room, drawing.node.id)?.section : null;
  return section ? displayNameFor(section).trim() : '';
}

/** How a drawing's place is named on the trail: "Orders · inside Shop". */
function stopLabel(drawing: Appearance): string {
  return `${displayNameFor(drawing.node)} · ${whereOf(drawing.owners)}`;
}

/**
 * Goes to another drawing of a thing, wherever in the file it is, by the journey a linked Junction
 * takes: its room entered, the drawing framed with what it is wired to and lit as the camera
 * settles, and a place left on the trail to come back by. `fromId` is the drawing this was followed
 * from. `false` when nothing moved.
 */
export async function goToDrawing(ctx: CommandContext, target: { id: string; path: DepthPath }, fromId?: string): Promise<boolean> {
  const start = fresh(ctx);
  const file = fileOf(start.editor);
  const destination = drawingOf(file, target.id);
  if (!destination) return false;
  const origin = fromId ? drawingOf(file, fromId) : undefined;
  const where = whereOf(destination.owners);
  return travelTo(
    start,
    { id: target.id, path: destination.path, label: stopLabel(destination) },
    {
      from: origin ? { id: origin.node.id, label: stopLabel(origin) } : undefined,
      arrived: (context) => ({ says: `${displayNameFor(context.node)}, ${where}` }),
    },
  );
}

/**
 * The thing's other drawings as a picker: one row to a view, titled with where it is in the words
 * every surface uses (`whereOf`), and the Boundary it sits in beside it.
 */
function whereStage(file: DraftDocument, node: DraftNode, others: readonly Appearance[]): CommandStage {
  const options: CommandOption[] = others.map((drawing) => ({
    // A place, not an action: the palette's history keeps commands, and leaves `jump-` rows out.
    id: `jump-same:${drawing.node.id}`,
    title: sentence(whereOf(drawing.owners)),
    hint: sectionOf(file, drawing) || undefined,
    keywords: drawing.owners.map(displayNameFor),
    run: (inner) => void goToDrawing(inner, { id: drawing.node.id, path: drawing.path }, node.id),
  }));
  return { prompt: WHERE_PROMPT, options };
}

/**
 * Where else the thing drawn as `fromId` is. With one other drawing it goes there at once; with
 * several it opens the palette on the picker and goes nowhere: which view is the person's choice.
 * `toId` names the one to go to, for a surface that already listed them. Never answers with a
 * picker of its own, so the right-click menu, the Go key and the popover can all run it as it is.
 */
export function whereElse(ctx: CommandContext, fromId: string, toId?: string): void {
  const now = fresh(ctx);
  const file = fileOf(now.editor);
  const node = drawingOf(file, fromId)?.node;
  const others = node ? counterpartsOf(file, fromId) : [];
  if (!node || others.length === 0) {
    now.ui.notify('This is not drawn anywhere else.');
    return;
  }
  const target = toId ? others.find((drawing) => drawing.node.id === toId) : others.length === 1 ? others[0] : undefined;
  if (target) void goToDrawing(now, { id: target.node.id, path: target.path }, fromId);
  else if (!toId) now.ui.openCommandPaletteOn(whereStage(file, node, others));
}

/**
 * What the Go key does for a part drawn again: follows the selected drawing to its other one, or
 * shows the views when there are several. With nothing selected it carries on from the drawing just
 * arrived at, as it does for a Junction. `false` when there is nothing to follow, so the key is
 * left for anything else.
 */
export function drawingKey(ctx: CommandContext): boolean {
  const { nodes, edges } = ctx.editor.selection;
  const documentId = ctx.editor.document?.metadata?.id;
  const trail = ctx.ui.junctionTrail ?? EMPTY_TRAIL;
  const arrived = nodes.length + edges.length === 0 && trail.documentId === documentId ? trail.stops[trail.index] : undefined;
  const id = (nodes.length === 1 && edges.length === 0 ? nodes[0] : undefined) ?? (arrived && samePath(arrived.path, ctx.editor.path) ? arrived.junctionId : undefined);
  const node = id ? ctx.editor.document.nodes.find((candidate) => candidate.id === id) : undefined;
  if (!node?.same || counterpartsOf(fileOf(ctx.editor), node.id).length === 0) return false;
  whereElse(ctx, node.id);
  return true;
}

/** Starts holding the part `sourceId`: the next click, in another view, draws it there. */
export function beginDrawingAgain(ctx: CommandContext, sourceId: string): void {
  const now = fresh(ctx);
  if (now.editor.mode !== 'edit' || editingLockedIn(now.ui)) return;
  now.ui.setJunctionPlacing({ sourceId, part: true });
  // In hand now, so no longer selected: its popover would sit under the bar that says where to
  // take it, and the next thing chosen is the way to another view.
  if (now.editor.selection.nodes.length > 0 || now.editor.selection.edges.length > 0) now.editor.setSelection({ nodes: [], edges: [] });
  announce('Go to the view where it should also appear, then click to place it. Escape stops.');
}

/** Why a part in hand cannot be put down in a view, in the few words the bar has room for. */
const REFUSALS: Record<Exclude<PlacingRefusal, 'own-view' | 'gone'>, string> = {
  'already-here': 'is already in this view',
  'inside-itself': 'can’t go inside itself',
  'no-room': 'can’t be drawn in this view',
};

/** What the bar says while a part is in hand: whether a click here will place it, and why not. */
export interface PlacingNote {
  name: string;
  /** The box the new drawing will take: the source's own. */
  width: number;
  height: number;
  /** `null` when a click in the room on screen places it. */
  refusal: PlacingRefusal | null;
  /** The words after the part's name when it cannot go here; empty in its own view, where the bar says where to go instead. */
  says: string;
}

/** What the last note was worked out from, and the note. One part is in hand at a time. */
let lastNote: { nodes: readonly DraftNode[]; outer: readonly DraftNode[] | null; path: DepthPath; sourceId: string; note: PlacingNote | null } | null = null;

const sameNote = (a: PlacingNote | null, b: PlacingNote | null): boolean =>
  a === b || (a !== null && b !== null && a.name === b.name && a.width === b.width && a.height === b.height && a.refusal === b.refusal);

/**
 * The part in hand as the room on screen takes it. `null` when the part is gone from the file.
 *
 * Asked by the bar and by the canvas on every store update while a part is in hand, so it is
 * worked out once for what it depends on (the room, the shapes in it, the rest of the file and
 * which part) and handed back until one of those changes. The same object comes back for as long
 * as it says the same, too: a drag gives the room new shapes without changing what a click would
 * do, and nothing that reads this re-renders for it.
 */
export function placingNote(state: FileState, sourceId: string): PlacingNote | null {
  const nodes = state.document.nodes;
  const outer = state.outer?.nodes ?? null;
  if (lastNote && lastNote.nodes === nodes && lastNote.outer === outer && lastNote.sourceId === sourceId && samePath(lastNote.path, state.path)) return lastNote.note;
  const file = fileOf(state);
  const source = drawingOf(file, sourceId);
  const refusal = placingRefusal(file, sourceId, state.path);
  const made: PlacingNote | null =
    !source || refusal === 'gone'
      ? null
      : {
          name: displayNameFor(source.node),
          width: source.node.width,
          height: source.node.height,
          refusal,
          says: refusal && refusal !== 'own-view' ? REFUSALS[refusal] : '',
        };
  const note = lastNote && lastNote.sourceId === sourceId && sameNote(lastNote.note, made) ? lastNote.note : made;
  lastNote = { nodes, outer, path: state.path, sourceId, note };
  return note;
}

/**
 * Whether a part is in hand that the room on screen will not take: a click there places nothing.
 * The canvas's selector, so it reads the remembered note and nothing else; `false`, and nothing
 * read at all, when no part is in hand.
 */
export function placingRefused(state: FileState, placing: { sourceId: string; part?: true } | null): boolean {
  return placing?.part === true && placingNote(state, placing.sourceId)?.refusal !== null;
}

/**
 * Puts the part in hand down in the room on screen, centred on `center` (the room's own
 * coordinates). Where it cannot go (its own view, a view that already shows it, inside itself)
 * nothing is placed and it stays in hand: the bar already says why. `false` when nothing was placed.
 */
function placeDrawing(center: { x: number; y: number }): boolean {
  const ui = useUiStore.getState();
  const placing = ui.junctionPlacing;
  if (!placing?.part) return false;
  const editor = useEditorStore.getState();
  const file = fileOf(editor);
  const source = drawingOf(file, placing.sourceId)?.node;
  if (!source) {
    ui.setJunctionPlacing(null);
    ui.notify('The shape it was a drawing of is gone.');
    return false;
  }
  if (placingRefusal(file, placing.sourceId, editor.path)) return false;
  const id = editor.drawAgain(placing.sourceId, { x: center.x - source.width / 2, y: center.y - source.height / 2 });
  if (!id) return false;
  // Nothing is said: the new drawing is selected, and its popover says where else the thing is.
  ui.setJunctionPlacing(null);
  return true;
}

/**
 * Puts down whatever is in hand where the canvas was clicked: a linked Junction's counterpart, or
 * another drawing of a part. The canvas asks this one question and does not need to know which.
 *
 * `on` is the kind of shape the click landed on, when it landed on one. Only the canvas itself and
 * a Boundary take what is in hand: a Boundary covers the canvas, and "inside this section" is where
 * a drawing is usually wanted. A click on any other shape places nothing and is left to select it,
 * as a click always does. Placing there instead put the drawing on top of the very shape somebody
 * was choosing in order to look inside it, on the way to a deeper view, and with the mouse there
 * was then no way to get there.
 */
export function placeInHand(center: { x: number; y: number }, on?: DraftNode['type']): boolean {
  if (on !== undefined && on !== 'group') return false;
  return useUiStore.getState().junctionPlacing?.part ? placeDrawing(center) : placeCounterpart(center);
}

/**
 * Enter, with a part in hand: puts it down in the middle of the view, for someone who got here
 * without a pointer. The same refusals as a click: where the view will not take it, nothing is
 * placed and it stays in hand. `false` when nothing was placed.
 */
export function placeInHandAtCentre(ctx: CommandContext): boolean {
  if (!useUiStore.getState().junctionPlacing?.part) return false;
  const { camera } = ctx;
  const { x, y, zoom } = camera.getViewport();
  return placeDrawing({ x: (camera.viewWidth / 2 - x) / zoom, y: (camera.viewHeight / 2 - y) / zoom });
}

/**
 * "Look inside", from wherever it is asked. A drawing whose thing is taken apart in another of
 * its drawings goes to that one's inside by the journey every other way of going somewhere takes
 * (`travelTo`), so Back returns to the drawing it was asked on; climbing out of the room would
 * surface in the other drawing's view, not this one. Any other shape is stepped into as ever.
 */
export async function lookInsideFrom(ctx: CommandContext, nodeId: string): Promise<void> {
  const now = fresh(ctx);
  const node = now.editor.document.nodes.find((candidate) => candidate.id === nodeId);
  const detail = node ? detailElsewhere(now, node) : undefined;
  if (!node || !detail) return lookInside(nodeId);
  const origin = drawingOf(fileOf(now.editor), nodeId);
  await travelTo(now, { path: [...detail.path, detail.node.id], label: `inside ${displayNameFor(detail.node)}` }, { from: origin ? { id: nodeId, label: stopLabel(origin) } : undefined });
}

/** What the thing's other drawings hold that this one does not: where "Look inside" leads instead. */
export function detailElsewhere(ctx: Pick<CommandContext, 'editor'>, node: DraftNode): Appearance | undefined {
  return node.same ? detailOf(fileOf(ctx.editor), node) : undefined;
}

/** Whether there is another view in the file a part could be drawn in: a room exists, or one is on screen. */
export function hasAnotherView(ctx: Pick<CommandContext, 'editor'>): boolean {
  return ctx.editor.path.length > 0 || ctx.editor.document.nodes.some((node) => (node.inside?.nodes.length ?? 0) > 0);
}

/**
 * What a selected part offers about being drawn again. For a shape that is its own thing that is
 * one command, the way to draw it in another view; the rest exist only once it has another drawing.
 * Going to one moves the camera and nothing else, so it stays on a shared, read-only diagram.
 */
export function drawingCommands(ctx: CommandContext, node: DraftNode): Command[] {
  if (!isArchitecture(node)) return [];
  const file = fileOf(ctx.editor);
  const others = node.same ? counterpartsOf(file, node.id) : [];
  const commands: Command[] = [];
  if (others.length > 0) {
    const single = others.length === 1 ? others[0]! : null;
    commands.push({
      id: WHERE_ELSE,
      title: WHERE_PROMPT,
      group: 'selection',
      hint: single ? whereOf(single.owners) : count(others.length, 'other view'),
      keywords: ['same', 'drawn again', 'other view', 'elsewhere', 'appears', 'go to', 'jump', 'navigate', 'definition'],
      shortcut: 'G',
      run: (inner) => whereElse(inner, node.id),
    });
  }
  if (ctx.editor.mode !== 'edit' || editingLockedIn(ctx.ui)) return commands;
  commands.push({
    id: DRAW_AGAIN,
    title: 'Draw this in another view…',
    group: 'selection',
    hint: 'The same thing, in one more place',
    keywords: ['same', 'again', 'reuse', 'appear', 'another view', 'other view', 'inside', 'instance', 'reference', 'shared'],
    run: (inner) => beginDrawingAgain(inner, node.id),
  });
  if (others.length > 0) {
    commands.push({
      id: SEPARATE,
      title: 'Make this its own thing',
      group: 'selection',
      hint: 'Stops following its other drawings',
      keywords: ['separate', 'detach', 'unlink', 'independent', 'copy', 'own', 'split'],
      run: (inner) => {
        inner.editor.separateDrawing(node.id);
      },
    });
  }
  return commands;
}
