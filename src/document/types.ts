/**
 * The Draft Canvas document model.
 *
 * This module is deliberately free of React and of any canvas library. It is the
 * stable, serializable representation that `.draftcanvas` files contain and that
 * IndexedDB stores. Rendering libraries are adapted *to* this model, never the
 * other way around, so that upgrading the canvas engine cannot break user files.
 */
import type { DocumentStyle } from './style';

export const DRAFT_FORMAT = 'draft-canvas' as const;

/** An aspect of a shape kept as drawn against its source (`DraftNode.kept`, `document/intent.ts`). */
export type NodeKept = 'kind' | 'name' | 'presence' | 'technology';
/** An aspect of a connector kept as drawn against its source (`DraftEdge.kept`). */
export type EdgeKept = 'meaning' | 'presence';

/** Bump when the on-disk shape changes, and add a migration in `migrate.ts`. */
export const CURRENT_VERSION = 45;

export type DraftFormat = typeof DRAFT_FORMAT;

/**
 * The node vocabulary is intentionally small. Developer presets (service,
 * database, queue, actor) are distinct types rather than styled cards because
 * they carry recognisable silhouettes, but they share one renderer and one set
 * of behaviours.
 */
export const NODE_TYPES = [
  'ellipse',
  'text',
  'note',
  'code',
  'group',
  'service',
  'database',
  'queue',
  'actor',
  'component',
  'sequence',
  'artifact',
] as const;

export type DraftNodeType = (typeof NODE_TYPES)[number];

/**
 * The shapes that stand for a piece of architecture, and so may carry a C4 `description` and
 * `technology` (an Artifact's technology is its format or where it is kept: YAML, PEM, Vault). A note, a label, a code card, a Junction or a Boundary is annotation or structure,
 * not an element with a responsibility of its own.
 */
export const C4_TEXT_TYPES = ['service', 'database', 'queue', 'actor', 'component', 'artifact'] as const satisfies readonly DraftNodeType[];

export const NOTE_KINDS = ['note', 'question', 'warning', 'decision'] as const;
export type NoteKind = (typeof NOTE_KINDS)[number];

/**
 * A Text node's semantic hierarchy — "this is a Heading," not "21px semibold." The renderer
 * (`nodes/describe.ts`) owns what each role actually looks like; the document only ever stores
 * intent. `'label'` is the same quiet, chip-less treatment `annotation` has always meant — see
 * `DraftNode.textRole`'s own doc comment for how the two reconcile.
 */
export const TEXT_ROLES = ['body', 'label', 'heading', 'title', 'technical'] as const;
export type TextRole = (typeof TEXT_ROLES)[number];

export const TEXT_ALIGNS = ['left', 'center', 'right'] as const;
export type TextAlign = (typeof TEXT_ALIGNS)[number];

/** A Text element's typeface. All system fonts — see `render/text/fonts.ts`. */
export const TEXT_FONTS = ['sans', 'serif', 'mono', 'hand'] as const;
export type TextFont = (typeof TEXT_FONTS)[number];

/**
 * What sits behind a Text element's words, in its colour: a `card` (a soft callout box), a `marker`
 * (a highlighter stroke behind each line) or a `banner` (a solid block with the words knocked out).
 */
export const TEXT_BACKGROUNDS = ['card', 'marker', 'banner'] as const;
export type TextBackground = (typeof TEXT_BACKGROUNDS)[number];

export const CODE_LANGUAGES = [
  'plaintext',
  'java',
  'javascript',
  'typescript',
  'json',
  'yaml',
  'xml',
  'sql',
  'bash',
  'http',
  'log',
  'diff',
] as const;
export type CodeLanguage = (typeof CODE_LANGUAGES)[number];

/** Restrained, semantic accents. Not a colour picker. */
export const ACCENTS = ['neutral', 'teal', 'blue', 'violet', 'amber', 'rose', 'green'] as const;
export type Accent = (typeof ACCENTS)[number];

export const EDGE_ROUTINGS = ['smoothstep', 'bezier', 'straight'] as const;
export type EdgeRouting = (typeof EDGE_ROUTINGS)[number];

/**
 * How much freedom the router has over a connector's path. Deliberately not a
 * full mode enum: "smart" is the absence of a value, so every edge ever
 * written — including every file saved before this field existed — is already
 * in the automatic mode, and only a user who explicitly took control leaves a
 * trace. See `DraftEdge.routeMode`.
 */
export const ROUTE_MODES = ['direct'] as const;
export type RouteMode = (typeof ROUTE_MODES)[number];

/**
 * The four logical connection edges a node exposes. Lives here, not in
 * `edges/routing.ts`, because it is now part of the serializable schema (see
 * `EdgeAnchor`) — `routing.ts` imports it, not the other way around.
 */
export const SIDES = ['top', 'right', 'bottom', 'left'] as const;
export type Side = (typeof SIDES)[number];

/**
 * Where a connector attaches to a node's boundary: which side, and how far
 * along it. `offset` is a fraction (0..1) of the side's length rather than a
 * pixel value so it survives a resize without drifting off the edge; `0.5` —
 * the side's midpoint — is what every connector used before anchors existed,
 * so it is the default whenever an anchor is absent. Reading direction sets
 * the convention: `0` is the left corner of `top`/`bottom`, and the top
 * corner of `left`/`right`.
 */
export interface EdgeAnchor {
  side: Side;
  offset: number;
  /** When present, the offset runs down this sequence participant's lifeline. */
  participantId?: string;
}

export const GRID_MODES = ['dots', 'lines', 'none'] as const;
export type GridMode = (typeof GRID_MODES)[number];

/** Sub-kinds of the developer presets. Purely a labelling convenience — the
 *  base type's silhouette and accent always dominate; see `nodes/describe.ts`. */
export const SERVICE_KINDS = [
  'generic',
  'api',
  'worker',
  'external',
  'scheduler',
  'gateway',
  'load-balancer',
  'proxy',
  /** Stands between services and their database, and holds fewer connections to it than it is given:
   *  a connection pooler, or anything else a database is reached through. */
  'database-proxy',
  /** Stands in the path and lets some of what arrives through. A web application firewall too. */
  'firewall',
  /** Runs once for each thing that sets it off, with no server of its own to point at. */
  'function',
  /** A machine, real or virtual, when the machine is what the diagram is about. */
  'server',
  /** Runs in a person's browser, and on a person's phone: used by them, not called. */
  'web-app',
  'mobile-app',
  /** The network between one side and the other, drawn as the cloud everybody draws it as. */
  'internet',
] as const;
export type ServiceKind = (typeof SERVICE_KINDS)[number];

export const DATABASE_KINDS = [
  'generic',
  'sql',
  'nosql',
  'cache',
  'file-system',
  'object-storage',
  'search-index',
  /** A logical table/collection *inside* a database — the Transactional Outbox's outbox row, a
   *  read model's projection table, a CDC source. Drawn as a flat table card, never a cylinder, so
   *  two tables in one boundary read as one database, not two. Folds to `database`. */
  'table',
] as const;
export type DatabaseKind = (typeof DATABASE_KINDS)[number];

export const QUEUE_KINDS = ['queue', 'topic', 'stream'] as const;
export type QueueKind = (typeof QUEUE_KINDS)[number];

/**
 * A node's role in a generated reliability topology — orthogonal to `QueueKind`'s "which
 * messaging paradigm" dimension. Purely descriptive, never a reference to another node (contrast
 * with a hypothetical `deadLetterDestination` pointer): the *relationship* to whichever queue
 * generated this one lives entirely on the connecting edge (`DraftEdge.semantic ===
 * 'deadLetters'`), so this field can never dangle or need cycle-repair. Set only by the "Add DLQ"
 * command (`store/editorStore.ts`'s `addDeadLetterQueue`) — deliberately excluded from
 * `ElementInspectorPopover`'s manual queue-kind picker, since it's a generated role, not a
 * user-chosen paradigm. One member today; the name stays generic for a future role (e.g. a retry
 * buffer) without redesign.
 */
export const DELIVERY_ROLES = ['dead-letter'] as const;
export type DeliveryRole = (typeof DELIVERY_ROLES)[number];

