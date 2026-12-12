import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { useOptionsStore, useReactFlowStoreApi } from '@xyflow/react';

export interface OverlayPoint {
  x: number;
  y: number;
}

export interface OverlaySize {
  width: number;
  height: number;
}

export interface OverlayFrame {
  /** A flow point → the page (client) point it's drawn at right now. */
  flowToScreenPosition: (point: OverlayPoint) => OverlayPoint;
  /** A page (client) point → a position inside the overlay the popover is portaled into. */
  screenToOverlay: (point: OverlayPoint) => OverlayPoint;
  /** The popover's own rendered size, in whole pixels (0×0 until first laid out). With a `content`
   *  element given, its natural size: as tall as its content, never the height a placement capped it to. */
  size: OverlaySize;
  /** The companion beside it, when one is open: its natural size, and the top of the row it belongs
   *  to, measured from the panel's top. */
  companion: (OverlaySize & { top: number; rowHeight: number }) | null;
  /** The overlay's own page rect — the canvas a popover has to fit inside. */
  root: DOMRect;
}

export interface OverlayPlacement<P extends string> {
  transform: string;
  placement: P;
  /** The element it belongs to is entirely outside the canvas: the panel is kept in place but not
   *  shown, since clamped to the edge it would point at nothing. */
  hidden?: boolean;
  /** CSS custom properties for anything inside the panel that follows the anchor too (a leader
   *  line) — written alongside `transform`, so it tracks pan and zoom without a render either. */
  vars?: Record<string, string>;
  /** `data-*` attributes for the panel, written alongside (undefined removes one). */
  data?: Record<string, string | undefined>;
  /** Take the body (`[data-overlay-body]`) out of reach of the keyboard and assistive tech — for a
   *  panel retracted to its header while a drag has the canvas. */
  inert?: boolean;
  /** Place once more on the next frame, with no event to prompt it: a fallback asking to confirm. */
  again?: boolean;
}

export interface OverlayOptions {
  /** Skip placing entirely — for a panel mid-gesture. The render that unfreezes it places it again. */
  frozen?: boolean;
  /** The element holding the panel's content, inside whatever scrolls: what its natural size is read from. */
  contentRef?: RefObject<HTMLElement | null>;
  /** The companion panel beside it, and the row inside the panel it belongs to (`[data-companion-row]`). */
  companionRef?: RefObject<HTMLElement | null>;
  /** Other things that move the panel without a render here: each is subscribed, and re-places it. */
  sources?: readonly ((notify: () => void) => () => void)[];
}

/**
 * Positions a canvas popover in screen space — portaled into React Flow's root, above every node
 * and outside the zoom, so it keeps its real size at every zoom level.
 *
 * Placement is written straight to the panel's `style.transform` (and `data-placement`) rather
 * than rendered: `place` runs after every render (the anchor moved, content changed), whenever the
 * viewport pans or zooms (a store subscription — no React render at all), and whenever the panel's
 * own size changes (a `ResizeObserver`, so no layout read per frame). Only a change of *side*
 * reaches React state, for the few things inside the panel that open away from the anchor.
 *
 * `place` returns null when there's nothing to anchor to; the panel is then left where it was.
 */
