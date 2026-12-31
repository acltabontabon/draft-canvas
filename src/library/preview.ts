/**
 * A diagram's preview, drawn on the library worker with the one renderer (`renderDocumentSvg`),
 * so a tile shows the diagram as it looks: its own style, or this device's for a diagram with
 * none, its shapes, words, connectors and backdrop. Loaded by the worker only when the first
 * preview is asked for (`serve.ts`), so nothing of the renderer comes with the library's client.
 *
 * Shown on the page as an `<img>` of the SVG, never as markup, so nothing in it can run.
 */

import { shownNodes } from '../document/folding';
import type { DocumentStyle } from '../document/style';
import { boundsOf, type Bounds } from '../document/geometry';
import { shapeKindOf } from '../document/shape';
import { parseDocument } from '../document/validate';
import { loadTechnologyIcons } from '../nodes/technology';
import { renderDocumentSvg } from '../render/svg/document';

/** Bump when what a preview draws changes: every kept preview is drawn again. */
export const PREVIEW_VERSION = 2;

/**
 * A view with more shapes than this keeps its silhouette on a tile: drawing it would hold the
 * worker past what a search waiting behind it should wait. Quick Look draws it on request.
 */
export const PREVIEW_MAX_NODES = 400;

/** How a preview is drawn on this device: what decides whether a kept one still fits. */
export interface PreviewLook {
  theme: 'light' | 'dark';
  /** This device's style, for a diagram that carries none of its own. */
  deviceStyle?: DocumentStyle;
  preset?: NonNullable<Parameters<typeof renderDocumentSvg>[1]>['preset'];
  /** The whole drawing, for Quick Look: not framed for a tile, and drawn however large it is. */
  whole?: boolean;
}

/** A tile's width over its height: a drawing framed for a tile is widened to at least this. */
const TILE_ASPECT = 1.4;
/** A frame covering this much of the whole drawing is not worth framing: the whole is shown. */
const WHOLE_ENOUGH = 0.8;
const FRAME_PADDING = 24;

/**
 * What a tile shows of a drawing: its architecture, the shapes the silhouette is made of (boundaries,
 * services, stores, queues, people), widened to a tile's proportions and kept inside the drawing.
 * Notes, code and text around them stay where they are, partly in the frame or just outside it; a
 * tile never hides anything, it is framed. `null`: show the whole.
 */
function tileFrame(nodes: readonly { x: number; y: number; width: number; height: number }[], whole: Bounds): Bounds | null {
  const core = boundsOf(nodes);
  if (!core) return null;
  let frame = { x: core.x - FRAME_PADDING, y: core.y - FRAME_PADDING, width: core.width + FRAME_PADDING * 2, height: core.height + FRAME_PADDING * 2 };
  if (frame.width / frame.height < TILE_ASPECT) {
    const width = frame.height * TILE_ASPECT;
    frame = { ...frame, x: frame.x - (width - frame.width) / 2, width };
  }
  // Kept inside the drawing: a frame wider than it is moved, then cut, to fit.
  const width = Math.min(frame.width, whole.width);
  const height = Math.min(frame.height, whole.height);
  const x = Math.min(Math.max(frame.x, whole.x), whole.x + whole.width - width);
  const y = Math.min(Math.max(frame.y, whole.y), whole.y + whole.height - height);
  return (width * height) / (whole.width * whole.height) >= WHOLE_ENOUGH ? null : { x, y, width, height };
}

/** The same picture with its view moved to `frame` (in the SVG's own coordinates). */
function framed(svg: string, width: number, height: number, frame: Bounds): string {
  const n = (value: number) => Math.round(value * 100) / 100;
  return svg.replace(
    `width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"`,
    `width="${n(frame.width)}" height="${n(frame.height)}" viewBox="${n(frame.x)} ${n(frame.y)} ${n(frame.width)} ${n(frame.height)}"`,
  );
}

export type PreviewOutcome = { ok: true; svg: string; width: number; height: number; background?: string } | { ok: false; reason: 'unreadable' | 'complex' };

/** A colour as the renderer writes one: hex or `rgb()`/`rgba()` of numbers, nothing else. */
const COLOUR = /^(#[0-9a-f]{3,8}|rgba?\([\d.,\s%]+\))$/i;

/**
 * The canvas colour the renderer painted first, the whole picture over: a tile shows it around a
 * drawing of another shape, so the drawing is shown whole rather than cut to fit.
 */
function backgroundOf(svg: string, width: number, height: number): string | undefined {
  const match = svg.match(new RegExp(`<rect x="0" y="0" width="${width}" height="${height}" fill="([^"]{1,40})"`));
  return match && COLOUR.test(match[1]!) ? match[1] : undefined;
}

export async function renderPreview(input: unknown, look: PreviewLook): Promise<PreviewOutcome> {
  let parsed;
  try {
    parsed = parseDocument(input);
  } catch {
    return { ok: false, reason: 'unreadable' };
  }
  if (!parsed.ok) return { ok: false, reason: 'unreadable' };
  const document = parsed.document;
  if (!look.whole && document.nodes.length > PREVIEW_MAX_NODES) return { ok: false, reason: 'complex' };
  // A technology's logo is a chunk of its own; fetch the ones this view draws first.
  await loadTechnologyIcons(document.nodes).catch(() => undefined);
  const rendered = renderDocumentSvg(document, {
    theme: look.theme,
    deviceStyle: look.deviceStyle,
    preset: look.preset,
    includeBackground: true,
    padding: 24,
    openPoints: false,
  });
  const background = backgroundOf(rendered.svg, rendered.width, rendered.height);
  const { origin } = rendered;
  const core = shownNodes(document.nodes).filter((node) => shapeKindOf(node) !== null).map((node) => ({ x: node.x - origin.x, y: node.y - origin.y, width: node.width, height: node.height }));
  const frame = look.whole ? null : tileFrame(core, { x: 0, y: 0, width: rendered.width, height: rendered.height });
  if (!frame) return { ok: true, svg: rendered.svg, width: rendered.width, height: rendered.height, background };
  return { ok: true, svg: framed(rendered.svg, rendered.width, rendered.height, frame), width: frame.width, height: frame.height, background };
}
