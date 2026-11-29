/**
 * How a proposed connector is drawn: as two thin parallel lines with nothing between them, the
 * connector's own path stroked wide in its colour with a narrower stroke of the same path cut out
 * of it (an SVG mask), so whatever is behind the line (a Boundary's fill, a style's backdrop, a
 * transparent export's page) shows through the gap. The arrowhead and the origin dot are drawn
 * on the path as they always are, outside the mask, and any dash is the connector's own (a dashed
 * proposed connector is a dashed double line), so what the line means reads as it always does,
 * and nothing about where it runs changes: the same path, the same markers, the same route.
 *
 * Not a dash and not a colour: a dash says how a connector is read (`kindStyle.ts`), and colour is
 * the person's. Shared by both connector renderers (`canvas/DraftEdgeView.tsx`, `edges/describe.ts`).
 *
 * Which connectors are drawn so is not decided here: it is what the file leaves out of what exists
 * (`document/proposed.ts`'s `proposedIn`), the analyses' rule, so the canvas, every export and a
 * step shown as it is all agree with what the checks read.
 */

/**
 * The strokes for a line of `width`: the visible pair's outer edge (`casing`), the gap cut out of
 * it (`hollow`), and how far the mask lets the line's own glow reach either side (`reach`: a
 * selected or explained connector's drop shadow is drawn before the mask is applied).
 */
export function proposedStrokes(width: number): { casing: number; hollow: number; reach: number } {
  const gap = Math.max(2.4, width * 1.6);
  const line = Math.max(1, width * 0.75);
  const casing = Math.round((gap + line * 2) * 100) / 100;
  return { casing, hollow: Math.round(gap * 100) / 100, reach: casing + 24 };
}

/**
 * A rectangle in the path's own coordinates that holds all of it, with `pad` on every side, for a
 * mask in user space (a straight line has no height, and a mask sized to its box would show
 * nothing). Kept tight: the browser draws a mask's whole region every time the line is drawn, so a
 * loose one cost a drag many times what the line did. A curve stays inside its control points; an
 * arc (a crossing's bridge) is held by its end points widened by its radius. Bounded by the length
 * of `d`; a path it cannot read is held by every number in it, taken as both an x and a y, which
 * is loose but never cuts the line short.
 */
export function maskBounds(d: string, pad: number): { x: number; y: number; width: number; height: number } {
  const tokens = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gu) ?? [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let x = 0;
  let y = 0;
  let startX = 0;
  let startY = 0;
  const take = (px: number, py: number, reach = 0) => {
    if (px - reach < minX) minX = px - reach;
    if (py - reach < minY) minY = py - reach;
    if (px + reach > maxX) maxX = px + reach;
    if (py + reach > maxY) maxY = py + reach;
  };
  let command = '';
  for (let at = 0; at < tokens.length; ) {
    const token = tokens[at]!;
    if (/^[a-zA-Z]$/u.test(token)) {
      command = token;
      at += 1;
      if (command === 'Z' || command === 'z') {
        x = startX;
        y = startY;
      }
      continue;
    }
    const relative = command === command.toLowerCase();
    const upper = command.toUpperCase();
    const size = upper === 'H' || upper === 'V' ? 1 : upper === 'M' || upper === 'L' || upper === 'T' ? 2 : upper === 'S' || upper === 'Q' ? 4 : upper === 'C' ? 6 : upper === 'A' ? 7 : 0;
    const values = size === 0 || at + size > tokens.length ? [] : tokens.slice(at, at + size).map(Number);
    if (values.length === 0 || values.some((value) => !Number.isFinite(value))) return looseBounds(tokens, pad);
    at += size;
    const ox = relative ? x : 0;
    const oy = relative ? y : 0;
    if (upper === 'H') x = ox + values[0]!;
    else if (upper === 'V') y = oy + values[0]!;
    else if (upper === 'A') {
      const radius = Math.max(Math.abs(values[0]!), Math.abs(values[1]!));
      take(x, y, radius);
      x = ox + values[5]!;
      y = oy + values[6]!;
      take(x, y, radius);
    } else {
      for (let pair = 0; pair < size - 2; pair += 2) take(ox + values[pair]!, oy + values[pair + 1]!);
      x = ox + values[size - 2]!;
      y = oy + values[size - 1]!;
    }
    take(x, y);
    if (upper === 'M') {
      startX = x;
      startY = y;
      // Coordinates after a moveto are linetos.
      command = relative ? 'l' : 'L';
    }
  }
  if (minX > maxX) return looseBounds(tokens, pad);
  const left = Math.floor(minX - pad);
  const top = Math.floor(minY - pad);
  return { x: left, y: top, width: Math.ceil(maxX + pad) - left, height: Math.ceil(maxY + pad) - top };
}

function looseBounds(tokens: readonly string[], pad: number): { x: number; y: number; width: number; height: number } {
  let low = Infinity;
  let high = -Infinity;
  for (const token of tokens) {
    const value = Number(token);
    if (!Number.isFinite(value)) continue;
    if (value < low) low = value;
    if (value > high) high = value;
  }
  if (low > high) return { x: 0, y: 0, width: 0, height: 0 };
  const at = Math.floor(low - pad);
  const size = Math.ceil(high + pad) - at;
  return { x: at, y: at, width: size, height: size };
}
