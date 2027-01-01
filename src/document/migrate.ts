/**
 * The single funnel for document-version handling.
 *
 * Nothing else in the codebase may branch on `version`. When the on-disk shape
 * changes, bump `CURRENT_VERSION` in `types.ts` and add one entry here that
 * takes a v(n) shaped object and returns a v(n+1) shaped one.
 *
 * Format numbers mean one thing across both release lines (#271): 1.x is frozen at v34
 * (`LAST_V1_FORMAT`), and 2.x continues from v35, so a number above 34 is always a 2.x file.
 */
import { createId } from './ids';
import { LIMITS } from './limits';
import { CURRENT_VERSION } from './types';
import { isFiniteNumber } from '../lib/math';

type Migration = (doc: Record<string, unknown>) => Record<string, unknown>;

/**
 * v1's single, document-wide numbered walkthrough (`edge.sequence`) becomes a
 * single named Flow in v2, so an existing walkthrough keeps working exactly
 * as it looked before — multiple, independently-orderable flows are new, but
 * nothing that already existed is lost. Edges lose their `sequence` field;
 * order now lives entirely in the flow's `steps`.
 */
function migrateSequenceToFlows(doc: Record<string, unknown>): Record<string, unknown> {
  const edges = Array.isArray(doc.edges) ? doc.edges : [];
  const sequenced: { id: unknown; sequence: number }[] = [];
  for (const raw of edges) {
    if (!raw || typeof raw !== 'object') continue;
    const edge = raw as Record<string, unknown>;
    if (isFiniteNumber(edge.sequence)) {
      sequenced.push({ id: edge.id, sequence: edge.sequence });
    }
  }
  sequenced.sort((a, b) => a.sequence - b.sequence);

  const strippedEdges = edges.map((raw) => {
    if (!raw || typeof raw !== 'object') return raw;
    const { sequence: _drop, ...rest } = raw as Record<string, unknown>;
    return rest;
  });

  const existingFlows = Array.isArray(doc.flows) ? doc.flows : [];
  const flows =
    sequenced.length > 0
      ? [
          ...existingFlows,
          {
            id: createId('f'),
            title: 'Walkthrough',
            steps: sequenced.map((entry) => ({ id: createId('fs'), edgeId: entry.id })),
          },
        ]
      : existingFlows;

  return { ...doc, edges: strippedEdges, flows };
}

type Side = 'top' | 'right' | 'bottom' | 'left';
interface RawRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * A frozen copy of the nearest-side heuristic `edges/routing.ts`'s
 * `chooseSides` used at the moment anchors were introduced (v3) — not an
 * import of that function. `document/` must never depend on `edges/`, and a
 * migration has to reproduce what it did at the time it ran, unchanged, even
 * if the live heuristic is later refined for unrelated reasons.
 */
function nearestSides(source: RawRect, target: RawRect): { source: Side; target: Side } {
  const dx = target.x + target.width / 2 - (source.x + source.width / 2);
  const dy = target.y + target.height / 2 - (source.y + source.height / 2);
  const gapX = Math.abs(dx) - (source.width + target.width) / 2;
  const gapY = Math.abs(dy) - (source.height + target.height) / 2;
  if (gapX >= gapY) {
    return dx >= 0 ? { source: 'right', target: 'left' } : { source: 'left', target: 'right' };
  }
  return dy >= 0 ? { source: 'bottom', target: 'top' } : { source: 'top', target: 'bottom' };
}

function rectOf(raw: unknown): RawRect | null {
  if (!raw || typeof raw !== 'object') return null;
  const { x, y, width, height } = raw as Record<string, unknown>;
  if (
    typeof x !== 'number' ||
    typeof y !== 'number' ||
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height)
  ) {
    return null;
  }
  return { x, y, width, height };
}

/**
 * v2 has no concept of a connector anchor at all — routing always picked the
 * nearest sides itself, live, on every render. Deriving one now and
 * persisting it keeps a migrated document's on-screen appearance
 * byte-identical to before migration (the same heuristic that already ran
 * live), while satisfying "computed once, then persisted, not silently
 * re-derived every load" going forward. A dangling edge (an endpoint that no
 * longer resolves to a node) is left alone — `document/validate.ts` drops it
 * the same way it always has, migrated or not.
 */
function migrateAnchors(doc: Record<string, unknown>): Record<string, unknown> {
  const rawNodes = Array.isArray(doc.nodes) ? doc.nodes : [];
  const nodesById = new Map<unknown, unknown>();
  for (const raw of rawNodes) {
    if (raw && typeof raw === 'object' && 'id' in raw) nodesById.set((raw as Record<string, unknown>).id, raw);
  }

  const rawEdges = Array.isArray(doc.edges) ? doc.edges : [];
  const edges = rawEdges.map((raw) => {
    if (!raw || typeof raw !== 'object') return raw;
    const edge = raw as Record<string, unknown>;
    if (edge.sourceAnchor && edge.targetAnchor) return edge;

    const sourceRect = rectOf(nodesById.get(edge.source));
    const targetRect = rectOf(nodesById.get(edge.target));
    if (!sourceRect || !targetRect) return edge;

    const sides = nearestSides(sourceRect, targetRect);
    return {
      ...edge,
      sourceAnchor: edge.sourceAnchor ?? { side: sides.source, offset: 0.5 },
      targetAnchor: edge.targetAnchor ?? { side: sides.target, offset: 0.5 },
    };
  });

  return { ...doc, edges };
}

/**
 * v3 has no concept of a flow accent at all — a flow simply has none, and
 * every version before v4 rendered it exactly the same way: each member
 * connector kept its own normal styling. There is no v3 data to derive an
 * accent from, so this migration is a structural no-op; it exists as an
 * explicit entry anyway so `migrateToCurrent`'s "every version has an entry"
 * invariant holds, and so a future migration author has a template if v4
 * ever needs a real backfill added retroactively.
 */
function migrateFlowAccent(doc: Record<string, unknown>): Record<string, unknown> {
  return doc;
}

/**
 * v5 added a canvas background image; v4 had none to carry over — same
 * structural-no-op shape as `migrateFlowAccent`. Background images are gone
 * since (a canvas is its style's): `document/validate.ts`'s `normalizeDocument`
 * does not read `settings.background`, so a file that has one opens without it.
 */
function migrateBackground(doc: Record<string, unknown>): Record<string, unknown> {
  return doc;
}

/**
 * v5 has no concept of a request/response connector at all — same
 * structural-no-op shape as `migrateFlowAccent`/`migrateBackground`. There is
 * no v5 data to derive a `response` string from.
 */
function migrateResponse(doc: Record<string, unknown>): Record<string, unknown> {
  return doc;
}

/**
 * v7 has no independent concept of "the reply line exists" — presence of
 * `response` text was the only signal. Every v7 edge that already has
 * `response` text keeps its visible line via `hasResponse: true`; every
 * other edge gets no line, exactly as it rendered before this field existed.
 */
