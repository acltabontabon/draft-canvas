import type {
  Accent,
  ArtifactKind,
  BoundaryPreset,
  ComponentKind,
  DatabaseKind,
  DraftNode,
  QueueKind,
  ServiceKind,
  TextAlign,
  TextRole,
} from '../document/types';
import type { DisplayList, RichTextShape, Shape, Stroke, TextRun } from '../render/displayList';
import { languageForFence, tokenizeCode } from '../render/code/highlight';
import { CODE_THEMES, colorForScope } from '../render/code/theme';
import { LANGUAGE_LABELS } from '../render/code/highlight';
import type { PersonalityProfile } from '../render/roughness/presets';
import { CORNER_SCALE, styleFrom, type ResolvedShape, type ResolvedStyle, type StyleInput } from '../render/style/resolve';
import { restyle } from '../render/style/restyle';
import { CONTRAST } from '../render/style/scheme';
import { artShapes, drawnBounds, isWords } from '../render/style/art';
import { artSlotOf, shapeKindOf } from '../document/style';
import { BOUNDARY_HEADER_HEIGHT } from '../document/boundaryHeader';
import { clusterCount } from '../document/boundaryKinds';
import { isFolded, type FoldedCard } from '../document/folding';
import { ADAPTER_BODY_INSET, ADAPTER_CUP, ADAPTER_PLUG, ARTIFACT_GLYPH_WIDTH, BALANCER_RING, FUNCTION_CUT, PARCEL_DEPTH_X, PARCEL_DEPTH_Y, DS_GLYPH_HEIGHT, DS_GLYPH_TOP, MODULE_GLYPH_WIDTH, PHONE_GLYPH_WIDTH, PORT_BALL, PORT_GLYPH_WIDTH, PROXY_GAP, PROXY_PLATE, SCHEDULER_GLYPH_WIDTH, SERVER_GLYPH_WIDTH, dataStoreGlyphTop, dataStoreScale, hasKindWord, isGlyphComponentKind, isGlyphServiceKind, isGlyphShape, setWordsMeasure } from '../document/dataStoreGeometry';
import { ACTOR_FIGURE_HEIGHT, ACTOR_FIGURE_REACH, ACTOR_FIGURE_TOP, setActorStanding } from '../document/actorGeometry';
import { queueTubeOf, tubeCapOf } from '../document/queueGeometry';
import { HATCH_STEP, HATCH_TOWARD_CANVAS, HATCH_WIDTH } from '../render/hatch';
import { roughenPath } from '../render/roughness/roughPath';
import { bowControlPoint, roughEllipsePath, roughRectOvershootPath, roughRectPath } from '../render/roughness/roughRect';
import { jitter } from '../render/roughness/seed';
import { accentOf, boundaryLine, LIGHT, type AccentPalette, type Theme } from '../render/theme/tokens';
import { FONTS, LINE_HEIGHTS, TEXT_SIZES, type FontSpec } from '../render/text/fonts';
import { DEFAULTS, LIMITS } from '../document/limits';
import { baselineOf, fitLabel, layoutRichText, layoutText, type RichBox, type RichRun, type TextLayout } from '../render/text/layout';
import type { CalloutKind } from '../render/text/markdown';
import { getMeasurer, type TextMeasurer } from '../render/text/measure';
import { contrast, mix } from '../lib/colour';
import { isArchitecture } from '../document/architectureShapes';
import { markerRail, RAIL_SIZE } from '../document/markerRail';
import { failureDomainLabel, roleLabel } from '../document/standing';
import { clamp } from '../lib/math';
import { boundaryLogo, boundaryProductWritten, nodeTechnologyIcon, technologyIconSnapshot, technologyMarkBounds, technologyWritten, TECHNOLOGY_MARK_SIZE, type TechnologyIconSnapshot } from './technology';
import { NOTE_ACCENTS, NOTE_LABELS } from './noteKinds';
import { describeSequence, naturalSequenceSize, sequenceFrame, sequenceLayoutOf, type SequenceKit } from './sequence';
import type { SequenceLayout } from '../sequence/layout';

/**
 * Turns a node from the document model into a display list.
 *
 * Every function here is pure: same node and context in, same shapes out. Nothing
 * reads the DOM, so node appearance is fully unit-testable and the exporter can
 * produce it without a browser.
 */

export interface DescribeContext {
  theme: Theme;
  measurer: TextMeasurer;
  /** How the diagram is drawn. Defaults to Clean, today's exact appearance, so every call site
   *  that only passes a theme keeps compiling and keeps producing byte-identical output. */
  style: ResolvedStyle;
  /** The look of the one shape being described, when its style gives it one. `describeNode` sets
   *  it; a caller never does. */
  shape?: ResolvedShape;
  technologyIcons: TechnologyIconSnapshot;
  /** The shape's technology is written beside its mark (`technologyWritten`), where its other words
   *  leave a line for it. `describeNode` sets it; a caller never does. */
  spareTechnology?: boolean;
  /** Sizes are made without a line for a written technology (`agent/place.ts`'s `balancedSize`):
   *  for a view too dense to hold one under every shape. Only a size's caller sets it. */
  leanWords?: boolean;
}

export function describeContext(theme: Theme, style: StyleInput = 'clean'): DescribeContext {
  return { theme, measurer: getMeasurer(), style: styleFrom(style), technologyIcons: technologyIconSnapshot() };
}

/**
 * The context a shape's size is worked out in.
 *
 * A size is stored in the file, so it must come out the same on every device: never from the
 * theme on screen, and never from how this device happens to draw. Everything that measures a
 * shape to size it, fit it or hit-test inside it asks here, so a style that changes what text
 * measures has one place to reach them all.
 */
export function sizingContext(): DescribeContext {
  return describeContext(LIGHT);
}

const PADDING = 12;

/**
 * Where a glyph stands in its box depends on how many lines its words take (`standingOf` in
 * `dataStoreGeometry.ts`), and only this module lays words out. It hands the geometry the count it
 * arrives at itself: the same font, width and line height `pinnedCaption` and `c4Detail` set them
 * in. Registered as the module loads, which touches nothing: the measurer is asked for only when a
 * count is.
 */
setWordsMeasure((text, width, part) => {
  const font = part === 'name' ? FONTS.nodeLabel : FONTS.nodeDescription;
  return layoutText(text, { font, maxWidth: width, lineHeight: font.size * LINE_HEIGHTS.label, measurer: getMeasurer() }).lines.length;
}, (node) => technologyWritten(node as DraftNode));
const CODE_HEADER_HEIGHT = 26;
const CODE_PADDING_X = 12;
const CODE_PADDING_Y = 8;
const NOTE_BAR_WIDTH = 3;
/** Vertical inset of a note's content from its top and bottom edge. */
const NOTE_PADDING_TOP = 10;
const NOTE_PADDING_BOTTOM = 8;
/**
 * Where a note stops growing on its own as its text gets longer (see `naturalNoteHeight`). Past
 * this the box stays put and the text is truncated with an ellipsis in read mode — a note that
 * kept growing with every line would push the architecture around it off the screen, which is
 * exactly backwards for an annotation. The user can always drag it taller by hand.
 */
export const NOTE_AUTO_MAX_HEIGHT = 320;

// A note's colour and tag by kind live in `noteKinds.ts`; re-exported here for this file's callers.
export { NOTE_ACCENTS, NOTE_LABELS };

/**
 * How each boundary kind says what it is — through its outline, its header and a small marker,
 * never through colour alone (colour is the user's, and every kind wears every accent, whatever
 * `boundaryKinds.ts` starts it with). They are one family: the same corner, inset, header row and type sizes, differing only in these few
 * deliberate places.
 *
 * - `dash`: the outline's stroke pattern (`undefined` = solid). Group's near-zero dash with round
 *   caps draws dots — the lightest line in the family. Network's dash-dot is the long-standing
 *   map notation for a perimeter.
 * - `header`: `plain` sets the title on the header row; `tab` puts it in a corner tab (Domain —
 *   the name *is* the point); `band` rules the header off from the contents (Deployment — a
 *   runtime scope reads as infrastructure with a label plate).
 * - `behind`: a second edge at the right and bottom, inside the box: a cluster is several machines
 *   run as one, drawn the way a Service with several instances is.
 * - `wash`: how much of the faint fill it has. A zone has none: it stands between a network and its
 *   subnets, and a third layer of tint there only muddied both.
 * - `caption`: the kind, after the title and quieter than it. The generic Boundary and Group have
 *   none — one means "no stated meaning", the other wants the least chrome possible.
 */
interface BoundaryStyle {
  dash?: number[];
  width: number;
  /** Group only — its outline sits back from the rest of the family on purpose. */
  strokeOpacity?: number;
  header: 'plain' | 'tab' | 'band';
  marker?: 'system' | 'network' | 'deployment' | 'cluster' | 'subnet' | 'public-subnet' | 'private-subnet';
  behind?: true;
  wash?: number;
  caption?: string;
  /** Group only — the title is muted along with the outline. */
  quietTitle?: boolean;
}

export const BOUNDARY_STYLES: Record<BoundaryPreset, BoundaryStyle> = {
  boundary: { dash: [6, 4], width: 1.25, header: 'plain' },
  group: { dash: [0.01, 4], width: 1.75, strokeOpacity: 0.85, header: 'plain', quietTitle: true },
  system: { width: 1.25, header: 'plain', marker: 'system', caption: 'SYSTEM' },
  domain: { dash: [9, 4], width: 1.25, header: 'tab', caption: 'DOMAIN' },
  network: { dash: [10, 4, 0.01, 4], width: 1.25, header: 'plain', marker: 'network', caption: 'NETWORK' },
  zone: { dash: [16, 6], width: 1.25, header: 'plain', wash: 0, caption: 'ZONE' },
  subnet: { width: 1, header: 'plain', marker: 'subnet', caption: 'SUBNET' },
  'public-subnet': { width: 1, header: 'plain', marker: 'public-subnet', caption: 'PUBLIC SUBNET' },
  'private-subnet': { width: 1, header: 'plain', marker: 'private-subnet', caption: 'PRIVATE SUBNET' },
  cluster: { width: 1.25, header: 'band', marker: 'cluster', behind: true, caption: 'CLUSTER' },
  deployment: { width: 1, header: 'band', marker: 'deployment', caption: 'DEPLOYMENT' },
};

/** How far a cluster's second edge shows past its first. */
const CLUSTER_BEHIND = 5;

/**
 * Sub-kind captions for Service/Database/Queue. Unlike a `NoteKind` (which
 * does change accent), these never touch `accentOf` — the base category
 * colour must keep dominating, so the variant only ever adds this small
 * corner caption, the same restrained treatment a boundary preset gets.
 * The default kind of Service and Database ("generic") renders no caption —
 * it means "unspecified," not a real subtype. Queue has no such placeholder:
 * `queue`/`topic`/`stream` are three equally specific kinds, so all three are
 * captioned.
 */
const SERVICE_KIND_LABELS: Partial<Record<ServiceKind, string>> = {
  api: 'API',
  worker: 'WORKER',
  external: 'EXTERNAL',
  scheduler: 'SCHEDULER',
  gateway: 'GATEWAY',
  'load-balancer': 'LOAD BALANCER',
  proxy: 'PROXY',
  'database-proxy': 'DATABASE PROXY',
  internet: 'INTERNET',
  'web-app': 'WEB APP',
  'mobile-app': 'MOBILE APP',
  function: 'FUNCTION',
  firewall: 'FIREWALL',
  server: 'SERVER',
};
/** `file` is the family's baseline, so it carries just its name: the sheet already says "a file". */
const ARTIFACT_KIND_LABELS: Partial<Record<ArtifactKind, string>> = {
  config: 'CONFIG',
  secret: 'SECRET',
  certificate: 'CERTIFICATE',
  package: 'PACKAGE',
  schema: 'SCHEMA',
  policy: 'POLICY',
  model: 'MODEL',
};
const DATABASE_KIND_LABELS: Partial<Record<DatabaseKind, string>> = {
  sql: 'SQL',
  nosql: 'NOSQL',
  cache: 'CACHE',
  'file-system': 'FILE SYSTEM',
  'object-storage': 'OBJECT STORAGE',
  'search-index': 'SEARCH INDEX',
  table: 'TABLE',
};
const QUEUE_KIND_LABELS: Record<QueueKind, string> = {
  queue: 'QUEUE',
  topic: 'TOPIC',
  stream: 'STREAM',
};

/**
 * The vertical room a `variantCaption` tag takes at the bottom of a node — its own line, its
 * bottom inset, and a little daylight above it. A tagged node's name is centred in the space
 * *above* this row, never in the whole box: centring in the whole box parks a long name ("Integration
 * Service", "External System") right on top of its own WORKER/EXTERNAL tag, the two a few pixels
 * apart and overlapping horizontally, so they read as one crowded line instead of a title and a
 * small tag beneath it. Reserving the row also means a name that would wrap into that row is
 * kept to one line instead (`centredLabel`'s `maxLines` follows the available height).
 */
const TAG_ROW_GAP = 2;
function tagRow(inset = 5): number {
  return FONTS.variantTag.size * LINE_HEIGHTS.label + inset + TAG_ROW_GAP;
}

/**
 * A small, muted corner tag — the one shared visual for every node variant. `inset` only exists
 * for a shape whose own silhouette intrudes on the default bottom-right corner (Adapter's notch,
 * Worker's back card, External's frame); every other caller keeps the plain 7/5 default.
 */
function variantCaption(
  node: DraftNode,
  ctx: DescribeContext,
  label: string,
  color: string,
  inset: { right?: number; bottom?: number } = {},
): Shape[] {
  const layout = layoutText(label, {
    font: FONTS.variantTag,
    maxWidth: Math.max(16, node.width - 12),
    lineHeight: FONTS.variantTag.size * LINE_HEIGHTS.label,
    maxLines: 1,
    measurer: ctx.measurer,
  });
  return [
    {
      t: 'text',
      x: node.width - (inset.right ?? 7),
      y: node.height - layout.height - (inset.bottom ?? 5),
      layout,
      font: FONTS.variantTag,
      fill: color,
      align: 'end',
    },
  ];
}

/* ------------------------------------------------------------ C4 detail -- */

/** Space between a name and the C4 detail under it, and between the detail's own two parts. */
const C4_NAME_GAP = 3;
const C4_PART_GAP = 2;
/** Room above and below a centred name-and-detail block. */
const C4_BLOCK_PAD = 14;

function hasC4Text(node: DraftNode): boolean {
  return Boolean(node.technology || node.description);
}

/**
 * A shape's C4 detail — `[technology]`, then the description — laid out for `maxWidth`, keeping to
 * `maxHeight`. The description gives up lines first (then ellipsis); the technology line, one line
 * by definition, only goes when there is no room for it at all. `null` when the node has neither.
 */
interface C4Detail {
  height: number;
  place(x: number, y: number, align: 'middle' | 'start'): Shape[];
}

function c4Detail(node: DraftNode, ctx: DescribeContext, maxWidth: number, maxHeight: number): C4Detail | null {
  if (!hasC4Text(node)) return null;
  const techFont = FONTS.nodeTechnology;
  const bodyFont = FONTS.nodeDescription;
  const techLineHeight = techFont.size * LINE_HEIGHTS.label;
  const bodyLineHeight = bodyFont.size * LINE_HEIGHTS.label;
  const techLine = () =>
    layoutText(`[${node.technology}]`, {
      font: techFont,
      maxWidth,
      lineHeight: techLineHeight,
      maxLines: 1,
      measurer: ctx.measurer,
    });
  const bodyIn = (height: number) => {
    const lines = Math.floor(height / bodyLineHeight);
    return node.description && lines >= 1
      ? layoutText(node.description, { font: bodyFont, maxWidth, lineHeight: bodyLineHeight, maxLines: lines, measurer: ctx.measurer })
      : undefined;
  };
  let tech: ReturnType<typeof techLine> | undefined;
  let body: ReturnType<typeof bodyIn>;
  if (ctx.spareTechnology) {
    // Written beside its mark: the description is laid out as it is without it, and the technology
    // takes a line only where one is left over, whole. A box sized before technologies were written
    // shows exactly the description it showed, never a line less of it.
    body = bodyIn(maxHeight);
    const left = maxHeight - (body ? body.height + C4_PART_GAP : 0);
    const line = node.technology && left >= techLineHeight ? techLine() : undefined;
    tech = line && !line.truncated ? line : undefined;
  } else {
    tech = node.technology && maxHeight >= techLineHeight ? techLine() : undefined;
    body = bodyIn(maxHeight - (tech ? tech.height + (node.description ? C4_PART_GAP : 0) : 0));
  }
  if (!tech && !body) return null;
  const height = (tech?.height ?? 0) + (tech && body ? C4_PART_GAP : 0) + (body?.height ?? 0);
  return {
    height,
    place(x, y, align) {
      const shapes: Shape[] = [];
      if (tech) shapes.push({ t: 'text', x, y, layout: tech, font: techFont, fill: ctx.theme.textMuted, align });
      if (body) {
        const top = y + (tech ? tech.height + C4_PART_GAP : 0);
        shapes.push({ t: 'text', x, y: top, layout: body, font: bodyFont, fill: ctx.theme.textMuted, align });
      }
      return shapes;
    },
  };
}

/**
 * How much height the C4 detail would like, uncapped — what a name is kept clear of before it may
 * take a second line. One description line is always claimed for when there is a description, so a
 * long name can never crowd it out entirely.
 */
function c4Reserve(node: DraftNode): number {
  if (!hasC4Text(node)) return 0;
  const tech = node.technology ? FONTS.nodeTechnology.size * LINE_HEIGHTS.label : 0;
  const body = node.description ? FONTS.nodeDescription.size * LINE_HEIGHTS.label : 0;
  return C4_NAME_GAP + tech + (tech && body ? C4_PART_GAP : 0) + body;
}

/**
 * The colour of a name written under a drawing, on the canvas rather than on the shape's fill: the
 * accent's own word colour where it reads there, else the canvas's words. An accent's words are
 * checked against its fill; on a canvas of middling tone (a style's own blue or grey) they once
 * stood at 2:1 under every Data Store, Queue, Actor and glyph Service.
 */
function nameOnCanvas(palette: AccentPalette, ctx: DescribeContext): string {
  return contrast(palette.text, ctx.theme.canvas) >= CONTRAST.text ? palette.text : ctx.theme.text;
}

/**
 * Name + kind, stacked as two lines pinned a fixed gap under a compact glyph
 * — the same treatment `queue()` has always given Queue/Topic/Stream,
 * factored out so the Data Store family's own compact-glyph kinds (NoSQL,
 * Cache, Search/Index) can share it. Unlike a band-centred caption, a
 * missing name still shows the kind alone — every one of this pattern's
 * kinds is "equally specific" the way Queue's three are, with no "generic,
 * unspecified" placeholder to fall back to.
 *
 * In a box made too small for both, the kind is what goes: the drawing says it already, and the
 * word used to hang below the shape or be struck through by its frame. The name keeps the lines it
 * has with the kind there, so a box is found too small for its name at the same size either way.
 */
function pinnedCaption(
  node: DraftNode,
  ctx: DescribeContext,
  options: { top: number; kindLabel: string; nameColor: string },
): Shape[] {
  const maxWidth = Math.max(16, node.width - PADDING * 2);
  const kindFont = FONTS.variantTag;
  const kindLayout = layoutText(options.kindLabel, {
    font: kindFont,
    maxWidth,
    lineHeight: kindFont.size * LINE_HEIGHTS.label,
    maxLines: 1,
    measurer: ctx.measurer,
  });
  // Capitals, so what has to be inside is down to the baseline and a hair under it.
  const kindAt = (y: number): Shape[] =>
    y + baselineOf(kindLayout, 0) + 2 > node.height
      ? []
      : [{ t: 'text', x: node.width / 2, y, layout: kindLayout, font: kindFont, fill: ctx.theme.textMuted, align: 'middle' }];
  const text = node.text ?? '';
  const nameGap = 2;
  if (!text.trim()) return kindAt(options.top);
  // Pinned, not centred: the caption grows down from `top` rather than filling a band with a
  // known bottom, so the fit ceiling is simply whatever room is left to the node's own edge.
  const bottomMargin = 4;
  const available = Math.max(0, node.height - options.top - bottomMargin);
  const { layout: nameLayout, font: nameFont } = fitLabel(text, {
    font: FONTS.nodeLabel,
    minFontSize: TEXT_SIZES.nodeLabelMin,
    maxWidth,
    maxHeight: Math.max(0, available - nameGap - kindLayout.height - c4Reserve(node)),
    lineHeightRatio: LINE_HEIGHTS.label,
    measurer: ctx.measurer,
  });
  const kindTop = options.top + nameLayout.height + nameGap;
  const detailTop = kindTop + kindLayout.height + C4_NAME_GAP;
  const detail = c4Detail(node, ctx, maxWidth, node.height - bottomMargin - detailTop);
  return [
    {
      t: 'text',
      x: node.width / 2,
      y: options.top,
      layout: nameLayout,
      font: nameFont,
      fill: options.nameColor,
      align: 'middle',
      role: 'label',
      labelWidth: maxWidth,
    },
    ...kindAt(kindTop),
    ...(detail ? detail.place(node.width / 2, detailTop, 'middle') : []),
  ];
}

export function describeNode(node: DraftNode, ctx: DescribeContext): DisplayList {
  const icon = nodeTechnologyIcon(node, ctx.technologyIcons);
  // What the style says about this kind of shape, looked up once and carried to whichever helpers
  // draw it. A sequence describes its participants through here too, each with its own look, so an
  // outer shape's is never left on the context for an inner one.
  const look = ctx.style.shape(node);
  const own = look.plain ? (ctx.shape ? { ...ctx, shape: undefined } : ctx) : { ...ctx, shape: look };
  // This is a display projection only: the full technology (and its version) stays in the file,
  // the inspector and reads. Unrecognized or mixed stacks use the neutral technology mark.
  // …except the name of a technology that has no logo of its own, which is written as well
  // (`technologyWritten`): the plain mark alone says only that something was typed.
  const written = technologyWritten(node);
  const shapes = restyle(withArt(node, own, shapesFor(icon && !written ? { ...node, technology: undefined } : node, written ? { ...own, spareTechnology: true } : own)), look);
  const mark = technologyMarkBounds(node, ctx.technologyIcons);
  if (icon && mark) {
    shapes.push({
      t: 'group',
      title: node.technology,
      translate: { x: mark.x, y: mark.y },
      scale: TECHNOLOGY_MARK_SIZE / 24,
      children: [{ t: 'path', d: icon.path, fill: ctx.theme.textMuted }],
    });
  }
  const proposed = node.proposed === true && isArchitecture(node);
  const words = railWords(node, ctx, proposed, Boolean(icon && mark));
  const drawn = proposed ? hatched(shapes, ctx, 1) : shapes;
  return { width: node.width, height: node.height, shapes: words.length > 0 ? [...drawn, ...words] : drawn };
}

/**
 * `node` as it is measured: without what is drawn above it. A proposed drawing's treatment and the
 * words in its rail are how a shape looks and what it stands as, never what its box has to hold.
 */
function asMeasured(node: DraftNode): DraftNode {
  if (!node.proposed && !node.standsAs && !node.succession) return node;
  return { ...node, proposed: undefined, standsAs: undefined, succession: undefined, successionOrder: undefined };
}

/* ------------------------------------------------------------- proposed -- */

/** How far a proposed drawing's fill is taken toward the canvas: an outline with a wash, not a surface. */
const PROPOSED_WASH = 0.62;
/** The word, in the caption style a kind is named in (`variantCaption`). */
export const PROPOSED_WORD = 'PROPOSED';

/**
 * A proposed drawing: the same drawing as an outline over a washed, hatched fill (`hatched`), and
 * the word "proposed" at the left end of the marker rail (`railWords`, `document/markerRail.ts`). Only how it looks
 * changes: every shape keeps its place and outline, so the size, anchors and routing are exactly
 * those of the drawing as it exists, and nothing here is measured but the one word. Neither dashes
 * nor colour alone say it: a dash means how a connector is read, and colour is the person's. The
 * hatching follows the drawing's own silhouette (a clip of the shapes its fill covers), so a
 * cylinder, a person or a style's own artwork is hatched inside its outline and nowhere else.
 */

/**
 * `shapes` with every fill washed toward the canvas and hatching laid over them, under the words.
 * A group that draws part of the shape (a glyph scaled into its box) is treated in its own units,
 * so its hatching keeps the same spacing and weight on screen; a group that carries a title (the
 * technology mark) is a mark, not the drawing, and is left as it is.
 */
function hatched(shapes: Shape[], ctx: DescribeContext, scale: number): Shape[] {
  const canvas = ctx.theme.canvas;
  const silhouettes: string[] = [];
  const bodies: Shape[] = [];
  let outline: string | undefined;
  const washed = shapes.map((shape): Shape => {
    if (shape.t === 'group') {
      if (shape.title !== undefined) return shape;
      const children = hatched(shape.children, ctx, scale * (shape.scale ?? 1));
      return children === shape.children ? shape : { ...shape, children };
    }
    if (shape.t !== 'rect' && shape.t !== 'ellipse' && shape.t !== 'path') return shape;
    if (!shape.fill || shape.fill === 'none' || shape.fill === 'transparent') return shape;
    silhouettes.push(silhouetteOf(shape));
    bodies.push(shape);
    outline ??= shape.stroke?.color;
    return { ...shape, fill: mix(shape.fill, canvas, PROPOSED_WASH) };
  });
  const bounds = silhouettes.length > 0 ? drawnBounds(bodies) : undefined;
  if (!bounds) return washed.some((shape, index) => shape !== shapes[index]) ? washed : shapes;
  const hatch: Shape = {
    t: 'group',
    clip: { paths: silhouettes },
    children: [{ t: 'path', d: hatchPath(bounds, HATCH_STEP / scale), fill: 'none', stroke: { color: mix(outline ?? ctx.theme.textMuted, canvas, HATCH_TOWARD_CANVAS), width: HATCH_WIDTH / scale } }],
  };
  // Over the fills and under the words: placed before the first word or mark drawn after the drawing.
  const out: Shape[] = [];
  let placed = false;
  for (const shape of washed) {
    if (!placed && (shape.t === 'text' || shape.t === 'rich' || (shape.t === 'group' && shape.title !== undefined))) {
      out.push(hatch);
      placed = true;
    }
    out.push(shape);
  }
  if (!placed) out.push(hatch);
  return out;
}

/** The outline of a filled shape, as path data for a clip. */
function silhouetteOf(shape: Extract<Shape, { t: 'rect' | 'ellipse' | 'path' }>): string {
  if (shape.t === 'path') return shape.d;
  if (shape.t === 'ellipse') {
    const { cx, cy, rx, ry } = shape;
    return `M ${cx - rx} ${cy} A ${rx} ${ry} 0 1 0 ${cx + rx} ${cy} A ${rx} ${ry} 0 1 0 ${cx - rx} ${cy} Z`;
  }
  const { x, y, w, h } = shape;
  const r = Math.max(0, Math.min(shape.r ?? 0, w / 2, h / 2));
  if (r === 0) return `M ${x} ${y} H ${x + w} V ${y + h} H ${x} Z`;
  return `M ${x + r} ${y} H ${x + w - r} A ${r} ${r} 0 0 1 ${x + w} ${y + r} V ${y + h - r} A ${r} ${r} 0 0 1 ${x + w - r} ${y + h} H ${x + r} A ${r} ${r} 0 0 1 ${x} ${y + h - r} V ${y + r} A ${r} ${r} 0 0 1 ${x + r} ${y} Z`;
}

/** Lines at 45° across `box`, one path, for the clip to keep inside the drawing. */
function hatchPath(box: { x: number; y: number; w: number; h: number }, step: number): string {
  const parts: string[] = [];
  const left = Math.floor(box.x);
  const top = Math.floor(box.y);
  const right = Math.ceil(box.x + box.w);
  const bottom = Math.ceil(box.y + box.h);
  const height = bottom - top;
  for (let x = left - height; x <= right; x += step) parts.push(`M ${round2(x)} ${bottom} L ${round2(x + height)} ${top}`);
  return parts.join(' ');
}

const round2 = (value: number): number => Math.round(value * 100) / 100;

/** A role's mark: the dot a shape that holds the work wears, the ring of one in line for it. */
const STANDING_MARK_R = 3;
/** Between the mark and the words beside it. */
const STANDING_MARK_GAP = 5;
/** The least room the row's words are set in, however crowded the rail. */
const RAIL_WORDS_MIN = 64;

