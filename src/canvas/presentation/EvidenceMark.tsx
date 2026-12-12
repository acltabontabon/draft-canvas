import { memo, type CSSProperties } from 'react';
import type { Cited } from '../../presentation/evidence';

/**
 * The mark a connector wears while the step that tells it is on screen, when it cites source: a
 * small plate on the line with the two angle brackets code is written between.
 *
 * It is here because a presentation shows a designed flow working, and the one thing the drawing
 * knows beyond its own lines is which of them someone tied to a place in source. The step's words
 * say how ("read in source", "inferred from source"); the mark says where on the picture that is
 * true. One glyph for both, told apart by the words and never by colour.
 *
 * Only on the connector of the step being told, only while a flow is told, and only when the
 * connector has a reference: a diagram with none, and every connector at rest, shows nothing.
 * Canvas-only chrome, drawn from attributes so it needs no stylesheet, and never exported: it
 * takes no pointer and is hidden from a screen reader, which is read the words.
 */
export const EvidenceMark = memo(function EvidenceMark({
  x,
  y,
  cited,
  color,
  canvas,
  wait = 0,
}: {
  /** Where on the connector's own line the mark sits, in the canvas's units. */
  x: number;
  y: number;
  cited: Cited;
  /** The connector's own line colour. */
  color: string;
  /** The canvas's colour: the plate hides the line under it. */
  canvas: string;
  /**
   * How many connectors of the step this one waits for (`waitsOf`): it comes in as its own signal
   * lands, which is that many turns later (`--dc-signal-wait`, `styles/story.css`).
   */
  wait?: number;
}) {
  return (
    <g
      className="dc-edge-evidence"
      data-cited={cited}
      data-wait={wait > 0 ? wait : undefined}
      style={wait > 0 ? ({ ['--dc-signal-wait']: wait } as CSSProperties) : undefined}
      transform={`translate(${x} ${y})`}
      pointerEvents="none"
      aria-hidden="true"
    >
      <rect x={-9} y={-6.5} width={18} height={13} rx={3.5} fill={canvas} stroke={color} strokeWidth={1.3} />
      <path d="M -2.4 -3 L -5.4 0 L -2.4 3 M 2.4 -3 L 5.4 0 L 2.4 3" fill="none" stroke={color} strokeWidth={1.4} strokeLinecap="round" strokeLinejoin="round" />
    </g>
  );
});