function migrateHasResponse(doc: Record<string, unknown>): Record<string, unknown> {
  const rawEdges = Array.isArray(doc.edges) ? doc.edges : [];
  const edges = rawEdges.map((raw) => {
    if (!raw || typeof raw !== 'object') return raw;
    const edge = raw as Record<string, unknown>;
    if (typeof edge.response !== 'string' || edge.response.trim() === '') return edge;
    return { ...edge, hasResponse: true };
  });
  return { ...doc, edges };
}

/**
 * v6 removed the `card` and `rounded` node types — Draft Canvas no longer has
 * a blank, semantics-free box primitive. The closest surviving primitive is
 * `note`: it holds free text with no structural implications (no boundary,
 * no service/database/queue kind, no language). This migration retypes any
 * `card`/`rounded` node — and any `card`/`rounded` attachment folded into a
 * node or edge — to `note`, leaving every other field (text, position, size,
 * accent) untouched.
 */
function migrateCardAndRoundedToNote(doc: Record<string, unknown>): Record<string, unknown> {
  const retype = (raw: unknown): unknown => {
    if (!raw || typeof raw !== 'object') return raw;
    const item = raw as Record<string, unknown>;
    if (item.type !== 'card' && item.type !== 'rounded') return item;
    return { ...item, type: 'note' };
  };

  const retypeAttachments = (raw: unknown): unknown => {
    if (!raw || typeof raw !== 'object') return raw;
    const item = raw as Record<string, unknown>;
    if (!Array.isArray(item.attachments)) return item;
    return { ...item, attachments: item.attachments.map(retype) };
  };

  const rawNodes = Array.isArray(doc.nodes) ? doc.nodes : [];
  const nodes = rawNodes.map((raw) => retypeAttachments(retype(raw)));

  const rawEdges = Array.isArray(doc.edges) ? doc.edges : [];
  const edges = rawEdges.map((raw) => retypeAttachments(raw));

  return { ...doc, nodes, edges };
}

/**
 * v8 has no concept of a Project at all — same structural-no-op shape as
 * `migrateFlowAccent`/`migrateBackground`. An absent `metadata.projectId`
 * already means Unorganized, so there is nothing to backfill.
 */
function migrateAddProjectId(doc: Record<string, unknown>): Record<string, unknown> {
  return doc;
}

/**
 * v9 has no `routeMode` on any connector — the same structural no-op shape as
 * `migrateAddProjectId` above. Absent already means Smart Routing, which is
 * exactly how every v9 connector should behave, so there is nothing to
 * backfill. The entry exists so the funnel stays total: without it a v9 file
 * could silently mean either "before the field" or "after it".
 */
function migrateAddRouteMode(doc: Record<string, unknown>): Record<string, unknown> {
  return doc;
}

/**
 * v11 removed the `bff` Service kind — a Backend for Frontend is an architectural role, not a
 * distinct runtime primitive, and is now represented as a plain `api` Service (label, position,
 * and connections carry the role instead). This migration retypes any Service node's
 * `serviceKind: 'bff'` to `'api'`, leaving every other field untouched.
 */
function migrateBffToApi(doc: Record<string, unknown>): Record<string, unknown> {
  const retype = (raw: unknown): unknown => {
    if (!raw || typeof raw !== 'object') return raw;
    const item = raw as Record<string, unknown>;
    if (item.type !== 'service' || item.serviceKind !== 'bff') return item;
    return { ...item, serviceKind: 'api' };
  };
  const rawNodes = Array.isArray(doc.nodes) ? doc.nodes : [];
  return { ...doc, nodes: rawNodes.map(retype) };
}

/**
 * v14 removed the `projects` relationship — a projection's write into a read store is a write, and
 * says so with `writes` like every other one; the role belongs to the label, the shapes and the
 * layout. This retypes any connector's `semantic: 'projects'` to `'writes'`, leaving every other
 * field (including whether the semantic was inferred or chosen) untouched.
 */
function migrateProjectsToWrites(doc: Record<string, unknown>): Record<string, unknown> {
  const retype = (raw: unknown): unknown => {
    if (!raw || typeof raw !== 'object') return raw;
    const item = raw as Record<string, unknown>;
    return item.semantic === 'projects' ? { ...item, semantic: 'writes' } : item;
  };
  const rawEdges = Array.isArray(doc.edges) ? doc.edges : [];
  return { ...doc, edges: rawEdges.map(retype) };
}

/**
 * v18 adds the `readsWrites` relationship — a service and the store it owns, read and written over
 * one connector. Before it, the starters (and anyone copying them) said the same thing with a
 * `writes` connector carrying a hand-typed "reads / writes" label. Those become the relationship
 * itself, label cleared, so the caption is the connector's own and reverses correctly; a label
 * saying anything else is someone's words and is left alone, as is the relationship under it.
 */
function migrateReadsWritesLabel(doc: Record<string, unknown>): Record<string, unknown> {
  const retype = (raw: unknown): unknown => {
    if (!raw || typeof raw !== 'object') return raw;
    const item = raw as Record<string, unknown>;
    if (item.semantic !== 'writes' || typeof item.label !== 'string' || !/^reads\s*\/\s*writes$/i.test(item.label.trim())) return item;
    const { label: _label, ...rest } = item;
    return { ...rest, semantic: 'readsWrites' };
  };
  const rawEdges = Array.isArray(doc.edges) ? doc.edges : [];
  return { ...doc, edges: rawEdges.map(retype) };
}

/**
 * v12 lets a node own the architecture that runs inside it (`DraftNode.inside`). Structurally a
 * no-op — a v11 node simply has no inside, which is exactly what absent already means — but the
 * version still has to move, and for a reason worth stating: a v11 build's validator rebuilds
 * every node from a field whitelist, so it would silently strip the rooms out of a v12 file and,
 * where every edit writes straight back to disk, save the stripped version over it. Refusing the file by name is the
 * only safe reading an older build can give it.
 *
 * Note for whoever adds v13: a migration that touches nodes, edges or flows has to reach every
 * room, not just the document's own graph. Wrap it in `everyRoom` when you add it to
 * `MIGRATIONS`; `migrate.test.ts` checks that every wrapped migration reaches all three levels.
 */
function migrateAddInsides(doc: Record<string, unknown>): Record<string, unknown> {
  return doc;
}