/**
 * The words above a drawing's top-left corner, where the marker rail starts its row: that it is
 * proposed, and the role it stands as among others like it (`DraftNode.standsAs`), on one line.
 *
 * A role is drawn as written, in the caption style a kind is named in. Before it sits a mark read
 * from what was said about the part's place (`DraftNode.succession`), never from the word: a dot
 * for the one that holds the work, a ring for one in line to take it over, with its place where it
 * has one. So "PRIMARY" on a shape nobody said holds the work wears no dot, and a custom role reads
 * exactly as a known one does. Neither is a colour: both are the quiet ink the row's words use.
 *
 * Only how the drawing looks changes: the row is above the box (`markerRail`), so the shape's size,
 * anchors and routing are those of the drawing without it, and nothing here is measured but the
 * one line. The words take the room the rail's marks leave, and are cut with an ellipsis before
 * they would run under a mark.
 */
function railWords(node: DraftNode, ctx: DescribeContext, proposed: boolean, technologyMark: boolean): Shape[] {
  if (node.type === 'group') return node.failureDomain ? failureScopeWord(node, ctx) : [];
  const part = isArchitecture(node);
  const role = part && node.standsAs ? roleLabel(node.standsAs) : undefined;
  const place = part && node.standsWith ? node.succession : undefined;
  const marked = place === 'holds' || place === 'candidate';
  if (!proposed && !role && !marked) return [];
  const font = FONTS.variantTag;
  const lineHeight = font.size * LINE_HEIGHTS.label;
  // Quiet words are held to 3:1 on a style's canvas (`CONTRAST.muted`); these are small type, and
  // the only thing that says the drawing is proposed or what it stands as, so they are held to the
  // floor for words.
  const fill = contrast(ctx.theme.textMuted, ctx.theme.canvas) >= CONTRAST.text ? ctx.theme.textMuted : ctx.theme.text;
  if (!role && !marked) {
    // The word alone, set as it always was.
    const at = markerRail(node, { proposed: true }).proposed!;
    const layout = layoutText(PROPOSED_WORD, { font, maxWidth: Math.max(node.width, 80), lineHeight, maxLines: 1, measurer: ctx.measurer });
    return [{ t: 'text', x: at.x, y: at.y + (RAIL_SIZE - layout.height) / 2, layout, font, fill, align: 'start' }];
  }
  // An open point's tab is root data this drawing cannot see, so its slot is always left free.
  const at = markerRail(node, { technology: technologyMark, attachments: node.attachments?.length ?? 0, openPoints: true, words: true }).words!;
  const order = place === 'candidate' && node.successionOrder ? String(node.successionOrder) : undefined;
  const text = [proposed ? PROPOSED_WORD : undefined, role, order].filter(Boolean).join(' · ');
  const indent = marked ? STANDING_MARK_R * 2 + STANDING_MARK_GAP : 0;
  const shapes: Shape[] = [];
  if (marked) {
    const centre = { cx: at.x + STANDING_MARK_R + 0.5, cy: at.y + RAIL_SIZE / 2, rx: STANDING_MARK_R, ry: STANDING_MARK_R };
    shapes.push(place === 'holds' ? { t: 'ellipse', ...centre, fill } : { t: 'ellipse', ...centre, stroke: { color: fill, width: 1.2 } });
  }
  if (text) {
    const layout = layoutText(text, { font, maxWidth: Math.max(RAIL_WORDS_MIN, at.width - indent), lineHeight, maxLines: 1, measurer: ctx.measurer });
    shapes.push({ t: 'text', x: at.x + indent, y: at.y + (RAIL_SIZE - layout.height) / 2, layout, font, fill, align: 'start' });
  }
  // One titled group, as the technology mark is: a mark on the drawing, not part of its outline,
  // and said in words to whoever cannot make out a dot from a ring.
  return [{ t: 'group', title: standingTitle(node.standsAs, place, node.successionOrder), children: shapes }];
}

/** How far the words above a drawing's top-left corner reach along the row: 0 for one that has none. */
export function cornerWordsWidth(node: DraftNode, ctx: DescribeContext): number {
  if (node.type === 'group' ? !node.failureDomain : !node.proposed && !node.standsAs && !node.succession) return 0;
  const mark = nodeTechnologyIcon(node, ctx.technologyIcons) && technologyMarkBounds(node, ctx.technologyIcons);
  const reach = (shapes: readonly Shape[]): number =>
    Math.max(0, ...shapes.map((shape) => (shape.t === 'text' ? shape.x + shape.layout.width : shape.t === 'ellipse' ? shape.cx + shape.rx : shape.t === 'group' ? reach(shape.children) : 0)));
  return reach(railWords(node, ctx, node.proposed === true && isArchitecture(node), Boolean(mark)));
}

/**
 * The scope a Boundary fails in, above its top-left corner where a shape's role is written: a small
 * frame, then the word ("ZONE", "REGION", or the person's own). In the rail rather than the header,
 * so it is never the thing dropped when a title runs long, and never moves the title or what the
 * Boundary holds.
 */
function failureScopeWord(node: DraftNode, ctx: DescribeContext): Shape[] {
  const font = FONTS.variantTag;
  const lineHeight = font.size * LINE_HEIGHTS.label;
  const fill = contrast(ctx.theme.textMuted, ctx.theme.canvas) >= CONTRAST.text ? ctx.theme.textMuted : ctx.theme.text;
  const at = markerRail(node, { words: true }).words!;
  const size = STANDING_MARK_R * 2;
  const top = at.y + (RAIL_SIZE - size) / 2;
  const indent = size + STANDING_MARK_GAP;
  const word = failureDomainLabel(node.failureDomain!);
  const layout = layoutText(word.toUpperCase(), { font, maxWidth: Math.max(RAIL_WORDS_MIN, at.width - indent), lineHeight, maxLines: 1, measurer: ctx.measurer });
  return [
    {
      t: 'group',
      title: `${word}: what is inside fails together`,
      children: [
        // Two opposite corners of a frame: the mark the Boundary's own corners repeat at full size.
        { t: 'path', d: `M${at.x + 0.5} ${top + size * 0.6} L${at.x + 0.5} ${top} L${at.x + 0.5 + size * 0.6} ${top}`, fill: 'none', stroke: { color: fill, width: 1.3, linecap: 'round' } },
        { t: 'path', d: `M${at.x + 0.5 + size} ${top + size * 0.4} L${at.x + 0.5 + size} ${top + size} L${at.x + 0.5 + size * 0.4} ${top + size}`, fill: 'none', stroke: { color: fill, width: 1.3, linecap: 'round' } },
        { t: 'text', x: at.x + indent + 1, y: at.y + (RAIL_SIZE - layout.height) / 2, layout, font, fill, align: 'start' },
      ],
    },
  ];
}

/** What a role's mark says, in words: "Primary: holds the work", "Standby: next in line (1)". */
function standingTitle(standsAs: string | undefined, place: DraftNode['succession'], order: number | undefined): string {
  const said = place === 'holds' ? 'holds the work' : place === 'candidate' ? `can take over${order ? ` (${order})` : ''}` : undefined;
  const role = standsAs ? standsAs.charAt(0).toUpperCase() + standsAs.slice(1) : undefined;
  return role && said ? `${role}: ${said}` : role ?? (said ? said.charAt(0).toUpperCase() + said.slice(1) : '');
}

/**
 * A shape with its style's own drawing in place of the built-in one, where the style gives it one.
 *
 * Only the drawing changes. The words the shape's describer laid out stay exactly where they are,
 * and the drawing goes into the box the built-in one took up, so the shape is the same size, its
 * name is where it was, and a connector meets it where it always did. A `glyph` shape (a picture
 * with its name beneath) keeps the drawing's proportions; a `body` shape (a box with its name in
 * it) is filled by it.
 */
function withArt(node: DraftNode, ctx: DescribeContext, shapes: Shape[]): Shape[] {
  const art = ctx.shape?.art;
  if (!art) return shapes;
  const slot = artSlotOf(node.type, shapeKindOf(node));
  if (!slot) return shapes;
  const box = drawnBounds(shapes) ?? { x: 0, y: 0, w: node.width, h: node.height };
  const drawing = artShapes(art, box, ctx.shape?.fit ?? (slot === 'glyph' ? 'contain' : 'stretch'), accentOf(ctx.theme, node.accent), ctx.theme);
  return [...drawing, ...shapes.filter(isWords)];
}

/** What a sequence borrows from here — see `SequenceKit` — so its heads are these same shapes. */
const SEQUENCE_KIT: SequenceKit = {
  describe: (node, ctx) => describeNode(node, ctx),
  naturalSize: (node, ctx, bounds) => naturalArchitectureSize(node, ctx, bounds),
  outline: (seedId, ctx, rect, paint) => outlineShape(seedId, ctx, rect, paint),
};

/** Where everything in a sequence node is drawn, at its current box. */
export function sequenceLayoutFor(node: Pick<DraftNode, 'sequence' | 'text' | 'width' | 'height'>, ctx: DescribeContext): SequenceLayout {
  return sequenceLayoutOf(node, ctx, SEQUENCE_KIT);
}

/** The size a sequence needs to show everything it holds. */
export function naturalSequenceSizeFor(node: Pick<DraftNode, 'sequence' | 'text'>, ctx: DescribeContext): { width: number; height: number } {
  return naturalSequenceSize(node, ctx, SEQUENCE_KIT);
}

/** A sequence's frame alone, and a few of its messages alone: what presentation lights and redraws. */
export function describeSequenceFrame(node: DraftNode, ctx: DescribeContext): Shape[] {
  return sequenceFrame(node, ctx, SEQUENCE_KIT);
}
export function describeSequenceMessages(node: DraftNode, ctx: DescribeContext, only: ReadonlySet<string>): Shape[] {
  return describeSequence(node, ctx, SEQUENCE_KIT, { only });
}

function shapesFor(node: DraftNode, ctx: DescribeContext): Shape[] {
  switch (node.type) {
    case 'code':
      return codeCard(node, ctx);
    case 'note':
      return note(node, ctx);
    case 'text':
      return freeText(node, ctx);
    case 'group':
      return group(node, ctx);
    case 'ellipse':
      return ellipse(node, ctx);
    case 'database':
      return database(node, ctx);
    case 'queue':
      return queue(node, ctx);
    case 'actor':
      return actor(node, ctx);
    case 'service':
      return replicated(node, ctx);
    case 'component':
      return component(node, ctx);
    case 'artifact':
      return artifact(node, ctx);
    case 'sequence':
      return describeSequence(node, ctx, SEQUENCE_KIT);
    default:
      // Defensive fallback for a node type that somehow bypassed
      // `document/validate.ts` — every valid `DraftNodeType` is handled above.
      return box(node, ctx, 8);
  }
}

/* ------------------------------------------------------------- primitives -- */

function centredLabel(
  node: DraftNode,
  ctx: DescribeContext,
  options: { top: number; bottom: number; color: string; left?: number; right?: number } = {
    top: 0,
    bottom: 0,
    color: '',
  },
): Shape[] {
  const text = node.text ?? '';
  if (!text.trim()) return [];

  const palette = accentOf(ctx.theme, node.accent);
  // `left`/`right` carve horizontal room out of the label's band without moving the node's own
  // geometry — what a kind with a left-hand glyph (Service's cube, Component's plug) needs so the
  // name centres in the space *beside* the icon rather than sliding underneath it.
  const left = options.left ?? 0;
  const right = options.right ?? 0;
  const maxWidth = Math.max(16, node.width - PADDING * 2 - left - right);
  // A name with C4 detail under it is a block that can fill the shape: kept clear of the kind's own
  // chrome at the top (a cap, window dots) and of the bottom edge.
  const pad = hasC4Text(node) ? C4_BLOCK_PAD : 0;
  const available = node.height - options.top - options.bottom - pad * 2;

  const { layout, font } = fitLabel(text, {
    font: FONTS.nodeLabel,
    minFontSize: TEXT_SIZES.nodeLabelMin,
    maxWidth,
    maxHeight: available - c4Reserve(node),
    lineHeightRatio: LINE_HEIGHTS.label,
    measurer: ctx.measurer,
  });
  // With C4 detail, name and detail are one block, centred together in the band.
  const detail = c4Detail(node, ctx, maxWidth, available - layout.height - C4_NAME_GAP);
  const blockHeight = layout.height + (detail ? C4_NAME_GAP + detail.height : 0);
  const x = left + (node.width - left - right) / 2;
  const top = options.top + pad + (available - blockHeight) / 2;

  return [
    {
      t: 'text',
      x,
      y: top,
      layout,
      font,
      fill: options.color || palette.text,
      align: 'middle',
      role: 'label',
      labelWidth: maxWidth,
    },
    ...(detail ? detail.place(x, top + layout.height + C4_NAME_GAP, 'middle') : []),
  ];
}

/**
 * A body's corner in the shape's style: the built-in radius, made sharper or rounder. For the
 * outline of a box that holds a name or content, never for the small parts of a glyph, which keep
 * the proportions they were drawn with. Unchanged when the style says nothing, so Clean's output
 * is the bytes it always was.
 */
function corner(ctx: DescribeContext, r: number): number {
  return ctx.shape ? r * CORNER_SCALE[ctx.shape.corners] : r;
}

function surfaceStroke(ctx: DescribeContext, node: DraftNode): Stroke {
  return { color: accentOf(ctx.theme, node.accent).line, width: 1.5 };
}

/**
 * A rounded-rect outline that stays a plain `RectShape` at Clean (so Clean's
 * emitted SVG element type never changes) and switches to a jittered
 * `PathShape` the moment Draft/Sketch's `outline` or `bow` is above zero —
 * see `render/roughness/roughRect.ts`. Shared by every node whose outline is
 * a plain rounded rectangle: `box`, `note`, `group`, `codeCard`, `service`,
 * and actor's container/system-glyph/device-glyph.
 *
 * `boost` scales both axes together for a primitive that wants more presence
 * than an ordinary node at the same preset — only `group()`/Boundary uses it.
 */
function outlineShape(
  seedId: string,
  ctx: DescribeContext,
  rect: { x: number; y: number; w: number; h: number; r: number },
  paint: { fill?: string; opacity?: number; stroke?: Stroke; shadow?: boolean },
  boost = 1,
): Shape {
  const profile = ctx.style.hand;
  const outlineAmp = profile.outline * boost;
  const bowAmp = profile.bow * boost;
  // A caller's fixed corner radius (8 for most shapes, 12 for a Boundary) is never checked
  // against the rect it's drawn in — at the schema's minimum node size, half the shorter side can
  // be smaller than that. Clamped once here, the one shared choke point every rounded-rect outline
  // goes through, rather than at each of `box`/`service`/`group`/etc.'s call sites. A no-op at any
  // normal node size, where `r` is already well under `w/2`/`h/2`.
  const r = Math.min(rect.r, rect.w / 2, rect.h / 2);
  if (outlineAmp === 0 && bowAmp === 0) {
    return { t: 'rect', x: rect.x, y: rect.y, w: rect.w, h: rect.h, r, ...paint };
  }
  return {
    t: 'path',
    d: roughRectPath(rect.x, rect.y, rect.w, rect.h, r, seedId, outlineAmp, bowAmp),
    ...paint,
  };
}

/**
 * A hand-built closed outline (a notch, a socket, a chevron — silhouettes `outlineShape`'s rounded
 * rect can't express) put through the same wobble every other node gets, so at Draft and Sketch it
 * doesn't sit crisp among shapes that were drawn by hand. A no-op at Clean.
 */
function roughOutline(d: string, seedId: string, ctx: DescribeContext): string {
  const profile = ctx.style.hand;
  return roughenPath(d, seedId, profile.outline, profile.bow);
}

function box(node: DraftNode, ctx: DescribeContext, radius: number): Shape[] {
  const palette = accentOf(ctx.theme, node.accent);
  return [
    outlineShape(
      node.id,
      ctx,
      { x: 0.75, y: 0.75, w: node.width - 1.5, h: node.height - 1.5, r: corner(ctx, radius) },
      { fill: palette.fill, stroke: surfaceStroke(ctx, node), shadow: true },
    ),
    ...centredLabel(node, ctx, { top: 0, bottom: 0, color: '' }),
  ];
}

/**
 * A Junction (the `ellipse` node type) is 24-64px — the flattest, smallest node in the app (see
 * `document/factory.ts`'s uniquely-clamped `maxSizeFor('ellipse')`) — so the profile's flat
 * `outline`/`bow` values would be disproportionate on the smallest ones. Both axes clamp to a
 * fraction of the node's own radius instead of using the profile value directly.
 */
/** How far a Junction's label stays from its rim on each side. */
const JUNCTION_LABEL_INSET = 5;

function junctionAmplitude(profile: PersonalityProfile, rx: number, ry: number) {
  const cap = Math.min(rx, ry) * 0.18;
  return { outline: Math.min(profile.outline, cap), bow: Math.min(profile.bow, cap) };
}

function ellipse(node: DraftNode, ctx: DescribeContext): Shape[] {
  const palette = accentOf(ctx.theme, node.accent);
  const cx = node.width / 2;
  const cy = node.height / 2;
  const rx = node.width / 2 - 0.75;
  const ry = node.height / 2 - 0.75;
  const profile = ctx.style.hand;
  const amp = junctionAmplitude(profile, rx, ry);
  const paint = { fill: palette.fill, stroke: surfaceStroke(ctx, node), shadow: true };
  const outline: Shape =
    amp.outline === 0 && amp.bow === 0
      ? { t: 'ellipse', cx, cy, rx, ry, ...paint }
      : { t: 'path', d: roughEllipsePath(cx, cy, rx, ry, node.id, amp.outline, amp.bow), ...paint };
  const shapes: Shape[] = [outline];
  // The "obvious hand-drawn circle" — a second, independently-seeded rim pass, Sketch only.
  if (profile.retrace) {
    shapes.push({
      t: 'path',
      d: roughEllipsePath(cx, cy, rx, ry, `${node.id}:retrace`, amp.outline, amp.bow),
      fill: 'none',
      stroke: { ...surfaceStroke(ctx, node), width: 1 },
      opacity: 0.55,
    });
  }
  // A circle this small has no card padding to keep: the label gets the width a circle really has
  // across its middle, so "A" and "AB" sit on one line at the label's own size.
  const spare = Math.max(0, PADDING - JUNCTION_LABEL_INSET);
  return [
    ...shapes,
    ...centredLabel(node, ctx, { top: 0, bottom: 0, color: '', left: -spare, right: -spare }),
  ];
}

/* ----------------------------------------------------------- shape marks -- */

/** How far a corner mark sits in from a card's own edge. */
const MARK_INSET = 12;

/**
 * A short row of dots in a card's top-right corner — the window-chrome cue that says "a running
 * thing," and the one mark the Service and Component families share. Filled, not stroked: at this
 * size a hairline ring reads as mush.
 *
 * This is deliberately all that is left of a larger experiment. Every kind used to carry a
 * left-hand line-art glyph as well (a cube for a Service, a gear for a Worker, a plug for an
 * Adapter); they were dropped because the silhouettes already do that work — a notch is an API, a
 * double card is a Worker, a dashed outline is a Port — and a row of icon-and-label cards read as
 * a stock icon set rather than as this library.
 */
function dotsGlyph(rightX: number, cy: number, count: number, color: string, labels: readonly Shape[]): Shape[] {
  const r = 1.7;
  const gap = 5;
  // At a small size a wrapped name can reach the corner. The name wins over decorative chrome.
  const left = rightX - (count - 1) * gap - r;
  const right = rightX + r;
  const crowded = labels.some((shape) => {
    if (shape.t !== 'text') return false;
    const textLeft = shape.align === 'middle' ? shape.x - shape.layout.width / 2 : shape.align === 'end' ? shape.x - shape.layout.width : shape.x;
    return textLeft < right + 2 && textLeft + shape.layout.width > left - 2 &&
      shape.y < cy + r + 2 && shape.y + shape.layout.height > cy - r - 2;
  });
  if (crowded) return [];
  const dots: Shape[] = Array.from({ length: count }, (_, i) => ({
    t: 'ellipse',
    cx: rightX - i * gap,
    cy,
    rx: r,
    ry: r,
    fill: color,
  }));
  return [{ t: 'group', children: dots }];
}

/* -------------------------------------------------------------- replicas -- */

/** How far the card behind a replicated Service shows. */
const REPLICA_OFFSET = 6;

/**
 * A Service that runs as several instances (`DraftNode.replicas`): its own card, in front of one
 * more peeking out bottom-right, and a small `×N` in the front card's free bottom-left corner. A
 * kind drawn as a glyph has no card to stack, so it carries the `×N` beside its glyph instead.
 */
function replicated(node: DraftNode, ctx: DescribeContext): Shape[] {
  // A glyph kind carries its own ×N: there is no card to put a second one behind.
  if (isGlyphServiceKind(node.serviceKind)) return serviceGlyph(node, ctx);
  const count = node.replicas ?? 1;
  if (count < 2) return service(node, ctx);
  // A style's own drawing stands for the whole shape: there is no card to stack a second behind,
  // so it carries its count the way a glyph kind does.
  if (ctx.shape?.art) {
    const single = service(node, ctx);
    return [...single, ...replicaMark(node.width, node.height, count, ctx, single)];
  }
  const frontWidth = node.width - REPLICA_OFFSET;
  const frontHeight = node.height - REPLICA_OFFSET;
  const shapes = service({ ...node, width: frontWidth, height: frontHeight }, ctx);
  const mark = replicaMark(frontWidth, frontHeight, count, ctx, shapes);
  const palette = accentOf(ctx.theme, node.accent ?? 'neutral');
  const back = outlineShape(
    `${node.id}:replicas`,
    ctx,
    { x: 0.75 + REPLICA_OFFSET, y: 0.75 + REPLICA_OFFSET, w: frontWidth - 1.5, h: frontHeight - 1.5, r: corner(ctx, 8) },
    // Somebody else's instances are somebody else's too: the card behind keeps the dashes.
    { fill: palette.fill, stroke: { ...backCardStroke(palette), ...(node.serviceKind === 'external' ? { dash: EXTERNAL_DASH } : {}) } },
  );
  return [back, ...shapes, ...mark];
}

/** The `×N` itself: the variant tag's font, muted, bottom-left of the front card. Left out when
 *  a long name reaches that corner — the name wins over the mark, as it does over the corner dots. */
function replicaMark(width: number, height: number, count: number, ctx: DescribeContext, shapes: readonly Shape[]): Shape[] {
  const layout = layoutText(`×${count}`, {
    font: FONTS.variantTag,
    maxWidth: Math.max(16, width - 12),
    lineHeight: FONTS.variantTag.size * LINE_HEIGHTS.label,
    maxLines: 1,
    measurer: ctx.measurer,
  });
  const x = 8;
  const y = height - layout.height - 5;
  const crowded = shapes.some(
    (shape) =>
      shape.t === 'text' &&
      shape.layout !== layout &&
      (() => {
        const left = shape.align === 'middle' ? shape.x - shape.layout.width / 2 : shape.align === 'end' ? shape.x - shape.layout.width : shape.x;
        return left < x + layout.width + 2 && left + shape.layout.width > x - 2 && shape.y < y + layout.height + 1 && shape.y + shape.layout.height > y - 1;
      })(),
  );
  if (crowded) return [];
  return [{ t: 'text', x, y, layout, font: FONTS.variantTag, fill: ctx.theme.textMuted, align: 'start' }];
}

/* ---------------------------------------------------------- shared weight -- */

/**
 * The Service family's cap: a band across the card's top in the outline's own colour, so it reads as
 * that edge drawn thicker. It was 4px in the darker chip colour, which made a Service the heaviest
 * thing in any diagram: a lid on a box, sitting next to a Queue and a Data Store drawn in outline
 * alone. Small marks (the corner dots, a Scheduler's ticks, an Actor's bar) keep the chip colour:
 * they are too small to weigh anything, and too small to read in the outline's lighter grey.
 */
const SERVICE_CAP = 3;

function serviceCap(card: { x: number; y: number; w: number; h: number; r: number }, palette: AccentPalette): Shape {
  // Clipped to the card's rounded top so it never overhangs. The clip stays the exact rounded rect
  // at every preset (a `GroupShape` clip is analytic-only, never a jittered path), so the cap's
  // edge stays crisp even when the outline above it wobbles.
  return {
    t: 'group',
    clip: card,
    children: [{ t: 'rect', x: card.x, y: card.y, w: card.w, h: SERVICE_CAP, fill: palette.line }],
  };
}

/**
 * The stroke of a card that only peeks out from behind another: a Worker's back layer, a replicated
 * Service's second instance. Thinner than the card in front, so the pair reads as one shape with
 * depth and weighs no more than a single outline. At the front card's own 1.5 the two edges ran
 * side by side, six pixels apart, and read as a doubled border.
 */
function backCardStroke(palette: AccentPalette): Stroke {
  return { color: palette.line, width: 1 };
}

/* ----------------------------------------------------------- dev presets -- */

/**
 * The developer presets earn their keep through silhouette, not iconography:
 * a service has a coloured cap, a database is a (vertical) cylinder, a queue
 * is a horizontal one — a pipe messages travel through — and an actor has a
 * head and shoulders. Recognisable at a glance on a shared screen, and none
 * of them look like clip art.
 */
function service(node: DraftNode, ctx: DescribeContext): Shape[] {
  if (isGlyphServiceKind(node.serviceKind)) return serviceGlyph(node, ctx);
  return node.serviceKind === 'external' ? serviceExternal(node, ctx) : serviceGeneric(node, ctx);
}

/** Generic: the family's neutral baseline — a rounded card with a coloured
 *  cap. Every other kind's silhouette is a deliberate departure from this
 *  one, so its own shape never changes once a kind gets its own function. */
function serviceGeneric(node: DraftNode, ctx: DescribeContext): Shape[] {
  const palette = accentOf(ctx.theme, node.accent ?? 'neutral');
  const capHeight = SERVICE_CAP;
  const label = centredLabel(node, ctx, { top: capHeight, bottom: 0, color: palette.text });
  return [
    outlineShape(
      node.id,
      ctx,
      { x: 0.75, y: 0.75, w: node.width - 1.5, h: node.height - 1.5, r: corner(ctx, 8) },
      { fill: palette.fill, stroke: { color: palette.line, width: 1.5 }, shadow: true },
    ),
    serviceCap({ x: 0.75, y: 0.75, w: node.width - 1.5, h: node.height - 1.5, r: corner(ctx, 8) }, palette),
    // Window-chrome dots, top-right: the family's "this is a running thing" cue. Generic gets the
    // full three; Worker gets two, so the two kinds stay distinguishable by the mark as well as
    // by the silhouette.
    ...dotsGlyph(node.width - MARK_INSET, capHeight + 9, 3, palette.chip, label),
    ...label,
  ];
}

/** The dashes of an External system's outline: long enough to read as a line, at any size. */
const EXTERNAL_DASH = [6, 4];

/**
 * External: a system that is somebody else's. The family's card, drawn with a dashed outline and
 * no cap: the box is there, and it is not yours to open. The arrow in its corner is the one a link
 * that leaves the page carries, pointing out of the card the way a call to it leaves your system.
 *
 * It was a glyph for a while, a small card inside a dashed frame with the name underneath. A glyph
 * is for a kind that does something worth drawing; this one only says whose the system is, so the
 * glyph was a card made small, in a box that resizing did nothing to and whose connection points
 * stood off from what was drawn.
 */
function serviceExternal(node: DraftNode, ctx: DescribeContext): Shape[] {
  const palette = accentOf(ctx.theme, node.accent ?? 'neutral');
  const label = centredLabel(node, ctx, { top: 0, bottom: tagRow(), color: palette.text });
  return [
    outlineShape(
      node.id,
      ctx,
      { x: 0.75, y: 0.75, w: node.width - 1.5, h: node.height - 1.5, r: corner(ctx, 8) },
      { fill: palette.fill, stroke: { color: palette.line, width: 1.5, dash: EXTERNAL_DASH }, shadow: true },
    ),
    ...leavingArrow(node.width - MARK_INSET + 2, 8, palette.chip, label),
    ...label,
    ...variantCaption(node, ctx, SERVICE_KIND_LABELS.external!, ctx.theme.textMuted),
  ];
}

/**
 * The arrow out of an External card's top-right corner, its point at (`tipX`, `tipY`). Left out
 * when a wrapped name reaches the corner: the name wins over the mark, as it does over the dots.
 */
