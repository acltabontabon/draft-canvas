/**
 * The tag an element wears while a classification is shown, and the key a picture carries for them: drawn
 * once for the canvas and the exporter, the way an open point's marker is (`openPoints/marker.ts`).
 *
 * A tag is a name on a tinted plate. The name is what says it; the tint is only quicker to find across a
 * large drawing. It sits in the row above the shape's top-left corner (`document/markerRail.ts`), so it
 * covers nothing of the shape and changes nothing about its size or its connectors.
 */
import { markerRail, RAIL_SIZE, type RailContents, type RailShape } from '../document/markerRail';
import type { Shape } from '../render/displayList';
import { FONTS, LINE_HEIGHTS, type FontSpec } from '../render/text/fonts';
import { layoutText } from '../render/text/layout';
import type { TextMeasurer } from '../render/text/measure';
import type { Theme } from '../render/theme/tokens';
import type { ClassTag, ClassView } from './view';

export const TAG_HEIGHT = RAIL_SIZE;
const TAG_PAD = 6;
/** Past this a name is cut with an ellipsis; the longest one allowed is a little wider. */
const TAG_MAX = 220;
const TAG_FONT: FontSpec = { stack: 'sans', size: 9.5, weight: 600 };

export interface TagContext {
  theme: Theme;
  measurer?: TextMeasurer;
}

const laid = (text: string, ctx: Pick<TagContext, 'measurer'>) =>
  layoutText(text, { font: TAG_FONT, maxWidth: TAG_MAX - TAG_PAD * 2, lineHeight: TAG_FONT.size * LINE_HEIGHTS.label, maxLines: 1, measurer: ctx.measurer });

export interface DrawnTag {
  width: number;
  shapes: Shape[];
}

/** `tag` in a box of its own at the origin, `TAG_HEIGHT` tall. */
export function describeTag(tag: ClassTag, ctx: TagContext): DrawnTag {
  const { fill, line, text } = ctx.theme.accents[tag.tint];
  const layout = laid(tag.text, ctx);
  const width = Math.ceil(layout.width) + TAG_PAD * 2;
  return {
    width,
    shapes: [
      { t: 'rect', x: 0.5, y: 0.5, w: width - 1, h: TAG_HEIGHT - 1, r: 4, fill, stroke: { color: line, width: 1 } },
      { t: 'text', x: width / 2, y: TAG_HEIGHT / 2 - layout.height / 2, layout, font: TAG_FONT, fill: text, align: 'middle' },
    ],
  };
}

/** Where a tag of `width` goes on `node`, in the shape's own coordinates: beside what the row holds already, or over it. */
export function tagOrigin(node: RailShape, width: number, beside: Pick<RailContents, 'technology' | 'attachments' | 'openPoints'>, after: number): { x: number; y: number } {
  return markerRail(node, { ...beside, tag: { width, after } }).tag!;
}

export interface ClassKey {
  shapes: Shape[];
  width: number;
  height: number;
}

const KEY_GAP = 14;
const COUNT_GAP = 5;

/**
 * The key under an exported picture: the dimension's name, each value in it as it is tagged with how many
 * have it, and how many shapes have none. A reader of the picture has nobody to ask which were left out.
 */
export function describeClassKey(view: ClassView, ctx: TagContext): ClassKey {
  const font = FONTS.connectorCaption;
  const word = (text: string, as: FontSpec) => layoutText(text, { font: as, maxWidth: 260, lineHeight: as.size * LINE_HEIGHTS.label, maxLines: 1, measurer: ctx.measurer });
  const title = word(view.dimension, FONTS.presetTag);
  const shapes: Shape[] = [{ t: 'text', x: 0, y: TAG_HEIGHT / 2 - title.height / 2, layout: title, font: FONTS.presetTag, fill: ctx.theme.textFaint, align: 'start' }];
  let x = title.width + KEY_GAP;
  const say = (text: string) => {
    const layout = word(text, font);
    shapes.push({ t: 'text', x, y: TAG_HEIGHT / 2 - layout.height / 2, layout, font, fill: ctx.theme.textMuted, align: 'start' });
    x += layout.width + KEY_GAP;
  };
  for (const row of view.rows) {
    const tag = describeTag({ text: row.value, tint: row.tint }, ctx);
    shapes.push({ t: 'group', translate: { x, y: 0 }, children: tag.shapes });
    x += tag.width + COUNT_GAP;
    say(String(row.ids.length));
  }
  if (view.undeclared.length > 0) say(`${view.undeclared.length} not classified`);
  return { shapes, width: x - KEY_GAP, height: TAG_HEIGHT };
}
