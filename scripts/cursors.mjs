// The canvas's pointers, as drawings: the one source the cursor files and their variable sheet are
// made from (`npm run cursors`, scripts/render-cursors.mjs) and the tests check them against
// (tests/cursors.test.ts). Nothing here touches a file or a browser, so a test can import it.
//
// The pointer is an arrowhead with no tail and a back drawn as two curves, the way a pen turns a
// corner: it points like any pointer, and is not the system's. What it becomes is said by a small
// mark beside it or in its place, all from one hand: a dot when it has found something, a card when
// it holds one, a ring where a wire starts or lands, two corners facing apart to resize, four to
// frame the view. Two tones, a line and a contrasting edge, because a diagram's own style can make
// the canvas any colour.
//
// Every drawing is on a 32-unit sheet and cut down to `view`, the box that just holds it: browsers
// replace a custom cursor with the keyword after it wherever its box would leave the window, so a
// smaller box is a cursor that survives closer to the window's edge. `hot` is on the sheet; the
// hotspot a browser is told is `hot` less the view's corner.

/** Half the width of the contrasting edge round every stroke. */
const EDGE = 1.5;

/** `line` is the drawing, `edge` what surrounds it, `fill` the inside of a hollow thing, `live` the accent. */
export const TONES = {
  /** For light canvases. */
  ink: { line: '#14161a', edge: '#ffffff', fill: '#ffffff', live: '#149c8e' },
  /** For dark canvases. */
  paper: { line: '#f4f6f8', edge: '#14161a', fill: '#1c2027', live: '#5fd6c9' },
};

const round = (value) => Math.round(value * 100) / 100;

// ---- what a drawing is made of ------------------------------------------------------------------

/** An open stroke, edged. */
const line = (d, w = 2.3) => ({ kind: 'line', d, w });
/** A filled form, edged. `soft` rounds its corners by that much. */
const solid = (d, bare = false, soft = 0) => ({ kind: 'solid', d, bare, soft });
/** A hollow form: outlined, filled with the tone's own ground, edged. */
const shape = (d, w = 1.2) => ({ kind: 'shape', d, w });
/** The accent, filled. Always inside something edged, so it carries no edge of its own. */
const live = (d) => ({ kind: 'live', d });
/** A stroke in the accent. */
const liveLine = (d, w = 1.5) => ({ kind: 'liveLine', d, w });
/** A stroke over a hollow form. */
const detail = (d, w = 1.1) => ({ kind: 'detail', d, w });

const circle = (cx, cy, r) => `M${round(cx + r)} ${round(cy)}a${r} ${r} 0 1 1 ${-2 * r} 0a${r} ${r} 0 1 1 ${2 * r} 0Z`;

/** A right-angle corner whose vertex points along `degrees`. */
function corner(x, y, degrees, arm) {
  const at = (turn) => {
    const angle = ((degrees + 180 + turn) * Math.PI) / 180;
    return `${round(x + Math.cos(angle) * arm)} ${round(y + Math.sin(angle) * arm)}`;
  };
  return `M${at(45)}L${round(x)} ${round(y)}L${at(-45)}`;
}

/**
 * The pointer: an arrowhead whose two back edges curve in to a notch. The tip is drawn 0.7 in from
 * the hotspot because `SOFT` rounds every corner outwards by about that much along the diagonal.
 */
const SOFT = 0.9;
const POINTER = 'M4.7 4.7L22.6 11Q15.8 12.1 13.6 13.6Q12.1 15.8 11 22.6Z';
/** A small card in the pointer's wake: what it has hold of. */
const HELD = 'M18.5 16.5h6.5a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-6.5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2Z';

/** Four corners round the middle of the sheet, `reach` out from it. */
function frame(reach, arm, radius = 1.5) {
  const a = 16 - reach;
  const b = 16 + reach;
  return [
    line(`M${a} ${a + arm}V${a + radius}a${radius} ${radius} 0 0 1 ${radius}-${radius}H${a + arm}`),
    line(`M${b - arm} ${a}H${b - radius}a${radius} ${radius} 0 0 1 ${radius} ${radius}V${a + arm}`),
    line(`M${b} ${b - arm}V${b - radius}a${radius} ${radius} 0 0 1-${radius} ${radius}H${b - arm}`),
    line(`M${a + arm} ${b}H${a + radius}a${radius} ${radius} 0 0 1-${radius}-${radius}V${b - arm}`),
  ];
}

/** A pencil lying at 45 degrees with its lead on `tip`. */
function pencil(tip) {
  const at = (along, side) => `${round(tip[0] + Math.SQRT1_2 * (along + side))} ${round(tip[1] + Math.SQRT1_2 * (side - along))}`;
  const half = 2.7;
  const body = `M${tip[0]} ${tip[1]}L${at(6.2, -half)}L${at(24, -half)}L${at(24, half)}L${at(6.2, half)}Z`;
  return [
    shape(body),
    detail(`M${at(6.2, -half)}L${at(6.2, half)}`),
    liveLine(`M${at(19.6, -half)}L${at(19.6, half)}`, 1.6),
    solid(`M${tip[0]} ${tip[1]}L${at(2.6, -1.13)}L${at(2.6, 1.13)}Z`, true),
  ];
}

