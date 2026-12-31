import { relationLabel, SEMANTIC_DEFAULTS } from './edgeSemantics';
import { clusterHolds } from './boundaryKinds';
import { readsChangeLog, routesQueries } from './technologyKind';
import type { ConnectorKind, DraftEdge, DraftNode, EdgeSemantic } from './types';

/**
 * A node's role for connection-semantics purposes — coarser than
 * `DraftNodeType` (which silhouette to draw) and finer than "ignore the node
 * type entirely." `external`, `worker`, `scheduler`, `gateway`, `cache`, `topic`, `fileSystem`,
 * `objectStorage`, and `searchIndex` come from a node's *sub-kind*
 * (`serviceKind`/`databaseKind`/`queueKind`), not a distinct `DraftNodeType`,
 * because that's what they already are in the document model — see
 * `nodes/describe.ts`. Streams and dead-letter queues have their own categories, while
 * `databaseKind: 'sql'`/`'nosql'` both stay folded into `database`, and
 * `serviceKind: 'api'` stays folded into `service` — each gets its own
 * *shape*, but no relationship rule below distinguishes it from its plain
 * sibling. Every `DraftNodeType` not covered here (card, note, code, text,
 * group, ellipse, rounded) reads as `generic`: Draft Canvas has no real basis
 * to infer anything about a plain shape, so it stays out of this entirely.
 *
 * `component` is a deliberate exception to that "no basis to infer" rule: unlike a plain shape, a
 * Component genuinely does call things, get called, and read/write storage — it just isn't a
 * `service` (no deployment/runtime connotation). It gets its own category (never silently folded
 * into `generic`, so a future capability that queries category can still tell a Component from a
 * Note), but `resolved()` below folds it to `service` for matrix *lookups* the same way
 * `external`/`worker`/`scheduler`/`gateway` already are — the relationship vocabulary (calls,
 * writes, reads, …) between a Service and a Database is exactly the vocabulary between a Component
 * and a Database; only the deployment implication differs, and that lives entirely in
 * `categoryOf`'s own return value and in `nodes/describe.ts`'s rendering, never in the matrix. The
 * one place that folding would be wrong — a Component talking to *another* Component or Adapter,
 * where "calls" wrongly implies a network hop — gets its own exact `component>component` row
 * instead (see the `MATRIX` below), which `capabilityFor` checks before `resolved()` ever runs.
 * `componentKind` generic/module/adapter never sub-divide the category further — none of those
 * three carries its own relationship rule. `port` is the one Component kind that does: a port is
 * a *contract*, not a thing that does work, and it takes part in exactly two relationships — it
 * is called or used by whatever depends on it, and implemented by whatever satisfies it — so it
 * gets its own `port` category with its own rows below, and never folds to `service` or
 * `component` (a port doesn't write to a database or publish to a queue; something that
 * implements it does).
 */
export type NodeCategory =
  | 'actor'
  | 'agent'
  | 'device'
  | 'service'
  | 'external'
  | 'worker'
  | 'scheduler'
  | 'gateway'
  | 'loadBalancer'
  | 'proxy'
  | 'databaseProxy'
  | 'firewall'
  | 'internet'
  | 'webApp'
  | 'mobileApp'
  | 'function'
  | 'component'
  | 'port'
  | 'database'
  | 'cache'
  | 'fileSystem'
  | 'objectStorage'
  | 'searchIndex'
  | 'queue'
  | 'topic'
  | 'stream'
  | 'junction'
  | 'deadLetter'
  | 'artifact'
  | 'config'
  | 'secret'
  | 'certificate'
  | 'package'
  | 'schema'
  | 'policy'
  | 'model'
  // The three kinds of Boundary an arrow can end at and mean something by it. Every other Boundary
  // is `generic`: what an arrow says about a team's area or a plain frame is whatever is written on it.
  | 'brokerCluster'
  | 'place'
  | 'system'
  | 'generic';

export type CategorizableNode = Pick<DraftNode, 'type'> &
  Partial<Pick<DraftNode, 'text' | 'serviceKind' | 'databaseKind' | 'queueKind' | 'deliveryRole' | 'componentKind' | 'actorKind' | 'artifactKind' | 'technology' | 'boundaryPreset'>>;

export function categoryOf(node: CategorizableNode): NodeCategory {
  switch (node.type) {
    case 'actor':
      // An AI agent and a device take part in relationships a person doesn't — an agent hands work
      // to another agent and escalates to a person, a device is used by one and publishes
      // telemetry — so each gets its own category. Both fold back to `actor` (see `resolved()`)
      // for every pairing without its own row, which is what keeps "an agent calls the API" and
      // every Actor continuation working for them unchanged. People, organisations and a system
      // acting as a participant all stay `actor`: no rule tells them apart.
      if (node.actorKind === 'agent') return 'agent';
      if (node.actorKind === 'device') return 'device';
      return 'actor';
    case 'service':
      switch (node.serviceKind) {
        case 'external':
          return 'external';
        case 'worker':
          return 'worker';
        case 'scheduler':
          return 'scheduler';
        case 'gateway':
          return 'gateway';
        // A load balancer and a proxy are in the same business as a gateway: traffic arrives and is
        // sent onward, one target per request. They share every gateway row (`baseCategory`) and
        // keep a category of their own only so a caption can say what each does with a request:
        // a gateway routes it, a load balancer distributes it, a proxy forwards it.
        case 'load-balancer':
          return 'loadBalancer';
        case 'proxy':
          return 'proxy';
        // The one router whose far side is storage by definition. It passes connections and queries on,
        // not requests, so it has rows of its own on both sides (`service>databaseProxy`,
        // `databaseProxy>database`) and shares a gateway's everywhere else.
        case 'database-proxy':
          return 'databaseProxy';
        // The same business again, with a caption of its own: a firewall filters what it passes on.
        case 'firewall':
          return 'firewall';
        // The network in between calls nothing and is called by nothing. A category of its own, with
        // no rows and no fold, so a line into or out of it says only what somebody writes on it.
        case 'internet':
          return 'internet';
        // The part of a system a person has in front of them, and code run for each event: each a
        // service in every pairing (`baseCategory`) but the few with a word of their own. A person
        // uses an app where they would call an API, and an app on a phone is notified, not called.
        case 'web-app':
          return 'webApp';
        case 'mobile-app':
          return 'mobileApp';
        case 'function':
          return 'function';
        // A server is a service seen as the machine it runs on: called, and calling, like any other.
        case 'server':
          return 'service';
        // A service acting as a Backend for Frontend *calls* the services it composes — it is not
        // a gateway that routes, so it takes the plain service rows rather than the gateway ones.
        default:
          return 'service';
      }
    case 'database':
      switch (node.databaseKind) {
        case 'cache':
          return 'cache';
        case 'file-system':
          return 'fileSystem';
        case 'object-storage':
          return 'objectStorage';
        case 'search-index':
          return 'searchIndex';
        default:
          return 'database';
      }
    case 'queue':
      // A dead-letter queue is still a queue-shaped thing (`resolved()` folds it back to `queue`
      // for every pairing without its own row), but the pairing that *feeds* it — a queue
      // parking a message it gave up on — is its own relationship, so it needs its own category
      // for the matrix to see it at all. Checked ahead of `queueKind`: a DLQ is always a plain
      // queue underneath (`addDeadLetterQueue` never generates one for a Topic or a Stream).
      if (node.deliveryRole === 'dead-letter') return 'deadLetter';
      // A stream is neither: a retained log every consumer group reads in full, at its own pace.
      // Its own category so a consumer reads "read by" rather than "consumed by", and so "what
      // next?" can offer a stream's kind of dead-letter path; `resolved()` folds it to `topic` for
      // every pairing without its own row, because what it *offers* is a topic's fan-out.
      if (node.queueKind === 'stream') return 'stream';
      return node.queueKind === 'topic' ? 'topic' : 'queue';
    case 'ellipse':
      return 'junction';
    case 'component':
      return node.componentKind === 'port' ? 'port' : 'component';
    // Every Artifact kind takes part in the same relationships: something reads it, writes it or
    // watches it for change (`baseCategory` gives them all the `artifact` rows). Never folded to a
    // data store: nothing queries a certificate. The kinds are told apart for captions alone: a
    // service is configured by a config, authenticates with a secret, presents a certificate, is
    // built with a package, conforms to a schema, is governed by a policy and loads a model.
    case 'artifact':
      switch (node.artifactKind) {
        case 'config':
          return 'config';
        case 'secret':
          return 'secret';
        case 'certificate':
          return 'certificate';
        case 'package':
          return 'package';
        case 'schema':
          return 'schema';
        case 'policy':
          return 'policy';
        case 'model':
          return 'model';
        default:
          return 'artifact';
      }
    // A Boundary's kind, never its name: a cluster of a messaging product is published to and read
    // from like the topics in it, a network, a zone, a subnet or a compute cluster is a place work
    // enters, and a system is something a person uses.
    case 'group':
      switch (node.boundaryPreset) {
        case 'cluster':
          return clusterHolds(node) ? 'brokerCluster' : 'place';
        case 'network':
        case 'zone':
        case 'subnet':
        case 'public-subnet':
        case 'private-subnet':
          return 'place';
        case 'system':
          return 'system';
        default:
          return 'generic';
      }
    default:
      return 'generic';
  }
}

