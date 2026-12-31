import { ALL_PRESETS } from '../lib/presets';
import { categoryOf } from '../document/connectorSemantics';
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
import { SEQUENCE_WRAP_IDS } from './sequence';
import type { Command, CommandContext } from './types';
import type { ContextMenuTarget } from '../store/uiStore';
import type { IconName } from '../ui/common/Icon';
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
 * Each menu stays short on purpose, and all of them are made of the same four parts: a header that
 * names what was right-clicked, a few rows, up to three tiles for what is done to the whole thing
 * (or, on the canvas, for what can be put there), and **More…**. A row that shows only sometimes has
 * to be about what is there: a way to an inside, a part drawn again, a line drawn through a trunk.
 * Stacking, Copy, Spotlight, code, stand-ins and outages are left to ⌘K and their shortcuts, and the
 * companions a shape can grow are tiles in its popover.
 * What a menu leaves out is one row away: every menu ends with **More…** (`moreRow`), which opens
 * the palette on everything that applies to what was right-clicked, pickers included. It is how
 * someone who only ever right-clicks learns the palette is there, and what it holds for this.
 * A new row takes the place of one that is here, or lives in the palette.
 * **Turn into…** (`turnIntoRow`) opens it the same way, on the shapes this one can become: four rows
 * of them would cost this menu more than they save, and none left people deleting and redrawing.
 */

export interface ContextMenuItem {
  command: Command;
  /** What the menu calls it, when the palette's title reads too long or too formal in a menu. */
  label: string;
  /** What a tile has room to say of it. `label` stays its accessible name. */
  short?: string;
  glyph?: MenuGlyph;
}

/** A row's picture: one of the app's line icons, or a shape in miniature as the toolbar draws it. */
export type MenuGlyph = { icon: IconName } | { shape: string };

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
  /** The first line, naming what the menu acts on — never focusable. A connector is named by its
   *  two ends, `title` and `to`. The canvas's names its tiles instead (`ofTiles`), and goes with them
   *  where the diagram is only read. */
  | { type: 'header'; title: string; to?: string; caption?: string; glyph?: MenuGlyph; ofTiles?: true }
  | ({ type: 'command' } & ContextMenuItem)
  /** Short, parallel choices side by side, a picture over a word: what can be put here, or what is
   *  done to the whole of what was right-clicked. */
  | { type: 'tiles'; label: string; items: ContextMenuItem[] }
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

/** The one word a tile shows. Always the start of its label, so saying what is seen finds it. */
const TILE_LABELS: Record<string, string> = {
  'lock-position': 'Lock',
  'unlock-position': 'Unlock',
  'edge-reverse': 'Reverse',
};

const MENU_ICONS: Record<string, IconName> = {
  'edit-text': 'pencil',
  'turn-into': 'swap',
  'look-inside': 'layers',
  'open-point-add': 'help',
  'attach-code': 'code',
  duplicate: 'copy',
  'lock-position': 'lock',
  'unlock-position': 'unlock',
  delete: 'trash',
  'ink-delete': 'trash',
  paste: 'export',
  'select-all': 'grid',
  'select-contents': 'grid',
  fit: 'overview',
  'fit-to-contents': 'overview',
  tidy: 'shapesLeft',
  'outage-end': 'close',
  'boundary-collapse': 'collapse',
  'boundary-expand': 'expand',
  'same-where': 'external',
  'same-draw': 'copy',
  'same-separate': 'branch',
  ungroup: 'ungroup',
  group: 'group',
  'show-impact': 'info',
  'edge-reverse': 'swap',
  'edge-async': 'timeline',
  'edge-convert-to-junction': 'branch',
  'junction-follow': 'external',
  'junction-add-counterpart': 'link',
  'junction-link-matching': 'link',
  'junctions-link': 'link',
  'junction-unlink': 'close',
  'junctions-unlink': 'close',
  classify: 'tag',
  'take-down-also': 'alert',
  'cut-connector': 'alert',
  'bring-back-up': 'refresh',
  'seq-add-participant': 'plus',
  'seq-present': 'present',
  'seq-rename': 'pencil',
  'seq-edit': 'pencil',
  'seq-add-reply': 'reply',
  'seq-reverse': 'swap',
  'seq-add-branch': 'branch',
  'seq-group': 'group',
  'seq-unwrap': 'ungroup',
  'seq-leave-group': 'ungroup',
  'seq-ungroup': 'ungroup',
  'seq-duplicate': 'copy',
  'seq-remove-branch': 'close',
  'seq-delete': 'trash',
};
/** Rows whose picture is the shape they are about. */
const MENU_SHAPES: Record<string, string> = {
  'attach-note': 'note',
  'seq-attach-note': 'note',
  'put-in-boundary': 'boundary',
  'edge-destination': 'queue',
};