/** An Actor is any external participant interacting with the system being modelled — not
 *  human-only. `group` and `thirdParty` are both still people, not systems: a `group` is several
 *  of them acting together (a team, a user segment), and `thirdParty` is one person or org outside
 *  this system's own ownership (a vendor, a partner) — distinct from `system`, which is a machine.
 *  `agent` is a machine too, but one that decides what to do next on someone's behalf (an AI
 *  assistant, an autonomous agent, a chatbot) rather than following a fixed integration. */
export const ACTOR_KINDS = ['human', 'system', 'device', 'group', 'thirdParty', 'agent'] as const;
export type ActorKind = (typeof ACTOR_KINDS)[number];

export const ACTOR_FRAMES = ['borderless', 'framed'] as const;
export type ActorFrame = (typeof ACTOR_FRAMES)[number];

/**
 * A logical architectural building block that lives *inside* a larger deployment or boundary —
 * the deliberate counterpart to `Service`, which is Draft Canvas's deployable/runtime role.
 * Component carries none of Service's implications: no independent deployment, no network
 * boundary, no process boundary. "Use Cases," "a persistence adapter," an internal domain
 * module — a Component, never a Service, however service-like its name sounds.
 *
 * Kept deliberately small: `generic` (unspecified — no caption, same convention as every other
 * kind's default), `module` (an internal subdivision — the Modular Monolith starter's own
 * Capability A/B/C are exactly this: named, sized modules living inside one deployment
 * boundary, never independently deployable), `adapter` (a ports-and-adapters translation layer —
 * Hexagonal's own use case, and also the Modular Monolith starter's inbound API), and `port` (a
 * *contract* — an interface the thing that owns it defines and something else implements or
 * calls: Hexagonal's inbound/outbound ports, a plugin boundary, a module's published interface).
 * Port is the one kind that is categorically not "a Component with a role": it isn't a thing that
 * does work, it's the shape of an agreement, and it takes part in different relationships than any
 * other kind (it is only ever called/used, and implemented — see `connectorSemantics.ts`'s `port`
 * category). Anything narrower than these four — "Repository," "Controller," "Use Case" — is a
 * *label* a user types onto a `generic` (or `adapter`) Component, never a fifth kind.
 */
export const COMPONENT_KINDS = ['generic', 'module', 'adapter', 'port'] as const;
export type ComponentKind = (typeof COMPONENT_KINDS)[number];

/**
 * An Artifact is a thing that is *read, mounted, issued or shipped* rather than a thing that runs
 * or a place data lives: a file, the configuration a service starts with, a secret or key it is
 * handed, the certificate it presents. It is the one architecture shape that does no work and
 * holds no one else's data, which is why it is none of Service, Data Store or Component: a config
 * file is not a small database, and a certificate is not a module.
 *
 * Eight kinds, each a different relationship to what uses it: a `file` is read or written, a
 * `config` is read (and watched for change), a `secret` is read by what it unlocks and never
 * shown, a `certificate` is presented and trusted. A `package` is built once and shipped into
 * everything that depends on it (a library, an SDK, a container image), which is the coupling a
 * drawing of services alone hides: one change to it is a deploy of each of them. A `schema` is
 * agreed rather than read: one side defines it and the others conform to it (an OpenAPI
 * description, a protobuf file, an event's shape). A `policy` grants or denies: it governs what it
 * is attached to and is enforced by something else (an IAM role, an RBAC rule, a network policy).
 * A `model` is trained by one thing and loaded and run by another (a classifier, an embedding
 * model, the weights of a language model): what it is was decided by data, not written, which is
 * why it is neither a package nor a config. A model somebody else hosts and you call is an
 * External System, and one that acts on its own an AI Agent; this is the file that gets loaded.
 * Anything narrower ("Dockerfile", ".env", "JWT signing key", "TLS cert", "npm package") is a name
 * typed onto one of the eight, and what the shape picker's search finds them by
 * (`lib/conceptPresets.ts`).
 */
export const ARTIFACT_KINDS = ['file', 'config', 'secret', 'certificate', 'package', 'schema', 'policy', 'model'] as const;
export type ArtifactKind = (typeof ARTIFACT_KINDS)[number];

/**
 * What a `group` boundary is a boundary of. A kind changes its outline, header and marker, never
 * the node's own `text`, and says what an arrow that ends at it is likely to mean
 * (`connectorSemantics.ts`). A subnet is `public-subnet` or `private-subnet` only where somebody
 * said which; `subnet` says nothing about it. A `cluster` may name its product (`technology`) and
 * how many members it has (`replicas`): see `boundaryKinds.ts`.
 */
export const BOUNDARY_PRESETS = ['boundary', 'system', 'domain', 'network', 'zone', 'subnet', 'public-subnet', 'private-subnet', 'cluster', 'deployment', 'group'] as const;
export type BoundaryPreset = (typeof BOUNDARY_PRESETS)[number];

/** Optional convenience defaults for a connection's label. Never mandatory,
 *  and never changes an edge's `accent` — see `document/edgeSemantics.ts`. */
export const EDGE_SEMANTICS = [
  'http',
  'grpc',
  'event',
  'command',
  'query',
  'reads',
  'writes',
  /** Both directions of data access on one connector — a service and the store it owns. One
   *  relationship rather than two arrows, because the picture is "this service's database", not
   *  two separate flows; where only one direction is true, `reads` or `writes` says so. */
  'readsWrites',
  'publishes',
  'consumes',
  'calls',
  'dependsOn',
  'uses',
  'fansOut',
  'deliversTo',
  'ingests',
  'replicates',
  'cdc',
  'syncs',
  'deadLetters',
  'invalidates',
  'watches',
  'searches',
  'indexes',
  'routes',
  'triggers',
  'implementedBy',
  /** The same realization read from the implementer's end: an adapter (or a whole service)
   *  implementing a port it does not own. Drawn from the implementer *to* the port, which is the
   *  way the source dependency actually points — the arrow Hexagonal's dependency rule is about —
   *  where `implementedBy` keeps the runtime reading (port, then what sits behind it). One
   *  relationship, two directions to draw it from, like `reads`/"read by". */
  'implements',
  /** A compensating action: a new local transaction that semantically undoes an earlier one
   *  (a saga's "release payment" after "reserve payment"). A command in every other respect —
   *  offered where `command` is, never a rollback of anything. */
  'compensates',
  /** Cleaning, normalising, validating, enriching, or aggregating data into a more refined form —
   *  the move a data-pipeline layer (raw → refined → curated) makes, distinct from a plain copy
   *  (`ingests`/`replicates`/`syncs`), which says nothing about the shape of the data changing. */
  'transforms',
  /** One participant putting a question or a request to another and waiting on the answer — a
   *  person asking a support team, a user prompting an AI agent, an agent asking a person to
   *  approve a step. The conversational counterpart of `calls`, between participants rather than
   *  software. */
  'asks',
  /** Handing a task over to be done by someone or something else, who then owns it — a person
   *  delegating to an AI agent, an orchestrating agent to a sub-agent. */
  'delegates',
  /** Passing a case up to a person when an automated participant can't or shouldn't finish it —
   *  a support bot handing a conversation to a human agent. */
  'escalates',
  /** Telling a participant something happened, without asking anything back — an email, a push
   *  notification, an alert. */
  'notifies',
  /** Traffic crossing into a Boundary (a VPC, a subnet, a compute cluster), where the diagram stops
   *  at its edge: it says nothing about which part inside receives it. */
  'enters',
  /** The same the other way: traffic going out from a Boundary, whatever inside it sent it. */
  'leaves',
] as const;
export type EdgeSemantic = (typeof EDGE_SEMANTICS)[number];

/**
 * A connector's flow behaviour — a lightweight, developer-facing vocabulary,
 * not UML/BPMN notation. Independent of `semantic` (what the connection
 * carries, a label convenience) and `async` (the solid/dashed line — `kind:
 * 'async'` defaults it to `true` the way a semantic defaults a label, but
 * never forces it, and either can still be changed on its own afterward).
 * `'event'` exists in both this list and `EDGE_SEMANTICS` — coincidence, not
 * a shared field; a connector can be `semantic: 'event'` and `kind: 'retry'`
 * at once.
 */
export const CONNECTOR_KINDS = [
  'sync',
  'async',
  'event',
  'callback',
  'conditional',
  'retry',
  'failure',
  'fallback',
  /**
   * A path held in reserve: it carries nothing while its caller's usual route works, and is drawn
   * to take that work when the usual target is lost. Not `fallback`, which is a lesser answer from
   * somewhere else, and not `conditional`, which is a live route some requests take.
   */
  'failover',
] as const;
export type ConnectorKind = (typeof CONNECTOR_KINDS)[number];

