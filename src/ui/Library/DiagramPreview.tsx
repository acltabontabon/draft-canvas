import { useRef, useState, type CSSProperties } from 'react';
import type { LibraryShape } from '../../document/types';
import { DocumentPreview } from './DocumentPreview';
import { useDiagramPreview, useSeen } from './useDiagramPreview';
import './gallery.css';

/**
 * A diagram as it looks, on a tile: drawn by the library worker in the diagram's own style (or this
 * device's), shown as an image so nothing in it can run. Until it is ready, and for a diagram it
 * can't draw, the silhouette stays; the drawing fades in over it once, and not at all with reduced
 * motion.
 */
export function DiagramPreview({ entryId, shape, paper = false }: { entryId?: string; shape: LibraryShape | undefined; paper?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const seen = useSeen(ref);
  const image = useDiagramPreview(entryId, seen);
  const [shown, setShown] = useState<string | null>(null);
  const drawn = image !== null && shown === image.url;
  return (
    <span
      ref={ref}
      className="dc-diagram-preview"
      data-drawn={drawn ? '' : undefined}
      style={drawn && image.background ? ({ '--dc-diagram-canvas': image.background } as CSSProperties) : undefined}
    >
      <DocumentPreview shape={shape} paper={paper} />
      {image && <img className="dc-diagram-preview-image" src={image.url} alt="" decoding="async" draggable={false} onLoad={() => setShown(image.url)} />}
    </span>
  );
}
