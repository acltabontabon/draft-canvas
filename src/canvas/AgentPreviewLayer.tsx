import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { useReactFlow } from '@xyflow/react';
import { CAMERA_MS } from '../camera/moves';
import { motionMs } from '../lib/motion';
import { pathKey, viewOf } from '../depth/tree';
import { asSeen, isFloor } from '../document/folding';
import type { DraftEdge, DraftNode } from '../document/types';
import { flattenedRoute } from '../edges/routing';
import { drawnRoutes } from '../edges/wordsPlan';
import { getMeasurer } from '../render/text/measure';
import { useEditorStore } from '../store/editorStore';
import { useUiStore } from '../store/uiStore';
import { useDiagramStyle } from './useDiagramStyle';
import { useThemeValue } from '../theme/useTheme';
import { agentGhostDiff, changedBeyondPlace, movedShapes, type AgentGhostDiff, type MovedShape } from './agentGhostDiff';
import { GhostEdge, GhostNode } from './ContinuationGhost';
import { ghostGraph, ghostRouteFor } from './ghostRoutes';
import { PREVIEW_TAG_FONT, previewTagAt } from './previewTag';

interface PreviewSource {
  path: readonly string[];
  nodes: readonly DraftNode[];
  edges: readonly DraftEdge[];
  /** What the change was worked out from, when that isn't the view on screen (see `AgentPreview`). */
  base?: { nodes: readonly DraftNode[]; edges: readonly DraftEdge[] };
}

/**
 * An AI agent's change to the diagram on screen, while it is still being prepared: only what it adds
 * or changes, drawn on top in flow space (inside `Canvas`'s `<ViewportLayer>`, so it pans and zooms
 * with the diagram) with the same `describeNode`/`edgeRoutes` pipeline as the real thing, at a
 * ghost's opacity inside a dashed outline — and what it removes, crossed out where it stands.
 *
 * Provisional in every way that matters: never part of the document, its history or autosave (the
 * store's `agentPreview` is set and cleared by the desktop's agent activity alone), pointer-transparent,
 * and gone the moment the change is committed — when the real shapes appear exactly where this
 * showed them — or dropped. The person keeps editing underneath; a change of theirs meanwhile turns
 * the agent's commit into a conflict, never an overwrite.
 */
export const AgentPreviewLayer = memo(function AgentPreviewLayer() {
  const preview = useUiStore((state) => state.agentPreview);
  const path = useEditorStore((state) => state.path);
  if (!preview || pathKey(preview.path as string[]) !== pathKey(path)) return null;
  return <PreviewBody preview={preview} source="live" label="Agent’s proposed change" />;
});

/**
 * A pending proposal's reviewed result, drawn the same way as `AgentPreviewLayer` while
 * `ProposalPanel` shows it — set by the panel itself (`ProposalDetail`, from the exact dry-run
 * result the text diff already computed), independent of any live-write activity, and gone the
 * moment the panel's toggle is off, the proposal is resolved, or the room/document changes.
 */
export const ProposalPreviewLayer = memo(function ProposalPreviewLayer() {
  const preview = useUiStore((state) => state.proposalPreview);
  const path = useEditorStore((state) => state.path);
  if (!preview || !preview.visible || pathKey(preview.path as string[]) !== pathKey(path)) return null;
  return <PreviewBody preview={preview} source="proposal" label="Proposal’s previewed change" />;
});

/**
 * What Tidy up would do, before it is applied (`uiStore.tidyPreview`, set by the Tidy up command and
 * cleared by `TidyBar`). Always the tracing sheet, even when no shape moves: a cleanup that only
 * re-attaches connectors drawn as ghosts over the live ones would show every changed line twice,
 * and the question being asked is "is this the picture I want", which the whole result answers.
 */
