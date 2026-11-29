import type { Theme } from '../theme/tokens';
import type {
  CodeShape,
  DisplayList,
  EllipseShape,
  PathShape,
  RectShape,
  RichTextShape,
  Shape,
  Stroke,
  TextShape,
} from '../displayList';
import { colorForScope } from '../code/theme';
import { familyOf } from '../text/fonts';
import { baselineOf } from '../text/layout';
import { el, n, type SvgEl } from './element';
import { scopedId } from './ids';

const SHADOW_FILTER_ID = 'dc-shadow';

let clipCounter = 0;
let clipScope = 'g';

/**
 * Clip-path ids are resolved against the whole HTML document, not against the
 * `<svg>` they appear in — so every node on the canvas would otherwise fight
 * over `#dc-clip-1`. Each render declares a scope (a node id on the canvas, a
 * constant for an export) to keep them apart.
 *
 * Other characters are spelled out, not dropped: an imported id can hold anything, and stripping
 * made `api.gw` and `apigw` — or any two ids written entirely in another script — the same scope,
 * so one card clipped to the other's rectangle. `.` never survives on its own, so the spelling
 * can't collide with an id that happens to read like one.
 */
export function beginClipScope(scope: string): void {
  clipScope = scope.replace(/[^a-zA-Z0-9_-]/gu, (char) => `.${char.codePointAt(0)!.toString(36)}.`) || 'g';
  clipCounter = 0;
}

function strokeAttrs(stroke: Stroke | undefined): Record<string, string | number | undefined> {
  if (!stroke) return { stroke: 'none' };
  return {
    stroke: stroke.color,
    'stroke-width': n(stroke.width),
    'stroke-dasharray': stroke.dash?.map(n).join(' '),
    'stroke-linecap': stroke.linecap,
    'stroke-linejoin': 'round',
  };
}

function emitRect(shape: RectShape): SvgEl {
  return el('rect', {
    x: n(shape.x),
    y: n(shape.y),
    width: n(shape.w),
    height: n(shape.h),
    rx: shape.r === undefined ? undefined : n(shape.r),
    ry: shape.r === undefined ? undefined : n(shape.r),
    fill: shape.fill ?? 'none',
    opacity: shape.opacity,
    filter: shape.shadow ? `url(#${scopedId(SHADOW_FILTER_ID)})` : undefined,
    ...strokeAttrs(shape.stroke),
  });
}

function emitEllipse(shape: EllipseShape): SvgEl {
  return el('ellipse', {
    cx: n(shape.cx),
    cy: n(shape.cy),
    rx: n(shape.rx),
    ry: n(shape.ry),
    fill: shape.fill ?? 'none',
    opacity: shape.opacity,
    filter: shape.shadow ? `url(#${scopedId(SHADOW_FILTER_ID)})` : undefined,
    ...strokeAttrs(shape.stroke),
  });
}

function emitPath(shape: PathShape): SvgEl {
  return el('path', {
    d: shape.d,
    fill: shape.fill ?? 'none',
    'fill-rule': shape.fillRule,
    opacity: shape.opacity,
    filter: shape.shadow ? `url(#${scopedId(SHADOW_FILTER_ID)})` : undefined,
    'marker-end': shape.markerEnd,
    'marker-start': shape.markerStart,
    ...strokeAttrs(shape.stroke),
  });
}

/**
 * One `<text>` per pre-computed line.
 *
 * `textLength` pins each line to the width it was laid out at. Without it, an
 * exported SVG opened on a machine with different font metrics reflows and
 * spills out of its box; with it, the glyphs stretch imperceptibly instead and
 * the diagram still reads correctly anywhere.
 */
/** `start`/`end` name the reading direction's ends: in right-to-left text they swap, so keeping the
 *  text where the layout put it (a left-aligned note stays left-aligned) means swapping them back. */
const RTL_ANCHOR = { start: 'end', middle: 'middle', end: 'start' } as const;

function emitText(shape: TextShape): SvgEl[] {
  const rtl = shape.layout.direction === 'rtl';
  const anchor = rtl ? RTL_ANCHOR[shape.align] : shape.align;
  return shape.layout.lines.map((line, index) =>
    el(
      'text',
      {
        x: n(shape.x),
        y: n(shape.y + baselineOf(shape.layout, index)),
        fill: shape.fill,
        'font-family': familyOf(shape.font.stack),
        'font-size': n(shape.font.size),
        'font-weight': shape.font.weight,
        'font-style': shape.font.italic ? 'italic' : undefined,
        'text-anchor': anchor === 'start' ? undefined : anchor,
        direction: rtl ? 'rtl' : undefined,
        'letter-spacing': 0,
        opacity: shape.opacity,
        textLength: line.width > 0 ? n(line.width) : undefined,
        lengthAdjust: line.width > 0 ? 'spacingAndGlyphs' : undefined,
        'xml:space': 'preserve',
      },
      undefined,
      line.text,
    ),
  );
}