/**
 * v13 gave a document its canvas-level `actions` — what the meeting decided somebody has to do
 * next. The field was removed again in v17 (`migrateActionsToNotes`), but this entry stays: the
 * chain has no gaps, and a v12 file still has to pass through here. Structurally a no-op: a v12 file simply has none, and `normalizeDocument`
 * fills in the empty list every document without one already means.
 *
 * Document-wide, so deliberately **not** wrapped in `everyRoom`: actions are root-only, like
 * `settings`. A room is a room, but the meeting is the file.
 *
 * The version still moves, for the same reason v12's did: a v12 build's validator rebuilds the
 * document from a field whitelist, so it would quietly drop the actions out of a v13 file and —
 * where every edit writes straight back to disk — save the stripped version over the
 * original. Refusing the file by name is the only safe reading an older build can give it.
 */
function migrateAddActions(doc: Record<string, unknown>): Record<string, unknown> {
  return doc;
}

/**
 * v15 lets an architecture shape carry a C4 `description` and `technology`. Structurally a no-op:
 * a v14 file has neither, and a shape without them draws exactly as it did.
 *
 * Not wrapped in `everyRoom`, because there is nothing to rewrite at any level. The version moves
 * for v13's reason: a v14 build's whitelist would silently strip both fields and, where every edit
 * saves straight back to disk, write the stripped file over the original.
 */
function migrateAddC4Text(doc: Record<string, unknown>): Record<string, unknown> {
  return doc;
}

/**
 * v16 gives a document its canvas-level `openPoints` — what the discussion has not settled yet,
 * attached to the shapes and connectors it concerns (`OpenPoint`). Structurally a no-op: a v15 file
 * simply has none, and `normalizeDocument` fills in the empty list every document without one
 * already means. Root-only like `actions`, so deliberately **not** wrapped in `everyRoom`.
 *
 * The version moves for v13's reason: a v15 build's whitelist would silently strip the points out of
 * a v16 file and, where every edit saves straight back to disk, write the stripped file over the
 * original. Refusing the file by name is the only safe reading an older build can give it.
 */
function migrateAddOpenPoints(doc: Record<string, unknown>): Record<string, unknown> {
  return doc;
}

/**
 * v17 removes canvas-level `actions` (the Takeaways list, v13–v16) and turns each one into a note,
 * so nothing anybody wrote down is lost when the panel goes away:
 *
 * - an action anchored to a shape or connector that still exists — at the root or inside any room,
 *   which is where Takeaways resolved anchors too — becomes a note *attachment* on that element,
 *   `Action: …` or `Done: …`, so the reference stays a real reference rather than a name in prose;
 * - everything else (no anchor, an anchor to something deleted, or a host already carrying as many
 *   attachments as it may) is gathered into one `Actions` note node placed just below the root
 *   graph, one line per action with a ☐/☑ box, split into a second note only past the text limit.
 *
 * Root-only entry (the field was root-only), but it walks rooms itself to find anchors. Runs on raw
 * records and mints fresh ids: an action's own `a_…` id shares the attachment prefix and the
 * validator dedupes ids file-wide, so reusing one could collide. The caps and sizes are frozen here
 * rather than read from `LIMITS`/`DEFAULTS`, for `nearestSides`' reason: a migration reproduces
 * what the app did at the time, not what it does later.
 */
const V17_MAX_ATTACHMENTS_PER_NODE = 12;
const V17_MAX_ATTACHMENTS_PER_EDGE = 4;
const V17_MAX_NOTE_TEXT = 20_000;
const V17_NOTE_WIDTH = 200;
const V17_NOTE_MIN_HEIGHT = 56;
const V17_NOTE_LINE_HEIGHT = 18;
const V17_NOTE_MAX_HEIGHT = 2_000;

function migrateActionsToNotes(doc: Record<string, unknown>): Record<string, unknown> {
  const { actions: rawActions, ...rest } = doc;
  if (!Array.isArray(rawActions) || rawActions.length === 0) return rest;

  type Host = { record: Record<string, unknown>; max: number };
  const hosts = new Map<string, Host>();
  // Attachments to add per host record. Collected here and applied by copying afterwards, so the
  // caller's raw document is never mutated (the records in `hosts` are the input's own).
  const additions = new Map<Record<string, unknown>, unknown[]>();
  // Anchors are found by id, file-wide, exactly as `resolveTarget` found them: rooms included, bounded
  // the way `mapGraphs` bounds itself so a hostile file cannot make this recurse without end.
  const index = (graph: Record<string, unknown>, depth: number): void => {
    if (depth > LIMITS.maxInsideDepth) return;
    for (const raw of Array.isArray(graph.nodes) ? graph.nodes : []) {
      if (!raw || typeof raw !== 'object') continue;
      const node = raw as Record<string, unknown>;
      if (typeof node.id === 'string' && !hosts.has(node.id)) hosts.set(node.id, { record: node, max: V17_MAX_ATTACHMENTS_PER_NODE });
      if (node.inside && typeof node.inside === 'object') index(node.inside as Record<string, unknown>, depth + 1);
    }
    for (const raw of Array.isArray(graph.edges) ? graph.edges : []) {
      if (!raw || typeof raw !== 'object') continue;
      const edge = raw as Record<string, unknown>;
      if (typeof edge.id === 'string' && !hosts.has(edge.id)) hosts.set(edge.id, { record: edge, max: V17_MAX_ATTACHMENTS_PER_EDGE });
    }
  };
  index(rest, 0);

  const lines: string[] = [];
  for (const raw of rawActions) {
    if (!raw || typeof raw !== 'object') continue;
    const action = raw as Record<string, unknown>;
    const text = typeof action.text === 'string' ? action.text.trim() : '';
    if (!text) continue;
    const done = action.done === true;
    const anchor = action.anchor && typeof action.anchor === 'object' ? (action.anchor as Record<string, unknown>) : null;
    const host = anchor && typeof anchor.id === 'string' ? hosts.get(anchor.id) : undefined;
    if (host) {
      const existing = Array.isArray(host.record.attachments) ? host.record.attachments.length : 0;
      const added = additions.get(host.record) ?? [];
      if (existing + added.length < host.max) {
        added.push({ id: createId('a'), type: 'note', noteKind: 'note', text: `${done ? 'Done' : 'Action'}: ${text}` });
        additions.set(host.record, added);
        continue;
      }
    }
    lines.push(`${done ? '☑' : '☐'} ${text}`);
  }

  // Copies only the records that gained attachments and the graphs above them; untouched parts are
  // shared with the input. Bounded like `index`, so it visits exactly the graphs `index` saw.
  const withAttachments = (graph: Record<string, unknown>, depth: number): Record<string, unknown> => {
    if (depth > LIMITS.maxInsideDepth) return graph;
    const attach = (record: Record<string, unknown>): Record<string, unknown> => {
      const added = additions.get(record);
      if (!added) return record;
      return { ...record, attachments: [...(Array.isArray(record.attachments) ? record.attachments : []), ...added] };
    };
    const nodes = Array.isArray(graph.nodes)
      ? graph.nodes.map((raw: unknown) => {
          if (!raw || typeof raw !== 'object') return raw;
          const node = attach(raw as Record<string, unknown>);
          const inside = node.inside;
          return inside && typeof inside === 'object'
            ? { ...node, inside: withAttachments(inside as Record<string, unknown>, depth + 1) }
            : node;
        })
      : undefined;
    const edges = Array.isArray(graph.edges)
      ? graph.edges.map((raw: unknown) => (raw && typeof raw === 'object' ? attach(raw as Record<string, unknown>) : raw))
      : undefined;
    return { ...graph, ...(nodes ? { nodes } : {}), ...(edges ? { edges } : {}) };
  };
  const base = additions.size > 0 ? withAttachments(rest, 0) : rest;
  if (lines.length === 0) return base;

  // Below everything at the root, aligned with its left edge; the origin when there is nothing yet.
  let minX = Infinity;
  let maxBottom = -Infinity;
  for (const raw of Array.isArray(base.nodes) ? base.nodes : []) {
    const rect = rectOf(raw);
    if (!rect) continue;
    minX = Math.min(minX, rect.x);
    maxBottom = Math.max(maxBottom, rect.y + rect.height);
  }
  const x = Number.isFinite(minX) ? minX : 0;
  let y = Number.isFinite(maxBottom) ? maxBottom + 40 : 0;

  const notes: Record<string, unknown>[] = [];
  let chunk: string[] = ['Actions'];
  let length = chunk[0]!.length;
  const flush = () => {
    if (chunk.length <= 1) return;
    const height = Math.min(V17_NOTE_MAX_HEIGHT, Math.max(V17_NOTE_MIN_HEIGHT, chunk.length * V17_NOTE_LINE_HEIGHT + 20));
    notes.push({ id: createId('n'), type: 'note', noteKind: 'note', x, y, width: V17_NOTE_WIDTH, height, z: 0, text: chunk.join('\n') });
    y += height + 24;
    chunk = ['Actions'];
    length = chunk[0]!.length;
  };
  for (const line of lines) {
    if (length + 1 + line.length > V17_MAX_NOTE_TEXT) flush();
    chunk.push(line);
    length += 1 + line.length;
  }
  flush();

  return { ...base, nodes: [...(Array.isArray(base.nodes) ? base.nodes : []), ...notes] };
}

