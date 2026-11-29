/**
 * What every copy of a shared file is held to, whoever changed it: the document-wide limits
 * `validate.ts` enforces on a file from disk, and one element per id. The owner checks every
 * collaborator's patch against these; a collaborator checks every commit from the owner.
 */
import { totals } from '../depth/tree';
import { LIMITS } from '../document/limits';
import { withoutEvidence } from '../document/sources';
import type { DraftDocument, DraftNode } from '../document/types';
import type { Change } from './changes';
import { nodeValue, pointOwn } from './diff';
import { elementsOf, indexOf } from './fileIndex';
import { MAX_MESSAGE_BYTES } from './protocol';

/**
 * The most a collaborator may grow the shared file to, measured as a `.draftcanvas` file is written:
 * indented JSON (`serializeDocument`), which can be eight times a compact file of connectors with many
 * bends. Every count limit can be met by a file far past what reopens (`LIMITS.maxFileBytes`), which
 * autosave would then keep; this keeps the written file inside it with room to spare, and a fresh
 * copy (compact, so smaller still) inside one message.
 */
export const MAX_SHARED_FILE_BYTES = Math.min(LIMITS.maxFileBytes * 0.75, MAX_MESSAGE_BYTES - 256 * 1024);

const encoder = new TextEncoder();

function utf8Bytes(text: string): number {
  // ASCII is the common case and needs no encoding to count.
  return /^[ -~\n]*$/.test(text) ? text.length : encoder.encode(text).byteLength;
}

/** A whole file as it is written: indented JSON, in UTF-8 bytes. */
export function fileBytes(file: DraftDocument): number {
  return utf8Bytes(JSON.stringify(file, null, 2) ?? '');
}

/** `value` written at `level` levels of indentation, as it sits inside the file; and how many lines it takes. */
function written(value: unknown, level: number): { bytes: number; lines: number } {
  const text = JSON.stringify(value, null, 2) ?? '';
  let lines = 1;
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) lines += 1;
  return { bytes: utf8Bytes(text) + lines * level * 2, lines };
}

/**
 * Lines `value` takes written out, by object: a shape moved keeps its object (rooms and all), so moving
 * a large container back and forth is counted once, not serialised again with every move.
 */
const linesOf = new WeakMap<object, number>();

function lines(value: object): number {
  let count = linesOf.get(value);
  if (count === undefined) linesOf.set(value, (count = written(value, 0).lines));
  return count;
}

/** What a room's wrapper (`inside`, its lists and camera, indented) adds when a first shape opens it. */
const NEW_ROOM_BYTES = 512;
/** Between two things in a list: the comma and the line break. */
const SEPARATOR_BYTES = 2;

/**
 * How much `changes` grow `before` by, as written (`MAX_SHARED_FILE_BYTES`), counted element by element
 * so it never costs a whole-file serialisation. Close, not exact — a shape and what is inside it
 * moved and edited together can be counted a little off — so near the cap `HostCore` measures.
 *
 * `sources: false` weighs every shape and connector as a session that does not share source
 * references shares it: without what it cites. The count is of the shared file, so it must be made
 * of what is in the shared file. Weighed as the owner holds them, a cited shape a collaborator
 * deleted took its references off a count that had never held them, and deleting and restoring it
 * walked the count down without end: the cap stopped binding, and how far the count moved told a
 * collaborator which shapes cite something.
 */
