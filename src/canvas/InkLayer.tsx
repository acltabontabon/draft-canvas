import { memo, useCallback, useEffect, useRef } from 'react';
import { useReactFlowStoreApi } from '@xyflow/react';
import { onCancelGestures } from '../commands/experience';
import { inkOf, inkPaintBounds } from '../document/ink';
import type { DraftInk } from '../document/types';
import { inkPaint } from '../render/ink';
import type { ThemeName } from '../render/theme/tokens';
import { useEditorStore } from '../store/editorStore';
import { useUiStore } from '../store/uiStore';
import { ViewportLayer } from './ViewportLayer';
import { liveInkSurface } from './liveInk';
import { INK_DRAG_THRESHOLD_PX } from './gestureThresholds';
import { withoutContextMenu } from './strayEvents';

/**
 * The room's handwritten sketches, drawn over its shapes and connectors in the viewport (so they pan
 * and zoom with the diagram), from the same paint the exports use (`render/ink.ts`).
 *
 * One SVG for every stroke; each stroke is a memoised group that redraws only when that stroke
 * changes. While nothing is in hand (`selectable`), a stroke can be picked, shift-picked, dragged and
 * deleted like any element; with a tool in hand the layer is inert and the Pencil owns the pointer.
 */
export const InkLayer = memo(function InkLayer({ theme, selectable }: { theme: ThemeName; selectable: boolean }) {
  const ink = useEditorStore((state) => state.document.ink);
  const selection = useUiStore((state) => state.inkSelection);
  const { optionsStore, viewportStore } = useReactFlowStoreApi();
  const layerRef = useRef<SVGSVGElement>(null);
  const selected = selection.length > 0 ? new Set(selection) : null;
  /** Gives up the drag in hand, if there is one. */
  const giveUp = useRef<(() => void) | null>(null);
  // The layer going away, or a tool taken up: nobody let go of anything.
  useEffect(() => () => giveUp.current?.(), [selectable]);
  useEffect(() => onCancelGestures(() => giveUp.current?.()), []);

  const registerLive = useCallback((path: SVGPathElement | null) => {
    liveInkSurface.path = path;
  }, []);

  useMarqueeSelection(selectable);

  const onStrokeDown = useCallback(
    (event: React.PointerEvent<SVGPathElement>, stroke: DraftInk) => {
      if (event.button !== 0) return;
      event.stopPropagation();
      const ui = useUiStore.getState();
      const editor = useEditorStore.getState();
      const already = ui.inkSelection.includes(stroke.id);
      let ids: readonly string[];
      if (event.shiftKey || event.metaKey || event.ctrlKey) {
        ids = already ? ui.inkSelection.filter((id) => id !== stroke.id) : [...ui.inkSelection, stroke.id];
      } else ids = already ? ui.inkSelection : [stroke.id];
      editor.setSelection({ nodes: [], edges: [] });
      ui.setInkSelection(ids);
      if (!ids.includes(stroke.id)) return;

      // Drag the chosen strokes. Shown by moving their groups directly; the document is written
      // once, on release, as one undo step.
      const layer = layerRef.current;
      const startX = event.clientX;
      const startY = event.clientY;
      const zoom = viewportStore.getState().transform[2];
      const moving = new Map<SVGGElement, DraftInk>();
      const byId = new Map(inkOf(editor.document).map((s) => [s.id, s]));
      for (const id of ids) {
        const el = layer?.querySelector<SVGGElement>(`g[data-ink-id="${CSS.escape(id)}"]`);
        const s = byId.get(id);
        if (el && s) moving.set(el, s);
      }
      const { pointerId, pointerType } = event;
      let dragging = false;
      let dx = 0;
      let dy = 0;
      const onMove = (move: PointerEvent) => {
        // Its release never reached the page (let go over another window): the sketch went on
        // following a mouse with no button down.
        if (pointerType === 'mouse' && move.pointerType === 'mouse' && move.buttons === 0) return cancel();
        if (move.pointerId !== pointerId) return;
        const sx = move.clientX - startX;
        const sy = move.clientY - startY;
        if (!dragging && Math.hypot(sx, sy) < INK_DRAG_THRESHOLD_PX) return;
        // As every other drag says it is under way: the keyboard waits, and so does anybody else's change.
        if (!dragging) useUiStore.getState().setInteractionActive(true);
        dragging = true;
        dx = sx / zoom;
        dy = sy / zoom;
        for (const [el, s] of moving) el.setAttribute('transform', `translate(${s.x + dx} ${s.y + dy})`);
      };
      const stop = () => {
        giveUp.current = null;
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
        window.removeEventListener('mousedown', onOtherButton, true);
        window.removeEventListener('blur', cancel);
        window.removeEventListener('keydown', onKey, true);
        if (dragging) useUiStore.getState().setInteractionActive(false);
      };
      // Put back where the strokes were: the drag was only ever shown, never written.
      const cancel = () => {
        stop();
        for (const [el, s] of moving) el.setAttribute('transform', `translate(${s.x} ${s.y})`);
      };
      const onUp = (up: PointerEvent) => {
        if (up.pointerId !== pointerId) return;
        stop();
        if (!dragging) return;
        useEditorStore.getState().moveInk([...moving.values()].map((s) => s.id), dx, dy);
      };
      // The browser took the pointer (a system gesture) or Escape was pressed: the person did not
      // choose where the sketch lands, so it stays where it was rather than commit a half drag.
      const onCancel = (lost: PointerEvent) => {
        if (lost.pointerId === pointerId) cancel();
      };
      const onOtherButton = (press: MouseEvent) => {
        if (press.button === 0 || !dragging) return;
        press.preventDefault();
        press.stopPropagation();
        withoutContextMenu();
        cancel();
      };
      const onKey = (key: KeyboardEvent) => {
        if (key.key !== 'Escape' || !dragging) return;
        key.preventDefault();
        key.stopPropagation();
        cancel();
      };
      giveUp.current?.();
      giveUp.current = cancel;
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
      window.addEventListener('mousedown', onOtherButton, true);
      window.addEventListener('blur', cancel);
      window.addEventListener('keydown', onKey, true);
    },
    [viewportStore],
  );

  const onStrokeContextMenu = useCallback((event: React.MouseEvent<SVGPathElement>, stroke: DraftInk) => {
    event.preventDefault();
    event.stopPropagation();
    const ui = useUiStore.getState();
    if (!ui.inkSelection.includes(stroke.id)) {
      useEditorStore.getState().setSelection({ nodes: [], edges: [] });
      ui.setInkSelection([stroke.id]);
    }
    const [tx, ty, zoom] = viewportStore.getState().transform;
    const root = optionsStore.getState().domNode?.getBoundingClientRect();
    const flowPosition = { x: (event.clientX - (root?.left ?? 0) - tx) / zoom, y: (event.clientY - (root?.top ?? 0) - ty) / zoom };
    ui.setContextMenu({ target: { kind: 'ink' }, screenPosition: { x: event.clientX, y: event.clientY }, flowPosition });
  }, [optionsStore, viewportStore]);

  const strokes = ink ?? [];
  return (
    <ViewportLayer>
      <svg ref={layerRef} className="dc-ink-layer" data-selectable={selectable ? 'true' : undefined} aria-hidden="true" overflow="visible" width="1" height="1">
        {strokes.map((stroke) => (
          <InkStroke
            key={stroke.id}
            stroke={stroke}
            theme={theme}
            selected={selected?.has(stroke.id) ?? false}
            selectable={selectable}
            onDown={onStrokeDown}
            onContextMenu={onStrokeContextMenu}
          />
        ))}
        <path ref={registerLive} className="dc-ink-live" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </ViewportLayer>
  );
});

