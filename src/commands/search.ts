import { getViewportForBounds } from '@xyflow/react';
import { CAMERA_MS } from '../camera/moves';
import { settled } from '../canvas/liveCamera';
import { edgeRelationLabel } from '../document/connectorSemantics';
import { displayNameFor } from '../document/factory';
import { flowMemberNodeIds } from '../document/flow';
import { drawnFor, drawnLookup } from '../document/folding';
import { boundsOf, type Bounds } from '../document/operations';
import type { DraftDocument, DraftEdge, DraftNode, DraftViewport } from '../document/types';
import { pathKey, roomsOf, viewOf, type DepthPath } from '../depth/tree';
import { fileOf, useEditorStore } from '../store/editorStore';
import { useUiStore } from '../store/uiStore';
import type { Command, CommandContext, JumpDestination } from './types';
import { fitPadding } from '../lib/fitPadding';
import { motionMs } from '../lib/motion';
import { count } from '../lib/plural';
// A static import although that module imports this one: the cycle is safe (neither runs the
// other at load), and the old dynamic import was ineffective — the registry and the editor already
// import it statically, so it never left the editor chunk and only drew a build warning.
import { navigateToRoom } from './depthNavigation';

/**
 * The same palette is the fastest way to find something on a big canvas. Every
 * named node, every flow, and every labelled connector becomes a "Jump to" row; the palette
 * fuzzy-ranks them with the same matcher as commands and shows the best few *after* command
 * matches, only once a query is typed (an empty palette is for commands, not an index).
 *
 * Picking one pans there (React Flow's own `fitView` over just that element, capped so a single
 * node never fills the screen), selects it, and flashes it once so the eye lands on the right
 * thing — see `jumpFlashId` in `uiStore.ts`.
 */

/**
 * How many rows each kind of destination may list under its own heading. Enough to disambiguate,
 * never a directory: a name that is on the canvas twenty times is narrowed by typing more of it.
 */
export const JUMP_LIMITS: Record<JumpDestination, number> = { view: 5, elsewhere: 4, flow: 3 };
const JUMP_MAX_ZOOM = 1.2;
const JUMP_PADDING = fitPadding(0.4);
export const JUMP_FLASH_MS = 900;
/**
 * Ranked together with commands, a jump row gives up this much score — so "Data Store" the node
 * still beats "About Draft Canvas" on the query "data", while on an equal-quality match the
 * command wins: a palette is for doing things first, finding things second.
 */
export const JUMP_RANK_PENALTY = 1;

const TYPE_CAPTIONS: Record<DraftNode['type'], string> = {
  text: 'Text',
  note: 'Note',
  code: 'Code',
  service: 'Service',
  database: 'Data Store',
  queue: 'Queue',
  actor: 'Actor',
  component: 'Component',
  group: 'Boundary',
  ellipse: 'Junction',
  sequence: 'Sequence',
  artifact: 'Artifact',
};

/** The toolbar's own miniature of each shape (`ToolGlyph`), which is keyed by preset, not by type. */
const TYPE_GLYPHS: Partial<Record<DraftNode['type'], string>> = { group: 'boundary' };

/**
 * What a shape is, as a jump row says it: its type and, when it names one, what it is built with
 * ("Service · Spring Boot"). Two shapes with one name are told apart by this and by where they are.
 */
function captionOf(node: DraftNode): string {
  const type = TYPE_CAPTIONS[node.type] ?? node.type;
  const technology = node.technology?.trim();
  return technology ? `${type} · ${technology}` : type;
}

/**
 * `nodesById` is the room's, built once by the caller: `edgeRelationLabel` looks both endpoints up
 * in the graph it is handed, so passing the whole room scanned every shape twice per connector —
 * O(connectors × shapes) per room, on every palette keystroke. Handing it just the two endpoints
 * keeps the one implementation of the relationship caption.
 */
function edgeLabel(nodesById: ReadonlyMap<string, DraftNode>, edge: DraftEdge): string | undefined {
  const explicit = edge.label?.trim();
  if (explicit) return explicit;
  if (!edge.semantic) return undefined;
  const endpoints: DraftNode[] = [];
  const source = nodesById.get(edge.source);
  const target = nodesById.get(edge.target);
  if (source) endpoints.push(source);
  if (target) endpoints.push(target);
  return edgeRelationLabel({ nodes: endpoints }, edge);
}

let flashTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Flashes one element, cancelling any flash still running from a previous jump.
 *
 * Exported because "go to it" is no longer only the palette's jump rows: an Open points row points
 * at the element a point concerns and arrives the same way, and two pulses with two timers would
 * be able to fight each other over `jumpFlashId`.
 */
export function flash(ctx: CommandContext, id: string) {
  if (flashTimer) clearTimeout(flashTimer);
  // Inside a collapsed boundary, what lights is its card.
  ctx.ui.setJumpFlashId(drawnFor(ctx.editor.document.nodes, id));
  flashTimer = setTimeout(() => {
    flashTimer = null;
    ctx.ui.setJumpFlashId(null);
  }, JUMP_FLASH_MS);
}