export const TidyPreviewLayer = memo(function TidyPreviewLayer() {
  const preview = useUiStore((state) => state.tidyPreview);
  const path = useEditorStore((state) => state.path);
  // Only over the very room it was worked out from: `TidyBar` drops a stale preview a render later,
  // and for that render the sheet must not show a cleanup of a diagram that has since changed.
  const current = useEditorStore((state) => preview !== null && state.document === preview.base);
  const source = useMemo(
    () => preview && { path: preview.path, nodes: preview.view.nodes, edges: preview.view.edges, base: { nodes: preview.base.nodes, edges: preview.base.edges } },
    [preview],
  );
  if (!source || !current || pathKey(source.path as string[]) !== pathKey(path)) return null;
  return <PreviewBody preview={source} source="tidy" label="Tidy up preview" sheet />;
});

/**
 * What Arrange would do, before it is applied (`uiStore.arrangePreview`, set by the Arrange commands
 * and cleared by `ArrangeBar`): the arrangement for the reading direction shown, on the same tracing
 * sheet Tidy up's preview uses — the whole result is the question, more so for a room laid out again.
 *
 * The result alone, unless asked (`ArrangeShow`): a re-layout moves everything, and an outline and a
 * trail for every shape competed with the drawing being judged. One shape's move shows when it is
 * pointed at, clicked or selected; `moves` shows them all; `before` takes the sheet away.
 */
export const ArrangePreviewLayer = memo(function ArrangePreviewLayer() {
  const preview = useUiStore((state) => state.arrangePreview);
  const path = useEditorStore((state) => state.path);
  const current = useEditorStore((state) => preview !== null && state.document === preview.base);
  const view = preview?.options[preview.direction];
  const source = useMemo(
    () => preview && view && { path: preview.path, nodes: view.nodes, edges: view.edges, base: { nodes: preview.base.nodes, edges: preview.base.edges } },
    [preview, view],
  );
  // What this arrangement fixes (`ArrangePreview.fixes`) is inked like a change, so the correction
  // can be found in a drawing where everything else merely moved.
  const fixes = preview?.fixes?.[preview.direction];
  const marked = useMemo(() => new Set((fixes ?? []).map((fix) => fix.id).filter(Boolean)), [fixes]);
  if (!source || !current || preview?.show === 'before' || pathKey(source.path as string[]) !== pathKey(path)) return null;
  return <PreviewBody preview={source} source="tidy" label="Arrange preview" sheet trails={preview?.show === 'moves' ? 'all' : 'picked'} marked={marked} />;
});

/**
 * What one gesture would compose (`uiStore.composePreview`, set by `commands/standIn.ts` and cleared
 * by `ComposeBar`): the new shape, its connectors and any Boundary made or grown for it, as ghosts
 * where applying would put them. No tracing sheet: nothing already drawn moves, so the drawing
 * stays as it is and only what would be added is shown. Only over the room it was worked out from.
 */
