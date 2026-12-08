// Types for cursors.mjs — read by render-cursors.mjs and the tests.

export type ToneName = 'ink' | 'paper';

export interface Tone {
  line: string;
  edge: string;
  fill: string;
  live: string;
}

export interface CursorPart {
  kind: 'line' | 'solid' | 'shape' | 'live' | 'liveLine' | 'detail';
  d: string;
  w?: number;
  bare?: boolean;
  soft?: number;
}

export interface CursorGlyph {
  /** The custom property is `--dc-cursor-<name>`. */
  name: string;
  /** The pixel that clicks, on the 32-unit sheet. */
  hot: [number, number];
  /** The box the picture is cut down to: x, y, width, height on the sheet. */
  view: [number, number, number, number];
  /** The keyword shown where the drawing is not. */
  fallback: string;
  parts: CursorPart[];
  /** Degrees the whole drawing is turned about the middle of the sheet. */
  turn?: number;
}

export const TONES: Record<ToneName, Tone>;
export const TONE_NAMES: ToneName[];
export const CURSORS: CursorGlyph[];
export function hotspotOf(cursor: CursorGlyph): [number, number];
export function fileOf(cursor: CursorGlyph, tone: ToneName, scale?: 1 | 2): string;
export function svgOf(cursor: CursorGlyph, tone: ToneName, scale?: number): string;
export function variableSheet(): string;
