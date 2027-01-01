import { distance } from './vocabulary';

/**
 * Names agents reach for that this API spells differently, by the field they mean. Recorded from
 * real runs: open points and notes sent with `target`/`elementId` and `text`, which a bare "unknown
 * field" left the agent to guess at for several retries. Only suggested where the field exists.
 */
const MEANT: Record<string, readonly string[]> = {
  about: ['target', 'targets', 'element', 'elements', 'elementid', 'elementids', 'node', 'nodeid', 'nodes', 'ids', 'on', 'for', 'attachto', 'subject', 'ref', 'refs'],
  context: ['text', 'note', 'body', 'description', 'detail', 'details', 'message', 'question', 'content'],
  text: ['content', 'body', 'message', 'note', 'description'],
  label: ['name', 'title', 'caption'],
  title: ['name', 'label'],
  caption: ['text', 'description', 'note', 'label'],
  spotlight: ['highlight', 'lights', 'elements'],
  highlight: ['spotlight', 'lights'],
  relationship: ['edge', 'connector', 'relation', 'rel'],
  from: ['source'],
  to: ['target'],
  classifications: ['tags', 'tag', 'labels', 'class', 'zone', 'securityzone', 'scope', 'compliancescope', 'sensitivity', 'datasensitivity', 'criticality', 'annotations'],
};

/**
 * The closest allowed field, by spelling or a known alias. A key in `realFields` is spelled
 * correctly — it is a field of some other kind of thing — so it is never taken for a misspelling:
 * `kind` on an element is a wrong field, not a typo of `link`.
 */
export function suggestedField(key: string, allowed: readonly string[], realFields?: ReadonlySet<string>): string | undefined {
  const lower = key.toLowerCase();
  // Edit distance cannot be less than the length difference. Skip impossible matches before
  // traversing a hostile field name: validation runs on the page, before the worker's time limit.
  const near =
    lower.length >= 4 && !realFields?.has(key)
      ? allowed.find((field) => field !== key && Math.abs(lower.length - field.length) <= 2 && distance(lower, field.toLowerCase()) <= 2)
      : undefined;
  return near ?? allowed.find((field) => MEANT[field]?.includes(lower));
}

/** The likely field name and, for small objects, every field this object takes. */
export function unknownFieldHint(key: string, allowed: readonly string[]): string {
  // Taken away, and said so: an agent on an older skill still sends it, and should not go looking
  // for another way to force a layout nobody could read.
  if (key === 'allowDegraded') return '; it was removed: a layout that is not readable is refused, and the refusal\'s details.recovery says what to change (most often, detail to move into an inside view)';
  const meant = suggestedField(key, allowed);
  const listed = allowed.length <= 12 ? ` (takes ${allowed.join(', ')})` : '';
  return meant ? `; use ${meant}${listed}` : listed;
}

/** Runtime field sets are also the keys of the published patch schema. */
export const ROOM_FIELDS = ['level', 'nodes', 'relationships', 'groups', 'flows', 'notes', 'sequences'] as const;
export const SET_FIELDS = {
  element: ['label', 'type', 'description', 'technology', 'replicas', 'link', 'color', 'group', 'evidence', 'place', 'proposed', 'owner', 'links', 'classifications', 'standsAs', 'standsWith', 'succession', 'successionOrder', 'durability', 'recovery'],
  group: ['label', 'kind', 'technology', 'replicas', 'failureDomain', 'classifications', 'collapsed', 'group', 'color', 'place'],
  // The three free cards a note can be — a note, a code snippet, a label — and an attachment, which
  // is any of them folded onto a host. `attach` turns one into the other, keeping its id.
  note: ['label', 'text', 'kind', 'about', 'near', 'group', 'color', 'attach', 'place'],
  code: ['code', 'language', 'kind', 'about', 'near', 'group', 'color', 'attach', 'place'],
  label: ['label', 'text', 'kind', 'style', 'about', 'near', 'group', 'color', 'attach', 'place'],
  relationship: ['label', 'semantic', 'kind', 'directed', 'async', 'condition', 'color', 'lineStyle', 'response', 'deliveryAttempts', 'from', 'to', 'compensationFor', 'compensationVisible', 'compensationName', 'compensationProtocol', 'compensationDescription', 'evidence', 'route', 'proposed', 'replicationMode', 'delivery'],
  flow: ['title', 'color', 'steps', 'variantOf', 'buildUp'],
  // A sequence is replaced whole by new text; `links` alone re-links the participants it has.
  sequence: ['title', 'mermaid', 'links', 'place'],
  attachment: ['label', 'text', 'kind', 'code', 'language', 'about', 'attach'],
  openPoint: ['kind', 'context', 'resolved', 'resolution', 'about', 'reply'],
} as const;
/** What each object of a create request (and of an `add` op) may carry. The skill's checker
 *  (`skills/draft-canvas/scripts/check_diagram.py`) restates these; `tests/agent-skill.test.ts` keeps it so. */
export const CREATE_FIELDS = {
  request: ['requestId', 'title', 'project', 'starter', ...ROOM_FIELDS, 'layout', 'open', 'picture', 'allowDuplicateTitle', 'fallbackType'],
  group: ['id', 'label', 'kind', 'technology', 'replicas', 'failureDomain', 'classifications', 'parent', 'color'],
  element: ['id', 'type', 'label', 'description', 'technology', 'replicas', 'link', 'group', 'color', 'attachments', 'inside', 'evidence', 'place', 'proposed', 'owner', 'links', 'classifications', 'standsAs', 'standsWith', 'succession', 'successionOrder', 'durability', 'recovery'],
  relationship: ['id', 'from', 'to', 'label', 'semantic', 'kind', 'directed', 'async', 'condition', 'color', 'lineStyle', 'response', 'deliveryAttempts', 'compensationFor', 'compensationVisible', 'compensationName', 'compensationProtocol', 'compensationDescription', 'attachments', 'evidence', 'route', 'proposed', 'replicationMode', 'delivery'],
  flow: ['id', 'title', 'color', 'variantOf', 'buildUp', 'steps'],
  note: ['id', 'text', 'kind', 'code', 'language', 'about', 'near', 'attach', 'style', 'color'],
  sequence: ['id', 'title', 'mermaid', 'links'],
} as const;
export const OP_FIELDS: Record<string, readonly string[]> = {
  add: ['op', ...ROOM_FIELDS, 'openPoints'],
  update: ['op', 'id', 'set'],
  remove: ['op', 'ids', 'cascade'],
  setLevel: ['op', 'level'],
  arrange: ['op', 'scope', 'connectors', 'move', 'direction', 'spacing', 'primaryFlow'],
  moveInside: ['op', 'owner', 'ids'],
  moveOutside: ['op', 'ids'],
  // A replica, a standby or a peer of what is named, composed by the editor's own planner (`resilience/plan.ts`).
  standIn: ['op', 'for', 'as', 'id', 'in', 'takesOver', 'replication', 'pathsFrom'],
};