const RESIZE = [line(corner(5.5, 16, 180, 7.4), 2.5), line(corner(26.5, 16, 0, 7.4), 2.5)];

// ---- the family ---------------------------------------------------------------------------------

/**
 * Every pointer the canvas has, in the order the variable sheet lists them. `fallback` is the
 * keyword a browser shows where it will not show the drawing, and what a rule falls back to when
 * the family is off: it must mean the same thing.
 */
export const CURSORS = [
  { name: 'default', hot: [4, 4], view: [2, 2, 23, 23], fallback: 'default', parts: [solid(POINTER, false, SOFT)] },
  {
    name: 'hover',
    hot: [4, 4],
    view: [2, 2, 23, 23],
    fallback: 'pointer',
    parts: [solid(POINTER, false, SOFT), solid(circle(19.8, 19.8, 3.3)), live(circle(19.8, 19.8, 2))],
  },
  {
    name: 'move',
    hot: [4, 4],
    view: [2, 2, 28, 25],
    fallback: 'grabbing',
    parts: [solid(POINTER, false, SOFT), line(HELD, 1.8)],
  },
  { name: 'pan', hot: [16, 16], view: [5, 5, 22, 22], fallback: 'grab', parts: [...frame(7.5, 5), solid(circle(16, 16, 1.8))] },
  { name: 'panning', hot: [16, 16], view: [8, 8, 16, 16], fallback: 'grabbing', parts: [...frame(5.25, 4), solid(circle(16, 16, 2.1))] },
  {
    name: 'create',
    hot: [11, 11],
    view: [0, 0, 31, 29],
    fallback: 'crosshair',
    parts: [line('M11 3V8M11 14V19M3 11H8M14 11H19', 1.9), line('M19.5 18h7a2 2 0 0 1 2 2v4.5a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2V20a2 2 0 0 1 2-2Z', 1.8)],
  },
  {
    name: 'connect',
    hot: [8, 8],
    view: [1, 1, 25, 26],
    fallback: 'crosshair',
    parts: [line('M11.8 8H18a2.6 2.6 0 0 1 2.6 2.6V19', 2), solid('M16.9 18.4h7.4L20.6 24.6Z'), line(circle(8, 8, 3.8), 2.1)],
  },
  { name: 'connecting', hot: [16, 16], view: [9, 9, 14, 14], fallback: 'crosshair', parts: [line(circle(16, 16, 3.8), 2.1)] },
  { name: 'land', hot: [16, 16], view: [9, 9, 14, 14], fallback: 'crosshair', parts: [line(circle(16, 16, 3.8), 2.1), live(circle(16, 16, 2.6))] },
  { name: 'ew', hot: [16, 16], view: [2, 8, 28, 16], fallback: 'ew-resize', parts: RESIZE },
  { name: 'ns', hot: [16, 16], view: [8, 2, 16, 28], fallback: 'ns-resize', parts: RESIZE, turn: 90 },
  { name: 'nwse', hot: [16, 16], view: [5, 5, 22, 22], fallback: 'nwse-resize', parts: RESIZE, turn: 45 },
  { name: 'nesw', hot: [16, 16], view: [5, 5, 22, 22], fallback: 'nesw-resize', parts: RESIZE, turn: -45 },
  { name: 'pencil', hot: [4, 28], view: [1, 6, 25, 25], fallback: 'crosshair', parts: pencil([4, 28]) },
  { name: 'eraser', hot: [16, 16], view: [5, 5, 22, 22], fallback: 'cell', parts: [line(circle(16, 16, 8.5), 1.9)] },
  { name: 'precision', hot: [16, 16], view: [3, 3, 26, 26], fallback: 'crosshair', parts: [line('M16 5.5V12.5M16 19.5V26.5M5.5 16H12.5M19.5 16H26.5', 1.9)] },
];

export const TONE_NAMES = Object.keys(TONES);

/** The hotspot as a browser is told it: inside the cut-down picture, in CSS pixels. */
export function hotspotOf(cursor) {
  return [cursor.hot[0] - cursor.view[0], cursor.hot[1] - cursor.view[1]];
}

/** The file a drawing is kept in, beside the variable sheet. `scale` 2 is the picture for a 2x display. */
export function fileOf(cursor, tone, scale = 1) {
  return scale === 2 ? `${cursor.name}-${tone}-2x.png` : `${cursor.name}-${tone}.svg`;
}

function path(d, fill, stroke, width) {
  return `<path d="${d}" fill="${fill ?? 'none'}"${stroke ? ` stroke="${stroke}" stroke-width="${round(width)}"` : ''}/>`;
}

