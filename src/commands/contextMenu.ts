import { usualStandIn } from '../resilience/plan';
import { ALL_PRESETS } from '../lib/presets';
import { categoryOf, edgeRelationLabel } from '../document/connectorSemantics';
import { displayNameFor } from '../document/factory';
import type { DraftEdge, DraftNode } from '../document/types';
import { count, selectionCount } from '../lib/plural';
import { QUEUE_KIND_OPTION_LABELS } from '../lib/nodeKindLabels';
import { MOD_SYMBOL } from '../lib/platform';
import { CLASSIFY, classifyStage, hasClasses } from './classify';
import {
  canvasCommands,
  arrangeSelectionCommands,
  lockCommands,
  commandsFor,
  createCommandAt,
  edgeCommands,
  inkCommands,
  multiCommands,
  nodeCommands,
  openPointCommands,
  pasteAtCommand,
  turnIntoCommands,
  viewCommands,
} from './registry';
import { couldBePutIn, PUT_IN_BOUNDARY, putInStage } from './containing';
import { INSIDE_IDS } from './insideBoundary';
import { SEQUENCE_WRAP_IDS } from './sequence';
import type { Command, CommandContext } from './types';
import type { ContextMenuTarget } from '../store/uiStore';
import { junctionSelectionCommands } from './junctions';
import { DRAW_AGAIN, hasAnotherView, SEPARATE, WHERE_ELSE } from './appearances';
import { AROUND } from './explore';

/**
 * A right-click menu is a small, curated subset of what `commandsFor` already knows how to build —
 * never a parallel command catalog. Every entry here is a real `Command` sourced from `registry.ts`
 * (the same object the ⌘K palette would show, same `id`/`run`), just picked, ordered, grouped and
 * sometimes given a shorter menu label — see `docs/reference/architecture.md`'s "Command surface"
 * section.
 *
 * Hard rule, applied uniformly rather than as one-off exclusions: a context-menu entry never wraps a
 * command whose `run()` can return a `CommandStage` (a follow-up picker, e.g. "Connect to…" or
 * "Change relationship…") — this is a plain single-level menu with no flyouts, so those stay
 * ⌘K-only.
 *
 * Each menu stays short on purpose: the one-step z-order pair and Cut are left to ⌘K and their
 * shortcuts, since right-click is for the handful of things this element is most likely to need.
 * What a menu leaves out is one row away: every menu ends with **More…** (`moreRow`), which opens
 * the palette on everything that applies to what was right-clicked, pickers included. It is how
 * someone who only ever right-clicks learns the palette is there, and what it holds for this.
 * **Turn into…** (`turnIntoRow`) opens it the same way, on the shapes this one can become: four rows
 * of them would cost this menu more than they save, and none left people deleting and redrawing.
 */

export interface ContextMenuItem {
  command: Command;
  /** What the menu calls it, when the palette's title reads too long or too formal in a menu. */
  label: string;
}

export type AlignIcon =
  | 'align-left'
  | 'align-center-x'
  | 'align-right'
  | 'align-top'
  | 'align-center-y'
  | 'align-bottom'
  | 'distribute-x'
  | 'distribute-y';

export type ContextMenuEntry =
  | { type: 'separator' }
  /** A quiet first line naming what the menu acts on — never focusable. */
  | { type: 'header'; title: string; caption?: string }
  | ({ type: 'command' } & ContextMenuItem)
  /** Short, parallel choices laid out two to a row under a small label (the pane's shapes). */
  | { type: 'grid'; label: string; items: ContextMenuItem[] }
  /** One row of icon buttons, each named by its tooltip (a multi-selection's align set). */
  | { type: 'icons'; label: string; items: (ContextMenuItem & { icon: AlignIcon })[] };

/** Menu and toolbar wording where it differs from the palette's: the header already names the
 *  target, so "Spotlight selection" is just "Spotlight", and a message's attachment reads as
 *  "Attach note" rather than "Attach note to message". Casing is not one of the differences: both
 *  surfaces use the palette's titles, sentence case with a shape's own name capitalised ("Connect
 *  Data Store", "Add consumer"). */
