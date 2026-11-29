/**
 * What collaborators exchange: changes to a file, one element at a time, keyed by id.
 *
 * Every element in a `.draftcanvas` file already carries an id that is unique across the whole file
 * (`validate.ts` enforces it on read), so a change never has to say *where* something is to say
 * *what* it became — only an element being added needs a room to go into. That is what lets an edit
 * made against a slightly older copy of the file still land on the right element: nothing in a
 * change points at a position that a concurrent edit could have shifted.
 *
 * Rooms are named by the id of the node that owns them (`''` is the document itself) rather than by
 * a path, for the same reason: moving a shape into another room changes the path to everything
 * inside it, but never the id of the shape that owns it.
 *
 * A node's value never includes its `inside`. What is inside a shape is its own room, changed by
 * changes to the elements in it; carrying it along with the node would turn renaming a Service into
 * a copy of every room under it, and two people editing different rooms of the same shape into a
 * conflict.
 *
 * A shape or a connector that is already there is changed field by field (`fields`), for the same
 * reason one level down: carried whole, one person's rename put back where another had just dragged
 * the shape to, and an edit that arrived after a deletion brought the shape back. A whole value is
 * for what is new.
 */
import type { DocumentSource, DraftEdge, DraftFlow, DraftInk, DraftNode, DraftSettings, OpenPoint, OpenPointReply, ViewLevel } from '../document/types';
import type { DocumentStyle } from '../document/style';

/** The id of the node that owns a room, or `''` for the document itself. */
export type RoomId = string;

export const ROOT_ROOM: RoomId = '';

/** A node as a change carries it: everything but the room it owns. */
export type NodeValue = Omit<DraftNode, 'inside'>;

/** The ordered collections a room has, plus the file's own list of open points. */
export type Collection = 'nodes' | 'edges' | 'flows' | 'ink' | 'points';

/** The fields of a shape a `fields` change may name: all but its id, and never the room it owns. */
export type NodeFields = Omit<NodeValue, 'id'>;
/** The fields of a connector a `fields` change may name: all but its id. */
export type EdgeFields = Omit<DraftEdge, 'id'>;

/**
 * Some fields of one shape or connector that is already in the file: the top-level fields that
 * differ, each whole, and the ones that are gone. Applied onto the element as it is when the change
 * arrives, wherever it is by then, so two people changing different fields of one element both
 * keep their change; on one field, the later change is the field. It never adds: for an element
 * that is no longer there it does nothing.
 */
export type FieldsChange =
  | { kind: 'fields'; target: 'node'; id: string; set: Partial<NodeFields>; unset?: (keyof NodeFields)[] }
  | { kind: 'fields'; target: 'edge'; id: string; set: Partial<EdgeFields>; unset?: (keyof EdgeFields)[] };

export type Change =
  /** Adds the node to `room` when it does not exist yet; otherwise replaces it where it already is. `null` removes it, with everything inside it. */
  | { kind: 'node'; id: string; room: RoomId; value: NodeValue | null }
  | { kind: 'edge'; id: string; room: RoomId; value: DraftEdge | null }
  | FieldsChange
  | { kind: 'flow'; id: string; room: RoomId; value: DraftFlow | null }
  /** A handwritten stroke. Whole strokes travel, once each — never the samples of one being drawn. */
  | { kind: 'ink'; id: string; room: RoomId; value: DraftInk | null }
  /**
   * Open points are the file's, never a room's. With `apart`, `value` is the point's own fields and
   * says nothing of its replies: they travel one by one as `reply` changes, and the point keeps the
   * ones it has. Without it (history's whole values) the point is replaced with its replies.
   */
  | { kind: 'point'; id: string; value: OpenPoint | null; apart?: true }
  /**
   * One reply on an open point, by its id: two people replying at once both keep theirs, and every
   * copy keeps a point's replies in the order they were written (`at`, then id). `null` removes it.
   * A reply to a point that is no longer there does nothing.
   */
  | { kind: 'reply'; point: string; id: string; value: OpenPointReply | null }
  /**
   * Moves an existing element into another room. A node keeps what is inside it: moving a shape a
   * level up or down (`moveInside`/`moveOutside`) takes its rooms along, which an add and a remove
   * would have lost.
   */
  | { kind: 'move'; target: 'node' | 'edge' | 'flow' | 'ink'; id: string; room: RoomId }
  | { kind: 'title'; value: string }
  | { kind: 'settings'; value: DraftSettings }
  /** The diagram's own look, whole: a style is small, changes rarely, and means nothing in halves. `null` takes it away. */
  | { kind: 'style'; value: DocumentStyle | null }
  /**
   * The sources the diagram is connected to, whole: an id and a name each, a short list. Empty for
   * none. Only ever sent in a session whose owner chose to share source references (`DiffOptions.sources`).
   */
  | { kind: 'sources'; value: DocumentSource[] }
  | { kind: 'level'; room: RoomId; value: ViewLevel | null }
  /**
   * The order of one collection in one room, when it is not simply "what was there, then what was
   * added". Array position is meaningful in a few places (a flow list's order, which connector draws
   * first at equal `z`), so a reorder is a change like any other. Ids it names that are not in the
   * room are ignored, and elements it leaves out keep their place after the ones it names.
   */
  | { kind: 'order'; room: RoomId; collection: Collection; ids: string[] };

/**
 * A key naming what a change is about, so two changes about the same thing can be recognised — undo
 * reverting only what an edit touched, a rebase refusing work both sides changed. Elements keep
 * their kind in the key because node, connector and flow ids are separate namespaces.
 */
/** The key of one reply: its point and its own id, either of which may hold any character but a control one. */
export function replyKey(point: string, id: string): string {
  return `reply:${JSON.stringify([point, id])}`;
}

/** The point and reply a `replyKey` names, or `null` for a key that is not one. */
export function replyOfKey(key: string): { point: string; id: string } | null {
  if (!key.startsWith('reply:')) return null;
  try {
    const parsed: unknown = JSON.parse(key.slice('reply:'.length));
    return Array.isArray(parsed) && parsed.length === 2 && typeof parsed[0] === 'string' && typeof parsed[1] === 'string' ? { point: parsed[0], id: parsed[1] } : null;
  } catch {
    return null;
  }
}

export function keyOf(change: Change): string {
  switch (change.kind) {
    case 'node':
    case 'edge':
    case 'flow':
    case 'ink':
      return `${change.kind}:${change.id}`;
    case 'point':
      return `point:${change.id}`;
    case 'reply':
      return replyKey(change.point, change.id);
    case 'move':
    // The element it changes, as a whole value for it would be: undo and rebase ask "was this touched".
    case 'fields':
      return `${change.target}:${change.id}`;
    case 'title':
      return 'title';
    case 'settings':
      return 'settings';
    case 'style':
      return 'style';
    case 'sources':
      return 'sources';
    case 'level':
      return `level:${change.room}`;
    case 'order':
      return `order:${change.room}:${change.collection}`;
  }
}
