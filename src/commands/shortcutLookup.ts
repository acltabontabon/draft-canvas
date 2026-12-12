import type { DraftEdge, DraftNode } from '../document/types';
import { commandsFor, edgeCommands, multiCommands, nodeCommands, openPointCommands } from './registry';
import type { Command, CommandContext } from './types';

/**
 * The built-in keys, read off the registry — never a second place a key is bound to an action
 * (`EditorScreen.tsx`'s `useKeyboard` switch stays the one place a built-in key does anything). This
 * exists so `ShortcutSheet.tsx` can show a command's real shortcut string by reading
 * `Command.shortcut` — the same field the palette and context menu already render as `<kbd>` chips —
 * instead of a second, hand-typed copy that can silently drift from it. `keymap.ts` reads the same
 * catalogue to know which command a key belongs to before the person gives it to another.
 *
 * A command's presence in `commandsFor`/`nodeCommands`/`edgeCommands`/`multiCommands` is
 * state-dependent (`undo` only exists once there's history to undo, `paste` only once the
 * clipboard is non-empty, and so on) — there's no single call that returns "every command that
 * could ever exist." So this builds one small, throwaway, never-rendered document and calls those
 * functions a handful of times with different selections, each pass chosen to make one more group
 * of conditionally-visible commands appear, and merges everything by id. It's built once (module
 * load) and cached — nothing here needs to react to the real document changing.
 */

const NODE_A: DraftNode = { id: 'shortcut-fixture-a', type: 'service', x: 0, y: 0, width: 176, height: 68, z: 0 };
const NODE_B: DraftNode = { id: 'shortcut-fixture-b', type: 'service', x: 300, y: 0, width: 176, height: 68, z: 0 };
// A Data Store, so a selection holding it can be turned into a Service: every "Turn into" key is reachable.
const NODE_C: DraftNode = { id: 'shortcut-fixture-c', type: 'database', x: 600, y: 0, width: 120, height: 114, z: 0 };
const NODE_GROUP: DraftNode = { id: 'shortcut-fixture-group', type: 'group', x: 0, y: 200, width: 400, height: 200, z: 0 };
const NODE_TEXT: DraftNode = { id: 'shortcut-fixture-text', type: 'text', x: 0, y: 400, width: 200, height: 36, z: 0 };
const EDGE_A: DraftEdge = {
  id: 'shortcut-fixture-edge',
  source: NODE_A.id,
  target: NODE_B.id,
  directed: true,
  routing: 'smoothstep',
  routeMode: 'direct',
};
/** `NODE_B` sits in the middle of a line, so "Delete and join connectors" is offered for it. */
const EDGE_B: DraftEdge = { ...EDGE_A, id: 'shortcut-fixture-edge-b', source: NODE_B.id, target: NODE_C.id };

const FIXTURE_DOCUMENT = {
  nodes: [NODE_A, NODE_B, NODE_C, NODE_GROUP, NODE_TEXT],
  edges: [EDGE_A, EDGE_B],
  flows: [],
  // One open point, so the commands that only exist once a canvas has something to show are in the
  // catalog this file builds — a command absent from the fixture is a shortcut the help sheet would
  // be told doesn't exist.
  openPoints: [{ id: 'op_fixture', kind: 'tentative', targets: [{ kind: 'node', id: NODE_A.id }] }],
};

/** The same fixture seen from outside, with `NODE_A` holding it as its inside — see `path` below. */
const FIXTURE_FILE = {
  ...FIXTURE_DOCUMENT,
  nodes: [{ ...NODE_A, inside: { ...FIXTURE_DOCUMENT, viewport: { x: 0, y: 0, zoom: 1 } } }],
};

const NOOP = () => {};
const NOOP_ASYNC = async () => true;

/**
 * A `CommandContext` built by hand rather than through React/store hooks — this module has to work
 * standalone (no live canvas, no React tree) since it runs as part of computing what the help
 * screen shows. Only the fields the command-builder functions actually read are filled in for
 * real; everything else is a harmless no-op, since nothing here ever calls a command's own `run` —
 * only `.id`/`.shortcut` are ever read off the results.
 */
