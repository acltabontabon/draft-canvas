import { memo, useLayoutEffect, useMemo, useState } from 'react';
import { pathKey } from '../depth/tree';
import { lensKey, type LensMark } from '../living/lens';
import { drawnEdges, drawnNodes } from '../store/drawn';
import { fileOf, useEditorStore } from '../store/editorStore';
import { lensFor } from '../store/living/lens';
import { useLivingStore } from '../store/livingStore';
import { useUiStore } from '../store/uiStore';
import { ViewportLayer } from './ViewportLayer';

/** What a mark says beside its glyph where what it cites does not match: where it does, it counts the references. */
const SHORT: Readonly<Record<LensMark['reading'], string | undefined>> = {
  matched: undefined,
  differs: 'Reads differently',
  'not-found': 'Not found',
  uncompared: 'Not compared',
  unread: 'Not read yet',
};

/**
 * The Evidence lens over the canvas (`uiStore.sourceLens`): a mark under every shape and on every
 * connector of the view on screen that cites a connected source, saying how it stands in the
 * reading in hand. Canvas chrome: never in the document, never exported, and mounted only while the
 * lens is on, with the stylesheet the lens's bar brings (`ui/Editor/living/`).
 *
 * A mark is about what a drawing cites, which a drag does not change: the lens is worked out once
 * for the file and the records (`lensFor`), and a gesture only moves the marks with their shapes.
 */
export const EvidenceLensLayer = memo(function EvidenceLensLayer() {
  const on = useUiStore((state) => state.sourceLens !== null);
  return on ? <Marks /> : null;
});

function Marks() {
  const at = useUiStore((state) => state.sourceLens?.at);
  const file = useEditorStore(fileOf);
  const path = useEditorStore((state) => state.path);
  // What is inside a collapsed boundary has no place to put a mark; opening it shows them.
  const nodes = useEditorStore(drawnNodes);
  const edges = useEditorStore(drawnEdges);
  const bySource = useLivingStore((state) => state.bySource);
  const held = useLivingStore((state) => state.lens);
  const lens = lensFor(file, bySource, held);
  const room = pathKey(path);
  const marks = useMemo(() => lens.marks.filter((mark) => pathKey(mark.subject.path as string[]) === room), [lens, room]);
  const boxes = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes]);

  // A connector's mark sits at the middle of the route already drawn: read from the mounted path
  // once the marks or the drawing change, never on a pan or a zoom.
  const [middles, setMiddles] = useState<ReadonlyMap<string, { x: number; y: number }>>(new Map());
  useLayoutEffect(() => {
    const next = new Map<string, { x: number; y: number }>();
    for (const mark of marks) {
      if (mark.subject.kind !== 'edge') continue;
      const route = document.querySelector<SVGPathElement>(`.react-flow__edge[data-id="${CSS.escape(mark.subject.id)}"] .dc-edge-hit`);
      if (!route) continue;
      const point = route.getPointAtLength(route.getTotalLength() / 2);
      next.set(mark.subject.id, { x: point.x, y: point.y });
    }
    // The geometry belongs to the mounted SVG; it is unavailable during render.
    // oxlint-disable-next-line react/set-state-in-effect
    setMiddles(next);
  }, [marks, nodes, edges]);

  const toggle = (key: string): void => useUiStore.getState().setSourceLens(at === key ? {} : { at: key });

  return (
    <ViewportLayer>
      <div className="dc-lens-marks">
        {marks.map((mark) => {
          const key = lensKey(mark.subject);
          const box = mark.subject.kind === 'node' ? boxes.get(mark.subject.id) : undefined;
          const middle = mark.subject.kind === 'edge' ? middles.get(mark.subject.id) : undefined;
          if (!box && !middle) return null;
          const transform = box ? `translate(${box.x}px, ${box.y + box.height + 6}px)` : `translate(${middle!.x}px, ${middle!.y + 10}px) translate(-50%, 0)`;
          const references = mark.places.length;
          const short = SHORT[mark.reading];
          const compact = mark.subject.kind === 'edge' && mark.reading === 'matched';
          return (
            <button
              key={key}
              type="button"
              // `nodrag nopan`: a press on a mark is a press on the mark, never the start of a pan.
              className="dc-lens-mark nodrag nopan"
              data-reading={mark.reading}
              data-kind={mark.subject.kind}
              data-compact={compact || undefined}
              data-lens-mark={mark.subject.id}
              aria-pressed={at === key}
              style={{ transform }}
              onClick={() => toggle(key)}
            >
              <span className="dc-sr-only">
                {mark.label || (mark.subject.kind === 'edge' ? 'Connector' : 'Shape')}: {short ? '' : 'Matched, '}
              </span>
              <span className="dc-lens-glyph" aria-hidden="true" />
              {/* A matched connector says so with its glyph alone: its words would sit on its label. */}
              <span className={compact ? 'dc-sr-only' : undefined}>{short ?? `${references} ${references === 1 ? 'reference' : 'references'}`}</span>
              {mark.kept.length > 0 && <span className="dc-lens-kept">kept as drawn</span>}
              {mark.later && <span className="dc-lens-kept">later</span>}
            </button>
          );
        })}
      </div>
    </ViewportLayer>
  );
}