/** Every category an Actor shape can have — for a rule about participants as a whole, whatever
 *  kind of participant they are. */
export const ACTOR_CATEGORIES: readonly NodeCategory[] = ['actor', 'agent', 'device'];

/**
 * How architecturally ordinary a category pair is. Omitted (or `'valid'`) is
 * the default for every pairing that doesn't say otherwise — the vast
 * majority. `'unusual'` is drawable with no friction but gets a subtle nudge
 * (see `guidance`/`quickFix` below); `'questionable'` is modeled for a future
 * pairing that would warrant stronger guidance but isn't assigned to any
 * current pair — Draft Canvas never hard-blocks a connection on this alone.
 */
export type RelationshipStatus = 'valid' | 'unusual' | 'questionable';

/**
 * A one-click resolution offered alongside `guidance`. `'insert-worker'`
 * performs a real graph transform (see `store/editorStore.ts`'s
 * `insertWorkerOnEdge`); `'retarget-relation'` just relabels the edge's own
 * `semantic` — used both as a static, matrix-level fix (none currently) and
 * computed per-edge by `quickFixesFor` when an edge's explicit `semantic`
 * no longer fits its (possibly re-pointed) endpoints.
 */
export type RelationshipQuickFix =
  | { id: 'insert-worker'; label: string }
  | { id: 'retarget-relation'; label: string; semantic: EdgeSemantic };

/**
 * What a connection between two node categories is capable of — the single
 * source of truth `EdgeInspectorPopover.tsx` reads to decide what to show,
 * and `inferRelationship` reads to decide what a fresh connection starts as.
 *
 * `relations`/`behaviors` are the contextually relevant options, in display
 * order — never a "you may only pick from these" restriction:
 * `EdgeInspectorPopover.tsx` always keeps an edge's *current* value
 * selectable, so an unusual pre-existing or deliberately-chosen value is
 * never hidden or clobbered. An empty `behaviors` list means the behaviour is
 * predetermined (or trivial enough — a plain synchronous call — not to be
 * worth a picker at all); `defaultBehavior`, if set, is what to display as a
 * compact indicator in that case.
 *
 * `status`/`guidance`/`quickFix` are the "is this pairing itself unusual"
 * layer, orthogonal to which relation label gets picked — `status` defaults
 * to `'valid'` when omitted (every pairing below except `queue>topic` today),
 * `guidance` is only ever shown when `status !== 'valid'`, and `quickFix` is
 * an optional matrix-level fix (see `quickFixesFor` for the edge-aware kind).
 */
export interface ConnectionCapability {
  relations: readonly EdgeSemantic[];
  defaultRelation?: EdgeSemantic;
  behaviors: readonly ConnectorKind[];
  defaultBehavior?: ConnectorKind;
  /**
   * Whether a freshly inferred connector for this pairing is asynchronous (`DraftEdge.async`) —
   * a dashed line — as well as carrying `defaultBehavior`. Most pairings leave this unset: an
   * `event` behaviour already dots its own line, and a call is synchronous unless the user says
   * otherwise. Only a pairing whose behaviour has no dash of its own but whose meaning is
   * genuinely asynchronous (a queue dead-lettering a message after its delivery attempts run
   * out) needs it.
   */
  defaultAsync?: boolean;
  status?: RelationshipStatus;
  guidance?: string;
  quickFix?: RelationshipQuickFix;
}

function capability(
  relations: EdgeSemantic[],
  defaultRelation: EdgeSemantic | undefined,
  behaviors: ConnectorKind[],
  defaultBehavior?: ConnectorKind,
  opinion?: Pick<ConnectionCapability, 'status' | 'guidance' | 'quickFix' | 'defaultAsync'>,
): ConnectionCapability {
  return { relations, defaultRelation, behaviors, defaultBehavior, ...opinion };
}

/**
 * A service-to-service (or service-to-external) call is the one relationship
 * genuinely ambiguous enough to warrant the full behaviour picker: it could
 * be a synchronous HTTP call, a fire-and-forget notification, a retried
 * operation, and so on — Draft Canvas has no basis to guess which.
 * Deliberately excludes `'event'`: that's a queue relationship's behaviour,
 * not a synchronous call's.
 */
const CALL_BEHAVIORS: ConnectorKind[] = ['sync', 'async', 'callback', 'conditional', 'retry', 'failure', 'fallback', 'failover'];

/**
 * The capability matrix, keyed by `"${source}>${target}"` on the *resolved*
 * category pair (see `capabilityFor` — `external` falls back to `service`'s
 * entry everywhere except its own explicit one below, so this table doesn't
 * need an entry for every category combination `external` participates in).
 *
 * Deliberately sparse: a pair with no entry (queue↔queue, topic↔topic,
 * actor↔database, database↔topic (the inverse, `topic>database`, IS listed —
 * a stream feeding a store is common; a store feeding a stream needs a
 * publisher in between, so it stays unlisted), fileSystem↔queue,
 * searchIndex>service, anything touching a `generic` node, …) has no
 * contextual opinion at all — `capabilityFor` returns `undefined` and callers
 * fall back to full, unrestricted behaviour, exactly as today. Only pairs the
 * product spec actually describes get a rule; extending this to a new node
 * type or pairing means adding one line here, not touching any rendering
 * code. `cache`/`topic`/`fileSystem`/`objectStorage`/`searchIndex` never fall
 * back to `database`/`queue` for an unlisted pairing — same "no opinion beats
 * a wrong one" rule `external` doesn't follow (see `resolved` below), applied
 * consistently to every other sub-kind-derived category.
 */
