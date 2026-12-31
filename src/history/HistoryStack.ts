import { changeKeys } from '../collab/selective';
import { samePath, viewOf } from '../depth/tree';
import { LIMITS } from '../document/limits';
import type { DraftDocument, DraftNode } from '../document/types';

export interface Selection {
  nodes: string[];
  edges: string[];
}

export const EMPTY_SELECTION: Selection = { nodes: [], edges: [] };

/**
 * A snapshot of `editorStore`'s `selectedFlowId`/`flowPlayback` fields — mirrored
 * structurally here rather than imported from `store/editorStore.ts`, since that module already
 * imports this one (an import the other way would be circular). Deliberately *not* a general
 * mechanism: `flowPlayback`/`focus` are documented in `editorStore.ts` as "never pushed
 * to history" because playing or editing a flow is not itself an editorial action, and that stays
 * true — nothing here changes when playback starts/stops or which flow is selected. This exists
 * for exactly one case: `deleteFlow` forcibly clears these fields as a *side effect* of a document
 * edit that already gets a history entry, and undoing that edit should undo the side effect with
 * it. `HistoryEntry.flowSessionBefore`/`flowSessionAfter` stay `undefined` for every other entry.
 */
export interface FlowSessionSnapshot {
  selectedFlowId: string | null;
  flowPlayback: { active: boolean; flowId: string | null; step: number; phase?: 'request' | 'response' };
}

export interface HistoryEntry {
  label: string;
  /** Whole-file snapshots: an edit made inside a shape is still an edit to the one file. */
  before: DraftDocument;
  after: DraftDocument;
  /**
   * Which room the edit happened in (owner node ids from the file outward-in; empty at the
   * root). Undo restores the file and stands the user where the change was, rather than silently
   * changing something they cannot see — and two edits made in different rooms never coalesce,
   * however close together they were.
   */
  path: readonly string[];
  selectionBefore: Selection;
  selectionAfter: Selection;
  at: number;
  /**
   * Entries sharing a key within the coalesce window collapse into one, so
   * typing a node's name is a single undo rather than one per keystroke.
   */
  coalesceKey?: string;
  /** See `FlowSessionSnapshot`. Only ever set by `deleteFlow`. */
  flowSessionBefore?: FlowSessionSnapshot;
  flowSessionAfter?: FlowSessionSnapshot;
  /**
   * What this edit touched (`collab/selective.ts`'s `changeKeys`), recorded only while others are
   * editing the file too. Their edits land between yours, so `before` and `after` of a coalesced
   * entry stop being "your edit" alone; undo then takes back just these.
   */
  keys?: readonly string[];
  /**
   * Someone else's edit landed after this one was recorded. Its snapshots no longer hold their
   * work, so putting one back whole would take that work away — even once the session has ended.
   * Such an entry only ever steps selectively (`collab/selective.ts`), and never absorbs a later edit.
   */
  crossed?: true;
}

export interface HistoryState {
  past: HistoryEntry[];
  future: HistoryEntry[];
}

export const EMPTY_HISTORY: HistoryState = { past: [], future: [] };

/** Deep enough for a long session, shallow enough to stay small in memory. */
export const HISTORY_LIMIT = 150;

const COALESCE_WINDOW_MS = 900;

/**
 * Snapshot-based history.
 *
 * Every document operation returns a new document that shares structure with
 * the previous one, so an entry costs roughly the objects that actually
 * changed plus the new array that holds them. Measured for a node move: about 2.6 KB an entry at
 * 300 shapes, 8 KB at 1,000 and 24 KB at 3,000 — 0.4, 1.2 and 3.5 MB at the 150-entry cap. (The id
 * indexes `store/selectors.ts` builds are not kept per entry: once they were, and cost ten times
 * that.) Storing whole snapshots avoids maintaining a second, inverse
 * implementation of every operation, where a bug would silently corrupt a
 * user's diagram rather than merely being wrong on screen.
 */
export function pushEntry(
  history: HistoryState,
  entry: HistoryEntry,
): HistoryState {
  const top = history.past[history.past.length - 1];
  const canCoalesce =
    top !== undefined &&
    entry.coalesceKey !== undefined &&
    top.coalesceKey === entry.coalesceKey &&
    samePath(top.path, entry.path) &&
    // Coalesced, it would span someone else's edit: `before` predates it, so undoing an element both
    // of you touched (a nudge, their rename, another nudge) would put theirs back out too.
    !top.crossed &&
    // Within the window and not before it: a clock that stepped backwards (a sync, a manual change)
    // gives a negative difference, which is "less than" any window and merged edits made apart.
    entry.at - top.at >= 0 &&
    entry.at - top.at < COALESCE_WINDOW_MS;
  if (canCoalesce) {
    // Typed and then erased, or a slider dragged away and back, inside one burst: the burst as a
    // whole changed nothing, so it shouldn't leave an undo step that does nothing.
    if (sameContent(top.before, entry.after, entry.path)) {
      return { past: history.past.slice(0, -1), future: [] };
    }
    const merged: HistoryEntry = {
      ...top,
      after: entry.after,
      selectionAfter: entry.selectionAfter,
      at: entry.at,
    };
    // `top.after` is still exactly what that edit left, so its keys can be worked out late — an
    // entry recorded just before a session started coalescing with one recorded just after.
    if (entry.keys) merged.keys = [...new Set([...(top.keys ?? changeKeys(top.before, top.after)), ...entry.keys])];
    return { past: [...history.past.slice(0, -1), merged], future: [] };
  }

  const past = [...history.past, entry];
  // Any new action invalidates the redo branch.
  return { past: past.length > HISTORY_LIMIT ? past.slice(-HISTORY_LIMIT) : past, future: [] };
}

