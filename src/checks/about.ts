/**
 * How a finding names the parts it is about.
 *
 * A finding points at shapes, because a person goes to one. A part drawn in more than one view is
 * not one shape, so it is pointed at by the drawing that stands for it (`shapeOf`), and the finding
 * is told what it is really about (`identity`): which drawing stands for a part changes when
 * drawings are added and deleted, and the finding must stay the same finding.
 */

import { shapeOf, type ArchModel } from '../model/model';
import type { FindingInput } from './finding';

/**
 * `subjects`, and `identity` where it is needed, for a finding about `things` (part or boundary
 * ids, as the model names them) and `others` (connector ids, or anything else that is a shape's own
 * id). No `identity` when every part is drawn once: the finding's id is then what it always was.
 */
export function about(model: ArchModel, things: readonly string[], others: readonly string[] = []): Pick<FindingInput, 'subjects' | 'identity'> {
  let shared = false;
  const shapes = things.map((id) => {
    const part = model.entities.get(id);
    if (!part) return id;
    if (part.same !== undefined) shared = true;
    return shapeOf(part);
  });
  return { subjects: [...shapes, ...others], ...(shared ? { identity: [...things, ...others] } : {}) };
}

/** How many views `rooms` are, each counted once. */
export function viewCount(rooms: Iterable<readonly string[]>): number {
  const seen = new Set<string>();
  for (const room of rooms) seen.add(room.join('\u0000'));
  return seen.size;
}