/**
 * A set member's place when one of the set is lost: `holds` the work others would take over,
 * `candidate` may take it over, `never` does not (a read-only or reporting copy). Stated by a
 * person, never worked out from a role word or from what is missing: absent means nobody said.
 */
export const SUCCESSIONS = ['holds', 'candidate', 'never'] as const;
export type Succession = (typeof SUCCESSIONS)[number];

/** What a store or a queue keeps of what it had accepted when it goes down. Absent: nobody said. */
export const DURABILITIES = ['durable', 'ephemeral'] as const;
export type Durability = (typeof DURABILITIES)[number];

/** Whether a write waits for its copy. Absent on a replication connector means nobody said. */
export const REPLICATION_MODES = ['sync', 'async'] as const;
export type ReplicationMode = (typeof REPLICATION_MODES)[number];

/** What one hand-off of a message promises, and nothing about what is done with it afterwards. */
export const DELIVERY_GUARANTEES = ['at-most-once', 'at-least-once', 'exactly-once'] as const;
export type DeliveryGuarantee = (typeof DELIVERY_GUARANTEES)[number];

/**
 * The words the editor offers for a role (`DraftNode.standsAs`). A convenience for the picker and
 * a spelling to settle on, nothing more: any other text is a role too, and no behaviour follows
 * from a word. The last two are legacy terms, accepted where a diagram already uses them.
 */
export const ROLE_WORDS = [
  'primary',
  'secondary',
  'replica',
  'writer',
  'reader',
  'leader',
  'follower',
  'active',
  'passive',
  'standby',
  'master',
  'slave',
] as const;
export type RoleWord = (typeof ROLE_WORDS)[number];

/** The scopes the editor offers for `DraftNode.failureDomain`; any other text is a scope too. */
export const FAILURE_DOMAIN_WORDS = ['zone', 'region', 'datacenter', 'site', 'rack', 'host', 'cluster'] as const;
export type FailureDomainWord = (typeof FAILURE_DOMAIN_WORDS)[number];

/** Node types that can be folded into another node as an attachment. */
export const ATTACHABLE_TYPES = ['code', 'note', 'text'] as const;
export type AttachableType = (typeof ATTACHABLE_TYPES)[number];

/**
 * Supporting detail folded into a host node rather than left as an independent
 * canvas element. Deliberately a small, closed subset of `DraftNode`'s own
 * fields — an attachment is "the content of a Code/Note node, minus the
 * fields that only make sense for something living on the canvas" (position,
 * z-order, parentage). See `docs/reference/architecture.md` for why this is an embedded
 * array on the host rather than a second kind of graph node.
 */
export interface Attachment {
  id: string;
  type: AttachableType;
  text?: string;
  noteKind?: NoteKind;
  language?: CodeLanguage;
  code?: string;
  accent?: Accent;
  /** Preserved from the source node so detaching restores its size, not a default. */
  width?: number;
  height?: number;
}

/**
 * How zoomed-out a view is, in the only sense architecture has a zoom: a system in its world, the
 * things that run inside that system, or the parts one of those is made of. The C4 model's three
 * useful levels, named for what they show rather than for the model — Draft Canvas never requires
 * one, and a canvas without one behaves exactly as it always has.
 *
 * `'none'` is an explicit "this room is just a drawing", which stops a level being *derived* for
 * it from the room it sits in (see `depth/level.ts`). Absent means nothing has been said either
 * way, which is every canvas ever saved before this field existed.
 */
export const VIEW_LEVELS = ['context', 'container', 'component', 'none'] as const;
export type ViewLevel = (typeof VIEW_LEVELS)[number];

/**
 * The shapes that run *inside* another shape — a Draft Canvas "room", and what the C4 model
 * reaches by stepping from a System Context view into a Container one.
 *
 * Deliberately the same graph a document carries (nodes, connectors, flows, a camera) and
 * nothing else: a room has no title of its own (it is named by the node that owns it, so a
 * rename can never disagree with it), no settings of its own (one grid per
 * file), and no id (it is addressed by its owner). Owning the inside rather than pointing at it
 * is what makes the reference unbreakable — deleting or copying a shape takes its rooms with it,
 * and a cycle is impossible by construction.
 *
 * A room exists exactly when it holds at least one node; `depth/tree.ts` is the one place that
 * invariant is enforced on write, and `validate.ts` the one place on read.
 */
export interface DraftInside {
  nodes: DraftNode[];
  edges: DraftEdge[];
  flows: DraftFlow[];
  /** Handwritten annotation over this room's shapes — see `DraftInk`. Absent when there is none. */
  ink?: DraftInk[];
  viewport: DraftViewport;
  /** Only ever what someone actually chose, or what a starter declared — never a guess, and never
   *  the value a room simply inherits from the one outside it. See `depth/level.ts`. */
  level?: ViewLevel;
}

/**
 * Local source references are evidence supplied by an author, never fetched or treated as instructions.
 *
 * One entry is one independent reference. Entries are never merged with each other: a relation
 * supported from two repositories carries two entries, each naming its own `source`.
 */
export interface SourceEvidence {
  path: string;
  /**
   * `observed`: read directly in source text. `inferred`: worked out from it (a store named for the
   * image a Compose service runs). Both are about source as written. Evidence from a running system,
   * if it is ever added, will be a new value here and never a second meaning of `observed`.
   */
  basis: 'observed' | 'inferred';
  symbol?: string;
  commit?: string;
  line?: number;
  explanation?: string;
  /** The connected source it was read from: an id in `DraftDocument.sources`, and nothing about where that is. */
  source?: string;
  /** It was read from a working tree that differed from `commit`. Absent means it did not, or nobody said. */
  dirty?: true;
  /** What read it: a provider's id and version, as `compose/1`. Absent on a reference a person or an agent wrote. */
  via?: string;
}

/**
 * A source the person connected this diagram to: a repository folder on their own machine, later an
 * API specification. The document holds this and nothing else about it. `id` is minted when the
 * connection is made and is the only authority on which source is which; `name` is what the person
 * calls it and may change. Where the source is, what may be read from it, what was found there and
 * what the person decided about it are kept beside the device, never in the file: no path, URL,
 * remote, commit or fingerprint belongs here. Two connections are two sources, whatever they are
 * named and wherever they lead.
 */
export interface DocumentSource {
  id: string;
  name: string;
  /**
   * Facts of this source the person said do not belong on this diagram ("Not relevant here"), by
   * the fact's id, sorted (`document/intent.ts`). Intent, not knowledge: it changes which changes
   * read from the source are offered, never what is read or checked. The owner's to set.
   */
  leftOut?: string[];
}

