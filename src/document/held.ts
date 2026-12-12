import type { DraftNode } from './types';

/**
 * Position locks (`DraftNode.held`): the shapes a person locked where they put them.
 *
 * One rule, kept in two places. The operations that move or resize a shape (`operations.ts`'s
 * `moveNodes`, `updateNode`, `matchNodeSizes`, and `makeRoom.ts`) leave a locked one alone, so a
 * command built on them works around the lock rather than against it. And `keepHeld` is the same
 * rule stated once over a whole edit: whatever changed a room, a shape locked before and after it
 * sits exactly where it sat. The editor store runs every edit through it (`apply`), and so does an
 * agent's update (`agent/patch.ts`), so a path nobody thought of still cannot move a locked shape.
 *
 * What the layout reads is wider (`fixedIds`): a locked boundary keeps everything inside it where it
 * is, and a locked shape inside a boundary keeps that whole boundary as it is. Everything else is
 * free to be laid out around them.
 */

/** Whether the person locked this shape where it is. */
export function isHeld(node: Pick<DraftNode, 'held'> | undefined): boolean {
  return node?.held === true;
}

/**
 * What a lock keeps of a shape's box. A sequence is the size of what it says (`fitSequences`): its
 * place is kept, and it still grows to hold a message typed into it.
 */
function boxKept(node: DraftNode, was: DraftNode): boolean {
  if (node.x !== was.x || node.y !== was.y) return false;
  return node.type === 'sequence' || (node.width === was.width && node.height === was.height);
}

/**
 * `after` with every shape that is locked in both `before` and `after` put back where, and as big
 * as, `before` has it. The same object when nothing locked changed, which is every edit to a diagram
 * with no lock in it and nearly every edit to one with. A shape unlocked by the edit, or locked by
 * it, is the edit's to place: only a lock that stood before and still stands is kept.
 */
export function keepHeld<T extends { nodes: readonly DraftNode[] }>(before: { nodes: readonly DraftNode[] }, after: T): T {
  if (before.nodes === after.nodes) return after;
  let was: Map<string, DraftNode> | undefined;
  let nodes: DraftNode[] | undefined;
  for (let i = 0; i < after.nodes.length; i += 1) {
    const node = after.nodes[i]!;
    if (node.held !== true) continue;
    // The same place in the list, nearly always: an edit rarely reorders shapes.
    let old: DraftNode | undefined = before.nodes[i];
    if (old?.id !== node.id) {
      was ??= new Map(before.nodes.map((candidate) => [candidate.id, candidate]));
      old = was.get(node.id);
    }
    if (!old || old === node || old.held !== true || boxKept(node, old)) continue;
    nodes ??= [...after.nodes];
    nodes[i] = node.type === 'sequence' ? { ...node, x: old.x, y: old.y } : { ...node, x: old.x, y: old.y, width: old.width, height: old.height };
  }
  return nodes ? { ...after, nodes } : after;
}

/** Every shape Arrange and Tidy up must leave exactly where it is. Empty when nothing is held. */
export function fixedIds(nodes: readonly DraftNode[]): Set<string> {
  const fixed = new Set<string>();
  if (!nodes.some((node) => node.held)) return fixed;
  const byId = new Map(nodes.map((node) => [node.id, node]));
  /** The outermost boundary a shape sits in, or the shape itself when it is in none. */
  const rootOf = (node: DraftNode): DraftNode => {
    const seen = new Set<string>();
    let at = node;
    while (at.parentId && !seen.has(at.id)) {
      seen.add(at.id);
      const parent = byId.get(at.parentId);
      if (!parent) break;
      at = parent;
    }
    return at;
  };
  // A held shape inside a boundary holds the whole of its outermost boundary: a boundary that had to
  // stay under one shape while the rest of what it holds was laid out elsewhere would stretch across
  // the diagram to keep them. A held boundary holds what is inside it for the same reason.
  const roots = new Set<string>();
  for (const node of nodes) if (node.held) roots.add(rootOf(node).id);
  for (const node of nodes) if (roots.has(rootOf(node).id)) fixed.add(node.id);
  return fixed;
}

/** How many shapes the person locked (not everything that stays put because of them). */
export function heldCount(nodes: readonly DraftNode[]): number {
  let count = 0;
  for (const node of nodes) if (node.held) count += 1;
  return count;
}
