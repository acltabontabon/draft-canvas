import { nodeIndex } from '../store/selectors';
import { useEditorStore } from '../store/editorStore';
import { useUiStore } from '../store/uiStore';

/**
 * Puts a boundary round the selected shapes, with its name ready to be typed: as every other shape
 * is made. Without it the first letter of the name was a key, and "Store" added a Service called
 * "tore".
 */
export function groupSelected(): void {
  const before = useEditorStore.getState().document;
  useEditorStore.getState().groupSelection();
  const { document, selection } = useEditorStore.getState();
  const [made, ...others] = selection.nodes;
  if (made && others.length === 0 && document !== before && !nodeIndex(before.nodes).has(made)) useUiStore.getState().requestEdit(made);
}
