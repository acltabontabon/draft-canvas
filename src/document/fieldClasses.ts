/**
 * What every field of a shape, a connector and an attachment is: where it sits, how it looks, what
 * it says, or what it means. The one table of it. Shared by the agent's review rows
 * (`agent/proposal.ts`), Canvas Evolution's semantic diff and merge, the outage walk's memo and the
 * architecture model (`model/`), so "moved", "restyled", "renamed" and "means something else" are
 * the same answer everywhere.
 *
 * The tables are checked against the types: a field added to `DraftNode`, `DraftEdge` or
 * `Attachment` does not compile until it is given a class here.
 */

import type { Attachment, DraftEdge, DraftNode } from './types';

export type FieldClass =
  /** Where it is and how big: a move, a resize, a reroute. */
  | 'layout'
  /** What it is called or says. */
  | 'text'
  /** How it looks, with no change to what it means. */
  | 'style'
  /** Which boundary it sits in. */
  | 'grouping'
  /** What a connector joins, and what kind of relationship it is. */
  | 'relationship'
  /** A Junction's group, or a connector's travel to another room. */
  | 'navigation'
  /** Everything else that changes what the element means. */
  | 'property';

const NODE_FIELDS = {
  id: 'property',
  type: 'property',
  x: 'layout',
  y: 'layout',
  width: 'layout',
  height: 'layout',
  z: 'layout',
  parentId: 'grouping',
  text: 'text',
  description: 'text',
  technology: 'property',
  kindOrigin: 'property',
  textOrigin: 'property',
  accent: 'style',
  noteKind: 'property',
  language: 'text',
  code: 'text',
  serviceKind: 'property',
  replicas: 'property',
  databaseKind: 'property',
  queueKind: 'property',
  actorKind: 'property',
  actorFrame: 'style',
  componentKind: 'property',
  artifactKind: 'property',
  // Which kind of boundary a group is decides what its contents are: a `system` boundary makes
  // them internal to that system (`depth/c4.ts`). It was filed under style until 2.0.
  boundaryPreset: 'property',
  // What fails together is a statement about the architecture, whatever the Boundary looks like.
  failureDomain: 'property',
  // Drawn collapsed or open, with the size it opens to: how much of it is shown, never what is in it.
  folded: 'layout',
  attachments: 'property',
  evidence: 'property',
  deliveryRole: 'property',
  annotation: 'text',
  textRole: 'style',
  textAlign: 'style',
  textBold: 'style',
  textItalic: 'style',
  textFont: 'style',
  textBackground: 'style',
  inside: 'property',
  sequence: 'property',
  // A position lock says where a shape stays, never what it is.
  held: 'layout',
  link: 'navigation',
  // Which thing a shape is a drawing of, and whether its name is its own: both change what the
  // architecture model reads from it.
  same: 'property',
  ownName: 'property',
  // Whether the part exists or is proposed decides whether an analysis reads it at all.
  proposed: 'property',
  // What the person keeps as drawn against its source: which changes are offered, never what it is.
  kept: 'property',
  // Context a person wrote about the part: what it says, never what it is.
  owner: 'text',
  links: 'text',
  // Declared by a person and read by one: it changes what the drawing says of the part.
  classifications: 'property',
  // How a part stands among others like it: its role, its set, its place when one is lost, what
  // it keeps. An outage walk reads all of it, so a change to any is a change of meaning.
  standsAs: 'property',
  standsWith: 'property',
  succession: 'property',
  successionOrder: 'property',
  durability: 'property',
  recovery: 'text',
} as const satisfies Record<keyof DraftNode, FieldClass>;