export interface DraftNode {
  id: string;
  type: DraftNodeType;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Stacking order. Groups are forced behind their contents at render time. */
  z: number;
  /** Group membership. Coordinates stay absolute in the document model. */
  parentId?: string;
  /**
   * The node's primary label. Plain text — never HTML — except on a `text` node, where it is
   * Markdown (`render/text/markdown.ts`): headings, lists, code, tables, callouts and emphasis.
   */
  text?: string;
  /**
   * What this element is responsible for, in a sentence — the C4 "description" line, drawn small
   * under the name. Architecture shapes only (`C4_TEXT_TYPES`); plain text, never HTML.
   */
  description?: string;
  /**
   * What it is built with ("Spring Boot", "PostgreSQL 16") — displayed as a recognized technology
   * logo or a generic technology mark. The full value is retained for details and for reads.
   * Architecture shapes only (`C4_TEXT_TYPES`). Setting a known product can set the kind as well —
   * Redis makes a Data Store a cache, Kafka a Queue a stream (`technologyKind.ts`) — but only a kind
   * still at its default or one an earlier technology set (`kindOrigin`); a picked kind stays.
   * On a Boundary it is the product the Boundary is ("Amazon MSK" on a cluster), drawn in its header.
   */
  technology?: string;
  /**
   * `'technology'`: the kind (`serviceKind`/`databaseKind`/`queueKind`) was set by `technology`
   * rather than picked, so a later technology may change it again. `'inferred'`: a suggestion chose
   * it from what the view around it already uses (two of three Data Stores here are SQL) — a
   * convention, never a fact anyone checked — so a technology set later may still change it.
   * Picking a kind clears either. Absent: picked, or the default.
   */
  kindOrigin?: 'technology' | 'inferred';
  /**
   * Whether `text` is a system-managed placeholder or a name the user chose — the same
   * "may this be silently recomputed?" question `DraftEdge.semanticsOrigin` answers for an edge's
   * `semantic`, applied to a node's label instead. `'auto'`: `createNode` set `text` from a type/kind
   * default because the caller didn't supply one — `service` nodes' `updateNodeById` handler may
   * still overwrite it to follow a later `serviceKind` change (see `store/editorStore.ts`).
   * `'explicit'`: the user typed something (`updateNodeText`) or a caller passed `text` on purpose —
   * permanent from that point on, even if the typed value happens to match a default. Absent (every
   * node saved before this field existed): treated as `'explicit'` — a name Draft Canvas can't prove
   * was auto-generated is never safe to silently rewrite.
   */
  textOrigin?: 'auto' | 'explicit';
  accent?: Accent;
  /** `note` nodes only. */
  noteKind?: NoteKind;
  /** `code` nodes only. */
  language?: CodeLanguage;
  code?: string;
  /** `service` nodes only. */
  serviceKind?: ServiceKind;
  /**
   * `service` nodes, and a `cluster` Boundary, whose header says how many brokers or nodes it has.
   * How many instances of it run — 2 to `LIMITS.maxReplicas`, drawn on a Service as a
   * stack with a small ×N. Absent is one, or on a cluster not said. Read by an outage walk: a
   * Service with several loses one instance before it loses them all.
   */
  replicas?: number;
  /** `database` nodes only. */
  databaseKind?: DatabaseKind;
  /** `queue` nodes only. */
  queueKind?: QueueKind;
  /** `actor` nodes only. */
  actorKind?: ActorKind;
  /** Actor appearance only. Absent keeps the frame used by older saved diagrams. */
  actorFrame?: ActorFrame;
  /** `component` nodes only. */
  componentKind?: ComponentKind;
  /** `artifact` nodes only. */
  artifactKind?: ArtifactKind;
  /** `group` nodes only. */
  boundaryPreset?: BoundaryPreset;
  /**
   * `group` nodes only. What fails together: everything inside this Boundary shares one failure
   * scope of this sort (`zone`, `region`, `rack`, or a person's own word). A statement about the
   * architecture, apart from how the Boundary looks (`boundaryPreset`) and what it is called, and
   * never assumed: a Boundary without it groups shapes and says nothing about how they fail.
   * Nested Boundaries nest their scopes. Read by an outage walk and by placement, never by routing
   * or layout.
   */
  failureDomain?: string;
  /**
   * `group` nodes only. This Boundary is drawn collapsed: a card with its name and what it holds, and
   * this is the size it opens back to. `width` and `height` are then the card's own, so what is routed,
   * dragged, aligned or exported meets the card like any other shape. How the diagram is drawn, never
   * what it says: everything inside keeps its place (carried along when the card moves), its connectors,
   * its steps and its meaning (`document/folding.ts`). Absent means open.
   */
  folded?: { width: number; height: number };
  /** Supporting detail collapsed into this node. Any node type may host one. */
  attachments?: Attachment[];
  evidence?: SourceEvidence[];
  /** `queue` nodes only — see `DeliveryRole`. */
  deliveryRole?: DeliveryRole;
  /**
   * `text` nodes only. A quieter rendering for a Label used as a small architectural aside (e.g.
   * naming the crossing point of a boundary) rather than genuine content someone is meant to read
   * at normal weight — smaller, muted text, still zero-semantics, still no box. Absent/`false` is
   * the Label primitive's one existing look, unchanged; this never affects any other node type.
   * Superseded by `textRole` going forward (see below) but kept exactly as-is: every starter in
   * the starters gallery's files (exported from the old catalog) still set this, not `textRole`, and must keep rendering unchanged.
   */
  annotation?: boolean;
  /**
   * `text` nodes only. The semantic hierarchy a Text element communicates — see `TextRole`. Absent
   * falls back to `annotation ? 'label' : 'body'` (`nodes/describe.ts`'s `effectiveTextRole`), so
   * every node saved before this field existed, `annotation` included, renders exactly as it did.
   * An explicit `textRole` always wins over a legacy `annotation` flag if a node somehow has both.
   */
  textRole?: TextRole;
  /** `text` nodes only. Absent is `'left'`, today's one existing alignment. */
  textAlign?: TextAlign;
  /** `text` nodes only. Independent of `textRole` — combines with any role, including `technical`. */
  textBold?: boolean;
  /** `text` nodes only. See `textBold`. */
  textItalic?: boolean;
  /** `text` nodes only. Absent is the role's own face (sans, or mono for `technical`). */
  textFont?: TextFont;
  /** `text` nodes only. Absent is the words alone on the canvas. */
  textBackground?: TextBackground;
  /**
   * The architecture that runs inside this shape — see `DraftInside`. Absent on all but the few
   * shapes someone has actually looked inside, which is every shape in every file written before
   * this field existed. Offered on Service and (non-port) Component, but never removed from a
   * node whose kind changed afterwards: content must not become unreachable because a Service
   * was retyped.
   */
  inside?: DraftInside;
  /** `sequence` nodes only — what the sequence says. See `DraftSequence`. */
  sequence?: DraftSequence;
  /**
   * Position locked: this shape stays exactly where, and as big as, the person left it. A drag, a
   * resize, a nudge, Align, Arrange, Tidy up, a rename that would have grown it, a collaborator's
   * move and an agent's all leave it be and work around it (`document/held.ts`). Everything else
   * about it stays open: its words, its kind, its connectors, its style. A lock is this drawing's
   * alone: another drawing of the same part is not locked by it, and a copy starts free. A locked
   * boundary keeps its frame; what is inside moves freely unless locked too. A sequence keeps its
   * place and still grows to hold what it says. Absent means free.
   *
   * Never drawn in an export and never read as architecture: it is a note to the editor, not part
   * of the diagram. Named `held` since it only held a shape through Arrange and Tidy up.
   */
  held?: boolean;
  /**
   * `ellipse` (Junction) only. The logical group this Junction belongs to: every Junction in the
   * file carrying the same value is the same continuation point drawn in another place ("continues
   * at A"), and the editor travels between them (`src/junctions/`). An opaque id, never the label:
   * two groups may both read "A" and stay apart, and renaming one changes no membership. The label
   * is each member's own `text`, which a group rename writes on all of them.
   *
   * A link is not a connector. Nothing is routed, inferred or walked through it: flows, outage
   * walks and semantics read the drawn connectors only. Absent is a plain
   * Junction, which is every Junction saved before v33; a group of one is a Junction still waiting
   * for its counterpart, never an error.
   */
  link?: string;
  /**
   * Architecture shapes only (`C4_TEXT_TYPES`). The thing this shape is a drawing of, when the same
   * thing is drawn more than once: every shape in the file carrying the same value, in any room, is
   * one part of the architecture drawn again (`src/appearances/`). The shape's `id` stays the id of
   * the drawing; this is the id of what is drawn. An opaque id, never the name: two things may
   * both read "Orders" and stay apart.
   *
   * The first time a shape is drawn again the group takes that shape's own id, so what the part is
   * known by does not change. Read on its own, never against other shapes: a value no other shape
   * shares is a thing drawn once, never an error. Absent is a shape that is its own thing, which is
   * every shape saved before v35.
   */
  same?: string;
  /**
   * Only beside `same`. This drawing keeps its own words: a rename of the thing does not reach its
   * `text`, and its `text` is not written on the other drawings. Everything else the drawings share
   * (what the thing is, what it is built with) still follows. Absent means the name is shared.
   */
  ownName?: true;
  /**
   * Architecture shapes only. This drawing shows a part someone proposes, not one that exists: a
   * change sketched in the diagram it would change. A fact about the drawing, local to it: a part
   * proposed in one view is not proposed in another, and a part drawn as existing anywhere exists
   * (`document/proposed.ts`). What the architecture is read as leaves a part with only proposed
   * drawings out unless the proposed design is asked for. Absent means it exists, which is every
   * shape saved before v39.
   */
  proposed?: true;
  /**
   * What the person keeps as drawn against the source this shape cites (`document/intent.ts`): a
   * name, a kind, a technology, or the shape itself when the source no longer has it. Each silences
   * only the proposals about itself; nothing else about the shape stops being compared. Sorted,
   * absent when empty, and the owner's to set. Absent means nothing is kept, which is every shape
   * saved before v40.
   */
  kept?: NodeKept[];
  /**
   * Architecture shapes only. The role this part plays among others like it ("primary", "replica",
   * "standby", or a person's own word): a label, drawn as written. Nothing is worked out from the
   * word: which shape holds the work, which may take it over and which path carries it are said by
   * `succession`, `standsWith` and the drawn connectors, so a custom role reads as well as a known
   * one. Shared by every drawing of one thing.
   */
  standsAs?: string;
  /**
   * Architecture shapes only. The set this part belongs to: every shape in the file carrying the
   * same value stands in for the others (replicas of one store, an active pair, a standby and what
   * it stands by for). An opaque id, never a name, with no container drawn for it and no table of
   * sets. Read on its own, never against other shapes: a value no other shape shares is a set still
   * waiting for its second member, never an error. Replication alone never makes a set.
   */
  standsWith?: string;
  /**
   * Only beside `standsWith`. This member's place when one of the set is lost — see `Succession`.
   * Absent means nobody said, which is not the same as holding the work.
   */
  succession?: Succession;
  /**
   * Only on a `candidate`. Its place in line, from 1. Candidates with a place come before those
   * without; equal places, or none, mean "one of them, and the drawing does not say which".
   */
  successionOrder?: number;
  /** `database` and `queue` nodes only — see `Durability`. */
  durability?: Durability;
  /**
   * Architecture shapes only. A recovery objective someone documented for this part, in their own
   * words ("RPO 5 min · RTO 1 h"). Quoted where it applies and never interpreted: no number in it
   * is read, compared or relied on.
   */
  recovery?: string;
  /**
   * Architecture shapes only. Who looks after the thing, in a few words ("Payments team"). Free
   * text, never an identity: nothing resolves it to a person or an account. Shared by every drawing
   * of one thing (`appearances/groups.ts`). Never inferred from source.
   */
  owner?: string;
  /**
   * Architecture shapes only. At most `LIMITS.maxNodeLinks` web addresses about the thing (a runbook,
   * a design note). `http:` and `https:` only; never fetched, never previewed, opened only when a
   * person asks. Shared by every drawing of one thing.
   */
  links?: NodeLink[];
  /**
   * Architecture shapes and Boundaries. What the person declares the element to be, by dimension
   * ("Security zone": "CDE"): `document/classifications.ts`. Never inferred, never read from what it is
   * inside, and without meaning to the app. Shared by every drawing of one thing.
   */
  classifications?: Classifications;
}