export const ComposePreviewLayer = memo(function ComposePreviewLayer() {
  const preview = useUiStore((state) => state.composePreview);
  const path = useEditorStore((state) => state.path);
  const current = useEditorStore((state) => preview !== null && state.document === preview.base);
  const source = useMemo(
    () => (preview?.view ? { path: preview.path, nodes: preview.view.nodes, edges: preview.view.edges, base: { nodes: preview.base.nodes, edges: preview.base.edges } } : null),
    [preview],
  );
  // What would be added, with what it is added for: the pair is what the person is judging.
  const extent = useMemo(() => {
    if (!preview?.view) return null;
    const before = new Set(preview.base.nodes.map((node) => node.id));
    const shown = preview.view.nodes.filter((node) => !before.has(node.id) || preview.of.includes(node.id));
    if (shown.length === 0) return null;
    return {
      minX: Math.min(...shown.map((node) => node.x)),
      minY: Math.min(...shown.map((node) => node.y)),
      maxX: Math.max(...shown.map((node) => node.x + node.width)),
      maxY: Math.max(...shown.map((node) => node.y + node.height)),
    };
  }, [preview]);
  useBringIntoView(extent);
  // The tag names what is new, so it sits on it: on the shape, or on the failure domain made for
  // it. Over the whole change it landed on the shape it was added for, which read as that shape's.
  const tagAt = useMemo(() => {
    if (!preview?.view) return undefined;
    const before = new Set(preview.base.nodes.map((node) => node.id));
    const byId = new Map(preview.view.nodes.map((node) => [node.id, node]));
    const made = preview.nodes.map((id) => byId.get(id)).filter((node) => node !== undefined);
    const outermost = made.map((node) => {
      let at = node;
      while (at.parentId && !before.has(at.parentId) && byId.has(at.parentId)) at = byId.get(at.parentId)!;
      return at;
    });
    if (outermost.length === 0) return undefined;
    return { x: Math.min(...outermost.map((node) => node.x)), y: Math.min(...outermost.map((node) => node.y)) };
  }, [preview]);
  if (!preview || !source || !current || pathKey(source.path as string[]) !== pathKey(path)) return null;
  return <PreviewBody preview={source} source="proposal" label={preview.as === 'replica' ? 'Replica' : preview.as === 'standby' ? 'Standby' : 'Peer'} tagAt={tagAt} />;
});

/** Room kept clear of the toolbar above and the preview's bar below. */
const VIEW_TOP = 76;
const VIEW_BOTTOM = 132;
const VIEW_SIDE = 48;

/**
 * Moves the camera only as far as it takes to show `extent`, and only when part of it is out of
 * view: what a gesture would add is no use shown off screen, and a camera that moved when it did
 * not have to would take the person's place away. Never closer than they already were.
 */
function useBringIntoView(extent: { minX: number; minY: number; maxX: number; maxY: number } | null) {
  const { getViewport, setViewport } = useReactFlow();
  useEffect(() => {
    if (!extent) return;
    const frame = requestAnimationFrame(() => {
      const pane = window.document.querySelector('.dc-canvas')?.getBoundingClientRect();
      if (!pane) return;
      const { x, y, zoom } = getViewport();
      const left = x + extent.minX * zoom;
      const top = y + extent.minY * zoom;
      const right = x + extent.maxX * zoom;
      const bottom = y + extent.maxY * zoom;
      if (left >= VIEW_SIDE && top >= VIEW_TOP && right <= pane.width - VIEW_SIDE && bottom <= pane.height - VIEW_BOTTOM) return;
      const width = extent.maxX - extent.minX;
      const height = extent.maxY - extent.minY;
      const next = Math.max(0.1, Math.min(zoom, (pane.width - VIEW_SIDE * 2) / width, (pane.height - VIEW_TOP - VIEW_BOTTOM) / height));
      // At the zoom it has, slid by the least that shows all of it; zoomed out only if it must be.
      const slide = (at: number, size: number, low: number, high: number) => (size * next > high - low ? low + (high - low - size * next) / 2 : Math.min(Math.max(at, low), high - size * next));
      const scaled = (origin: number, point: number) => origin + point * next;
      void setViewport(
        {
          x: slide(scaled(x, extent.minX), width, VIEW_SIDE, pane.width - VIEW_SIDE) - extent.minX * next,
          y: slide(scaled(y, extent.minY), height, VIEW_TOP, pane.height - VIEW_BOTTOM) - extent.minY * next,
          zoom: next,
        },
        { duration: motionMs(CAMERA_MS.seek) },
      );
    });
    return () => cancelAnimationFrame(frame);
  }, [extent, getViewport, setViewport]);
}

/**
 * What adding a person's choice from a connected source would put in this view
 * (`uiStore.sourcePreview`, set by the Sources panel and cleared by its bar): the new shapes and
 * connectors as ghosts, where Add would put them. Only over the diagram it was worked out from, and
 * only in the view it goes into.
 */
