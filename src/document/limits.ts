/**
 * Hard limits applied to *imported* documents. Anything arriving from a file is
 * untrusted: it may be malformed, hostile, or simply enormous. The importer
 * repairs rather than rejects wherever repair is unambiguous, and these are the
 * boundaries it repairs towards.
 */
export const LIMITS = {
  /** 24 MB of JSON. Well beyond any real diagram, small enough to parse safely. */
  maxFileBytes: 24 * 1024 * 1024,
  /** Across every room in the file, not per room — see `depth/tree.ts`'s `totals`. */
  maxNodes: 5000,
  maxEdges: 10000,
  /**
   * How many rooms deep a shape's inside may nest below the document itself. Three is the whole
   * of the abstraction ladder Draft Canvas has an opinion about (a system, what runs inside it,
   * what those are made of) plus one, and a bound is what keeps a hostile file from recursing
   * a validator or a renderer into the ground.
   */
  maxInsideDepth: 3,
  /**
   * Boundaries inside boundaries, in one room. Far past any real diagram; without it a chain of
   * thousands made every check of the grouping walk all of it for every shape — a collaborator's one
   * edit could make each later edit cost the owner most of a second.
   */
  maxGroupDepth: 32,
  maxTitleLength: 200,
  maxTextLength: 20_000,
  maxCodeLength: 200_000,
  maxLabelLength: 500,
  maxCompensationNameLength: 120,
  /** A C4 description is a sentence or two drawn inside the shape — not a place for a spec. */
  maxDescriptionLength: 280,
  /** "Spring Boot 3, Kotlin" — a line, not a stack listing. */
  maxTechnologyLength: 60,
  /** The most instances a Service can be drawn with (`DraftNode.replicas`). */
  maxReplicas: 99,
  /** A role or a failure scope ("standby", "availability zone"): a word or two drawn above a shape. */
  maxRoleLength: 24,
  /** A documented recovery objective ("RPO 5 min · RTO 1 h"): a line, quoted as written. */
  maxRecoveryLength: 120,
  /** Places in line to take over: nobody draws a tenth. */
  maxSuccessionOrder: 9,
  maxIdLength: 128,
  /** Stacking order is clamped to ±this: an unbounded `z` is only ever a way to overflow a sort. */
  maxZ: 10_000,
  /** Coordinates are clamped to keep the viewport maths well-conditioned. */
  maxCoordinate: 1_000_000,
  minNodeSize: 24,
  maxNodeSize: 20_000,
  maxSequenceNodeSize: 200_000,
  minZoom: 0.1,
  maxZoom: 4,
  maxAttachmentsPerNode: 12,
  /** Small on purpose — v1's toolbar and reveal card only ever create or show the first one. */
  maxAttachmentsPerEdge: 4,
  maxFlows: 50,
  maxStepsPerFlow: 200,
  /** Per step, per array (`extraNodeIds`, `extraEdgeIds`) — a "frame" step spotlighting more than this is not a walkthrough anymore. */
  maxExtraMembersPerStep: 40,
  maxFlowTitleLength: 100,
  /** What a presenter wants to remember to say at one step: a few sentences, four captions' worth.
   *  Speaker notes, not a script, and it travels with the file to every collaborator. */
  maxStepNoteLength: 2000,
  /** Shapes and Boundaries one step takes down together: a scenario, not an inventory. */
  maxStepDown: 8,
  /** A point can be raised for every connector of a busy diagram, and a meeting that raises more
   *  than this has stopped being a meeting. */
  maxOpenPoints: 200,
  /** Sources one diagram is connected to (`DraftDocument.sources`): a system's repositories, not a registry. */
  maxSources: 24,
  /** What a person calls a connected source: a repository's name, a line at most. */
  maxSourceNameLength: 80,
  /** A sentence or two of context — "Confirm sync vs async with the payments team" — not a spec. */
  maxOpenPointContextLength: 500,
  /** One point may be about this many shapes and connectors at once — a whole boundary's worth. */
  maxOpenPointTargets: 40,
  /** Replies on one open point: a discussion, not a ticket thread. The oldest are kept. */
  maxOpenPointReplies: 50,
  /** One reply: a few sentences, like the point itself. */
  maxOpenPointReplyLength: 500,
  /** The name a reply is signed with: a display name. */
  maxReplyByLength: 60,
  /** Who looks after a part ("Payments team"): a few words, not an org chart. */
  maxOwnerLength: 80,
  /** Classifications on one element: the few ways a diagram is read by, not a set of tags. */
  maxClassifications: 8,
  /** The name of a classification or of a value in one ("Compliance scope", "Pending assessment"). */
  maxClassificationLength: 40,
  /** Links on one shape: a runbook and a design note, not a bookmark list. */
  maxNodeLinks: 5,
  maxLinkUrlLength: 2048,
  maxLinkTitleLength: 80,
  /** Bend points on one connector — a hand-routed line needs a handful; more is a scribble. */
  maxWaypointsPerEdge: 32,
  /**
   * Handwritten strokes across the whole file. A review covered in notes is a few hundred; this is
   * room for a long workshop while keeping a file, and every collaborator's copy of it, small.
   */
  maxInkStrokes: 4000,
  /** Points in one stroke once simplified (`ink/capture.ts` thins a stroke before it is kept). */
  maxInkPoints: 2000,
  /** A stroke's nominal width, in room units: a hairline pen to a broad highlighter. */
  minInkSize: 0.5,
  maxInkSize: 120,
  maxConditionLength: 120,
  /** "daily 02:00 UTC" — a few words, not a schedule. */
  maxCadenceLength: 32,
  maxResponseLength: 120,
  /** One sequence. Past forty lifelines nobody can follow a message across the page. */
  maxSequenceParticipants: 40,
  /** Messages, notes and fragments in one sequence, at every depth. */
  maxSequenceItems: 600,
  /** Fragments inside fragments. Bounds the walk a hostile file can ask for. */
  maxSequenceDepth: 8,
  maxSequenceOperands: 12,
  maxSequenceGroups: 20,
  maxSequenceNameLength: 120,
  maxSequenceNoteLength: 1000,
} as const;

