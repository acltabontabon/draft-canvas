/**
 * The room a Boundary keeps round what it holds, and growing one to keep it.
 *
 * Shared by the agent's layout (`agent/arrange.ts`, `agent/compose.ts`) and by what the editor
 * composes in one gesture (`resilience/plan.ts`): a shape put into a Boundary by either leaves the
 * Boundary the same air round its contents. It lived in `agent/` until the editor needed it too,
 * and one implementation is the rule.
 */
import { updateNode } from './operations';
import type { DraftDocument } from './types';

/** Left, right and bottom breathing room inside a boundary. */
export const BOUNDARY_PAD = 36;

/**
 * Top breathing room inside a boundary. `nodes/describe.ts`'s `group()` draws one header row —
 * marker, title and kind caption — ending at y 27 (the Domain tab and the Deployment rule sit on
 * that line), so this leaves a clear band of air between the header and the first child.
 */
export const BOUNDARY_HEADER = 56;

/**
 * The same, for a generic boundary (`boundaryPreset: 'boundary'`) — no marker and no kind caption
 * in `nodes/describe.ts`'s `BOUNDARY_STYLES`, just the title. Kept as its own named constant rather
 * than reused ad hoc: a boundary that wants a real title with nothing else in its header is a
 * real, nameable shape a future starter can reach for.
 */
export const BOUNDARY_HEADER_TITLE_ONLY = 44;

/** The air a Boundary keeps above its first child: less for one whose header is a title alone. */
export function boundaryHeaderRoom(group: { boundaryPreset?: string }): number {
  return group.boundaryPreset === 'boundary' ? BOUNDARY_HEADER_TITLE_ONLY : BOUNDARY_HEADER;
}

/** Grows every boundary above `id` (never shrinking one) so it holds its contents with its padding. */
export function fitGroups(view: DraftDocument, id: string): DraftDocument {
  let doc = view;
  let current = doc.nodes.find((n) => n.id === id)?.parentId;
  const seen = new Set<string>();
  while (current && !seen.has(current)) {
    seen.add(current);
    const group = doc.nodes.find((n) => n.id === current);
    if (!group) break;
    const inside = doc.nodes.filter((n) => n.parentId === group.id);
    if (inside.length) {
      const pad = BOUNDARY_PAD;
      const header = boundaryHeaderRoom(group);
      const minX = Math.min(group.x, ...inside.map((n) => n.x - pad));
      const minY = Math.min(group.y, ...inside.map((n) => n.y - header));
      const maxX = Math.max(group.x + group.width, ...inside.map((n) => n.x + n.width + pad));
      const maxY = Math.max(group.y + group.height, ...inside.map((n) => n.y + n.height + pad));
      doc = updateNode(doc, group.id, { x: minX, y: minY, width: maxX - minX, height: maxY - minY });
    }
    current = group.parentId;
  }
  return doc;
}