export function useOverlayPosition<P extends string>(
  panelRef: RefObject<HTMLElement | null>,
  initial: P,
  place: (frame: OverlayFrame, current: P) => OverlayPlacement<P> | null,
  /** Skip placing entirely (a boolean, for a panel hidden while its element is mid-gesture), or options. */
  options: boolean | OverlayOptions = false,
): { target: HTMLDivElement | null; placement: P; place: () => void } {
  const { frozen = false, contentRef, companionRef, sources } = typeof options === 'boolean' ? { frozen: options } : options;
  const target = useOptionsStore((state) => state.domNode);
  const { optionsStore, viewportStore } = useReactFlowStoreApi();
  const [placement, setPlacement] = useState<P>(initial);
  const placementRef = useRef(placement);
  const placeRef = useRef(place);
  const sizeRef = useRef<OverlaySize>({ width: 0, height: 0 });
  const applyRef = useRef<() => void>(() => {});
  const rootRef = useRef<{ node: HTMLElement; rect: DOMRect } | null>(null);
  const observerRef = useRef<{ panel: HTMLElement; content: HTMLElement | null; companion: HTMLElement | null; observer: ResizeObserver } | null>(null);
  const companionSizeRef = useRef<(OverlaySize & { top: number; rowHeight: number }) | null>(null);
  const againRef = useRef<number | undefined>(undefined);

  useLayoutEffect(() => {
    placeRef.current = place;
    // The panel element only exists once the caller renders it, and can be swapped — (re)observe
    // whichever one is current. Content size re-places it: a section opening, a longer label.
    const current = panelRef.current;
    const content = contentRef?.current ?? null;
    const companion = companionRef?.current ?? null;
    if (observerRef.current?.panel !== current || observerRef.current.content !== content || observerRef.current.companion !== companion) {
      observerRef.current?.observer.disconnect();
      observerRef.current = null;
      sizeRef.current = { width: 0, height: 0 };
      companionSizeRef.current = null;
      if (current && typeof ResizeObserver !== 'undefined') {
        // Read only when something actually changed size: a section opening, a longer label. The
        // natural height is the panel's, less what its scroller shows, plus all its scroller holds —
        // so a body a placement capped still reports what it would take to show it whole, and the
        // next placement can't undo the last one by measuring its effect.
        const observer = new ResizeObserver(() => {
          const next = measure(current, content);
          const nextCompanion = measureCompanion(current, companion);
          const same = next.width === sizeRef.current.width && next.height === sizeRef.current.height &&
            sameCompanion(nextCompanion, companionSizeRef.current);
          if (same) return;
          sizeRef.current = next;
          companionSizeRef.current = nextCompanion;
          applyRef.current();
        });
        observer.observe(current);
        if (content) observer.observe(content);
        if (companion) {
          observer.observe(companion);
          const inner = companion.firstElementChild;
          if (inner) observer.observe(inner);
        }
        observerRef.current = { panel: current, content, companion, observer };
      }
    }
    // The companion opening or switching rows is a render: its row may have moved.
    if (companion) companionSizeRef.current = measureCompanion(current, companion);
    applyRef.current = () => {
      const panel = panelRef.current;
      const root = optionsStore.getState().domNode;
      if (!panel || !root || frozen) return;
      if (sizeRef.current.width === 0) sizeRef.current = measure(panel, contentRef?.current ?? null);
      // Selection changes mutate many canvas elements. Reading layout here forced the browser to
      // restyle them synchronously on every click. The canvas observer keeps its bounds current;
      // pan/zoom only changes the transform, so conversion needs no further DOM reads.
      if (rootRef.current?.node !== root) rootRef.current = { node: root, rect: root.getBoundingClientRect() };
      const rootRect = rootRef.current.rect;
      const [panX, panY, zoom] = viewportStore.getState().transform;
      const result = placeRef.current(
        {
          flowToScreenPosition: (point) => ({ x: point.x * zoom + panX + rootRect.left, y: point.y * zoom + panY + rootRect.top }),
          screenToOverlay: (point) => ({ x: point.x - rootRect.left, y: point.y - rootRect.top }),
          size: sizeRef.current,
          companion: companionSizeRef.current,
          root: rootRect,
        },
        placementRef.current,
      );
      if (!result) return;
      if (panel.style.transform !== result.transform) panel.style.transform = result.transform;
      const visibility = result.hidden ? 'hidden' : '';
      if (panel.style.visibility !== visibility) panel.style.visibility = visibility;
      for (const [name, value] of Object.entries(result.vars ?? {})) {
        if (panel.style.getPropertyValue(name) !== value) panel.style.setProperty(name, value);
      }
      if (panel.dataset.placement !== result.placement) panel.dataset.placement = result.placement;
      for (const [name, value] of Object.entries(result.data ?? {})) {
        if (value === undefined) delete panel.dataset[name];
        else if (panel.dataset[name] !== value) panel.dataset[name] = value;
      }
      if (result.inert !== undefined) {
        for (const body of panel.querySelectorAll<HTMLElement>('[data-overlay-body]')) {
          if (body.inert !== result.inert) body.inert = result.inert;
        }
      }
      if (againRef.current !== undefined) window.cancelAnimationFrame(againRef.current);
      againRef.current = result.again
        ? window.requestAnimationFrame(() => {
            againRef.current = undefined;
            applyRef.current();
          })
        : undefined;
      if (result.placement !== placementRef.current) {
        placementRef.current = result.placement;
        setPlacement(result.placement);
      }
    };
    applyRef.current();
  });

  // Pan and zoom: follow the viewport without re-rendering anything.
  useEffect(() => {
    let last = viewportStore.getState().transform;
    return viewportStore.subscribe((state) => {
      if (state.transform === last) return;
      last = state.transform;
      applyRef.current();
    });
  }, [viewportStore]);

  // Whatever else moves the panel without a render here — a connector's geometry, a drag.
  useEffect(() => {
    const offs = (sources ?? []).map((subscribe) => subscribe(() => applyRef.current()));
    return () => {
      for (const off of offs) off();
    };
  }, [sources]);

  // The canvas itself changing size — a panel docking beside it, or leaving — moves where its edges
  // are without moving the viewport or re-rendering anything here.
  useEffect(() => {
    if (!target || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      rootRef.current = { node: target, rect: target.getBoundingClientRect() };
      applyRef.current();
    };
    const observer = new ResizeObserver(() => {
      const rect = target.getBoundingClientRect();
      const previous = rootRef.current;
      if (previous?.node === target && previous.rect.x === rect.x && previous.rect.y === rect.y &&
        previous.rect.width === rect.width && previous.rect.height === rect.height) return;
      rootRef.current = { node: target, rect };
      applyRef.current();
    });
    // Only a scroll that can carry the canvas along moves its box: one inside a panel's list or a
    // popover's own body, beside the canvas, would otherwise re-measure it on every scroll frame.
    const onScroll = (event: Event) => {
      const scrolled = event.target;
      if (scrolled instanceof Element && !scrolled.contains(target)) return;
      measure();
    };
    observer.observe(target);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [target]);

  useEffect(
    () => () => {
      observerRef.current?.observer.disconnect();
      observerRef.current = null;
      if (againRef.current !== undefined) window.cancelAnimationFrame(againRef.current);
    },
    [],
  );

  // Measured again and placed at once — for a change no render here sees (a companion opening, a
  // panel dropped where the person moved it), so it lands in the same frame, not the next.
  const placeNow = useCallback(() => {
    const panel = panelRef.current;
    const observed = observerRef.current;
    if (panel) {
      sizeRef.current = measure(panel, observed?.content ?? null);
      companionSizeRef.current = measureCompanion(panel, observed?.companion ?? null);
    }
    applyRef.current();
  }, [panelRef]);
  return { target, placement, place: placeNow };
}

/** A panel's natural size: its own, or — given its content element — as tall as that content. */
function measure(panel: HTMLElement, content: HTMLElement | null): OverlaySize {
  const width = Math.round(panel.offsetWidth);
  const scroller = content?.parentElement;
  if (!content || !scroller) return { width, height: Math.round(panel.offsetHeight) };
  return { width, height: Math.round(panel.offsetHeight - scroller.clientHeight + scroller.scrollHeight) };
}

/** The open companion's natural size (as tall as its scrolling content), and where its row sits in the panel. */
function measureCompanion(panel: HTMLElement | null, companion: HTMLElement | null): CompanionSize | null {
  if (!panel || !companion || companion.hidden) return null;
  const row = panel.querySelector<HTMLElement>('[data-companion-row]');
  const top = row ? Math.round(row.getBoundingClientRect().top - panel.getBoundingClientRect().top) : 0;
  const inner = companion.firstElementChild as HTMLElement | null;
  const height = inner ? companion.offsetHeight - inner.clientHeight + inner.scrollHeight : companion.scrollHeight;
  return { width: Math.round(companion.offsetWidth), height: Math.round(height), top, rowHeight: row ? Math.round(row.offsetHeight) : 0 };
}

type CompanionSize = OverlaySize & { top: number; rowHeight: number };

const sameCompanion = (a: CompanionSize | null, b: CompanionSize | null) =>
  a === b || (a !== null && b !== null && a.width === b.width && a.height === b.height && a.top === b.top && a.rowHeight === b.rowHeight);
