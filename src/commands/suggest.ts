import { displayNameFor } from '../document/factory';
import { quickConnectPresets } from '../lib/presets';
import { selectionCount } from '../lib/plural';
import { viewLevel } from '../store/editorStore';
import type { Command, CommandContext } from './types';

/**
 * What ⌘K opens on, before anything is typed: the next few things worth doing from where the person
 * is, not the catalogue. An empty view offers the shapes a diagram starts with; a selected shape, what
 * that shape can do; a drawn view, what to add or tidy next.
 *
 * This is an ordering policy over `commandsFor`, never a second list of commands. Every row here is
 * looked up, by its id, in the catalogue the registry built for this moment, so a command that does
 * not apply (nothing to arrange, a view-only diagram, a presentation) cannot be suggested: it is
 * simply not there to find. Nothing is judged about the diagram either: the same selection gives the
 * same list, whatever it holds. Everything left out stays one "Show all commands" or one keystroke away.
 */

/** How many suggestions lead an empty palette. With the recents under them, a list read at a glance. */
export const SUGGESTED = 6;
/** How many recently used commands follow, when they are not already suggested. */
export const RECENT_SUGGESTED = 2;

export interface SuggestionSection {
  label: string;
  commands: Command[];
}

export interface Suggestions {
  sections: SuggestionSection[];
  /** How many applicable commands the sections leave out, for "Show all commands". */
  omitted: number;
}

/** What to offer under one heading, best first, and how many of them at most. */
interface Shelf {
  label: string;
  ids: readonly string[];
  limit: number;
}

/**
 * What a view offers apart from its shapes, wherever the person is: what a connected source read
 * differently leads while something waits (the registry lists it only then), then the gentle
 * cleanup, then laying the view out again. A view-only diagram has none of those and falls through
 * to looking: presenting, the camera, the outline, copying out.
 */
const VIEW_ACTIONS = ['sources-review', 'tidy', 'arrange', 'present', 'fit', 'flow-manage', 'outline', 'checks', 'export', 'copy-image'] as const;

/** One shape: connect it, then what its kind does best (`primary`), then the everyday edits. Never Delete. */
const SHAPE_ACTIONS = ['connect-to', 'junction-follow', 'edit-text', 'look-inside', 'duplicate', 'lock-position', 'unlock-position', 'spotlight', 'copy'] as const;

/**
 * What takes something out of the diagram is never offered before it is asked for, whatever marks it
 * (a Queue's Remove DLQ is its kind's `primary` action) and however lately it was used: the opening
 * list is one Return away from running.
 */
const NEVER_SUGGESTED: ReadonlySet<string> = new Set(['delete', 'delete-keep-lines', 'ink-delete', 'remove-dead-letter-queue', 'seq-delete', 'seq-remove-branch']);

/** Several things: make them one, line them up. */
const MULTI_ACTIONS = ['junctions-link', 'group', 'arrange-selection', 'align-left', 'align-top', 'match-width', 'duplicate', 'lock-position', 'spotlight', 'copy', 'export-selection'] as const;

/** One connector: say what it means, then the topic of a cluster it ends at or the proxy its database is reached through, where there is one, then which way it runs. */
const CONNECTOR_ACTIONS = ['edit-text', 'edge-semantic', 'edge-destination', 'edge-through-proxy', 'edge-reverse', 'edge-add-to-flow', 'edge-async', 'edge-response', 'spotlight'] as const;

/** A presentation offers only moving through it; the registry lists those in the order they matter. */
const PRESENTING = 'Presenting';

