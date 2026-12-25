import { displayNameFor } from '../document/factory';
import type { DraftDocument } from '../document/types';
import { callersOf, canStandIn, planStandIn, refused, standInChoices, type StandInAs, type StandInPlacement, type StandInReplication } from '../resilience/plan';
import { isInteracting, useEditorStore } from '../store/editorStore';
import { editingLockedIn, useUiStore, type ComposePreview } from '../store/uiStore';

/**
 * Every way into adding a replica, a standby or a peer: the shape's tile, its menu, `⌘K`.
 *
 * Each opens a preview and changes nothing (`uiStore.composePreview`): what would be added is shown
 * where it would go, with the few choices that matter for that action beside it (`ComposeBar`).
 * Every choice works the plan out again with the one planner (`resilience/plan.ts`), which an agent's
 * request runs too. Applying is one store action and one undo step (`editorStore.commitCompose`).
 */

const BY_HAND = 'at';

/** What an action draws of copying before anyone chooses: a copy is copied to, a standby of something that keeps state too, with the mode unsaid. */
function usualReplication(doc: DraftDocument, of: readonly string[], as: StandInAs): StandInReplication {
  if (as === 'peer') return 'none';
  const keeps = of.some((id) => {
    const node = doc.nodes.find((entry) => entry.id === id);
    return node?.type === 'database' || node?.type === 'queue';
  });
  return keeps ? 'unsaid' : 'none';
}

function placementOf(preview: Pick<ComposePreview, 'choices' | 'choice'>, at?: { x: number; y: number }): StandInPlacement | null {
  if (preview.choice === BY_HAND) return at ? { kind: 'at', ...at } : null;
  return preview.choices.find((choice) => choice.key === preview.choice)?.where ?? null;
}

/** The plan for what the preview says, worked out again from the room it was opened on. */
function planned(preview: ComposePreview, at?: { x: number; y: number }): ComposePreview {
  const where = placementOf(preview, at);
  // By hand, and no point chosen yet: nothing is shown until there is somewhere to show it.
  if (!where) return { ...preview, view: null, refused: undefined, nodes: [] };
  const plan = planStandIn(preview.base, {
    of: preview.of,
    as: preview.as,
    where,
    canTakeOver: preview.canTakeOver,
    replication: preview.replication,
    ...(preview.paths ? { pathsFrom: preview.callers } : {}),
  });
  if (refused(plan)) return { ...preview, view: null, refused: plan.why, nodes: [] };
  return { ...preview, view: plan.document, refused: undefined, nodes: plan.nodes };
}

/** Whether a stand-in of this sort can be composed for what is named. */
export function canComposeFor(doc: DraftDocument, ids: readonly string[], as: StandInAs): boolean {
  if (ids.length === 0) return false;
  return ids.every((id) => {
    const node = doc.nodes.find((entry) => entry.id === id);
    return !!node && canStandIn(node, as);
  });
}

/**
 * Opens the preview for a replica, a standby or a peer of `ids`, at the place the drawing suggests
 * first. `false` when nothing named can have one, or the diagram takes no edits.
 */
export function beginStandIn(ids: readonly string[], as: StandInAs): boolean {
  const editor = useEditorStore.getState();
  const ui = useUiStore.getState();
  if (editingLockedIn(ui) || isInteracting() || !canComposeFor(editor.document, ids, as)) return false;
  const choices = standInChoices(editor.document, ids);
  if (choices.length === 0) return false;
  let preview = planned({
    path: editor.path,
    base: editor.document,
    of: ids,
    as,
    choices,
    choice: choices[0]!.key,
    canTakeOver: false,
    replication: usualReplication(editor.document, ids, as),
    callers: callersOf(editor.document, ids).map((caller) => caller.id),
    paths: false,
    view: null,
    nodes: [],
  });
  // The first place offered has no room: the next that does is shown instead, so the preview
  // opens on something that can be applied.
  for (const choice of choices.slice(1)) {
    if (preview.view) break;
    preview = planned({ ...preview, choice: choice.key });
  }
  // The shape's popover would sit over what is being shown: the selection is put back on Cancel.
  editor.setSelection({ nodes: [], edges: [] });
  ui.emptyHands();
  ui.setComposePreview(preview);
  return true;
}

/** Leaves the preview with nothing changed, and the shapes it was for selected again. */
export function cancelStandIn(): void {
  const ui = useUiStore.getState();
  const preview = ui.composePreview;
  if (!preview) return;
  ui.setComposePreview(null);
  const editor = useEditorStore.getState();
  if (editor.document === preview.base && editor.selection.nodes.length === 0 && editor.selection.edges.length === 0) editor.setSelection({ nodes: [...preview.of], edges: [] });
}

/** Changes one of the preview's choices and works the plan out again. */
export function recompose(patch: Partial<Pick<ComposePreview, 'choice' | 'canTakeOver' | 'replication' | 'paths'>>): void {
  const ui = useUiStore.getState();
  const preview = ui.composePreview;
  if (!preview) return;
  ui.setComposePreview(planned({ ...preview, ...patch }));
}

/** Whether the preview is waiting for a click to say where it goes. */
export function composingByHand(preview: ComposePreview | null): boolean {
  return preview !== null && preview.choice === BY_HAND;
}

export const BY_HAND_CHOICE = BY_HAND;

/** A click on the canvas while placing by hand: the plan with what is composed centred there. `true` when it was taken. */
export function placeComposing(point: { x: number; y: number }): boolean {
  const ui = useUiStore.getState();
  const preview = ui.composePreview;
  if (!composingByHand(preview)) return false;
  ui.setComposePreview(planned(preview!, { x: Math.round(point.x), y: Math.round(point.y) }));
  return true;
}

/** Applies the preview: one undo step, with what it added selected. */
export function applyStandIn(): boolean {
  const ui = useUiStore.getState();
  const editor = useEditorStore.getState();
  const preview = ui.composePreview;
  if (!preview?.view) return false;
  if (isInteracting()) {
    ui.notify('Finish what you are dragging first, then add it.');
    return false;
  }
  const applied = editor.commitCompose(preview);
  ui.setComposePreview(null);
  if (!applied) ui.notify('The diagram changed. Choose it again.');
  return applied;
}

/** What the preview is called: "Add standby for Orders DB". */
export function composeTitle(preview: Pick<ComposePreview, 'as' | 'of' | 'base'>): string {
  const action = preview.as === 'replica' ? 'Add replica' : preview.as === 'standby' ? 'Add standby' : 'Add peer';
  const first = preview.base.nodes.find((node) => node.id === preview.of[0]);
  const name = first ? displayNameFor(first) : '';
  if (preview.of.length > 1) return `${action} for ${preview.of.length} shapes`;
  return name ? `${action} for ${name}` : action;
}