export const MATRIX: Record<string, ConnectionCapability> = {
  // Also covers SQL and NoSQL — both fold into the plain `database` category
  // (see `categoryOf`): each gets its own *shape*, but the same read/write/
  // query vocabulary as Generic, deliberately, rather than implementation-
  // specific verbs like "executes"/"scans" for a distinction the product
  // spec itself calls optional.
  // 'readsWrites' is the default because a service and the store drawn beside it is nearly always
  // "its database" — read and written — and a connector that said only "writes to" was wrong half
  // the time and got a hand-typed "reads / writes" label to fix it. `reads`/`writes` are one pick
  // away for the store that genuinely is one-way.
  'service>database': capability(['readsWrites', 'writes', 'reads', 'query', 'dependsOn'], 'readsWrites', []),
  // 'cdc' beside 'reads': a worker that tails the database's own change log (rather than issuing
  // ordinary queries) is the same log-tailing relationship `database>database` already offers —
  // just now also expressible when the tailer is a service, not another database. Default stays
  // 'reads': most database→service edges are still an ordinary read.
  'database>service': capability(['reads', 'query', 'cdc'], 'reads', []),
  // Cache gets one verb a plain database connection structurally can't
  // express — invalidating a cached copy is a different architectural move
  // than writing through to a system of record.
  // A cache is read far more than it is filled, and a cache-aside service reads it before it ever
  // writes — 'reads' is the honest default, with the write-through and read/write shapes a pick away.
  'service>cache': capability(['reads', 'writes', 'readsWrites', 'invalidates', 'dependsOn'], 'reads', []),
  'cache>service': capability(['reads'], 'reads', []),
  // Read-oriented only, same restraint `database>service`/`cache>service`
  // already apply — a file system doesn't initiate an ordinary service call.
  'service>fileSystem': capability(['reads', 'writes', 'readsWrites', 'watches', 'dependsOn'], 'writes', []),
  'fileSystem>service': capability(['reads'], 'reads', []),
  // An Artifact (a file, a config, a secret, a certificate, a package, a schema, a policy) is read
  // far more often than written: a service loads its config, mounts its secret, presents its
  // certificate, is built with its packages. `watches` is a config
  // reloaded on change. Drawn the other way round, the arrow is still that read. A person or a
  // pipeline producing one is left without a default: an operator editing a config and a CA
  // issuing a certificate are not the same act, and no opinion beats a wrong one.
  'service>artifact': capability(['reads', 'writes', 'watches', 'uses', 'dependsOn'], 'reads', []),
  'artifact>service': capability(['reads', 'dependsOn'], 'reads', []),
  'actor>artifact': capability(['writes', 'reads', 'uses'], undefined, []),
  'service>objectStorage': capability(['reads', 'writes', 'readsWrites', 'dependsOn'], 'writes', []),
  'objectStorage>service': capability(['reads'], 'reads', []),
  // 'reads' deliberately omitted — 'searches' already covers querying, and a
  // third near-synonym would just be vocabulary bloat.
  'service>searchIndex': capability(['searches', 'indexes', 'dependsOn'], 'searches', []),
  // Object storage is the one storage kind that legitimately triggers a
  // downstream event (e.g. an "object created" notification) — this reuses
  // the *existing* publish vocabulary (already `service>queue`/`service>
  // topic`'s own default) rather than inventing a new "notifies" term.
  // Deliberately not extended to database/cache/fileSystem — this is Object
  // Storage's own documented exception, not "storage can publish events."
  'objectStorage>queue': capability(['publishes', 'event'], 'publishes', [], 'event'),
  'objectStorage>topic': capability(['publishes', 'event'], 'publishes', [], 'event'),
  // The same notification, with a function on the end of it rather than a queue: a file arrives and
  // the code runs. A function that only reads the bucket is a pick away.
  'objectStorage>function': capability(['triggers', 'reads', 'event'], 'triggers', [], 'event'),
  // A work queue carries commands: "do this, later, once" — a job for exactly one worker, which
  // is what makes it a queue and not a topic. So the relation says `command` and the behaviour is
  // `async` (a dashed line: handed off, not waited for), never `event`, which is a topic's word
  // for "this happened, whoever cares". `publishes` stays a pick away for a queue used as a plain
  // outbound channel.
  'service>queue': capability(['command', 'publishes', 'consumes', 'event', 'dependsOn'], 'command', [], 'async', { defaultAsync: true }),
  'queue>service': capability(['consumes', 'deliversTo', 'command', 'event'], 'consumes', [], 'async', { defaultAsync: true }),
  // `compensates` sits beside `command` because it *is* one — the saga's "release payment" is a
  // new local transaction another service runs on request, not something done to it — but it names
  // the one thing a plain command can't: that it exists to undo an earlier step that succeeded.
  'service>service': capability(
    ['calls', 'http', 'grpc', 'command', 'query', 'event', 'compensates', 'dependsOn'],
    'calls',
    CALL_BEHAVIORS,
  ),
  // The one exact-match row `component` needs of its own, rather than folding through `resolved()`
  // to `service>service`'s 'calls' default: two Components (or a Component and an Adapter — a
  // `componentKind` never changes `categoryOf`'s category, so this one row covers both) talking to
  // each other is a plain in-process dependency, not a network call, and the word "calls" is
  // actively misleading there. `capabilityFor` checks this exact key *before* falling back to
  // resolved categories, so this takes priority over the `service>service` entry above without
  // touching it. An Adapter's OTHER edges — toward a Database/Queue/external Service — have no
  // exact `component>…` row and so still fall through to `resolved()`'s service-shaped behaviour
  // (writes/reads/publishes/calls), which is exactly right: "internal-like toward the application,
  // service-like toward infrastructure" falls out of `categoryOf` alone, no new sub-category needed.
  'component>component': capability(['uses', 'dependsOn', 'calls'], 'uses', []),
  // A port is a contract owned by whatever sits behind it (an application core's inbound/outbound
  // ports, a plugin boundary, a module's published interface). A caller calls or uses the port;
  // what satisfies it *implements* it — and that arrow is offered from either end, because the two
  // readings are both true and a diagram usually needs one of them: drawn from the port
  // (`implementedBy`) the arrow follows the runtime reading, port then what sits behind it; drawn
  // from the implementer (`implements`, the Hexagonal starter's choice) it points the way the
  // source dependency actually points, adapter toward the port the core owns — which is the whole
  // of dependency inversion, made visible rather than left to a footnote. Neither is a default an
  // adapter gets for free: an adapter that touches a port may be driving it (`calls`) or standing
  // behind it (`implements`), and only the author knows which. `port` never folds (see
  // `resolved()`), so any pairing not listed here has no opinion: a port doesn't write, publish,
  // or route.
  'service>port': capability(['calls', 'implements', 'dependsOn'], 'calls', []),
  'component>port': capability(['uses', 'calls', 'implements', 'dependsOn'], 'uses', []),
  'port>component': capability(['implementedBy'], 'implementedBy', []),
  'port>service': capability(['implementedBy'], 'implementedBy', []),
  // The one mistake worth a nudge: wiring a port straight to storage makes the port look like an
  // infrastructure-owned thing. It's a contract; an adapter implements it and talks to the store.
  'port>database': capability(['dependsOn'], undefined, [], undefined, {
    status: 'unusual',
    guidance: 'A port is a contract — something implements it and talks to the data store.',
  }),
  // `command` and `query` because a person's request is one or the other more often than it's
  // neither — the two halves of CQRS, read straight off the client's own connectors.
  'actor>service': capability(['calls', 'http', 'command', 'query'], 'calls', []),
  // An app is the one thing in a system a person does not call: they use it, and it does the calling.
  'actor>webApp': capability(['uses', 'calls', 'http'], 'uses', []),
  'actor>mobileApp': capability(['uses', 'calls'], 'uses', []),
  // Participants talking to participants. Between people the likely word is a request — a
  // customer asking support, a manager handing work to a team is a pick away. A person and an AI
  // agent read the same way round: you ask an assistant, or hand it a task outright. An agent
  // talking to another agent is the orchestration pattern, so `delegates` leads; an agent turning
  // to a person is the hand-off a bot makes when it can't or shouldn't finish, so `escalates`
  // leads, with "asks for approval" and a plain notification beside it. A device is something a
  // person uses, and tells them things back. An agent or device reaching a pairing without its
  // own row reads as a person would (`resolved()`): a voice assistant asks an agent, a
  // computer-use agent uses a device.
  'actor>actor': capability(['asks', 'delegates', 'notifies', 'uses'], 'asks', []),
  'actor>agent': capability(['asks', 'delegates', 'uses'], 'asks', []),
  'agent>agent': capability(['delegates', 'asks', 'calls'], 'delegates', []),
  'agent>actor': capability(['escalates', 'asks', 'notifies'], 'escalates', []),
  'actor>device': capability(['uses'], 'uses', []),
  'device>actor': capability(['notifies'], 'notifies', []),
  // What an agent does that a person doesn't: it reads stores directly — retrieval, memory, a
  // vector index — where a person always goes through a service (`actor>database` stays unlisted).
  'agent>database': capability(['reads', 'query', 'readsWrites', 'writes'], 'reads', []),
  'agent>searchIndex': capability(['searches', 'indexes'], 'searches', []),
  // A device on the edge publishing straight into a broker — telemetry over MQTT, a sensor's
  // readings onto a stream (which folds to `topic`).
  'device>queue': capability(['publishes', 'command', 'event'], 'publishes', [], 'event'),
  'device>topic': capability(['publishes', 'event'], 'publishes', [], 'event'),
  // Software turning to a participant: a person or device is told something (an email, a push
  // notification); an AI agent is set going, by a webhook or a schedule, the way a Scheduler
  // triggers a worker.
  'service>actor': capability(['notifies', 'event'], 'notifies', []),
  'service>agent': capability(['triggers', 'notifies', 'calls'], 'triggers', []),
  'service>external': capability(
    ['calls', 'http', 'grpc', 'command', 'event', 'compensates', 'dependsOn'],
    'calls',
    CALL_BEHAVIORS,
  ),
  // Nothing calls an app on somebody's phone, which has no address to call: it is sent a push, by a
  // service of the diagram's own or by the vendor's (`external` folds to `service` here).
  'service>mobileApp': capability(['notifies', 'event', 'calls'], 'notifies', []),
  'service>topic': capability(['publishes', 'event', 'dependsOn'], 'publishes', [], 'event'),
  // A topic fans a message out to every subscriber rather than one worker pulling it off a
  // queue — 'deliversTo' (not 'consumes') is the default here for exactly that reason, unlike
  // `queue>service` above which keeps 'consumes'.
  'topic>service': capability(['deliversTo'], 'deliversTo', [], 'event'),
  'topic>queue': capability(['fansOut', 'deliversTo'], 'fansOut', [], 'event'),
  // A stream is a retained log: written at one end, read from the other by every consumer group
  // independently, each keeping its own place in it. Published into like a topic; read from
  // (`consumes`, captioned "read by" — see `relationLabel`) rather than delivered to, because the
  // consumer does the reading, at its own pace, and can start over from the beginning. Any pairing
  // not listed here folds to `topic` (see `resolved`), the closest thing to what a stream offers.
  'service>stream': capability(['publishes', 'consumes', 'event', 'dependsOn'], 'publishes', [], 'event'),
  'stream>service': capability(['consumes', 'event'], 'consumes', [], 'event'),
  // A Topic feeding a search index directly (a managed sink indexing its events, no consumer drawn)
  // reuses 'indexes' rather than inventing a second word for the same idea `worker>searchIndex`
  // already names. A Stream reaches this row too (it folds to `topic`); `searchIndex` never falls
  // back to a generic `database`/`queue` row (see the matrix's own "no opinion beats a wrong one"
  // rule above), so this needs its own explicit entry.
  'topic>searchIndex': capability(['indexes', 'ingests'], 'indexes', []),
  // A warehouse/analytics store ingesting straight off a Topic (a "sink," no separate consumer
  // shown) reuses 'ingests' — the same word and the same default `database>database` already
  // uses for "the most common intent when a fresh connection is drawn."
  'topic>database': capability(['ingests'], 'ingests', []),
  // Deliberately NOT the inverse of 'topic>queue' — a queue doesn't itself publish into a
  // topic; something normally has to consume it and forward the message. Narrower relation
  // list, no default (nothing should ever auto-infer into this), 'unusual' status with a
  // one-click way to make the implied worker explicit instead of just accepting the arrow.
  'queue>topic': capability(['dependsOn', 'event'], undefined, [], undefined, {
    status: 'unusual',
    guidance: "A queue doesn’t typically publish to a topic — something usually consumes it and forwards the message.",
    quickFix: { id: 'insert-worker', label: 'Insert Worker' },
  }),
  // A queue parking a message it has given up delivering — the same edge `addDeadLetterQueue`
  // generates, now also what a hand-drawn Queue → DLQ connector infers, so the two can't drift.
  // `failure` has no dash pattern of its own (`edges/kindStyle.ts`), and dead-lettering is
  // genuinely asynchronous, so this is the one row that also asks for a dashed line.
  'queue>deadLetter': capability(['deadLetters'], 'deadLetters', [], 'failure', {
    defaultAsync: true,
  }),
  // A consumer writing a message to a dead-letter queue itself. Dead-lettering proper is the
  // queue's job — the broker moves a message off the queue its consumer keeps rejecting (an SQS
  // redrive policy, a RabbitMQ dead-letter exchange, a Service Bus subqueue), which is
  // `queue>deadLetter` — so a fresh Worker → DLQ connector reads as what it shows, the consumer
  // publishing the message, rather than claiming to be that redrive. Only a stream's consumer
  // parks a record itself by design (a stream keeps every record and has no redrive of its own);
  // `deadLetters` stays one pick away for it, and `stream-consumer-dead-letter` picks it. The
  // matrix can't see what the consumer reads, so the semantic review (`agent/review.ts`,
  // `dead-letter-source`) is what says when the queue in front should own the path. Same
  // failure/dashed treatment either way.
  'service>deadLetter': capability(['publishes', 'deadLetters'], 'publishes', [], 'failure', {
    defaultAsync: true,
  }),
  // A Topic never dead-letters: it fans a message out and is done. Retries, and where a poison
  // message ends up after they run out, belong to each consumer's own delivery path — the same
  // rule `addDeadLetterQueue` enforces by refusing a Topic, restated here as guidance for a
  // connector someone draws by hand rather than a dead end.
  'topic>deadLetter': capability(['dependsOn'], undefined, [], undefined, {
    status: 'unusual',
    guidance: "A topic doesn’t dead-letter — retries and a DLQ belong to each consumer’s own queue.",
  }),
  // Its own row only for its own words: it would fold to `topic>deadLetter` otherwise, and a stream
  // has no subscriber queue to point at — its consumer parks what it can't process.
  'stream>deadLetter': capability(['dependsOn'], undefined, [], undefined, {
    status: 'unusual',
    guidance: "A stream doesn’t dead-letter — it keeps every record; the consumer that can’t process one parks it.",
  }),
  // Deliberately not JDBC/synchronous-request-shaped — see `defaultsToResponse`, which this
  // pairing is intentionally absent from. "Ingests" is the default because it's the most
  // common intent when a fresh connection is drawn; the others are equally valid, explicit
  // choices, not lesser alternatives. 'transforms' sits beside them for a pairing where the data
  // genuinely changes shape (cleaned, normalised, aggregated) rather than just moving or copying.
  'database>database': capability(['ingests', 'replicates', 'cdc', 'syncs', 'transforms'], 'ingests', []),
  // A landing zone (object storage: raw, minimally-transformed files) being refined into a
  // structured table — the one storage-to-storage move that's genuinely a transformation, not a
  // copy, so it reuses 'transforms' rather than inventing a second word for the same idea. Default
  // is 'transforms' itself: unlike `database>database`, there's no plain-copy default to preserve
  // here (`objectStorage>service`'s own 'reads' already covers "read the raw files as they are").
  'objectStorage>database': capability(['transforms', 'ingests'], 'transforms', []),
  // The one place a Worker's own architectural role (background processor, not a request
  // handler) changes a default rather than just a shape: an indexer worker builds the index
  // rather than querying it. Same relation options as the plain `service>searchIndex` entry —
  // 'indexes' just outranks 'searches' as the likely intent for this specific pairing.
  'worker>searchIndex': capability(['searches', 'indexes', 'dependsOn'], 'indexes', []),
  // Scheduler's whole reason for existing: it initiates on a recurring interval, not on being
  // called, so its default reads 'triggers' rather than the plain-service 'calls' it would
  // otherwise collapse to. Needs its own key for both `service` and `worker` targets — `worker`
  // also resolves away to `service`, so it isn't reached by `scheduler>service` alone (see
  // `capabilityFor`'s both-sides-resolve fallback).
  'scheduler>service': capability(['triggers', 'calls', 'dependsOn'], 'triggers', []),
  'scheduler>worker': capability(['triggers', 'calls', 'dependsOn'], 'triggers', []),
  // Scheduler->Queue/Topic (a schedule initiating work by publishing a message) needs no entry
  // here at all: `queue`/`topic` are unaffected by `resolved()`, so `capabilityFor` already falls
  // through Scheduler's own service-fallback straight to `service>queue`/`service>topic`'s
  // existing 'publishes' default — exactly the right behaviour, for free.
  // Gateway's whole reason for existing: it directs traffic onward rather than being the
  // ultimate handler, so its default reads 'routes' rather than plain-service 'calls'.
  'gateway>service': capability(['routes', 'calls', 'dependsOn'], 'routes', []),
  // Chained gateways (an edge gateway routing to a BFF) keep the same 'routes' default instead
  // of collapsing to plain `calls`.
  'gateway>gateway': capability(['routes', 'calls', 'dependsOn'], 'routes', []),
  // A gateway routing straight to storage is architecturally unusual — most gateways route to
  // services, not data stores — so these get a guidance nudge rather than a prominent default,
  // and deliberately no `quickFix`: there's no clean one-click graph transform for "don't do
  // this," unlike `queue>topic`'s Insert Worker. One entry per storage category since none of
  // cache/fileSystem/objectStorage/searchIndex falls back to `database` (see the matrix's own
  // "no opinion beats a wrong one" rule above) — a single `gateway>database` entry wouldn't
  // reach any of them, and without an explicit row each would otherwise fall through to the
  // *prominent* `service>cache`/etc. default instead of being flagged.
  'gateway>database': capability(['dependsOn', 'writes', 'reads', 'query'], undefined, [], undefined, {
    status: 'unusual',
    guidance: 'A Gateway routing directly to a data store is unusual — most gateways route to services, not storage.',
  }),
  'gateway>cache': capability(['dependsOn', 'writes', 'reads', 'invalidates'], undefined, [], undefined, {
    status: 'unusual',
    guidance: 'A Gateway routing directly to a data store is unusual — most gateways route to services, not storage.',
  }),
  'gateway>fileSystem': capability(['dependsOn', 'reads', 'writes', 'watches'], undefined, [], undefined, {
    status: 'unusual',
    guidance: 'A Gateway routing directly to a data store is unusual — most gateways route to services, not storage.',
  }),
  'gateway>objectStorage': capability(['dependsOn', 'reads', 'writes'], undefined, [], undefined, {
    status: 'unusual',
    guidance: 'A Gateway routing directly to a data store is unusual — most gateways route to services, not storage.',
  }),
  'gateway>searchIndex': capability(['dependsOn', 'searches', 'indexes'], undefined, [], undefined, {
    status: 'unusual',
    guidance: 'A Gateway routing directly to a data store is unusual — most gateways route to services, not storage.',
  }),
  // The one router whose ordinary origin *is* storage: a CDN in front of a bucket, a web server
  // handing out files from disk. A Proxy shares every other gateway row (`baseCategory`), which
  // made the commonest static-site drawing there is, CloudFront → S3, read as a mistake. Its own
  // rows, checked before that fold (`capabilityFor`): the proxy reads what it serves, captioned
  // "serves from" (`relationLabel`). A Gateway or Load Balancer in front of a store keeps the nudge.
  'proxy>objectStorage': capability(['reads', 'dependsOn'], 'reads', []),
  'proxy>fileSystem': capability(['reads', 'dependsOn'], 'reads', []),
  // A proxy in front of a database is an ordinary thing to run: HAProxy or Envoy before PostgreSQL, a
  // managed proxy before a cluster. It fell to `gateway>database` and was told that it was unusual. A
  // plain Proxy is one by where it stands, and forwards the queries it is given; a Gateway or a Load
  // Balancer there keeps the nudge, because neither speaks a database's protocol.
  'proxy>database': capability(['routes', 'reads', 'writes', 'query', 'dependsOn'], 'routes', []),
  // A Database Proxy is one by what it is. What goes in is a connection, and what comes out is fewer of
  // them ('routes', captioned "pools connections to") or the queries themselves ('query', "forwards
  // queries to", which is where a proxy that picks the database for each one starts:
  // `refinementBetween`). Reads to a replica and writes to a primary are one pick away. A cache has the
  // same row: what fronts Redis or Memcached is there to share connections too.
  'service>databaseProxy': capability(['calls', 'readsWrites', 'reads', 'writes', 'query', 'dependsOn'], 'calls', []),
  'databaseProxy>database': capability(['routes', 'query', 'reads', 'writes', 'readsWrites', 'dependsOn'], 'routes', []),
  'databaseProxy>cache': capability(['routes', 'query', 'reads', 'writes', 'dependsOn'], 'routes', []),
  // A firewall stands in front of anything, a database as readily as a service, and does the same
  // thing there: it neither reads nor publishes what it lets past, so none of the words for a
  // service at a store or a broker are true of it, and none of these is a drawing to query.
  ...Object.fromEntries(
    ['database', 'cache', 'fileSystem', 'objectStorage', 'searchIndex', 'queue', 'topic', 'stream'].map((behind) => [
      `firewall>${behind}`,
      capability(['routes', 'dependsOn'], 'routes', []),
    ]),
  ),
  // An arrow that ends at a Boundary. A cluster stands for the topics or queues in it where which
  // one is not said, so it takes a stream's words. A network is entered: which of the things inside
  // answers is not said, and nothing here pretends to know. Drawn the other way, something inside
  // goes out. A store or a queue sends nothing into a network, so none of them has a row.
  'service>brokerCluster': capability(['publishes', 'consumes', 'event', 'dependsOn'], 'publishes', [], 'event'),
  'device>brokerCluster': capability(['publishes', 'event'], 'publishes', [], 'event'),
  'brokerCluster>service': capability(['consumes', 'event'], 'consumes', [], 'event'),
  'service>place': capability(['enters', 'calls', 'dependsOn'], 'enters', []),
  'actor>place': capability(['enters', 'uses'], 'enters', []),
  'internet>place': capability(['enters'], 'enters', []),
  'place>service': capability(['leaves', 'calls', 'dependsOn'], 'leaves', []),
  'place>internet': capability(['leaves'], 'leaves', []),
  'actor>system': capability(['uses', 'calls'], 'uses', []),
};