function leavingArrow(tipX: number, tipY: number, color: string, labels: readonly Shape[]): Shape[] {
  const reach = 9;
  const head = 5.5;
  const crowded = labels.some((shape) => {
    if (shape.t !== 'text') return false;
    const textLeft = shape.align === 'middle' ? shape.x - shape.layout.width / 2 : shape.align === 'end' ? shape.x - shape.layout.width : shape.x;
    return textLeft + shape.layout.width > tipX - reach - 2 && textLeft < tipX + 2 && shape.y < tipY + reach + 2 && shape.y + shape.layout.height > tipY - 2;
  });
  if (crowded) return [];
  return [
    {
      t: 'path',
      d: `M${tipX - reach},${tipY + reach} L${tipX},${tipY} M${tipX - head},${tipY} H${tipX} V${tipY + head}`,
      fill: 'none',
      stroke: { color, width: 1.5, linecap: 'round' },
    },
  ];
}

/* ------------------------------------------------------- service glyphs -- */

/**
 * Load Balancer and Proxy are drawn as what they do, not as a card with a word in the corner: a
 * compact glyph with the name and kind underneath, the arrangement the Data Store and Queue
 * families already use. A card says "a thing that runs", which is true of both and tells a reader
 * nothing; the two are in a diagram for the path traffic takes through them, so that path is the
 * picture.
 *
 * Each glyph is the mechanism, drawn to be checked against it. A load balancer has one address in
 * front and several identical instances behind, and each request goes to exactly one of them: one
 * ring, three equal branches, three equal boxes. A proxy ends the connection it receives and opens
 * its own to the far side: an arrow in, a body, an arrow out, and nothing drawn straight through.
 */
function serviceGlyph(node: DraftNode, ctx: DescribeContext): Shape[] {
  const palette = accentOf(ctx.theme, node.accent ?? 'neutral');
  const scale = dataStoreScale(node);
  const top = dataStoreGlyphTop(node);
  const kind = (node.serviceKind ?? 'load-balancer') as ServiceKind;
  const box = { x: node.width / 2 - GLYPH_SERVICE_WIDTH / 2, y: DS_GLYPH_TOP, w: GLYPH_SERVICE_WIDTH, h: DS_GLYPH_HEIGHT };
  // Bodies are drawn by hand at Draft and Sketch like every other outline; the marks on them stay crisp.
  const hand: Hand = {
    rect: (key, rect) => outlineShape(`${node.id}:${key}`, ctx, rect, { fill: palette.fill, stroke: { color: palette.line, width: 1.5 } }),
    path: (key, d) => ({ t: 'path', d: roughOutline(d, `${node.id}:${key}`, ctx), fill: palette.fill, stroke: { color: palette.line, width: 1.5 } }),
  };
  const glyph = (SERVICE_GLYPHS[kind] ?? loadBalancerGlyph)(box, palette, hand);
  const shapes = [
    ...scaledGlyph(glyph, scale, node.width / 2, top - DS_GLYPH_TOP * scale),
    ...glyphCaption(node, ctx, palette, hasKindWord(node) ? SERVICE_KIND_LABELS[kind] : undefined, scale, top),
  ];
  const count = node.replicas ?? 1;
  if (count < 2) return shapes;
  // Several of it: the ×N a replicated card carries, set beside the foot of the glyph.
  const layout = layoutText(`×${count}`, {
    font: FONTS.variantTag,
    maxWidth: 40,
    lineHeight: FONTS.variantTag.size * LINE_HEIGHTS.label,
    maxLines: 1,
    measurer: ctx.measurer,
  });
  const x = node.width / 2 + (GLYPH_SERVICE_WIDTH / 2) * scale + 7;
  const y = top + DS_GLYPH_HEIGHT * scale - layout.height;
  return [...shapes, { t: 'text', x, y, layout, font: FONTS.variantTag, fill: ctx.theme.textMuted, align: 'start' }];
}

/** What each Service kind that is a glyph is drawn as. Generic and External are cards (`service`). */
const SERVICE_GLYPHS: Partial<Record<ServiceKind, (box: GlyphBox, palette: AccentPalette, hand: Hand) => Shape[]>> = {
  api: apiGlyph,
  worker: workerGlyph,
  scheduler: schedulerGlyph,
  gateway: gatewayGlyph,
  'load-balancer': loadBalancerGlyph,
  proxy: proxyGlyph,
  'database-proxy': databaseProxyGlyph,
  internet: internetGlyph,
  'web-app': webAppGlyph,
  'mobile-app': mobileAppGlyph,
  function: functionGlyph,
  firewall: firewallGlyph,
  server: serverGlyph,
};

type GlyphBox = { x: number; y: number; w: number; h: number };
/** A glyph's filled, outlined bodies, drawn at the canvas's current roughness. */
interface Hand {
  rect: (key: string, rect: { x: number; y: number; w: number; h: number; r: number }) => Shape;
  path: (key: string, d: string) => Shape;
}

/** The Data Store glyph box's own width (`dataStoreGeometry.ts`), which connectors already aim for. */
const GLYPH_SERVICE_WIDTH = 54;

/** A small open arrowhead whose point is at (`x`, `y`), facing right. */
function arrowhead(x: number, y: number): string {
  return `M${x - 4},${y - 3.2} L${x},${y} L${x - 4},${y + 3.2}`;
}

/** The radius of one of an API's operations: three of them down the glyph, with air between. */
const API_BALL = 5;

/**
 * API: a body with three balls held out on stems, and one of them in use. The ball on a stem is the
 * mark this library already draws a Port with, and what UML has always drawn for an interface
 * something provides: here is a thing you can call. An API is a service's own set of those, so it is
 * the same mark three times over on one body, facing the callers. The filled one is an operation
 * being called; the two open ones are waiting to be.
 *
 * The three balls stand where the glyph's three left connection points are, so a connector into its
 * side lands on an operation, which is what it is a call to.
 *
 * It was the family's card with a socket cut into its left edge, eight pixels deep. At the size a
 * card is drawn that was a nick in the outline, and the kind was told from Generic by the word in
 * the corner, while every kind beside it was drawn as what it does.
 */
function apiGlyph(box: GlyphBox, palette: AccentPalette, hand: Hand): Shape[] {
  const { x, y, w, h } = box;
  // Wide enough to stand under the glyph's middle: a connector into the top lands on the body.
  const body = { x: x + w - 30.75, w: 30 };
  const cx = x + 0.75 + API_BALL;
  const rows = [y + h / 2 - 14, y + h / 2, y + h / 2 + 14];
  const line: Stroke = { color: palette.chip, width: 1.4, linecap: 'round' };
  return [
    { t: 'path', d: rows.map((cy) => `M${cx + API_BALL},${cy} H${body.x}`).join(' '), fill: 'none', stroke: line },
    hand.rect('body', { x: body.x, y: y + 0.75, w: body.w, h: h - 1.5, r: 6 }),
    ...rows.map((cy, i): Shape => ({
      t: 'ellipse',
      cx,
      cy,
      rx: API_BALL,
      ry: API_BALL,
      fill: i === 0 ? palette.chip : palette.fill,
      stroke: { color: i === 0 ? palette.chip : palette.line, width: 1.5 },
    })),
  ];
}

/**
 * One address in, three identical instances out. The branches leave the ring together and arrive
 * level, each with its own arrowhead, so it reads as "one of these", evenly, and not as a pipeline.
 */
function loadBalancerGlyph(box: GlyphBox, palette: AccentPalette, hand: Hand): Shape[] {
  const { x, y, w, h } = box;
  const mid = y + h / 2;
  const ring = BALANCER_RING;
  const cx = x + ring + 0.75;
  // Square, and tall enough that the glyph's three right connection points are each on one of them.
  const instance = { w: 11, h: 11 };
  const left = x + w - instance.w - 0.75;
  const tip = left - 2.5;
  const rows = [y + instance.h / 2 + 0.75, mid, y + h - instance.h / 2 - 0.75];
  const from = cx + ring;
  const branch = (cy: number) =>
    cy === mid ? `M${from},${mid} L${tip},${mid}` : `M${from},${mid} C${from + 10},${mid} ${tip - 14},${cy} ${tip},${cy}`;
  const line: Stroke = { color: palette.chip, width: 1.4, linecap: 'round' };
  return [
    { t: 'path', d: rows.map(branch).join(' '), fill: 'none', stroke: line },
    { t: 'path', d: rows.map((cy) => arrowhead(tip, cy)).join(' '), fill: 'none', stroke: line },
    { t: 'ellipse', cx, cy: mid, rx: ring, ry: ring, fill: palette.fill, stroke: { color: palette.line, width: 1.5 } },
    ...rows.map((cy, i) => hand.rect(`instance-${i}`, { x: left, y: cy - instance.h / 2, w: instance.w, h: instance.h, r: 2.5 })),
  ];
}

/** A closed polygon with its corners rounded off, as one path: every glyph body's outline. */
function roundedPolygon(points: Array<[number, number]>, radius: number): string {
  const parts: string[] = [];
  const count = points.length;
  for (let i = 0; i < count; i += 1) {
    const [px, py] = points[(i + count - 1) % count]!;
    const [x, y] = points[i]!;
    const [nx, ny] = points[(i + 1) % count]!;
    const inLength = Math.hypot(x - px, y - py);
    const outLength = Math.hypot(nx - x, ny - y);
    const r = Math.min(radius, inLength / 2, outLength / 2);
    const fromX = x + ((px - x) / inLength) * r;
    const fromY = y + ((py - y) / inLength) * r;
    const toX = x + ((nx - x) / outLength) * r;
    const toY = y + ((ny - y) / outLength) * r;
    parts.push(`${i === 0 ? 'M' : 'L'}${fromX},${fromY} Q${x},${y} ${toX},${toY}`);
  }
  return `${parts.join(' ')} Z`;
}

/**
 * Proxy: two plates with a gap between them, a line arriving at one and a line leaving the other.
 * The connection a proxy receives ends at it, and the one it makes onward is its own; nothing is
 * drawn across the gap because nothing crosses it. The same picture forward or reverse.
 */
function proxyGlyph(box: GlyphBox, palette: AccentPalette, hand: Hand): Shape[] {
  const { x, y, w, h } = box;
  const mid = y + h / 2;
  const plate = { w: PROXY_PLATE, h: h - 1.5 };
  const gap = PROXY_GAP;
  const left = x + w / 2 - gap / 2 - plate.w;
  const right = x + w / 2 + gap / 2;
  const line: Stroke = { color: palette.chip, width: 1.4, linecap: 'round' };
  return [
    { t: 'path', d: `M${x + 3},${mid} L${left - 2},${mid} M${right + plate.w + 2},${mid} L${x + w - 3},${mid}`, fill: 'none', stroke: line },
    { t: 'ellipse', cx: x + 3, cy: mid, rx: 2.4, ry: 2.4, fill: palette.chip },
    { t: 'ellipse', cx: x + w - 3, cy: mid, rx: 2.4, ry: 2.4, fill: palette.chip },
    hand.rect('plate-in', { x: left, y: y + 0.75, w: plate.w, h: plate.h, r: 3.5 }),
    hand.rect('plate-out', { x: right, y: y + 0.75, w: plate.w, h: plate.h, r: 3.5 }),
  ];
}

/** How far in from the glyph's left edge a Database Proxy's body starts: the length of its three ways in. */
const POOL_LEAD = 15;

/**
 * Database Proxy: three connections come in and one goes out, joined inside the body. That is what a
 * pooler does and what nothing else in the path does: a Load Balancer's lines part, a Proxy's never
 * meet, and a Gateway's go to three different things.
 *
 * The three ends stand on the glyph's three left connection points, so a service's connector runs on
 * into one of them at any size. The body fills the rest of the glyph to its right edge, so a line to
 * a primary and another to its replica both leave from it. Heavier where they are one: the same
 * connection, carrying all of them.
 */
function databaseProxyGlyph(box: GlyphBox, palette: AccentPalette, hand: Hand): Shape[] {
  const { x, y, w, h } = box;
  const mid = y + h / 2;
  const body = { x: x + POOL_LEAD, w: w - POOL_LEAD - 0.75 };
  const rows = [y + h / 4, mid, y + (h * 3) / 4];
  const joined = body.x + body.w * 0.62;
  const line: Stroke = { color: palette.chip, width: 1.4, linecap: 'round' };
  return [
    hand.rect('body', { x: body.x, y: y + 0.75, w: body.w, h: h - 1.5, r: 7 }),
    {
      t: 'path',
      d: rows.map((cy) => (cy === mid ? `M${x + 3},${mid} L${joined},${mid}` : `M${x + 3},${cy} L${body.x + 4},${cy} C${body.x + 14},${cy} ${joined - 11},${mid} ${joined},${mid}`)).join(' '),
      fill: 'none',
      stroke: line,
    },
    { t: 'path', d: `M${joined},${mid} L${body.x + body.w - 5},${mid}`, fill: 'none', stroke: { ...line, width: 3 } },
    ...rows.map((cy): Shape => ({ t: 'ellipse', cx: x + 3, cy, rx: 2.4, ry: 2.4, fill: palette.chip })),
  ];
}

/**
 * Gateway: a gate, and three different things behind it. The bar is the gateway, and the one way in:
 * it stands on the glyph's left edge, where the three left connection points are, so whatever calls
 * a gateway arrives at the gate itself. The square, the circle and the triangle are deliberately not
 * alike, because a gateway chooses a destination by what was asked for. A Load Balancer's three are
 * identical, and that difference is the whole distinction between the two.
 *
 * The way in used to be drawn: a short arrow of the glyph's own leading up to a bar set a third of
 * the way across. With nothing connected it read as intended. With a caller connected, that
 * connector's arrowhead stopped at the tail of the drawn one, and the two read as one line with a
 * second, smaller arrow on the end of it. A diagram's connectors are the way in, so the glyph no
 * longer draws one. It keeps the box's full width, and with it every connection point it had: the
 * room the arrow took went to a sturdier gate and larger destinations.
 */
function gatewayGlyph(box: GlyphBox, palette: AccentPalette, hand: Hand): Shape[] {
  const { x, y, w, h } = box;
  const mid = y + h / 2;
  const line: Stroke = { color: palette.chip, width: 1.4, linecap: 'round' };
  const bar = { x: x + 0.75, w: 10 };
  const size = 12;
  const rows = [y + size / 2 + 0.75, mid, y + h - size / 2 - 0.75];
  const dx = x + w - size - 0.75;
  const stemEnd = dx - 3.75;
  return [
    { t: 'path', d: rows.map((cy) => `M${bar.x + bar.w},${cy} H${stemEnd}`).join(' '), fill: 'none', stroke: line },
    hand.rect('gate', { x: bar.x, y: y + 0.75, w: bar.w, h: h - 1.5, r: 3 }),
    hand.rect('to-a', { x: dx, y: rows[0]! - size / 2, w: size, h: size, r: 3 }),
    { t: 'ellipse', cx: dx + size / 2, cy: rows[1]!, rx: size / 2, ry: size / 2, fill: palette.fill, stroke: { color: palette.line, width: 1.5 } },
    hand.path('to-c', roundedPolygon([[dx + size / 2, rows[2]! - size / 2], [dx + size + 0.5, rows[2]! + size / 2], [dx - 0.5, rows[2]! + size / 2]], 1.6)),
  ];
}

/**
 * Worker: a trace. The short span is the request that asked for the work, and it has ended; the long
 * one underneath is the job it started, still running after the caller was answered. That gap is
 * what "in the background" means, and it is the picture a tracing tool draws of exactly this.
 */
function workerGlyph(box: GlyphBox, palette: AccentPalette, hand: Hand): Shape[] {
  const { x, y, w, h } = box;
  const panel = { x: x + 1, y: y + 3, w: w - 2, h: h - 6 };
  const top = panel.y + 11;
  const bottom = panel.y + panel.h - 11;
  const handOff = panel.x + 19;
  return [
    hand.rect('panel', { x: panel.x, y: panel.y, w: panel.w, h: panel.h, r: 6 }),
    { t: 'path', d: `M${panel.x + 8},${top} H${handOff}`, fill: 'none', stroke: { color: palette.line, width: 4, linecap: 'round' } },
    { t: 'path', d: `M${handOff},${top} V${bottom}`, fill: 'none', stroke: { color: palette.line, width: 1.2 } },
    { t: 'path', d: `M${handOff},${bottom} H${panel.x + panel.w - 8}`, fill: 'none', stroke: { color: palette.chip, width: 4, linecap: 'round' } },
  ];
}

/**
 * Scheduler: a page of times with the ones a job runs at filled in. A schedule is particular slots,
 * not the passing of time, so this is a calendar's grid rather than a clock's face.
 */
function schedulerGlyph(box: GlyphBox, palette: AccentPalette, hand: Hand): Shape[] {
  const { x, y, w, h } = box;
  const pw = SCHEDULER_GLYPH_WIDTH;
  const px = x + w / 2 - pw / 2;
  const py = y + 0.75;
  const ph = h - 1.5;
  const dots: Shape[] = [];
  for (let row = 0; row < 2; row += 1) {
    for (let col = 0; col < 4; col += 1) {
      const on = (row === 0 && col === 1) || (row === 1 && col === 3);
      dots.push({
        t: 'ellipse',
        cx: px + 8.5 + col * 9,
        cy: py + 19.5 + row * 10.5,
        rx: 2.6,
        ry: 2.6,
        ...(on ? { fill: palette.chip } : { fill: 'none', stroke: { color: palette.line, width: 1.2 } }),
      });
    }
  }
  return [
    hand.rect('page', { x: px, y: py, w: pw, h: ph, r: 6 }),
    { t: 'path', d: `M${px},${py + 10} H${px + pw}`, fill: 'none', stroke: { color: palette.line, width: 1.5 } },
    { t: 'path', d: `M${px + 11},${py - 0.5} v5 M${px + pw - 11},${py - 0.5} v5`, fill: 'none', stroke: { color: palette.chip, width: 1.4, linecap: 'round' } },
    ...dots,
  ];
}

/** The cloud's outline, as curves from a point: its flat foot, a small lobe, a big one, two more. */
const CLOUD: ReadonlyArray<readonly [number, number, number, number, number, number]> = [
  [6.34, 40.5, 1.91, 36.83, 0.94, 31.76],
  [-0.03, 26.69, 2.75, 21.65, 7.55, 19.75],
  [6.12, 12.65, 9.89, 5.53, 16.55, 2.71],
  [23.22, -0.12, 30.95, 2.14, 35.06, 8.1],
  [38.45, 7.63, 41.87, 8.85, 44.2, 11.36],
  [46.53, 13.87, 47.49, 17.37, 46.76, 20.72],
  [51.34, 22.52, 53.99, 27.33, 53.07, 32.17],
  [52.15, 37, 47.92, 40.5, 43, 40.5],
];

/**
 * Internet: the cloud, which is what everyone already draws for "a network between us that is not
 * ours, and we are not saying what is in it", holding three machines joined up. An outline on its own
 * says weather as readily as network; the machines are what makes it one.
 */
function internetGlyph(box: GlyphBox, palette: AccentPalette, hand: Hand): Shape[] {
  const { x, y } = box;
  const cloud = `M${x + 11.5},${y + 40.5} ${CLOUD.map(([ax, ay, bx, by, cx, cy]) => `C${x + ax},${y + ay} ${x + bx},${y + by} ${x + cx},${y + cy}`).join(' ')} Z`;
  const machines = [[16, 30.5], [26, 17.5], [37, 27.5]].map(([dx, dy]) => ({ x: x + dx!, y: y + dy! }));
  return [
    hand.path('cloud', cloud),
    { t: 'path', d: machines.map((at, i) => `${i === 0 ? 'M' : 'L'}${at.x},${at.y}`).join(' '), fill: 'none', stroke: { color: palette.chip, width: 1.4, linecap: 'round' } },
    ...machines.map((at): Shape => ({ t: 'ellipse', cx: at.x, cy: at.y, rx: 2.8, ry: 2.8, fill: palette.chip })),
  ];
}

/**
 * Web App: the window it is used in, with somebody pointing at it. The bar and its buttons say a
 * browser; the pointer says it is a thing people do something in, where a page of text would have
 * said a document.
 */
function webAppGlyph(box: GlyphBox, palette: AccentPalette, hand: Hand): Shape[] {
  const { x, y, w, h } = box;
  const pointer = ([[0, 0], [0, 17.8], [4.2, 14], [7, 20.2], [10.4, 18.6], [7.6, 12.5], [13.2, 12]] as const).map(([dx, dy]): [number, number] => [x + 22.8 + dx, y + 15.2 + dy]);
  return [
    hand.rect('window', { x: x + 0.75, y: y + 0.75, w: w - 1.5, h: h - 1.5, r: 5 }),
    { t: 'path', d: `M${x + 0.75},${y + 11} H${x + w - 0.75}`, fill: 'none', stroke: { color: palette.line, width: 1.5 } },
    ...[6.5, 11.5, 16.5].map((dx): Shape => ({ t: 'ellipse', cx: x + dx, cy: y + 6, rx: 1.5, ry: 1.5, fill: palette.chip })),
    { t: 'path', d: roundedPolygon(pointer, 0.9), fill: palette.chip },
  ];
}

/**
 * Mobile App: an app, on a phone. A title along the top, two lines of what it shows and the button
 * it is there for. The Device among the people is the same phone with a blank screen, because that
 * one is the thing in someone's hand; this is what runs on it.
 */
function mobileAppGlyph(box: GlyphBox, palette: AccentPalette, hand: Hand): Shape[] {
  const { x, y, w, h } = box;
  const pw = PHONE_GLYPH_WIDTH - 1.5;
  const px = x + w / 2 - pw / 2;
  const line: Stroke = { color: palette.line, width: 2.4, linecap: 'round' };
  return [
    hand.rect('phone', { x: px, y: y + 0.75, w: pw, h: h - 1.5, r: 5.5 }),
    { t: 'path', d: `M${px},${y + 10} H${px + pw}`, fill: 'none', stroke: { color: palette.line, width: 1.4 } },
    { t: 'path', d: `M${x + w / 2 - 3},${y + 5.4} h6`, fill: 'none', stroke: { color: palette.line, width: 1.6, linecap: 'round' } },
    { t: 'path', d: `M${px + 5},${y + 16} H${px + pw - 5} M${px + 5},${y + 22} H${px + pw - 10.5}`, fill: 'none', stroke: line },
    { t: 'rect', x: px + 5, y: y + 28, w: pw - 10, h: 7, r: 3.5, fill: palette.chip },
  ];
}

/**
 * Function: a lambda, which is what code with no name and no server of its own has been called since
 * long before anybody sold it. In a hexagon rather than a card or a circle: small, self-contained,
 * and the one body of this family with that outline, so it is told apart before the letter is read.
 */
function functionGlyph(box: GlyphBox, palette: AccentPalette, hand: Hand): Shape[] {
  const { x, y, w, h } = box;
  const cut = FUNCTION_CUT;
  const [left, right, top, bottom, mid] = [x + 0.5, x + w - 0.5, y + 0.75, y + h - 0.75, y + h / 2];
  const cx = x + w / 2;
  return [
    hand.path('body', roundedPolygon([[left, mid], [left + cut, top], [right - cut, top], [right, mid], [right - cut, bottom], [left + cut, bottom]], 3)),
    {
      t: 'path',
      d: `M${cx - 6.5},${y + 10.5} h3.5 L${cx + 7},${y + 31.5} h2.5 M${cx + 0.4},${y + 18} L${cx - 7},${y + 31.5}`,
      fill: 'none',
      stroke: { color: palette.chip, width: 3, linecap: 'round' },
    },
  ];
}

/**
 * Firewall: a wall, and a fire held at it. The bricks are laid the way bricks are, each course
 * standing over the joints of the one below, because a grid of boxes this size is a Table.
 */
function firewallGlyph(box: GlyphBox, palette: AccentPalette, hand: Hand): Shape[] {
  const { x, y, w, h } = box;
  const [left, right, top, bottom] = [x + 0.75, x + w - 0.75, y + 0.75, y + h - 0.75];
  const [first, second] = [y + 14.25, y + 27.75];
  const outer = [18.5, 35.5].map((dx) => `M${x + dx},${top} V${first} M${x + dx},${second} V${bottom}`);
  const inner = [9.5, 44.5].map((dx) => `M${x + dx},${first} V${second}`);
  const fx = x + w / 2;
  const flame =
    `M${fx + 0.4},${y + 10} C${fx + 1.4},${y + 15.6} ${fx + 8.6},${y + 18.6} ${fx + 8.6},${y + 27} C${fx + 8.6},${y + 32.2} ${fx + 4.9},${y + 35.6} ${fx},${y + 35.6} ` +
    `C${fx - 4.9},${y + 35.6} ${fx - 8.6},${y + 32.2} ${fx - 8.6},${y + 27.4} C${fx - 8.6},${y + 24} ${fx - 6.7},${y + 21.8} ${fx - 5.2},${y + 19.9} ` +
    `C${fx - 4.8},${y + 22.2} ${fx - 3.8},${y + 23.6} ${fx - 2.2},${y + 24.6} C${fx - 2.9},${y + 18.9} ${fx - 2.2},${y + 13.4} ${fx + 0.4},${y + 10} Z`;
  return [
    hand.rect('wall', { x: left, y: top, w: right - left, h: bottom - top, r: 3.5 }),
    { t: 'path', d: [`M${left},${first} H${right}`, `M${left},${second} H${right}`, ...outer, ...inner].join(' '), fill: 'none', stroke: { color: palette.line, width: 1.4 } },
    // The wall's own colour round the fire first, so no joint of the bricks runs into it.
    { t: 'path', d: flame, fill: 'none', stroke: { color: palette.fill, width: 4 } },
    { t: 'path', d: flame, fill: palette.chip },
  ];
}

/**
 * Server: three units in a rack, each with its light on and its vents. Units and not one box: a box
 * with a light on it could be anything with a plug, and the slots of a rack are what a machine room
 * looks like to somebody who has only seen one in a diagram.
 */
function serverGlyph(box: GlyphBox, palette: AccentPalette, hand: Hand): Shape[] {
  const { x, y, w, h } = box;
  const sw = SERVER_GLYPH_WIDTH - 1.5;
  const sx = x + w / 2 - sw / 2;
  const unit = 12;
  const step = (h - 1.5 - unit) / 2;
  return [0, 1, 2].flatMap((row): Shape[] => {
    const top = y + 0.75 + row * step;
    const vents = [17.5, 13.5, 9.5, 5.5].map((dx) => `M${sx + sw - dx},${top + 3.6} V${top + unit - 3.6}`).join(' ');
    return [
      hand.rect(`unit-${row}`, { x: sx, y: top, w: sw, h: unit, r: 3 }),
      { t: 'ellipse', cx: sx + 7, cy: top + unit / 2, rx: 2, ry: 2, fill: palette.chip },
      { t: 'path', d: vents, fill: 'none', stroke: { color: palette.line, width: 1.5, linecap: 'round' } },
    ];
  });
}

const COMPONENT_KIND_LABELS: Partial<Record<ComponentKind, string>> = {
  module: 'MODULE',
  adapter: 'ADAPTER',
  port: 'PORT',
};
/**
 * Component's own stroke — a shade thinner than every other primitive's shared 1.5px
 * (`surfaceStroke`). One of the two deliberate "weighs less than Service" cues that aren't just an
 * absent cap or a quieter accent: a Component-family box should read as lighter even reduced to a
 * silhouette in monochrome, not only through colour.
 */
function componentStroke(ctx: DescribeContext, node: DraftNode): Stroke {
  return { color: accentOf(ctx.theme, node.accent ?? 'neutral').line, width: 1.25 };
}

/**
 * Generic is the family's card: a part of something, and nothing more is known about it. The other
 * three kinds are each a particular thing, and are drawn as it (`componentGlyph`).
 *
 * They used to share Generic's box and depart from it by one small mark on its edge (a tab on a
 * Module, a notch in each side of an Adapter, a dashed outline for a Port). At the size a component
 * is drawn the marks were a few pixels each, and the three were told apart by the word in the
 * corner.
 */
function component(node: DraftNode, ctx: DescribeContext): Shape[] {
  return isGlyphComponentKind(node.componentKind) ? componentGlyph(node, ctx) : componentGeneric(node, ctx);
}

/** Generic: the family's neutral baseline — a plain rounded box, no cap, no notch, `neutral`
 *  accent, Component's own thinner stroke. */
function componentGeneric(node: DraftNode, ctx: DescribeContext): Shape[] {
  const palette = accentOf(ctx.theme, node.accent ?? 'neutral');
  const rect = { x: 0.75, y: 0.75, w: node.width - 1.5, h: node.height - 1.5, r: corner(ctx, 8) };
  const label = centredLabel(node, ctx, { top: 0, bottom: 0, color: '' });
  return [
    outlineShape(node.id, ctx, rect, { fill: palette.fill, stroke: componentStroke(ctx, node), shadow: true }),
    ...dotsGlyph(node.width - MARK_INSET, 10, 3, palette.chip, label),
    ...label,
  ];
}

