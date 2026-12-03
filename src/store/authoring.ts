import { useEditorStore, type EditorStore } from './editorStore';
import { useUiStore, viewingIn, type UiStore } from './uiStore';

/**
 * Whether the diagram is being drawn right now: the editor is on screen and nothing is being
 * presented. The one answer for everything that exists only to author (handles, drags, inline
 * naming, the menus and keys that change the diagram, the hints that offer to).
 *
 * It is two separate facts, kept separate on purpose:
 *
 * - `viewingIn(uiStore)`: the editor, or the read-only viewer around the same canvas.
 * - `editorStore.mode`: whether a presentation is running.
 *
 * Being in the viewer is not presenting, and presenting is not viewing. Code that cares whether a
 * presentation is running (the presenter's controls, what collaborators are told, what an agent is
 * told) keeps asking `mode`. Code that only needs to know that nobody is drawing asks this, and
 * never `mode`: asked of `mode`, the viewer would have to pretend to present to be left alone.
 *
 * It says nothing about whether an edit would be accepted. That is `editingLockedIn`, which also
 * covers a flow being traced and the history lens, and which the store asks at every write.
 */
export function authoringIn(editor: Pick<EditorStore, 'mode'>, ui: Pick<UiStore, 'readOnly' | 'viewerFor'>): boolean {
  return editor.mode === 'edit' && !viewingIn(ui);
}

/** `authoringIn`, read now. For handlers and commands; components subscribe with `useAuthoring`. */
export function authoringNow(): boolean {
  return authoringIn(useEditorStore.getState(), useUiStore.getState());
}

/** `authoringIn`, subscribed: two booleans, so a component re-renders only when the answer changes. */
export function useAuthoring(): boolean {
  const editing = useEditorStore((state) => state.mode === 'edit');
  const editor = useUiStore((state) => !viewingIn(state));
  return editing && editor;
}