const MENU_LABELS: Record<string, string> = {
  'seq-attach-note': 'Attach note',
  'seq-attach-code': 'Attach code',
  'open-point-add': 'Add open point…',
  spotlight: 'Spotlight',
  // "Tidy up" is the gentle, previewed cleanup (`tidy`); Arrange lays things out again from scratch,
  // and says so, now that the two sit side by side.
  'arrange-selection': 'Rearrange selection',
  arrange: 'Rearrange layout',
  delete: 'Delete',
  // The header (and the toolbar's own shape) already says this is a Junction: the verbs are enough,
  // and a Junction's toolbar stays as small as the shape it belongs to.
  'junction-follow': 'Follow link',
  'junction-add-counterpart': 'Add link',
  'junction-unlink': 'Unlink',
  'junctions-link': 'Link junctions',
};

export const menuLabelOf = (command: Command) => MENU_LABELS[command.id] ?? command.title;
const itemOf = (command: Command): ContextMenuItem => ({ command, label: menuLabelOf(command) });

const SEPARATOR: ContextMenuEntry = { type: 'separator' };

/** Pulls named ids out of a command list in a specific order, silently skipping any id the source
 *  function didn't include (e.g. `flow-start-here` when there's no outgoing edge) — this is what
 *  keeps a curated menu correct without hand-duplicating each command's own gating logic here. */
function pick(commands: Command[], ids: readonly string[]): Command[] {
  const byId = new Map(commands.map((command) => [command.id, command]));
  return ids.map((id) => byId.get(id)).filter((command): command is Command => command !== undefined);
}

type Group = Command[] | Extract<ContextMenuEntry, { type: 'grid' | 'icons' }>;

/** Interleaves groups with separators, dropping any group that ended up empty (every id in it was
 *  gated out) so a menu never shows two separators in a row. A header leads without a separator. */
function grouped(header: Extract<ContextMenuEntry, { type: 'header' }> | null, groups: Group[]): ContextMenuEntry[] {
  const entries: ContextMenuEntry[] = header ? [header] : [];
  let any = false;
  for (const group of groups) {
    const empty = Array.isArray(group) ? group.length === 0 : group.items.length === 0;
    if (empty) continue;
    if (any) entries.push(SEPARATOR);
    any = true;
    if (Array.isArray(group)) entries.push(...group.map((command) => ({ type: 'command' as const, ...itemOf(command) })));
    else entries.push(group);
  }
  return any ? entries : [];
}

/** Every runnable item in menu order — what keyboard navigation walks, grid and icon rows included. */
export function menuItemsOf(entries: ContextMenuEntry[]): ContextMenuItem[] {
  return entries.flatMap((entry) => {
    if (entry.type === 'command') return [entry];
    if (entry.type === 'grid' || entry.type === 'icons') return entry.items;
    return [];
  });
}

/** A node's `x`/`y` is its top-left, not its center — this is the same `-88,-34` (half of the
 *  default 176×68 node size) convention `createAtPointer`/the double-click-to-create flow already
 *  use, so a menu-placed node lands under the cursor the same way every other creation path does.
 *  Only "Add X" needs this: `flowPosition` itself is the literal click point, which is exactly what
 *  Paste wants (it computes its own centering from the pasted fragment's real bounding box). */
function centeredOn(point: { x: number; y: number }): { x: number; y: number } {
  return { x: point.x - 88, y: point.y - 34 };
}

/** Architecture shapes first, then annotation and structure — the order people reach for them. */
const PANE_SHAPE_ORDER = ['service', 'database', 'queue', 'actor', 'component', 'boundary', 'note', 'code', 'text', 'ellipse'];

function paneMenu(ctx: CommandContext, flowPosition: { x: number; y: number }): ContextMenuEntry[] {
  const presets = PANE_SHAPE_ORDER.map((id) => ALL_PRESETS.find((preset) => preset.id === id)).filter(
    (preset) => preset !== undefined,
  );
  const shapes: ContextMenuItem[] = presets.map((preset) => ({
    command: createCommandAt(preset, centeredOn(flowPosition)),
    label: preset.label,
  }));
  const canvas = canvasCommands(ctx);
  return grouped(null, [
    [pasteAtCommand(flowPosition), ...pick(canvas, ['undo'])],
    { type: 'grid', label: 'Add here', items: shapes },
    [...pick(canvas, ['select-all']), ...pick(viewCommands(ctx), ['fit', 'outage-start', 'outage-end']), ...pick(canvas, ['tidy', 'arrange'])],
    // What acts on the whole diagram lives with the diagram, now that the header has no ⋯ for it.
    // Connecting a source acts on the whole diagram too. On a diagram that lists none nothing else
    // on screen leads to it: the Sources chip shows only once a source is listed.
    [...pick(canvas, ['find-replace', 'appearance']), ...pick(openPointCommands(ctx), ['sources-connect'])],
  ]);
}