function shelvesFor(ctx: CommandContext, commands: Command[]): Shelf[] {
  const { selection, document } = ctx.editor;
  const chosen = selection.nodes.length + selection.edges.length;

  if (chosen === 1 && selection.nodes.length === 1) {
    const node = document.nodes.find((entry) => entry.id === selection.nodes[0]);
    // What this kind of shape is for (a Queue's Add consumer, a Boundary's Ungroup) sits right after
    // connecting it: the registry already marks those, so they are read from it, not listed again.
    const primary = commands.filter((command) => command.primary && command.group === 'selection').map((command) => command.id);
    const [first, ...rest] = SHAPE_ACTIONS;
    return [
      { label: (node && displayNameFor(node).trim()) || 'Selection', ids: [first, ...primary, ...rest], limit: 4 },
      { label: 'This view', ids: VIEW_ACTIONS, limit: 2 },
    ];
  }
  if (chosen === 1) {
    return [
      { label: 'Connector', ids: CONNECTOR_ACTIONS, limit: 4 },
      { label: 'This view', ids: VIEW_ACTIONS, limit: 2 },
    ];
  }
  if (chosen > 1) {
    return [
      { label: selectionCount(selection.nodes.length, selection.edges.length), ids: MULTI_ACTIONS, limit: 4 },
      { label: 'This view', ids: VIEW_ACTIONS, limit: 2 },
    ];
  }

  // Nothing selected. The shapes offered are the ones the view's own level reaches for first
  // (people and systems in an overview, parts inside a component): the order Quick Connect uses.
  const shapes = quickConnectPresets(viewLevel(ctx.editor)).map((preset) => `add-${preset.id}`);
  if (document.nodes.length === 0) {
    return [
      { label: 'Start drawing', ids: [...shapes, 'add-boundary'], limit: 5 },
      { label: 'Or begin with', ids: ['sources-review', 'browse-starters', 'sources-connect', 'paste', ...VIEW_ACTIONS], limit: 1 },
    ];
  }
  return [
    { label: 'Add', ids: shapes, limit: 3 },
    { label: 'This view', ids: VIEW_ACTIONS, limit: 3 },
  ];
}

/**
 * The opening list for `ctx`, out of `commands` (what `commandsFor` returned for it) and the ids
 * used lately, newest first. `null` when the catalogue is already short enough to read whole (a
 * presentation's handful, a trace's one), or when nothing here applies: the caller lists everything.
 *
 * A command appears once: a recent one that is already suggested is not listed again under Recent.
 */
export function suggestionsFor(ctx: CommandContext, commands: Command[], recent: readonly string[] = []): Suggestions | null {
  if (commands.length <= SUGGESTED + RECENT_SUGGESTED) return null;
  const byId = new Map<string, Command>();
  // The first of an id wins, as it does in the list itself.
  for (const command of commands) if (!byId.has(command.id)) byId.set(command.id, command);
  const taken = new Set<string>();
  const sections: SuggestionSection[] = [];
  const shelve = (label: string, ids: readonly string[], limit: number) => {
    const picked: Command[] = [];
    for (const id of ids) {
      if (picked.length >= limit) break;
      const command = byId.get(id);
      if (!command || taken.has(id) || NEVER_SUGGESTED.has(id)) continue;
      taken.add(id);
      picked.push(command);
    }
    const section = sections.find((entry) => entry.label === label);
    if (section) section.commands.push(...picked);
    else if (picked.length > 0) sections.push({ label, commands: picked });
    return picked.length;
  };

  if (ctx.editor.mode === 'present') {
    shelve(PRESENTING, commands.map((command) => command.id), SUGGESTED);
  } else {
    const shelves = shelvesFor(ctx, commands);
    let room = SUGGESTED;
    for (const shelf of shelves) room -= shelve(shelf.label, shelf.ids, Math.min(shelf.limit, room));
    // A shelf that came up short (a view-only diagram has no shapes to add) leaves its places to
    // the last one, so the list is not three rows where six apply.
    const last = shelves[shelves.length - 1];
    if (last && room > 0) shelve(last.label, last.ids, room);
  }
  if (sections.length === 0) return null;

  shelve('Recent', recent, RECENT_SUGGESTED);
  return { sections, omitted: byId.size - taken.size };
}