/** One value for each dimension an element is classified in, both by name — see `DraftNode.classifications`. */
export type Classifications = Readonly<Record<string, string>>;

/** One web address on a shape — see `DraftNode.links`. */
export interface NodeLink {
  /** What to call it; the address is shown where there is none. */
  title?: string;
  url: string;
}

/**
 * A sequence diagram, held whole inside one `sequence` node.
 *
 * This is what is said, never where anything is drawn: who takes part, in which order, what passes
 * between them and under which condition. Every position on the canvas is worked out from it by
 * `sequence/layout.ts`, so nothing here can drift out of line and nothing is read back from
 * coordinates. Ids are unique within the one sequence and mean nothing outside it, which is what
 * lets a copied sequence keep them.
 */
export interface DraftSequence {
  /** Left to right. */
  participants: SeqParticipant[];
  /** Participants drawn together under a name. Looks only — see `SeqGroup`. */
  groups?: SeqGroup[];
  /** Top to bottom. */
  items: SeqItem[];
  /** Show message numbers on the diagram. Defaults to on. */
  numberMessages?: boolean;
}

/** The shapes a participant may be: the ones that stand for a piece of architecture. */
/** What can stand on a lifeline: the shapes that act or answer. An Artifact is read or presented,
 *  never called, so it carries C4 text without being one of these. */
export const SEQ_PARTICIPANT_TYPES = ['service', 'database', 'queue', 'actor', 'component'] as const satisfies readonly DraftNodeType[];
export type SeqParticipantType = (typeof SEQ_PARTICIPANT_TYPES)[number];

/**
 * One lifeline. It carries the same identity fields as an architecture shape, on purpose: its head
 * is drawn by the same code (`nodes/describe.ts`), its technology is recognised by the same
 * catalogue, and what it may sensibly say to its neighbours is read off the same matrix
 * (`connectorSemantics.ts`'s `categoryOf`).
 */
export interface SeqParticipant {
  id: string;
  name: string;
  type: SeqParticipantType;
  serviceKind?: ServiceKind;
  databaseKind?: DatabaseKind;
  queueKind?: QueueKind;
  deliveryRole?: DeliveryRole;
  actorKind?: ActorKind;
  componentKind?: ComponentKind;
  technology?: string;
  /** As `DraftNode.kindOrigin`: the kind followed the technology, so a later one may move it. */
  kindOrigin?: 'technology';
  accent?: Accent;
  /**
   * The shape on the canvas this participant stands for, by id, in the same view. The two are one
   * thing in two places: renaming or retyping either changes the other (`sequenceLinks.ts`). Kept
   * even when nothing answers to it — a shape deleted by someone else, a sequence pasted into
   * another diagram — because one node is checked on its own in a shared session and cannot see
   * its neighbours; a link that leads nowhere is simply not drawn.
   */
  ref?: string;
}

/**
 * Participants drawn together under a name: "Backend", "External systems". It says nothing about
 * what happens — that is what a `SeqFragment` is for — so it is drawn as a quiet band behind the
 * lifelines, never as a frame. Its members always stand side by side.
 */
export interface SeqGroup {
  id: string;
  name: string;
  accent?: Accent;
  participantIds: string[];
}

/**
 * `sync` is a call that waits; `async` one that does not. `reply` answers an earlier call. `create`
 * brings its receiver into being at that point, and `destroy` ends it there.
 */
export const SEQ_MESSAGE_KINDS = ['sync', 'async', 'reply', 'create', 'destroy'] as const;
export type SeqMessageKind = (typeof SEQ_MESSAGE_KINDS)[number];

export interface SeqMessage {
  id: string;
  t: 'message';
  /** Participant ids. The same one twice is a message to itself. */
  from: string;
  to: string;
  kind: SeqMessageKind;
  label: string;
  /** Supporting note and code cards attached to this arrow. */
  attachments?: Attachment[];
  /** A reply's call, by id. Absent on a reply that answers nothing in particular. */
  replyTo?: string;
  /**
   * The receiver starts working when this arrives: the bar on its lifeline begins here. Written
   * when the message is made (a call starts work, by default) and then left alone, so the bar is
   * never a guess about a message someone changed since.
   */
  activate?: true;
  /** The sender's work ends as this leaves: its innermost bar stops here. */
  deactivate?: true;
  /** `'explicit'`: someone chose `kind`, so a suggestion is no longer offered for it. */
  kindOrigin?: 'explicit';
}

/**
 * `alt` one of several branches, `opt` one that may not happen, `loop` repeated, `par` branches
 * with no order between them, `break` leaves the enclosing interaction, `critical` not to be
 * interleaved, `ref` stands for another interaction drawn elsewhere.
 */
export const SEQ_OPERATORS = ['alt', 'opt', 'loop', 'par', 'break', 'critical', 'ref'] as const;
export type SeqOperator = (typeof SEQ_OPERATORS)[number];

/**
 * The operators that may have more than one branch. Every other holds exactly one; `ref` none. A
 * `critical` section's later branches are what Mermaid calls its `option`s: what happens instead
 * when something goes wrong, so they are read as `alt`'s are.
 */
export const SEQ_BRANCHING_OPERATORS: readonly SeqOperator[] = ['alt', 'par', 'critical'];

export interface SeqOperand {
  id: string;
  /** The condition this branch runs under, without its brackets. */
  guard?: string;
  items: SeqItem[];
}

/** A combined fragment. Its messages belong to it; it is never a box drawn around them. */
export interface SeqFragment {
  id: string;
  t: 'fragment';
  operator: SeqOperator;
  /** `ref` only: the interaction referred to. */
  label?: string;
  /** `ref` only: the participants it covers. Absent is all of them. */
  covers?: string[];
  operands: SeqOperand[];
}

export const SEQ_NOTE_SIDES = ['left', 'right'] as const;
export type SeqNoteSide = (typeof SEQ_NOTE_SIDES)[number];