/**
 * One cursor as an SVG document. Edges first, under everything; then hollow forms as an outline
 * with their fill over it, so forms that overlap read as one outline; then the rest in order.
 */
export function svgOf(cursor, toneName, scale = 1) {
  const tone = TONES[toneName];
  let edges = '';
  let outlines = '';
  let fills = '';
  let top = '';
  for (const part of cursor.parts) {
    const { kind, d, w } = part;
    if (kind === 'line') {
      edges += path(d, null, tone.edge, w + 2 * EDGE);
      top += path(d, null, tone.line, w);
    } else if (kind === 'solid') {
      const soft = part.soft ?? 0;
      if (!part.bare) edges += path(d, tone.edge, tone.edge, 2 * EDGE + 2 * soft);
      top += soft ? path(d, tone.line, tone.line, 2 * soft) : path(d, tone.line);
    } else if (kind === 'shape') {
      edges += path(d, tone.edge, tone.edge, 2 * w + 2 * EDGE);
      outlines += path(d, tone.line, tone.line, 2 * w);
      fills += path(d, tone.fill);
    } else if (kind === 'live') top += path(d, tone.live);
    else if (kind === 'liveLine') top += path(d, null, tone.live, w);
    else top += path(d, null, tone.line, w);
  }
  const [x, y, width, height] = cursor.view;
  const turned = cursor.turn ? ` transform="rotate(${cursor.turn} 16 16)"` : '';
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width * scale}" height="${height * scale}" viewBox="${x} ${y} ${width} ${height}">` +
    `<g stroke-linecap="round" stroke-linejoin="round"${turned}>${edges}${outlines}${fills}${top}</g></svg>\n`
  );
}

const WHERE = {
  ink: ["[data-theme='light']", ".dc-editor[data-theme='light']"],
  paper: ["[data-theme='dark']", ".dc-editor[data-theme='dark']"],
};

/** Off for a finger, for forced colours, and for a person who asked for the system's own pointer. */
const FAMILY_ON = '(not (pointer: coarse)) and (not (forced-colors: active))';
const TWICE = ['(resolution: 2dppx)', '(-webkit-device-pixel-ratio: 2)'];

function block(toneName, value, indent) {
  const [root, editor] = WHERE[toneName];
  const selector = `${indent}:root:not([data-pointer='system'])${root},\n${indent}:root:not([data-pointer='system']) ${editor}`;
  const lines = CURSORS.map((cursor) => `${indent}  --dc-cursor-${cursor.name}: ${value(cursor)};`);
  return `${selector} {\n${lines.join('\n')}\n${indent}}`;
}

/**
 * The variable sheet, `src/styles/cursors.css`: one custom property a cursor, defined only where
 * the family is on, so a rule's `var(--dc-cursor-…, keyword)` is the keyword everywhere else.
 */
export function variableSheet() {
  const vector = (tone) => (cursor) => {
    const [x, y] = hotspotOf(cursor);
    return `url('./cursors/${fileOf(cursor, tone)}') ${x} ${y}, ${cursor.fallback}`;
  };
  const twice = (tone) => (cursor) => {
    const [x, y] = hotspotOf(cursor);
    return `-webkit-image-set(url('./cursors/${fileOf(cursor, tone, 2)}') 2x) ${x} ${y}, ${vector(tone)(cursor)}`;
  };
  return `/*
 * Generated by \`npm run cursors\` from scripts/cursors.mjs. Do not edit: change the drawings there.
 *
 * The canvas's own pointers, one custom property each. A rule asks for one with its keyword as the
 * fallback, \`cursor: var(--dc-cursor-connect, crosshair)\`, and nothing else names a cursor file.
 * They are defined only where the family is on: not for a finger, not under forced colours, and not
 * when the person asked for the system's pointer (\`data-pointer='system'\` on the root,
 * \`lib/pointerFamily.ts\`). Anywhere else the property is unset and the keyword is what shows.
 *
 * The tone follows the canvas: the editor's own theme where a diagram's style dresses it, else the
 * app's. Each drawing is a line and a contrasting edge, so either tone holds on any canvas colour.
 */
@media ${FAMILY_ON} {
${TONE_NAMES.map((tone) => block(tone, vector(tone), '  ')).join('\n\n')}
}

/*
 * A display at exactly 2x takes a picture drawn at 2x. Chromium and Firefox draw the SVG above at
 * any scale; WebKit before April 2026 (bug 310003) drew it at 1x and stretched it, and an
 * image-set of bitmaps is the form every WebKit has drawn sharp. The SVG stays second in the list
 * for the moment before the picture is decoded.
 */
@media ${TWICE.map((query) => `${FAMILY_ON} and ${query}`).join(',\n  ')} {
  @supports (cursor: -webkit-image-set(url('x.png') 2x) 0 0, auto) {
${TONE_NAMES.map((tone) => block(tone, twice(tone), '    ')).join('\n\n')}
  }
}
`;
}
