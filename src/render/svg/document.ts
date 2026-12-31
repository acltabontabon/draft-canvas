import { canClassify } from '../../document/classifications';
import { drawnEdges, drawnFor, isFloor, keptApart, openPointsDrawn, shownNodes } from '../../document/folding';
import { proposedIn } from '../../document/proposed';
import { LIMITS } from '../../document/limits';
import { describeEdge } from '../../edges/describe';
import { obstaclesForEdge } from '../../edges/obstacles';
import { connectorRouteInputs } from '../../edges/connectorRoutes';
import { edgeRoutes } from '../../edges/edgeRoutes';
import { cornerWordsWidth, describeContext, describeNode, type DescribeContext } from '../../nodes/describe';
import { technologyMarkBounds } from '../../nodes/technology';
import { findFlow, stepIndexOf } from '../../document/flow';
import { visibleEdges } from '../../document/compensation';
import { recoverCappedSequence } from '../../nodes/sequenceFit';
import { boundsOf } from '../../document/operations';
import type { DraftDocument, DraftEdge, DraftFlow, DraftNode, OpenPoint } from '../../document/types';
import { unresolvedOpenPointsFor } from '../../document/openPoints';
import { MARKER_SIZE, describeMarker, describeMarkerKey, nodeMarkerOrigin } from '../../openPoints/marker';
import { describeAttachmentBadge } from '../../edges/attachmentChips';
import { flattenPath, laneIndex } from '../../edges/routing';
import { routingPlan } from '../../edges/bundles';
import { portalPlan } from '../../edges/portalPlan';
import { describeLegend } from '../../edges/legend';
import { crossingPlan } from '../../edges/crossings';
import { labelGroupPlan } from '../../edges/labelGroups';
import { replyLabelPlan } from '../../edges/replyLabels';
import { withWords, wordsPlan } from '../../edges/wordsPlan';
import { themeFor, type Theme, type ThemeName } from '../theme/tokens';
import { getMeasurer } from '../text/measure';
import { el, serialize, n, type SvgEl } from './element';
import { beginClipScope, emitDisplayList, emitShape, shadowColour, shadowFilter } from './emit';
import { beginIdScope, endIdScope, scopedId } from './ids';
import { hatchDefs, markerDefs } from './markers';
import { resolveStyle, type ResolvedStyle } from '../style/resolve';
import { backdropTile } from '../style/backdrop';
import type { DocumentStyle } from '../../document/style';
import type { PersonalityPreset } from '../../theme/usePersonality';
import type { Shape } from '../displayList';
import { inkOf, inkPaintBounds } from '../../document/ink';
import { inkPaint } from '../ink';
import type { Dimension } from '../../classifications/names';
import { describeClassKey, describeTag, TAG_HEIGHT, tagOrigin } from '../../classifications/tag';
import { readClasses, tagOf } from '../../classifications/view';