export const SourcePreviewLayer = memo(function SourcePreviewLayer() {
  const preview = useUiStore((state) => state.sourcePreview);
  const path = useEditorStore((state) => state.path);
  const current = useEditorStore((state) => preview !== null && state.revision === preview.revision);
  // The view the preview opened on, or another the person has looked into since: what is added may
  // go inside shapes, and each view shows its own part of it. A view the addition does not reach
  // reads the same before and after, and shows nothing.
  const shown = useMemo(() => {
    if (!preview) return null;
    if (pathKey(preview.path as string[]) === pathKey(path)) return preview;
    const view = viewOf(preview.after, path);
    return view ? { path, nodes: view.nodes, edges: view.edges } : null;
  }, [preview, path]);
  if (!preview || !current || !shown) return null;
  return <PreviewBody preview={shown} source="proposal" label={`From ${preview.sourceName}`} />;
});

/**
 * The change read from a connected source that is being reviewed (`uiStore.livingPreview`, set by
 * the review bar): in "proposed", what is new as ghosts and what is no longer found under a quiet
 * wash where it stands, with a renamed label shown beside the one drawn; in "result", the view as
 * it would be, on the tracing sheet. Only over the revision and the view it was worked out on.
 */
export const LivingPreviewLayer = memo(function LivingPreviewLayer() {
  const preview = useUiStore((state) => state.livingPreview);
  const show = useUiStore((state) => state.livingReview?.show ?? 'existing');
  const path = useEditorStore((state) => state.path);
  const current = useEditorStore((state) => preview !== null && state.revision === preview.revision);
  const renamed = useMemo(() => new Set((preview?.renames ?? []).map((rename) => rename.id)), [preview]);
  if (!preview || !current || show === 'existing' || pathKey(preview.path as string[]) !== pathKey(path)) return null;
  return (
    <PreviewBody preview={preview} source="living" label="From source" sheet={show === 'result'} marked={renamed} renames={show === 'proposed' ? preview.renames : undefined} uncertain={preview.uncertain} />
  );
});

type PreviewOrigin = 'live' | 'proposal' | 'tidy' | 'living';

/** Which moved shapes trail back to where they stand now: every one, or only those picked out. */
type Trails = 'all' | 'picked';