export function growthOf(before: DraftDocument, after: DraftDocument, changes: readonly Change[], options: { sources?: boolean } = {}): { bytes: number } {
  const index = indexOf(before);
  const next = indexOf(after);
  /** A shape or a connector as it is weighed: as it is shared. */
  const asShared = <T,>(value: T): T => (options.sources === false && value !== null && typeof value === 'object' ? (withoutEvidence(value as { evidence?: unknown }) as T) : value);
  // How deep a room's list items sit: the document's own lists are two levels in, and each room in
  // (the shape, its `inside`, that room's list) is three more.
  const depth = (of: typeof index, room: string) => 2 + 3 * (of.rooms.get(room)?.path.length ?? 0);
  // Rooms opened less rooms closed, from both files' indexes (built for the diff already): counted
  // per change instead, a room opened and emptied again patch after patch only ever added.
  let bytes = (next.rooms.size - index.rooms.size) * NEW_ROOM_BYTES;
  // What a removed shape took with it, from its rooms: only what is really gone — something moved out
  // of it in the same edit is still in the file, and counting it as gone let the file grow unseen.
  const removed = new Set(changes.filter((change) => change.kind === 'node' && change.value === null && index.nodes.get(change.id)?.value.inside).map((change) => (change as { id: string }).id));
  if (removed.size > 0) {
    const inRemoved = (room: string) => index.rooms.get(room)?.path.some((id) => removed.has(id)) ?? false;
    const gone = (value: unknown, room: string) => written(value, depth(index, room)).bytes + SEPARATOR_BYTES;
    for (const [id, located] of index.nodes) if (inRemoved(located.room) && !next.nodes.has(id)) bytes -= gone(asShared(nodeValue(located.value)), located.room);
    for (const [id, located] of index.edges) if (inRemoved(located.room) && !next.edges.has(id)) bytes -= gone(asShared(located.value), located.room);
    for (const [id, located] of index.flows) if (inRemoved(located.room) && !next.flows.has(id)) bytes -= gone(located.value, located.room);
    for (const [id, located] of index.ink) if (inRemoved(located.room) && !next.ink.has(id)) bytes -= gone(located.value, located.room);
  }
  // Elements whose value this edit also sets: that change counts them at their new depth already.
  const valued = new Set(
    changes
      .filter((change) => change.kind === 'fields' || ((change.kind === 'node' || change.kind === 'edge' || change.kind === 'flow' || change.kind === 'ink') && change.value !== null))
      .map((change) => `${change.kind === 'fields' ? change.target : change.kind}:${(change as { id: string }).id}`),
  );
  const removedPoints = new Set(changes.filter((change) => change.kind === 'point' && change.value === null).map((change) => (change as { id: string }).id));
  for (const change of changes) {
    switch (change.kind) {
      case 'node':
      case 'edge':
      case 'flow':
      case 'ink': {
        const was = elementsOf(index, change.kind).get(change.id);
        const room = elementsOf(next, change.kind).get(change.id)?.room ?? change.room;
        const own = (value: unknown) => asShared(change.kind === 'node' ? nodeValue(value as DraftNode) : value);
        if (change.value) bytes += written(asShared(change.value), depth(next, room)).bytes + (was ? 0 : SEPARATOR_BYTES);
        if (was) bytes -= written(own(was.value), depth(index, was.room)).bytes + (change.value ? 0 : SEPARATOR_BYTES);
        break;
      }
      // Some of its fields: the element as it is now, less the element as it was. Each at its own
      // depth, as a whole value is counted, so a move in the same edit is not counted twice.
      case 'fields': {
        const was = elementsOf(index, change.target).get(change.id);
        const now = elementsOf(next, change.target).get(change.id);
        if (!was || !now) break;
        const own = (value: unknown) => asShared(change.target === 'node' ? nodeValue(value as DraftNode) : value);
        bytes += written(own(now.value), depth(next, now.room)).bytes - written(own(was.value), depth(index, was.room)).bytes;
        break;
      }
      case 'point': {
        const found = before.openPoints.find((point) => point.id === change.id);
        // A point told apart from its replies is its own fields; a removed one takes its replies along.
        const was = found && change.apart ? pointOwn(found) : found;
        bytes += (change.value ? written(change.value, 2).bytes : 0) - (was ? written(was, 2).bytes : 0) + (!was && change.value ? SEPARATOR_BYTES : 0);
        break;
      }
      case 'reply': {
        // A point this patch removes took its replies with it, counted there already.
        if (removedPoints.has(change.point)) break;
        const point = before.openPoints.find((entry) => entry.id === change.point);
        if (!point) break;
        const was = point.replies?.find((reply) => reply.id === change.id);
        bytes += (change.value ? written(change.value, 4).bytes : 0) - (was ? written(was, 4).bytes : 0) + (!was && change.value ? SEPARATOR_BYTES : 0) - (was && !change.value ? SEPARATOR_BYTES : 0);
        break;
      }
      case 'title':
        bytes += utf8Bytes(JSON.stringify(change.value)) - utf8Bytes(JSON.stringify(before.metadata.title));
        break;
      case 'settings':
        bytes += written(change.value, 1).bytes - written(before.settings, 1).bytes;
        break;
      case 'style':
        bytes += (change.value ? written(change.value, 1).bytes : 0) - (before.style ? written(before.style, 1).bytes : 0);
        break;
      case 'sources':
        bytes += (change.value.length ? written(change.value, 1).bytes : 0) - (before.sources?.length ? written(before.sources, 1).bytes : 0);
        break;
      // The same bytes elsewhere — but at another depth, every line of it indented more or less (a
      // shape takes its rooms along).
      case 'move': {
        const was = elementsOf(index, change.target).get(change.id);
        const now = elementsOf(next, change.target).get(change.id);
        if (!was || !now) break;
        const shift = depth(next, now.room) - depth(index, was.room);
        if (shift === 0) break;
        // Its own lines are counted by its value change, if it has one; what it carries inside is not.
        const own = valued.has(`${change.target}:${change.id}`) ? lines(change.target === 'node' ? nodeValue(was.value as DraftNode) : was.value) : 0;
        bytes += (lines(was.value) - own) * 2 * shift;
        break;
      }
      case 'order':
        break;
      case 'level': {
        const was = change.room === '' ? before.level : index.nodes.get(change.room)?.value.inside?.level;
        bytes += (change.value === null ? 0 : utf8Bytes(JSON.stringify(change.value)) + 16) - (was === undefined ? 0 : utf8Bytes(JSON.stringify(was)) + 16);
        break;
      }
    }
  }
  return { bytes };
}

/** Whether every node, connector and flow id appears once in the whole file — `indexOf` keeps one per id. */
export function idsUnique(file: DraftDocument): boolean {
  const count = totals(file);
  const index = indexOf(file);
  return index.nodes.size === count.nodes && index.edges.size === count.edges && index.flows.size === count.flows && index.ink.size === count.ink && new Set(file.openPoints.map((point) => point.id)).size === file.openPoints.length;
}

/** The document-wide limits `validate.ts` holds a file to, so the owner's file always reopens whole. */
export function withinLimits(file: DraftDocument): boolean {
  const count = totals(file);
  return (
    count.nodes <= LIMITS.maxNodes &&
    count.edges <= LIMITS.maxEdges &&
    count.flows <= LIMITS.maxFlows &&
    count.ink <= LIMITS.maxInkStrokes &&
    file.openPoints.length <= LIMITS.maxOpenPoints
  );
}
