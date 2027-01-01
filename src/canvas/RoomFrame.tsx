import { memo, useMemo } from 'react';
import { ownerAt } from '../depth/tree';
import { displayNameFor } from '../document/factory';
import { boundsOf } from '../document/operations';
import { drawnNodes } from '../store/drawn';
import { fileOf, useEditorStore } from '../store/editorStore';
import { sheetOf } from './roomSheet';

/**
 * The sheet a room is drawn on.
 *
 * Inside a shape, every other signal that you are somewhere else is momentary — the dive settles,
 * the depth map is a small stack in a corner — and the canvas itself looks exactly like the canvas
 * you came from. This is the part that stays: register marks hugging what the room holds, with
 * the name of the shape it belongs to written on the corner, so "I am inside Loan Service" is a
 * fact about the drawing rather than a label somewhere else on screen.
 *
 * Register marks rather than a box, for two reasons. A rectangle around a hundred shapes is a
 * decorative border, and a rectangle is a *drawing* — in the sketch personality a crisp one would
 * be the only crisp thing on the canvas. Corner marks are printer's marks: they say "sheet" at
 * any size, in any personality, and the empty canvas already uses exactly the same four to say
 * exactly the same thing.
 *
 * Derived on every render from what the room holds and never stored, never interactive, never
 * exported as geometry — the same discipline as the alignment guides it is drawn beside.
 */

export const RoomFrame = memo(function RoomFrame() {
  const path = useEditorStore((state) => state.path);
  const nodes = useEditorStore(drawnNodes);
  // Only where there is a room to frame: the top level is the canvas, and an empty room has its
  // own invitation on screen already.
  const inside = path.length > 0 && nodes.length > 0;
  const name = useEditorStore((state) => {
    if (!inside) return null;
    const owner = ownerAt(fileOf(state), state.path);
    return owner ? displayNameFor(owner) : null;
  });

  const rect = useMemo(() => {
    if (!inside) return null;
    const bounds = boundsOf(nodes);
    // The sheet's own arithmetic (`roomSheet.ts`), which where a room lands reads too.
    return bounds ? sheetOf(bounds) : null;
  }, [inside, nodes]);

  if (!rect) return null;

  return (
    <div
      className="dc-room"
      aria-hidden="true"
      style={{ transform: `translate(${rect.x}px, ${rect.y}px)`, width: rect.width, height: rect.height }}
    >
      <span className="dc-room-mark" data-at="nw" />
      <span className="dc-room-mark" data-at="ne" />
      <span className="dc-room-mark" data-at="se" />
      <span className="dc-room-mark" data-at="sw" />
      {name && <span className="dc-room-name">{name}</span>}
    </div>
  );
});
