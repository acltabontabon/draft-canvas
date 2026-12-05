import type { NodeChange } from '@xyflow/react';
import type { DraftNode } from '../document/types';
import type { DraftRfNode } from './projection';

/**
 * Where a drag's own frames have put each shape it moves, kept as the frames arrive.
 *
 * React Flow streams a drag as position changes, and the canvas hands each one to React as a state
 * update. What React Flow then reports as its nodes (`getNodes`) is the last frame React has
 * *rendered*, which is behind the pointer whenever frames are slow, and whenever a release follows
 * a move inside one frame. A drop that read it wrote the shape where an earlier frame had it (where
 * the drag began, when none had rendered yet) while the canvas went on to show the shape where the
 * pointer left it, until the next change to the diagram put it back. Found in WebKit under load,
 * where a shape dragged 380 px was written anywhere from 30 px short to not moved at all.
 *
 * So the drop reads this: the positions the frames themselves asked for, with no render in between.
 */
export type Streamed = Map<string, { x: number; y: number }>;

/**
 * Takes one frame's changes into `streamed`: each moving shape's own position, and with a dragged
 * boundary everything it carries, moved by as much as the boundary has moved from where the diagram
 * has it (the same sum `sweepDescendants` draws them by).
 *
 * `changes` are the frame's changes after snapping, the ones the canvas applies. Only a frame of
 * the drag itself counts (`dragging: true`). React Flow's last change of a gesture says the drag is
 * over and repeats where the pointer was, which is never snapped: taking it wrote a shape a few
 * units off the guide it had been let go on.
 */
export function streamPositions(
  streamed: Streamed,
  changes: readonly NodeChange<DraftRfNode>[],
  moving: ReadonlySet<string>,
  swept: ReadonlyMap<string, readonly string[]>,
  committed: (id: string) => Pick<DraftNode, 'x' | 'y'> | undefined,
): void {
  let moved = false;
  for (const change of changes) {
    if (change.type !== 'position' || change.dragging !== true || !change.position || !moving.has(change.id)) continue;
    streamed.set(change.id, { x: change.position.x, y: change.position.y });
    moved = true;
  }
  if (!moved) return;
  // Read by the drop, not only drawn: a dragged boundary's descendants are among the shapes the
  // gesture moves (`Canvas`'s drag start adds them), so `droppedPositions` writes them from here.
  // Left to where they were drawn, they lagged behind the boundary that carried them.
  for (const [groupId, carried] of swept) {
    const live = streamed.get(groupId);
    const home = committed(groupId);
    if (!live || !home) continue;
    const dx = live.x - home.x;
    const dy = live.y - home.y;
    for (const id of carried) {
      const at = committed(id);
      if (at) streamed.set(id, { x: at.x + dx, y: at.y + dy });
    }
  }
}

/**
 * Where a drop leaves each shape the gesture moved: where its frames last put it, or, for one no
 * frame ever moved, where it is drawn.
 */
export function droppedPositions(
  rendered: readonly Pick<DraftRfNode, 'id' | 'position'>[],
  moving: ReadonlySet<string>,
  streamed: Streamed,
): Map<string, { x: number; y: number }> {
  const positions = new Map<string, { x: number; y: number }>();
  for (const node of rendered) {
    if (!moving.has(node.id)) continue;
    const at = streamed.get(node.id) ?? node.position;
    positions.set(node.id, { x: at.x, y: at.y });
  }
  return positions;
}