/** `port` never folds — a contract is not a flavour of anything, and an unlisted pairing that touched
 *  it should stay neutral rather than inherit `service`'s or `component`'s verbs. `deadLetter` is a flavour of `queue` (a DLQ is consumed, re-driven and published into exactly like
 *  any other queue — only the pairing that feeds it has its own row above), and `external`,
 *  `worker`, `scheduler`, `gateway`, and `component` are all flavours of `service` for
 *  every pairing that doesn't have its own explicit entry above — same "no opinion beats a wrong
 *  one" rule every other sub-kind-derived category follows (see the matrix's own doc comment), just
 *  with a fallback instead of nothing, because all five remain fundamentally service-shaped (they
 *  call things, get called, read/write storage) for anything the matrix doesn't say otherwise
 *  about. Unlike `cache`/`fileSystem`/`objectStorage`/`searchIndex`, none of these five has a
 *  failure mode where inheriting plain Service semantics would be actively misleading — worst case,
 *  an unlisted pairing just reads as an ordinary call. `component` folding here is still what lets
 *  every Component/Adapter pairing with actual infrastructure (a database, a queue, an external
 *  service) inherit that vocabulary for free; the one place folding to `service` would be actively
 *  wrong — two Components talking to each other — has its own exact `component>component` row
 *  above instead, checked first by `capabilityFor` before this fallback is ever reached. */