/* ----------------------------------------------------- component glyphs -- */

/**
 * Module, Port and Adapter in the Service glyphs' arrangement: a compact glyph, the name and kind
 * underneath. The three are drawn in one notation so they read against each other. A Port offers a
 * ball on a stem; an Adapter has the cup that a ball sits in on one side and something of another
 * shape on the other; a Module is the block all of that plugs into.
 */
function componentGlyph(node: DraftNode, ctx: DescribeContext): Shape[] {
  const palette = accentOf(ctx.theme, node.accent ?? 'neutral');
  const scale = dataStoreScale(node);
  const top = dataStoreGlyphTop(node);
  const kind = node.componentKind as ComponentKind;
  const box = { x: node.width / 2 - GLYPH_SERVICE_WIDTH / 2, y: DS_GLYPH_TOP, w: GLYPH_SERVICE_WIDTH, h: DS_GLYPH_HEIGHT };
  const hand: Hand = {
    rect: (key, rect) => outlineShape(`${node.id}:${key}`, ctx, rect, { fill: palette.fill, stroke: { color: palette.line, width: 1.5 } }),
    path: (key, d) => ({ t: 'path', d: roughOutline(d, `${node.id}:${key}`, ctx), fill: palette.fill, stroke: { color: palette.line, width: 1.5 } }),
  };
  const glyph = kind === 'port' ? portGlyph(box, palette, hand) : kind === 'adapter' ? adapterGlyph(box, palette, hand) : moduleGlyph(box, palette, hand);
  return [
    ...scaledGlyph(glyph, scale, node.width / 2, top - DS_GLYPH_TOP * scale),
    ...glyphCaption(node, ctx, palette, COMPONENT_KIND_LABELS[kind]!, scale, top),
  ];
}

/**
 * Module: a block with two lugs through its left edge, the mark UML has used for a replaceable unit
 * of a system since before most of what is drawn with it. Not a folder with a tab, which this was
 * closer to and which is a File System here.
 */
function moduleGlyph(box: GlyphBox, _palette: AccentPalette, hand: Hand): Shape[] {
  const { x, y, w, h } = box;
  const lug = { w: 14, h: 8 };
  const left = x + (w - MODULE_GLYPH_WIDTH) / 2;
  const body = { x: left + lug.w / 2, w: MODULE_GLYPH_WIDTH - lug.w / 2 };
  return [
    hand.rect('body', { x: body.x, y: y + 0.75, w: body.w, h: h - 1.5, r: 6 }),
    hand.rect('lug-a', { x: left, y: y + 9, w: lug.w, h: lug.h, r: 2.5 }),
    hand.rect('lug-b', { x: left, y: y + h - 9 - lug.h, w: lug.w, h: lug.h, r: 2.5 }),
  ];
}

/**
 * Port: an interface offered at the edge of something, as a ball on a stem. The plate is the edge;
 * the ball is what a caller sees, and it is empty because a port is an agreement with nothing in it
 * until something implements it.
 */
function portGlyph(box: GlyphBox, palette: AccentPalette, hand: Hand): Shape[] {
  const { x, y, w, h } = box;
  const mid = y + h / 2;
  const inset = (w - PORT_GLYPH_WIDTH) / 2;
  const plate = { x: x + inset, w: 9 };
  const cx = x + w - inset - PORT_BALL;
  return [
    { t: 'path', d: `M${plate.x + plate.w},${mid} H${cx - PORT_BALL}`, fill: 'none', stroke: { color: palette.chip, width: 1.4, linecap: 'round' } },
    hand.rect('edge', { x: plate.x, y: y + 0.75, w: plate.w, h: h - 1.5, r: 3.5 }),
    { t: 'ellipse', cx, cy: mid, rx: PORT_BALL, ry: PORT_BALL, fill: palette.fill, stroke: { color: palette.line, width: 1.5 } },
  ];
}

/**
 * Adapter: a cup on one side, a square on the other and a body between. The cup takes a Port's ball;
 * the square is whatever the adapter speaks to on the far side (a database driver, an HTTP client),
 * and it is a different shape because turning one into the other is the whole job.
 *
 * Which side faces outward is not claimed. An adapter in front of the core faces one way and an
 * adapter behind it the other, and this function sees one shape and none of its connectors.
 */
function adapterGlyph(box: GlyphBox, palette: AccentPalette, hand: Hand): Shape[] {
  const { x, y, w, h } = box;
  const mid = y + h / 2;
  const body = { x: x + w / 2 - 7, w: 14 };
  const cup = x + 4;
  const plug = ADAPTER_PLUG;
  const plugX = x + w - plug - 0.75;
  const line: Stroke = { color: palette.chip, width: 1.4, linecap: 'round' };
  return [
    { t: 'path', d: `M${cup + ADAPTER_CUP},${mid} H${body.x} M${body.x + body.w},${mid} H${plugX}`, fill: 'none', stroke: line },
    {
      t: 'path',
      d: `M${cup},${mid - ADAPTER_CUP} A${ADAPTER_CUP},${ADAPTER_CUP} 0 0 1 ${cup},${mid + ADAPTER_CUP}`,
      fill: 'none',
      stroke: { color: palette.line, width: 1.5, linecap: 'round' },
    },
    hand.rect('body', { x: body.x, y: y + ADAPTER_BODY_INSET, w: body.w, h: h - ADAPTER_BODY_INSET * 2, r: 4 }),
    hand.rect('plug', { x: plugX, y: mid - plug / 2, w: plug, h: plug, r: 3 }),
  ];
}

/**
 * The (vertical) cylinder's body + lid paths, factored out so `database()` can call it twice at
 * Sketch — once for the real outline, once (independently seeded) for its `retrace` pass —
 * without duplicating the cylinder math itself.
 */
function cylinderPaths(
  x: number,
  y: number,
  w: number,
  h: number,
  ry: number,
  seedId: string,
  outlineAmp: number,
  bowAmp: number,
): { body: string; lid: string } {
  if (outlineAmp === 0 && bowAmp === 0) {
    // Cylinder: an elliptical top, straight sides, an elliptical bottom.
    const body = [
      `M${x},${y + ry}`,
      `a${w / 2},${ry} 0 0 1 ${w},0`,
      `l0,${h - ry * 2}`,
      `a${w / 2},${ry} 0 0 1 ${-w},0`,
      'Z',
    ].join(' ');
    const lid = `M${x},${y + ry} a${w / 2},${ry} 0 0 0 ${w},0 a${w / 2},${ry} 0 0 0 ${-w},0`;
    return { body, lid };
  }
  // Each defining point of the cylinder — top/bottom cap height, left/right
  // walls — jitters independently, so the cap height and overall width stay
  // close to their Clean values (still recognisably a cylinder) while the
  // drawn curve gets a hand-drawn wobble.
  const j = (i: number) => jitter(seedId, i, outlineAmp);
  const topRy = ry + j(0);
  const bottomRy = ry + j(1);
  const left = x + j(2);
  const right = x + w + j(3);
  const top = y + j(4);
  const bottom = y + h + j(5);
  const bodyW = right - left;
  // The two straight side walls, each independently bowed (Draft/Sketch) rather than laser-
  // straight — one drawn explicitly (`L`/`Q`), the other closed by `Z` at amplitude 0 becomes an
  // explicit segment too the moment it needs to bow, since a `Z`-closing segment can't curve.
  const wall = (a: { x: number; y: number }, b: { x: number; y: number }, index: number) => {
    if (bowAmp === 0) return `L${b.x},${b.y}`;
    const c = bowControlPoint(a, b, seedId, index, bowAmp);
    return `Q${c.x},${c.y} ${b.x},${b.y}`;
  };
  const rightTop = { x: right, y: top + topRy };
  const rightBottom = { x: right, y: bottom - bottomRy };
  const leftBottom = { x: left, y: bottom - bottomRy };
  const leftTop = { x: left, y: top + topRy };
  const body = [
    `M${leftTop.x},${leftTop.y}`,
    `A${bodyW / 2},${topRy} 0 0 1 ${rightTop.x},${rightTop.y}`,
    wall(rightTop, rightBottom, 10),
    `A${bodyW / 2},${bottomRy} 0 0 1 ${leftBottom.x},${leftBottom.y}`,
    wall(leftBottom, leftTop, 12),
    'Z',
  ].join(' ');
  const lid =
    `M${left},${top + topRy} A${bodyW / 2},${topRy} 0 0 0 ${right},${top + topRy} ` +
    `A${bodyW / 2},${topRy} 0 0 0 ${left},${top + topRy}`;
  return { body, lid };
}

/**
 * Data Store's silhouette varies by kind — see the module comment on why
 * that matters ("silhouette, not iconography"). Generic and SQL keep the
 * classic vertical cylinder (`dataStoreCylinder`, unchanged from before this
 * kind family existed) since both are explicitly meant to still read as an
 * ordinary database; the other five kinds each get their own outline that
 * fills the node the same way the cylinder does.
 */
function database(node: DraftNode, ctx: DescribeContext): Shape[] {
  const palette = accentOf(ctx.theme, node.accent ?? 'neutral');
  const scale = dataStoreScale(node);
  const top = dataStoreGlyphTop(node);
  return [
    ...scaledGlyph(dataStoreGlyph(node, ctx), scale, node.width / 2, top - DS_GLYPH_TOP * scale),
    ...dataStoreCaption(node, ctx, palette, scale, top),
  ];
}

/**
 * A glyph, drawn at its normal size around the box's centre line, grown by `scale` about the top
 * of the box — so a bigger Data Store gets a bigger shape, not just more empty box around the same
 * one. Strokes keep their weight: the group scales them, so they are divided back here. At the
 * normal size (`scale` 1, every box up to the default) the shapes are returned untouched.
 */
function scaledGlyph(shapes: Shape[], scale: number, centreX: number, offsetY = 0): Shape[] {
  if (scale === 1 && offsetY === 0) return shapes;
  const unscaled = (stroke: Stroke | undefined): Stroke | undefined =>
    stroke && { ...stroke, width: stroke.width / scale, dash: stroke.dash?.map((length) => length / scale) };
  const restore = (shape: Shape): Shape => {
    switch (shape.t) {
      case 'rect':
      case 'ellipse':
      case 'path':
        return shape.stroke ? { ...shape, stroke: unscaled(shape.stroke) } : shape;
      case 'group':
        return { ...shape, children: shape.children.map(restore) };
      default:
        return shape;
    }
  };
  return [{ t: 'group', children: shapes.map(restore), scale, translate: { x: centreX * (1 - scale), y: offsetY } }];
}

/** A Data Store's glyph alone, at its normal size — see `database` for what goes around it. */
function dataStoreGlyph(node: DraftNode, ctx: DescribeContext): Shape[] {
  switch (node.databaseKind) {
    case 'nosql':
      return dataStoreNoSql(node, ctx);
    case 'cache':
      return dataStoreCache(node, ctx);
    case 'file-system':
      return dataStoreFileSystem(node, ctx);
    case 'object-storage':
      return dataStoreObjectStorage(node, ctx);
    case 'search-index':
      return dataStoreSearchIndex(node, ctx);
    case 'table':
      return dataStoreTable(node, ctx);
    default:
      return dataStoreCylinder(node, ctx);
  }
}

/**
 * Every Data Store kind is drawn the same way: one compact glyph anchored to the top of the node,
 * its name and kind stacked underneath — the Queue family's arrangement, applied here too.
 *
 * The alternative (which several of these kinds used to use) was to stretch the silhouette to the
 * node's full box and put the name *inside* it. That reads fine for a cylinder and badly for
 * everything else: a folder, a bucket and a card stack all have interior detail of their own, and
 * a name laid over it collides with the very thing that identifies the kind. Anchoring every kind
 * the same way is also what lets eight quite different silhouettes still read as one family.
 */
const DS_CAPTION_GAP = 5;

/** The caption under a Data Store's glyph. `generic` has no kind label of its own — it's the
 *  family's baseline, so it carries just the name. */
function dataStoreCaption(node: DraftNode, ctx: DescribeContext, palette: AccentPalette, scale = 1, glyphTop = DS_GLYPH_TOP * scale): Shape[] {
  return glyphCaption(node, ctx, palette, DATABASE_KIND_LABELS[node.databaseKind ?? 'generic'], scale, glyphTop);
}

/** The caption under a compact glyph: the name, with the kind under it when the kind has a word. */
function glyphCaption(
  node: DraftNode,
  ctx: DescribeContext,
  palette: AccentPalette,
  kindLabel: string | undefined,
  scale: number,
  glyphTop: number,
): Shape[] {
  const top = glyphTop + DS_GLYPH_HEIGHT * scale + DS_CAPTION_GAP;
  if (kindLabel) {
    return pinnedCaption(node, ctx, { top, kindLabel, nameColor: nameOnCanvas(palette, ctx) });
  }
  const text = node.text ?? '';
  if (!text.trim()) return [];
  const maxWidth = Math.max(16, node.width - PADDING * 2);
  const { layout, font } = fitLabel(text, {
    font: FONTS.nodeLabel,
    minFontSize: TEXT_SIZES.nodeLabelMin,
    maxWidth,
    maxHeight: Math.max(0, node.height - top - 4 - c4Reserve(node)),
    lineHeightRatio: LINE_HEIGHTS.label,
    measurer: ctx.measurer,
  });
  const detailTop = top + layout.height + C4_NAME_GAP;
  const detail = c4Detail(node, ctx, maxWidth, node.height - 4 - detailTop);
  return [
    { t: 'text', x: node.width / 2, y: top, layout, font, fill: nameOnCanvas(palette, ctx), align: 'middle', role: 'label', labelWidth: maxWidth },
    ...(detail ? detail.place(node.width / 2, detailTop, 'middle') : []),
  ];
}

/* -------------------------------------------------------------- artifact -- */

/**
 * An Artifact is drawn the way a Data Store is: a compact glyph, its name and kind underneath. The
 * glyph is the same sheet with its corner turned for every kind that is a file of some sort,
 * and what is drawn on the sheet says which. A Package is the one kind that is not a document, so
 * it is the one kind that is not a sheet: a carton (`parcelGlyph`). Nothing here is a card with a
 * cap or a cylinder, so a config beside the service that reads it can never be mistaken for a
 * second service or a second store.
 */
function artifact(node: DraftNode, ctx: DescribeContext): Shape[] {
  const palette = accentOf(ctx.theme, node.accent ?? 'neutral');
  const scale = dataStoreScale(node);
  const top = dataStoreGlyphTop(node);
  return [
    ...scaledGlyph(artifactGlyph(node, ctx, palette), scale, node.width / 2, top - DS_GLYPH_TOP * scale),
    ...glyphCaption(node, ctx, palette, ARTIFACT_KIND_LABELS[node.artifactKind ?? 'file'], scale, top),
  ];
}

/** The sheet, and the kind's mark on it, at its normal size. */
function artifactGlyph(node: DraftNode, ctx: DescribeContext, palette: AccentPalette): Shape[] {
  const w = Math.min(ARTIFACT_GLYPH_WIDTH, node.width - PADDING * 2);
  const x = node.width / 2 - w / 2;
  const y = DS_GLYPH_TOP;
  const h = DS_GLYPH_HEIGHT;
  const r = 4;
  const fold = 11;
  const stroke: Stroke = { color: palette.line, width: 1.5 };
  const mark: Stroke = { color: palette.chip, width: 1.4, linecap: 'round' };

  if (node.artifactKind === 'package') return parcelGlyph(node, ctx, { x, y, w, h }, palette, stroke, mark);

  const sheet = [
    `M${x + r},${y}`,
    `L${x + w - fold},${y}`,
    `L${x + w},${y + fold}`,
    `L${x + w},${y + h - r}`,
    `Q${x + w},${y + h} ${x + w - r},${y + h}`,
    `L${x + r},${y + h}`,
    `Q${x},${y + h} ${x},${y + h - r}`,
    `L${x},${y + r}`,
    `Q${x},${y} ${x + r},${y}`,
    'Z',
  ].join(' ');
  // The turned corner: the two edges of the flap, rounded where they meet.
  const flap = `M${x + w - fold},${y} L${x + w - fold},${y + fold - 2.5} Q${x + w - fold},${y + fold} ${x + w - fold + 2.5},${y + fold} L${x + w},${y + fold}`;

  return [
    { t: 'path', d: roughOutline(sheet, node.id, ctx), fill: palette.fill, stroke },
    { t: 'path', d: flap, fill: 'none', stroke: { color: palette.line, width: 1.2 } },
    ...artifactMark(node.artifactKind ?? 'file', { x, y, w, h }, palette, mark),
  ];
}

type Corner = { x: number; y: number };

/**
 * A Package: a sealed carton, seen from a little above and to one side, in the box the sheet would
 * have had. Its front face is the box's own left and bottom edges and its far edges the box's top
 * and right, so the glyph's anchor points are on the carton exactly as they are on a sheet; only
 * two corners are cut, each by less than the sheet's turned one.
 *
 * Three things make it a parcel and not a crate or a cube: the tape that runs over the lid and a
 * short way down the front, the seam it covers, and the address label low on the front face, which
 * is the family's ruled lines again, two short ones this time.
 */
function parcelGlyph(
  node: DraftNode,
  ctx: DescribeContext,
  box: { x: number; y: number; w: number; h: number },
  palette: AccentPalette,
  stroke: Stroke,
  mark: Stroke,
): Shape[] {
  const { x, y, w, h } = box;
  const profile = ctx.style.hand;
  // How far the carton goes back: across, and up. Kept in proportion on a box too narrow for the
  // full glyph, so the lid never swallows the front.
  const across = Math.min(PARCEL_DEPTH_X, w * 0.22);
  const up = PARCEL_DEPTH_Y;
  const front = x + w - across;
  const lid = y + up;

  // The carton's seven corners, each moved by the hand once and then shared by every line that
  // meets there. Put through `roughOutline` as separate paths, the outline's corners would move and
  // the edges drawn inside it would not, and at Sketch the lid came away from the box.
  const at = (index: number, px: number, py: number): Corner => ({
    x: px + jitter(node.id, index * 2, profile.outline),
    y: py + jitter(node.id, index * 2 + 1, profile.outline),
  });
  const frontTopLeft = at(0, x, lid);
  const backTopLeft = at(1, x + across, y);
  const backTopRight = at(2, x + w, y);
  const backBottomRight = at(3, x + w, y + h - up);
  const frontBottomRight = at(4, front, y + h);
  const frontBottomLeft = at(5, x, y + h);
  const frontTopRight = at(6, front, lid);

  const to = (p: Corner) => `L${p.x},${p.y}`;
  /** A corner turned on a small radius: in along one edge, out along the next. */
  const turned = (from: Corner, corner: Corner, next: Corner, r: number) => {
    const toward = (other: Corner) => {
      const length = Math.hypot(other.x - corner.x, other.y - corner.y) || 1;
      return { x: corner.x + ((other.x - corner.x) / length) * r, y: corner.y + ((other.y - corner.y) / length) * r };
    };
    const into = toward(from);
    const out = toward(next);
    return `L${into.x},${into.y} Q${corner.x},${corner.y} ${out.x},${out.y}`;
  };
  // Only the two corners that are the box's own are turned, as a sheet's are. The four where the
  // carton's faces meet stay sharp: they are folds in card.
  const outline = [
    `M${frontTopLeft.x},${frontTopLeft.y}`,
    to(backTopLeft),
    turned(backTopLeft, backTopRight, backBottomRight, 2.5),
    to(backBottomRight),
    to(frontBottomRight),
    turned(frontBottomRight, frontBottomLeft, frontTopLeft, 2.5),
    // Back to the start by name: the bow pass draws the runs it is given and drops a bare `Z`,
    // which left the carton without its left edge at Draft and Sketch.
    to(frontTopLeft),
    'Z',
  ].join(' ');
  // The three edges that meet at the front face's top right corner.
  const lidEdge = `M${frontTopLeft.x},${frontTopLeft.y} ${to(frontTopRight)} ${to(frontBottomRight)}`;
  const sideEdge = `M${frontTopRight.x},${frontTopRight.y} ${to(backTopRight)}`;
  // Tape: over the lid from the back edge to the front one, then a short way down the face.
  const tapeBack = { x: (backTopLeft.x + backTopRight.x) / 2, y: (backTopLeft.y + backTopRight.y) / 2 };
  const tapeFront = { x: (frontTopLeft.x + frontTopRight.x) / 2, y: (frontTopLeft.y + frontTopRight.y) / 2 };
  const tape = `M${tapeBack.x},${tapeBack.y} ${to(tapeFront)} L${tapeFront.x},${tapeFront.y + 8}`;
  const labelTop = y + h - 13;
  const label = `M${x + 6},${labelTop} H${x + 16} M${x + 6},${labelTop + 5.5} H${x + 12}`;

  // The corners are already where the hand put them; what is left is the bow of each straight run.
  const bowed = (d: string, key: string) => roughenPath(d, `${node.id}:${key}`, 0, profile.bow);
  const fold: Stroke = { color: palette.line, width: 1.2 };
  return [
    { t: 'path', d: bowed(outline, 'carton'), fill: palette.fill, stroke },
    { t: 'path', d: bowed(lidEdge, 'lid'), fill: 'none', stroke: fold },
    { t: 'path', d: bowed(sideEdge, 'side'), fill: 'none', stroke: fold },
    { t: 'path', d: `${tape} ${label}`, fill: 'none', stroke: mark },
  ];
}

/**
 * What is written on the sheet. A file is ruled lines. A config is two sliders, set differently: a
 * thing with values someone chose. A secret is a key. A certificate is a line of text over a seal
 * with its two ribbon tails, the one part of a paper certificate everyone recognises. A schema is a
 * pair of braces: the shape of something, with nothing in it. A policy is a shield with a tick, a
 * thing that lets through what it allows. A model is two layers of two nodes, each joined to both
 * of the other layer: the smallest drawing that is still a network.
 */
function artifactMark(
  kind: ArtifactKind,
  sheet: { x: number; y: number; w: number; h: number },
  palette: AccentPalette,
  mark: Stroke,
): Shape[] {
  const { x, y, w, h } = sheet;
  const left = x + 8;
  const right = x + w - 8;
  switch (kind) {
    case 'config': {
      const rows: Array<[cy: number, knob: number]> = [
        [y + 21, left + (right - left) * 0.28],
        [y + 31.5, left + (right - left) * 0.72],
      ];
      return rows.flatMap(([cy, knob]): Shape[] => [
        { t: 'path', d: `M${left},${cy} H${right}`, fill: 'none', stroke: mark },
        { t: 'ellipse', cx: knob, cy, rx: 3, ry: 3, fill: palette.fill, stroke: { color: palette.chip, width: 1.4 } },
      ]);
    }
    case 'secret': {
      const cy = y + 25.5;
      const ring = 4.6;
      const cx = left + ring - 0.5;
      const tip = right + 0.5;
      return [
        { t: 'ellipse', cx, cy, rx: ring, ry: ring, fill: 'none', stroke: { color: palette.chip, width: 1.4 } },
        { t: 'path', d: `M${cx + ring},${cy} H${tip} V${cy + 5.5} M${tip - 5},${cy} V${cy + 4}`, fill: 'none', stroke: mark },
      ];
    }
    case 'certificate': {
      const cx = right - 3.5;
      const cy = y + h - 13.5;
      const seal = 5;
      return [
        { t: 'path', d: `M${left},${y + 16} H${right - 9} M${left},${y + 22.5} H${left + 8}`, fill: 'none', stroke: mark },
        // The tails first, so the seal sits on top of where they are tied.
        { t: 'path', d: `M${cx - 2.6},${cy + 3.5} L${cx - 4.2},${cy + 10.5} M${cx + 2.6},${cy + 3.5} L${cx + 4.2},${cy + 10.5}`, fill: 'none', stroke: mark },
        { t: 'ellipse', cx, cy, rx: seal, ry: seal, fill: palette.fill, stroke: { color: palette.chip, width: 1.4 } },
        { t: 'ellipse', cx, cy, rx: 1.5, ry: 1.5, fill: palette.chip },
      ];
    }
    case 'schema': {
      // Each brace is one stroke: a hook, the spine, the cusp at the middle, and back.
      const cx = x + w / 2;
      const top = y + 17;
      const mid = y + 26;
      const bottom = y + 35;
      const brace = (side: 1 | -1) => {
        const spine = cx + side * 6.5;
        const hook = cx + side * 3.5;
        const cusp = cx + side * 9.5;
        return `M${hook},${top} Q${spine},${top} ${spine},${top + 3} V${mid - 2.5} Q${spine},${mid} ${cusp},${mid} Q${spine},${mid} ${spine},${mid + 2.5} V${bottom - 3} Q${spine},${bottom} ${hook},${bottom}`;
      };
      return [{ t: 'path', d: `${brace(-1)} ${brace(1)}`, fill: 'none', stroke: mark }];
    }
    case 'policy': {
      const cx = x + w / 2;
      const top = y + 15.5;
      const half = 8;
      const shield = [
        `M${cx},${top}`,
        `L${cx + half},${top + 3}`,
        `V${top + 9.5}`,
        `Q${cx + half},${top + 17} ${cx},${top + 20.5}`,
        `Q${cx - half},${top + 17} ${cx - half},${top + 9.5}`,
        `V${top + 3}`,
        'Z',
      ].join(' ');
      return [
        { t: 'path', d: shield, fill: palette.fill, stroke: { color: palette.chip, width: 1.4 } },
        { t: 'path', d: `M${cx - 3.6},${top + 10.2} L${cx - 1},${top + 12.8} L${cx + 3.8},${top + 7.4}`, fill: 'none', stroke: mark },
      ];
    }
    case 'model': {
      const cx = x + w / 2;
      const columns = [cx - 7, cx + 7] as const;
      const rows = [y + 20, y + 32] as const;
      const node = 2.7;
      // The links first, so each node sits on top of where they meet.
      const links = rows.flatMap((from) => rows.map((to) => `M${columns[0]},${from} L${columns[1]},${to}`)).join(' ');
      return [
        { t: 'path', d: links, fill: 'none', stroke: { ...mark, width: 1.2 } },
        ...columns.flatMap((nx) =>
          rows.map((ny): Shape => ({ t: 'ellipse', cx: nx, cy: ny, rx: node, ry: node, fill: palette.fill, stroke: { color: palette.chip, width: 1.4 } })),
        ),
      ];
    }
    default:
      return [{ t: 'path', d: `M${left},${y + 19} H${right} M${left},${y + 25.5} H${right} M${left},${y + 32} H${right - 7}`, fill: 'none', stroke: mark }];
  }
}

/**
 * Generic and SQL: a vertical cylinder.
 *
 * Generic adds three dots down the right of the barrel — "there is something in here" without
 * committing to what. SQL stacks two disc seams across it instead, the classic layered-database
 * read. SQL's reference sheet also hangs a small "SQL" badge off the barrel; that word is already
 * the caption directly underneath, so the seams carry the kind here and the badge is left off
 * rather than printing "SQL" twice in one node.
 */
function dataStoreCylinder(node: DraftNode, ctx: DescribeContext): Shape[] {
  const palette = accentOf(ctx.theme, node.accent ?? 'neutral');
  const w = Math.min(54, node.width - PADDING * 2);
  const x = node.width / 2 - w / 2;
  const y = DS_GLYPH_TOP;
  const h = DS_GLYPH_HEIGHT;
  const ry = Math.min(8, h * 0.19);
  const profile = ctx.style.hand;
  const stroke: Stroke = { color: palette.line, width: 1.5 };

  const { body, lid } = cylinderPaths(x, y, w, h, ry, node.id, profile.outline, profile.bow);
  const shapes: Shape[] = [
    { t: 'path', d: body, fill: palette.fill, stroke },
    { t: 'path', d: lid, fill: 'none', stroke },
  ];

  if (profile.retrace) {
    const retrace = cylinderPaths(x, y, w, h, ry, `${node.id}:retrace`, profile.outline, profile.bow);
    shapes.push(
      { t: 'path', d: retrace.body, fill: 'none', stroke: { color: palette.line, width: 1 }, opacity: 0.5 },
      { t: 'path', d: retrace.lid, fill: 'none', stroke: { color: palette.line, width: 1 }, opacity: 0.5 },
    );
  }

  if (node.databaseKind === 'sql') {
    // Two more disc seams, evenly down the barrel and drawn as the same ellipse arc the lid is,
    // so the whole thing reads as discs stacked in a housing rather than a tube with rings on it.
    for (const t of [0.42, 0.68]) {
      const seamY = y + ry + (h - ry * 2) * t;
      shapes.push({
        t: 'path',
        d: `M${x},${seamY} a${w / 2},${ry} 0 0 0 ${w},0`,
        fill: 'none',
        stroke: { color: palette.line, width: 1.2 },
        opacity: 0.75,
      });
    }
  } else {
    // Generic's three dots, down the right of the barrel. One path of three discs rather than
    // three `ellipse` shapes: the cylinder families are built entirely from paths (it's what lets
    // the Sketch retrace pass stay a clean body+lid pair), and this keeps that true.
    const dotX = x + w * 0.74;
    const midY = y + h / 2 + ry * 0.3;
    const dotR = 1.7;
    const disc = (cy: number) =>
      `M${dotX - dotR},${cy} a${dotR},${dotR} 0 1 0 ${dotR * 2},0 a${dotR},${dotR} 0 1 0 ${-dotR * 2},0`;
    shapes.push({
      t: 'path',
      d: [-7, 0, 7].map((dy) => disc(midY + dy)).join(' '),
      fill: palette.chip,
    });
  }

  return shapes;
}

