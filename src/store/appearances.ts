/**
 * A part drawn in more than one view, as the canvas reads it: how many other drawings a shape's
 * thing has, and, for the one shape whose popover is open, where those are and what they say
 * differently.
 *
 * Modelled on `store/junctions.ts`, for the same reason: the count is asked by every shape on every
 * store update, so for a shape that is its own thing it is one comparison and nothing else, and for
 * a drawing it is two map lookups. The room on screen (with any rooms inside it) is indexed once
 * per change to its shapes; the rest of the file once per room entered, because `outer` only
 * changes when you move or someone else edits. Nothing here is state: it is read from the document
 * and kept only as long as the document it was read from.
 */
import { appearanceIndex, readingOf, type Appearance, type SharedField } from '../appearances/groups';
import { whereOf } from '../appearances/places';
import { pathKey, type DepthPath } from '../depth/tree';
import type { DraftDocument, DraftNode } from '../document/types';

interface FileState {
  document: DraftDocument;
  path: DepthPath;
  outer: DraftDocument | null;
}

const NOTHING_ELSEWHERE: ReadonlyMap<string, readonly Appearance[]> = new Map();
const NO_DRAWINGS: readonly Appearance[] = Object.freeze([]);

/** Per `outer` file: the room it was last asked about, and each thing's drawings outside that room. */
const elsewhereCache = new WeakMap<readonly DraftNode[], { key: string; drawings: ReadonlyMap<string, readonly Appearance[]> }>();

/** Built at module level: the returned map holds drawings and nothing of the walk that made it. */
function drawnElsewhere(outer: DraftDocument, path: DepthPath): ReadonlyMap<string, readonly Appearance[]> {
  const drawings = new Map<string, Appearance[]>();
  for (const [same, members] of appearanceIndex(outer).groups) {
    for (const member of members) {
      // `outer` still holds the room on screen as it was when it was entered; that room, and the
      // rooms inside it, are read from the live document instead.
      const within = member.path.length >= path.length && path.every((id, index) => member.path[index] === id);
      if (within) continue;
      const list = drawings.get(same);
      if (list) list.push(member);
      else drawings.set(same, [member]);
    }
  }
  return drawings;
}

function elsewhere(state: FileState): ReadonlyMap<string, readonly Appearance[]> {
  if (state.path.length === 0 || !state.outer) return NOTHING_ELSEWHERE;
  const key = pathKey(state.path);
  const cached = elsewhereCache.get(state.outer.nodes);
  if (cached && cached.key === key) return cached.drawings;
  const drawings = drawnElsewhere(state.outer, state.path);
  elsewhereCache.set(state.outer.nodes, { key, drawings });
  return drawings;
}

/**
 * How many other drawings the thing `same` has, anywhere in the file. `0` for a shape that is its
 * own thing, and for a drawing whose others have all been deleted: neither shows anything.
 */
export function drawingPeerCount(state: FileState, same: string | undefined): number {
  if (!same) return 0;
  const here = appearanceIndex(state.document).groups.get(same)?.length ?? 0;
  return Math.max(0, here + (elsewhere(state).get(same)?.length ?? 0) - 1);
}

/** One other drawing of a thing, as a place to go. */
export interface DrawingPlace {
  id: string;
  /** Its room, from the file inward. */
  path: DepthPath;
  /** Where that is, as it is said everywhere: `inside Shop`, `at the top level` (`whereOf`). */
  where: string;
}

/** What one drawing's popover says about the thing's other drawings. */
export interface DrawingReading {
  /** The other drawings, in the order the file holds them: the rest of the file, then inside this view. Never empty. */
  places: readonly DrawingPlace[];
  /** Shared fields other than the name on which the drawings do not agree, in `SHARED_FIELDS` order. */
  differs: readonly SharedField[];
  /** What the thing is called elsewhere, when this drawing shares its name and says otherwise. */
  calledElsewhere: string | null;
  /** Whether this drawing keeps its own name (`DraftNode.ownName`). */
  ownName: boolean;
  /**
   * Only on a drawing marked proposed: where a drawing of the thing as existing is (`whereOf`), so
   * the part exists and this drawing is only a drawing of it (`document/proposed.ts`). `null` when
   * every drawing of it is proposed.
   */
  existingAt: string | null;
}

