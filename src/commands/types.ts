import type { useReactFlow } from '@xyflow/react';
import type { Preset } from '../lib/presets';
import type { Accent, DraftNode } from '../document/types';
import type { FlowPlaybackController } from '../presentation/useFlowPlayback';
import type { EditorStore } from '../store/editorStore';
import type { UiStore } from '../store/uiStore';
import { GALLERY_CATEGORIES } from '../gallery/catalog';

/**
 * The command surface's vocabulary. A command is a *thin* front-end onto an operation
 * the editor store already exposes: it never mutates the document itself, it calls the same
 * action the toolbar, popover, or keyboard shortcut would. That is what keeps the palette instant,
 * offline, undoable, and impossible to drift from the rest of the app — there is exactly one way
 * to duplicate a node, and the palette merely names it.
 */

/** Where a command sits in the list. Order here is display order when nothing is being searched. */
export type CommandGroup =
  | 'recent'
  | 'selection'
  | 'connector'
  | 'create'
  | 'starter'
  | 'data'
  | 'pattern'
  | 'flow'
  | 'openPoints'
  | 'jump'
  /** Diagrams other than this one, found by the library's search (`ui/Editor/useOtherDiagrams.ts`). */
  | 'elsewhere'
  | 'view'
  | 'canvas';

/** A gallery category's own label from `GALLERY_CATEGORIES`, looked up by id rather than by
 *  position — `starterCommands()` maps `architecture → starter` group-for-group, so this can't
 *  just index the array positionally without silently mislabelling a group the moment a category
 *  is inserted between two existing ones (as `data` now is). */
const starterCategoryLabel = (id: (typeof GALLERY_CATEGORIES)[number]['id']) =>
  GALLERY_CATEGORIES.find((category) => category.id === id)!.label;

export const GROUP_LABELS: Record<CommandGroup, string> = {
  recent: 'Recent',
  selection: 'Selection',
  connector: 'Connector',
  create: 'Create',
  // All three are Starters (`src/gallery/`); each header is one gallery category, so the
  // list reads as short groups rather than one long one. See that type for what each one means.
  starter: starterCategoryLabel('architecture'),
  data: starterCategoryLabel('data'),
  pattern: starterCategoryLabel('pattern'),
  flow: 'Flows',
  openPoints: 'Open points',
  jump: 'Jump to',
  elsewhere: 'Other diagrams',
  view: 'View',
  canvas: 'Canvas',
};

/** Everything a command needs to do its job — assembled by `CommandPalette` from live hooks. */
export interface CommandContext {
  /** The live editor store (`useEditorStore.getState()`): state and actions. */
  editor: EditorStore;
  /** The live UI store (`useUiStore.getState()`). */
  ui: UiStore;
  camera: Pick<
    ReturnType<typeof useReactFlow>,
    'fitView' | 'zoomIn' | 'zoomOut' | 'zoomTo' | 'screenToFlowPosition' | 'setViewport' | 'getViewport'
  > & {
    /** The pane's size in pixels — what a bounds-fit needs to pick a zoom (see `focusNodes`). */
    viewWidth: number;
    viewHeight: number;
  };
  playback: FlowPlaybackController;
  /** `EditorScreen`'s own node factory, so a palette-created code card gets the same sample
   *  sizing. `autoEdit` (default `true`) opens the new node ready to name — every way of making a
   *  shape does, so pass `false` only where a command has its own reason not to. */
  createAt: (preset: Preset, position: { x: number; y: number }, autoEdit?: boolean, home?: { parentId?: string }) => DraftNode | null;
  /** Under the pointer, or in the middle of the view — same placement the single-key shortcuts use. */
  createAtPointer: (preset: Preset) => DraftNode | null;
  /** `EditorScreen`'s one way into a presentation, so the palette starts one exactly as the
   *  toolbar does — same framing, and the same memory of the camera and selection to come back
   *  to. With a flow id, that flow; without, whatever `playback.start()` decides. */
  onPresent: (flowId?: string, sequenceNodeId?: string) => void;
}

/**
 * A second step for a command that needs an argument — "Connect to…" needs a target, "Add to
 * flow…" needs a flow. Returning one from `run` keeps the palette open, swaps its list for these
 * options, and shows `prompt` as a breadcrumb. Options are plain commands without a group.
 */
export interface CommandStage {
  prompt: string;
  options: CommandOption[];
  /**
   * The options are commands in their own right, gathered for one target (a right-click menu's
   * **More…**), not the argument of the command that opened the stage: history records the one
   * chosen, and a picker it opens is that command's.
   */
  commands?: boolean;
  /**
   * Rows for what is typed, under the ones it finds: a name nothing has yet. Asked on every keystroke, so
   * it is quick, and it leaves out what is already listed.
   */
  typed?: (query: string) => CommandOption[];
  /** What the field says while it is empty, where "Filter…" would hide that something new can be typed. */
  placeholder?: string;
}

export interface CommandOption {
  id: string;
  title: string;
  /** Extra words fuzzy search should also match — "db", "database" for Add Data Store. */
  keywords?: string[];
  /** Muted text at the right edge: a kind caption, a step count, a description. */
  hint?: string;
  /** An existing keyboard chord this command already has, shown as `<kbd>` chips — "Cmd D", "S". */
  shortcut?: string;
  /**
   * Score given up when ranked against other entries. For a command that is one of many of its
   * kind ("Add Load Balancer" among sixty shapes by name) and must never take a query from the
   * command or starter that query has always meant.
   */
  handicap?: number;
  /** Listed only in answer to what is typed: a row that would repeat what an unfiltered list already shows. */
  whenTyped?: true;
  /**
   * The shape this row is about, as the toolbar draws it (a `ToolGlyph` id: `service`, `database`,
   * `boundary`): what a creation command makes, or the shape a jump goes to. Presentation only;
   * a row without one gets an icon for the kind of action it is (`ui/Editor/paletteGlyph.tsx`).
   */
  glyph?: string;
  /** The colour this row is about, shown as the swatch its palette has. Presentation only. */
  swatch?: Accent;
  run: (ctx: CommandContext) => void | CommandStage;
}

/**
 * Where a "Jump to" row leads, so the palette can file it under its own heading: something in the
 * view on screen, something in another view of this file, or a flow.
 */
export type JumpDestination = 'view' | 'elsewhere' | 'flow';

export interface Command extends CommandOption {
  group: CommandGroup;
  /** Set on jump rows only (`search.ts`, `junctions.ts`). */
  destination?: JumpDestination;
  /** Promotes this into the selected element's primary popover (`ElementInspectorPopover`), not
   *  just the palette/context menu — reserved for the 1-3 highest-value, shape-native actions a
   *  kind has (e.g. a Queue's Add Consumer/Add DLQ). See `primaryCommandsFor` in `registry.ts`. */
  primary?: boolean;
}

export function isStage(value: unknown): value is CommandStage {
  return (
    typeof value === 'object' &&
    value !== null &&
    'options' in value &&
    Array.isArray((value as CommandStage).options)
  );
}