const InkStroke = memo(function InkStroke({
  stroke,
  theme,
  selected,
  selectable,
  onDown,
  onContextMenu,
}: {
  stroke: DraftInk;
  theme: ThemeName;
  selected: boolean;
  selectable: boolean;
  onDown?: (event: React.PointerEvent<SVGPathElement>, stroke: DraftInk) => void;
  onContextMenu?: (event: React.MouseEvent<SVGPathElement>, stroke: DraftInk) => void;
}) {
  const paint = inkPaint(stroke, theme);
  const filled = paint.mode === 'fill';
  // A highlighter is picked by its middle, not its full width: it lies over shapes, and a click on
  // a shape beneath its edge is meant for the shape.
  const hitWidth = stroke.tool === 'highlighter' ? 8 : Math.max(stroke.size, 1) + 10;
  return (
    <g data-ink-id={stroke.id} data-selected={selected ? 'true' : undefined} transform={`translate(${stroke.x} ${stroke.y})`}>
      {selected && (
        <path
          className="dc-ink-halo"
          d={paint.d}
          fill="none"
          strokeWidth={(filled ? 0 : paint.width) + 7}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
      <path
        className="dc-ink-stroke"
        d={paint.d}
        fill={filled ? paint.color : 'none'}
        stroke={filled ? 'none' : paint.color}
        strokeWidth={filled ? undefined : paint.width}
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity={paint.opacity < 1 ? paint.opacity : undefined}
        style={paint.blend ? { mixBlendMode: paint.blend } : undefined}
      />
      {selectable && onDown && (
        <path
          className="dc-ink-hit nopan nodrag"
          d={paint.d}
          fill="none"
          stroke="transparent"
          strokeWidth={hitWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
          onPointerDown={(event) => onDown(event, stroke)}
          onContextMenu={onContextMenu ? (event) => onContextMenu(event, stroke) : undefined}
        />
      )}
    </g>
  );
});

/**
 * A marquee drawn on the canvas also picks the strokes wholly inside it, alongside whatever shapes
 * it picks — React Flow's marquee only knows its own nodes, so this watches its rectangle.
 */
function useMarqueeSelection(enabled: boolean): void {
  const { optionsStore, viewportStore, selectionStore } = useReactFlowStoreApi();
  useEffect(() => {
    if (!enabled) return;
    let last: { x: number; y: number; width: number; height: number } | null = null;
    let transform = viewportStore.getState().transform;
    let pending: number | undefined;
    // React Flow keeps the rectangle, whether it is live and the camera in three stores, so the
    // rectangle is read on a change to either of the first two.
    const settle = () => {
      const rect = selectionStore.getState().userSelectionRect;
      if (rect && optionsStore.getState().userSelectionActive) {
        last = { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
        transform = viewportStore.getState().transform;
        return;
      }
      // A release clears the live flag first and the rectangle after it: wait for the rectangle.
      if (rect) return;
      if (!last) return;
      const box = last;
      last = null;
      const [tx, ty, zoom] = transform;
      const flow = { x: (box.x - tx) / zoom, y: (box.y - ty) / zoom, width: box.width / zoom, height: box.height / zoom };
      if (flow.width < 2 && flow.height < 2) return;
      const inside = inkOf(useEditorStore.getState().document)
        .filter((stroke) => {
          const b = inkPaintBounds(stroke);
          return b.x >= flow.x && b.y >= flow.y && b.x + b.width <= flow.x + flow.width && b.y + b.height <= flow.y + flow.height;
        })
        .map((stroke) => stroke.id);
      if (inside.length === 0) return;
      // After React Flow has finished settling its own selection from the same marquee.
      pending = window.setTimeout(() => useUiStore.getState().setInkSelection(inside), 0);
    };
    const offRect = selectionStore.subscribe(settle);
    const offActive = optionsStore.subscribe((state, previous) => {
      if (state.userSelectionActive !== previous.userSelectionActive) settle();
    });
    return () => {
      offRect();
      offActive();
      // A marquee released as the canvas goes away must not pick strokes in whatever replaced it.
      window.clearTimeout(pending);
    };
  }, [enabled, optionsStore, viewportStore, selectionStore]);
}