/**
 * Pans and zooms so `nodeIds` fill the view — capped so a single node never becomes a wall.
 * Computed from the document's own geometry with React Flow's `getViewportForBounds` rather
 * than its `fitView` — this is pure, so it's unit-testable.
 */
export function focusNodes(ctx: CommandContext, nodeIds: string[]) {
  const drawn = drawnLookup(ctx.editor.document.nodes);
  focusBounds(ctx, boundsOf([...new Set(nodeIds.flatMap((id) => drawn.get(id) ?? []))]));
}

/**
 * The same camera move for a rectangle the caller already has.
 *
 * A command that *creates* something cannot use `focusNodes`: `CommandContext.editor` holds live
 * actions but a snapshot of the state from when the context was built, so its `document` is the one
 * from before the command's own mutation and the new nodes simply aren't in it. Such a command
 * takes the bounds from what the store action handed back instead — see the Architecture Starter
 * commands in `registry.ts`.
 */
export function focusBounds(ctx: CommandContext, bounds: Bounds | null) {
  focusBoundsInView(ctx.camera, bounds);
}

/**
 * `focusBounds`'s actual camera move, decoupled from the full `CommandContext` a palette command
 * carries — so a surface with no reason to build one of those (`ProposalPanel`'s "Focus changes")
 * can still trust the exact same math the palette and Presentation Mode do, rather than a second
 * inline copy of it.
 */
export function focusBoundsInView(camera: Pick<CommandContext['camera'], 'viewWidth' | 'viewHeight' | 'setViewport'>, bounds: Bounds | null) {
  const viewport = jumpCamera(bounds, { width: camera.viewWidth, height: camera.viewHeight });
  if (viewport) void camera.setViewport(viewport, { duration: motionMs(CAMERA_MS.nudge) });
}

/**
 * Where the camera stops to show `bounds`: the pure half of `focusBoundsInView`. Apart from it so a
 * jump into another room can work its landing out before the room changes, and hand it to the room
 * change (`navigateToRoom`'s `landing`) rather than fly there afterwards. `null` with nothing to
 * frame or a view not measured yet.
 */
export function jumpCamera(bounds: Bounds | null, view: { width: number; height: number }): DraftViewport | null {
  if (!bounds || view.width <= 0 || view.height <= 0) return null;
  return getViewportForBounds(bounds, view.width, view.height, 0.1, JUMP_MAX_ZOOM, JUMP_PADDING);
}

/**
 * The whole file, for rows that reach into other rooms. Without it only `document` — the room on
 * screen — is listed, which is what the unit tests and any caller without a file in hand get.
 */
export interface JumpScope {
  file: DraftDocument;
  /** The room on screen, whose rows arrive without a room subtitle and without a climb. */
  path: DepthPath;
}

/**
 * Every jumpable thing in the file as a command, unranked — the palette ranks and caps. The room
 * on screen first, then every other room, each of those rows subtitled with where it lives
 * ("inside Orders API") and reached by climbing there first — the same navigation the depth map
 * and ⌘↓ use — before the element is selected, framed and flashed exactly as a local row is.
 */
export function jumpCommands(document: DraftDocument, scope?: JumpScope): Command[] {
  const commands = roomJumpCommands(document, null);
  if (!scope) return commands;
  const here = pathKey(scope.path);
  for (const room of roomsOf(scope.file)) {
    if (pathKey(room.path) === here) continue;
    // Seen from inside a shape, the top level is "elsewhere" too, and has no owner to be named by.
    const where = room.owners.length === 0 ? 'at the top level' : `inside ${room.owners.map(displayNameFor).join(' › ')}`;
    const words = room.owners.length === 0 ? ['top level'] : room.owners.map(displayNameFor);
    commands.push(...roomJumpCommands({ ...scope.file, ...room.graph }, { path: room.path, where, words }));
  }
  return commands;
}

/** The room a row belongs to when it is not the one on screen: how to get there, and how to say it. */
interface Elsewhere {
  path: DepthPath;
  /** "inside Orders API" — the subtitle's tail. */
  where: string;
  /** The owner names, so a query for the room finds what it holds. */
  words: string[];
}

/**
 * A context for the room arrived in. `ctx.editor` is a snapshot from before the climb, so its
 * `document` is still the room the row was picked in; the camera and callbacks are the same.
 */
function arrived(ctx: CommandContext): CommandContext {
  return { ...ctx, editor: useEditorStore.getState(), ui: useUiStore.getState() };
}

/**
 * Goes to a row in another room: climbs to `path`, landing on the frame of what the row is about,
 * then does the rest of what a local row does. The frame is worked out from the room as the file
 * has it, before anything moves, and is the room change's own landing: it used to climb, land on
 * Fit to view, and then fly a second move to the element over the first.
 */