/** The picture a command wears wherever it is a row or a tile. */
export const menuIconOf = (id: string): IconName | undefined => MENU_ICONS[id];

function glyphOf(id: string): MenuGlyph | undefined {
  const shape = MENU_SHAPES[id] ?? (SEQUENCE_WRAP_IDS.includes(id) ? 'boundary' : undefined);
  if (shape) return { shape };
  const icon = MENU_ICONS[id];
  return icon ? { icon } : undefined;
}

function itemOf(command: Command): ContextMenuItem {
  const glyph = glyphOf(command.id);
  const short = TILE_LABELS[command.id];
  return { command, label: menuLabelOf(command), ...(short ? { short } : {}), ...(glyph ? { glyph } : {}) };
}

/** Pulls named ids out of a command list in a specific order, silently skipping any id the source
 *  function didn't include (e.g. `flow-start-here` when there's no outgoing edge) — this is what
 *  keeps a curated menu correct without hand-duplicating each command's own gating logic here. */
function pick(commands: Command[], ids: readonly string[]): Command[] {
  const byId = new Map(commands.map((command) => [command.id, command]));
  return ids.map((id) => byId.get(id)).filter((command): command is Command => command !== undefined);
}

type Header = Extract<ContextMenuEntry, { type: 'header' }>;
type Tiles = Extract<ContextMenuEntry, { type: 'tiles' }>;
type Group = Command[] | Extract<ContextMenuEntry, { type: 'tiles' | 'icons' }>;

/** One menu: its header, then each group in order, without the ones that ended up empty. */
function menuOf(header: Header, groups: Group[]): ContextMenuEntry[] {
  const entries = groups.flatMap((group): ContextMenuEntry[] => {
    if (Array.isArray(group)) return group.map((command) => ({ type: 'command' as const, ...itemOf(command) }));
    if (group.items.length === 0) return [];
    // A tile alone is a row that takes more room: one thing to do is said as a row.
    if (group.type === 'tiles' && group.items.length === 1) return [{ type: 'command' as const, ...group.items[0]! }];
    return [group];
  });
  return entries.length > 0 ? [header, ...entries] : [];
}

/** What is done to the whole of what was right-clicked, Delete always last. */
const WHOLE = ['duplicate', 'lock-position', 'unlock-position', 'delete'];
const tilesOf = (commands: Command[], ids: readonly string[] = WHOLE): Tiles => ({ type: 'tiles', label: 'Actions', items: pick(commands, ids).map(itemOf) });