const EDGE_FIELDS = {
  id: 'property',
  source: 'relationship',
  target: 'relationship',
  label: 'text',
  directed: 'relationship',
  // A connector's routing style (straight, orthogonal) changes its path, not what it joins.
  routing: 'layout',
  accent: 'style',
  details: 'text',
  semantic: 'relationship',
  compensationFor: 'relationship',
  compensationVisible: 'property',
  compensationName: 'property',
  compensationProtocol: 'property',
  compensationDescription: 'property',
  condition: 'text',
  cadence: 'relationship',
  response: 'text',
  hasResponse: 'relationship',
  kind: 'relationship',
  async: 'relationship',
  // Anchors say where on a shape a connector meets it, never which shape.
  sourceAnchor: 'layout',
  targetAnchor: 'layout',
  routeMode: 'layout',
  waypoints: 'layout',
  // Where the words sit along the line: never what the connector joins or means.
  captionAt: 'layout',
  portal: 'navigation',
  semanticsOrigin: 'property',
  attachments: 'property',
  evidence: 'property',
  // A person's reading of two references, kept with them: what the connector means is unchanged.
  confirmed: 'property',
  // A proposed relation is left out of what exists: what the connector means to an analysis changes.
  proposed: 'relationship',
  kept: 'property',
  deliveryAttempts: 'relationship',
  replicationMode: 'relationship',
  delivery: 'relationship',
} as const satisfies Record<keyof DraftEdge, FieldClass>;

const ATTACHMENT_FIELDS = {
  id: 'property',
  type: 'property',
  text: 'text',
  noteKind: 'property',
  language: 'text',
  code: 'text',
  accent: 'style',
  width: 'layout',
  height: 'layout',
} as const satisfies Record<keyof Attachment, FieldClass>;

/** A name means the same on a shape, a connector and an attachment, so one lookup serves all three. */
const FIELDS: Readonly<Record<string, FieldClass>> = { ...ATTACHMENT_FIELDS, ...EDGE_FIELDS, ...NODE_FIELDS };

export function classOfField(field: string): FieldClass {
  return Object.hasOwn(FIELDS, field) ? FIELDS[field]! : 'property';
}

/**
 * Pure geometry: a change to only these is a move, a resize or a reroute. `routing` is layout too,
 * but it is a choice of line style someone made, so a review still lists it.
 */
export const GEOMETRY_FIELDS: ReadonlySet<string> = new Set(['x', 'y', 'width', 'height', 'z', 'sourceAnchor', 'targetAnchor', 'routeMode', 'waypoints', 'captionAt']);

/**
 * What a shape says about the architecture: what it is, what it is called, what it is built with
 * and which boundary holds it. Everything an analysis of the diagram may read from a shape, and
 * nothing about where or how it is drawn. `inside` is the room a shape owns, read through
 * `depth/tree.ts`, never compared here. `same` and `ownName` say which thing a shape is a drawing
 * of and whether its name is the thing's, so a change to either changes what is read. `proposed`
 * decides whether the part is read as existing at all. How a part stands (`document/standing.ts`)
 * is read by the outage walk, whose memo compares these fields and nothing else: one left out here
 * is one the walk would go on reading as it was.
 */
export const ARCHITECTURE_NODE_FIELDS = [
  'type',
  'text',
  'parentId',
  'technology',
  'serviceKind',
  'databaseKind',
  'queueKind',
  'actorKind',
  'componentKind',
  'artifactKind',
  'boundaryPreset',
  'failureDomain',
  'deliveryRole',
  'replicas',
  'same',
  'ownName',
  'proposed',
  'standsAs',
  'standsWith',
  'succession',
  'successionOrder',
  'durability',
  'recovery',
] as const satisfies readonly (keyof DraftNode)[];

/** What a connector says about the architecture: what it joins and what kind of relationship it is. */
export const ARCHITECTURE_EDGE_FIELDS = [
  'source',
  'target',
  'directed',
  'semantic',
  'kind',
  'async',
  'condition',
  'cadence',
  'hasResponse',
  'deliveryAttempts',
  'replicationMode',
  'delivery',
  'compensationFor',
  'proposed',
] as const satisfies readonly (keyof DraftEdge)[];

/** Two versions of one shape that say the same about the architecture: only a move or a restyle apart. */
export function sameArchitecture(a: DraftNode, b: DraftNode): boolean {
  if (a === b) return true;
  for (const field of ARCHITECTURE_NODE_FIELDS) if (a[field] !== b[field]) return false;
  return true;
}
