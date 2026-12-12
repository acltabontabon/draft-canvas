import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import type { PrimitiveTooltipContent } from '../../lib/presets';
import { clamp } from '../../lib/math';
import { overlayVariables, type ThemeName } from '../../render/theme/tokens';

/** Hover must clear this before the tooltip appears — long enough that a pointer merely
 *  travelling across the toolbar never triggers it. */
const SHOW_DELAY_MS = 400;
/** Grace period after the pointer leaves before the tooltip actually closes, so a brief flicker
 *  off the trigger (e.g. crossing its own border) doesn't retrigger the show delay. */
const HIDE_DELAY_MS = 150;
/** Once one tooltip in a group is up, its neighbours are effectively already "asked for" — waiting
 *  the full delay again at every stop makes a dense bar feel unresponsive. Not zero: a diagonal
 *  traverse clips the corners of buttons it isn't aiming at, and instant would strobe. */
const WARM_SHOW_DELAY_MS = 80;
/** How long a group stays warm after its last tooltip closes. */
const WARM_WINDOW_MS = 300;
/** Clears the toolbar's bottom border plus a small margin. */
const GAP = 8;
/** Screen-edge margin the bubble is clamped within. */
const VIEWPORT_MARGIN = 8;

interface Warmth {
  /** Announce this tooltip as open, closing whichever sibling was up. */
  enter: (close: () => void) => void;
  leave: (close: () => void) => void;
  isWarm: () => boolean;
}

/** No provider means no warmth — a lone tooltip somewhere else in the app always waits the full
 *  delay, and never inherits the toolbar's. */
const COLD: Warmth = { enter: () => {}, leave: () => {}, isWarm: () => false };

const TooltipWarmthContext = createContext<Warmth>(COLD);

/**
 * Whether the latest input was a pointer press rather than a key — i.e. whether a focus happening
 * now came from a click. Tracked on `window` in the capture phase, installed once on first use.
 * (`:focus-visible` would say the same, but isn't reliable for focus moved by script.)
 */
let pointerLast = false;
/** Where the pointer last pressed, and what, for as long as it has not moved from there. */
let pressedAt: { x: number; y: number; target: Node } | null = null;
let tracking = false;
function track() {
  if (tracking || typeof window === 'undefined') return;
  tracking = true;
  window.addEventListener('pointerdown', (event) => {
    pointerLast = true;
    pressedAt = event.target instanceof Node ? { x: event.clientX, y: event.clientY, target: event.target } : null;
  }, true);
  window.addEventListener('pointermove', (event) => {
    if (pressedAt && (Math.abs(event.clientX - pressedAt.x) > 1 || Math.abs(event.clientY - pressedAt.y) > 1)) pressedAt = null;
  }, true);
  window.addEventListener('keydown', () => (pointerLast = false), true);
}
function focusFromPointer(): boolean {
  track();
  return pointerLast;
}

/**
 * Whether a trigger the pointer has just entered came to the pointer rather than the pointer to
 * it: the pointer has not moved since it pressed something that is still on the page. A press that
 * opens a panel can grow a popover under a resting pointer (the element popover's colour palette
 * moves its action row up to where the swatch was), and a hint opening there is one nobody asked
 * for, laid over the panel they just opened. Once the pointer moves, hover means what it says.
 */
function cameUnderStillPointer(trigger: HTMLElement): boolean {
  track();
  return !!pressedAt && pressedAt.target.isConnected && !trigger.contains(pressedAt.target);
}

/**
 * Scopes "the user is reading tooltips right now" to one cluster of triggers.
 *
 * Deliberately a context and not a module-level timer: module state would be shared by every test
 * in a file (and by unrelated surfaces at runtime), so a group that was warmed in one test would
 * silently defeat the next one's cold-start assertion. A fresh provider per render is cold by
 * construction.
 */
