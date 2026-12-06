import type { DraftDocument } from '../document/types';
import { isCanvasEmpty } from '../document/operations';

/**
 * Whether Present has anything to show in the room on screen.
 *
 * Presenting starts one of three ways (`EditorScreen`'s `onPresent`): a flow the file holds, a walk
 * along the arrows, or the room shown whole as a scene to talk over. A flow and a walk both need
 * connectors, which need shapes; a scene needs something drawn. So a room with nothing drawn in it
 * has nothing to present, whatever else the file holds elsewhere, and one shape or one sketch is
 * already a scene. Asked of the room, since that is where a presentation opens.
 *
 * The toolbar shows Present only while this holds, and ⌘Enter, the palette and `onPresent` ask the
 * same question, so no way in offers what another refuses. Flows are not presentation: the Flows
 * panel (F, ⌘K) stays reachable either way.
 */
export function presentable(room: Pick<DraftDocument, 'nodes' | 'ink'>): boolean {
  return !isCanvasEmpty(room);
}