/**
 * One `<text>` per line, one positioned `<tspan>` per run. Each run is pinned to its laid-out width
 * for `emitText`'s reason, and placed by its own `x` rather than flowing after the one before it,
 * so a viewer with other fonts can't push a bold word into the code chip drawn behind the next.
 */
function emitRichText(shape: RichTextShape): SvgEl[] {
  return shape.lines.flatMap((line) => {
    if (line.runs.length === 0) return [];
    const spans = line.runs.map((run) =>
      el(
        'tspan',
        {
          // Right-to-left text starts at its right edge.
          x: n(line.rtl ? run.x + run.width : run.x),
          y: n(line.baseline),
          fill: run.fill,
          'font-family': familyOf(run.font.stack),
          'font-size': n(run.font.size),
          'font-weight': run.font.weight,
          'font-style': run.font.italic ? 'italic' : undefined,
          textLength: run.width > 0 ? n(run.width) : undefined,
          lengthAdjust: run.width > 0 ? 'spacingAndGlyphs' : undefined,
        },
        undefined,
        run.text,
      ),
    );
    return [
      el('text', { direction: line.rtl ? 'rtl' : undefined, 'letter-spacing': 0, opacity: shape.opacity, 'xml:space': 'preserve' }, spans),
    ];
  });
}

/**
 * Code is monospace, so every token's x position is `charWidth * columnIndex` —
 * no measurement, and byte-identical between the canvas and the export.
 */
function emitCode(shape: CodeShape): SvgEl[] {
  const out: SvgEl[] = [];
  const halfLeading = (shape.lineHeight - (shape.ascent + shape.descent)) / 2;

  for (let index = shape.firstLine; index <= shape.lastLine; index += 1) {
    const line = shape.lines[index];
    if (!line || line.length === 0) continue;

    const y = shape.y + index * shape.lineHeight + halfLeading + shape.ascent;
    let column = 0;
    const spans: SvgEl[] = [];

    for (const token of line) {
      if (token.text === '') continue;
      spans.push(
        el(
          'tspan',
          {
            x: n(shape.x + column * shape.charWidth),
            y: n(y),
            fill: colorForScope(shape.theme, token.scope),
            // A viewer with a different monospace font would otherwise let the tokens of one line
            // drift apart or overlap; pinning each to its share of the character grid keeps the
            // columns where the editor had them.
            textLength: n(token.text.length * shape.charWidth),
            lengthAdjust: 'spacingAndGlyphs',
          },
          undefined,
          token.text,
        ),
      );
      column += token.text.length;
    }
    if (spans.length === 0) continue;

    out.push(
      el('text', {
        'font-family': familyOf(shape.font.stack),
        'font-size': n(shape.font.size),
        'font-weight': shape.font.weight,
        'xml:space': 'preserve',
      }, spans),
    );
  }
  return out;
}