function PreviewBody({
  preview: given,
  source,
  label,
  sheet = false,
  trails = 'all',
  marked,
  renames,
  uncertain = false,
  tagAt,
}: {
  preview: PreviewSource;
  source: PreviewOrigin;
  label: string;
  /** Where the tag sits, when the change is about one new thing: its top-left corner. Else over the whole change. */
  tagAt?: { x: number; y: number };
  sheet?: boolean;
  trails?: Trails;
  /** Shapes and connectors to ink as changed whatever the diff says of them. */
  marked?: ReadonlySet<string>;
  /** Labels the change would rewrite: the drawn one and the one it would read, shown above the shape. */
  renames?: readonly { id: string; before: string; after: string }[];
  /** The change rests on a pairing or a reader that changed: drawn so it reads as a question. */
  uncertain?: boolean;
}) {
  const theme = useThemeValue();
  const diagramStyle = useDiagramStyle();
  const liveNodes = useEditorStore((state) => state.document.nodes);
  const liveEdges = useEditorStore((state) => state.document.edges);
  // An agent's live change is told apart from the view it read, not the one on screen: the person
  // keeps editing meanwhile, and what they add is no part of the agent's change — diffed against the
  // screen it showed as something the agent removes. A proposal is worked out on the view on screen.
  // Both as they would be drawn: a change inside a collapsed boundary shows on its card.
  const preview = useMemo(() => asSeen(given), [given]);
  const { nodes, edges } = useMemo(() => asSeen({ nodes: given.base?.nodes ?? liveNodes, edges: given.base?.edges ?? liveEdges }), [given, liveNodes, liveEdges]);

  const diff = useMemo(() => agentGhostDiff({ nodes, edges }, { nodes: preview.nodes, edges: preview.edges }), [nodes, edges, preview]);
  const changedGroups = useMemo(() => [...diff.addedGroups, ...diff.modifiedGroups], [diff]);
  // A label the change rewrites is told by its before → after tag, not by a ghost of the shape over
  // the one drawn there, whose two labels would read over each other.
  const renamed = useMemo(() => new Set((renames ?? []).map((rename) => rename.id)), [renames]);
  const changedNodes = useMemo(() => [...diff.addedNodes, ...diff.modifiedNodes].filter((node) => !renamed.has(node.id)), [diff, renamed]);
  const changedEdges = useMemo(() => [...diff.addedEdges, ...diff.modifiedEdges], [diff]);
  const removedShapes = useMemo(() => [...diff.removedNodes, ...diff.removedGroups], [diff]);

  // Routed the way the canvas will route them (`ghostRoutes.ts`): what the change adds or rewires
  // through the state it leads to — lanes beside its siblings, trunks, bends, the reply line — and
  // what it removes through the state on screen now, the only one its endpoints still exist in.
  const after = useMemo(() => ghostGraph(preview.nodes, preview.edges), [preview.nodes, preview.edges]);
  const before = useMemo(() => ghostGraph(nodes, edges), [nodes, edges]);
  const tag = useMemo(() => {
    const corner = tagAt ?? boundsOf([...changedNodes, ...changedGroups, ...removedShapes]);
    if (!corner) return null;
    const lines = changedEdges.flatMap((edge) => {
      const routes = drawnRoutes(edge, preview, 'transient', after.byId);
      return routes ? [flattenedRoute(routes.request.d)] : [];
    });
    return previewTagAt(corner, getMeasurer().width(label, PREVIEW_TAG_FONT), lines, preview.nodes.filter((node) => !isFloor(node)));
  }, [tagAt, changedNodes, changedGroups, removedShapes, changedEdges, preview, after, label]);
  const moved = useMemo(() => movedShapes({ nodes, edges }, { nodes: preview.nodes, edges: preview.edges }), [nodes, edges, preview]);
  const base = useMemo(() => ({ nodes, edges }), [nodes, edges]);

  if (sheet || moved.length > 0) {
    return <TracingSheet preview={preview} source={source} base={base} diff={diff} moved={moved} after={after} before={before} trails={trails} marked={marked} />;
  }

  return (
    <div className="dc-ghost dc-agent-preview" data-source={source} data-uncertain={uncertain ? 'true' : undefined} aria-hidden="true">
      {renames?.map((rename) => {
        const node = preview.nodes.find((entry) => entry.id === rename.id);
        return (
          node && (
            <div key={`rename-${rename.id}`} className="dc-living-rename" style={{ transform: `translate(${node.x}px, ${node.y - 26}px)` }}>
              <s>{rename.before}</s>
              <span aria-hidden="true">→</span>
              <span>{rename.after}</span>
            </div>
          )
        );
      })}
      {tag && (
        <div className="dc-agent-preview-tag" style={{ transform: `translate(${tag.x}px, ${tag.y}px)` }}>
          {label}
        </div>
      )}
      {/* A boundary the change grows, at the size it will have — so what joins it reads as inside. */}
      {changedGroups.map((group) => (
        <div
          key={`group-${group.id}`}
          className="dc-agent-preview-group"
          style={{ transform: `translate(${group.x}px, ${group.y}px)`, width: group.width, height: group.height }}
        >
          {group.text && <span className="dc-agent-preview-group-label">{group.text}</span>}
        </div>
      ))}
      {/* A shape (plain or boundary) the change removes, crossed out where it stands until it's gone. */}
      {removedShapes.map((node) => (
        <div
          key={`gone-${node.id}`}
          className="dc-agent-preview-removed"
          style={{ transform: `translate(${node.x - 4}px, ${node.y - 4}px)`, width: node.width + 8, height: node.height + 8 }}
        />
      ))}
      <svg className="dc-ghost-edges" width={1} height={1} aria-hidden="true" focusable="false">
        {diff.removedEdges.map((edge: DraftEdge) => {
          const route = ghostRouteFor(before, edge);
          return route && <GhostEdge key={edge.id} edge={edge} {...route} removed />;
        })}
        <g data-ink="new">
          {changedEdges.map((edge: DraftEdge) => {
            const route = ghostRouteFor(after, edge);
            return route && <GhostEdge key={edge.id} edge={edge} {...route} />;
          })}
        </g>
      </svg>
      {changedNodes.map((node) => (
        <GhostNode key={node.id} node={node} theme={theme} diagramStyle={diagramStyle} />
      ))}
    </div>
  );
}

