import { useEditorStore } from '../store/editorStore';
import { useUiStore } from '../store/uiStore';

let said: number | undefined;

/** Says where the Arrow in hand stands, in place of what it said before. It goes once that is no longer so. */
export function sayOfArrow(message: string): void {
  if (said !== undefined) useUiStore.getState().dismiss(said);
  useUiStore.getState().notify(message);
  const id = useUiStore.getState().toasts.at(-1)?.id;
  said = id;
  const from = useUiStore.getState().arrow?.from;
  const stop = useUiStore.subscribe((state) => {
    if (state.arrow && state.arrow.from === from) return;
    stop();
    if (id !== undefined) state.dismiss(id);
  });
}

/**
 * Takes the Arrow in hand and says how it is drawn, since a cursor alone does not. `quietly`: whatever
 * it was taken from is saying it already.
 */
export function takeArrow({ quietly = false }: { quietly?: boolean } = {}): void {
  const ui = useUiStore.getState();
  if (!useEditorStore.getState().document.nodes.some((node) => node.type !== 'group')) {
    ui.notify('An arrow goes from one shape to another. Add a shape first.');
    return;
  }
  ui.setArrow({ from: null });
  if (!quietly) sayOfArrow('Drag from one shape to another. The dots on a shape’s edge do the same, without the tool.');
}