/** Every runnable item in menu order — what keyboard navigation walks, tiles and icon rows included. */
export function menuItemsOf(entries: ContextMenuEntry[]): ContextMenuItem[] {
  return entries.flatMap((entry) => {
    if (entry.type === 'command') return [entry];
    if (entry.type === 'tiles' || entry.type === 'icons') return entry.items;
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

/** The shapes most drawings are made of, in the order people reach for them. The rest are on the
 *  toolbar and, by name, in the palette. */
const PANE_SHAPE_ORDER = ['service', 'database', 'queue', 'actor', 'boundary', 'note'];

function paneMenu(ctx: CommandContext, flowPosition: { x: number; y: number }): ContextMenuEntry[] {
  const presets = PANE_SHAPE_ORDER.map((id) => ALL_PRESETS.find((preset) => preset.id === id)).filter(
    (preset) => preset !== undefined,
  );
  const shapes: ContextMenuItem[] = presets.map((preset) => ({
    command: createCommandAt(preset, centeredOn(flowPosition)),
    label: preset.label,
    glyph: { shape: preset.id },
  }));
  const canvas = canvasCommands(ctx);
  return menuOf({ type: 'header', title: 'Add here', glyph: { icon: 'plus' }, ofTiles: true }, [
    { type: 'tiles', label: 'Add here', items: shapes },
    // Leaving an outage walk is offered while one is on, and only then.
    [pasteAtCommand(flowPosition), ...pick(canvas, ['select-all']), ...pick(viewCommands(ctx), ['fit', ...reading(ctx, ['outage-start']), 'outage-end']), ...pick(canvas, ['tidy', ...reading(ctx, ['appearance'])])],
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

/** The toolbar's own miniature of a shape, for the header that names one. */
export const shapeGlyphOf = (type: DraftNode['type']): string => (type === 'group' ? 'boundary' : type);

/** A shape's name on one line. A note, code card or text box's "name" is its body, which can run to
 *  paragraphs: a line of it is enough to say which one this is. */
export function nameOf(node: DraftNode): string {
  return (displayNameFor(node).split('\n')[0] ?? '').trim();
}

/** What names a shape wherever it is headed: its menu, and its popover. */
export function nodeHeader(node: DraftNode): Header {
  const caption = node.type === 'queue' ? QUEUE_KIND_OPTION_LABELS[node.queueKind ?? 'queue'] : KIND_CAPTIONS[node.type];
  const glyph = { shape: shapeGlyphOf(node.type) };
  const name = nameOf(node);
  return !name || name === caption ? { type: 'header', title: caption, glyph } : { type: 'header', title: name, caption, glyph };
}

/** A connector by its two ends, which is how a person points at one. */
export function edgeHeader(nodes: readonly DraftNode[], edge: Pick<DraftEdge, 'source' | 'target'>): Header {
  const end = (id: string) => {
    const node = nodes.find((entry) => entry.id === id);
    return node ? nameOf(node) || KIND_CAPTIONS[node.type] : 'Connector';
  };
  return { type: 'header', title: end(edge.source), to: end(edge.target), glyph: { shape: 'arrow' } };
}

/** What can be said about a thing, from any menu. Code is attached from the palette. */
const ATTACH = ['attach-note', 'open-point-add'];

/**
 * A sequence's menu is about what was right-clicked: a message, a participant, a branch — and only
 * about the whole sequence when none of them was. (The overlay selects what is under the pointer
 * before the menu opens, so "what is selected inside it" is "what was clicked".)
 */
function sequenceMenu(ctx: CommandContext, node: DraftNode, commands: Command[]): ContextMenuEntry[] {
  const inside = ctx.ui.sequenceFocus?.nodeId === node.id ? ctx.ui.sequenceFocus : null;
  if (!inside) {
    return menuOf(nodeHeader(node), [pick(commands, ['seq-add-participant', 'seq-present', 'edit-text', ...ATTACH]), tilesOf(commands)]);
  }
  const title = inside.kind === 'participant' ? 'Participant' : inside.kind === 'group' ? 'Group' : inside.kind === 'operand' ? 'Branch' : inside.ids.length > 1 ? `${inside.ids.length} selected` : 'In this sequence';
  return menuOf({ type: 'header', title, caption: 'Sequence', glyph: { shape: 'sequence' } }, [
    pick(commands, ['seq-rename', 'seq-edit', 'seq-add-reply', 'seq-reverse', 'seq-attach-note']),
    pick(commands, ['seq-add-branch', 'seq-unwrap', 'seq-group', 'seq-leave-group', 'seq-ungroup']),
    pick(commands, SEQUENCE_WRAP_IDS),
    pick(commands, ['seq-remove-branch']),
    tilesOf(commands, ['seq-duplicate', 'seq-delete']),
  ]);
}

/**
 * A Junction is a routing point, not a content holder — nothing is attached to it. What it does have
 * is where it continues: going there leads, then the ways to link it. "Link to junction group…" is a
 * picker (a `CommandStage`), so it stays in the palette.
 */
function junctionMenu(node: DraftNode, commands: Command[]): ContextMenuEntry[] {
  return menuOf(nodeHeader(node), [
    pick(commands, ['junction-follow', 'junction-add-counterpart', 'junction-link-matching', 'junction-unlink', 'edit-text']),
    tilesOf(commands),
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

/** What a reader of someone else's diagram can do from here. Their menu has no **More…** to find it under. */
const reading = (ctx: CommandContext, ids: string[]): string[] => (ctx.ui.readOnly ? ids : []);

/** While an outage is being walked, right-click goes on with it. Starting one is the status bar's, or the palette's. */
const WALKING = ['take-down-also', 'bring-back-up'];

function regularNodeMenu(ctx: CommandContext, node: DraftNode, commands: Command[]): ContextMenuEntry[] {
  // One part in more than one view. Where else it is and making it its own thing exist only for a
  // part drawn again; drawing it again is offered once the diagram has a second view to draw it in,
  // so a canvas of boxes and arrows keeps the menu it had. The palette offers it for any part.
  const drawnAgain = hasAnotherView(ctx) ? [WHERE_ELSE, DRAW_AGAIN, SEPARATE] : [WHERE_ELSE, SEPARATE];
  return menuOf(nodeHeader(node), [
    [...pick(commands, ['edit-text']), ...turnIntoRow(ctx, node), ...pick(commands, ['look-inside'])],
    pick(commands, ATTACH),
    pick(commands, drawnAgain),
    [...putInRow(ctx, [node.id]), ...classifyRow(ctx, commands, [node.id])],
    // Of the questions a part can be asked, only the widest is here: one way at a time and the flows
    // are in the shape's popover and the palette.
    pick(commands, [...reading(ctx, ['spotlight', 'show-lineage']), AROUND, ...WALKING, ...reading(ctx, ['take-down', 'take-down-all'])]),
    tilesOf(commands),
  ]);
}

/** A Boundary's "Edit caption" reuses the same `edit-text` command every other node has (its title
 *  is already "Edit caption" for a `group` node — see `nodeCommands`) — no separate id needed.
 *  `select-contents` is present in `commands` only when the boundary actually has descendants (see
 *  `nodeCommands`' own gating), so `pick` already omits it correctly for an empty boundary. What can
 *  be added inside is a tile in its popover. */
function boundaryMenu(ctx: CommandContext, node: DraftNode, commands: Command[]): ContextMenuEntry[] {
  return menuOf(nodeHeader(node), [
    pick(commands, ['edit-text', 'boundary-expand', 'boundary-collapse', 'select-contents', 'fit-to-contents', 'ungroup']),
    classifyRow(ctx, commands, [node.id]),
    pick(commands, [...reading(ctx, ['spotlight', 'take-down']), ...WALKING]),
    tilesOf(commands),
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
  return menuOf(edgeHeader(ctx.editor.document.nodes, edge), [
    // `pick` silently drops whichever is absent — "Convert to junction" only exists while this
    // connector is actually drawn through a shared trunk. How a line runs and attaches is in its popover.
    pick(commands, ['edit-text', 'edge-destination', 'edge-async', 'edge-convert-to-junction', ...ATTACH, ...reading(ctx, ['spotlight']), ...(ctx.editor.outage?.active || ctx.ui.readOnly ? ['cut-connector'] : [])]),
    tilesOf(commands, ['edge-reverse', 'delete']),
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
 *  eight rows of words; each keeps its full title as the tooltip and accessible name. */
function selectionMenu(ctx: CommandContext, commands: Command[]): ContextMenuEntry[] {
  const { nodes, edges } = ctx.editor.selection;
  const align = pick(commands, ALIGN_IDS).map((command) => ({ ...itemOf(command), icon: command.id as AlignIcon }));
  return menuOf({ type: 'header', title: selectionCount(nodes.length, edges.length), glyph: { icon: 'grid' } }, [
    // One shared point for everything selected — the header already says how many.
    [...pick(commands, ['group', 'ungroup']), ...putInRow(ctx, nodes), ...classifyRow(ctx, commands, nodes), ...pick(commands, ['boundary-expand', 'boundary-collapse', 'junctions-link', 'junctions-unlink', 'tidy', 'open-point-add'])],
    { type: 'icons', label: 'Align and distribute', items: align },
    tilesOf(commands),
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
 * canvas's menu (nothing selected) opens the palette as ⌘K does. Not read-safe, so a
 * read-only menu (`readSafeMenu`) never shows it.
 */
function moreRow(scope: string | null, shown: ReadonlySet<string>, target: ContextMenuTarget['kind']): Extract<ContextMenuEntry, { type: 'command' }> {
  const applies = (entry: Command) =>
    shown.has(entry.id) ||
    // A point can be raised about anything selected, in a menu with no row for it (a Boundary's) too.
    entry.id === 'open-point-add' ||
    ((entry.group === 'selection' || entry.group === 'connector') && (entry.id !== 'ink-select-all' || target === 'ink'));
  const command: Command = {
    id: MORE_COMMANDS,
    title: 'More…',
    group: 'canvas',
    shortcut: `${MOD_SYMBOL} K`,
    run: (inner) => {
      const all = scope === null ? [] : commandsFor(inner).filter(applies);
      // Under a message's name, "Attach code" is to the message. The sequence's own, which has the
      // plainer title and so came first, put it on the whole sequence.
      const options = all.filter((entry) => !all.some((other) => other.id === `seq-${entry.id}` && entry.id.startsWith('attach-')));
      if (scope === null || options.length === 0) inner.ui.setCommandPaletteOpen(true);
      else inner.ui.openCommandPaletteOn({ prompt: scope, options, commands: true });
    },
  };
  return { type: 'command', command, label: command.title };
}

function withMore(entries: ContextMenuEntry[], target: ContextMenuTarget['kind']): ContextMenuEntry[] {
  const first = entries[0];
  if (first?.type !== 'header') return entries;
  const shown = new Set(menuItemsOf(entries).map((item) => item.command.id));
  const scope = target === 'pane' ? null : first.to ? `${first.title} → ${first.to}` : first.title;
  return [...entries, moreRow(scope, shown, target)];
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
      return menuOf({ type: 'header', title: strokes === 1 ? 'Sketch' : count(strokes, 'stroke'), glyph: { shape: 'pencil' } }, [pick(commands, ['ink-delete'])]);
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