function thereThen(ctx: CommandContext, elsewhere: Elsewhere, row: Row, then: (fresh: CommandContext) => void): void {
  const start = arrived(ctx);
  const room = viewOf(fileOf(start.editor), elsewhere.path);
  // Gone since the row was listed (an undo, a collaborator, an agent): say so and stay put, rather
  // than climb into a view to select nothing, or land in whatever now has that place.
  if (!room || !row.present(room)) return gone(start);
  const view = { width: start.camera.viewWidth, height: start.camera.viewHeight };
  const shapes = drawnLookup(room.nodes);
  const landing = jumpCamera(boundsOf(row.frame(room).flatMap((id) => shapes.get(id) ?? [])), view);
  void navigateToRoom(elsewhere.path, {
    landing: landing ?? undefined,
    focusId: row.focusId,
    label: `${row.name} · ${elsewhere.where}`,
    standing: { camera: settled(start.camera.getViewport()), view },
  }).then((reached) => {
    if (reached) then(arrived(ctx));
  });
}

/** A jump whose target is no longer in the file goes nowhere, and says why. */
function gone(ctx: CommandContext): void {
  ctx.ui.notify('That is no longer in this diagram.');
}

/** What a jump row is about: what to frame and how to name the place, and whether it is still there. */
interface Row {
  name: string;
  /** Whether the row's target is still in `room`, asked when the row is picked. */
  present: (room: DraftDocument) => boolean;
  /** The shapes the camera frames, by id, read from the room as it is when the row is picked. */
  frame: (room: DraftDocument) => string[];
  /** The shape to point out again on the way back, when the row is one. */
  focusId?: string;
}

function roomJumpCommands(document: DraftDocument, elsewhere: Elsewhere | null): Command[] {
  const commands: Command[] = [];
  const names = new Map(document.nodes.map((node) => [node.id, displayNameFor(node)]));
  const nodesById = new Map(document.nodes.map((node) => [node.id, node]));
  const where = elsewhere ? ` · ${elsewhere.where}` : '';
  const destination = elsewhere ? 'elsewhere' : 'view';
  const roomWords = elsewhere ? elsewhere.words : [];
  // A local row acts on the context it is given, and moves the camera itself (`focus`). A row
  // elsewhere climbs there, arriving already framed, and acts on a fresh context.
  const act = (ctx: CommandContext, row: Row, action: (fresh: CommandContext, focus: (ids: string[]) => void) => void) => {
    if (elsewhere) return thereThen(ctx, elsewhere, row, (fresh) => action(fresh, () => {}));
    // `ctx` is built when the row is picked, so its document is the view as it is now.
    if (!row.present(ctx.editor.document)) return gone(ctx);
    action(ctx, (ids) => focusNodes(ctx, ids));
  };

  for (const node of document.nodes) {
    const name = names.get(node.id)!;
    if (!name.trim()) continue;
    // A linked Junction is listed by `commands/junctions.ts`, with where it is and what it leads
    // to, and is travelled to the way following one is.
    if (node.type === 'ellipse' && node.link) continue;
    commands.push({
      id: `jump-node:${node.id}`,
      title: name,
      group: 'jump',
      destination,
      glyph: TYPE_GLYPHS[node.type] ?? node.type,
      keywords: roomWords,
      hint: `${captionOf(node)}${where}`,
      run: (ctx) =>
        act(ctx, { name, present: (room) => room.nodes.some((entry) => entry.id === node.id), frame: () => [node.id], focusId: node.id }, (fresh, focus) => {
          fresh.editor.setSelection({ nodes: [node.id], edges: [] });
          focus([node.id]);
          flash(fresh, node.id);
        }),
    });
  }

  for (const flow of document.flows) {
    if (!flow.title.trim()) continue;
    commands.push({
      id: `jump-flow:${flow.id}`,
      title: flow.title,
      group: 'jump',
      destination: 'flow',
      keywords: ['flow', ...roomWords],
      hint: `Flow · ${count(flow.steps.length, 'step')}${where}`,
      run: (ctx) =>
        act(ctx, { name: flow.title, present: (room) => room.flows.some((entry) => entry.id === flow.id), frame: (room) => flowMemberNodeIds(room, flow) }, (fresh, focus) => {
          fresh.editor.setSelectedFlowId(flow.id);
          focus(flowMemberNodeIds(fresh.editor.document, flow));
        }),
    });
  }

  for (const edge of document.edges) {
    const label = edgeLabel(nodesById, edge);
    if (!label) continue;
    const from = names.get(edge.source) ?? '?';
    const to = names.get(edge.target) ?? '?';
    commands.push({
      id: `jump-edge:${edge.id}`,
      title: label,
      group: 'jump',
      destination,
      keywords: [from, to, ...roomWords],
      hint: `${from} → ${to}${where}`,
      run: (ctx) =>
        act(ctx, { name: label, present: (room) => room.edges.some((entry) => entry.id === edge.id), frame: () => [edge.source, edge.target] }, (fresh, focus) => {
          fresh.editor.setSelection({ nodes: [], edges: [edge.id] });
          focus([edge.source, edge.target]);
          flash(fresh, edge.id);
        }),
    });
  }

  return commands;
}