/**
 * The category whose rules a finer category follows. A Load Balancer, a Proxy (a Database Proxy too)
 * and a Firewall are gateways to every rule in this file and to everything that asks "does this route?"; an app and a
 * function are services; every kind of Artifact but the plain File (`ARTIFACT_KIND_CATEGORIES`) is
 * an artifact. Anything that branches on what a shape *does* asks about this; only wording
 * (`edgeSemantics.ts`'s `relationLabel`) and the few rows of the matrix a finer category has of its
 * own read the finer one.
 */
const ARTIFACT_KIND_CATEGORIES: ReadonlySet<NodeCategory> = new Set(['config', 'secret', 'certificate', 'package', 'schema', 'policy', 'model']);

export function baseCategory(category: NodeCategory): NodeCategory {
  if (category === 'loadBalancer' || category === 'proxy' || category === 'databaseProxy' || category === 'firewall') return 'gateway';
  if (category === 'webApp' || category === 'mobileApp' || category === 'function') return 'service';
  if (ARTIFACT_KIND_CATEGORIES.has(category)) return 'artifact';
  return category;
}

function resolved(category: NodeCategory): NodeCategory {
  category = baseCategory(category);
  if (category === 'deadLetter') return 'queue';
  if (category === 'agent' || category === 'device') return 'actor';
  // A stream fans a record out to every consumer group the way a topic does to every subscriber;
  // what it feeds without its own row (a search index, a warehouse) it feeds like a topic.
  if (category === 'stream') return 'topic';
  return category === 'external' ||
    category === 'worker' ||
    category === 'scheduler' ||
    category === 'gateway' ||
    category === 'component'
    ? 'service'
    : category;
}