export interface SeqNote {
  id: string;
  t: 'note';
  text: string;
  /** The participants it sits over, at least one. */
  over: string[];
  /** Beside its (first) participant rather than over it. */
  side?: SeqNoteSide;
}

export type SeqItem = SeqMessage | SeqFragment | SeqNote;

export interface EdgeDetails {
  language: CodeLanguage;
  code: string;
}

/** A point in a room's coordinates — a connector's bend point (`DraftEdge.waypoints`). */
export interface DraftPoint {
  x: number;
  y: number;
}

/**
 * What drew a stroke. A pen line is the annotation itself; a highlighter is a wide, translucent mark
 * laid over what it emphasises. Both are ink, never architecture.
 */
export const INK_TOOLS = ['pen', 'highlighter'] as const;
export type InkTool = (typeof INK_TOOLS)[number];

/**
 * The few inks a stroke can be drawn in — markers on a whiteboard, not a colour picker. `graphite`
 * is the drawing's own ink (light on a dark canvas, dark on a light one); the rest are the usual
 * red/blue/green pens and a yellow for highlighting. Each theme maps them (`render/ink.ts`).
 */
export const INK_COLORS = ['graphite', 'red', 'blue', 'green', 'yellow'] as const;
export type InkColor = (typeof INK_COLORS)[number];

/**
 * One handwritten stroke, laid over a room's shapes: a circled service, an underline, a margin
 * scribble during a review. Annotation only — a stroke has no meaning to routing, layout,
 * semantics, Arrange, Tidy up or agents, and nothing turns one into a shape.
 *
 * Stored compactly and in room coordinates: `x`/`y` place the stroke, and `points` are the
 * flattened `[dx0, dy0, dx1, dy1, …]` offsets from there, rounded to a tenth of a unit — so moving
 * a stroke rewrites two numbers, not its every point, and a collaborator's change carries the same.
 */
export interface DraftInk {
  id: string;
  tool: InkTool;
  color: InkColor;
  /** Nominal line width in room units — the pen's width at full pressure. */
  size: number;
  x: number;
  y: number;
  /** Flattened offset pairs from `x`/`y`. At least one pair; a single pair is a dot. */
  points: number[];
  /**
   * Pen pressure at each point, 0–100 — only when the device reported real pressure (a stylus).
   * Absent draws an even line, which is what a mouse or a finger produces anyway.
   */
  pressure?: number[];
}

export interface DraftEdge {
  id: string;
  source: string;
  target: string;
  label?: string;
  /** `false` renders a plain association line with no arrowhead. */
  directed: boolean;
  routing: EdgeRouting;
  accent?: Accent;
  /** Expandable technical detail, shown on selection and in Explain Mode. */
  details?: EdgeDetails;
  /**
   * Optional convenience type. Provides a default label when the edge has
   * none; never implies or changes `accent` or any other styling.
   */
  semantic?: EdgeSemantic;
  /** A business action that counteracts this other interaction. Both edges live in the same room. */
  compensationFor?: string;
  /** `false` folds a linked action into an indicator on its parent; absence preserves legacy visibility. */
  compensationVisible?: boolean;
  /** User-provided business name, distinct from the wire operation in `label`. */
  compensationName?: string;
  /** The action's protocol may differ from the step it compensates. */
  compensationProtocol?: 'http' | 'calls' | 'grpc';
  /** Optional explanation of when or why this action counteracts the step. */
  compensationDescription?: string;
  /**
   * Free-text condition chip, e.g. "approved", "timeout". Distinct from
   * `label`: the label describes what the connection represents in general,
   * the condition describes when this particular branch applies. Never
   * evaluated — display only.
   */
  condition?: string;
  /**
   * How often this connector moves its data — "streaming", "hourly", "daily 02:00". Shown as a
   * small chip under the caption, beside a condition. Free text; the connector panel offers the
   * common answers (`CADENCE_PRESETS`). Display only.
   */
  cadence?: string;
  /**
   * Free-text response chip for a synchronous call, e.g. "200 Customer",
   * "404 Not Found". Distinct from `condition`: `condition` says *when* a
   * branch applies, `response` says what came back. Absent means "a plain
   * one-way connector, exactly as before this field existed" — it never
   * creates or implies a second edge; it renders as a quieter secondary line
   * reusing this same connector's own geometry (see `edges/routing.ts`'s lane
   * trick). Never evaluated, and deliberately never persists a
   * success/failure distinction — `kind: 'failure'` already exists as a
   * whole-connector visual treatment for that. `document/connectorSemantics.ts`'s
   * `isSyncPairing` only gates whether the *authoring* UI offers this field,
   * never whether an existing value renders.
   */
  response?: string;
  /**
   * Whether this connector draws its quiet reply line at all, independent of
   * `response`'s text. Absent/`false` means a plain one-way connector, exactly
   * as before this field existed. `true` with `response` unset draws the line
   * with no label yet; `response` text should never appear with this `false`
   * (a hand-edited file that does so still renders no label — this field is
   * the sole gate for the line's existence, not a derived value from
   * `response`'s truthiness). Defaulted `true` by `connect()`/`reconnectEdge()`
   * only for a service↔service (or service↔external) pairing — see
   * `connectorSemantics.ts`'s `defaultsToResponse` — never for `actor>service`.
   * A manual toggle (`setEdgeHasResponse`) stamps `semanticsOrigin: 'explicit'`,
   * the same discipline `setEdgeSemantic`/`setEdgeKind` already follow, so an
   * explicit "no response" survives a later reconnect.
   */
  hasResponse?: boolean;
  /** Flow behaviour — see `ConnectorKind`. Optional; a plain connection has none. */
  kind?: ConnectorKind;
  /** `true` renders a dashed line for an asynchronous interaction. Absent/`false` is synchronous (solid). */
  async?: boolean;
  /**
   * A pin: where this connector starts/ends, chosen with **Pin ends here** or by an agent. Absent
   * means the end is automatic — it faces the other shape and follows it as shapes move
   * (`chooseSides` in `edges/routing.ts`). Once set, routing never changes its side or
   * point (the pin contract, `resolveEnds`); only a reconnect, **Auto attach** or **Pin ends here**
   * changes it. Never inferred from geometry: a pin that happens to sit where an automatic end would
   * is still a pin.
   */
  sourceAnchor?: EdgeAnchor;
  targetAnchor?: EdgeAnchor;
  /**
   * Set only once the user has explicitly taken this connector's routing into
   * their own hands — "auto until touched". Absent, the router is free to
   * bundle it into a shared fan-out/fan-in trunk (`edges/bundles.ts`);
   * `'direct'` opts it out and routes it on its own, exactly as every
   * connector did before Smart Routing existed.
   *
   * Note this is about *how much freedom the router has*, not about line
   * style — that's `routing` above, which stays independent. A `'direct'`
   * connector is still a smoothstep/bezier/straight one.
   */
  routeMode?: RouteMode;
  /**
   * Bend points the user dragged this connector through, in the same room coordinates as its
   * nodes, ordered from source to target. Absent means the router draws the whole path, exactly
   * as before this field existed; present, the line is drawn through these points in the
   * connector's own `routing` style (a stepped connector stays orthogonal, inserting the elbows
   * it needs), and only the two ends still follow their shapes. Moving both ends together moves
   * the points with them; "Reset route" clears it. Never set by inference or layout: only by a
   * bend the person dragged (or, in a file from 1.x, a path Smart Ink read from a hand-drawn line).
   */
  waypoints?: DraftPoint[];
  /**
   * Where along its line this connector's caption or label would rather sit: a share of the drawn
   * route's length, measured from the source end, between 0 and 1. A preference, never a position —
   * the router starts the words there and still moves them off any shape, bend or arrowhead in the
   * way, and still chooses which side of the line they go (`edges/routing.ts`). Relative, so it
   * keeps its meaning when shapes move and the route reshapes. Set only by Tidy up, to move crowded
   * words clear (#183); absent means the router's own choice, exactly as before this field existed.
   * Cleared whenever the route is reset or an end is reconnected.
   */
  captionAt?: number;
  /**
   * Drawn as a portal: a short labelled stub leaving the source ("→ Billing") and one arriving at
   * the target ("← Checkout"), with no line between them. For a connector that would otherwise
   * cross the whole diagram. Everything else about it — its meaning, its place in flows, what
   * outage walks and agents read — is exactly a connector's; only how it is drawn changes. Absent means
   * drawn in full. Never set by inference or layout.
   */
  portal?: boolean;
  /**
   * Whether `semantic`/`kind` were set by `connectorSemantics.ts`'s inference
   * or chosen by the user. Absent means "never explicitly chosen" — the same
   * convention `sourceAnchor`/`targetAnchor` use — so a file saved before this
   * field existed, even one with a manually-picked `semantic`, is treated as
   * explicit (see `isEligibleForReinference` in `document/connectorSemantics.ts`)
   * and never silently rewritten. Only a fresh inference stamps `'inferred'`;
   * only `setEdgeSemantic`/`setEdgeKind` stamp `'explicit'`.
   */
  semanticsOrigin?: 'inferred' | 'explicit';
  /**
   * Supporting detail (a note, or a code/JSON snippet) hidden by default and revealed on hover or
   * selection — see `AttachmentChipRow` in `AttachmentPresentation.tsx`. The exact same `Attachment`
   * type a node uses, reused rather than duplicated; an array for the same reason node attachments
   * are, though the toolbar and reveal card only ever create or show the first entry in v1. Kept
   * entirely separate from the older, narrower `details` field above (which stays exactly as it
   * was — the one thing that already reads it, `FlowBar.tsx`'s playback panel, must keep working
   * unchanged) rather than trying to unify the two for a feature that never wrote `details` anyway.
   */
  attachments?: Attachment[];
  evidence?: SourceEvidence[];
  /**
   * A person joined two references: this connector was offered between things read from two
   * connected sources (`discovery/across.ts`), and the person confirmed it. It records their
   * reading of the two references, never stronger evidence: each reference says only what it
   * said. Kept only while `evidence` names at least two sources (`confirmedHolds`), and travels
   * with the references wherever they do and do not (`withoutSourceReferences`). Absent means
   * nobody said so.
   */
  confirmed?: true;
  /**
   * This connector shows a relation someone proposes, not one that exists. A fact about the drawing,
   * like `DraftNode.proposed`. A connector with a proposed part at either end is read as proposed
   * whether or not it carries this (`document/proposed.ts`). Absent means it exists.
   */
  proposed?: true;
  /** What the person keeps as drawn against the source: its meaning, or itself (`DraftNode.kept`). */
  kept?: EdgeKept[];
  /**
   * How many delivery attempts occur before this edge's failure route is taken — only meaningful
   * alongside `semantic: 'deadLetters'`, same convention as `response` being only meaningful
   * alongside `hasResponse`. Deliberately not called `retryAttempts`: the actual mechanism behind
   * an "attempt" (broker redelivery, a visibility-timeout re-queue, consumer-side retry, an
   * explicit republish) varies by messaging technology, and Draft Canvas models architectural
   * intent, not a specific broker's retry implementation. Rendered as a caption, e.g. "after 3
   * attempts" — see `document/edgeSemantics.ts`'s `relationshipCaptionLabel`.
   */
  deliveryAttempts?: number;
  /**
   * Only on a connector that copies data between stores or brokers (`replicates`, `syncs`, `cdc`)
   * — see `ReplicationMode`. A field of its own on purpose: `kind` says how a call behaves and
   * `async` how the line is drawn, and neither is a statement about whether a write waits for its
   * copy. Absent means the drawing does not say.
   */
  replicationMode?: ReplicationMode;
  /**
   * Only on a connector that hands messages from a queue, topic or stream to what processes them —
   * see `DeliveryGuarantee`. It speaks for that hand-off alone: what the consumer does with a
   * message, and whether doing it twice is safe, is not covered by it.
   */
  delivery?: DeliveryGuarantee;
}