export interface ExportOptions {
  theme?: ThemeName;
  /**
   * The connectors drawn as proposed (`proposedIn(file).edges`), when `document` is one room of a
   * file: whether one is proposed can depend on another room. Absent, the room is asked of itself.
   */
  proposedEdges?: ReadonlySet<string>;
  /** Blank margin around the content, in canvas units. */
  padding?: number;
  transparent?: boolean;
  /** Restrict the export to these node ids (plus the edges between them). */
  only?: ReadonlySet<string>;
  /**
   * What this export is of, beyond the document — a room's path, say — when several exports of one
   * document may end up inlined on the same page. Folded into every id the SVG hands out (`ids.ts`).
   */
  idScope?: string;
  /** The flow currently selected for step-badge overlay, if any — "what you see is what you export". */
  selectedFlowId?: string;
  /** Whether to draw the style's backdrop behind the diagram. Defaults to `true`. */
  includeBackground?: boolean;
  /** How the picture is drawn, in place of the diagram's own style. For a preview of a style the
   *  diagram does not carry (yet). */
  style?: ResolvedStyle;
  /** The style a diagram with none of its own is drawn in: the one in use on this device. */
  deviceStyle?: DocumentStyle;
  /** The drawing hand such a diagram is drawn in when no device style is given. Defaults to `'clean'`. */
  preset?: PersonalityPreset;
  /**
   * Whether the picture keeps the open-point markers, with a key naming the kinds that appear.
   * Defaults to `true`: an image that silently dropped them would make every unsettled assumption
   * look decided. `false` is the deliberate choice to leave them out — nothing about it is an
   * approval.
   */
  openPoints?: boolean;
  /** No key of any kind is needed when drawing a transient camera-sized room picture. */
  openPointKey?: boolean;
  /**
   * Whether the picture carries a legend of the line styles it uses (`edges/legend.ts`), below the
   * architecture beside the open-point key. Defaults to `false`: the canvas shows one only when
   * asked, and an export shows what the canvas does.
   */
  legend?: boolean;
  /**
   * The classification the picture shows, read from the whole file (`classifications/names.ts`): a tag on
   * everything declared in it, and a key that counts them. Absent, the picture says nothing of any.
   */
  classes?: Dimension;
  /** Preserve element ids in SVG data attributes for an interactive embedding. */
  identifyElements?: boolean;
  /**
   * The strength each shape and connector is drawn at, for a transient picture of the canvas as it
   * is being shown (a room flown between views while presenting, `presentation/shown.ts`). Never
   * passed by an export of a diagram: left out, the picture is the plain one.
   */
  decorateNode?: SceneOptions['decorateNode'];
  decorateEdge?: SceneOptions['decorateEdge'];
  /**
   * Whether the picture keeps the room's handwritten sketches, drawn over everything as on the
   * canvas. Defaults to `true`. A selection-only export (`only`) leaves them out: a sketch belongs
   * to the view, not to any one shape.
   */
  ink?: boolean;
}

/**
 * A room's sketches as SVG, in room coordinates — the same paint the canvas draws
 * (`render/ink.ts`). Kept to plain paths so a vector editor opens them as editable lines.
 */
export function inkSvgEls(document: Pick<DraftDocument, 'ink'>, theme: ThemeName): SvgEl[] {
  return inkOf(document).map((stroke) => {
    const paint = inkPaint(stroke, theme);
    const attrs: Record<string, string | number> = {
      d: paint.d,
      transform: `translate(${n(stroke.x)} ${n(stroke.y)})`,
    };
    if (paint.mode === 'fill') {
      attrs.fill = paint.color;
    } else {
      attrs.fill = 'none';
      attrs.stroke = paint.color;
      attrs['stroke-width'] = n(paint.width);
      attrs['stroke-linecap'] = 'round';
      attrs['stroke-linejoin'] = 'round';
    }
    if (paint.opacity < 1) attrs.opacity = paint.opacity;
    if (paint.blend) attrs.style = `mix-blend-mode:${paint.blend}`;
    return el('path', attrs);
  });
}

export interface RenderedSvg {
  svg: string;
  width: number;
  height: number;
  /** Document coordinates at the exported SVG's origin, before its content translation. */
  origin: { x: number; y: number };
}

const DEFAULT_PADDING = 32;
/** Clear space between the bottom of the architecture and the open-point key beneath it. */
const KEY_GAP = 18;

/** A node or edge's visual decoration beyond its own describer — opacity/filter tiering, plus a
 *  connector's pulse phase. `undefined` from a decorator means "no change from the plain export". */
export interface Decoration {
  opacity?: number;
  /** A literal SVG `filter` CSS value, e.g. `grayscale(0.5)`. */
  filter?: string;
}

