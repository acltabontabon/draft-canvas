/**
 * Starting and steering an outage walk. Every way in — the status bar chip, the palette, a shape's
 * menu — goes through here, so they agree on what a click means: with one shape selected that can
 * be taken down, it is; with one connector selected, that is; otherwise the walk opens and waits for
 * the next shape or connector chosen.
 *
 * A fix is the person answering a question the walk raised by drawing the answer. Each is one
 * existing store action, so it is an ordinary edit: one undo step, and the walk reads the diagram
 * again as soon as it lands. Keeping a question as an open point is `addOpenPoint`, the same way.
 */

import { LIMITS } from '../document/limits';
import { normalizeOpenPointText } from '../document/openPoints';
import type { OpenPoint } from '../document/types';
import { fileOf, useEditorStore } from '../store/editorStore';
import { useUiStore } from '../store/uiStore';
import { mayTakeDown, type OutageElsewhere, type OutageFix, type OutageNote } from '../traffic';

type Editor = ReturnType<typeof useEditorStore.getState>;

/** The one selected shape, when it is something an outage can be read from. */
export function outageCandidate(editor: Pick<Editor, 'selection' | 'document'>): string | null {
  const { nodes, edges } = editor.selection;
  const only = nodes.length === 1 && edges.length === 0 ? nodes[0]! : null;
  return only && mayTakeDown(editor.document.nodes, only) ? only : null;
}

/** The one selected connector, when nothing else is selected with it. */
export function connectorCandidate(editor: Pick<Editor, 'selection'>): string | null {
  const { nodes, edges } = editor.selection;
  return nodes.length === 0 && edges.length === 1 ? edges[0]! : null;
}

export function startOutage(editor: Editor = useEditorStore.getState()): void {
  const candidate = outageCandidate(editor);
  const connector = candidate ? null : connectorCandidate(editor);
  if (candidate) editor.takeDown(candidate);
  else if (connector) editor.cutConnector(connector);
  else editor.startOutage();
}

export function toggleOutage(): void {
  const editor = useEditorStore.getState();
  if (editor.outage.active) editor.endOutage();
  else startOutage(editor);
}

/** What a fix is called on its button. */
export function outageFixLabel(fix: OutageFix): string {
  switch (fix.kind) {
    case 'dead-letter':
      return 'Add a dead-letter queue';
    case 'replay':
      return 'Draw the replay route';
    case 'instances':
      return 'Run two instances';
    case 'holds':
      return 'It holds the work';
    case 'takeover':
      return 'Let it take over';
    case 'failover-path':
      return 'Draw the path to it';
    default: {
      // A fix nobody named here would otherwise be offered under another's words.
      const unnamed: never = fix;
      return unnamed;
    }
  }
}

/** Each fix is one store action, and so one undo step: the walk reads again from what it left. */
export function applyOutageFix(fix: OutageFix, editor: Editor = useEditorStore.getState()): void {
  switch (fix.kind) {
    case 'dead-letter':
      editor.addDeadLetterQueue(fix.queue);
      return;
    case 'replay':
      editor.addReplayRoute(fix.from, fix.to);
      return;
    case 'instances':
      editor.updateNodeById(fix.node, { replicas: 2 }, 'Run two instances');
      return;
    case 'holds':
      editor.updateNodeById(fix.node, { succession: 'holds' }, 'Say it holds the work');
      return;
    case 'takeover':
      editor.letTakeOver(fix.node, fix.holder);
      return;
    case 'failover-path':
      editor.addFailoverPath(fix.from, fix.to, fix.like);
      return;
    default: {
      const unnamed: never = fix;
      return unnamed;
    }
  }
}

/**
 * Whether a question is already kept as an open point on the shape it is about. Compared as the
 * point stores it: an open point's text is trimmed, its blank lines collapsed and cut at its length
 * limit, so a question naming a long or multi-line shape never matched what was kept, and every
 * click kept it again.
 */
export function keptAsOpenPoint(note: OutageNote, openPoints: readonly OpenPoint[] | undefined): boolean {
  if (!note.ask || !note.focus[0]) return false;
  const context = normalizeOpenPointText(note.ask);
  return (openPoints ?? []).some((point) => point.context === context && point.targets.some((target) => target.id === note.focus[0]));
}

/** "Keep as open point": the question, on the shape it is about, once. At the canvas's limit on open
 *  points nothing is added, and the person is told so rather than left clicking a button that does nothing. */
export function keepAsOpenPoint(note: OutageNote, editor: Editor = useEditorStore.getState()): void {
  if (!note.ask || !note.focus[0] || keptAsOpenPoint(note, editor.document.openPoints)) return;
  if (editor.addOpenPoint('awaiting', [{ kind: 'node', id: note.focus[0] }], note.ask)) return;
  // Refused for the limit only when the canvas is full. The store refuses every edit while editing is
  // locked (a read-only copy, the history lens, a flow being traced), where the walk offers no answers
  // (`OutageLayer`); blamed on the limit, a canvas holding a handful of points was called full.
  // Open points are the whole file's, so a room's view holds them all.
  if (editor.document.openPoints.length < LIMITS.maxOpenPoints) return;
  // The same words the open-point popover uses at the limit.
  useUiStore.getState().notify('This canvas is holding as many open points as it can.', 'error');
}

/**
 * Goes to what a walk could not read: a part something down stands with, or is drawn again as, in
 * another view. The landing is the editor's own (`uiStore.pendingFocus`, taken by
 * `usePendingFocus` through the one way to land on an element), so the room change, the camera
 * and Back are what they are for any other jump. A walk is of the view it was opened in and ends
 * with it; the person reads the other view by walking it.
 */
export function goToElsewhere(item: Pick<OutageElsewhere, 'nodes' | 'path'>): void {
  const first = item.nodes[0];
  if (!first) return;
  useUiStore.getState().setPendingFocus({ entryId: '', documentId: fileOf(useEditorStore.getState()).metadata.id, opened: true, elementId: first.id, room: [...item.path], until: Date.now() + 10_000 });
}
