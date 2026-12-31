import { useMemo } from 'react';
import type { Box } from '../lib/math';

/**
 * The editor's own chrome over the canvas — what a canvas editor must never sit under: the Depth
 * chip, the Flows, Checks and Open points panels, the presence dock, the focus and lens indicators,
 * the selection strip, the playback and Tidy bars, a classification's legend, and the banners. Listed here, in one place, by
 * the class each one's root already carries.
 */
export const CANVAS_CHROME = [
  '.dc-flow-panel',
  '.dc-depth',
  '.dc-focus-indicator',
  '.dc-points',
  '.dc-inspector',
  '.dc-explain',
  '.dc-tidy-bar',
  '.dc-read-only-banner',
  '.dc-class-legend',
  '.dc-dock',
].join(', ');

export interface CanvasChrome {
  /** The chrome's boxes on screen, as last measured. */
  rects: () => Box[];
  /** Watches the chrome while anything listens: one ResizeObserver on what is there, and a
   *  MutationObserver (children only, no subtree) on the canvas host for chrome coming and going.
   *  Nothing is measured per frame; only when one of those changes. */
  subscribe: (notify: () => void) => () => void;
}

export function createCanvasChrome(host: () => Element | null): CanvasChrome {
  let rects: Box[] = [];
  const listeners = new Set<() => void>();
  let resize: ResizeObserver | null = null;
  let mutation: MutationObserver | null = null;
  let watched: Element[] = [];

  const measure = () => {
    rects = watched
      .map((element) => element.getBoundingClientRect())
      .filter((rect) => rect.width > 0 && rect.height > 0)
      .map((rect) => ({ x: rect.left, y: rect.top, width: rect.width, height: rect.height }));
  };
  const notify = () => {
    for (const listener of [...listeners]) listener();
  };
  const scan = () => {
    const root = host();
    watched = root ? [...root.querySelectorAll(CANVAS_CHROME)] : [];
    resize?.disconnect();
    for (const element of watched) resize?.observe(element);
    measure();
  };
  const start = () => {
    const root = host();
    if (typeof ResizeObserver !== 'undefined') {
      resize = new ResizeObserver(() => {
        measure();
        notify();
      });
    }
    if (root && typeof MutationObserver !== 'undefined') {
      mutation = new MutationObserver(() => {
        scan();
        notify();
      });
      mutation.observe(root, { childList: true });
    }
    scan();
  };
  const stop = () => {
    resize?.disconnect();
    mutation?.disconnect();
    resize = null;
    mutation = null;
    watched = [];
    rects = [];
  };

  return {
    rects: () => rects,
    subscribe: (listener) => {
      if (listeners.size === 0) start();
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) stop();
      };
    },
  };
}

/** The chrome of the editor this canvas editor is open in, watched only while it is open. */
export function useCanvasChrome(): CanvasChrome {
  return useMemo(
    () => createCanvasChrome(() => (typeof document === 'undefined' ? null : document.querySelector('.dc-editor-canvas'))),
    [],
  );
}