export interface SceneOptions {
  identifyElements?: boolean;
  only?: ReadonlySet<string>;
  selectedFlow?: DraftFlow;
  /** Clip-path id scope (see `beginClipScope`). Defaults to `'export'`; anything drawn into the
   *  live page beside the canvas needs its own. */
  clipScope?: string;
  decorateNode?: (node: DraftNode) => Decoration | undefined;
  /** `pulseTarget` picks which of a request/response connector's two lines the pulse animates —
   *  see `DescribedEdge.responseLine` in `edges/describe.ts`. Defaults to `'request'` (the primary
   *  line) when omitted, i.e. every existing caller's behavior is unchanged. */
  decorateEdge?: (
    edge: DraftEdge,
  ) => (Decoration & { pulsePhase?: number; pulseTarget?: 'request' | 'response' }) | undefined;
  /** The unresolved points whose markers the scene draws. Absent or empty draws none. */
  openPoints?: readonly OpenPoint[];
  /** The classification whose tags the scene draws. */
  classes?: Dimension;
}

export interface Scene {
  nodes: DraftNode[];
  /** Boundary ("group") nodes, painted behind connectors so lines stay readable across a group. */
  backdropEls: SvgEl[];
  nodeEls: SvgEl[];
  edgeLines: SvgEl[];
  edgeOverlays: SvgEl[];
  /** Open-point tabs on nodes, painted over everything; a connector's ride in its own overlay. */
  markerEls: SvgEl[];
  arrowColors: Set<string>;
  /** The colours a proposed connector's sleeve is hatched in: empty when nothing is proposed. */
  hatchColors: Set<string>;
  /**
   * The same elements again, kept per id and in paint order, for a renderer that needs to address
   * one node or connector at a time. Node children are
   * in node-local coordinates — no `translate` — so the caller positions them.
   */
  nodeEntries: { node: DraftNode; els: SvgEl[] }[];
  edgeEntries: { edge: DraftEdge; lineEls: SvgEl[]; overlayEls: SvgEl[] }[];
  /** Where connector labels and chips sit — they can reach past every node box (a reply label on
   *  the outer side of the leftmost column), so an export's extent has to include them. */
  overlayRects: Rect[];
}

type Rect = { x: number; y: number; width: number; height: number };

/** The boxes a display list's filled shapes cover. Lines and text are left out: text always sits
 *  on a chip, and a connector's line is measured on its own. */
function shapeRects(shapes: readonly Shape[], dx = 0, dy = 0, out: Rect[] = [], scale = 1): Rect[] {
  for (const shape of shapes) {
    if (shape.t === 'rect') out.push({ x: shape.x * scale + dx, y: shape.y * scale + dy, width: shape.w * scale, height: shape.h * scale });
    else if (shape.t === 'ellipse') {
      out.push({
        x: (shape.cx - shape.rx) * scale + dx,
        y: (shape.cy - shape.ry) * scale + dy,
        width: shape.rx * 2 * scale,
        height: shape.ry * 2 * scale,
      });
    } else if (shape.t === 'group') {
      // A point in the group lands at `group.scale * p + group.translate`, then the parent's own.
      shapeRects(
        shape.children,
        dx + scale * (shape.translate?.x ?? 0),
        dy + scale * (shape.translate?.y ?? 0),
        out,
        scale * (shape.scale ?? 1),
      );
    }
  }
  return out;
}

function decorateGroupAttrs(decoration: Decoration | undefined): SvgEl['attrs'] {
  if (!decoration) return undefined;
  const attrs: Record<string, string | number | undefined> = {};
  if (decoration.opacity !== undefined) attrs.opacity = n(decoration.opacity);
  if (decoration.filter !== undefined) attrs.filter = decoration.filter;
  return Object.keys(attrs).length > 0 ? attrs : undefined;
}

/** The active edge's line pulses — see `dc-flow-pulse` in `canvas.css`, mirrored exactly here. */
const PULSE_DASH = '3 9';
const PULSE_TRAVEL = 24;

function applyPulse(lineEls: SvgEl[], pulsePhase: number): void {
  const offset = n(-PULSE_TRAVEL * (((pulsePhase % 1) + 1) % 1));
  for (const lineEl of lineEls) {
    if (lineEl.tag !== 'path' || !lineEl.attrs) continue;
    lineEl.attrs['stroke-dasharray'] = PULSE_DASH;
    lineEl.attrs['stroke-dashoffset'] = offset;
  }
}

