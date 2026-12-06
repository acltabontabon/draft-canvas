import { Background, BackgroundVariant, useViewportStore } from '@xyflow/react';

/**
 * How far the grid is drawn above the canvas's own box, in screen pixels: more than the tallest
 * header (a name wrapped over several lines). The canvas clips what it shows there to the header's
 * real height (`.dc-editor[data-authoring] .dc-canvas .react-flow` in app.css), so this only has to
 * be enough.
 */
const BLEED = 240;

interface CanvasGridProps {
  grid: 'dots' | 'lines';
  color: string;
  /** The paper runs on under the floating header (while drawing): see `.dc-grid-bleed` in app.css. */
  bleed: boolean;
}

/**
 * The canvas's dotted (or lined) paper. While drawing it runs on under the header, as it does under
 * the status corners at the foot: the header's pieces float on the sheet, with no plain band behind
 * them.
 *
 * React Flow sizes its grid to the pane with inline styles and anchors the pattern to the grid's own
 * top edge, so drawing it higher moves every dot up with it. The pattern is offset back by the same
 * distance (in flow units, hence the zoom), and the dots stay exactly where the snap grid is.
 * Its own component because that offset follows the zoom, which the canvas must not re-render for.
 */
export function CanvasGrid({ grid, color, bleed }: CanvasGridProps) {
  const zoom = useViewportStore((state) => (bleed ? state.transform[2] : 1));
  const gap = grid === 'lines' ? 32 : 22;
  // Down by `BLEED` screen pixels is, for a repeating pattern, the same as up by whatever is left of
  // the next whole number of tiles. Said that way round because React Flow writes the offset into the
  // pattern as `-offset`, and a negative one comes out as `--229`, which no browser reads.
  const offsetY = Math.ceil(BLEED / (zoom * gap)) * gap - BLEED / zoom;
  return (
    <Background
      variant={grid === 'lines' ? BackgroundVariant.Lines : BackgroundVariant.Dots}
      gap={gap}
      size={grid === 'lines' ? 1 : 1.4}
      color={color}
      className={bleed ? 'dc-grid-bleed' : undefined}
      offset={bleed ? [0, offsetY] : undefined}
      // React Flow's own grid layer paints an opaque backdrop by
      // default — without this, it silently covers `.dc-canvas`'s own
      // background (and the style's backdrop) with its own dark fill, coincidentally close enough to
      // the app's dark theme that this went unnoticed until now.
      bgColor="transparent"
    />
  );
}