export const DEFAULTS = {
  nodeWidth: 176,
  nodeHeight: 68,
  codeWidth: 380,
  codeHeight: 180,
  noteWidth: 200,
  /** Two body lines with the tag-less padding (`noteLayout` in `nodes/describe.ts`): compact
   *  enough to read as a remark, with room for the second line before it starts growing. */
  noteHeight: 56,
  textWidth: 200,
  textHeight: 36,
  /** A Junction is a routing/convergence point, not a component — kept compact enough to read
   *  as punctuation in the diagram rather than a shape competing with Service/Data Store/Queue. */
  ellipseWidth: 36,
  ellipseHeight: 36,
  groupWidth: 420,
  groupHeight: 300,
  /** Sized to give Actor real presence as a first-class participant — big enough for a clearly
   *  readable glyph and label with proper breathing room, while staying narrower than Service so
   *  the family hierarchy (participant vs. internal component) still reads at a glance. */
  actorWidth: 120,
  actorHeight: 92,
  /** Narrower and taller than the generic node default — a cylinder that wide and short reads
   *  as a stretched database icon rather than a deliberate container shape. Sized so the drawn
   *  glyph (`dataStoreGeometry.ts`, whose unit box is the smaller 90x88) holds its own beside a
   *  Service: the mark itself is what a reader sees, and it is drawn at ~1.3x here so it fills
   *  over half the box's width, as a queue tube does, rather than floating in a wide frame. A
   *  store already saved at any other size is untouched — this is read only when a caller omits
   *  `width`/`height`. */
  dataStoreWidth: 120,
  dataStoreHeight: 114,
  /** The tube is a compact glyph anchored to the top, with its kind caption
   *  sitting snugly below it — sized to leave just enough margin below the
   *  caption for a top/bottom-anchored connector to meet the node without a
   *  visible gap. A queue starts with no name of its own (`defaultTextFor`),
   *  so this is the caption-only height. Narrower than the standard node
   *  width too, now that it's this short — the full 176px read as a
   *  stretched bar around a much smaller glyph. */
  queueWidth: 140,
  queueHeight: 48,
  /** The same box once a queue-family node has been given a name: the name and the kind caption
   *  stack under the tube (`nodes/describe.ts`'s `queue()` — tube 34, a 14px name line, a 2px gap,
   *  a 9px kind line, and the same bottom margin as the caption-only box). `createNode` uses it
   *  for a queue created with a name, and `updateNodeText` grows/shrinks between the two defaults
   *  as a name is typed or cleared — never touching a box the user has sized by hand. */
  queueNamedHeight: 72,
  /** ~13%/~18% smaller than Service's own default (`nodeWidth`/`nodeHeight`) — a deliberate visual
   *  hierarchy, not just a stylistic choice: a Component is meant to read at a glance as something
   *  contained within a larger boundary, never a peer of the deployable/runtime things around it.
   *  Only the *default* differs — an existing or manually resized Component is never touched (see
   *  `document/factory.ts`'s `createNode`, which reads this only when a caller omits `width`/
   *  `height` entirely). */
  // An Artifact is a small sheet with its name under it: the Data Store family's arrangement.
  artifactWidth: 120,
  artifactHeight: 104,
  componentWidth: 152,
  componentHeight: 56,
  /** An empty sequence: room for its title and the first participant. It is sized to what it holds
   *  from then on (`sequence/fit.ts`). */
  sequenceWidth: 320,
  sequenceHeight: 200,
} as const;