/**
 * Builds the node/edge SVG elements shared by every scene renderer — the
 * bounds-fit whole-document export (`renderDocumentSvg`) and any other
 * framing a caller wants (a camera-cropped viewBox, say). Everything funnels
 * through the same `describeNode`/`describeEdge` calls; only the surrounding
 * viewBox/root differs.
 */
export function buildScene(
  document: DraftDocument,
  nodeCtx: DescribeContext,
  edgeCtx: {
    theme: Theme;
    measurer: ReturnType<typeof getMeasurer>;
    showSequence: boolean;
    style?: ResolvedStyle;
    preset?: PersonalityPreset;
    /** The file's connectors drawn as proposed, when `document` is one room of it. */
    proposedEdges?: ReadonlySet<string>;
  },
  options: SceneOptions = {},
): Scene {
  // As the canvas draws it: what is inside a collapsed boundary is its card, and what leads in there leads to that.
  const shownOnly = options.only && new Set([...options.only].map((id) => drawnFor(document.nodes, id)));
  let nodes = shownNodes(document.nodes) as DraftNode[];
  if (shownOnly) nodes = nodes.filter((node) => shownOnly.has(node.id));
  if (nodes.some((node) => node.type === 'sequence' && (node.width === LIMITS.maxNodeSize || node.height === LIMITS.maxNodeSize))) {
    nodes = nodes.map((node) => recoverCappedSequence(node, nodeCtx));
  }
  const visible = new Set(nodes.map((node) => node.id));
  const isVisible = (edge: DraftEdge) => visible.has(edge.source) && visible.has(edge.target);
  // The document's own array whenever every connector is in the picture (the usual case — only a
  // "selection only" export leaves some out). `routingPlan` and `crossingPlan` are memoized on
  // array identity, so a fresh copy here made every call re-plan the whole diagram: an animated
  // export builds one scene per frame, and paid for the full crossing analysis on each of them.
  const renderEdges = drawnEdges(document.nodes, visibleEdges(document.edges), [], keptApart(document, options.selectedFlow)) as DraftEdge[];
  const edges = renderEdges.every(isVisible) ? renderEdges : renderEdges.filter(isVisible);

  const nodeMap = new Map(nodes.map((node) => [node.id, node]));
  const lanes = laneIndex(edges);
  // What is drawn as proposed is what the file leaves out of what exists. A room drawn on its own
  // is asked of itself; a caller with the whole file passes its answer.
  const proposedEdges = edgeCtx.proposedEdges ?? proposedIn(document).edges;
  // Planned over the *filtered* arrays on purpose. A "selection only" export
  // that leaves out part of a fan-out should route what remains as the smaller
  // group it now is — re-expanding to independent lines if it drops below a
  // bundle's floor — rather than drawing branches off a trunk whose other
  // members aren't in the picture.
  //
  // Every plan here is asked for as `'transient'`: an export, the export preview, each room of a
  // render of every level and an agent preview are not the canvas, and must not take the slot the
  // canvas's plans keep their last result in (see `PlanScope`).
  const plan = routingPlan(nodes, edges, 'transient');
  // Planned over the same filtered arrays the connectors are routed over — otherwise it would place
  // arcs on routes nobody draws.
  const crossings = crossingPlan(nodes, edges, nodes, 'transient');
  // Connectors that leave together under one label draw it once, as on the canvas — unless a flow's
  // numbered steps are showing, which ride inside each connector's own label.
  const labels = labelGroupPlan(nodes, edges, 'transient');
  const replies = replyLabelPlan(nodes, edges, 'transient');
  const words = wordsPlan(nodes, edges, 'transient');
  const sharedLabelOf = (edgeId: string) => {
    const group = labels.groupFor(edgeId);
    const stepped = edgeCtx.showSequence && group?.members.some((member) => stepIndexOf(options.selectedFlow, member) !== undefined);
    if (!group || stepped) return undefined;
    return { draws: group.members[0] === edgeId, x: group.x, y: group.y, side: group.side };
  };

  beginClipScope(options.clipScope ?? 'export');

  const edgeLines: SvgEl[] = [];
  const edgeOverlays: SvgEl[] = [];
  const arrowColors = new Set<string>();
  const hatchColors = new Set<string>();
  const nodeEntries: Scene['nodeEntries'] = [];
  const edgeEntries: Scene['edgeEntries'] = [];
  const overlayRects: Rect[] = [];

  const points = options.openPoints ?? [];
  const markerEls: SvgEl[] = [];

  for (const edge of edges) {
    const stepIndex = stepIndexOf(options.selectedFlow, edge.id);
    const lane = lanes.get(edge.id)?.offset ?? 0;
    const edgePoints = points.length ? unresolvedOpenPointsFor(points, { kind: 'edge', id: edge.id }) : [];
    // The inputs every renderer routes from (`connectorRouteInputs`), and the canvas's routes when it
    // already has them.
    const inputs = connectorRouteInputs(edge, { nodes, edges }, 'transient', nodeMap);
    const described = describeEdge(edge, nodeMap, {
      ...edgeCtx,
      proposedEdges,
      stepIndex,
      lane,
      ...(edgePoints.length ? { openPoints: edgePoints } : {}),
      spine: plan.spineFor(edge.id),
      sharedLabel: sharedLabelOf(edge.id),
      replyShift: replies.shiftFor(edge.id),
      obstacles: inputs?.obstacles ?? obstaclesForEdge(nodes, edge.source, edge.target, 'transient'),
      crossings: crossings.crossingsFor(edge.id),
      ...(edge.portal ? { portalSlots: portalPlan(nodes, edges).slotsFor } : {}),
      ...(inputs ? { routes: withWords(edgeRoutes(inputs, 'transient'), words.spotFor(edge.id)) } : {}),
    });
    if (!described) continue;
    if (edge.directed) arrowColors.add(described.color);
    for (const shape of described.line) if (shape.t === 'path' && shape.stroke?.pattern === 'hatch') hatchColors.add(shape.stroke.color);

    const decoration = options.decorateEdge?.(edge);
    const primaryEls = described.line.flatMap(emitShape);
    const responseEls = described.responseLine?.flatMap(emitShape) ?? [];
    // Kept as two separate element groups, not one merged pulse target: a request/response
    // connector's two-phase Presentation pulse (see `pulseTarget`) needs to animate the
    // primary or the response line independently, never both at once for the wrong phase.
    if (decoration?.pulsePhase !== undefined) {
      applyPulse(decoration.pulseTarget === 'response' ? responseEls : primaryEls, decoration.pulsePhase);
    }
    const lineEls = [...primaryEls, ...responseEls];
    const overlayEls = described.overlay.flatMap(emitShape);
    shapeRects(described.overlay, 0, 0, overlayRects);
    // A line can run well clear of every shape — bends dragged above a row, a way round a group — and
    // the frame must hold it: the line as it is drawn, not only its bends, which a curve bows far past.
    for (const line of [described.line, described.responseLine]) {
      const drawn = line?.find((shape) => shape.t === 'path');
      const extent = drawn?.t === 'path' ? boundsOf(flattenPath(drawn.d).map(({ x, y }) => ({ x: x - 2, y: y - 2, width: 4, height: 4 }))) : null;
      if (extent) overlayRects.push(extent);
    }
    const groupAttrs = decorateGroupAttrs(decoration);

    const routedLines = options.identifyElements
      ? [el('g', { ...groupAttrs, 'data-diagram-edge': edge.id }, lineEls)]
      : groupAttrs ? [el('g', groupAttrs, lineEls)] : lineEls;
    // Participant connectors cross the sequence surface to reach their lifelines.
    if (edge.sourceAnchor?.participantId || edge.targetAnchor?.participantId) edgeOverlays.push(...routedLines);
    else edgeLines.push(...routedLines);
    edgeOverlays.push(...(options.identifyElements && overlayEls.length
      ? [el('g', { ...groupAttrs, 'data-diagram-edge-labels': edge.id }, overlayEls)]
      : groupAttrs ? [el('g', groupAttrs, overlayEls)] : overlayEls));
    edgeEntries.push({ edge, lineEls, overlayEls });
  }

  // Boundaries sit behind connectors so lines stay readable across a group.
  const ordered = [...nodes].sort(paintOrder);
  const nodeEls: SvgEl[] = [];
  const backdropEls: SvgEl[] = [];

  for (const node of ordered) {
    const list = describeNode(node, nodeCtx);
    const decoration = options.decorateNode?.(node);
    const els = emitDisplayList(list);
    const group = el(
      'g',
      {
        transform: `translate(${n(node.x)} ${n(node.y)})`,
        ...decorateGroupAttrs(decoration),
        'data-diagram-node': options.identifyElements ? node.id : undefined,
      },
      els,
    );
    if (isFloor(node)) backdropEls.push(group);
    else nodeEls.push(group);
    nodeEntries.push({ node, els });
    // A Quiet corner mark sits outside the silhouette. Include it even when exporting with no
    // padding, without expanding the document's node boxes or its routing obstacles.
    const technologyMark = technologyMarkBounds(node);
    if (technologyMark) overlayRects.push({ ...technologyMark, x: node.x + technologyMark.x, y: node.y + technologyMark.y });

    // The attachment tab a shape carries in its marker rail on the canvas, after its technology mark.
    const badge = describeAttachmentBadge(node, { theme: nodeCtx.theme, measurer: nodeCtx.measurer }, Boolean(technologyMark));
    if (badge.length) {
      markerEls.push(el('g', { transform: `translate(${n(node.x)} ${n(node.y)})`, ...decorateGroupAttrs(decoration) }, badge.flatMap(emitShape)));
      shapeRects(badge, node.x, node.y, overlayRects);
    }

    // The same tab, at the same place, `DraftNodeView` puts it — from the same two functions.
    const nodePoints = points.length ? unresolvedOpenPointsFor(points, { kind: 'node', id: node.id }) : [];
    if (nodePoints.length) {
      const origin = nodeMarkerOrigin(node, { technology: Boolean(technologyMark), attachments: node.attachments?.length });
      const x = node.x + origin.x;
      const y = node.y + origin.y;
      markerEls.push(
        el('g', {
          transform: `translate(${n(x)} ${n(y)})`,
          ...decorateGroupAttrs(decoration),
          'data-diagram-open-point': options.identifyElements ? node.id : undefined,
        }, emitDisplayList({
          width: MARKER_SIZE,
          height: MARKER_SIZE,
          shapes: describeMarker(nodePoints, { theme: nodeCtx.theme, measurer: nodeCtx.measurer }),
        })),
      );
      overlayRects.push({ x, y, width: MARKER_SIZE, height: MARKER_SIZE });
    }

    const tag = options.classes && canClassify(node) ? tagOf(document.nodes, node, options.classes) : undefined;
    if (tag) {
      const drawn = describeTag(tag, nodeCtx);
      const beside = { technology: Boolean(technologyMark), attachments: node.attachments?.length, openPoints: nodePoints.length > 0 };
      const origin = tagOrigin(node, drawn.width, beside, cornerWordsWidth(node, nodeCtx));
      const box = { x: node.x + origin.x, y: node.y + origin.y, width: drawn.width, height: TAG_HEIGHT };
      markerEls.push(el('g', { transform: `translate(${n(box.x)} ${n(box.y)})`, ...decorateGroupAttrs(decoration) }, emitDisplayList({ ...box, shapes: drawn.shapes })));
      overlayRects.push(box);
    }
  }

  return { nodes, backdropEls, nodeEls, edgeLines, edgeOverlays, markerEls, arrowColors, hatchColors, nodeEntries, edgeEntries, overlayRects };
}