/**
 * The contextual capability for a source/target category pair, or `undefined`
 * when Draft Canvas has no opinion — see the matrix's own doc comment.
 */
export function capabilityFor(source: NodeCategory, target: NodeCategory): ConnectionCapability | undefined {
  // Most specific first: the exact pair, then one side folded at a time, then both. Folding one
  // side at a time is what lets a Worker (→ service) reach `service>deadLetter` rather than
  // skipping past it to `service>queue`, and a Gateway reach `gateway>service` for a Worker target.
  // A dead-letter queue only folds with both sides at once: folding it alone as a *source* would
  // make DLQ → DLQ read as `queue>deadLetter`, a dead-letter path out of a dead-letter queue.
  // Ahead of all of it, a finer category's own row, for the rare rule its base doesn't share, with
  // the other side folded as far as it goes: a Worker notifies a phone by the row a service does.
  const own = MATRIX[`${source}>${target}`];
  if (own) return own;
  const finer = { source, target };
  source = baseCategory(source);
  target = baseCategory(target);
  const resolvedSource = resolved(source);
  const resolvedTarget = resolved(target);
  return (
    (finer.target === target ? undefined : (MATRIX[`${source}>${finer.target}`] ?? MATRIX[`${resolvedSource}>${finer.target}`])) ??
    (finer.source === source ? undefined : (MATRIX[`${finer.source}>${target}`] ?? MATRIX[`${finer.source}>${resolvedTarget}`])) ??
    MATRIX[`${source}>${target}`] ??
    (source === 'deadLetter' ? undefined : MATRIX[`${resolvedSource}>${target}`]) ??
    MATRIX[`${source}>${resolvedTarget}`] ??
    MATRIX[`${resolvedSource}>${resolvedTarget}`]
  );
}

/**
 * The quick fixes worth offering for one specific edge — `capability`'s own
 * static `quickFix` (if any, e.g. `queue>topic`'s Insert Worker) plus a
 * computed one when the *edge's own* `semantic` no longer fits its (possibly
 * re-pointed) endpoints: an explicit choice is never silently reset (see
 * `isEligibleForReinference` — reconnecting only auto-reclassifies an edge
 * nothing has explicitly claimed), but a one-click way to fix it up is still
 * worth surfacing. Returns `[]` when there's nothing to suggest — the normal
 * case for a `'valid'` pairing whose edge already picked (or was inferred)
 * something in `capability.relations`.
 */
export function quickFixesFor(
  cap: ConnectionCapability | undefined,
  edge: Pick<DraftEdge, 'semantic'>,
): RelationshipQuickFix[] {
  if (!cap) return [];
  const fixes: RelationshipQuickFix[] = [];
  if (cap.quickFix) fixes.push(cap.quickFix);
  if (edge.semantic !== undefined && !cap.relations.includes(edge.semantic) && cap.defaultRelation !== undefined) {
    const label = SEMANTIC_DEFAULTS[cap.defaultRelation].label;
    fixes.push({ id: 'retarget-relation', label: `Use "${label}" instead`, semantic: cap.defaultRelation });
  }
  return fixes;
}