export function emitShape(shape: Shape): SvgEl[] {
  switch (shape.t) {
    case 'rect':
      return [emitRect(shape)];
    case 'ellipse':
      return [emitEllipse(shape)];
    case 'path': {
      if (!shape.hollow) return [emitPath(shape)];
      // The gap is a mask, not a stroke in the canvas's colour: what is behind the line shows
      // through it. Its id comes from the same scoped counter as a clip's.
      clipCounter += 1;
      const maskId = scopedId(`dc-${clipScope}-mask-${clipCounter}`);
      const { width, reach, bounds } = shape.hollow;
      const along = (color: string, strokeWidth: number) => el('path', { d: shape.d, fill: 'none', stroke: color, 'stroke-width': n(strokeWidth), 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
      const path = emitPath(shape);
      return [
        el('mask', { id: maskId, maskUnits: 'userSpaceOnUse', x: n(bounds.x), y: n(bounds.y), width: n(bounds.width), height: n(bounds.height) }, [along('#fff', reach), along('#000', width)]),
        { ...path, attrs: { ...path.attrs, mask: `url(#${maskId})` } },
      ];
    }
    case 'text':
      return emitText(shape);
    case 'rich':
      return emitRichText(shape);
    case 'code':
      return emitCode(shape);
    case 'group': {
      const children = shape.children.flatMap(emitShape);
      if (shape.title) children.unshift(el('title', undefined, undefined, shape.title));
      const attrs: Record<string, string | number | undefined> = {};
      if (shape.opacity !== undefined) attrs.opacity = shape.opacity;
      const transforms: string[] = [];
      if (shape.translate) transforms.push(`translate(${n(shape.translate.x)} ${n(shape.translate.y)})`);
      // Keep ratios exact: rounding 16/24 to .67 would push a technology path past its bounds.
      if (shape.scale !== undefined && shape.scale !== 1) transforms.push(`scale(${shape.scale})`);
      if (transforms.length > 0) attrs.transform = transforms.join(' ');

      if (!shape.clip) return [el('g', attrs, children)];

      clipCounter += 1;
      const clipId = scopedId(`dc-${clipScope}-clip-${clipCounter}`);
      const clip = shape.clip;
      return [
        el(
          'clipPath',
          { id: clipId },
          'paths' in clip
            ? clip.paths.map((d) => el('path', { d }))
            : [
                el('rect', {
                  x: n(clip.x),
                  y: n(clip.y),
                  width: n(clip.w),
                  height: n(clip.h),
                  rx: clip.r === undefined ? undefined : n(clip.r),
                }),
              ],
        ),
        el('g', { ...attrs, 'clip-path': `url(#${clipId})` }, children),
      ];
    }
  }
}

export function emitDisplayList(list: DisplayList): SvgEl[] {
  return list.shapes.flatMap(emitShape);
}

/**
 * The one shadow in the design system, shared by every surface that has one. Spelled out as the
 * SVG 1.1 primitives (blur the alpha, offset it, colour it, lay the source on top) rather than
 * `feDropShadow`: that shorthand is Filter Effects 1, and the tools an exported diagram ends up in
 * — Inkscape, older Illustrator, LibreOffice, ImageMagick, a wiki's sanitiser — draw a shape with
 * no shadow at all, or nothing, when they meet it. Every browser draws the long form the same way.
 */
/**
 * The colour a shadow is cast in. A soft one is the theme's own. A deep one is meant to be seen:
 * the theme's words at a third on a light canvas, and near-black on a dark one, where anything
 * fainter is lost in the canvas.
 */
export function shadowColour(theme: Pick<Theme, 'name' | 'shadow' | 'text'>, depth: 'soft' | 'deep'): string {
  if (depth === 'soft') return theme.shadow;
  if (theme.name === 'dark') return 'rgba(0, 0, 0, 0.82)';
  const channel = (at: number) => parseInt(theme.text.slice(at, at + 2), 16);
  return `rgba(${channel(1)}, ${channel(3)}, ${channel(5)}, 0.3)`;
}

export function shadowFilter(color: string, depth: 'soft' | 'deep' = 'soft'): SvgEl {
  if (depth === 'deep') {
    // Two shadows, as a thing standing well clear of the sheet casts: a tight one where it meets
    // the paper and a wide one further out. The region is larger so neither is cut off.
    return el('filter', { id: scopedId(SHADOW_FILTER_ID), x: '-35%', y: '-35%', width: '170%', height: '200%' }, [
      el('feGaussianBlur', { in: 'SourceAlpha', stdDeviation: 1.6, result: 'near' }),
      el('feOffset', { in: 'near', dx: 0, dy: 1.5, result: 'nearOffset' }),
      el('feGaussianBlur', { in: 'SourceAlpha', stdDeviation: 7, result: 'far' }),
      el('feOffset', { in: 'far', dx: 0, dy: 8, result: 'farOffset' }),
      el('feFlood', { 'flood-color': color, 'flood-opacity': 1, result: 'color' }),
      el('feComposite', { in: 'color', in2: 'nearOffset', operator: 'in', result: 'nearShadow' }),
      el('feComposite', { in: 'color', in2: 'farOffset', operator: 'in', result: 'farShadow' }),
      el('feMerge', {}, [el('feMergeNode', { in: 'farShadow' }), el('feMergeNode', { in: 'nearShadow' }), el('feMergeNode', { in: 'SourceGraphic' })]),
    ]);
  }
  return el(
    'filter',
    // A soft lift, not an edge: wide enough to read as the shape resting just above the sheet, and
    // low enough that it never outlines it. The region leaves the blur room below a shallow shape
    // (a Queue is 48 tall) without growing the filtered area more than it must.
    { id: scopedId(SHADOW_FILTER_ID), x: '-25%', y: '-30%', width: '150%', height: '170%' },
    [
      el('feGaussianBlur', { in: 'SourceAlpha', stdDeviation: 3, result: 'blur' }),
      el('feOffset', { in: 'blur', dx: 0, dy: 2, result: 'offset' }),
      el('feFlood', { 'flood-color': color, 'flood-opacity': 1, result: 'color' }),
      el('feComposite', { in: 'color', in2: 'offset', operator: 'in', result: 'shadow' }),
      el('feMerge', {}, [el('feMergeNode', { in: 'shadow' }), el('feMergeNode', { in: 'SourceGraphic' })]),
    ],
  );
}