/**
 * File System: a folder — a tab stepping up from the top-left of a body, with two ruled lines
 * inside it. One closed outline, not a body plus a separate tab, so the silhouette stays a single
 * shape at every roughness preset.
 */
function dataStoreFileSystem(node: DraftNode, ctx: DescribeContext): Shape[] {
  const palette = accentOf(ctx.theme, node.accent ?? 'neutral');
  const w = Math.min(56, node.width - PADDING * 2);
  const x = node.width / 2 - w / 2;
  const h = DS_GLYPH_HEIGHT;
  const r = 5;
  const tabW = w * 0.44;
  const tabH = 8;
  const y = DS_GLYPH_TOP + tabH;

  const d = [
    `M${x + r},${y - tabH}`,
    `L${x + tabW - r},${y - tabH}`,
    `Q${x + tabW},${y - tabH} ${x + tabW + 2},${y - tabH + 3}`,
    `L${x + tabW + 5},${y}`,
    `L${x + w - r},${y}`,
    `Q${x + w},${y} ${x + w},${y + r}`,
    `L${x + w},${y + h - tabH - r}`,
    `Q${x + w},${y + h - tabH} ${x + w - r},${y + h - tabH}`,
    `L${x + r},${y + h - tabH}`,
    `Q${x},${y + h - tabH} ${x},${y + h - tabH - r}`,
    `L${x},${y - tabH + r}`,
    `Q${x},${y - tabH} ${x + r},${y - tabH}`,
    'Z',
  ].join(' ');

  const bodyMid = y + (h - tabH) / 2;
  const lineX = x + 11;
  return [
    { t: 'path', d: roughOutline(d, node.id, ctx), fill: palette.fill, stroke: { color: palette.line, width: 1.5 } },
    {
      t: 'path',
      d: `M${lineX},${bodyMid - 4} h${w - 22} M${lineX},${bodyMid + 3} h${w - 30}`,
      fill: 'none',
      stroke: { color: palette.chip, width: 1.4, linecap: 'round' },
    },
  ];
}

/**
 * NoSQL: two document cards, the front one offset down-right of the back one, with a small field
 * of dots in its corner — "stacked documents, shape not fixed." Deliberately the opposite of
 * Cache's neat aligned stack.
 */
function dataStoreNoSql(node: DraftNode, ctx: DescribeContext): Shape[] {
  const palette = accentOf(ctx.theme, node.accent ?? 'neutral');
  const stroke: Stroke = { color: palette.line, width: 1.5 };
  const cardW = Math.min(44, (node.width - PADDING * 2) * 0.8);
  const cardH = 27;
  const offset = 9;
  const totalW = cardW + offset;
  const x = node.width / 2 - totalW / 2;
  const y = DS_GLYPH_TOP + (DS_GLYPH_HEIGHT - (cardH + offset)) / 2;

  const back = { x, y, w: cardW, h: cardH, r: 5 };
  const front = { x: x + offset, y: y + offset, w: cardW, h: cardH, r: 5 };

  const dots: Shape[] = [];
  for (let row = 0; row < 2; row += 1) {
    for (let col = 0; col < 3; col += 1) {
      dots.push({
        t: 'ellipse',
        cx: front.x + front.w - 20 + col * 6,
        cy: front.y + front.h - 12 + row * 6,
        rx: 1.5,
        ry: 1.5,
        fill: palette.chip,
      });
    }
  }

  return [
    outlineShape(`${node.id}:back`, ctx, back, { fill: palette.fill, stroke }),
    outlineShape(node.id, ctx, front, { fill: palette.fill, stroke }),
    { t: 'group', children: dots },
  ];
}

/**
 * Cache: three isometric chips stacked with air between them — layers you can drop and rebuild,
 * which is the whole point of a cache. Rhombuses rather than the flat slabs this used to draw:
 * flat bars read as Search Index's rows, and these need to be unmistakably a different family of
 * mark from those.
 */
function dataStoreCache(node: DraftNode, ctx: DescribeContext): Shape[] {
  const palette = accentOf(ctx.theme, node.accent ?? 'neutral');
  const stroke: Stroke = { color: palette.line, width: 1.5 };
  const chipW = Math.min(48, node.width - PADDING * 2);
  const chipH = 15;
  const cx = node.width / 2;
  // A quarter of the glyph apart, so each chip's corners are where a side's connection points are.
  const step = DS_GLYPH_HEIGHT / 4;
  const top = DS_GLYPH_TOP + step;

  const chip = (cy: number): Shape => ({
    t: 'path',
    d: roughOutline(
      [
        `M${cx},${cy - chipH / 2}`,
        `L${cx + chipW / 2},${cy}`,
        `L${cx},${cy + chipH / 2}`,
        `L${cx - chipW / 2},${cy}`,
        'Z',
      ].join(' '),
      `${node.id}:chip${cy}`,
      ctx,
    ),
    fill: palette.fill,
    stroke,
  });

  // Back to front, so each chip's outline sits cleanly on the one below it.
  return [
    chip(top + step * 2),
    chip(top + step),
    chip(top),
  ];
}

/**
 * Object Storage: a bucket — an elliptical rim over a body that tapers to a smaller base, a
 * handle on one side, and a few loose geometric objects inside. Abstract on purpose: objects of
 * whatever shape, dropped in a container, with no vendor's logo anywhere near it.
 */
function dataStoreObjectStorage(node: DraftNode, ctx: DescribeContext): Shape[] {
  const palette = accentOf(ctx.theme, node.accent ?? 'neutral');
  const stroke: Stroke = { color: palette.line, width: 1.5 };
  const topW = Math.min(50, node.width - PADDING * 2);
  const bottomW = topW * 0.66;
  const cx = node.width / 2;
  const y = DS_GLYPH_TOP + 3;
  const h = DS_GLYPH_HEIGHT - 6;
  const ry = 6;
  const topLeft = cx - topW / 2;
  const topRight = cx + topW / 2;
  const bottomLeft = cx - bottomW / 2;
  const bottomRight = cx + bottomW / 2;
  const bottomY = y + h;
  const cornerR = 4;

  const body = [
    `M${topLeft},${y}`,
    `L${bottomLeft + cornerR * 0.4},${bottomY - cornerR}`,
    `Q${bottomLeft + cornerR * 0.6},${bottomY} ${bottomLeft + cornerR + 1},${bottomY}`,
    `L${bottomRight - cornerR - 1},${bottomY}`,
    `Q${bottomRight - cornerR * 0.6},${bottomY} ${bottomRight - cornerR * 0.4},${bottomY - cornerR}`,
    `L${topRight},${y}`,
  ].join(' ');

  // The rim is the cylinder family's "lid" convention, reused — an open container, seen slightly
  // from above.
  const rim = `M${topLeft},${y} a${topW / 2},${ry} 0 0 0 ${topW},0 a${topW / 2},${ry} 0 0 0 ${-topW},0`;
  // One small handle, so the silhouette isn't symmetrical and reads as a pail rather than a cup.
  const handle = `M${topRight - 2},${y + 9} q6,3 4,10`;

  const markY = bottomY - 13;
  const tri = (mx: number, my: number, s: number) =>
    `M${mx},${my - s} L${mx + s},${my + s * 0.8} L${mx - s},${my + s * 0.8} Z`;

  return [
    { t: 'path', d: roughOutline(body, node.id, ctx), fill: palette.fill, stroke },
    { t: 'path', d: rim, fill: 'none', stroke },
    { t: 'path', d: handle, fill: 'none', stroke: { color: palette.line, width: 1.3 } },
    {
      t: 'path',
      d: `${tri(cx - 1, markY - 7, 3.4)} ${tri(cx - 6, markY, 3.4)}`,
      fill: palette.chip,
    },
    { t: 'rect', x: cx + 2, y: markY - 3, w: 6, h: 6, r: 1.5, fill: palette.chip },
  ];
}

/**
 * Search / Index: rows with a lens over them.
 *
 * An earlier revision drew tabbed catalogue cards and explicitly refused a magnifying glass, on
 * the grounds that a lens says "search the UI" rather than "a search index." Between a card
 * catalogue nobody under forty has used and the universal mark for looking something up, the lens
 * wins: the rows underneath are what say "an index," and the lens says what is done to them.
 */
function dataStoreSearchIndex(node: DraftNode, ctx: DescribeContext): Shape[] {
  const palette = accentOf(ctx.theme, node.accent ?? 'neutral');
  const stroke: Stroke = { color: palette.line, width: 1.5 };
  const rowW = Math.min(48, node.width - PADDING * 2);
  const rowH = 8;
  const gap = 5;
  const x = node.width / 2 - rowW / 2;
  const stackH = rowH * 3 + gap * 2;
  const y = DS_GLYPH_TOP + (DS_GLYPH_HEIGHT - stackH) / 2;

  const rows: Shape[] = [0, 1, 2].map((i) => ({
    t: 'rect',
    x,
    y: y + i * (rowH + gap),
    w: rowW,
    h: rowH,
    r: 3,
    fill: palette.fill,
    stroke,
  }));

  // Bottom-right, overlapping the last row — the lens sits *on* the index it searches.
  const lensR = 7.5;
  const lensCx = x + rowW - 4;
  const lensCy = y + stackH - 2;
  return [
    ...rows,
    // Filled with the shape's own surface colour, not the canvas colour: the lens overlaps the
    // bottom row and has to hide it, but a Data Store often sits on a tinted Boundary, where a
    // canvas-coloured disc would read as a hole punched through the shape.
    { t: 'ellipse', cx: lensCx, cy: lensCy, rx: lensR, ry: lensR, fill: palette.fill, stroke },
    {
      t: 'path',
      d: `M${lensCx + lensR * 0.7},${lensCy + lensR * 0.7} l4,4`,
      fill: 'none',
      stroke: { color: palette.line, width: 1.8, linecap: 'round' },
    },
  ];
}

/**
 * Table: a grid — a card with a filled header row and ruled columns. A logical table (or
 * collection) *inside* a store, not a store: two of these in one boundary must read as two tables
 * of one database, never as two physical stores in a distributed transaction.
 */
function dataStoreTable(node: DraftNode, ctx: DescribeContext): Shape[] {
  const palette = accentOf(ctx.theme, node.accent ?? 'neutral');
  const w = Math.min(54, node.width - PADDING * 2);
  const x = node.width / 2 - w / 2;
  const y = DS_GLYPH_TOP + 2;
  const h = DS_GLYPH_HEIGHT - 4;
  const r = 4;
  const headerH = 9;
  const cols = 3;
  const rows = 3;

  const rules: string[] = [];
  for (let i = 1; i < cols; i += 1) {
    const gx = x + (w * i) / cols;
    rules.push(`M${gx},${y} L${gx},${y + h}`);
  }
  for (let i = 1; i < rows; i += 1) {
    const gy = y + headerH + ((h - headerH) * i) / rows;
    rules.push(`M${x},${gy} L${x + w},${gy}`);
  }

  return [
    outlineShape(node.id, ctx, { x, y, w, h, r }, { fill: palette.fill, stroke: { color: palette.line, width: 1.5 } }),
    // Header row, clipped to the card's own rounded top the same way a Service's cap is.
    {
      t: 'group',
      clip: { x, y, w, h, r },
      children: [{ t: 'rect', x, y, w, h: headerH, fill: palette.chip }],
    },
    {
      t: 'group',
      clip: { x, y, w, h, r },
      children: [
        { t: 'path', d: rules.join(' '), fill: 'none', stroke: { color: palette.line, width: 1 }, opacity: 0.6 },
      ],
    },
  ];
}

/**
 * The (horizontal) tube's body + lid paths — the `queue()` analogue of `database()`'s
 * `cylinderPaths`, factored out for the same reason: calling it twice, independently seeded, is
 * what `retrace` needs at Sketch.
 */
function tubePaths(
  x: number,
  y: number,
  w: number,
  tubeH: number,
  rx: number,
  seedId: string,
  outlineAmp: number,
  bowAmp: number,
): { body: string; lid: string } {
  if (outlineAmp === 0 && bowAmp === 0) {
    const body = [
      `M${x + rx},${y}`,
      `a${rx},${tubeH / 2} 0 0 0 0,${tubeH}`,
      `l${w - rx * 2},0`,
      `a${rx},${tubeH / 2} 0 0 0 0,${-tubeH}`,
      'Z',
    ].join(' ');
    const lid = `M${x + w - rx},${y} a${rx},${tubeH / 2} 0 0 1 0,${tubeH} a${rx},${tubeH / 2} 0 0 1 0,${-tubeH}`;
    return { body, lid };
  }
  // Each defining point of the tube — left/right cap radius, top/bottom
  // walls — jitters independently, same discipline as `database()`.
  const j = (i: number) => jitter(seedId, i, outlineAmp);
  const leftRx = rx + j(0);
  const rightRx = rx + j(1);
  const top = y + j(2);
  const bottom = y + tubeH + j(3);
  const halfH = (bottom - top) / 2;
  const leftCapX = x + leftRx;
  const rightCapX = x + w - rightRx;
  // The tube's two straight top/bottom walls, each independently bowed at Draft/Sketch — same
  // "make the Z-closing segment explicit so it can curve too" treatment as `cylinderPaths`.
  const wall = (a: { x: number; y: number }, b: { x: number; y: number }, index: number) => {
    if (bowAmp === 0) return `L${b.x},${b.y}`;
    const c = bowControlPoint(a, b, seedId, index, bowAmp);
    return `Q${c.x},${c.y} ${b.x},${b.y}`;
  };
  const leftTop = { x: leftCapX, y: top };
  const leftBottom = { x: leftCapX, y: bottom };
  const rightBottom = { x: rightCapX, y: bottom };
  const rightTop = { x: rightCapX, y: top };
  const body = [
    `M${leftTop.x},${leftTop.y}`,
    `A${leftRx},${halfH} 0 0 0 ${leftBottom.x},${leftBottom.y}`,
    wall(leftBottom, rightBottom, 10),
    `A${rightRx},${halfH} 0 0 0 ${rightTop.x},${rightTop.y}`,
    wall(rightTop, leftTop, 12),
    'Z',
  ].join(' ');
  const lid =
    `M${rightCapX},${top} A${rightRx},${halfH} 0 0 1 ${rightCapX},${bottom} ` +
    `A${rightRx},${halfH} 0 0 1 ${rightCapX},${top}`;
  return { body, lid };
}

/** Same dash array `group()`'s boundary outline already uses — "dashed = subordinate" is an
 *  established visual meaning in this app, not a new one invented for the DLQ treatment. */
const DLQ_DASH = [6, 5];
/** Reduced visual weight for a generated DLQ's tube/icon shapes — never applied to its caption
 *  text, which must stay fully legible at small zoom and in exports. */
const DLQ_OPACITY = 0.75;

function queue(node: DraftNode, ctx: DescribeContext): Shape[] {
  const isDlq = node.deliveryRole === 'dead-letter';
  const palette = accentOf(ctx.theme, node.accent ?? 'neutral');
  // Recovery is recognizable by default; explicit accents (including neutral) remain the user's.
  const line = isDlq && node.accent === undefined ? accentOf(ctx.theme, 'amber').line : palette.line;
  const w = node.width - 1.5;
  const x = 0.75;
  const span = queueTubeOf(node);
  const y = span.top;
  const tubeH = span.bottom - span.top;
  const rx = tubeCapOf(tubeH, w);
  const profile = ctx.style.hand;

  // A horizontal cylinder — a pipe messages travel through — built the same
  // way `database()` builds its (vertical) one: elliptical caps joined by
  // straight edges, with one cap's seam drawn again on top as a "lid" so it
  // reads as an open tube rather than a solid capsule.
  const { body, lid } = tubePaths(x, y, w, tubeH, rx, node.id, profile.outline, profile.bow);

  // The message-icon cluster inside the tube is the one thing that differs between Queue,
  // Topic, and Stream — same tube, same lid, same stroke weight, so the three stay clearly one
  // Messaging family while still being distinguishable at a glance without reading the caption.
  function envelope(ex: number, ey: number, iw: number, ih: number): string {
    return [
      `M${ex},${ey}`,
      `h${iw}`,
      `v${ih}`,
      `h${-iw}`,
      'Z',
      `M${ex},${ey}`,
      `L${ex + iw / 2},${ey + ih * 0.6}`,
      `L${ex + iw},${ey}`,
    ].join(' ');
  }

  // Queue: a small number of envelopes in a row — messages waiting their turn, in order.
  function queueIcons(): string {
    const iconCount = 3;
    const iconW = 17;
    const iconH = 13;
    const iconGap = 6;
    const iconY = y + tubeH / 2 - iconH / 2;
    const startX = x + (w - (iconW * iconCount + iconGap * (iconCount - 1))) / 2;
    return Array.from({ length: iconCount }, (_, i) =>
      envelope(startX + i * (iconW + iconGap), iconY, iconW, iconH),
    ).join(' ');
  }

  // Topic: one source message with a small broadcast cue beside it (two nested, right-opening
  // arcs — a signal glyph, not an arrow) — fan-out to many subscribers, not a line of things
  // waiting.
  function topicIcons(): string {
    const iconW = 17;
    const iconH = 13;
    const iconY = y + tubeH / 2 - iconH / 2;
    const arcGap = 8;
    const outerArcR = 7;
    const groupWidth = iconW + arcGap + outerArcR;
    const startX = x + (w - groupWidth) / 2;
    const arcCx = startX + iconW + arcGap;
    const arcCy = y + tubeH / 2;
    const fanArc = (r: number) => `M${arcCx},${arcCy - r} A${r},${r} 0 0 1 ${arcCx},${arcCy + r}`;
    return [envelope(startX, iconY, iconW, iconH), fanArc(4), fanArc(outerArcR)].join(' ');
  }

  // Stream: records rather than envelopes — three small document tiles, each ruled with two short
  // lines, separated by chevrons showing the direction of travel. A plain stack of blank blocks
  // (the previous glyph) read as "three things"; ruled tiles read as "structured records moving
  // through," which is what distinguishes a stream from a queue of messages.
  function streamIcons(): string {
    const segCount = 3;
    const segW = 15;
    const segH = 15;
    const segGap = 9;
    const baseY = y + tubeH / 2 - segH / 2;
    const startX = x + (w - (segW * segCount + segGap * (segCount - 1))) / 2;
    const parts: string[] = [];
    for (let i = 0; i < segCount; i += 1) {
      const sx = startX + i * (segW + segGap);
      parts.push(`M${sx},${baseY} h${segW} v${segH} h${-segW} Z`);
      // Two rules inside each tile, inset so they never touch its border.
      parts.push(`M${sx + 3},${baseY + segH * 0.36} h${segW - 6}`);
      parts.push(`M${sx + 3},${baseY + segH * 0.64} h${segW - 7}`);
      if (i < segCount - 1) {
        const gx = sx + segW + segGap / 2;
        const gy = y + tubeH / 2;
        parts.push(`M${gx - 1.8},${gy - 2.6} L${gx + 1.4},${gy} L${gx - 1.8},${gy + 2.6}`);
      }
    }
    return parts.join(' ');
  }

  /** Where the DLQ's envelope pair starts, so the solid one here and the dashed one added after
   *  the icon path is built stay centred as a single group. */
  const DLQ_ICON_W = 17;
  const DLQ_ICON_H = 13;
  const DLQ_ICON_GAP = 7;
  const dlqStartX = x + (w - (DLQ_ICON_W * 2 + DLQ_ICON_GAP)) / 2;

  // DLQ: one delivered envelope and, trailing it, one that didn't make it (dashed, added
  // separately since a single path can't carry two dash patterns) — not a queue of things waiting
  // their turn. Centred as a pair exactly where the other kinds' icon clusters sit.
  function dlqIcon(): string {
    return envelope(dlqStartX, y + tubeH / 2 - DLQ_ICON_H / 2, DLQ_ICON_W, DLQ_ICON_H);
  }

  const icons = isDlq
    ? dlqIcon()
    : node.queueKind === 'topic'
      ? topicIcons()
      : node.queueKind === 'stream'
        ? streamIcons()
        : queueIcons();

  const dlqOpacity = isDlq ? DLQ_OPACITY : undefined;
  const iconShapes: Shape[] = [
    { t: 'path', d: icons, fill: 'none', stroke: { color: line, width: 1.2 }, opacity: dlqOpacity },
  ];
  const shapes: Shape[] = [
    { t: 'path', d: body, fill: palette.fill, stroke: { color: line, width: 1.5 }, opacity: dlqOpacity },
    { t: 'path', d: lid, fill: 'none', stroke: { color: line, width: 1.5 }, opacity: dlqOpacity },
  ];
  // A DLQ's dash belongs on the undelivered message, not on the pipe: the queue itself is a real,
  // working queue, and what's exceptional about it is the message sitting in it. So the tube stays
  // solid (only slightly dimmed) and a second, dashed envelope trails the solid one — "one that
  // made it, one that didn't." The whole-tube dash this used to carry said the infrastructure was
  // hypothetical, which was never the intent.
  if (isDlq) {
    iconShapes.push({
      t: 'path',
      d: envelope(dlqStartX + DLQ_ICON_W + DLQ_ICON_GAP, y + tubeH / 2 - DLQ_ICON_H / 2, DLQ_ICON_W, DLQ_ICON_H),
      fill: 'none',
      stroke: { color: line, width: 1.2, dash: DLQ_DASH },
      opacity: dlqOpacity,
    });
  }
  const iconScale = Math.max(1, tubeH / 32);
  shapes.push(...scaledGlyph(iconShapes, iconScale, node.width / 2, (y + tubeH / 2) * (1 - iconScale)));

  // Same "special opportunity" retrace pass as `database()` — Sketch only, independently
  // seeded. The icon glyphs above never retrace; they're small, identifying, and text-adjacent.
  if (profile.retrace) {
    const retrace = tubePaths(x, y, w, tubeH, rx, `${node.id}:retrace`, profile.outline, profile.bow);
    shapes.push(
      { t: 'path', d: retrace.body, fill: 'none', stroke: { color: line, width: 1 }, opacity: 0.5 },
      { t: 'path', d: retrace.lid, fill: 'none', stroke: { color: line, width: 1 }, opacity: 0.5 },
    );
  }

  // Below the tube: the name, with its kind as a small muted subtext line
  // underneath it — not a corner tag (this silhouette has no filled corner to
  // put one in) and not inline (a long name would crowd it). Same treatment
  // `variantCaption` gives every other variant, just stacked instead of
  // cornered.
  // Overrides regardless of `queueKind` — even a manually-retargeted DLQ (a rare, accepted edge
  // case: changing a generated DLQ's queue-kind dropdown doesn't clear `deliveryRole`) still reads
  // as "DLQ" rather than reverting to a generic kind caption.
  const kindLabel = isDlq ? 'DLQ' : QUEUE_KIND_LABELS[node.queueKind ?? 'queue'];

  // Keep the caption close to the tube as both move inside a taller box.
  const top = span.bottom + 1.25;
  shapes.push(...pinnedCaption(node, ctx, { top, kindLabel, nameColor: nameOnCanvas(palette, ctx) }));

  return shapes;
}

/**
 * Every Actor glyph shares this vertical envelope — starting `GLYPH_TOP` down from the container
 * edge and filling the same `GLYPH_SLOT` of height, regardless of kind — so the label never shifts
 * position when the user switches Human/System/Device, and each glyph reads as filling roughly the
 * same share of the container rather than floating as a small icon in a mostly-empty card.
 */
const GLYPH_TOP = ACTOR_FIGURE_TOP;
const GLYPH_SLOT = ACTOR_FIGURE_HEIGHT;
const GLYPH_BOTTOM = GLYPH_TOP + GLYPH_SLOT;
/** Tight on purpose — the glyph and the participant's name need to read as one unit, not two
 *  separate things with a gap between them. */
const GLYPH_LABEL_GAP = 6;
// Group is the widest actor glyph. Keep a small side margin while letting a resized actor's drawing
// fill most of its box; the label keeps its readable font size.
const ACTOR_GLYPH_WIDTH = ACTOR_FIGURE_REACH.group * 2;
const ACTOR_CAPTION_MARGIN = 26;

/**
 * Human: a simplified bust silhouette — a large head sitting just above a broad, closed
 * shoulder/torso shape, tinted with a very light wash of the line colour so the body reads as a
 * silhouette's mass rather than a thin wireframe arc. No facial features, no hair, no filled
 * avatar circle: it needs to read as "a person," not "a profile picture."
 */
function humanGlyph(
  node: DraftNode,
  cx: number,
  stroke: Stroke,
  ctx: DescribeContext,
): Shape[] {
  const headR = 13;
  const headCy = GLYPH_TOP + headR;
  const torsoRx = 30;
  // A modest rounded cap, not a shallow dome spanning the full width — most of the torso's
  // height is straight-sided "shoulders," with just a soft curve at the very top, so it reads as
  // a broad body rather than a flattened crescent.
  const capRy = 8;
  // The rounded cap's peak sits a few pixels inside the head's own bottom edge — the two
  // silhouettes overlap slightly, like a real neck, instead of floating apart with a gap.
  const peakY = headCy + headR - 3;
  const shoulderTopY = peakY + capRy;
  const left = cx - torsoRx;
  const right = cx + torsoRx;
  const bottom = GLYPH_BOTTOM;
  // A wash this light gives the body presence as a mass without competing with the container's
  // own (unfilled) card — still clearly lighter than a filled architecture shape.
  const bodyFill = 0.12;
  const profile = ctx.style.hand;
  const outlineAmp = profile.outline;
  const bowAmp = profile.bow;

  let torso: string;
  if (outlineAmp === 0 && bowAmp === 0) {
    torso = [
      `M${left},${bottom}`,
      `L${left},${shoulderTopY}`,
      `A${torsoRx},${capRy} 0 0 1 ${right},${shoulderTopY}`,
      `L${right},${bottom}`,
      'Z',
    ].join(' ');
  } else {
    const j = (i: number) => jitter(node.id, i, outlineAmp);
    const lb = { x: left + j(0), y: bottom + j(1) };
    const lt = { x: left + j(2), y: shoulderTopY + j(3) };
    const rt = { x: right + j(4), y: shoulderTopY + j(5) };
    const rb = { x: right + j(6), y: bottom + j(7) };
    const ry = capRy + j(8);
    // The torso's two side walls bow independently at Draft/Sketch — the bottom edge (the Z
    // close) stays straight, right where the participant's name begins just below it.
    const wall = (a: { x: number; y: number }, b: { x: number; y: number }, index: number) => {
      if (bowAmp === 0) return `L${b.x},${b.y}`;
      const c = bowControlPoint(a, b, node.id, index, bowAmp);
      return `Q${c.x},${c.y} ${b.x},${b.y}`;
    };
    torso = [
      `M${lb.x},${lb.y}`,
      wall(lb, lt, 20),
      `A${(rt.x - lt.x) / 2},${ry} 0 0 1 ${rt.x},${rt.y}`,
      wall(rt, rb, 22),
      'Z',
    ].join(' ');
  }

  const headOutline: Shape =
    outlineAmp === 0 && bowAmp === 0
      ? { t: 'ellipse', cx, cy: headCy, rx: headR, ry: headR, fill: 'none', stroke }
      : {
          t: 'path',
          d: roughEllipsePath(cx, headCy, headR, headR, `${node.id}:head`, outlineAmp, bowAmp),
          fill: 'none',
          stroke,
        };

  const shapes: Shape[] = [
    // The wash and its outline are two separate shapes sharing the same `d` — `opacity` dims a
    // shape's stroke along with its fill, and the outline needs to stay at full strength (the
    // same family stroke every other Actor line uses) while only the fill underneath is faint.
    // Torso first (behind), head last (in front) — the head reads as a clean, whole circle
    // sitting on top of the body, not overlapped by its fill.
    { t: 'path', d: torso, fill: stroke.color, opacity: bodyFill },
    { t: 'path', d: torso, fill: 'none', stroke },
    headOutline,
  ];
  // "Irregular actor shapes" — a retraced head is a distinctly hand-drawn tell that doesn't
  // touch the filled torso wash, Sketch only.
  if (profile.retrace) {
    shapes.push({
      t: 'path',
      d: roughEllipsePath(cx, headCy, headR, headR, `${node.id}:head-retrace`, outlineAmp, bowAmp),
      fill: 'none',
      stroke: { ...stroke, width: 1 },
      opacity: 0.55,
    });
  }

  return shapes;
}