/**
 * Applies `fn` to the document's own graph and to every room nested inside it, however deep.
 *
 * Exists so a migration can say what it changes once and have it reach the whole file — which
 * since v12 every migration that touches nodes, edges or flows has to. Rooms are plain graphs
 * (`{nodes, edges, flows, viewport}`), so `fn` sees the same shape at every level; anything
 * unreadable is passed through untouched for `validate.ts` to repair.
 *
 * Bounded, because this runs *before* validation: the depth cap is enforced there, so an
 * imported file nested a hundred thousand deep would otherwise reach a validator that never got
 * to say no. Past the cap the room is left exactly as it came in, and validation drops it.
 */
export function mapGraphs(
  doc: Record<string, unknown>,
  fn: (graph: Record<string, unknown>) => Record<string, unknown>,
): Record<string, unknown> {
  const visit = (graph: Record<string, unknown>, depth: number): Record<string, unknown> => {
    if (depth > LIMITS.maxInsideDepth) return graph;
    const mapped = fn(graph);
    const nodes = Array.isArray(mapped.nodes) ? mapped.nodes : undefined;
    if (!nodes) return mapped;
    return {
      ...mapped,
      nodes: nodes.map((raw) => {
        if (!raw || typeof raw !== 'object') return raw;
        const node = raw as Record<string, unknown>;
        if (!node.inside || typeof node.inside !== 'object') return node;
        return { ...node, inside: visit(node.inside as Record<string, unknown>, depth + 1) };
      }),
    };
  };
  return visit(doc, 0);
}

/**
 * Wraps a migration so it reaches every room, not just the document's own graph.
 *
 * The tax `DraftNode.inside` introduced, paid in one place: anything in `MIGRATIONS` that reads
 * or rewrites `nodes`, `edges` or `flows` goes through here, and `migrate.test.ts` proves each of
 * them reaches the root and all three levels below it. A migration that only touches `metadata`
 * or `settings` is document-wide and must not be wrapped.
 *
 * One entry reads and writes nodes without being wrapped, on purpose: the v16-to-v17 `migrateActionsToNotes`
 * starts from a root-only field (`actions`) and walks the rooms itself to find the elements its
 * entries point at, so running it once per room would find the same list in none of them. A
 * migration of that shape says so in its own comment, as that one does.
 */
function everyRoom(migration: Migration): Migration {
  return (doc) => mapGraphs(doc, migration);
}

/**
 * v20 lets a connector carry the bend points the user dragged it through (`DraftEdge.waypoints`).
 * Structurally a no-op: a v19 connector has none, and a connector without them is routed exactly
 * as before. The version moves for v13's reason: a v19 build's whitelist would silently strip the
 * points and, where every edit saves straight back to disk, write the straightened file over the
 * original.
 */
function migrateAddWaypoints(doc: Record<string, unknown>): Record<string, unknown> {
  return doc;
}

/**
 * Plain text written before v21, as Markdown that renders the same words in the same places. A
 * frozen copy, like `nearestSides`: what a v20 file meant can't change when the live parser does.
 *
 * - Every character Markdown could read as syntax is backslash-escaped where it could act: emphasis,
 *   code, highlight and link punctuation anywhere; list, heading, quote and table-delimiter marks at
 *   a line's start; the `://` that would turn an address into a link.
 * - Leading indentation becomes no-break spaces, which Markdown keeps, so an indented line stays
 *   indented instead of starting a list or losing its offset.
 * - A blank line becomes a line holding one no-break space, so the gap stays one line tall rather
 *   than becoming a paragraph break.
 */