/**
 * Whether a connector between this category pair reads as a single
 * synchronous call — the only shape a request/response pair
 * (`DraftEdge.response`) makes sense on. `'calls'` is the matrix's own
 * marker for exactly this: the pairings whose `defaultRelation` resolves to
 * `'calls'` — `service>service` itself (ambiguous enough to offer `'sync'`
 * as a real behaviour choice), every pairing that resolves to it via
 * `external`/`worker` folding back to `service` (so `service>external`,
 * anything touching a Worker, and so on), and `actor>service`, synchronous
 * by predetermination with no behaviour picker at all — are the only ones
 * this is true for. A pairing predetermined to something else entirely —
 * `service>database`'s `'writes'`, `service>queue`'s `'publishes'`/`'event'`,
 * etc. — reads `false`, even though some of those also have an empty
 * `behaviors` array; emptiness alone doesn't mean "a call," only
 * `defaultRelation` does. Independent of the edge's *current* `kind`;
 * callers combine this with `edge.kind === undefined || edge.kind ===
 * 'sync'` themselves — mirrors how `ExpandedPanel` in `EdgeInspectorPopover.tsx`
 * keeps its own `behaviorMatchesPolicy` separate from `capabilityFor`'s
 * opinion.
 */
export function isSyncPairing(source: NodeCategory, target: NodeCategory): boolean {
  return capabilityFor(source, target)?.defaultRelation === 'calls';
}

/**
 * Whether a fresh connection between these categories should default its
 * reply line on. Narrower than `isSyncPairing` (which also covers
 * `actor>service` — a user may still *manually* add a response there via the
 * inspector's `canHaveResponse` gate). Only two service-shaped boxes talking
 * to each other reads as a request/response conversation by default; a
 * person initiating a call is not itself a service that structurally
 * replies. Scheduler is excluded for the same reason, even though it folds
 * to `service` via `resolved()` like Worker/External/Gateway do — firing on
 * a schedule is fire-and-forget, not a call that waits for a reply. Gateway
 * is deliberately *not* excluded: a reverse proxy genuinely does forward a
 * request and return the response, so `defaultsToResponse('gateway',
 * 'service')` staying `true` is correct, not an oversight. Component↔Component
 * is excluded for the same reason as Scheduler, checked before the `resolved()`
 * fold rather than after: its exact `component>component` matrix row defaults
 * to 'uses', not a call, so a reply line has nothing to be a reply *to*. Nor has a push to a phone
 * (`service>mobileApp`). A Database Proxy answers, as the database behind it does, and neither draws
 * it: with a pooler put in the middle, one plain line to a database must not come back as two.
 */
export function defaultsToResponse(source: NodeCategory, target: NodeCategory): boolean {
  if (source === 'scheduler' || target === 'mobileApp' || target === 'databaseProxy') return false;
  if (source === 'component' && target === 'component') return false;
  return resolved(source) === 'service' && resolved(target) === 'service';
}

/** Service-call controls resolve junctions the same way in the inspector and commands. */
export function isServiceInteraction(graph: GraphLike, edge: DraftEdge): boolean {
  return defaultsToResponse(
    resolveTransparentCategory(graph, edge.source, 'source'),
    resolveTransparentCategory(graph, edge.target, 'target'),
  );
}

/**
 * Which side of an edge a Junction is being resolved as — see
 * `resolveTransparentCategory`. `'source'` looks at what feeds the Junction
 * (its incoming edges); `'target'` looks at what it feeds (its outgoing
 * edges).
 */
export type EdgeEndpointRole = 'source' | 'target';

/** The bits of a `DraftDocument` `resolveTransparentCategory`/`inferredJunctionSemantic`/
 *  `resolveJunctionEndpoint` need — a `DraftDocument` itself, or any other `{ nodes, edges }`
 *  shape, satisfies this structurally. Exported so callers outside this module (the Sequence
 *  Diagram transform) can type a document/graph value they pass to `resolveJunctionEndpoint`. */
export interface GraphLike {
  nodes: readonly DraftNode[];
  edges: readonly DraftEdge[];
}

/**
 * Collect concrete endpoints across the whole Junction chain. Gathering terminals before
 * deciding ambiguity keeps a mixed branch from disappearing behind an unambiguous sibling.
 * An explicit worklist also handles deep imported chains without using the call stack; indexes
 * are built once per traversal rather than scanning all nodes and edges at every Junction.
 */
function junctionEndpoints(
  graph: GraphLike,
  nodeId: string,
  role: EdgeEndpointRole,
  visited: Set<string>,
): DraftNode[] {
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const neighbors = new Map<string, string[]>();
  for (const edge of graph.edges) {
    const from = role === 'source' ? edge.target : edge.source;
    const to = role === 'source' ? edge.source : edge.target;
    const bucket = neighbors.get(from);
    if (bucket) bucket.push(to);
    else neighbors.set(from, [to]);
  }
  const pending = [nodeId];
  const endpoints: DraftNode[] = [];
  while (pending.length > 0) {
    const id = pending.pop()!;
    if (visited.has(id)) continue;
    visited.add(id);
    const node = byId.get(id);
    if (!node) continue;
    if (categoryOf(node) !== 'junction') endpoints.push(node);
    else for (const neighbor of neighbors.get(id) ?? []) pending.push(neighbor);
  }
  return endpoints;
}

/**
 * Resolves what a node "looks like" for connection-capability purposes, seeing straight through
 * any Junction on the way — a Junction organizes topology, it has no semantic identity of its
 * own (see this module's Junction connection spec). A non-Junction node just resolves to its own
 * `categoryOf`. A Junction resolves to whatever real node feeds it on the requested `role`: the
 * categories of the nodes on the other end of its *incoming* edges when asked as a `'source'`
 * (what supplies it), or of its *outgoing* edges' targets when asked as a `'target'` (what it
 * feeds) — walking through any further Junctions on that same side. A single, unambiguous
 * non-Junction category resolves to that category; none, or more than one distinct category,
 * resolves to `'junction'` itself — the module's own existing "no opinion" signal (`capabilityFor`
 * has no matrix entry for it, so callers already fall back to the full, unrestricted vocabulary),
 * which is exactly the "don't guess" behaviour an unfed or ambiguous convergence needs.
 */
export function resolveTransparentCategory(
  graph: GraphLike,
  nodeId: string,
  role: EdgeEndpointRole,
  visited: Set<string> = new Set(),
): NodeCategory {
  const node = graph.nodes.find((n) => n.id === nodeId);
  if (!node) return 'generic';
  const own = categoryOf(node);
  if (own !== 'junction' || visited.has(nodeId)) return own;
  const categories = new Set(junctionEndpoints(graph, nodeId, role, visited).map(categoryOf));
  return categories.size === 1 ? [...categories][0]! : 'junction';
}

