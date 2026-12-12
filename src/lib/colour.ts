/** Colour arithmetic on `#rrggbb` strings. Anything else reads as black, never as an error. */

function channels(hex: string): [number, number, number] {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  return match ? [parseInt(match[1]!, 16), parseInt(match[2]!, 16), parseInt(match[3]!, 16)] : [0, 0, 0];
}

/** WCAG relative luminance, 0 (black) to 1 (white). */
export function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((value) => {
    const unit = value / 255;
    return unit <= 0.03928 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two colours, 1 (the same) to 21 (black on white). */
export function contrast(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/**
 * `a` taken `t` of the way to `b` (0 is `a`, 1 is `b`), as `#rrggbb`. A colour that is not `#rrggbb`
 * is returned as it is: a mix that cannot be worked out leaves the colour alone rather than
 * guessing at one.
 */
export function mix(a: string, b: string, t: number): string {
  const hex = /^#[0-9a-f]{6}$/i;
  if (!hex.test(a) || !hex.test(b)) return a;
  const x = channels(a);
  const y = channels(b);
  return `#${x.map((value, index) => Math.round(value + (y[index]! - value) * t).toString(16).padStart(2, '0')).join('')}`;
}