function boundsOf(nodes: readonly DraftNode[]): { x: number; y: number } | null {
  if (!nodes.length) return null;
  return { x: Math.min(...nodes.map((n) => n.x)), y: Math.min(...nodes.map((n) => n.y)) };
}

/** How a shape on the tracing sheet is inked: new, changed, or as it already is. */
type Ink = 'new' | 'changed' | 'plain';

/**
 * A change that moves shapes, shown as tracing paper laid over the diagram: the current drawing sinks
 * behind a translucent sheet (`canvas.css` fades the real layers while one is up), and the whole
 * diagram the change leads to is drawn on it, what is new or changed in teal ink. A moved shape leaves
 * a dotted trail back to a faint outline where it stands now, so a tidy-up reads as motion, not as
 * every shape drawn twice; a removed one is hatched out where it stands.
 */
function TracingSheet({
  preview,
  source,
  base,
  diff,
  moved,
  after,
  before,
  trails,
  marked,
}: {
  preview: PreviewSource;
  source: PreviewOrigin;
  base: { nodes: readonly DraftNode[]; edges: readonly DraftEdge[] };
  diff: AgentGhostDiff;
  moved: MovedShape[];
  after: ReturnType<typeof ghostGraph>;
  before: ReturnType<typeof ghostGraph>;
  trails: Trails;
  marked?: ReadonlySet<string>;
}) {
  const theme = useThemeValue();
  const diagramStyle = useDiagramStyle();
  // With trails on request, the ones shown: the shape under the pointer, one clicked to keep its
  // trail up (clicked again, or another, to let it go), and whatever is selected in the diagram.
  const picking = trails === 'picked';
  const selected = useEditorStore((state) => state.selection.nodes);
  const [hovered, setHovered] = useState<string | null>(null);
  const [pinned, setPinned] = useState<string | null>(null);
  const pressed = useRef<{ x: number; y: number } | null>(null);
  const trailed = useMemo(
    () => (picking ? moved.filter(({ node }) => node.id === hovered || node.id === pinned || selected.includes(node.id)) : moved),
    [picking, moved, hovered, pinned, selected],
  );
  const movedIds = useMemo(() => new Set(moved.map(({ node }) => node.id)), [moved]);
  // Teal is for what the change really alters. A shape that only moves is drawn plain, its trail says
  // it moved: on a re-layout everything moves, and inking it all would leave nothing standing out.
  const inkOf = useMemo(() => {
    const ink = new Map<string, Ink>();
    const wasNode = new Map(base.nodes.map((n) => [n.id, n]));
    const wasEdge = new Map(base.edges.map((e) => [e.id, e]));
    for (const n of [...diff.addedNodes, ...diff.addedGroups]) ink.set(n.id, 'new');
    for (const n of [...diff.modifiedNodes, ...diff.modifiedGroups]) {
      const was = wasNode.get(n.id);
      if (!was || changedBeyondPlace(was, n)) ink.set(n.id, 'changed');
    }
    for (const e of diff.addedEdges) ink.set(e.id, 'new');
    for (const e of diff.modifiedEdges) {
      const was = wasEdge.get(e.id);
      if (!was || changedBeyondPlace(was, e)) ink.set(e.id, 'changed');
    }
    for (const id of marked ?? []) if (!ink.has(id)) ink.set(id, 'changed');
    return (id: string): Ink => ink.get(id) ?? 'plain';
  }, [diff, base, marked]);
  const groups = preview.nodes.filter(isFloor);
  const shapes = preview.nodes.filter((n) => !isFloor(n));
  const removed = [...diff.removedNodes, ...diff.removedGroups];

  return (
    <div className="dc-ghost dc-agent-preview" data-mode="sheet" data-source={source} data-many={trailed.length > 3 ? 'true' : undefined} data-pick={picking ? 'true' : undefined} aria-hidden="true">
      {/* No tag: the sheet itself says this is the proposal, and a tag would sit over what moved. */}
      <div className="dc-preview-sheet" />
      {/* Where each moved shape stands now, faint, and the trail to where it goes. */}
      {trailed.map(({ node, from }) => (
        <div key={`was-${node.id}`} className="dc-preview-was" style={{ transform: `translate(${from.x}px, ${from.y}px)`, width: from.width, height: from.height }} />
      ))}
      <svg className="dc-preview-trails" width={1} height={1} aria-hidden="true" focusable="false">
        {trailed.map(({ node, from }) => (
          <g key={`trail-${node.id}`}>
            <line x1={from.x + from.width / 2} y1={from.y + from.height / 2} x2={node.x + node.width / 2} y2={node.y + node.height / 2} />
            <circle cx={from.x + from.width / 2} cy={from.y + from.height / 2} r={3} />
          </g>
        ))}
      </svg>
      {removed.map((node) => (
        <div
          key={`gone-${node.id}`}
          className="dc-agent-preview-removed"
          style={{ transform: `translate(${node.x - 4}px, ${node.y - 4}px)`, width: node.width + 8, height: node.height + 8 }}
        />
      ))}
      {groups.map((group) => (
        <div
          key={`group-${group.id}`}
          className="dc-agent-preview-group"
          data-ink={inkOf(group.id)}
          style={{ transform: `translate(${group.x}px, ${group.y}px)`, width: group.width, height: group.height }}
        >
          {group.text && <span className="dc-agent-preview-group-label">{group.text}</span>}
        </div>
      ))}
      <svg className="dc-ghost-edges" width={1} height={1} aria-hidden="true" focusable="false">
        {diff.removedEdges.map((edge: DraftEdge) => {
          const route = ghostRouteFor(before, edge);
          return route && <GhostEdge key={edge.id} edge={edge} {...route} removed />;
        })}
        {preview.edges.map((edge) => {
          const route = ghostRouteFor(after, edge);
          return (
            route && (
              <g key={edge.id} data-ink={inkOf(edge.id)}>
                <GhostEdge edge={edge} {...route} />
              </g>
            )
          );
        })}
      </svg>
      {shapes.map((node) => {
        const pickable = picking && movedIds.has(node.id);
        return (
          <div
            key={node.id}
            className="dc-preview-ink"
            data-ink={inkOf(node.id)}
            data-moved={pickable ? 'true' : undefined}
            data-picked={pickable && node.id === pinned ? 'true' : undefined}
            onPointerEnter={pickable ? () => setHovered(node.id) : undefined}
            onPointerLeave={pickable ? () => setHovered((id) => (id === node.id ? null : id)) : undefined}
            onPointerDown={pickable ? (event) => { pressed.current = { x: event.clientX, y: event.clientY }; } : undefined}
            onClick={pickable ? (event) => {
              // A pan that began on the shape ends in a click too: only a press that stayed put picks.
              const from = pressed.current;
              if (from && Math.hypot(event.clientX - from.x, event.clientY - from.y) > 4) return;
              setPinned((id) => (id === node.id ? null : node.id));
            } : undefined}
          >
            <GhostNode node={node} theme={theme} diagramStyle={diagramStyle} />
          </div>
        );
      })}
    </div>
  );
}