/**
 * Node-identity-level sibling of `resolveTransparentCategory`, for callers that need the actual
 * node a Junction chain resolves to, not just its category — the Sequence Diagram transform,
 * which cannot render a Junction as a lifeline and needs to know exactly *which* real node stands
 * in for it. Category and identity remain separate decisions:
 * `resolveTransparentCategory` correctly treats two different concrete nodes of the same category
 * (e.g. two distinct Services) as unambiguous, because category is all a capability lookup needs;
 * an identity-level caller cannot make that same call; two different concrete nodes are a genuine
 * ambiguity it must surface, not collapse. `'resolved'`: exactly one concrete non-Junction node is
 * reachable on `role`'s side, walking through further Junctions across the whole graph.
 * `'unresolved'`: nothing is connected on that side (a dangling Junction). `'ambiguous'`: more than
 * one distinct concrete node is reachable (a genuine fan-in/out from different origins). Both
 * `'unresolved'` and `'ambiguous'` report the Junction's own `nodeId` back, so a caller can fall
 * back to treating the Junction itself as the participant.
 */
export type JunctionEndpointResolution =
  | { status: 'resolved'; nodeId: string }
  | { status: 'unresolved' | 'ambiguous'; nodeId: string };

export function resolveJunctionEndpoint(
  graph: GraphLike,
  nodeId: string,
  role: EdgeEndpointRole,
  visited: Set<string> = new Set(),
): JunctionEndpointResolution {
  const node = graph.nodes.find((n) => n.id === nodeId);
  if (!node) return { status: 'unresolved', nodeId };
  if (categoryOf(node) !== 'junction') return { status: 'resolved', nodeId };
  const endpoints = junctionEndpoints(graph, nodeId, role, visited);
  if (endpoints.length === 1) return { status: 'resolved', nodeId: endpoints[0]!.id };
  return { status: endpoints.length === 0 ? 'unresolved' : 'ambiguous', nodeId };
}

/**
 * The literal `semantic` a Junction's incoming edges converge on, when there is exactly one to
 * converge on — the "smart inheritance" default for a *new* outgoing edge (Junction connection
 * spec, requirement 3). An edge with no `semantic` at all doesn't vote either way; more than one
 * distinct value present (or none present) means there's no clear default — an ambiguous
 * convergence (requirement 4), left for the caller to fall back to the ordinary capability-based
 * default and the user to pick explicitly, same as anywhere else in this module.
 */
export function inferredJunctionSemantic(graph: GraphLike, junctionNodeId: string): EdgeSemantic | undefined {
  const semantics = new Set<EdgeSemantic>();
  for (const e of graph.edges) {
    if (e.target === junctionNodeId && e.semantic !== undefined) semantics.add(e.semantic);
  }
  return semantics.size === 1 ? [...semantics][0] : undefined;
}

type Relationship = { kind?: ConnectorKind; semantic?: EdgeSemantic; async?: boolean };

/**
 * Infers a connector's relationship semantics from what it actually connects
 * — applied uniformly on a fresh `connect()` and, for an eligible connector
 * (see `isEligibleForReinference`), again whenever it's reconnected, so the
 * same node pairing always reads the same way regardless of how the
 * connector got there. A thin wrapper over `capabilityFor`'s default —
 * everything about *which* pairings infer *what* lives in the matrix above,
 * not here.
 */
export function inferRelationship(source: CategorizableNode, target: CategorizableNode): Relationship | undefined {
  if (holdsTheOther(source, target)) return undefined;
  const refined = refinementBetween(source, target);
  if (refined) return refined;
  const found = capabilityFor(categoryOf(source), categoryOf(target));
  if (!found?.defaultRelation) return undefined;
  return { semantic: found.defaultRelation, kind: found.defaultBehavior, async: found.defaultAsync };
}

/** A shape with its place, where the caller has one to give. */
type PlacedNode = Pick<DraftNode, 'type'> & Partial<Pick<DraftNode, 'id' | 'parentId'>>;

/**
 * Whether one of two shapes stands inside the other. An arrow between a Boundary and something it
 * holds goes neither in nor out of it, so nothing is suggested for one. Without `nodes` only the
 * Boundary a shape stands directly in is known, which is what a caller with two shapes can say.
 */
export function holdsTheOther(a: PlacedNode, b: PlacedNode, nodes?: readonly DraftNode[]): boolean {
  if (a.type !== 'group' && b.type !== 'group') return false;
  const inside = (inner: PlacedNode, outer: PlacedNode): boolean => {
    if (outer.type !== 'group' || outer.id === undefined) return false;
    const seen = new Set<string>();
    for (let at = inner.parentId; at && !seen.has(at); at = nodes?.find((node) => node.id === at)?.parentId) {
      if (at === outer.id) return true;
      seen.add(at);
    }
    return false;
  };
  return inside(a, b) || inside(b, a);
}

/**
 * One table feeding another is a pipeline layer refining data (Bronze → Silver → Gold), not a plain
 * copy: `transforms`, where any other Data Store pair keeps `ingests`. Both are Tables because that
 * is the one case where the kind says "a dataset in a pipeline"; an operational database landing in
 * a table is still ingestion.
 *
 * And one the reader decides: a database drawn into a change-data-capture tool (Debezium, AWS DMS, or
 * a shape somebody called a CDC connector: `readsChangeLog`) is its change log being tailed, `cdc`,
 * where any other service reading it is an ordinary read. Only in that direction: the same tool pointed *at* a database may be loading
 * a copy into it.
 *
 * And another: a database proxy known for choosing a database for each query (ProxySQL, MaxScale:
 * `routesQueries`) forwards queries, where any other pools the connections it is given.
 */
export function refinementBetween(source: CategorizableNode, target: CategorizableNode): Relationship | undefined {
  if (source.type === 'database' && target.type === 'service' && categoryOf(source) === 'database' && readsChangeLog(target)) {
    return { semantic: 'cdc' };
  }
  if (categoryOf(source) === 'databaseProxy' && categoryOf(target) === 'database' && routesQueries(source.technology)) {
    return { semantic: 'query' };
  }
  if (source.type !== 'database' || target.type !== 'database') return undefined;
  if (source.databaseKind !== 'table' || target.databaseKind !== 'table') return undefined;
  return { semantic: 'transforms' };
}

/**
 * Whether a connector's `semantic`/`kind` may still be recomputed automatically.
 * `true` for a connector inference has already claimed (`semanticsOrigin ===
 * 'inferred'`) or one that has never had either field touched at all. `false`
 * the moment a user has made an explicit choice — including a connector saved
 * before this field existed that already carries a manually-picked `semantic`
 * or `kind`: no `semanticsOrigin` plus a real value there reads as legacy
 * explicit intent, not as "up for grabs."
 */
export function isEligibleForReinference(edge: DraftEdge): boolean {
  if (edge.semanticsOrigin === 'inferred') return true;
  if (edge.semanticsOrigin === 'explicit') return false;
  return edge.semantic === undefined && edge.kind === undefined;
}

/**
 * The plain relationship caption for an edge as it sits in a document — `relationLabel` with the
 * edge's own endpoint categories, so every text surface that names a connector's relationship
 * (inspector, palette, search) reads in the arrow's direction the same way the canvas caption does.
 * `undefined` when the edge carries no semantic.
 */
export function edgeRelationLabel(graph: Pick<GraphLike, 'nodes'>, edge: Pick<DraftEdge, 'semantic' | 'source' | 'target'>) {
  if (!edge.semantic) return undefined;
  const source = graph.nodes.find((n) => n.id === edge.source);
  const target = graph.nodes.find((n) => n.id === edge.target);
  return relationLabel(edge.semantic, source && categoryOf(source), target && categoryOf(target));
}