function buildFixtureContext(selection: { nodes: string[]; edges: string[] }): CommandContext {
  const editor = {
    document: FIXTURE_DOCUMENT,
    // One room deep, so the commands that only exist inside a shape — "Back out" and its chord —
    // are in the catalog the help screen reads. `outer` is that same fixture with the room hung
    // off `NODE_A`, which is what `fileOf` reassembles.
    path: [NODE_A.id],
    outer: FIXTURE_FILE,
    selection,
    selectedFlowId: null,
    mode: 'edit',
    clipboard: { nodes: [NODE_A], edges: [] },
    focus: { active: false, nodeIds: [], edgeIds: [] },
    outage: { active: false, down: null, whole: false, cut: null, also: [] },
    canUndo: () => true,
    canRedo: () => true,
  };
  const ui = {
    continuationsEnabled: false,
    continuation: null,
    continuationDismissals: new Set(),
    // A chosen stroke, so the sketch commands and their keys are in the catalogue too.
    inkSelection: ['shortcut-fixture-ink'],
  };
  return {
    editor,
    ui,
    camera: {
      fitView: NOOP_ASYNC,
      zoomIn: NOOP_ASYNC,
      zoomOut: NOOP_ASYNC,
      zoomTo: NOOP_ASYNC,
      screenToFlowPosition: (p: { x: number; y: number }) => p,
      setViewport: NOOP_ASYNC,
      getViewport: () => ({ x: 0, y: 0, zoom: 1 }),
      viewWidth: 1200,
      viewHeight: 800,
    },
    playback: {
      flows: [],
      flow: null,
      flowIndex: -1,
      steps: [],
      step: 0,
      current: null,
      active: false,
      picking: false,
      canStart: false,
      start: NOOP,
      pickFlow: NOOP,
      stop: NOOP,
      next: NOOP,
      previous: NOOP,
      goTo: NOOP,
      nextFlow: NOOP,
      previousFlow: NOOP,
    },
    createAt: () => NODE_A,
    createAtPointer: () => NODE_A,
    // The two stores are large, real interfaces this fixture only implements a slice of — every
    // command-builder function this module calls is read directly above to confirm it never
    // touches anything past that slice. `unknown` first, not a direct cast, so TS doesn't try to
    // (and fail to) structurally match the rest of either store's real shape.
  } as unknown as CommandContext;
}

export interface ShortcutEntry {
  shortcut: string;
  /** The command's own `title` — `ShortcutSheet.tsx` falls back to this for any row that doesn't
   *  override it with its own `label`, so a row's description can't drift from the command's real
   *  name either, not just its key. */
  title: string;
}

/** Every command a fixture pass reached, by id, keyed or not: what a chosen key's row is named by. */
const titles = new Map<string, string>();

function record(map: Map<string, ShortcutEntry>, commands: Command[]): void {
  for (const command of commands) {
    if (!titles.has(command.id)) titles.set(command.id, command.title);
    if (command.shortcut) map.set(command.id, { shortcut: command.shortcut, title: command.title });
  }
}

let cache: ReadonlyMap<string, ShortcutEntry> | null = null;

function buildCatalog(): ReadonlyMap<string, ShortcutEntry> {
  const map = new Map<string, ShortcutEntry>();

  // No selection: presets, starters, flow/view/canvas commands (undo/redo/paste all made visible
  // by the fixture's primed history + clipboard above).
  record(map, commandsFor(buildFixtureContext({ nodes: [], edges: [] })));

  const nodeCtx = buildFixtureContext({ nodes: [NODE_A.id], edges: [] });
  record(map, nodeCommands(nodeCtx, NODE_A));
  // Raising an open point is offered for whatever is selected; one selected shape is enough.
  record(map, openPointCommands(nodeCtx));

  // Text-only commands (Bold/Italic/Text role…) only appear for `type: 'text'` — a second
  // single-node pass, otherwise identical, is what makes this catalog actually reach them.
  // A shape in the middle of a line, for the commands that join it back up when it goes.
  record(map, nodeCommands(buildFixtureContext({ nodes: [NODE_B.id], edges: [] }), NODE_B));

  const textCtx = buildFixtureContext({ nodes: [NODE_TEXT.id], edges: [] });
  record(map, nodeCommands(textCtx, NODE_TEXT));

  const edgeCtx = buildFixtureContext({ nodes: [], edges: [EDGE_A.id] });
  record(map, edgeCommands(edgeCtx, EDGE_A));

  // Three plain nodes plus a boundary, all selected at once: >=2 unlocks Group/align, >=3 unlocks
  // Distribute, and including the boundary unlocks Ungroup — one pass covers the whole group.
  const multiCtx = buildFixtureContext({
    nodes: [NODE_A.id, NODE_B.id, NODE_C.id, NODE_GROUP.id],
    edges: [],
  });
  record(map, multiCommands(multiCtx));
  // `canvasCommands` is already folded into the no-selection `commandsFor` call above — not
  // called again here on purpose.

  return map;
}

/** The real shortcut string for a registered command, if it has one — or `undefined` if it
 *  doesn't, or isn't reachable from any of this module's fixture passes (present-mode-only
 *  commands, and anything gated on state this deliberately-minimal fixture doesn't construct). */
export function shortcutFor(commandId: string): string | undefined {
  cache ??= buildCatalog();
  return cache.get(commandId)?.shortcut;
}

/** The command's own `title`, for a help-screen row that doesn't need its own bespoke phrasing. */
export function titleFor(commandId: string): string | undefined {
  cache ??= buildCatalog();
  return cache.get(commandId)?.title;
}

/** The title of any command the fixture reaches, with a built-in key or without one. */
export function commandTitle(commandId: string): string | undefined {
  cache ??= buildCatalog();
  return titles.get(commandId);
}

/** Every `{id, {shortcut, title}}` pair this module was able to derive —
 *  `tests/shortcut-catalog.test.ts` walks it to confirm nothing with a real shortcut is missing
 *  from `ShortcutSheet.tsx`'s own `SECTIONS`, and that no two distinct commands claim the same
 *  shortcut string. */
export function shortcutCatalog(): ReadonlyMap<string, ShortcutEntry> {
  cache ??= buildCatalog();
  return cache;
}