const KIND_CAPTIONS: Record<DraftNode['type'], string> = {
  ellipse: 'Junction',
  text: 'Text',
  note: 'Note',
  code: 'Code',
  group: 'Boundary',
  service: 'Service',
  database: 'Data Store',
  queue: 'Queue',
  actor: 'Actor',
  component: 'Component',
  sequence: 'Sequence',
  artifact: 'Artifact',
};

function nodeHeader(node: DraftNode): Extract<ContextMenuEntry, { type: 'header' }> {
  const caption = node.type === 'queue' ? QUEUE_KIND_OPTION_LABELS[node.queueKind ?? 'queue'] : KIND_CAPTIONS[node.type];
  // A note, code card or text box's "name" is its body, which can run to paragraphs — one line of
  // it is enough to say which one this is.
  const name = (displayNameFor(node).split('\n')[0] ?? '').trim();
  return !name || name === caption ? { type: 'header', title: caption } : { type: 'header', title: name, caption };
}

/** The connector's own label, or the caption its relationship draws on the canvas ("consumed by"). */
function edgeHeader(ctx: CommandContext, edge: DraftEdge): Extract<ContextMenuEntry, { type: 'header' }> {
  const label = (edge.label || edgeRelationLabel(ctx.editor.document, edge))?.split('\n')[0]?.trim();
  return label ? { type: 'header', title: label, caption: 'Connector' } : { type: 'header', title: 'Connector' };
}

const COPY_AND_ORDER = ['duplicate', 'copy', 'bring-to-front', 'send-to-back'];
const ATTACH = ['attach-note', 'attach-code', 'open-point-add'];
/**
 * With copying and stacking, the position lock: all of them are about the drawing rather than what
 * it says. Whichever lock command fits what is selected is there (`lockCommands` offers both only
 * for a mixed selection).
 */
const PLACE = [...COPY_AND_ORDER, 'lock-position', 'unlock-position'];

/**
 * A sequence's menu is about what was right-clicked: a message, a participant, a branch — and only
 * about the whole sequence when none of them was. (The overlay selects what is under the pointer
 * before the menu opens, so "what is selected inside it" is "what was clicked".)
 */
function sequenceMenu(ctx: CommandContext, node: DraftNode, commands: Command[]): ContextMenuEntry[] {
  const inside = ctx.ui.sequenceFocus?.nodeId === node.id ? ctx.ui.sequenceFocus : null;
  if (!inside) {
    return grouped(nodeHeader(node), [
      pick(commands, ['seq-add-participant', 'seq-present', 'edit-text']),
      pick(commands, ATTACH),
      pick(commands, PLACE),
      pick(commands, ['spotlight']),
      pick(commands, ['delete']),
    ]);
  }
  const title = inside.kind === 'participant' ? 'Participant' : inside.kind === 'group' ? 'Group' : inside.kind === 'operand' ? 'Branch' : inside.ids.length > 1 ? `${inside.ids.length} selected` : 'In this sequence';
  return grouped({ type: 'header', title, caption: 'Sequence' }, [
    pick(commands, ['seq-rename', 'seq-edit', 'seq-add-reply', 'seq-reverse']),
    pick(commands, ['seq-attach-note', 'seq-attach-code']),
    pick(commands, ['seq-add-branch', 'seq-unwrap', 'seq-group', 'seq-leave-group', 'seq-ungroup']),
    pick(commands, SEQUENCE_WRAP_IDS),
    pick(commands, ['seq-duplicate']),
    pick(commands, ['seq-remove-branch', 'seq-delete']),
  ]);
}

/**
 * A Junction is a routing point, not a content holder — no Add Note/Add Code. What it does have is
 * where it continues: going there leads, then the ways to link it. "Link to junction group…" is a
 * picker (a `CommandStage`), so it stays in the palette.
 */
function junctionMenu(node: DraftNode, commands: Command[]): ContextMenuEntry[] {
  return grouped(nodeHeader(node), [
    pick(commands, ['junction-follow']),
    pick(commands, ['junction-add-counterpart', 'junction-link-matching', 'junction-unlink']),
    pick(commands, ['edit-text']),
    pick(commands, PLACE),
    pick(commands, ['spotlight']),
    pick(commands, ['delete', 'delete-keep-lines']),
  ]);
}