/**
 * System: a computer — a wide monitor with an inset screen, standing on a neck and foot.
 *
 * This is the participant that isn't a person: a service account, a machine identity, an
 * integration acting on someone's behalf. A monitor says "a machine" at a glance, and its wide,
 * landscape proportion keeps it clear of Device's tall, pocket-sized silhouette.
 */
function systemGlyph(
  node: DraftNode,
  cx: number,
  stroke: Stroke,
  ctx: DescribeContext,
): Shape[] {
  const monitorW = 58;
  const monitorH = 31;
  const monitorX = cx - monitorW / 2;
  const monitorY = GLYPH_TOP;
  const screenInset = 4;
  const neckTop = monitorY + monitorH;
  const neckBottom = neckTop + 8;
  const footY = neckBottom + 1;
  const footHalf = 14;

  return [
    outlineShape(`${node.id}:actor-glyph`, ctx, { x: monitorX, y: monitorY, w: monitorW, h: monitorH, r: 4 }, { fill: 'none', stroke }),
    // The screen — restrained relative to the outer silhouette, like Device's.
    outlineShape(
      `${node.id}:actor-glyph-screen`,
      ctx,
      { x: monitorX + screenInset, y: monitorY + screenInset, w: monitorW - screenInset * 2, h: monitorH - screenInset * 2, r: 2 },
      { fill: stroke.color, opacity: 0.08 },
      0.6,
    ),
    // A tapered neck and a flat foot — what turns a rectangle into a desktop monitor.
    {
      t: 'path',
      d: `M${cx - 4},${neckTop} L${cx - 6},${neckBottom} M${cx + 4},${neckTop} L${cx + 6},${neckBottom}`,
      fill: 'none',
      stroke,
    },
    { t: 'path', d: `M${cx - footHalf},${footY} L${cx + footHalf},${footY}`, fill: 'none', stroke },
  ];
}

/**
 * Device: a vertically-proportioned device silhouette with a subtle inset screen area —
 * generic enough to read as a phone, terminal, ATM, or IoT client. No buttons, no screen
 * content, no decorative detail beyond that one inset — the silhouette alone is the point.
 */
function deviceGlyph(
  node: DraftNode,
  cx: number,
  stroke: Stroke,
  ctx: DescribeContext,
): Shape[] {
  const rectW = 26;
  const rectH = GLYPH_SLOT;
  const rectX = cx - rectW / 2;
  const rectY = GLYPH_TOP;
  const screenInset = 4;
  const screenX = rectX + screenInset;
  const screenY = rectY + 5;
  const screenW = rectW - screenInset * 2;
  const screenH = rectH - 14;

  return [
    outlineShape(`${node.id}:actor-glyph`, ctx, { x: rectX, y: rectY, w: rectW, h: rectH, r: 5 }, { fill: 'none', stroke }),
    // A small internal detail — restrained relative to the outer silhouette so it doesn't
    // out-express it, at 0.6x the outer body's own boost.
    outlineShape(
      `${node.id}:actor-glyph-screen`,
      ctx,
      { x: screenX, y: screenY, w: screenW, h: screenH, r: 2 },
      { fill: 'none', stroke },
      0.6,
    ),
  ];
}

/**
 * Group: three of Human's own bust silhouettes at reduced scale, overlapping — several people
 * acting together, not a new pictogram. The centre bust is drawn last (full size, full strength)
 * on top of two smaller, partially-hidden ones behind it, the same "who's in front" layering every
 * people-group icon uses. Deliberately reuses Human's construction (head + closed-shoulder torso)
 * rather than inventing a second body shape, so Group reads as "Human, but several" at a glance.
 */
function groupGlyph(
  node: DraftNode,
  cx: number,
  stroke: Stroke,
  ctx: DescribeContext,
): Shape[] {
  const bottom = GLYPH_BOTTOM;
  const profile = ctx.style.hand;
  const outlineAmp = profile.outline;
  const bowAmp = profile.bow;
  const bodyFill = 0.12;

  const bust = (seedSuffix: string, bustCx: number, headR: number, torsoRx: number, capRy: number, opacity: number): Shape[] => {
    const headCy = GLYPH_TOP + headR + (13 - headR);
    const peakY = headCy + headR - 2;
    const shoulderTopY = peakY + capRy;
    const left = bustCx - torsoRx;
    const right = bustCx + torsoRx;
    let torso: string;
    if (outlineAmp === 0 && bowAmp === 0) {
      torso = [
        `M${left},${bottom}`,
        `L${left},${shoulderTopY}`,
        `A${torsoRx},${capRy} 0 0 1 ${right},${shoulderTopY}`,
        `L${right},${bottom}`,
        'Z',
      ].join(' ');
    } else {
      const j = (i: number) => jitter(`${node.id}:${seedSuffix}`, i, outlineAmp);
      const lb = { x: left + j(0), y: bottom + j(1) };
      const lt = { x: left + j(2), y: shoulderTopY + j(3) };
      const rt = { x: right + j(4), y: shoulderTopY + j(5) };
      const rb = { x: right + j(6), y: bottom + j(7) };
      const wall = (a: { x: number; y: number }, b: { x: number; y: number }, index: number) => {
        if (bowAmp === 0) return `L${b.x},${b.y}`;
        const c = bowControlPoint(a, b, `${node.id}:${seedSuffix}`, index, bowAmp);
        return `Q${c.x},${c.y} ${b.x},${b.y}`;
      };
      torso = [`M${lb.x},${lb.y}`, wall(lb, lt, 20), `A${(rt.x - lt.x) / 2},${capRy} 0 0 1 ${rt.x},${rt.y}`, wall(rt, rb, 22), 'Z'].join(' ');
    }
    const headOutline: Shape =
      outlineAmp === 0 && bowAmp === 0
        ? { t: 'ellipse', cx: bustCx, cy: headCy, rx: headR, ry: headR, fill: 'none', stroke, opacity }
        : {
            t: 'path',
            d: roughEllipsePath(bustCx, headCy, headR, headR, `${node.id}:${seedSuffix}:head`, outlineAmp, bowAmp),
            fill: 'none',
            stroke,
            opacity,
          };
    return [
      { t: 'path', d: torso, fill: stroke.color, opacity: bodyFill * (opacity === 1 ? 1 : 0.8) },
      { t: 'path', d: torso, fill: 'none', stroke, opacity },
      headOutline,
    ];
  };

  // Back two are smaller and dimmer, side two are drawn first so the centre bust's outline sits
  // cleanly on top of their overlap.
  const shapes: Shape[] = [
    ...bust('left', cx - 19, 9, 15, 6, 0.55),
    ...bust('right', cx + 19, 9, 15, 6, 0.55),
    ...bust('centre', cx, 12, 22, 7, 1),
  ];
  return shapes;
}

/**
 * AI Agent: a robot head — a rounded head with an antenna, two ears, two eyes and a mouth.
 *
 * A robot is the shorthand people already use for "a bot," and it reads apart from System's monitor
 * at a glance: a face says "acts on its own," a screen says "a machine you integrate with." The head
 * carries Human's light body wash, so a user and an agent side by side read as two participants of
 * the same weight rather than a person beside an icon.
 */
function agentGlyph(
  node: DraftNode,
  cx: number,
  stroke: Stroke,
  ctx: DescribeContext,
): Shape[] {
  const bottom = GLYPH_BOTTOM;
  const headW = 44;
  const headH = 30;
  const headX = cx - headW / 2;
  const headY = bottom - headH;
  const antennaR = 3;
  const antennaCy = GLYPH_TOP + antennaR;
  const earW = 4;
  const earH = 12;
  const earY = headY + (headH - earH) / 2;
  const eyeY = headY + 12;
  const mouthY = headY + headH - 8;
  const feature = { fill: stroke.color };

  return [
    outlineShape(`${node.id}:actor-glyph-ear-left`, ctx, { x: headX - earW, y: earY, w: earW, h: earH, r: 1.5 }, { fill: 'none', stroke }),
    outlineShape(`${node.id}:actor-glyph-ear-right`, ctx, { x: headX + headW, y: earY, w: earW, h: earH, r: 1.5 }, { fill: 'none', stroke }),
    { t: 'path', d: `M${cx},${antennaCy + antennaR} L${cx},${headY}`, fill: 'none', stroke },
    { t: 'ellipse', cx, cy: antennaCy, rx: antennaR, ry: antennaR, ...feature },
    // Wash and outline as two shapes on one seed, so they trace the same hand-drawn path — the
    // same split Human's torso uses to keep the outline at full strength over a faint fill.
    outlineShape(`${node.id}:actor-glyph`, ctx, { x: headX, y: headY, w: headW, h: headH, r: 8 }, { fill: stroke.color, opacity: 0.12 }),
    outlineShape(`${node.id}:actor-glyph`, ctx, { x: headX, y: headY, w: headW, h: headH, r: 8 }, { fill: 'none', stroke }),
    { t: 'ellipse', cx: cx - 9, cy: eyeY, rx: 3.2, ry: 3.2, ...feature },
    { t: 'ellipse', cx: cx + 9, cy: eyeY, rx: 3.2, ry: 3.2, ...feature },
    { t: 'path', d: `M${cx - 7},${mouthY} L${cx + 7},${mouthY}`, fill: 'none', stroke: { ...stroke, linecap: 'round' } },
  ];
}

/**
 * Third Party: an office building — a tower with a lower wing beside it, windows and a door.
 *
 * A third party is an organisation outside this system's own ownership (a vendor, a partner), and
 * a building is the shorthand every diagramming vocabulary already uses for "a company." It keeps
 * clear of Human's bust and System's monitor, so the three read apart even at a glance.
 */
function thirdPartyGlyph(
  node: DraftNode,
  cx: number,
  stroke: Stroke,
  ctx: DescribeContext,
): Shape[] {
  const bottom = GLYPH_BOTTOM;
  // The tower sits left of centre and the wing right of it, so the pair as a whole is centred.
  const towerW = 30;
  const towerH = GLYPH_SLOT;
  const towerX = cx - 24;
  const towerY = bottom - towerH;
  const wingW = 18;
  const wingH = 24;
  const wingX = towerX + towerW;
  const wingY = bottom - wingH;
  const windowFill = { fill: stroke.color, opacity: 0.55 };
  const win = (x: number, y: number): Shape => ({ t: 'rect', x, y, w: 4, h: 4, r: 0.8, ...windowFill });

  const windows: Shape[] = [];
  for (const row of [0, 1, 2]) {
    for (const col of [0, 1, 2]) {
      windows.push(win(towerX + 6 + col * 7, towerY + 6 + row * 8));
    }
  }
  for (const row of [0, 1]) windows.push(win(wingX + 7, wingY + 5 + row * 8));

  const doorW = 7;
  const doorH = 8;
  return [
    outlineShape(`${node.id}:actor-glyph-wing`, ctx, { x: wingX, y: wingY, w: wingW, h: wingH, r: 2 }, { fill: 'none', stroke }),
    outlineShape(`${node.id}:actor-glyph`, ctx, { x: towerX, y: towerY, w: towerW, h: towerH, r: 2 }, { fill: 'none', stroke }),
    ...windows,
    {
      t: 'path',
      d: `M${towerX + towerW / 2 - doorW / 2},${bottom} v${-doorH} h${doorW} v${doorH}`,
      fill: 'none',
      stroke,
    },
  ];
}

/** The figure an Actor's kind is drawn as, at its normal size. */
function actorFigure(node: DraftNode, cx: number, stroke: Stroke, ctx: DescribeContext): Shape[] {
  switch (node.actorKind ?? 'human') {
    case 'system':
      return systemGlyph(node, cx, stroke, ctx);
    case 'device':
      return deviceGlyph(node, cx, stroke, ctx);
    case 'group':
      return groupGlyph(node, cx, stroke, ctx);
    case 'thirdParty':
      return thirdPartyGlyph(node, cx, stroke, ctx);
    case 'agent':
      return agentGlyph(node, cx, stroke, ctx);
    default:
      return humanGlyph(node, cx, stroke, ctx);
  }
}

/**
 * Actors default to a free-standing glyph and label. The optional light frame keeps the older
 * participant-card treatment; absent `actorFrame` preserves that look for existing diagrams.
 */
function actor(node: DraftNode, ctx: DescribeContext): Shape[] {
  const { palette, scale, offsetY, label, detailShapes } = actorFit(node, ctx);
  const cx = node.width / 2;
  // 1.5 — same body stroke weight as Service/Data Store/Queue, for one consistent line weight
  // across every technical shape.
  const stroke: Stroke = { color: palette.line, width: 1.5 };

  const card = { x: 0.75, y: 0.75, w: node.width - 1.5, h: node.height - 1.5, r: corner(ctx, 10) };
  const container = outlineShape(node.id, ctx, card, { fill: palette.fill, stroke });

  // The family's signature: one short bar straddling the top edge, near the left corner. It is
  // the whole Actor family's shared mark — every kind carries it, at the same size and offset, so
  // a row of participants reads as a set even when their glyphs are as different as a bust and a
  // phone. Drawn over the outline rather than inside it, so it reads as part of the edge.
  const barW = Math.min(34, card.w * 0.26);
  const topBar: Shape = {
    t: 'rect',
    x: card.x + 13,
    y: card.y - 1.5,
    w: barW,
    h: 3,
    r: 1.5,
    fill: palette.chip,
  };

  // Keep the glyph's original top inset instead of scaling the empty space above it, then centre
  // the visible glyph-and-label block in whatever height remains.
  const grownGlyph = scaledGlyph(actorFigure(node, cx, stroke, ctx), scale, cx, GLYPH_TOP * (1 - scale) + offsetY);
  const shapes: Shape[] = node.actorFrame === 'borderless' ? grownGlyph : [container, topBar, ...grownGlyph];
  if (label) shapes.push({ ...label, y: label.y + offsetY });
  shapes.push(...detailShapes.map((shape) => (shape.t === 'text' ? { ...shape, y: shape.y + offsetY } : shape)));
  return shapes;
}

/**
 * How an Actor's words are set in its box and what room they leave its figure: the scale the figure
 * is drawn at, how far the figure and its words are lowered together, and the words themselves.
 * Everything that knows where the figure is reads this one arrangement, the drawing (`actor`) and,
 * through `setActorStanding`, the connectors that end on it.
 */
function actorFit(node: DraftNode, ctx: DescribeContext) {
  const palette = accentOf(ctx.theme, node.accent);
  const cx = node.width / 2;
  // No on-shape kind caption ("HUMAN"/"SYSTEM"/"DEVICE") — unlike Service/Data Store/Queue, whose
  // silhouette is shared across every sub-kind, Actor's three kinds are already visually distinct
  // by shape; the only text this glyph needs is the participant's own name.
  const text = node.text ?? '';
  const maxWidth = Math.max(16, node.width - PADDING);
  const captionAt = (scale: number) => {
    const top = GLYPH_TOP + GLYPH_SLOT * scale + GLYPH_LABEL_GAP;
    if (!text.trim()) {
      return {
        label: null,
        detailShapes: [] as Shape[],
        contentBottom: top + FONTS.nodeLabel.size * LINE_HEIGHTS.label,
      };
    }
    const { layout, font } = fitLabel(text, {
      font: FONTS.nodeLabel,
      minFontSize: TEXT_SIZES.nodeLabelMin,
      maxWidth,
      maxHeight: Math.max(0, node.height - top - c4Reserve(node)),
      lineHeightRatio: LINE_HEIGHTS.label,
      measurer: ctx.measurer,
    });
    const label: Extract<Shape, { t: 'text' }> = {
      t: 'text',
      x: cx,
      y: top,
      layout,
      font,
      fill: nameOnCanvas(palette, ctx),
      align: 'middle',
      role: 'label',
      labelWidth: maxWidth,
    };
    const detailTop = top + layout.height + C4_NAME_GAP;
    const detail = c4Detail(node, ctx, maxWidth, node.height - 6 - detailTop);
    return {
      label,
      detailShapes: detail ? detail.place(cx, detailTop, 'middle') : [],
      contentBottom: detail ? detailTop + detail.height : top + layout.height,
    };
  };
  const baseline = captionAt(1);
  // Use only height left after the name and any C4 detail. Otherwise an arranger that grows an
  // actor to fit its description would grow the glyph too, take that room back, and grow it again.
  const extraHeight = Math.max(0, node.height - baseline.contentBottom - ACTOR_CAPTION_MARGIN);
  const scale = Math.max(1, Math.min((node.width - PADDING * 2) / ACTOR_GLYPH_WIDTH, 1 + extraHeight / GLYPH_SLOT));
  const { label, detailShapes, contentBottom } = scale === 1 ? baseline : captionAt(scale);
  const offsetY = Math.max(0, Math.floor((node.height - contentBottom - GLYPH_TOP) / 2));
  return { palette, scale, offsetY, label, detailShapes };
}

/**
 * Where an Actor's figure stands depends on the words under it, and only this module lays words
 * out: it hands the geometry the arrangement it draws, as it hands the glyphs their line counts
 * (`setWordsMeasure` above). A technology is taken out of the words exactly as `describeNode` takes
 * it out, for the mark it is drawn as.
 */
setActorStanding((shape) => {
  const node = { id: '', type: 'actor', x: 0, y: 0, ...shape } as DraftNode;
  const written = technologyWritten(node);
  const { scale, offsetY, label, detailShapes } = actorFit(
    written ? node : { ...node, technology: undefined },
    written ? { ...sizingContext(), spareTechnology: true } : sizingContext(),
  );
  const words = [label, ...detailShapes].flatMap((shape) =>
    shape?.t === 'text' ? shape.layout.lines.map((line, i) => ({ half: line.width / 2, top: shape.y + offsetY + i * shape.layout.lineHeight, bottom: shape.y + offsetY + (i + 1) * shape.layout.lineHeight })) : [],
  );
  return { scale, top: GLYPH_TOP + offsetY, words };
});

/* ----------------------------------------------------------------- notes -- */

/**
 * The geometry a note's body text is laid out in — used by `note()` to draw it and by the
 * canvas's inline editor to overlay a textarea on exactly the same rectangle, so the text does not
 * shift by a pixel between reading and editing. One source for both is what keeps them in step.
 */
export interface NoteLayout {
  left: number;
  top: number;
  right: number;
  bottom: number;
  font: FontSpec;
  lineHeight: number;
  /** A plain note is the quiet default — tint, bar and body, nothing else. Question, Warning and
   *  Decision keep their uppercase tag because the word itself is the point. */
  tagShown: boolean;
  tagHeight: number;
}

export function noteLayout(node: Pick<DraftNode, 'noteKind'>): NoteLayout {
  const tagShown = (node.noteKind ?? 'note') !== 'note';
  const tagHeight = FONTS.presetTag.size * LINE_HEIGHTS.label;
  return {
    left: NOTE_BAR_WIDTH + 10,
    top: tagShown ? NOTE_PADDING_TOP + tagHeight + 5 : NOTE_PADDING_TOP,
    right: 10,
    bottom: NOTE_PADDING_BOTTOM,
    font: FONTS.noteBody,
    lineHeight: FONTS.noteBody.size * LINE_HEIGHTS.body,
    tagShown,
    tagHeight,
  };
}

/** How many whole body lines fit in a note of this height. The half-pixel slack absorbs the
 *  floating-point drift of `lines × lineHeight` so a note sized by `naturalNoteHeight` always
 *  shows exactly the lines it was sized for, never one fewer. */
function noteMaxLines(height: number, geo: NoteLayout): number {
  return Math.max(1, Math.floor((height - geo.top - geo.bottom + 0.5) / geo.lineHeight));
}

/**
 * The height a note needs to show all of `text` at `node.width` — at least one line, at most
 * `NOTE_AUTO_MAX_HEIGHT`. The canvas grows a note to this on commit and never shrinks it: a box
 * the user sized by hand stays that way as long as its text still fits, the same rule code cards
 * already follow. (A fresh note starts at `DEFAULTS.noteHeight`, not here.)
 */
export function naturalNoteHeight(
  node: Pick<DraftNode, 'noteKind' | 'width'>,
  text: string,
  ctx: Pick<DescribeContext, 'measurer'>,
): number {
  const geo = noteLayout(node);
  const lines = text.trim()
    ? layoutText(text, {
        font: geo.font,
        maxWidth: Math.max(16, node.width - geo.left - geo.right),
        lineHeight: geo.lineHeight,
        measurer: ctx.measurer,
      }).lines.length
    : 1;
  const needed = Math.ceil(geo.top + lines * geo.lineHeight + geo.bottom);
  return Math.min(NOTE_AUTO_MAX_HEIGHT, needed);
}

/** How wide a Text element made from a sentence grows before it wraps instead. */
const TEXT_AUTO_MAX_WIDTH = 320;
/** …and how wide it may grow for a code block or a table, which read worse wrapped or squeezed. */
const TEXT_AUTO_MAX_WIDE = 560;

/** Every field that changes how a Text element's words are set. */
export type TextStyleFields = Pick<DraftNode, 'textRole' | 'annotation' | 'textBold' | 'textItalic' | 'textFont' | 'textBackground'>;

/**
 * The box a Text element needs to show all of `text` with its own font: one line up to
 * `TEXT_AUTO_MAX_WIDTH` (wider for a code block or a table), wrapped below that. `freeText` draws as
 * many lines as the height holds, so the height is exactly what it lays out. Never smaller than `min`.
 */
export function naturalTextSize(
  node: TextStyleFields,
  text: string,
  ctx: Pick<DescribeContext, 'measurer'>,
  min: { width: number; height: number },
): { width: number; height: number } {
  const font = fontForTextNode(node);
  const pad = textPaddingOf(node);
  const lay = (maxWidth: number) =>
    layoutRichText(text, { font, maxWidth, lineHeightRatio: LINE_HEIGHTS.body, measurer: ctx.measurer });
  let layout = lay(TEXT_AUTO_MAX_WIDTH);
  if (layout.naturalWidth > TEXT_AUTO_MAX_WIDTH && layout.boxes.some((box) => box.kind === 'code' || box.kind === 'table')) {
    layout = lay(Math.min(TEXT_AUTO_MAX_WIDE, Math.ceil(layout.naturalWidth)));
  }
  return {
    width: Math.max(min.width, Math.ceil(layout.width) + 4 + pad.x * 2),
    height: Math.max(min.height, Math.ceil(layout.height + pad.y * 2)),
  };
}

function note(node: DraftNode, ctx: DescribeContext): Shape[] {
  const kind = node.noteKind ?? 'note';
  const palette = accentOf(ctx.theme, node.accent ?? NOTE_ACCENTS[kind]);
  const geo = noteLayout(node);
  const shapes: Shape[] = [
    // No drop shadow, deliberately: a note is an annotation sitting flat on the canvas, and the
    // shadow is what says "architecture element" on a service or a data store.
    outlineShape(
      node.id,
      ctx,
      { x: 0.5, y: 0.5, w: node.width - 1, h: node.height - 1, r: corner(ctx, 6) },
      // Flat, not the accent gradient the architecture families wear: a note is an annotation
      // sitting on the canvas, and the gradient is part of what says "this is a system element."
      { fill: palette.fill, stroke: { color: palette.line, width: 1 } },
    ),
    // A colour bar rather than a sticky-note skeuomorph.
    {
      t: 'group',
      clip: { x: 0.5, y: 0.5, w: node.width - 1, h: node.height - 1, r: Math.min(corner(ctx, 6), (node.width - 1) / 2, (node.height - 1) / 2) },
      children: [
        { t: 'rect', x: 0.5, y: 0.5, w: NOTE_BAR_WIDTH, h: node.height - 1, fill: palette.chip },
      ],
    },
  ];

  if (geo.tagShown) {
    const tagLayout = layoutText(NOTE_LABELS[kind], {
      font: FONTS.presetTag,
      maxWidth: node.width,
      lineHeight: geo.tagHeight,
      maxLines: 1,
      measurer: ctx.measurer,
    });
    shapes.push({
      t: 'text',
      x: geo.left,
      y: NOTE_PADDING_TOP,
      layout: tagLayout,
      font: FONTS.presetTag,
      fill: palette.chip,
      align: 'start',
    });
  }

  const body = node.text ?? '';
  if (body.trim()) {
    const layout = layoutText(body, {
      font: geo.font,
      maxWidth: Math.max(16, node.width - geo.left - geo.right),
      lineHeight: geo.lineHeight,
      maxLines: noteMaxLines(node.height, geo),
      measurer: ctx.measurer,
    });
    shapes.push({
      t: 'text',
      x: geo.left,
      y: geo.top,
      layout,
      font: geo.font,
      fill: ctx.theme.text,
      align: 'start',
    });
  }
  return shapes;
}

/**
 * `textRole`'s base look, one `FontSpec` per role — the only place a role maps to a concrete
 * size/weight/stack. `body`/`label` are `FONTS.freeText`/`FONTS.connectorCaption` verbatim (not new
 * specs) so a node that never sets `textRole` — every node saved before this field existed —
 * renders byte-identical to before.
 */
const FONTS_BY_TEXT_ROLE: Record<TextRole, FontSpec> = {
  body: FONTS.freeText,
  label: FONTS.connectorCaption,
  heading: FONTS.freeTextHeading,
  title: FONTS.freeTextTitle,
  technical: FONTS.freeTextTechnical,
};

/**
 * A Text node's effective semantic role: an explicit `textRole` always wins; otherwise the legacy
 * `annotation` flag (still the only thing the starters gallery's files set) maps to `'label'`,
 * its one existing look. Absent of both is `'body'`. Shared by the renderer, the inline editor's
 * own CSS (`DraftNodeView.tsx`'s `editorStyle`), and the popover's role picker, so the three can
 * never disagree about what a node currently is.
 */
export function effectiveTextRole(node: Pick<DraftNode, 'textRole' | 'annotation'>): TextRole {
  return node.textRole ?? (node.annotation ? 'label' : 'body');
}

const TEXT_ALIGN_ANCHOR: Record<TextAlign, 'start' | 'middle' | 'end'> = {
  left: 'start',
  center: 'middle',
  right: 'end',
};

/**
 * The concrete `FontSpec` a Text node renders/measures/edits with: its role's base font, with
 * `textBold` forcing the heaviest weight, `textItalic` adding the style and `textFont` choosing the
 * face — independent choices, combinable with any role. Shared by `freeText` (the SVG renderer),
 * `naturalTextHeight` (auto-grow measurement), and `DraftNodeView.tsx`'s `editorStyle` (the live
 * textarea overlay), so all three can never disagree about what a styled Text node looks like.
 * Byte-identical to the role's own `FontSpec` object — not just equal, the same reference — whenever
 * none is set, so a node saved before these fields existed never picks up a stray `italic: false` key.
 */
export function fontForTextNode(node: Pick<DraftNode, 'textRole' | 'annotation' | 'textBold' | 'textItalic' | 'textFont'>): FontSpec {
  const baseFont = FONTS_BY_TEXT_ROLE[effectiveTextRole(node)];
  return node.textBold || node.textItalic || node.textFont
    ? {
        ...baseFont,
        ...(node.textFont ? { stack: node.textFont } : {}),
        weight: node.textBold ? 700 : baseFont.weight,
        ...(node.textItalic ? { italic: true as const } : {}),
      }
    : baseFont;
}

/** The inset between a Text element's box and its words: room for its background to show. */
export function textPaddingOf(node: Pick<DraftNode, 'textBackground'>): { x: number; y: number } {
  switch (node.textBackground) {
    case 'card':
      return { x: 12, y: 10 };
    case 'banner':
      return { x: 14, y: 10 };
    case 'marker':
      return { x: 5, y: 2 };
    default:
      return { x: 0, y: 0 };
  }
}

/**
 * Blank text used to render nothing at all — an empty Text node was a real, selectable, saved
 * document entry with zero shapes, i.e. permanently invisible the moment it was deselected. A
 * quiet dashed outline instead means there is never an invisible canvas object: it flows through
 * this same display-list pipeline, so it's visible whether selected, exported, or dimmed by
 * Focus/Presentation, with no special-casing anywhere else. Deliberately a plain rect, not run
 * through `outlineShape`'s personality jitter — an "this is empty" affordance should read as quiet
 * chrome, not hand-drawn noise, in every personality mode.
 */