export function escapeLegacyText(text: string): string {
  return text
    .split(/\r\n|\r|\n/)
    .map((line) => {
      if (line.trim() === '') return '\u00a0';
      const indent = /^[ \t]*/.exec(line)![0];
      let rest = line.slice(indent.length).replace(/[\\`*_~=[\]<>|&!]/g, '\\$&').replace(/:\/\//g, '\\://');
      // A leading `:` or `-` can open a table's delimiter row even without pipes: "a\n:-" and
      // "a\n-:" were each a one-column table.
      if (/^[#>:+-]/.test(rest)) rest = `\\${rest}`;
      rest = rest.replace(/^(\d+)([.)])(?=\s|$)/, '$1\\$2');
      return indent.replace(/\t/g, '    ').replace(/ /g, '\u00a0') + rest;
    })
    .join('\n');
}

/**
 * v21 makes a Text element's words Markdown. Every Text node and every Text attachment written
 * before it is escaped (`escapeLegacyText`) so it reads exactly as it did; nothing else changes.
 */
function migrateTextToMarkdown(doc: Record<string, unknown>): Record<string, unknown> {
  if (!Array.isArray(doc.nodes)) return doc;
  const escapeText = (item: Record<string, unknown>) =>
    item.type === 'text' && typeof item.text === 'string' && item.text !== '' ? { ...item, text: escapeLegacyText(item.text) } : item;
  const withAttachments = (host: Record<string, unknown>) =>
    Array.isArray(host.attachments)
      ? {
          ...host,
          attachments: host.attachments.map((attachment) =>
            attachment && typeof attachment === 'object' ? escapeText(attachment as Record<string, unknown>) : attachment,
          ),
        }
      : host;
  return {
    ...doc,
    nodes: doc.nodes.map((raw) => (raw && typeof raw === 'object' ? withAttachments(escapeText(raw as Record<string, unknown>)) : raw)),
    // Connectors too: the editor never put Text on one, but agents could (v1.12.0–v1.13.1), and
    // detaching it makes a Text node, which now reads its words as Markdown.
    ...(Array.isArray(doc.edges)
      ? { edges: doc.edges.map((raw) => (raw && typeof raw === 'object' ? withAttachments(raw as Record<string, unknown>) : raw)) }
      : {}),
  };
}

/**
 * The heights a glyph kind needs, by what is written under its glyph: a name and a kind; those and a
 * technology; those and a description. The Data Store family's own boxes for the same three cases,
 * as they stood at v30.
 */
const GLYPH_KIND_HEIGHT = { plain: 114, technology: 128, described: 143 } as const;
/** The narrowest a glyph kind's box is (the Data Store's default), and roughly what one letter of a
 *  name is wide at the size a name is set in. An estimate: a migration has no font to measure with. */
const GLYPH_KIND_WIDTH = 120;
const NAME_ADVANCE = 8.6;
// A loop, not `Math.max(...lines)`: a migration reads text no validator has cut yet, and a name of a
// few hundred thousand lines is more arguments than a call can take. The file was refused.
const longestLine = (text: unknown): number => {
  if (typeof text !== 'string') return 0;
  let longest = 0;
  for (const line of text.split(/\r\n|\r|\n/)) longest = Math.max(longest, line.trim().length);
  return longest;
};
const FORMER_CARD_KINDS: ReadonlySet<unknown> = new Set(['worker', 'external', 'scheduler', 'gateway']);

/**
 * How far below a glyph box's top its glyph's middle sits. `dataStoreGeometry.ts`'s numbers as they
 * stood at v30, frozen here the way every migration freezes what it read: 9 down to a glyph 42
 * high, both grown by the box's scale over its 90 by 88 unit, which for a Service stops at the
 * scale of a 114-high box.
 */
function glyphMiddle(width: number, height: number): number {
  const scale = Math.min(114 / 88, Math.max(1, Math.min(width / 90, height / 88)));
  return (9 + 42 / 2) * scale;
}

/**
 * v30 draws a Worker, an External system, a Scheduler and a Gateway as a glyph with the name
 * underneath, where they were cards with the name inside. A card's box is too short for that, so
 * each one grows to the height the new drawing needs for what it carries. It is placed so the
 * glyph's middle is where the card's middle was: that is where a connector into its side met it,
 * so a line that ran straight still does, and what stood level with it is still level. The name,
 * kind and description now hang below that line instead of sitting on it. The width is left
 * alone: the words were fitted to it.
 */
function migrateCardKindsToGlyphs(doc: Record<string, unknown>): Record<string, unknown> {
  return cardsToGlyphs(doc, (node) => node.type === 'service' && FORMER_CARD_KINDS.has(node.serviceKind));
}

/**
 * v31 does the same for a Module, an Adapter and a Port, which were a Component's box with a mark
 * on its edge. The same move for the same reason, so the same code: the glyph's middle goes where
 * the box's middle was.
 */
const FORMER_CARD_COMPONENTS: ReadonlySet<unknown> = new Set(['module', 'adapter', 'port']);
function migrateComponentKindsToGlyphs(doc: Record<string, unknown>): Record<string, unknown> {
  return cardsToGlyphs(doc, (node) => node.type === 'component' && FORMER_CARD_COMPONENTS.has(node.componentKind));
}

function cardsToGlyphs(doc: Record<string, unknown>, formerCard: (node: Record<string, unknown>) => boolean): Record<string, unknown> {
  if (!Array.isArray(doc.nodes)) return doc;
  const written = (value: unknown) => typeof value === 'string' && value.trim() !== '';
  return {
    ...doc,
    nodes: doc.nodes.map((raw) => {
      if (!raw || typeof raw !== 'object') return raw;
      const node = raw as Record<string, unknown>;
      if (!formerCard(node)) return raw;
      const { y, width, height } = node;
      if (typeof y !== 'number' || typeof width !== 'number' || typeof height !== 'number') return raw;
      if (!Number.isFinite(y) || !Number.isFinite(width) || !Number.isFinite(height)) return raw;
      const needed = written(node.description)
        ? GLYPH_KIND_HEIGHT.described
        : written(node.technology)
          ? GLYPH_KIND_HEIGHT.technology
          : GLYPH_KIND_HEIGHT.plain;
      const tall = Math.max(height, needed);
      // With nothing but a name under it, the box only needs to be as wide as the name: a card's
      // width left the glyph in the middle of an empty box, its connectors crossing the margins.
      const { x, text } = node;
      const narrow =
        !written(node.description) && typeof x === 'number' && Number.isFinite(x)
          ? Math.min(width, Math.max(GLYPH_KIND_WIDTH, Math.ceil(longestLine(text) * NAME_ADVANCE) + 24))
          : width;
      return {
        ...node,
        ...(narrow !== width && typeof x === 'number' ? { x: Math.round(x + (width - narrow) / 2), width: narrow } : {}),
        y: Math.round(y + height / 2 - glyphMiddle(narrow, tall)),
        height: tall,
      };
    }),
  };
}

/** The least a card is high (a Service's default), and what a glyph box held over a card's: the
 *  glyph above the name, less the room a card keeps for its tag. Less is given back from a box with
 *  a technology or a description, whose words sit in a padded block in a card. Measured against the
 *  renderer at v34 and frozen here. */
const CARD_HEIGHT = 68;
const GLYPH_OVER_CARD = { plain: 68, detailed: 40 } as const;

/**
 * Where an External system's glyph stood in its box at v32, from the box's top: `glyphMiddle`'s rule
 * with what v30's did not have yet, a glyph that grows once its box passes 250 by 200.
 */
function externalGlyph(width: number, height: number): { top: number; height: number } {
  const original = Math.min(114 / 88, Math.max(1, Math.min(width / 90, height / 88)));
  const growth = Math.min(Math.max(0, width - 250), Math.max(0, height - 200)) / 45;
  const scale = growth === 0 ? original : Math.max(original, Math.min(original + growth, (width - 49) / 56, (height - 86) / 42));
  const top = Math.min(height, Math.max(9, 9 * original - (scale - original) * 5));
  return { top, height: Math.min(height - top, 42 * scale) };
}

/**
 * v34 draws an External system as a card again: the family's box with a dashed outline and its
 * name inside, where v30 had made it a glyph with the name underneath. The reverse of that move,
 * for the same reason it was made the way it was: the box gives back the height the glyph took, and
 * is placed so the card's middle is where the glyph's middle was. That is where a connector into
 * its side met it, so a line that ran straight still does. The width is left alone: the words were
 * fitted to it, and the shapes beside it were placed around it.
 *
 * A connector pinned to its left or right was pinned to a point on the glyph, which was shorter
 * than the card is. Its pin keeps the height it was drawn at, so a line somebody routed runs where
 * they routed it and only ends sooner, at the card's edge.
 */
function migrateExternalToCard(doc: Record<string, unknown>): Record<string, unknown> {
  if (!Array.isArray(doc.nodes)) return doc;
  const written = (value: unknown) => typeof value === 'string' && value.trim() !== '';
  /** By id: where a pin at `offset` down the old glyph sits down the new card. */
  const repin = new Map<unknown, (offset: number) => number>();
  const nodes = doc.nodes.map((raw) => {
    if (!raw || typeof raw !== 'object') return raw;
    const node = raw as Record<string, unknown>;
    if (node.type !== 'service' || node.serviceKind !== 'external') return raw;
    const { y, width, height } = node;
    if (typeof y !== 'number' || typeof width !== 'number' || typeof height !== 'number') return raw;
    if (!Number.isFinite(y) || !Number.isFinite(width) || !Number.isFinite(height) || height <= 0) return raw;
    const over = written(node.description) || written(node.technology) ? GLYPH_OVER_CARD.detailed : GLYPH_OVER_CARD.plain;
    const short = Math.min(height, Math.max(CARD_HEIGHT, Math.round(height - over)));
    const glyph = externalGlyph(width, height);
    const top = Math.round(y + glyph.top + glyph.height / 2 - short / 2);
    repin.set(node.id, (offset) => {
      const at = (y + glyph.top + offset * glyph.height - top) / short;
      return Math.round(Math.min(1, Math.max(0, at)) * 10000) / 10000;
    });
    return { ...node, y: top, height: short };
  });
  const moved = (anchor: unknown, end: unknown): unknown => {
    const at = repin.get(end);
    if (!at || !anchor || typeof anchor !== 'object') return anchor;
    const { side, offset } = anchor as Record<string, unknown>;
    if ((side !== 'left' && side !== 'right') || typeof offset !== 'number' || !Number.isFinite(offset)) return anchor;
    return { ...anchor, offset: at(offset) };
  };
  const edges = Array.isArray(doc.edges) && repin.size
    ? doc.edges.map((raw) => {
        if (!raw || typeof raw !== 'object') return raw;
        const edge = raw as Record<string, unknown>;
        if (!repin.has(edge.source) && !repin.has(edge.target)) return raw;
        return {
          ...edge,
          ...(edge.sourceAnchor ? { sourceAnchor: moved(edge.sourceAnchor, edge.source) } : {}),
          ...(edge.targetAnchor ? { targetAnchor: moved(edge.targetAnchor, edge.target) } : {}),
        };
      })
    : doc.edges;
  return { ...doc, nodes, ...(edges === doc.edges ? {} : { edges }) };
}

/**
 * v34 draws an API as a glyph with its name underneath (a body holding out three operations), where
 * it was a card with a notch in its side. The move v30 made for a Worker and a Gateway, made the
 * same way: the box grows to hold the glyph above the words, with the glyph's middle where the
 * card's middle was.
 *
 * A pin on the card's left or right named a fraction of the card's height, and the glyph's side is
 * shorter. Each keeps the height it was drawn at (or the glyph's corner, from a card taller than the
 * glyph), so a line pinned level with its neighbour is still level with it.
 */
function migrateApiToGlyph(doc: Record<string, unknown>): Record<string, unknown> {
  const isApi = (node: Record<string, unknown>) => node.type === 'service' && node.serviceKind === 'api';
  const grown = cardsToGlyphs(doc, isApi);
  if (!Array.isArray(doc.nodes) || !Array.isArray(grown.nodes) || !Array.isArray(doc.edges)) return grown;
  const repin = new Map<unknown, (offset: number) => number>();
  doc.nodes.forEach((raw, index) => {
    const after = (grown.nodes as unknown[])[index];
    if (!raw || typeof raw !== 'object' || !after || typeof after !== 'object' || after === raw) return;
    const card = raw as Record<string, unknown>;
    const box = after as Record<string, unknown>;
    if (!isApi(card)) return;
    const { y, height } = card;
    const { y: top, width: wide, height: tall } = box;
    if (typeof y !== 'number' || typeof height !== 'number' || typeof top !== 'number' || typeof wide !== 'number' || typeof tall !== 'number') return;
    const scale = Math.min(114 / 88, Math.max(1, Math.min(wide / 90, tall / 88)));
    const band = { top: top + 9 * scale, height: 42 * scale };
    repin.set(card.id, (offset) => Math.round(Math.min(1, Math.max(0, (y + offset * height - band.top) / band.height)) * 10000) / 10000);
  });
  if (repin.size === 0) return grown;
  const moved = (anchor: unknown, end: unknown): unknown => {
    const at = repin.get(end);
    if (!at || !anchor || typeof anchor !== 'object') return anchor;
    const { side, offset } = anchor as Record<string, unknown>;
    if ((side !== 'left' && side !== 'right') || typeof offset !== 'number' || !Number.isFinite(offset)) return anchor;
    return { ...anchor, offset: at(offset) };
  };
  return {
    ...grown,
    edges: doc.edges.map((raw) => {
      if (!raw || typeof raw !== 'object') return raw;
      const edge = raw as Record<string, unknown>;
      if (!repin.has(edge.source) && !repin.has(edge.target)) return raw;
      return {
        ...edge,
        ...(edge.sourceAnchor ? { sourceAnchor: moved(edge.sourceAnchor, edge.source) } : {}),
        ...(edge.targetAnchor ? { targetAnchor: moved(edge.targetAnchor, edge.target) } : {}),
      };
    }),
  };
}

/** How wide each glyph is drawn at its normal size, as `dataStoreGeometry.ts` had it at v34. */
function glyphUnitWidth(node: Record<string, unknown>): number | undefined {
  if (node.type === 'database') return 54;
  if (node.type === 'artifact') return 36;
  if (node.type === 'service') {
    const kind = node.serviceKind;
    if (kind === 'scheduler') return 44;
    return kind === 'api' || kind === 'load-balancer' || kind === 'proxy' || kind === 'gateway' || kind === 'worker' ? 54 : undefined;
  }
  if (node.type === 'component') {
    const kind = node.componentKind;
    return kind === 'module' ? 46 : kind === 'port' ? 40 : kind === 'adapter' ? 54 : undefined;
  }
  return undefined;
}

/**
 * v34 spreads the top and bottom anchors of a shape drawn as a glyph along the glyph's reach (as
 * much wider than the glyph as a default box is), where they were spread along its whole box. A pin there names a
 * fraction of that stretch, so on a box wider than the reach the same fraction is now a different
 * place. Each such pin is given the fraction that keeps it where it was drawn, or at the glyph's
 * corner when it stood out past it, beside the glyph, in the air. A line somebody routed straight
 * down into a shape still runs straight.
 */
function keepGlyphPins(doc: Record<string, unknown>): Record<string, unknown> {
  if (!Array.isArray(doc.nodes) || !Array.isArray(doc.edges)) return doc;
  /** By id: the fraction of the new stretch that is where `offset` of the box's width was. */
  const repin = new Map<unknown, (offset: number) => number>();
  for (const raw of doc.nodes) {
    if (!raw || typeof raw !== 'object') continue;
    const node = raw as Record<string, unknown>;
    const unit = glyphUnitWidth(node);
    const { width, height } = node;
    if (unit === undefined || typeof width !== 'number' || typeof height !== 'number') continue;
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0) continue;
    const fromBox = Math.max(1, Math.min(width / 90, height / 88));
    const original = node.type === 'service' || node.type === 'component' ? Math.min(fromBox, 114 / 88) : fromBox;
    const growth = Math.min(Math.max(0, width - 250), Math.max(0, height - 200)) / 45;
    const scale = growth === 0 ? original : Math.max(original, Math.min(original + growth, (width - 49) / 56, (height - 86) / 42));
    const glyph = Math.min(unit * scale, Math.max(0, width - 24));
    const reach = Math.min(width, (glyph * 120 * 88) / (54 * 114));
    if (reach >= width || reach <= 0) continue;
    repin.set(node.id, (offset) => {
      const at = Math.min((width + glyph) / 2, Math.max((width - glyph) / 2, offset * width));
      return Math.round(Math.min(1, Math.max(0, (at - (width - reach) / 2) / reach)) * 10000) / 10000;
    });
  }
  if (repin.size === 0) return doc;
  const moved = (anchor: unknown, end: unknown): unknown => {
    const at = repin.get(end);
    if (!at || !anchor || typeof anchor !== 'object') return anchor;
    const { side, offset } = anchor as Record<string, unknown>;
    if ((side !== 'top' && side !== 'bottom') || typeof offset !== 'number' || !Number.isFinite(offset)) return anchor;
    return { ...anchor, offset: at(offset) };
  };
  return {
    ...doc,
    edges: doc.edges.map((raw) => {
      if (!raw || typeof raw !== 'object') return raw;
      const edge = raw as Record<string, unknown>;
      if (!repin.has(edge.source) && !repin.has(edge.target)) return raw;
      return {
        ...edge,
        ...(edge.sourceAnchor ? { sourceAnchor: moved(edge.sourceAnchor, edge.source) } : {}),
        ...(edge.targetAnchor ? { targetAnchor: moved(edge.targetAnchor, edge.target) } : {}),
      };
    }),
  };
}

/**
 * `MIGRATIONS[n]` upgrades a version-`n` document to version `n + 1`.
 */
const MIGRATIONS: Record<number, Migration> = {
  1: everyRoom(migrateSequenceToFlows),
  2: everyRoom(migrateAnchors),
  3: migrateFlowAccent,
  4: migrateBackground,
  5: migrateResponse,
  6: everyRoom(migrateCardAndRoundedToNote),
  7: everyRoom(migrateHasResponse),
  8: migrateAddProjectId,
  9: migrateAddRouteMode,
  10: everyRoom(migrateBffToApi),
  11: migrateAddInsides,
  12: migrateAddActions,
  13: everyRoom(migrateProjectsToWrites),
  14: migrateAddC4Text,
  15: migrateAddOpenPoints,
  16: migrateActionsToNotes,
  17: everyRoom(migrateReadsWritesLabel),
  // Evidence is optional on every element/relationship; old graphs already mean exactly the same.
  18: (document) => document,
  19: migrateAddWaypoints,
  20: everyRoom(migrateTextToMarkdown),
  // Optional link/visibility fields on edges; existing independent compensation lines keep their look.
  21: (document) => document,
  // Keep preview-build v23 files readable. Connector styling is a device preference;
  // normalization discards the retired per-connector overrides.
  22: (document) => document,
  // Optional `replicas` and `kindOrigin` on nodes; a diagram without them means the same.
  23: (document) => document,
  // Optional `cadence` on connectors; a diagram without it means the same.
  24: (document) => document,
  // The `sequence` shape. Nothing older holds one; the number moves so a build that has never heard
  // of it refuses the file instead of opening its sequences as empty notes.
  25: (document) => document,
  // Message attachments and larger sequence frames would be stripped or capped by v26 readers.
  26: (document) => document,
  // Optional `ink` (handwritten sketches) on every room; a diagram without it means the same. The
  // version still moves so an older build refuses a file with sketches by name rather than opening
  // it and silently dropping them on the next save.
  27: (document) => document,
  // Optional `held` on shapes and `portal` on connectors; a diagram without them means the same.
  // The version moves so an older build refuses the file rather than dropping both on its next save.
  28: (document) => document,
  // The `artifact` shape and two Service kinds (`load-balancer`, `proxy`), which nothing older
  // holds, and four kinds that stop being cards (`migrateCardKindsToGlyphs`).
  29: everyRoom(migrateCardKindsToGlyphs),
  // Three Component kinds stop being cards too (`migrateComponentKindsToGlyphs`).
  30: everyRoom(migrateComponentKindsToGlyphs),
  // Optional root `style`: how the diagram is drawn. A diagram without one means what it always
  // did, the opening device's own drawing hand. Root-only, so not wrapped in `everyRoom`. The
  // version moves so an older build refuses a styled file rather than dropping its look on save.
  31: (document) => document,
  // Optional `link` on Junctions: the group a Junction continues in. A diagram without one means
  // what it always did, and Junctions that merely share a label are never linked by a guess. The
  // version moves so an older build refuses the file rather than unlinking every group on save.
  32: (document) => document,
  // An External system stops being a glyph (`migrateExternalToCard`), an API becomes one
  // (`migrateApiToGlyph`), and the pins on the top and bottom of every shape that is one stay where
  // they were drawn (`keepGlyphPins`).
  33: everyRoom((graph) => keepGlyphPins(migrateApiToGlyph(migrateExternalToCard(graph)))),
  // Optional `same` and `ownName` on architecture shapes: the thing a shape is a drawing of, when
  // one thing is drawn in more than one place. A diagram without them means what it always did, and
  // shapes that merely share a name are never made one thing by a guess. The version moves so an
  // older build refuses the file rather than making every drawing a thing of its own on save.
  34: (document) => document,
  // Optional `note`, `frame` and `enter` on a flow's steps, and `buildUp` on a flow: what the
  // presenter means to say, the part of the room a step shows, the shape it goes inside, and a
  // picture built up as it is told. A flow without them plays as it always did. The version moves
  // so an older build refuses the file rather than playing a walkthrough with its scenes, its
  // steps inside and its build-up missing, and dropping them on save.
  35: (document) => document,
  // Optional `sources` at the root (the sources a diagram is connected to: an id and a name each),
  // and `source`, `dirty` and `via` on an evidence entry: which source a reference was read from,
  // whether its tree was clean, and what read it. A diagram without them means what it always did.
  // The version moves so an older build refuses the file: it would drop every reference that names
  // its source, and the list of sources with them, on save.
  36: (document) => document,
  // Optional `confirmed` on connectors: a person joined two references read from two connected
  // sources. A diagram without it means what it always did. The version moves so an older build
  // refuses the file rather than dropping what the person confirmed on save.
  37: (document) => document,
  // Optional `proposed` on shapes and connectors (a change someone sketched, not what exists),
  // `owner` and `links` on architecture shapes, `show` on a flow's steps and `replies` on open
  // points. A diagram without them means what it always did. The version moves so an older build
  // refuses the file rather than reading a proposed part as one that exists and dropping the
  // replies on save.
  38: (document) => document,
  // Optional `kept` on shapes and connectors (what the person keeps as drawn against the source
  // they cite) and `leftOut` on a connected source's entry (facts of it that do not belong on this
  // diagram). A diagram without them means what it always did. The version moves so an older build
  // refuses the file rather than dropping what the person decided on save, and offering again every
  // change they had already declined.
  39: (document) => document,
  // Optional `captionAt` on connectors (where along its line Tidy up moved a crowded caption) and
  // `kindOrigin: 'inferred'` on shapes (a kind a suggestion took from the view around it). A diagram
  // without them means what it always did. The version moves so an older build refuses the file
  // rather than dropping both on save: the words falling back onto what they crowded, and an inferred
  // kind turning into one the person picked.
  40: (document) => document,
  // How parts stand among others like them: optional `standsAs`, `standsWith`, `succession`,
  // `successionOrder`, `durability` and `recovery` on shapes, `failureDomain` on Boundaries,
  // `replicationMode` and `delivery` on connectors, and the `failover` connector kind. A diagram
  // without them means what it always did: nothing is read into a name, a Boundary or a
  // replication connector that was there before. The version moves so an older build refuses the
  // file rather than dropping what a person said about how the system fails on save.
  41: (document) => document,
  // Six Service kinds (`internet`, `web-app`, `mobile-app`, `function`, `firewall`, `server`), which
  // nothing older holds. A diagram without them means what it always did. The version moves so an
  // older build refuses the file rather than reading the Internet as a plain Service and saving it so.
  42: (document) => document,
  // Five Boundary kinds (`zone`, `subnet`, `public-subnet`, `private-subnet`, `cluster`), a
  // technology on a Boundary, a member count on a cluster, and the `enters` and `leaves` meanings.
  // Nothing older holds any of them, and a diagram without them means what it always did. The version
  // moves so an older build refuses the file rather than reading a cluster as a plain Boundary, dropping
  // its product, and saving it so.
  43: (document) => document,
  // Optional `folded` on Boundaries (drawn collapsed, with the size it opens to), optional
  // `classifications` on shapes and Boundaries, and the `database-proxy` Service kind. A diagram
  // without them means what it always did. The version moves so an older build refuses the file rather
  // than drawing a collapsed Boundary as a small one with everything in it spilling out, dropping what
  // was declared, and saving it so.
  44: (document) => document,
};

/**
 * The last document format a 1.x build writes. 1.x is frozen there; every format after it is 2.x's.
 * Data in this format or older is "from before 2.0": nothing replaces it without keeping its exact
 * bytes first (see `putBody` in `storage/IndexedDbRepository.ts`).
 */
export const LAST_V1_FORMAT = 34;

/**
 * Whether a raw, unmigrated document is in a 1.x format: its version is absent (the oldest files
 * carry none) or a whole number no higher than `LAST_V1_FORMAT`. Read straight off the value, with
 * no parsing or migration, so a storage transaction can ask it synchronously. A version that is
 * present but unreadable is not called v1: such a row cannot be opened, so nothing replaces it.
 */
export function isV1Format(raw: unknown): boolean {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const version: unknown = (raw as Record<string, unknown>).version;
  if (version === undefined) return true;
  return typeof version === 'number' && Number.isInteger(version) && version >= 1 && version <= LAST_V1_FORMAT;
}

export class UnsupportedVersionError extends Error {
  readonly version: number;

  constructor(version: number) {
    super(
      `This file was made with a newer version of Draft Canvas (document format v${version}, this app reads up to v${CURRENT_VERSION}).`,
    );
    this.version = version;
    this.name = 'UnsupportedVersionError';
  }
}

export function migrateToCurrent(raw: Record<string, unknown>): {
  doc: Record<string, unknown>;
  applied: number[];
} {
  // Only an *absent* version is read as the oldest format (docs/reference/schema.md: hand-written
  // and very early files carry none), and then the whole chain runs so old field names are repaired.
  // A version that is present but unreadable (a string, null, NaN, fractional, zero, negative) is
  // refused instead: such a file is as likely to be current-shaped as old, and guessing "v1" would
  // run the v1 chain over it, escaping its Markdown text, pinning anchorless connectors and
  // back-filling fields, with the "Upgraded" repair note hidden from the person. Refusing is the
  // only reading that cannot damage the file.
  const rawVersion: unknown = raw.version;
  if (rawVersion !== undefined && !(typeof rawVersion === 'number' && Number.isInteger(rawVersion) && rawVersion >= 1)) {
    throw new Error(
      'This file has an unreadable document format version (expected a whole number of 1 or more), so it was not opened to avoid changing it.',
    );
  }
  const version = rawVersion === undefined ? 1 : rawVersion;
  if (version > CURRENT_VERSION) throw new UnsupportedVersionError(version);

  let doc = raw;
  const applied: number[] = [];
  for (let v = version; v < CURRENT_VERSION; v += 1) {
    const migration = Object.hasOwn(MIGRATIONS, v) ? MIGRATIONS[v] : undefined;
    if (!migration) {
      throw new Error(`Missing migration from document format v${v} to v${v + 1}.`);
    }
    doc = migration(doc);
    applied.push(v);
  }
  return { doc: { ...doc, version: CURRENT_VERSION }, applied };
}