/** One row for the shapes this one can become, and the palette opened on just those. */
function turnIntoRow(ctx: CommandContext, node: DraftNode): Command[] {
  const options = turnIntoCommands(ctx);
  if (options.length === 0) return [];
  return [
    {
      id: TURN_INTO,
      title: 'Turn into…',
      group: 'selection',
      run: (inner) =>
        inner.ui.openCommandPaletteOn({ prompt: `${displayNameFor(node).split('\n')[0]}`, options: turnIntoCommands(inner), commands: true }),
    },
  ];
}

/**
 * One row for the Boundary a selection stands in, and the palette opened on the ones it could stand
 * in. Only once a Boundary is drawn that could take it: two boxes and an arrow have no such row.
 */
function putInRow(ctx: CommandContext, ids: readonly string[], always = false): Command[] {
  if (!always && !couldBePutIn(ctx, ids)) return [];
  return [
    {
      id: PUT_IN_BOUNDARY,
      title: 'Put in boundary…',
      group: 'selection',
      run: (inner) => inner.ui.openCommandPaletteOn(putInStage(inner, ids)),
    },
  ];
}

/**
 * What a shape or a Boundary is declared to be, chosen in the palette. A row only once the diagram
 * classifies something: until then it is one of the things a menu leaves to **More…**.
 */
function classifyRow(ctx: CommandContext, commands: Command[], ids: readonly string[]): Command[] {
  if (!hasClasses(ctx)) return [];
  return pick(commands, [CLASSIFY]).map((command) => ({ ...command, run: (inner) => inner.ui.openCommandPaletteOn(classifyStage(inner, ids)) }));
}

function regularNodeMenu(ctx: CommandContext, node: DraftNode, commands: Command[]): ContextMenuEntry[] {
  // `flow-start-here` resolves directly only with exactly one outgoing edge — with more, its
  // `run()` returns a `CommandStage` (a picker), which the stage-command rule excludes.
  const outgoing = ctx.editor.document.edges.filter((edge) => edge.source === node.id);
  // Of the questions a part can be asked, only the widest is here: one way at a time and the flows
  // are in the shape's popover and the palette, and this menu is long enough.
  const lastGroup = outgoing.length === 1 ? ['spotlight', 'show-lineage', AROUND, 'take-down', 'take-down-all', 'take-down-also', 'bring-back-up', 'flow-start-here'] : ['spotlight', 'show-lineage', AROUND, 'take-down', 'take-down-all', 'take-down-also', 'bring-back-up'];
  // One part in more than one view. Where else it is and making it its own thing exist only for a
  // part drawn again; drawing it again is offered once the diagram has a second view to draw it in,
  // so a canvas of boxes and arrows keeps the menu it had. The palette offers it for any part.
  const drawnAgain = hasAnotherView(ctx) ? [WHERE_ELSE, DRAW_AGAIN, SEPARATE] : [WHERE_ELSE, SEPARATE];
  const standIn = usualStandIn(node);
  return grouped(nodeHeader(node), [
    [...pick(commands, ['edit-text']), ...turnIntoRow(ctx, node), ...pick(commands, ['look-inside'])],
    pick(commands, drawnAgain),
    pick(commands, ['add-consumer', 'add-dead-letter-queue', 'remove-dead-letter-queue', 'add-subscriber', 'add-pooler', 'add-cdc-connector']),
    // Of the ways to a topic, only a connector's own next step: any other service is dragged to one, or
    // finds both by name.
    [...pick(commands, ['publish-to-topic', 'consume-from-topic']).filter((command) => command.primary), ...pick(commands, ['put-in-runtime'])],
    pick(commands, ATTACH),
    // What stands in for it: the one its kind most often wants, which opens a preview and never a
    // picker. The others are a keystroke away in the palette, and this menu is long enough. Below
    // what was always first here, so the rows a hand already knows have not moved.
    pick(commands, [...(standIn ? [`add-${standIn}`] : []), 'stand-apart']),
    [...pick(commands, PLACE), ...putInRow(ctx, [node.id]), ...classifyRow(ctx, commands, [node.id])],
    pick(commands, lastGroup),
    pick(commands, ['save-shape-default', 'reset-shape-default']),
    pick(commands, ['delete', 'delete-keep-lines']),
  ]);
}

/** A Boundary's "Edit caption" reuses the same `edit-text` command every other node has (its title
 *  is already "Edit caption" for a `group` node — see `nodeCommands`) — no separate id needed.
 *  `select-contents` is present in `commands` only when the boundary actually has descendants (see
 *  `nodeCommands`' own gating), so `pick` already omits it correctly for an empty boundary. Tidying
 *  stays here, unlike on a single shape: for a boundary it lays out everything inside. */