/**
 * One step in a Flow, in order, optionally with a caption specific to this
 * telling of the story. `caption` falls back to the primary edge's own
 * `label` when absent — the label describes the connection in general, the
 * caption explains what's happening at this point in this flow.
 *
 * `edgeId` is a step's primary connector — the one thing every step had
 * before `extraNodeIds`/`extraEdgeIds` existed, and still the only thing
 * most steps need. It is optional now specifically so a "frame" step can
 * spotlight a group of nodes with no single connector driving it (a system
 * overview, a boundary, a scenario's starting state) — a genuinely different
 * kind of step, not a variant of `FocusState` (arbitrary, unordered,
 * available in edit mode too) or `FlowPlaybackState` (which this *is* an
 * ordered member of) — see `docs/reference/architecture.md`.
 */
export interface DraftFlowStep {
  id: string;
  edgeId?: string;
  /** Additional connectors this step highlights, beyond the primary one. */
  extraEdgeIds?: string[];
  /** Additional nodes this step highlights, beyond the primary connector's own endpoints. */
  extraNodeIds?: string[];
  /** An explicit viewport this step shows verbatim — auto-fit-to-bounds is
   *  skipped entirely when present. Read as it always was when a step has it and no `frame`;
   *  nothing writes it any more (a view pinned from now on is a `frame`). */
  viewport?: DraftViewport;
  /**
   * The part of the room this step shows: a rectangle in the room's own space, fitted into
   * whatever window it is presented in (`presentation/framing.ts`'s `fitFrame`). Where `viewport`
   * is one window's camera, kept verbatim, this is the picture itself, so it reads the same on a
   * laptop and a projector. A step with only this (and perhaps a caption) is a scene: the diagram
   * shown as it is, with nothing singled out.
   */
  frame?: DraftStepFrame;
  /**
   * The step goes inside this shape of its own room: stepping on from it enters the shape's inside,
   * and stepping on from there comes back out to the step after this one. `flowId` names a flow of
   * that inner room to tell there; without it the inner room is shown as a whole.
   *
   * `flowId` is a reference into another room, so nothing here validates or repairs it: it is
   * resolved when the step is played (`commands/presentation.ts`), and a flow that is gone by then
   * shows the room instead.
   */
  enter?: DraftStepEnter;
  caption?: string;
  /**
   * What the presenter wants to remember to say at this step. Part of the diagram, saved and shared
   * like the rest of the flow: anyone who has the file or a link to it and opens the Flows panel can
   * read it. While presenting it shows only when the presenter turns notes on (`N`), on the
   * presenter's screen. It is not private, and nothing should treat it as if it were.
   */
  note?: string;
  /**
   * What of a proposed change this step shows while presenting: `'existing'` the design as it is
   * (proposed drawings unseen), `'proposed'` the design with the change. Absent shows everything as
   * drawn. Presentation only (`presentation/proposedShown.ts`): the editor and every export always
   * show the whole diagram.
   */
  show?: StepShow;
  /**
   * What is down while this step is told: shapes and Boundaries of its room, lost together, read
   * as an outage walk reads them (`traffic/outage.ts`). The step then shows that outage and
   * nothing else of the flow. Presentation only: nothing here says anything is down, the editor
   * and every export draw the diagram as it is, and no health is saved. Absent when nothing is.
   */
  down?: string[];
}

export const STEP_SHOWS = ['existing', 'proposed'] as const;
export type StepShow = (typeof STEP_SHOWS)[number];