const isName = (field: SharedField): boolean => field === 'text' || field === 'textOrigin';
const byId = (a: Appearance, b: Appearance): number => (a.node.id < b.node.id ? -1 : a.node.id > b.node.id ? 1 : 0);

/**
 * The reading last handed out for each shape asked about. One slot would do for one popover, and
 * with two readers mounted (a popover and anything else that asks) each would evict the other and
 * both would get a fresh object on every store update. Bounded: the least recently asked goes
 * first, and a reading is a few short strings.
 */
const READINGS_KEPT = 16;
const readings = new Map<string, { key: string; reading: DrawingReading }>();

function remembered(id: string, key: string, make: () => DrawingReading): DrawingReading {
  const known = readings.get(id);
  // Asked again: moved to the end, so what is dropped when the map fills is what nobody reads.
  if (known) readings.delete(id);
  const entry = known && known.key === key ? known : { key, reading: make() };
  readings.set(id, entry);
  if (readings.size > READINGS_KEPT) readings.delete(readings.keys().next().value!);
  return entry.reading;
}

/**
 * Where else the thing drawn as `id` is, and what its drawings disagree on. `null` for a shape
 * that is its own thing or has no other drawing, which is answered before anything is read.
 *
 * The same object comes back for as long as what it says is the same, so a drag of the selected
 * shape, which rebuilds the room's index every frame, re-renders nothing that reads this.
 */
export function drawingReading(state: FileState, id: string, same: string | undefined): DrawingReading | null {
  if (!same) return null;
  const here = appearanceIndex(state.document).groups.get(same) ?? NO_DRAWINGS;
  const away = elsewhere(state).get(same) ?? NO_DRAWINGS;
  if (here.length + away.length < 2) return null;
  const self = here.find((member) => member.node.id === id);
  if (!self) return null;

  const places: DrawingPlace[] = [];
  for (const member of away) places.push({ id: member.node.id, path: member.path, where: whereOf(member.owners) });
  for (const member of here) {
    if (member === self) continue;
    // In the room on screen itself only when two people's edits left two drawings in one view.
    places.push({ id: member.node.id, path: [...state.path, ...member.path], where: member.owners.length > 0 ? whereOf(member.owners) : 'in this view' });
  }

  const members = [...away, ...here];
  const differs = (readingOf(members)?.differs ?? []).filter((field) => !isName(field));
  const ownName = self.node.ownName === true;
  let calledElsewhere: string | null = null;
  if (!ownName) {
    const mine = self.node.text ?? '';
    // What the thing is called by the first other drawing, by shape id, that says something else
    // and does not keep its own words: the same answer on every read.
    const other = members.filter((member) => member !== self && !member.node.ownName && (member.node.text ?? '') !== mine).sort(byId)[0];
    if (other) calledElsewhere = other.node.text ?? '';
  }

  // A proposed drawing of a thing drawn as existing somewhere: the first such place, in the order above.
  let existingAt: string | null = null;
  if (self.node.proposed) {
    const standing = [...away, ...here].find((member) => member !== self && !member.node.proposed);
    if (standing) existingAt = places.find((place) => place.id === standing.node.id)?.where ?? null;
  }

  const key = [id, ownName ? 'own' : '', calledElsewhere ?? '\u0000', existingAt ?? '\u0000', differs.join(','), ...places.map((place) => `${place.id}@${pathKey(place.path)}:${place.where}`)].join('\u0001');
  return remembered(id, key, () => ({ places, differs, calledElsewhere, ownName, existingAt }));
}
