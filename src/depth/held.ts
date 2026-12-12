import { keepHeld } from '../document/held';
import type { DraftDocument } from '../document/types';
import { mapRooms, viewOf } from './tree';

/**
 * `keepHeld` for a whole file: every room of `after` against the same room of `before`, so a shape
 * position-locked in both stays where and as big as `before` has it, in whichever view it is drawn.
 * `after` itself when no locked shape changed. For a change worked out over the file rather than
 * made in the room on screen: a step taken back while edits are shared, a collaborator's changes
 * undone by the owner.
 */
export function keepHeldEverywhere(before: DraftDocument, after: DraftDocument): DraftDocument {
  if (before === after) return after;
  return mapRooms(after, (graph, path) => {
    const was = viewOf(before, path);
    return was ? keepHeld(was, graph) : graph;
  });
}