function emptyTextPlaceholder(node: DraftNode, ctx: DescribeContext): Shape[] {
  if (node.width < 2 || node.height < 2) return [];
  return [
    {
      t: 'rect',
      x: 0.5,
      y: 0.5,
      w: node.width - 1,
      h: node.height - 1,
      r: 4,
      stroke: { color: ctx.theme.border, width: 1, dash: [4, 4] },
    },
  ];
}

/** A path's `d` with its numbers at two decimals: float noise in an exported SVG is only bytes. */
const pathD = (parts: TemplateStringsArray, ...values: number[]): string =>
  parts.reduce((out, part, index) => out + part + (index < values.length ? String(Math.round(values[index]! * 100) / 100) : ''), '');

/** GitHub's alert colours, in the diagram's own palette. */
const CALLOUT_ACCENTS: Record<CalloutKind, Accent> = {
  note: 'blue',
  tip: 'green',
  important: 'violet',
  warning: 'amber',
  caution: 'rose',
};

/** A highlighter is yellow unless the element has a colour of its own. */
const markerAccent = (accent: Accent | undefined): Accent => (accent && accent !== 'neutral' ? accent : 'amber');

interface TextInk {
  /** The words' own colour. */
  text: string;
  /** List markers, rules and quote bars: quieter than the words. */
  muted: string;
  /** A Markdown link, ~~struck~~ words and `[spans]{.colour}` keep their own colour unless knocked out. */
  knockout: boolean;
}

function textInkOf(node: DraftNode, ctx: DescribeContext): TextInk {
  const palette = accentOf(ctx.theme, node.accent);
  const accented = node.accent !== undefined && node.accent !== 'neutral';
  if (node.textBackground === 'banner') return { text: ctx.theme.canvas, muted: ctx.theme.canvas, knockout: true };
  if (node.textBackground === 'card') {
    return { text: accented ? palette.text : ctx.theme.text, muted: accented ? palette.chip : ctx.theme.textMuted, knockout: false };
  }
  if (effectiveTextRole(node) === 'label') return { text: ctx.theme.edgeText, muted: ctx.theme.edgeText, knockout: false };
  if (node.textBackground === 'marker') return { text: ctx.theme.text, muted: ctx.theme.textMuted, knockout: false };
  return { text: accented ? palette.chip : ctx.theme.text, muted: accented ? palette.chip : ctx.theme.textMuted, knockout: false };
}

const runFill = (run: RichRun, ink: TextInk, base: string, ctx: DescribeContext): string => {
  if (ink.knockout) return base;
  if (run.style.color) return accentOf(ctx.theme, run.style.color).chip;
  if (run.style.link) return ctx.theme.accents.blue.chip;
  return base;
};

/** An `i` or `!` drawn as strokes, not a glyph: no font can be missing it. */
function calloutGlyph(kind: CalloutKind, x: number, cy: number, size: number, color: string): Shape[] {
  const r = size / 2;
  const cx = x + r;
  const stroke: Stroke = { color, width: Math.max(1.2, size / 11), linecap: 'round' };
  const warn = kind === 'warning' || kind === 'caution';
  const outline: Shape = warn
    ? { t: 'path', d: pathD`M${cx} ${cy - r}L${cx + r} ${cy + r * 0.8}L${cx - r} ${cy + r * 0.8}Z`, stroke: { ...stroke, linecap: undefined } }
    : { t: 'ellipse', cx, cy, rx: r, ry: r, stroke };
  if (kind === 'tip') {
    return [outline, { t: 'path', d: pathD`M${cx - r * 0.42} ${cy + 0.02 * r}L${cx - r * 0.1} ${cy + r * 0.34}L${cx + r * 0.45} ${cy - r * 0.32}`, stroke }];
  }
  // `i` stands for information; `!` for everything that asks to be heeded.
  const bang = kind !== 'note';
  const top = warn ? cy - r * 0.25 : cy - r * 0.45;
  const bottom = warn ? cy + r * 0.25 : cy + r * 0.05;
  const dot = warn ? cy + r * 0.52 : cy + r * 0.42;
  return bang
    ? [outline, { t: 'path', d: pathD`M${cx} ${top}L${cx} ${bottom}M${cx} ${dot}L${cx} ${dot + 0.01}`, stroke }]
    : [outline, { t: 'path', d: pathD`M${cx} ${cy - r * 0.42}L${cx} ${cy - r * 0.41}M${cx} ${cy - r * 0.08}L${cx} ${cy + r * 0.45}`, stroke }];
}

function richCodeBlock(
  box: Extract<RichBox, { kind: 'code' }>,
  origin: { x: number; y: number },
  ctx: DescribeContext,
): Shape[] {
  const x = origin.x + box.x;
  const y = origin.y + box.y;
  const language = languageForFence(box.lang);
  const metrics = ctx.measurer.metrics(box.font);
  const lines = tokenizeCode(box.code, language);
  const codeTheme = CODE_THEMES[ctx.theme.name];
  const top = y + box.header + box.padY;
  const shapes: Shape[] = [
    { t: 'rect', x: x + 0.5, y: y + 0.5, w: box.w - 1, h: box.h - 1, r: 6, fill: ctx.theme.codeBg, stroke: { color: ctx.theme.codeBorder, width: 1 } },
  ];
  if (box.lang) {
    const label = LANGUAGE_LABELS[language] === 'Text' ? box.lang : LANGUAGE_LABELS[language];
    const font: FontSpec = { stack: 'mono', size: 9, weight: 500 };
    shapes.push({
      t: 'text',
      x: x + box.padX,
      y: y + 5,
      layout: layoutText(label.toLowerCase(), { font, maxWidth: Math.max(16, box.w - box.padX * 2), lineHeight: 12, maxLines: 1, measurer: ctx.measurer }),
      font,
      fill: ctx.theme.textFaint,
      align: 'start',
    });
  }
  const tints: Shape[] = [];
  if (language === 'diff') {
    lines.slice(0, box.visibleLines).forEach((line, index) => {
      const scope = line[0]?.scope;
      if (scope !== 'inserted' && scope !== 'deleted') return;
      tints.push({
        t: 'rect',
        x: x + 1,
        y: top + index * box.lineHeight,
        w: box.w - 2,
        h: box.lineHeight,
        fill: colorForScope(codeTheme, scope),
        opacity: 0.12,
      });
    });
  }
  shapes.push({
    t: 'group',
    // Code never wraps: a long line runs to the block's edge and is cut there, like an editor's.
    clip: { x: x + 1, y: y + 1, w: box.w - 2, h: box.h - 2, r: 5 },
    children: [
      ...tints,
      {
        t: 'code',
        x: x + box.padX,
        y: top,
        lines,
        font: box.font,
        lineHeight: box.lineHeight,
        charWidth: ctx.measurer.charWidth(box.font),
        ascent: metrics.ascent,
        descent: metrics.descent,
        theme: codeTheme,
        firstLine: 0,
        lastLine: Math.min(lines.length, box.visibleLines) - 1,
      },
    ],
  });
  return shapes;
}

/**
 * A Text element: Markdown, laid out by `layoutRichText` and drawn here — backgrounds and boxes
 * first, then the words, then what sits on the words (underlines, strike-throughs).
 */
function freeText(node: DraftNode, ctx: DescribeContext): Shape[] {
  const body = node.text ?? '';
  if (!body.trim()) return emptyTextPlaceholder(node, ctx);
  const font = fontForTextNode(node);
  const pad = textPaddingOf(node);
  const palette = accentOf(ctx.theme, node.accent);
  const ink = textInkOf(node, ctx);
  const layout = layoutRichText(body, {
    font,
    maxWidth: Math.max(16, node.width - pad.x * 2),
    lineHeightRatio: LINE_HEIGHTS.body,
    maxHeight: Math.max(font.size * LINE_HEIGHTS.body, node.height - pad.y * 2),
    measurer: ctx.measurer,
  });
  const origin = { x: pad.x, y: pad.y };
  const nodeAlign = TEXT_ALIGN_ANCHOR[node.textAlign ?? 'left'];

  const back: Shape[] = [];
  const under: Shape[] = [];
  const over: Shape[] = [];
  const lines: RichTextShape['lines'] = [];

  if (node.textBackground === 'card') {
    back.push(outlineShape(node.id, ctx, { x: 0.5, y: 0.5, w: node.width - 1, h: node.height - 1, r: corner(ctx, 8) }, { fill: palette.fill, stroke: { color: palette.line, width: 1 } }));
  } else if (node.textBackground === 'banner') {
    back.push(outlineShape(node.id, ctx, { x: 0, y: 0, w: node.width, h: node.height, r: corner(ctx, 6) }, { fill: palette.chip }));
  }

  for (const box of layout.boxes) {
    const x = origin.x + box.x;
    const y = origin.y + box.y;
    if (box.kind === 'code') {
      back.push(...richCodeBlock(box, origin, ctx));
    } else if (box.kind === 'rule') {
      back.push({ t: 'path', d: pathD`M${x} ${y}H${x + box.w}`, stroke: { color: ink.knockout ? ink.muted : ctx.theme.border, width: 1 } });
    } else if (box.kind === 'frame') {
      if (box.frame.kind === 'callout') {
        const tone = accentOf(ctx.theme, CALLOUT_ACCENTS[box.frame.callout!]);
        back.push(
          { t: 'rect', x: x + 0.5, y: y + 0.5, w: box.w - 1, h: box.h - 1, r: 6, fill: tone.fill, stroke: { color: tone.line, width: 1 }, opacity: ink.knockout ? 0.9 : undefined },
          { t: 'group', clip: { x, y, w: box.w, h: box.h, r: 6 }, children: [{ t: 'rect', x, y, w: 3, h: box.h, fill: tone.chip }] },
        );
      } else {
        back.push({ t: 'rect', x, y, w: 3, h: box.h, r: 1.5, fill: ink.knockout ? ink.muted : ctx.theme.borderStrong });
      }
    } else {
      // Table: a quiet ruled grid, the header row set apart by a fill.
      const header = box.rows.find((row) => row.header);
      if (header) back.push({ t: 'rect', x, y: origin.y + header.y, w: box.w, h: header.h, fill: ink.knockout ? 'rgba(0, 0, 0, 0.12)' : ctx.theme.codeBg });
      const rule: Stroke = { color: ink.knockout ? ink.muted : ctx.theme.border, width: 1 };
      for (const row of box.rows.slice(1)) back.push({ t: 'path', d: pathD`M${x} ${origin.y + row.y}H${x + box.w}`, stroke: rule });
      for (const column of box.columns.slice(1)) back.push({ t: 'path', d: pathD`M${origin.x + column.x} ${y}V${y + box.h}`, stroke: rule });
      back.push({ t: 'rect', x: x + 0.5, y: y + 0.5, w: box.w - 1, h: box.h - 1, r: 4, stroke: rule });
    }
  }

  for (const line of layout.lines) {
    let align = line.align ?? nodeAlign;
    // Right-to-left text starts at the right: "left aligned" means its own start.
    if (line.rtl && !line.align && align === 'start') align = 'end';
    const shift = align === 'middle' ? (line.avail - line.width) / 2 : align === 'end' ? line.avail - line.width : 0;
    const left = origin.x + line.left + Math.max(0, shift);
    const top = origin.y + line.top;
    const baseline = top + line.baseline;
    const base = line.callout ? accentOf(ctx.theme, CALLOUT_ACCENTS[line.callout]).chip : line.muted ? ctx.theme.textMuted : ink.text;
    const lineInk = ink.knockout ? ink.text : base;

    if (node.textBackground === 'marker' && line.runs.length > 0 && line.level !== 'cell') {
      back.push({
        t: 'rect',
        x: left - 3,
        y: top + line.height * 0.18,
        w: line.width + 6,
        h: line.height * 0.7,
        r: 3,
        fill: accentOf(ctx.theme, markerAccent(node.accent)).chip,
        opacity: ctx.theme.name === 'dark' ? 0.34 : 0.26,
      });
    }

    if (line.marker) {
      const marker = line.marker;
      const markerInk = ink.knockout ? ink.text : ink.muted;
      if (marker.kind === 'bullet') {
        const cx = origin.x + marker.x + marker.size / 2;
        const cy = top + line.baseline - (line.height > 0 ? font.size * 0.33 : 0);
        const r = marker.size / 2;
        if (marker.depth % 3 === 0) under.push({ t: 'ellipse', cx, cy, rx: r, ry: r, fill: markerInk });
        else if (marker.depth % 3 === 1) under.push({ t: 'ellipse', cx, cy, rx: r, ry: r, stroke: { color: markerInk, width: 1 } });
        else under.push({ t: 'rect', x: cx - r, y: cy - r, w: r * 2, h: r * 2, fill: markerInk });
      } else if (marker.kind === 'task') {
        const size = marker.size;
        const x = origin.x + marker.x + 1;
        const y = top + (line.height - size) / 2;
        const done = ink.knockout ? ink.text : accentOf(ctx.theme, node.accent && node.accent !== 'neutral' ? node.accent : 'green').chip;
        under.push(
          marker.checked
            ? { t: 'rect', x, y, w: size, h: size, r: 3, fill: done }
            : { t: 'rect', x: x + 0.5, y: y + 0.5, w: size - 1, h: size - 1, r: 3, stroke: { color: markerInk, width: 1.2 } },
        );
        if (marker.checked) {
          under.push({
            t: 'path',
            d: pathD`M${x + size * 0.24} ${y + size * 0.52}L${x + size * 0.43} ${y + size * 0.7}L${x + size * 0.77} ${y + size * 0.32}`,
            stroke: { color: ink.knockout ? palette.chip : ctx.theme.canvas, width: Math.max(1.4, size / 8), linecap: 'round' },
          });
        }
      } else if (marker.kind === 'callout') {
        under.push(...calloutGlyph(marker.callout, origin.x + marker.x, top + line.height / 2, marker.size, lineInk));
      } else {
        lines.push({ baseline, runs: [{ x: origin.x + marker.x, text: marker.text, width: marker.width, font: marker.font, fill: markerInk }] });
      }
    }

    const runs: TextRun[] = [];
    for (const run of line.runs) {
      const x = left + run.x;
      const fill = runFill(run, ink, lineInk, ctx);
      if (run.style.code) {
        under.push({
          t: 'rect',
          x,
          y: top + (line.height - run.font.size * 1.45) / 2,
          w: run.width,
          h: run.font.size * 1.45,
          r: 3,
          fill: ink.knockout ? 'rgba(0, 0, 0, 0.18)' : ctx.theme.codeBg,
          stroke: ink.knockout ? undefined : { color: ctx.theme.codeBorder, width: 1 },
        });
      }
      if (run.style.mark) {
        under.push({
          t: 'rect',
          x: x - 1,
          y: top + (line.height - run.font.size * 1.3) / 2,
          w: run.width + 2,
          h: run.font.size * 1.3,
          r: 2,
          fill: accentOf(ctx.theme, 'amber').chip,
          opacity: ctx.theme.name === 'dark' ? 0.38 : 0.3,
        });
      }
      const thin = Math.max(1, run.font.size / 15);
      if (run.style.link) {
        over.push({ t: 'path', d: pathD`M${x} ${baseline + run.font.size * 0.14}H${x + run.width}`, stroke: { color: fill, width: thin }, opacity: 0.7 });
      }
      if (run.style.strike) {
        over.push({ t: 'path', d: pathD`M${x} ${baseline - run.font.size * 0.3}H${x + run.width}`, stroke: { color: fill, width: thin } });
      }
      runs.push({ x: x + run.pad, text: run.text, width: run.width - run.pad * 2, font: run.font, fill });
    }
    if (runs.length > 0) lines.push({ baseline, ...(line.rtl ? { rtl: true } : {}), runs });
  }

  return [...back, ...under, { t: 'rich', lines }, ...over];
}

/** Where a Text node stops growing on its own as its text gets longer — same idea as
 *  `NOTE_AUTO_MAX_HEIGHT`, independent constant since Text has no header/padding chrome eating
 *  into it. Tall enough for a code block or a short table, which a Text element now holds. */
export const TEXT_AUTO_MAX_HEIGHT = 720;

/**
 * The height a Text node needs to show all of `text` at its current width, role and emphasis — at
 * least one line, at most `TEXT_AUTO_MAX_HEIGHT`. Mirrors `naturalNoteHeight`'s grow-only contract:
 * the canvas grows a Text box to this on commit and never shrinks it. Role/bold matter here, not
 * just width, because a heavier or larger font wraps at a different point than the body default.
 */
export function naturalTextHeight(
  node: Pick<DraftNode, 'width'> & TextStyleFields,
  text: string,
  ctx: Pick<DescribeContext, 'measurer'>,
): number {
  const font = fontForTextNode(node);
  const pad = textPaddingOf(node);
  const height = text.trim()
    ? layoutRichText(text, {
        font,
        maxWidth: Math.max(16, node.width - pad.x * 2),
        lineHeightRatio: LINE_HEIGHTS.body,
        measurer: ctx.measurer,
      }).height
    : font.size * LINE_HEIGHTS.body;
  return Math.min(TEXT_AUTO_MAX_HEIGHT, Math.ceil(height + pad.y * 2));
}

/**
 * The boundary header, laid out on one grid so every kind lines up with every other:
 *
 * - The row is `BOUNDARY_HEADER_HEIGHT` tall, measured from the outline's top edge (y 1); the
 *   Domain tab and the Deployment rule both end exactly there.
 * - The marker plate is centred in the row with the *same* gap above and to its left, and its
 *   corner radius is the outline's minus that gap — concentric with the boundary's own corner, so
 *   the plate reads as set into it rather than dropped near it.
 * - Every line of text is centred on the row by its cap height, so a title, a lone kind caption
 *   and the plate's glyph all share one optical centre line whatever is or isn't there.
 */
const BOUNDARY_RADIUS = 12;
const BOUNDARY_ROW_MID = 1 + BOUNDARY_HEADER_HEIGHT / 2;
const BOUNDARY_PLATE = 20;
const BOUNDARY_PLATE_GAP = (BOUNDARY_HEADER_HEIGHT - BOUNDARY_PLATE) / 2;
const BOUNDARY_MARKER = 12;
/** Left inset of a header that starts with text; also the tab's padding on either side of it. */
const BOUNDARY_INSET_X = 12;
const BOUNDARY_TEXT_GAP = 8;
/** Cap height as a fraction of font size, for the system UI sans every export uses. */
const CAP_HEIGHT = 0.71;
/** Cubic control distance for a quarter circle, as a fraction of the radius. */
const KAPPA = 0.5523;

/** The outline's rounded top-left corner as a path start, so a tab or band fills it exactly. */
function topLeftCorner(radius: number): string {
  const k = 1 + radius * (1 - KAPPA);
  return `M1 ${1 + radius} C1 ${k} ${k} 1 ${1 + radius} 1`;
}

function group(box: DraftNode, ctx: DescribeContext): Shape[] {
  const palette = accentOf(ctx.theme, box.accent);
  const style = BOUNDARY_STYLES[box.boundaryPreset ?? 'boundary'];
  // The front of a cluster gives up the strip its second edge shows in, so the pair fills the box
  // exactly: what the connectors meet is still the box's own edge.
  const node = style.behind ? { ...box, width: box.width - CLUSTER_BEHIND, height: box.height - CLUSTER_BEHIND } : box;
  const profile = ctx.style.hand;
  const boost = profile.boundaryBoost;
  const radius = boundaryRadius(node, ctx);
  const rect = { x: 1, y: 1, w: node.width - 2, h: node.height - 2, r: radius };
  const collapsed = isFolded(node);
  const stroke: Stroke = {
    color: boundaryLine(ctx.theme, node.accent),
    width: style.width,
    dash: style.dash,
    // A near-zero dash is a dot, and a dot needs a round cap to exist at all.
    linecap: style.dash?.some((d) => d < 1) ? 'round' : undefined,
  };
  // Fill and outline are two shapes, deliberately. They used to be one element carrying
  // `opacity: 0.35` for the sake of a barely-there fill — which faded the outline, and with it
  // the user's chosen colour, to a third of its strength. The fill stays faint; the line doesn't.
  const shapes: Shape[] = [
    // A collapsed one is a shape like any other: nothing shows through it.
    ...(collapsed ? [outlineShape(node.id, ctx, rect, { fill: ctx.theme.surface }, boost)] : []),
    outlineShape(node.id, ctx, rect, {
      fill: node.accent && node.accent !== 'neutral' ? palette.fill : ctx.theme.surface,
      opacity: (node.accent && node.accent !== 'neutral' ? 0.55 : 0.3) * (style.wash ?? 1),
    }, boost),
    outlineShape(node.id, ctx, rect, { fill: 'none', stroke, opacity: style.strokeOpacity }, boost),
  ];
  if (style.behind) {
    shapes.push({
      t: 'path',
      d: roughOutline(edgeBehind(box.width, box.height, radius), `${node.id}:behind`, ctx),
      fill: 'none',
      stroke: { ...stroke, width: 1 },
    });
  }

  // Only the boldest primitive in the whole system gets both of these: a second,
  // independently-seeded retrace pass, and a corner-overshoot pass — "someone just circled this
  // part" reads as more than one confident stroke, corners included. Sketch only.
  if (profile.retrace) {
    // Same clamp `outlineShape` applies to the primary outline above — kept in step so the retrace
    // pass can never draw a rounder corner than the outline it's retracing at the schema's minimum
    // boundary size.
    const retraceRadius = Math.min(rect.r, rect.w / 2, rect.h / 2);
    shapes.push({
      t: 'path',
      d: roughRectPath(rect.x, rect.y, rect.w, rect.h, retraceRadius, `${node.id}:retrace`, profile.outline * boost, profile.bow * boost),
      fill: 'none',
      stroke: { ...stroke, width: 1 },
      opacity: 0.5,
    });
  }
  if (profile.overshoot > 0) {
    const d = roughRectOvershootPath(rect.x, rect.y, rect.w, rect.h, node.id, profile.outline * boost, profile.overshoot * boost);
    if (d) shapes.push({ t: 'path', d, fill: 'none', stroke });
  }

  shapes.push(...boundaryHeader(node, ctx, style, palette));
  if (collapsed) shapes.push(...cardWords(node, ctx, style));
  if (node.failureDomain) shapes.push(...failureScopeCorners(node, ctx, rect, stroke.color));
  return shapes;
}

/**
 * What shows of a second frame standing `CLUSTER_BEHIND` down and right of the first: from where it
 * comes out past the first's right edge, round its own corner, to where it goes in under the bottom one.
 */
function edgeBehind(width: number, height: number, radius: number): string {
  const right = width - 1;
  const bottom = height - 1;
  const start = 1 + CLUSTER_BEHIND;
  const k = radius * (1 - KAPPA);
  // Where the first frame's edge cuts the second's rounded corner.
  const hidden = right - CLUSTER_BEHIND;
  const cut = radius > CLUSTER_BEHIND ? radius - Math.sqrt(Math.max(0, radius ** 2 - (radius - CLUSTER_BEHIND) ** 2)) : 0;
  const low = bottom - CLUSTER_BEHIND;
  return (
    `M${hidden} ${start + cut} Q${right} ${start + cut + 2} ${right} ${start + radius} L${right} ${bottom - radius} ` +
    `C${right} ${bottom - k} ${right - k} ${bottom} ${right - radius} ${bottom} L${start + radius} ${bottom} ` +
    `Q${start + cut + 2} ${bottom} ${start + cut} ${low}`
  );
}

/** How far a failure scope's corner mark runs along each edge from the corner's curve. */
const SCOPE_CORNER_REACH = 9;

/**
 * What a Boundary wears when someone has said its contents fail together (`DraftNode.failureDomain`):
 * each corner of its outline drawn again, a little heavier and never dashed, so the frame reads as
 * an edge that holds rather than a loose grouping. On top of whichever line the Boundary's kind
 * draws (dashed, dotted, solid), because what fails together is said apart from how it looks, and
 * in the outline's own colour, because colour is the person's. The scope's word is in the rail
 * above the corner (`railWords`).
 */
function failureScopeCorners(node: DraftNode, ctx: DescribeContext, rect: { x: number; y: number; w: number; h: number; r: number }, color: string): Shape[] {
  const r = Math.max(0, Math.min(rect.r, rect.w / 2, rect.h / 2));
  const reach = Math.min(SCOPE_CORNER_REACH, Math.max(0, rect.w / 2 - r), Math.max(0, rect.h / 2 - r));
  if (reach <= 0 && r <= 0) return [];
  const { x, y } = rect;
  const right = x + rect.w;
  const bottom = y + rect.h;
  const k = r * (1 - KAPPA);
  // M/L/C only — the command set `roughenPath` understands — so the corners wobble with the outline.
  const corners = [
    `M${x} ${y + r + reach} L${x} ${y + r} C${x} ${y + k} ${x + k} ${y} ${x + r} ${y} L${x + r + reach} ${y}`,
    `M${right - r - reach} ${y} L${right - r} ${y} C${right - k} ${y} ${right} ${y + k} ${right} ${y + r} L${right} ${y + r + reach}`,
    `M${right} ${bottom - r - reach} L${right} ${bottom - r} C${right} ${bottom - k} ${right - k} ${bottom} ${right - r} ${bottom} L${right - r - reach} ${bottom}`,
    `M${x + r + reach} ${bottom} L${x + r} ${bottom} C${x + k} ${bottom} ${x} ${bottom - k} ${x} ${bottom - r} L${x} ${bottom - r - reach}`,
  ];
  return corners.map((d, index) => ({
    t: 'path' as const,
    d: roughOutline(d, `${node.id}:scope:${index}`, ctx),
    fill: 'none',
    stroke: { color, width: 2.25, linecap: 'round' as const },
  }));
}

/**
 * One header row for every kind: [marker] Title  CAPTION. The title is the user's and always wins
 * the width — the kind caption only appears when it fits whole after it, and is dropped before the
 * title is ever shortened for it. The kind is never folded into the node's own `text`: a Domain
 * boundary named "Payments" still reads "Payments", not "Domain: Payments".
 */
/** Where a boundary's title starts: after its kind mark when it has one. The rename editor sits there
 *  even while the title is empty and no label shape exists to read it from. */
export function boundaryTitleX(node: DraftNode): number {
  return BOUNDARY_STYLES[node.boundaryPreset ?? 'boundary'].marker || boundaryLogo(node) ? 1 + BOUNDARY_PLATE_GAP + BOUNDARY_PLATE + BOUNDARY_TEXT_GAP : BOUNDARY_INSET_X;
}

/** A boundary's name as its one line: a break typed into it reads as a space, not as an ellipsis with the rest unseen. */
const boundaryTitle = (node: DraftNode) => (node.text ?? '').trim().replace(/\s*\n\s*/g, ' ');

/**
 * What follows a boundary's title, fullest first: its kind, its product, how many members it has.
 * A cluster that names its product says that instead of its kind: "AMAZON MSK" is a cluster already.
 */
/** Kinds whose word is left out where the name already says it. */
const SAYS_ITSELF: ReadonlySet<DraftNode['boundaryPreset']> = new Set(['zone', 'subnet', 'public-subnet', 'private-subnet', 'cluster']);

function boundaryCaptions(node: DraftNode, style: BoundaryStyle): string[] {
  const product = boundaryProductWritten(node);
  // A zone whose contents are said to fail together says ZONE above its corner already.
  // Nor does "Private subnet" need PRIVATE SUBNET after it. (The older kinds keep their word always:
  // a diagram drawn before these is drawn as it was.)
  const named = SAYS_ITSELF.has(node.boundaryPreset) && boundaryTitle(node).toLowerCase().includes(style.caption!.toLowerCase());
  const said = named || (node.boundaryPreset === 'cluster' ? node.technology : node.failureDomain === node.boundaryPreset);
  const kind = said ? undefined : style.caption;
  const count = clusterCount(node);
  const line = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(' · ').toUpperCase();
  return [...new Set([line(kind, product, count), line(kind, product), line(kind)])].filter(Boolean);
}

/** A boundary's title shares a row with its children below, so grow its width rather than
 *  wrapping the title into their space. Use the same font and insets as its display list. */
export function naturalBoundaryWidth(node: DraftNode, ctx: DescribeContext): number {
  const style = BOUNDARY_STYLES[node.boundaryPreset ?? 'boundary'];
  const title = layoutText(boundaryTitle(node), {
    font: FONTS.groupTitle,
    maxWidth: Number.POSITIVE_INFINITY,
    lineHeight: FONTS.groupTitle.size * LINE_HEIGHTS.label,
    measurer: ctx.measurer,
  });
  const rightInset = (style.header === 'tab' ? 1 + BOUNDARY_RADIUS + BOUNDARY_INSET_X : BOUNDARY_INSET_X) + (style.behind ? CLUSTER_BEHIND : 0);
  return Math.ceil(boundaryTitleX(node) + title.width + rightInset);
}