/**
 * The step just recorded, made part of the one before it: what a person picks in the list a gesture
 * opened belongs to that gesture, however long they looked at the list, so one undo takes back both.
 * Only the caller can tell that nothing came between the two (`editorStore.landEnds`).
 */
export function foldIntoPrevious(history: HistoryState): HistoryState {
  const [before, last] = history.past.slice(-2);
  if (!before || !last || before.crossed || last.crossed) return history;
  const merged: HistoryEntry = { ...before, after: last.after, selectionAfter: last.selectionAfter, at: last.at };
  if (before.keys || last.keys) merged.keys = [...new Set([...(before.keys ?? changeKeys(before.before, before.after)), ...(last.keys ?? changeKeys(last.before, last.after))])];
  return { past: [...history.past.slice(0, -2), merged], future: history.future };
}

/**
 * Whether two files hold the same content, as seen from the room the burst was typed in.
 *
 * Operations share structure, so almost everything compares by identity and only the few rebuilt
 * objects are walked; the depth bound keeps a pathological document from making a keystroke
 * expensive (deeper differences count as changes). Comparing the *room* rather than the file is
 * what keeps that bound meaningful at depth — an edit three rooms down sits below it, so two
 * files would always look different and typing-then-erasing inside would leave a dead step.
 */
function sameContent(a: DraftDocument, b: DraftDocument, path: readonly string[]): boolean {
  const viewA = viewOf(a, path);
  const viewB = viewOf(b, path);
  if (!viewA || !viewB) return false;
  return (
    a.metadata.title === b.metadata.title &&
    // What the room says it shows is content like anything else. `shallowEqualDocument` already
    // treats it that way, and a burst that ended by changing only the level would otherwise look
    // like a burst that changed nothing and be thrown away.
    viewA.level === viewB.level &&
    viewA.viewport === viewB.viewport &&
    sameNodes(viewA.nodes, viewB.nodes) &&
    equivalent(viewA.edges, viewB.edges, 4) &&
    equivalent(viewA.flows, viewB.flows, 4) &&
    equivalent(viewA.ink, viewB.ink, 3) &&
    equivalent(a.settings, b.settings, 4) &&
    // Read off the file, not the view, because open points are root-only — and compared for the same
    // reason the rest of this is: a point's context typed and erased again within the coalesce
    // window has to come out as a burst that changed nothing, not a dead undo step.
    equivalent(a.openPoints, b.openPoints, 5) &&
    // Root-only too. Deep enough for a colour inside a scheme and a path inside a drawing.
    equivalent(a.style, b.style, 6) &&
    // Root-only as well: a source connected and disconnected again within the window changed nothing.
    equivalent(a.sources, b.sources, 3)
  );
}

/**
 * Deep enough to reach a message at the bottom of the deepest nesting a sequence allows (three
 * levels per fragment: its branches, a branch, that branch's items). Only rebuilt objects are
 * walked, and a sequence's size is capped, so this stays cheap.
 */
const SEQUENCE_DEPTH = 6 + LIMITS.maxSequenceDepth * 3;

/**
 * Nodes, compared as `equivalent` compares everything else — except a sequence, whose messages sit
 * far below the depth that suits a flat shape. Without this a message label typed and erased again
 * looked like a change and left an undo step that did nothing.
 */
function sameNodes(a: readonly DraftNode[], b: readonly DraftNode[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  return a.every((node, index) => {
    const other = b[index]!;
    if (node === other) return true;
    if (!node.sequence && !other.sequence) return equivalent(node, other, 3);
    const { sequence: left, ...restLeft } = node;
    const { sequence: right, ...restRight } = other;
    return equivalent(restLeft, restRight, 3) && equivalent(left, right, SEQUENCE_DEPTH);
  });
}

function equivalent(a: unknown, b: unknown, depth: number): boolean {
  if (Object.is(a, b)) return true;
  if (depth === 0 || typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const aKeys = Object.keys(a);
  if (aKeys.length !== Object.keys(b).length) return false;
  return aKeys.every(
    (key) => Object.hasOwn(b, key) && equivalent((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key], depth - 1),
  );
}

/**
 * `history` with every entry marked as crossed by someone else's edit (see `HistoryEntry.crossed`).
 * The same object when there is nothing new to mark, so a busy session costs nothing per edit.
 */
export function markCrossed(history: HistoryState): HistoryState {
  const mark = (entries: HistoryEntry[]) =>
    entries.every((entry) => entry.crossed) ? entries : entries.map((entry): HistoryEntry => (entry.crossed ? entry : { ...entry, crossed: true }));
  const past = mark(history.past);
  const future = mark(history.future);
  return past === history.past && future === history.future ? history : { past, future };
}

export function undo(history: HistoryState): {
  history: HistoryState;
  entry: HistoryEntry | null;
} {
  const entry = history.past[history.past.length - 1];
  if (!entry) return { history, entry: null };
  return {
    history: { past: history.past.slice(0, -1), future: [entry, ...history.future] },
    entry,
  };
}

export function redo(history: HistoryState): {
  history: HistoryState;
  entry: HistoryEntry | null;
} {
  const entry = history.future[0];
  if (!entry) return { history, entry: null };
  return {
    history: { past: [...history.past, entry], future: history.future.slice(1) },
    entry,
  };
}

export function canUndo(history: HistoryState): boolean {
  return history.past.length > 0;
}

export function canRedo(history: HistoryState): boolean {
  return history.future.length > 0;
}
