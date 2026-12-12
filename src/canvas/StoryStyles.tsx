import { storyOn } from '../presentation/scene';
import { useEditorStore } from '../store/editorStore';
import { useUiStore, viewingIn } from '../store/uiStore';
import storyCss from '../styles/story.css?inline';

/**
 * The stylesheet for a story being told, in the page only while one is: the editor's own
 * presentation, or a flow read in the viewer.
 *
 * It varies the step's signal by what its connector is, lets the grid step back and marks what has
 * been told. Those rules reach every shape and connector from the canvas's root, and a browser
 * keeps such rules answered on every change to the canvas for as long as they exist
 * (`BuildUpStyles` is the same lesson, learned the expensive way). Mounted only while a story is
 * told, they are a cost of telling one and of nothing else: `tests/performance.test.ts` keeps
 * their names out of the sheets the editor always has.
 *
 * Not for a collaborator following along while still editing (`storyOn`), who keeps the canvas's
 * plain signal: the canvas under them is being drawn on.
 */
export function StoryStyles() {
  const viewing = useUiStore(viewingIn);
  const on = useEditorStore((state) => storyOn(state, viewing));
  return on ? <style data-dc-story="">{storyCss}</style> : null;
}