/** The row under the header of a collapsed boundary: its height, and where its words' middle is. Closer to
 *  the title where no rule parts the two. */
const cardRow = (style: BoundaryStyle) => (style.header === 'plain' ? { height: 25, middle: 7 } : { height: 31, middle: 15.5 });

const cardText = (words: string, maxWidth: number, ctx: DescribeContext) =>
  layoutText(words, { font: FONTS.nodeTechnology, maxWidth, lineHeight: FONTS.nodeTechnology.size * LINE_HEIGHTS.label, maxLines: 1, measurer: ctx.measurer });

/** What a collapsed boundary holds, under its name (`document/folding.ts`'s `cardOf` says it). */
function cardWords(node: FoldedCard, ctx: DescribeContext, style: BoundaryStyle): Shape[] {
  if (!node.holds) return [];
  const x = boundaryTitleX(node);
  const layout = cardText(node.holds, Math.max(16, node.width - x - BOUNDARY_INSET_X), ctx);
  const middle = 1 + BOUNDARY_HEADER_HEIGHT + cardRow(style).middle;
  return [{ t: 'text', x, y: middle + (CAP_HEIGHT * FONTS.nodeTechnology.size) / 2 - baselineOf(layout, 0), layout, font: FONTS.nodeTechnology, fill: ctx.theme.textMuted, align: 'start' }];
}

/** Room at the end of a card's header for the button that opens it, which is the canvas's alone. */
const CARD_BUTTON = 22;

/** How big a collapsed boundary is: its whole header, and what it holds under it. */
export function foldedCardSize(node: DraftNode, holds: string, ctx: DescribeContext): { width: number; height: number } {
  const style = BOUNDARY_STYLES[node.boundaryPreset ?? 'boundary'];
  const behind = style.behind ? CLUSTER_BEHIND : 0;
  const header = boundaryHeaderTextBox({ ...node, width: LIMITS.maxNodeSize }, ctx);
  const title = header ? header.x + header.width : boundaryTitleX(node);
  const words = boundaryTitleX(node) + cardText(holds, Number.POSITIVE_INFINITY, ctx).width;
  return {
    width: Math.ceil(Math.max(DEFAULTS.nodeWidth, title + CARD_BUTTON + BOUNDARY_INSET_X, words + BOUNDARY_INSET_X) + behind),
    height: Math.ceil(1 + BOUNDARY_HEADER_HEIGHT + cardRow(style).height + 1 + behind),
  };
}

/** The words in a boundary's header row (its title and kind caption), relative to its box — what a
 *  connector's caption must keep off. `undefined` when the header shows no text. */
export function boundaryHeaderTextBox(node: DraftNode, ctx: DescribeContext): { x: number; y: number; width: number; height: number } | undefined {
  const style = BOUNDARY_STYLES[node.boundaryPreset ?? 'boundary'];
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const shape of boundaryHeader(node, ctx, style, accentOf(ctx.theme, node.accent))) {
    if (shape.t !== 'text') continue;
    left = Math.min(left, shape.x);
    top = Math.min(top, shape.y);
    right = Math.max(right, shape.x + shape.layout.width);
    bottom = Math.max(bottom, shape.y + shape.layout.height);
  }
  return right > left ? { x: left, y: top, width: right - left, height: bottom - top } : undefined;
}

/**
 * What of a boundary's drawing a connector is kept off beside its box (`edges/boundaryLines.ts`), relative
 * to it: how far in from the right and bottom its front edge stands, the rule under its header, and its title
 * with the plate before it.
 */
export function boundaryMarks(node: DraftNode): { behind: number; rule?: number; title?: { x: number; y: number; width: number; height: number } } {
  const style = BOUNDARY_STYLES[node.boundaryPreset ?? 'boundary'];
  const words = boundaryHeaderTextBox(node, sizingContext());
  const plate = 1 + BOUNDARY_PLATE_GAP;
  const hasPlate = boundaryTitleX(node) > plate + BOUNDARY_PLATE;
  return {
    behind: style.behind ? CLUSTER_BEHIND : 0,
    ...(style.header === 'band' ? { rule: 1 + BOUNDARY_HEADER_HEIGHT } : {}),
    title: words && hasPlate ? { x: plate, y: plate, width: words.x + words.width - plate, height: BOUNDARY_PLATE } : words,
  };
}

/** A boundary's corner in its style: its outline and whatever its header cuts from that corner share it. */
function boundaryRadius(node: DraftNode, ctx: DescribeContext): number {
  // Never past what a header cut from the corner can hold.
  return Math.min(corner(ctx, BOUNDARY_RADIUS), BOUNDARY_HEADER_HEIGHT - 12, (node.width - 2) / 2, (node.height - 2) / 2);
}

function boundaryHeader(node: DraftNode, ctx: DescribeContext, style: BoundaryStyle, palette: AccentPalette): Shape[] {
  const radius = boundaryRadius(node, ctx);
  const shapes: Shape[] = [];
  const bottom = 1 + BOUNDARY_HEADER_HEIGHT;
  // A tab holds its text with the same padding on both sides, and never reaches the far corner.
  const right = style.header === 'tab' ? node.width - 1 - BOUNDARY_RADIUS - BOUNDARY_INSET_X : node.width - BOUNDARY_INSET_X;

  const x = boundaryTitleX(node);
  const logo = boundaryLogo(node, ctx.technologyIcons);
  if (style.marker || logo) {
    // The glyph sits on a small plate tinted with the boundary's own colour — a stamped kind mark
    // rather than an icon floating in the corner, and the first place a recolour shows.
    const plate = 1 + BOUNDARY_PLATE_GAP;
    shapes.push({
      t: 'rect',
      x: plate,
      y: plate,
      w: BOUNDARY_PLATE,
      h: BOUNDARY_PLATE,
      r: Math.max(1, radius - BOUNDARY_PLATE_GAP),
      fill: palette.chip,
      opacity: ctx.theme.name === 'dark' ? 0.18 : 0.13,
    });
    const inset = (BOUNDARY_PLATE - BOUNDARY_MARKER) / 2;
    // The product's own mark says more than its kind's would: a cluster that is Kafka wears Kafka's.
    shapes.push(
      logo
        ? {
            t: 'group',
            title: node.technology,
            translate: { x: plate + inset, y: plate + inset },
            scale: BOUNDARY_MARKER / 24,
            children: [{ t: 'path', d: logo.path, fill: palette.chip }],
          }
        : boundaryMarker(style.marker!, plate + inset, plate + inset, palette.chip),
    );
  }

  const title = boundaryTitle(node);
  // Shrinks (one step) but never wraps: the title sits above whatever children the boundary
  // contains, positioned independently of it, so a second line risks colliding with them —
  // unlike every other label here, a Boundary title stays single-line by design.
  const fitted = title
    ? fitLabel(title, {
        font: FONTS.groupTitle,
        minFontSize: TEXT_SIZES.groupTitleMin,
        maxWidth: Math.max(16, right - x),
        maxHeight: Math.max(0, node.height - 1),
        lineHeightRatio: LINE_HEIGHTS.label,
        maxLines: 1,
        measurer: ctx.measurer,
      })
    : null;
  const titleEnd = fitted ? x + fitted.layout.width : x;
  const captionX = fitted ? titleEnd + BOUNDARY_TEXT_GAP : x;

  let caption: TextLayout | null = null;
  // The most it can say that fits whole: a member count goes before the product, and all of it
  // before a letter of the title.
  for (const words of boundaryCaptions(node, style)) {
    const measured = layoutText(words, {
      font: FONTS.presetTag,
      maxWidth: Number.POSITIVE_INFINITY,
      lineHeight: FONTS.presetTag.size * LINE_HEIGHTS.label,
      maxLines: 1,
      measurer: ctx.measurer,
    });
    if (!fitted?.layout.truncated && captionX + measured.width <= right) {
      caption = measured;
      break;
    }
  }
  const headerEnd = caption ? captionX + caption.width : titleEnd;

  if (style.header === 'tab') {
    // A corner tab cut from the boundary's own top-left corner: it shares the outline's top and
    // left edges, so only its right and bottom edges are drawn. Sized to what it holds, with the
    // same padding after the text as before it.
    const tabRight = Math.min(node.width - 1 - radius, Math.max(headerEnd, BOUNDARY_INSET_X + 24) + BOUNDARY_INSET_X);
    const r = Math.max(1, radius - BOUNDARY_PLATE_GAP);
    // M/L/Q/C only — the command set `roughenPath` understands — so the edge wobbles with the
    // outline at Draft and Sketch instead of being dropped.
    const edge = `M${tabRight} 1 L${tabRight} ${bottom - r} Q${tabRight} ${bottom} ${tabRight - r} ${bottom} L1 ${bottom}`;
    shapes.push({
      t: 'path',
      d: `${topLeftCorner(radius)} L${tabRight} 1 L${tabRight} ${bottom - r} Q${tabRight} ${bottom} ${tabRight - r} ${bottom} L1 ${bottom} Z`,
      fill: palette.chip,
      opacity: ctx.theme.name === 'dark' ? 0.16 : 0.1,
    });
    shapes.push({
      t: 'path',
      d: roughOutline(edge, `${node.id}:tab`, ctx),
      fill: 'none',
      stroke: { color: palette.chip, width: 1 },
      opacity: 0.75,
    });
  } else if (style.header === 'band') {
    // A label plate ruled off from the contents across the full width — faint tint above, one
    // hairline under — so the runtime scope reads as infrastructure without a heavy panel.
    const w = node.width;
    const k = radius * (1 - KAPPA);
    shapes.push({
      t: 'path',
      d: `${topLeftCorner(radius)} L${w - 1 - radius} 1 C${w - 1 - k} 1 ${w - 1} ${1 + k} ${w - 1} ${1 + radius} L${w - 1} ${bottom} L1 ${bottom} Z`,
      fill: palette.chip,
      opacity: ctx.theme.name === 'dark' ? 0.08 : 0.06,
    });
    shapes.push({
      t: 'path',
      d: roughOutline(`M1 ${bottom} L${w - 1} ${bottom}`, `${node.id}:rule`, ctx),
      fill: 'none',
      stroke: { color: palette.chip, width: 1 },
      opacity: 0.6,
    });
  }

  // One baseline for the row: the title's, cap-centred on the row — or, with no title, the
  // caption's own — so the caption never drifts toward the border and the pair reads as one line.
  const baseline = BOUNDARY_ROW_MID + (CAP_HEIGHT * (fitted ? fitted.font.size : FONTS.presetTag.size)) / 2;
  if (fitted) {
    shapes.push({
      t: 'text',
      x,
      y: baseline - baselineOf(fitted.layout, 0),
      layout: fitted.layout,
      font: fitted.font,
      fill: style.quietTitle ? ctx.theme.textMuted : ctx.theme.text,
      align: 'start',
      role: 'label',
      labelWidth: right - x,
    });
  }
  if (caption) {
    shapes.push({
      t: 'text',
      x: captionX,
      y: baseline - baselineOf(caption, 0),
      layout: caption,
      font: FONTS.presetTag,
      fill: ctx.theme.textFaint,
      align: 'start',
    });
  }
  return shapes;
}

/**
 * The small kind marker at the head of a boundary's header — 12 units square, drawn in the
 * accent's chip colour (the same colour the swatch shows), so a recolour is visible here first.
 * Literal and generic on purpose: a window for a system, a connected trio for a network, a
 * deployable unit for a runtime scope. None implies more than the kind itself says — no lock or
 * shield on a network, no server rack on a deployment.
 */
function boundaryMarker(marker: NonNullable<BoundaryStyle['marker']>, x: number, y: number, color: string): Shape {
  const s: Stroke = { color, width: 1.25, linecap: 'round' };
  const at = (px: number, py: number) => `${x + px} ${y + py}`;
  switch (marker) {
    case 'system':
      return {
        t: 'group',
        children: [
          { t: 'rect', x: x + 0.75, y: y + 1.25, w: 10.5, h: 9.5, r: 2, fill: 'none', stroke: s },
          { t: 'path', d: `M${at(0.75, 4.5)} H${x + 11.25}`, fill: 'none', stroke: s },
        ],
      };
    case 'network':
      return {
        t: 'group',
        children: [
          { t: 'path', d: `M${at(6, 2.5)} L${at(2, 9.5)} H${x + 10} Z`, fill: 'none', stroke: { ...s, width: 1 } },
          { t: 'ellipse', cx: x + 6, cy: y + 2.5, rx: 2, ry: 2, fill: color },
          { t: 'ellipse', cx: x + 2, cy: y + 9.5, rx: 2, ry: 2, fill: color },
          { t: 'ellipse', cx: x + 10, cy: y + 9.5, rx: 2, ry: 2, fill: color },
        ],
      };
    case 'cluster':
      // Four of the same thing, run as one.
      return {
        t: 'group',
        children: [[1, 1], [7, 1], [1, 7], [7, 7]].map(([px, py]) => ({ t: 'rect' as const, x: x + px!, y: y + py!, w: 4, h: 4, r: 1, fill: 'none', stroke: s })),
      };
    case 'subnet':
      // One range out of a network: a frame with a part ruled off.
      return {
        t: 'group',
        children: [
          { t: 'rect', x: x + 0.75, y: y + 1.25, w: 10.5, h: 9.5, r: 2, fill: 'none', stroke: s },
          { t: 'path', d: `M${at(6, 1.25)} V${y + 10.75}`, fill: 'none', stroke: s },
        ],
      };
    case 'public-subnet':
      // A way through the frame's side: traffic can come from outside.
      return {
        t: 'path',
        d: `M${at(8, 1.25)} H${x + 2.75} Q${at(0.75, 1.25)} ${at(0.75, 3.25)} V${y + 8.75} Q${at(0.75, 10.75)} ${at(2.75, 10.75)} H${x + 8} M${at(4.5, 6)} H${x + 11.5} M${at(9, 3.5)} L${at(11.5, 6)} L${at(9, 8.5)}`,
        fill: 'none',
        stroke: s,
      };
    case 'private-subnet':
      // The same frame closed: what moves in it stays in it.
      return {
        t: 'group',
        children: [
          { t: 'rect', x: x + 0.75, y: y + 1.25, w: 10.5, h: 9.5, r: 2, fill: 'none', stroke: s },
          { t: 'path', d: `M${at(3.5, 6)} H${x + 8.5}`, fill: 'none', stroke: s },
        ],
      };
    case 'deployment':
      return {
        t: 'path',
        d: `M${at(6, 0.75)} L${at(11.25, 3.5)} V${y + 8.75} L${at(6, 11.5)} L${at(0.75, 8.75)} V${y + 3.5} Z M${at(0.75, 3.5)} L${at(6, 6.25)} L${at(11.25, 3.5)} M${at(6, 6.25)} V${y + 11.5}`,
        fill: 'none',
        stroke: s,
      };
  }
}

/* ------------------------------------------------------------ code cards -- */

function codeMetrics(ctx: DescribeContext) {
  const lineHeight = FONTS.code.size * LINE_HEIGHTS.code;
  const { ascent, descent } = ctx.measurer.metrics(FONTS.code);
  return {
    lineHeight,
    ascent,
    descent,
    charWidth: ctx.measurer.charWidth(FONTS.code),
  };
}

function codeCard(node: DraftNode, ctx: DescribeContext): Shape[] {
  const language = node.language ?? 'plaintext';
  const lines = tokenizeCode(node.code ?? '', language);
  const metrics = codeMetrics(ctx);
  const theme = CODE_THEMES[ctx.theme.name];

  const bodyTop = CODE_HEADER_HEIGHT;
  const bodyHeight = Math.max(0, node.height - bodyTop - CODE_PADDING_Y);
  // Only the lines that fit are emitted; a 500-line paste does not become 500
  // unseen SVG elements in the export.
  const visibleLines = Math.max(0, Math.floor(bodyHeight / metrics.lineHeight));

  const shapes: Shape[] = [
    outlineShape(
      node.id,
      ctx,
      { x: 0.5, y: 0.5, w: node.width - 1, h: node.height - 1, r: 8 },
      { fill: ctx.theme.codeBg, stroke: { color: ctx.theme.codeBorder, width: 1 }, shadow: true },
    ),
    {
      t: 'group',
      clip: { x: 0.5, y: 0.5, w: node.width - 1, h: node.height - 1, r: 8 },
      children: [
        {
          t: 'rect',
          x: 0.5,
          y: 0.5,
          w: node.width - 1,
          h: CODE_HEADER_HEIGHT,
          fill: ctx.theme.surfaceRaised,
        },
        {
          t: 'rect',
          x: 0.5,
          y: CODE_HEADER_HEIGHT,
          w: node.width - 1,
          h: 1,
          fill: ctx.theme.codeBorder,
        },
      ],
    },
  ];

  const tagLayout = layoutText(LANGUAGE_LABELS[language], {
    font: FONTS.presetTag,
    maxWidth: node.width,
    lineHeight: FONTS.presetTag.size * LINE_HEIGHTS.label,
    maxLines: 1,
    measurer: ctx.measurer,
  });
  shapes.push({
    t: 'text',
    x: CODE_PADDING_X,
    y: (CODE_HEADER_HEIGHT - tagLayout.height) / 2,
    layout: tagLayout,
    font: FONTS.presetTag,
    fill: ctx.theme.textFaint,
    align: 'start',
  });

  if (visibleLines > 0 && lines.length > 0) {
    shapes.push({
      t: 'group',
      clip: {
        x: 1,
        y: bodyTop,
        w: node.width - 2,
        h: node.height - bodyTop - 1,
        r: 0,
      },
      children: [
        {
          t: 'code',
          x: CODE_PADDING_X,
          y: bodyTop + CODE_PADDING_Y,
          lines,
          font: FONTS.code,
          lineHeight: metrics.lineHeight,
          charWidth: metrics.charWidth,
          ascent: metrics.ascent,
          descent: metrics.descent,
          theme,
          firstLine: 0,
          lastLine: Math.min(lines.length - 1, visibleLines - 1),
        },
      ],
    });
  }

  return shapes;
}

/**
 * The height a code card needs to show all its content, used when a card is
 * created from a paste so the user does not have to resize it by hand.
 */
export function naturalCodeSize(
  code: string,
  ctx: DescribeContext,
): { width: number; height: number } {
  const metrics = codeMetrics(ctx);
  const lines = code.split('\n');
  const longest = lines.reduce((max, line) => Math.max(max, line.length), 0);
  return {
    width: clamp(longest * metrics.charWidth + CODE_PADDING_X * 2 + 8, 260, 680),
    height: clamp(CODE_HEADER_HEIGHT + CODE_PADDING_Y * 2 + Math.min(lines.length, 40) * metrics.lineHeight, 110, 520),
  };
}


/** Whether a shape is a drawing in the middle of its box with its words below, not a card round them. */
export function wordsHang(node: DraftNode): boolean {
  return node.type === 'database' || node.type === 'artifact' || node.type === 'actor' || node.type === 'queue' || isGlyphShape(node);
}

/** How many lines of name a glyph shape keeps under its glyph while being edited, before the name
 *  is treated as a paragraph and given a wider column. */
const GLYPH_NAME_LINES = 3;
/** The boxes tried, while being edited, between the one a shape has and the wide column. */
const WIDER_BOXES = [160, 200, 240, 320];
/** How much deeper than it is wide a box may be when its words hang below a drawing. */
const COLUMN_DEPTH = 1.75;
/** How much larger than in the box it starts from a glyph may be drawn in the box its words are
 *  given (`naturalArchitectureSize`): past this it reads as a bigger thing, not the same one. */
const GLYPH_KEPT = 1.3;
/** The widest a written technology may be for a box to be made a line deeper for it. */
const WRITTEN_TECHNOLOGY = 200;
/** The tallest a card is made for its words, as a share of its width, before it is made wider. */
const CARD_DEPTH = 0.62;

/**
 * The box an architecture shape needs for its name and C4 detail to show in full, starting from its
 * current size and only ever growing — the size an arranged diagram gives it, so nothing it was
 * told arrives with an ellipsis.
 *
 * Asks the renderer itself rather than restating each kind's insets (a cube glyph, a tag row, a
 * notch, a Data Store glyph that scales with its box): `describeNode` is the one authority on
 * where text goes, and a second copy of that geometry would drift from it. Width grows first, to at
 * most `maxWidth`, until the name sits at its full size in `maxNameLines` (two by default); height then grows
 * until the detail fits. `fits` is false when even the largest box truncates something — the
 * caller reports that rather than accepting a clipped label silently.
 */
export function naturalArchitectureSize(
  node: DraftNode,
  ctx: DescribeContext,
  bounds: { maxWidth: number; maxHeight: number; maxNameLines?: number; technologyLine?: boolean } = { maxWidth: 280, maxHeight: 320 },
): { width: number; height: number; fits: boolean } {
  // Measured as it exists: a proposed drawing's treatment is how it looks, never what it needs.
  // A box is made a line deeper for a technology that is written on the shape, never wider than its
  // other words make it: a long one ("Spring Boot 3 on Kubernetes with Istio and Envoy sidecars") is
  // a sentence, and stays the mark it was with its words in Details.
  const technologyLine = Boolean(bounds.technologyLine) && technologyWritten(node) && ctx.measurer.width(`[${node.technology}]`, FONTS.nodeTechnology) <= WRITTEN_TECHNOLOGY;
  const verdict = (width: number, height: number) => captionVerdict(describeNode({ ...asMeasured(node), width, height }, ctx).shapes, node, bounds.maxNameLines ?? 2, technologyLine);
  const start = verdict(node.width, node.height);
  if (start.fits) return { width: node.width, height: node.height, fits: true };
  // The shapes drawn as a glyph with the name beneath it, not as a card around the name.
  const glyph = node.type === 'database' || node.type === 'artifact' || isGlyphShape(node);

  // For each width (growing in steps), the least height at which everything shows — by bisection,
  // since more height never shows less. The first width whose shape comes out no taller than it is
  // wide wins; failing that, the one needing the least height. A one-line part (a long technology)
  // can only be helped by width, which is why width is searched and not just grown for the name.
  const WIDTH_STEP = 20;
  const minHeightAt = (width: number): number | undefined => {
    if (!verdict(width, bounds.maxHeight).fits) return undefined;
    let low = node.height;
    let high = bounds.maxHeight;
    if (verdict(width, low).fits) return low;
    while (high - low > 2) {
      const mid = Math.floor((low + high) / 2);
      if (verdict(width, mid).fits) high = mid;
      else low = mid;
    }
    return high;
  };
  // Editing permits additional name lines. Avoid scanning every intermediate width for a pasted
  // paragraph: each verdict lays out the whole label. The box it has first, then a few a little
  // wider, then the wide column, gives the same readable result with bounded work even at the
  // document's text limit.
  if (bounds.maxNameLines === Number.POSITIVE_INFINITY) {
    // Words that hang below a drawing make a box about as tall as it is wide with one line of name,
    // so a second line, or a sentence of description, is a taller box and nothing out of the
    // ordinary. Held to a card's proportions, a Gateway renamed "Renamed orders" and a person given
    // one sentence went to the wide column, 640 across and over their neighbours.
    const hangs = wordsHang(node);
    const widths = [node.width, ...WIDER_BOXES.filter((wider) => wider > node.width && wider < bounds.maxWidth)];
    let first: { width: number; height: number } | undefined;
    for (const width of widths) {
      const height = minHeightAt(width);
      if (height === undefined) continue;
      first ??= { width, height };
      // A name past a few lines is a pasted paragraph: it takes the widest of these it can.
      const reads = hangs
        ? height <= width * COLUMN_DEPTH && (width === widths.at(-1) || nameLineCount({ ...node, width, height }, ctx) <= GLYPH_NAME_LINES)
        : height <= Math.max(node.height, width);
      if (reads) return { width, height, fits: true };
    }
    const height = minHeightAt(bounds.maxWidth);
    if (height !== undefined) return { width: bounds.maxWidth, height, fits: true };
    return first ? { ...first, fits: true } : { width: bounds.maxWidth, height: bounds.maxHeight, fits: false };
  }
  // A Data Store's glyph grows with the smaller of its box's two growths (`dataStoreScale`), so a box
  // grown both ways draws a giant glyph: for one, the shortest box that fits wins outright.
  //
  // A glyph Component is left out. Its glyph stays one size, and the shortest box for a description
  // is the widest one: 280 across around a glyph 54 across. A connector into the glyph's side then
  // crosses a hundred pixels of the shape's own empty box, with nowhere for its caption but on it,
  // and an arranged diagram with a described Adapter failed its readability check. It takes the
  // balanced box every card does. (A glyph Service has the same wide box and keeps it for now: the
  // layouts drawn around it are held to it.)
  const shortest = glyph && node.type !== 'component';
  // …but only among the boxes that leave the glyph about the size it was. The shortest box of all
  // is often a wide one, and a Data Store's glyph is as big as its box lets it be: a store with two
  // sentences under it took a box 240 across and was drawn at twice the size of the store beside
  // it, as if it were twice the database. A narrower box holds the same words in more lines under
  // a glyph that still reads as one of its kind. Only when no such box holds them does the
  // shortest of all win, as it did.
  const usualScale = shortest ? dataStoreScale(node) : 1;
  let best: { width: number; height: number } | undefined;
  let grown: { width: number; height: number } | undefined;
  for (let width = node.width; ; width = Math.min(bounds.maxWidth, width + WIDTH_STEP)) {
    const height = minHeightAt(width);
    if (height !== undefined) {
      // A card grows wider before it grows tall: a box as tall as it is wide holds a sentence as a
      // column of five or six short lines, where one a little wider holds it in three. (A glyph
      // Component's box is its glyph and the words under it, and is as deep as it is wide to start with.)
      if (!shortest && height <= Math.max(node.height, width * (glyph ? 1 : CARD_DEPTH))) return { width, height, fits: true };
      if (shortest && dataStoreScale({ ...node, width, height }) > usualScale * GLYPH_KEPT) {
        if (!grown || height < grown.height) grown = { width, height };
      } else if (!best || height < best.height) best = { width, height };
    }
    if (width >= bounds.maxWidth) break;
  }
  best ??= grown;
  return best ? { ...best, fits: true } : { width: bounds.maxWidth, height: bounds.maxHeight, fits: false };
}

/** How many lines a shape's name is set in at its current size — what tells a long name typed into a
 *  default-width box (grown taller line by line) from one that reads as a name. */
export function nameLineCount(node: DraftNode, ctx: DescribeContext): number {
  let lines = 0;
  const visit = (shape: Shape) => {
    if (shape.t === 'group') shape.children.forEach(visit);
    else if (shape.t === 'text' && shape.role === 'label') lines = Math.max(lines, shape.layout.lines.length);
  };
  describeNode(asMeasured(node), ctx).shapes.forEach(visit);
  return lines;
}

/** Whether every text in a shape's display list shows in full — the C4 detail drawn at all, not just
 *  not cut short, since a part with no room is left out rather than ellipsised — and whether the name
 *  shows at its own full size within the requested line count. */
function captionVerdict(shapes: Shape[], node: DraftNode, maxNameLines: number, technologyLine = false): { fits: boolean; nameComfortable: boolean } {
  let fits = true;
  let nameComfortable = true;
  // A technology is shown by its mark. One that is written too (`technologyWritten`) has to have
  // its line only where a size is being made for the shape (`technologyLine`): a shape that already
  // has a size shows it if there is room, and is never found too small for want of it.
  let technology = !node.technology || (Boolean(nodeTechnologyIcon(node)) && !technologyLine);
  let description = !node.description;
  const visit = (shape: Shape) => {
    if (shape.t === 'group') {
      shape.children.forEach(visit);
      return;
    }
    if (shape.t !== 'text') return;
    if (shape.layout.truncated) fits = false;
    if (shape.font === FONTS.nodeTechnology) technology = true;
    if (shape.font === FONTS.nodeDescription) description = true;
    if (shape.role === 'label') {
      if (shape.layout.truncated || shape.font.size < TEXT_SIZES.nodeLabel || shape.layout.lines.length > maxNameLines) {
        nameComfortable = false;
      }
    }
  };
  shapes.forEach(visit);
  return { fits: fits && nameComfortable && technology && description, nameComfortable };
}

export const CODE_LAYOUT = {
  headerHeight: CODE_HEADER_HEIGHT,
  paddingX: CODE_PADDING_X,
  paddingY: CODE_PADDING_Y,
} as const;