function boundaryMenu(ctx: CommandContext, node: DraftNode, commands: Command[]): ContextMenuEntry[] {
  return grouped(nodeHeader(node), [
    pick(commands, ['edit-text', 'boundary-expand', ...INSIDE_IDS, 'select-contents', 'arrange-selection', 'add-domain-beside', 'boundary-collapse']),
    pick(commands, ATTACH),
    // A Boundary is never nested by a drop, so its row is always here: with none to go in, a new one.
    [...pick(commands, PLACE), ...putInRow(ctx, [node.id], true), ...classifyRow(ctx, commands, [node.id]), ...pick(commands, ['fit-to-contents'])],
    pick(commands, ['spotlight', 'take-down', 'take-down-also', 'bring-back-up']),
    pick(commands, ['ungroup', 'delete']),
  ]);
}

function nodeMenu(ctx: CommandContext, node: DraftNode): ContextMenuEntry[] {
  // Raising a point lives in its own builder (it is a canvas-level command, not a node one), so it
  // is borrowed in here the same way `paneMenu` borrows Select all — one command object, picked
  // into a second menu, never a second copy of it.
  const commands = [...arrangeSelectionCommands(ctx), ...nodeCommands(ctx, node), ...lockCommands(ctx), ...pick(openPointCommands(ctx), ['open-point-add'])];
  if (node.type === 'group') return boundaryMenu(ctx, node, commands);
  if (node.type === 'sequence') return sequenceMenu(ctx, node, commands);
  if (categoryOf(node) === 'junction') return junctionMenu(node, commands);
  return regularNodeMenu(ctx, node, commands);
}

/** No Duplicate/Copy/Cut — a lone connector has nothing meaningful to clone or clipboard-copy on
 *  its own (unlike a node, an edge's identity is entirely "this pair of endpoints," not something
 *  that reads as a sensible standalone duplicate). No Change relationship…/Change kind…/
 *  Reconnect…/Add to flow… either — every one of those is a `CommandStage` (a picker), excluded by
 *  the same stage-command rule as `connect-to`. */
function edgeMenu(ctx: CommandContext, edge: DraftEdge, commands: Command[]): ContextMenuEntry[] {
  return grouped(edgeHeader(ctx, edge), [
    // One of the two at most: with a proxy already in front of the database, sharing it is the
    // likelier wish, and a pooler of its own is under More….
    [...pick(commands, ['edit-text', 'edge-destination']), ...pick(commands, ['edge-through-proxy', 'insert-pooler']).slice(0, 1)],
    // The routing entries are plain actions, not pickers, so they clear the stage-command rule
    // above. `pick` silently drops whichever is absent — "Convert to junction" only exists while
    // this connector is actually drawn through a shared trunk.
    pick(commands, [
      'edge-reverse',
      'edge-async',
      'edge-response',
      'edge-reset-route',
      'edge-route-direct',
      'edge-convert-to-junction',
      'edge-auto-attach',
      'edge-auto-attach-start',
      'edge-auto-attach-end',
      'edge-pin-ends',
    ]),
    pick(commands, ATTACH),
    pick(commands, ['spotlight', 'cut-connector']),
    pick(commands, ['delete']),
  ]);
}

const ALIGN_IDS: AlignIcon[] = [
  'align-left',
  'align-center-x',
  'align-right',
  'align-top',
  'align-center-y',
  'align-bottom',
  'distribute-x',
  'distribute-y',
];

/** Align and distribute are eight parallel choices that read better as one row of pictures than as
 *  eight rows of words; each keeps its full title as the tooltip and accessible name. Only the two
 *  z-order extremes here — fine reordering against one neighbour matters for a single shape, not a
 *  group moving together. */
function selectionMenu(ctx: CommandContext, commands: Command[]): ContextMenuEntry[] {
  const { nodes, edges } = ctx.editor.selection;
  const align = pick(commands, ALIGN_IDS).map((command) => ({ ...itemOf(command), icon: command.id as AlignIcon }));
  return grouped({ type: 'header', title: selectionCount(nodes.length, edges.length) }, [
    // One shared point for everything selected — the header already says how many.
    [...pick(commands, ['group']), ...putInRow(ctx, nodes), ...classifyRow(ctx, commands, nodes), ...pick(commands, ['ungroup', 'boundary-expand', 'boundary-collapse', 'fit-to-contents', 'tidy', 'arrange-selection', 'open-point-add'])],
    pick(commands, ['junctions-link', 'junctions-unlink']),
    pick(commands, ['stand-together', 'stand-apart', 'add-standby', 'add-peer', 'add-replica']),
    pick(commands, ['sequence-from-selection']),
    { type: 'icons', label: 'Align and distribute', items: align },
    pick(commands, PLACE),
    pick(commands, ['spotlight']),
    pick(commands, ['delete', 'delete-keep-lines']),
  ]);
}

