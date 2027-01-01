/**
 * The classification on show over the diagram in the editor (`uiStore.classView`): which dimension it is,
 * what the view on screen declares in it, and what is picked out of its legend.
 *
 * All of it is read from the drawing as it stands. A dimension nothing uses any more is not shown, whatever
 * was asked for, and one that comes back with an undo is; nothing has to be told.
 */
import { dimensionNamed, type Dimension } from '../classifications/names';
import { litFor, readClasses, tagOf, type ClassPick, type ClassTag, type ClassView } from '../classifications/view';
import { canClassify } from '../document/classifications';
import type { DraftDocument, DraftNode } from '../document/types';
import { fileOf, useEditorStore, type EditorStore } from './editorStore';
import { useUiStore, type UiStore } from './uiStore';

type Shown = UiStore['classView'];
type Editor = Pick<EditorStore, 'document' | 'path' | 'outer'>;

/** The dimension on show, while it is this diagram's and something in it is still classified in it. */
export function dimensionShown(state: Editor, shown: Shown): Dimension | undefined {
  return shown && shown.document === state.document.metadata.id ? dimensionNamed(fileOf(state), shown.dimension) : undefined;
}

let last: { document: DraftDocument; dimension: Dimension; view: ClassView } | undefined;

/** Whether nothing a reading is made of differs: a drag gives the view new shapes that say what they did. */
function saysTheSame(a: DraftDocument, b: DraftDocument): boolean {
  if (a === b) return true;
  if (a.edges !== b.edges || a.nodes.length !== b.nodes.length) return false;
  return a.nodes.every((node, index) => {
    const other = b.nodes[index]!;
    return node === other || (node.id === other.id && node.type === other.type && node.classifications === other.classifications);
  });
}

/** What the view on screen declares in the dimension on show: the same object until one of its answers changes. */
export function classesOnScreen(state: Editor, shown: Shown): ClassView | null {
  const dimension = dimensionShown(state, shown);
  if (!dimension) return null;
  const { document } = state;
  if (last && last.dimension === dimension && saysTheSame(last.document, document)) {
    last.document = document;
    return last.view;
  }
  last = { document, dimension, view: readClasses(document, dimension) };
  return last.view;
}

/** The tag `node` wears while a classification is shown. */
export function tagShown(state: Editor, shown: Shown, node: DraftNode): ClassTag | undefined {
  if (!canClassify(node)) return undefined;
  const dimension = dimensionShown(state, shown);
  return dimension && tagOf(state.document.nodes, node, dimension);
}

export function showClasses(dimension: string): void {
  letGoOfPick();
  useUiStore.getState().setClassView({ document: useEditorStore.getState().document.metadata.id, dimension });
}

export function hideClasses(): void {
  letGoOfPick();
  if (useUiStore.getState().classView) useUiStore.getState().setClassView(null);
}

/** What is lit from the legend goes when the legend does: nothing else on screen says why it is. */
function letGoOfPick(): void {
  const { focus, exitFocus } = useEditorStore.getState();
  if (focus.active && focus.declared) exitFocus();
}

/** Lights what `pick` asks for, or nothing for one that asks for nothing. */
export function pickClasses(view: ClassView, pick: ClassPick): void {
  if (pick.values.length === 0 && !pick.between) letGoOfPick();
  else useEditorStore.getState().lightDeclared(pick, litFor(view, pick));
}

/**
 * Keeps what is lit true to the drawing: an edit under it, an undo or a collaborator's change can give
 * another answer (`settleAnswer` does the same for a question asked of one part). A value that is gone
 * from the view is no longer asked for.
 */
export function settlePick(view: ClassView): void {
  const { focus } = useEditorStore.getState();
  if (!focus.active || !focus.declared) return;
  const there = (value: string | null) => (value === null ? view.undeclared.length > 0 : view.rows.some((row) => row.value === value));
  const pick: ClassPick = {
    dimension: view.dimension,
    values: focus.declared.dimension === view.dimension ? focus.declared.values.filter(there) : [],
    between: focus.declared.between && view.crossings.length > 0,
  };
  const lit = litFor(view, pick);
  const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id, index) => id === b[index]);
  if (pick.values.length === focus.declared.values.length && pick.between === focus.declared.between && same(lit.nodeIds, focus.nodeIds) && same(lit.edgeIds, focus.edgeIds)) return;
  pickClasses(view, pick);
}