export function TooltipGroup({ children }: { children: ReactNode }) {
  // A ref, not closure variables: this is state that deliberately doesn't re-render anyone, and
  // reassigning captured `let`s after render is exactly what the immutability lint warns about.
  const group = useRef({
    open: 0,
    lastClosedAt: Number.NEGATIVE_INFINITY,
    current: null as (() => void) | null,
  });

  const warmth = useMemo<Warmth>(
    () => ({
      enter: (close) => {
        const state = group.current;
        // At most one tooltip per group. Crossing quickly, the one behind is still inside its
        // hide delay when the next opens; without this they overlap on screen for a moment, which
        // reads as a glitch rather than as speed.
        if (state.current && state.current !== close) state.current();
        state.current = close;
        state.open += 1;
      },
      leave: (close) => {
        const state = group.current;
        state.open -= 1;
        if (state.current === close) state.current = null;
        state.lastClosedAt = Date.now();
      },
      // An open sibling counts: crossing from one trigger to the next, the first hasn't finished
      // its own hide delay yet, so `lastClosedAt` alone would still read cold.
      isWarm: () => {
        const state = group.current;
        return state.open > 0 || Date.now() - state.lastClosedAt < WARM_WINDOW_MS;
      },
    }),
    [],
  );

  return <TooltipWarmthContext value={warmth}>{children}</TooltipWarmthContext>;
}

export interface TooltipTriggerProps {
  onMouseEnter: (event: React.MouseEvent<HTMLElement>) => void;
  onMouseMove: () => void;
  onMouseLeave: () => void;
  onFocus: (event: React.FocusEvent<HTMLElement>) => void;
  onBlur: () => void;
  onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => void;
  onPointerDown: () => void;
  onClick?: (event: React.MouseEvent<HTMLElement>) => void;
  'aria-describedby'?: string;
}

interface TooltipProps {
  content: PrimitiveTooltipContent;
  /** Structured visible detail; `content.description` still describes the trigger to screen readers. */
  body?: ReactNode;
  /** Informational controls can open on click and stay readable until Escape or focus leaves. */
  showOnClick?: boolean;
  children: (triggerProps: TooltipTriggerProps) => ReactElement;
}

interface Position {
  top: number;
  left: number;
  placement: 'below' | 'above';
  /** The tone of what it explains: a tooltip over a dark-dressed diagram is dark, whatever the app is. */
  tone: ThemeName | undefined;
}

/**
 * A viewport-anchored tooltip for toolbar buttons — deliberately not a reuse of the flow-space
 * popovers (`ElementInspectorPopover` and siblings), which anchor to a *canvas node's* position
 * via `@xyflow/react`'s viewport transform. A toolbar button is a plain fixed DOM element, so this
 * anchors directly off its `getBoundingClientRect()` instead.
 *
 * Two densities, one surface. A primitive that needs teaching (`description` present) gets the
 * full card; a conventional action like Undo gets a single row of label + shortcut. They share
 * every token, so the compact one reads as the smaller sibling rather than a second system — the
 * thing a native `title` could never do.
 *
 * Render-prop shaped so it adds zero DOM around its trigger (no layout shift, no dimension
 * change) and needs no `forwardRef` support from the trigger component.
 */