/** A rectangle of a room, in the room's own coordinates — see `DraftFlowStep.frame`. */
export interface DraftStepFrame {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Where a step goes inside — see `DraftFlowStep.enter`. */
export interface DraftStepEnter {
  nodeId: string;
  flowId?: string;
}

/**
 * A named, ordered walkthrough of existing connectors — an explanation layer
 * over the architecture, not a second copy of it. Multiple flows may share or
 * diverge on the same connectors; order comes from array position, not a
 * field on the edge, which is what lets one connector belong to several
 * flows at different positions simultaneously. See `document/flow.ts`.
 */
export interface DraftFlow {
  id: string;
  title: string;
  steps: DraftFlowStep[];
  /**
   * Optional identity colour, applied to this flow's member connectors only
   * while the flow is the active lens (selected or presenting) — never a
   * permanent per-edge colour, since a connector can belong to several flows
   * at once. Absent renders exactly as before this field existed: every
   * member connector keeps its own normal styling. Same restrained `Accent`
   * vocabulary as nodes/edges, not a colour picker.
   */
  accent?: Accent;
  /**
   * The id of the flow this is an alternative telling of — e.g. a flow named
   * "Payment — failure path" naming the normal "Payment" flow's id. Strictly
   * hub-and-spoke: a flow a variant points to may never itself carry
   * `variantOf` (`document/flow.ts`'s `setFlowVariantOf` enforces this, which
   * rules out chains and cycles by construction rather than by walking one).
   * Dropped automatically if the flow it names is deleted (`deleteFlow`'s
   * prune), so this never dangles. See `presentation/useFlowPlayback.ts` for
   * how switching between a flow and its variant lands on a corresponding
   * step (by shared `edgeId`) instead of always resetting to the first one.
   */
  variantOf?: string;
  /**
   * The picture is built up as the flow is told: whatever a later step names (its connector and
   * the two shapes it joins, the extra shapes and connectors it lights, the shape it goes inside)
   * stays unseen until the telling reaches it, and everything no step names is there from the start
   * as context. Presentation only (`presentation/buildUp.ts`): the editor, an export and a
   * thumbnail always show the whole diagram.
   */
  buildUp?: true;
}

export interface DraftViewport {
  x: number;
  y: number;
  zoom: number;
}

export interface DraftMetadata {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  /** The project this canvas belongs to, if any — see `Project`. A canvas
   *  belongs to zero or one project; absent means Unorganized. */
  projectId?: string;
  /**
   * The gallery starter this canvas began as, and that file's SHA-256 — so the editor can say when
   * the starter has since been updated (`src/gallery/`). Bookkeeping only: never shared with
   * collaborators, and nothing about the canvas depends on it.
   */
  origin?: DraftOrigin;
}

export interface DraftOrigin {
  starter: string;
  sha256: string;
}

/**
 * A lightweight, flat collection of canvases — deliberately not a folder:
 * no nesting, no canvas belonging to more than one. Exists purely so the
 * library can group diagrams once they number in the dozens or hundreds,
 * never to gate creating one.
 */
export interface Project {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
}

export interface DraftSettings {
  /** Whether to show a flow's step badges on its connectors when it's selected for overlay. */
  showSequence: boolean;
  grid: GridMode;
}

/**
 * What kind of open discussion an Open point records — three descriptions, not stages of a workflow.
 * `tentative` is a working assumption nobody has settled; `awaiting` means a specific answer,
 * review or agreement is still needed from someone; `parked` is a topic deliberately put off. They
 * are deliberately not confidence levels: a parked topic may be perfectly well understood, and
 * waiting on someone says nothing about how sure anybody is. See `document/openPoints.ts`.
 */
export const OPEN_POINT_KINDS = ['tentative', 'awaiting', 'parked'] as const;
export type OpenPointKind = (typeof OPEN_POINT_KINDS)[number];

/** One thing an open point is about. Ids are unique across the whole file (see `validate.ts`), so no
 *  room path is needed to resolve one. */
export interface OpenPointTarget {
  kind: 'node' | 'edge';
  id: string;
}

/**
 * A piece of the discussion that is still open, attached to the architecture it concerns.
 *
 * Structured metadata with a small marker, never a shape: it has no coordinates of its own, it
 * changes no connector's routing, no node's size and no relationship's meaning. Its absence means
 * only "nothing was noted here" — never "verified", "approved" or "built".
 *
 * Root-only: the meeting is the file, and one point may concern shapes in
 * several rooms. Stored once and pointing at every target, so a question that concerns three
 * connectors is one record with three attachments rather than three copies of the same sentence.
 */
export interface OpenPoint {
  id: string;
  kind: OpenPointKind;
  /** Plain text, exactly as typed, newlines kept. Optional — a marker alone is often enough. */
  context?: string;
  /** At least one. A point whose last target is deleted goes with it (`operations.ts`'s
   *  `removeElements`); a file carrying one with none is repaired by dropping it (`validate.ts`). */
  targets: OpenPointTarget[];
  /** Absent means open — "absent is the default", like every optional flag in the file. */
  resolved?: true;
  /** How it was settled, when somebody wrote that down. Plain text; kept when a point is reopened. */
  resolution?: string;
  /**
   * What people said about it since, in the order it was said: at most `LIMITS.maxOpenPointReplies`.
   * Each reply is its own record, so two people replying at once both keep theirs (`collab/diff.ts`).
   */
  replies?: OpenPointReply[];
}

/**
 * One reply on an open point. `by` is a name somebody typed (a collaborator's display name in a
 * session), never an identity: nothing checks it, and any copy of the file may change it.
 */
export interface OpenPointReply {
  id: string;
  by?: string;
  /** Plain text, exactly as typed, newlines kept. */
  text: string;
  /** When it was written, in milliseconds since the epoch. */
  at: number;
}

export interface DraftDocument {
  format: DraftFormat;
  /** The document's schema version — see `CURRENT_VERSION` and `migrate.ts`.
   *  Deliberately independent of the app's own version (`PRODUCT.version`):
   *  a diagram written by an old build stays readable by opening it
   *  through the migrations below, with no relation to which app release
   *  wrote it. */
  version: number;
  metadata: DraftMetadata;
  nodes: DraftNode[];
  edges: DraftEdge[];
  viewport: DraftViewport;
  settings: DraftSettings;
  flows: DraftFlow[];
  /**
   * Handwritten annotation over this graph's shapes (`DraftInk`), per room like `flows`: a sketch
   * belongs to the view it was drawn on. Absent — never an empty array — when there is none, which
   * is every file written before v28.
   */
  ink?: DraftInk[];
  /**
   * Root-only, like `settings` and unlike `flows`: a room is a room, but the meeting is the file.
   * `DraftInside` deliberately has no counterpart, so `depth/tree.ts`'s `embed` has to carry this back
   * to the root the way it already carries `metadata` and `settings`. What the discussion has not
   * settled yet, attached to the shapes and connectors it concerns — see
   * `OpenPoint` and `document/openPoints.ts`.
   */
  openPoints: OpenPoint[];
  /** The canvas's own level, when it has one — same rule as `DraftInside.level`. */
  level?: ViewLevel;
  /**
   * How the diagram is drawn (`document/style.ts`), when it carries its own look. Root-only like
   * `openPoints`: one diagram has one style, in every room. Absent — every file written before v32,
   * and any diagram nobody has styled — means it follows the drawing hand of whichever device opens
   * it, exactly as before.
   */
  style?: DocumentStyle;
  /**
   * The sources this diagram is connected to (`DocumentSource`, `document/sources.ts`), in id order.
   * Root-only like `openPoints`: a source is the file's, not a room's. Absent, never an empty list,
   * when there are none, which is every file written before v37.
   */
  sources?: DocumentSource[];
}

/** Bump when `libraryShapeOf` changes what it records — the only lever for
 *  re-deriving every stored `LibraryShape` without a database version bump. */
export const SHAPE_VERSION = 1;

/** The nine silhouettes a library fingerprint distinguishes — `categoryOf`'s
 *  eighteen categories folded to what is still legible at a few pixels. */
export type ShapeKind =
  | 'service'
  | 'external'
  | 'database'
  | 'queue'
  | 'topic'
  | 'actor'
  | 'component'
  | 'junction'
  | 'boundary';

/**
 * A canvas's topology, reduced to what makes it recognisable in a list: each
 * architectural node's kind and box (integers, scaled so the longer axis of
 * the content is 1000) and which of them are connected. No text of any kind.
 * See `document/shape.ts`.
 */
export interface LibraryShape {
  v: number;
  w: number;
  h: number;
  nodes: Array<[kind: ShapeKind, x: number, y: number, w: number, h: number]>;
  edges: Array<[from: number, to: number]>;
}

/**
 * Lightweight row for the local library listing. Never holds canvas text.
 *
 * `shape` is the one body-derived field, and it is stored in the `documents`
 * store alongside the title on purpose: it holds node kinds and relative
 * positions only — never a label, a note, a code card, or a connector's
 * words — and reading every body just to draw the list would make the
 * landing screen sluggish. Anything that would widen this beyond
 * silhouettes belongs in the body.
 */
export interface DraftSummary {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  nodeCount: number;
  edgeCount: number;
  /** Denormalized from `DraftMetadata.projectId` — see `summarize()`. */
  projectId?: string;
  /** Absent for a canvas with no nodes, or one summarised by an older build
   *  (backfilled once at startup — see `IndexedDbRepository.backfillSummaries`). */
  shape?: LibraryShape;
  /** Changes with every content write, and only then (a rename or move keeps it): how an open
   *  editor tells that another tab saved different content since it last read or wrote. Absent on a
   *  row written before it existed. */
  contentStamp?: string;
}