/** The one command behind every menu's **More…** row. */
export const MORE_COMMANDS = 'more-commands';
/** The one behind a shape's **Turn into…** row. */
export const TURN_INTO = 'turn-into';

/**
 * A menu's last row: the palette, opened on what applies to the target. Right-click has already
 * selected what it was opened on (`Canvas.tsx`), so that is everything the menu itself offers
 * (some of it, like **Add open point…** or **Tidy up**, from other groups) and the palette's own
 * Selection and Connector rows, listed as one picker under the menu's own header; Escape steps out
 * of it to the whole palette, as from any picker. **Select all sketches** is a Selection row that
 * acts on every sketch, not on what was right-clicked, so only a sketch's menu offers it. The
 * canvas's menu (no header, nothing selected) opens the palette as ⌘K does. Not read-safe, so a
 * read-only menu (`readSafeMenu`) never shows it.
 */
function moreRow(scope: string | null, shown: ReadonlySet<string>, target: ContextMenuTarget['kind']): Extract<ContextMenuEntry, { type: 'command' }> {
  const applies = (entry: Command) =>
    shown.has(entry.id) ||
    ((entry.group === 'selection' || entry.group === 'connector') && (entry.id !== 'ink-select-all' || target === 'ink'));
  const command: Command = {
    id: MORE_COMMANDS,
    title: 'More…',
    group: 'canvas',
    shortcut: `${MOD_SYMBOL} K`,
    run: (inner) => {
      const options = scope === null ? [] : commandsFor(inner).filter(applies);
      if (scope === null || options.length === 0) inner.ui.setCommandPaletteOpen(true);
      else inner.ui.openCommandPaletteOn({ prompt: scope, options, commands: true });
    },
  };
  return { type: 'command', command, label: command.title };
}

function withMore(entries: ContextMenuEntry[], target: ContextMenuTarget['kind']): ContextMenuEntry[] {
  const first = entries[0];
  if (!first) return entries;
  const shown = new Set(menuItemsOf(entries).map((item) => item.command.id));
  return [...entries, SEPARATOR, moreRow(first.type === 'header' ? first.title : null, shown, target)];
}

export function contextMenuCommandsFor(
  ctx: CommandContext,
  target: ContextMenuTarget,
  flowPosition: { x: number; y: number },
): ContextMenuEntry[] {
  return withMore(menuFor(ctx, target, flowPosition), target.kind);
}

function menuFor(ctx: CommandContext, target: ContextMenuTarget, flowPosition: { x: number; y: number }): ContextMenuEntry[] {
  switch (target.kind) {
    case 'pane':
      return paneMenu(ctx, flowPosition);
    case 'node': {
      const node = ctx.editor.document.nodes.find((entry) => entry.id === target.id);
      return node ? nodeMenu(ctx, node) : [];
    }
    case 'edge': {
      const edge = ctx.editor.document.edges.find((entry) => entry.id === target.id);
      return edge
        ? edgeMenu(ctx, edge, [...edgeCommands(ctx, edge), ...pick(openPointCommands(ctx), ['open-point-add'])])
        : [];
    }
    case 'ink': {
      const strokes = ctx.ui.inkSelection.length;
      if (strokes === 0) return [];
      const commands = inkCommands(ctx);
      return grouped({ type: 'header', title: strokes === 1 ? 'Sketch' : count(strokes, 'stroke') }, [pick(commands, ['ink-delete'])]);
    }
    case 'selection': {
      const { nodes, edges } = ctx.editor.selection;
      if (nodes.length + edges.length < 2) return []; // no longer a multi-selection — see the effect that closes the menu when this happens
      return selectionMenu(ctx, [
        // Only with shapes among what is selected: for connectors alone it would tidy the whole view.
        ...(ctx.editor.selection.nodes.length > 0 ? pick(canvasCommands(ctx), ['tidy']) : []),
        ...arrangeSelectionCommands(ctx), ...junctionSelectionCommands(ctx), ...multiCommands(ctx), ...lockCommands(ctx), ...pick(openPointCommands(ctx), ['open-point-add'])]);
    }
    default:
      return [];
  }
}
