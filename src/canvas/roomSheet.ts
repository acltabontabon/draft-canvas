import type { Bounds } from '../document/geometry';

/**
 * The sheet a room is drawn on, as arithmetic: the box its register marks hug (`RoomFrame` draws
 * it), and how far above that box the room's name is written. Apart from the component so that
 * where a room lands (`depthCamera.ts`) can keep the name on screen and clear of the Depth chip
 * without measuring anything.
 */

/** Air between what the room holds and its marks. */
export const SHEET_PAD = 56;
/** So a room holding one small shape still reads as a sheet rather than a box around a box. */
export const SHEET_MIN = 420;
/** From the sheet's top edge up to the top of its name, in the room's own units: the gap and one
 *  line of it (`.dc-room-name` in `canvas.css`: 8px above the sheet, 12px type on an 18px line). */
export const SHEET_NAME_RISE = 8 + 18;

/** The sheet around `bounds`: padded, never smaller than `SHEET_MIN`, centred on what it holds. */
export function sheetOf(bounds: Bounds): Bounds {
  const width = Math.max(bounds.width + SHEET_PAD * 2, SHEET_MIN);
  const height = Math.max(bounds.height + SHEET_PAD * 2, SHEET_MIN);
  return { x: bounds.x + bounds.width / 2 - width / 2, y: bounds.y + bounds.height / 2 - height / 2, width, height };
}