export function Tooltip({ content, body, showOnClick = false, children }: TooltipProps) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<Position | null>(null);
  const anchorRef = useRef<HTMLElement | null>(null);
  const bubbleRef = useRef<HTMLDivElement>(null);
  const showTimer = useRef<number | null>(null);
  const hideTimer = useRef<number | null>(null);
  const retained = useRef(false);
  /** Entered by a trigger that moved under a resting pointer; shown once the pointer moves. */
  const awaitingMove = useRef(false);
  const warmth = useContext(TooltipWarmthContext);
  const id = useId();
  const description = [content.description, content.usageHint, content.shortcut && `Shortcut ${content.shortcut}`]
    .filter(Boolean)
    .join('. ');

  const clearTimers = () => {
    if (showTimer.current !== null) window.clearTimeout(showTimer.current);
    if (hideTimer.current !== null) window.clearTimeout(hideTimer.current);
    showTimer.current = null;
    hideTimer.current = null;
  };

  useEffect(() => clearTimers, []);

  // Registered while open so siblings can see the group is warm, and unregistered on close (which
  // is what starts the cool-down) — including on unmount, so a tooltip torn down while up can't
  // leave the group permanently warm.
  useEffect(() => {
    if (!open) return;
    // A sibling closing this one must also drop its pending timers: a hide delay left running
    // made the next hover over this trigger only cancel it — and stay closed.
    const close = () => {
      if (showTimer.current !== null) window.clearTimeout(showTimer.current);
      if (hideTimer.current !== null) window.clearTimeout(hideTimer.current);
      showTimer.current = null;
      hideTimer.current = null;
      retained.current = false;
      setOpen(false);
    };
    warmth.enter(close);
    return () => warmth.leave(close);
  }, [open, warmth]);

  // Dismissible without moving the pointer or focus (WCAG 1.4.13): a tooltip the pointer is resting
  // on closes on Escape wherever focus is, not only from its trigger. The key is not claimed, so it
  // still does its own work (the editor's Escape puts a tool down). With focus on the trigger, the
  // trigger's own Escape below decides: an explanation opened by a click owns that first press.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || anchorRef.current?.contains(document.activeElement)) return;
      if (showTimer.current !== null) window.clearTimeout(showTimer.current);
      if (hideTimer.current !== null) window.clearTimeout(hideTimer.current);
      showTimer.current = null;
      hideTimer.current = null;
      retained.current = false;
      setOpen(false);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open]);

  const show = () => {
    clearTimers();
    setOpen(true);
  };

  const scheduleShow = () => {
    if (hideTimer.current !== null) {
      window.clearTimeout(hideTimer.current);
      hideTimer.current = null;
      return;
    }
    showTimer.current = window.setTimeout(show, warmth.isWarm() ? WARM_SHOW_DELAY_MS : SHOW_DELAY_MS);
  };

  const scheduleHide = () => {
    // Reading with the keyboard or after an explicit click must not depend on where the pointer
    // happens to rest. Hover-only tooltips retain the toolbar's existing leave behavior.
    if (retained.current) return;
    if (showTimer.current !== null) {
      window.clearTimeout(showTimer.current);
      showTimer.current = null;
      return;
    }
    hideTimer.current = window.setTimeout(() => {
      // Spent, so no longer pending — otherwise the next hover reads it as one to cancel.
      hideTimer.current = null;
      setOpen(false);
    }, HIDE_DELAY_MS);
  };

  const close = () => {
    clearTimers();
    retained.current = false;
    setOpen(false);
  };

  // Measured after mount, rounded to whole pixels and only committed when it actually changed —
  // same technique `ElementInspectorPopover` uses to avoid an infinite re-render loop from
  // `getBoundingClientRect`'s sub-pixel float noise.
  // oxlint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    if (!open) return;
    const anchor = anchorRef.current;
    const bubble = bubbleRef.current;
    if (!anchor || !bubble) return;
    const anchorRect = anchor.getBoundingClientRect();
    const bubbleRect = bubble.getBoundingClientRect();
    const fitsBelow = anchorRect.bottom + GAP + bubbleRect.height + VIEWPORT_MARGIN <= window.innerHeight;
    const placement: Position['placement'] = fitsBelow ? 'below' : 'above';
    const top = Math.round(
      placement === 'below' ? anchorRect.bottom + GAP : anchorRect.top - GAP - bubbleRect.height,
    );
    const centered = anchorRect.left + anchorRect.width / 2 - bubbleRect.width / 2;
    const left = Math.round(
      clamp(centered, VIEWPORT_MARGIN, window.innerWidth - bubbleRect.width - VIEWPORT_MARGIN),
    );
    // Portaled to the page, a tooltip would wear the app's tone even over an editor dressed in the
    // other one: it takes the tone of the nearest themed thing around what it explains instead.
    const themed = anchor.closest<HTMLElement>('[data-theme]')?.dataset.theme;
    const tone = themed === 'dark' || themed === 'light' ? themed : undefined;
    setPosition((current) =>
      current && current.top === top && current.left === left && current.placement === placement && current.tone === tone
        ? current
        : { top, left, placement, tone },
    );
  });

  const triggerProps: TooltipTriggerProps = {
    onMouseEnter: (event) => {
      anchorRef.current = event.currentTarget;
      // Moved under a resting pointer: wait for the pointer itself to move before asking.
      if (cameUnderStillPointer(event.currentTarget)) {
        awaitingMove.current = true;
        return;
      }
      scheduleShow();
    },
    onMouseMove: () => {
      if (!awaitingMove.current || pressedAt) return;
      awaitingMove.current = false;
      scheduleShow();
    },
    onMouseLeave: () => {
      awaitingMove.current = false;
      scheduleHide();
    },
    onFocus: (event) => {
      // Ordinary toolbar actions wait for keyboard focus; an informational control explicitly
      // opts into focus/click activation as well as hover.
      if (focusFromPointer() && !showOnClick) return;
      anchorRef.current = event.currentTarget;
      retained.current = showOnClick;
      show();
    },
    onBlur: close,
    onKeyDown: (event) => {
      if (event.key !== 'Escape' || !open) return;
      close();
      // An explicitly opened explanation owns the first Escape; the next can close its parent.
      // Ordinary toolbar tooltips still let Escape reach the editor's armed tool and other chrome.
      if (showOnClick) {
        event.preventDefault();
        event.stopPropagation();
      }
    },
    onPointerDown: showOnClick ? clearTimers : close,
    ...(showOnClick ? { onClick: (event: React.MouseEvent<HTMLElement>) => {
      // WebKit on macOS does not always focus clicked buttons. Give this informational control
      // focus explicitly so it can stay open while reading, then close on blur or Escape.
      event.currentTarget.focus();
      anchorRef.current = event.currentTarget;
      retained.current = true;
      show();
    } } : {}),
    // Always wired, to text that is always in the DOM: the bubble only exists a render after focus,
    // and a screen reader reads the description at the moment focus lands. The name already comes
    // from the trigger itself, so only what the tooltip adds is described.
    'aria-describedby': description ? `${id}-description` : undefined,
  };

  return (
    <>
      {children(triggerProps)}
      {description && (
        <span id={`${id}-description`} hidden>
          {description}
        </span>
      )}
      {open &&
        createPortal(
          <div
            ref={bubbleRef}
            id={id}
            role="tooltip"
            className="dc-tooltip dc-overlay"
            data-density={content.description ? 'rich' : 'compact'}
            data-placement={position?.placement ?? 'below'}
            // Reachable: a long description can be read with the pointer resting on it (WCAG 1.4.13),
            // rather than vanishing as the pointer crosses over from the trigger.
            onMouseEnter={() => {
              if (hideTimer.current !== null) window.clearTimeout(hideTimer.current);
              hideTimer.current = null;
            }}
            onMouseLeave={scheduleHide}
            style={{
              ...(position?.tone ? overlayVariables(position.tone) : {}),
              position: 'fixed',
              top: position?.top ?? -9999,
              left: position?.left ?? -9999,
              visibility: position ? 'visible' : 'hidden',
            }}
          >
            <div className="dc-tooltip-header">
              <span className="dc-tooltip-title">{content.title}</span>
              {content.shortcut && (
                <span className="dc-tooltip-keys">
                  {/* One cap per token, the same split `CommandPalette` and `ContextMenu` use, so
                      "⌘ Z" reads as two keys everywhere in the app rather than one wide chip. */}
                  {content.shortcut.split(' ').map((key, index) => (
                    <kbd key={`${key}-${index}`}>{key}</kbd>
                  ))}
                </span>
              )}
            </div>
            {body ?? (content.description && <p className="dc-tooltip-description">{content.description}</p>)}
            {content.usageHint && <p className="dc-tooltip-hint">{content.usageHint}</p>}
          </div>,
          document.body,
        )}
    </>
  );
}