/**
 * Renders a document to a standalone SVG.
 *
 * The output contains only real SVG primitives — no `foreignObject` — because
 * `foreignObject` does not render in GitHub READMEs, in most documentation
 * tools, or in vector editors, which is exactly where these exports are meant
 * to end up.
 */
export function renderDocumentSvg(
  document: DraftDocument,
  options: ExportOptions = {},
): RenderedSvg {
  // Every id in this export carries what it is of (see `ids.ts`): two diagrams on one page keep
  // their own shadows and arrowheads, and the same export is still the same bytes. Ended whatever
  // happens: a scope left behind by an export that threw gave the canvas's own shapes ids its
  // definitions do not have, and their shadows, hatching and clips were lost until the next export.
  beginIdScope(`${options.idScope ?? 'export'}-${document.metadata.id}`);
  try {
    return drawDocumentSvg(document, options);
  } finally {
    endIdScope();
  }
}

function drawDocumentSvg(document: DraftDocument, options: ExportOptions): RenderedSvg {
  // The diagram's own look wins: a picture of a styled diagram is the same from every device. One
  // that carries no style is drawn in the style its caller gives for this device.
  const style = options.style ?? resolveStyle(document.style ?? options.deviceStyle, options.preset ?? 'clean');
  const theme = style.theme(options.theme ?? 'dark');
  const padding = options.padding ?? DEFAULT_PADDING;
  const measurer = getMeasurer();
  const nodeCtx = describeContext(theme, style);
  const edgeCtx = { theme, measurer, showSequence: document.settings.showSequence, style, ...(options.proposedEdges ? { proposedEdges: options.proposedEdges } : {}) };
  const selectedFlow = options.selectedFlowId ? findFlow(document, options.selectedFlowId) : undefined;

  const openPoints = options.openPoints === false ? [] : openPointsDrawn(document).filter((point) => !point.resolved);
  const scene = buildScene(document, nodeCtx, edgeCtx, {
    only: options.only, selectedFlow, openPoints, classes: options.classes, identifyElements: options.identifyElements,
    decorateNode: options.decorateNode, decorateEdge: options.decorateEdge,
  });
  const withInk = options.ink !== false && !options.only;
  const inkEls = withInk ? inkSvgEls(document, theme.name) : [];
  const inkRects = withInk ? inkOf(document).map(inkPaintBounds) : [];

  const bounds = boundsOf([...scene.nodes, ...scene.overlayRects, ...inkRects]) ?? { x: 0, y: 0, width: 320, height: 160 };
  // Only the kinds actually in the picture — a "selection only" export of an unmarked corner needs
  // no key at all. Below the architecture, inside the margin, so it never reads as part of it.
  const shown = openPoints.length > 0 && (scene.nodes.some((node) => unresolvedOpenPointsFor(openPoints, { kind: 'node', id: node.id }).length) || scene.edgeEntries.some((entry) => unresolvedOpenPointsFor(openPoints, { kind: 'edge', id: entry.edge.id }).length));
  let key: ReturnType<typeof describeMarkerKey> | null = null;
  if (shown && options.openPointKey !== false) {
    // Sets, not a scan of every shape and connector per target: at the limits that was millions of
    // comparisons per export.
    const nodeIds = new Set(scene.nodes.map((node) => node.id));
    const edgeIds = new Set(scene.edgeEntries.map((entry) => entry.edge.id));
    key = describeMarkerKey(
      openPoints.filter((point) => point.targets.some((target) => (target.kind === 'node' ? nodeIds : edgeIds).has(target.id))),
      { theme, measurer },
    );
  }
  // The line styles among the connectors drawn, under the key when there is one.
  const legend = options.legend ? describeLegend(scene.edgeEntries.map((entry) => entry.edge), { theme, measurer, connector: style.connector }) : null;
  // What is declared of what is in the picture, a collapsed boundary's contents with it: first, because it
  // is what the picture is of.
  const inPicture = (id: string) => !options.only || options.only.has(drawnFor(document.nodes, id));
  const declared = options.classes && readClasses(
    options.only ? { nodes: document.nodes.filter(({ id }) => inPicture(id)), edges: document.edges.filter(({ source, target }) => inPicture(source) && inPicture(target)) } : document,
    options.classes,
  );
  const classKey = declared && declared.rows.length > 0 && options.openPointKey !== false ? describeClassKey(declared, { theme, measurer }) : null;
  const keys = [classKey, key, legend].filter((entry) => entry !== null);
  const width = Math.max(1, Math.round(Math.max(bounds.width, ...keys.map((entry) => entry.width)) + padding * 2));
  const height = Math.max(1, Math.round(bounds.height + keys.reduce((sum, entry) => sum + entry.height + KEY_GAP, 0) + padding * 2));
  const originX = bounds.x - padding;
  const originY = bounds.y - padding;

  const defs: SvgEl[] = [
    shadowFilter(shadowColour(theme, style.depth), style.depth),
    ...markerDefs(scene.arrowColors, style.hand.arrowJitter, style.connector.head),
    ...hatchDefs(scene.hatchColors),
  ];

  const children: SvgEl[] = [el('defs', undefined, defs)];
  if (!options.transparent) {
    children.push(el('rect', { x: 0, y: 0, width, height, fill: theme.canvas }));
  }
  // The style's own backdrop: a tile repeated from the canvas's origin, exactly where the canvas
  // draws it. A transparent export has no canvas to draw it on.
  const tile = options.transparent || options.includeBackground === false ? null : backdropTile(style, options.theme ?? 'dark');
  if (tile) {
    const patternId = scopedId('dc-backdrop');
    defs.push(
      el('pattern', { id: patternId, x: n(-originX), y: n(-originY), width: tile.width, height: tile.height, patternUnits: 'userSpaceOnUse' }, [
        el('g', { opacity: tile.opacity, 'stroke-linejoin': 'round' }, tile.shapes.flatMap(emitShape)),
      ]),
    );
    children.push(el('rect', { x: 0, y: 0, width, height, fill: `url(#${patternId})` }));
  }
  children.push(
    el('g', { transform: `translate(${n(-originX)} ${n(-originY)})` }, [
      ...scene.backdropEls,
      ...scene.edgeLines,
      ...scene.nodeEls,
      ...scene.edgeOverlays,
      ...scene.markerEls,
      // Over everything, as on the canvas: a circle drawn round a shape is drawn on top of it.
      ...inkEls,
    ]),
  );
  let below = bounds.height + padding;
  for (const entry of keys) {
    below += KEY_GAP;
    children.push(el('g', { transform: `translate(${n(padding)} ${n(below)})` }, emitDisplayList(entry)));
    below += entry.height;
  }

  const root = el(
    'svg',
    {
      xmlns: 'http://www.w3.org/2000/svg',
      // Explicit pixel dimensions matter: without them some browsers rasterize
      // an SVG loaded into an Image at the wrong intrinsic size, or not at all.
      width,
      height,
      viewBox: `0 0 ${width} ${height}`,
    },
    children,
  );

  return { svg: serialize(root), width, height, origin: { x: originX, y: originY } };
}

function paintOrder(a: DraftNode, b: DraftNode): number {
  if (isFloor(a) !== isFloor(b)) return isFloor(a) ? -1 : 1;
  return a.z - b.z;
}

/**
 * Renders one node in isolation, in node-local coordinates — the same emitter the export uses,
 * so tests can assert on a single node's output without building a whole document.
 */
export function renderNodeSvgChildren(node: DraftNode, themeName: ThemeName): SvgEl[] {
  beginClipScope(node.id);
  return emitDisplayList(describeNode(node, describeContext(themeFor(themeName))));
}
