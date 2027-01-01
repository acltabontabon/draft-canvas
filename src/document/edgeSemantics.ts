import type { NodeCategory } from './connectorSemantics';
import type { DraftEdge, EdgeSemantic, ReplicationMode } from './types';

/** A short, editable reply when someone asks to show the return path for the first time. */
export function defaultResponseFor(edge: Pick<DraftEdge, 'semantic' | 'label'>): string {
  if (edge.semantic !== 'http') return 'OK';
  const method = edge.label?.trim().split(/\s+/)[0]?.toUpperCase();
  if (method === 'POST') return '201 Created';
  if (method === 'DELETE') return '204 No Content';
  return '200 OK';
}

/**
 * Convenience defaults for a connection's optional semantic type — label
 * only, deliberately. Node colour already carries the primary semantic
 * weight in this app (Service teal, Database blue, Queue violet); having a
 * semantic also recolour the edge risked making diagrams noisier, not
 * clearer. See the callers in `store/editorStore.ts` for how (and when) this
 * is applied — only to fill an empty label, never to override one, and never
 * touching `accent`.
 *
 * `semantic` (this file), `kind` (`ConnectorKind` — see `edges/kindStyle.ts`),
 * and `async` are three independent dimensions on `DraftEdge`, not layers of
 * one taxonomy: `semantic` is what the connection carries (a label
 * convenience), `kind` is its flow behaviour (sync/async/event/callback/
 * conditional/retry/failure/fallback — visual line treatment), and `async` is
 * the plain solid/dashed line every edge already had. `kind: 'async'`
 * defaults `async` to `true` the same way a semantic defaults a label, but
 * setting one never reads, requires, or implies the other two.
 */
/**
 * The caption text for a connector's relationship — `SEMANTIC_DEFAULTS`'s own label, with one
 * deliberate relabel: a request/response connector (`hasResponse`) whose `semantic` is still the
 * untouched call default reads as "requests" rather than "calls" — the plain word "calls" doesn't
 * say anything the two-line request/response shape doesn't already say, while "requests" names
 * what's actually happening. Display only; `semantic` itself is never changed by this. Once the
 * user picks anything more specific (HTTP, gRPC, Command, Query, Event), that relation's own label
 * shows exactly as it does everywhere else. Shared by both connector renderers (`DraftEdgeView.tsx`
 * and `edges/describe.ts`) so they can't quietly disagree.
 */
export function relationshipCaptionLabel(semantic: EdgeSemantic, options: CaptionOptions = {}): string {
  const { hasResponse, deliveryAttempts, replicationMode, source, target } = options;
  const said = relationLabel(semantic, source, target);
  // Only the plain word: a pair with words of its own ("connects through" a pooler) keeps them.
  if (hasResponse && semantic === 'calls' && said === SEMANTIC_DEFAULTS.calls.label) return 'requests';
  // A protocol-neutral count beats the generic label the moment one is set — "after 3 attempts"
  // says what's actually being modeled without claiming a specific retry mechanism. See
  // `DraftEdge.deliveryAttempts`'s own doc comment for why it isn't called `retryAttempts`.
  if (semantic === 'deadLetters' && deliveryAttempts) return `after ${deliveryAttempts} attempts`;
  // Said only where someone said it, and only of a relation that copies data: "replicates to ·
  // async". A copy with no mode reads as it always did, which is the drawing not saying.
  if (replicationMode && COPYING.has(semantic)) return `${said} · ${replicationMode}`;
  return said;
}

/** A caption said of several: "orders.placed and payments.captured deliver to". */
export function severally(caption: string): string {
  const [verbs, ...rest] = caption.split(' · ');
  // "reads / writes" is two verbs; what follows the first word of each ("delivers to") stays as it is, and
  // so does a caption that is said of either ("read by").
  const said = verbs!.split(' / ').map((verb) => verb.replace(/^\S+/, (word) => {
    if (/[^aeiou]ies$/.test(word)) return `${word.slice(0, -3)}y`;
    if (/(?:ss|sh|ch|x|o)es$/.test(word) && word !== 'caches') return word.slice(0, -2);
    return /[^s]s$/.test(word) ? word.slice(0, -1) : word;
  }));
  return [said.join(' / '), ...rest].join(' · ');
}

/**
 * What a connector actually says on screen: the user's own label when there is one, otherwise the
 * relationship caption the canvas draws for it, otherwise nothing at all.
 *
 * One function because the words have to match wherever they appear — the canvas, the SVG
 * exporter, the presentation bar's caption and its spoken announcement, the Flow panel's step
 * list. Before this, the surfaces away from the canvas read `edge.label` raw, so a connector whose
 * meaning came from its `semantic` announced nothing while the canvas said "writes to".
 *
 * Three things it deliberately is not:
 *
 * - **Not `edgeRelationLabel`** (`connectorSemantics.ts`). That one calls `relationLabel`
 *   directly and so misses both of `relationshipCaptionLabel`'s relabels: a request/response
 *   `calls` connector reads "calls" there and "requests" on the canvas, and a dead-letter route
 *   with `deliveryAttempts` reads "dead-letters to" instead of "after 3 attempts".
 * - **Not junction-transparent.** Neither connector renderer resolves endpoints through a
 *   junction (see `DraftEdgeView.tsx`'s own note), so neither does this — matching what is drawn
 *   is the whole point.
 * - **Not `sequence/label.ts`'s `resolveMessageLabel`.** That one adds two further tiers that
 *   *invent* wording (the capability matrix's default relation, then a bare bucket word) because
 *   a sequence diagram must name every message. A connector that legitimately says nothing must
 *   keep saying nothing here.
 */
export function effectiveConnectorText(
  edge: {
    label?: string;
    semantic?: EdgeSemantic;
    hasResponse?: boolean;
    deliveryAttempts?: number;
    replicationMode?: ReplicationMode;
  },
  endpoints: { source?: NodeCategory; target?: NodeCategory } = {},
): string | undefined {
  const explicit = edge.label?.trim();
  if (explicit) return explicit;
  if (!edge.semantic) return undefined;
  return relationshipCaptionLabel(edge.semantic, {
    hasResponse: edge.hasResponse,
    deliveryAttempts: edge.deliveryAttempts,
    replicationMode: edge.replicationMode,
    source: endpoints.source,
    target: endpoints.target,
  });
}

/**
 * What a caption needs beyond the semantic itself. `source`/`target` are the connector's endpoint
 * categories (resolved through junctions where the caller has the graph) — without them the
 * caption falls back to the active wording, which is right for every arrow a doer starts.
 */
/** The relations that copy data from one store or broker to another (`document/standing.ts`'s `copiesData`). */
const COPYING: ReadonlySet<EdgeSemantic> = new Set<EdgeSemantic>(['replicates', 'syncs', 'cdc']);

export interface CaptionOptions {
  hasResponse?: boolean;
  deliveryAttempts?: number;
  /** Whether a write waits for its copy, where someone said: shown after a copying relation's words. */
  replicationMode?: ReplicationMode;
  source?: NodeCategory;
  target?: NodeCategory;
}

/** Categories that hold data rather than act on it. */
export const STORE_CATEGORIES: ReadonlySet<NodeCategory> = new Set([
  'database',
  'cache',
  'fileSystem',
  'objectStorage',
  'searchIndex',
]);

/** Categories that carry messages rather than act on them. */
export const MESSAGING_CATEGORIES: ReadonlySet<NodeCategory> = new Set(['queue', 'topic', 'stream', 'deadLetter', 'brokerCluster']);

/**
 * A caption reads "source *verb* target", so it has to agree with the arrow. A semantic always
 * means the same relationship — `reads` is "a service reads a store" however the connector is
 * drawn — and when the arrow starts at the verb's *object* instead of its subject, the caption
 * switches to the passive: Database → Service `reads` is "read by", Queue → Worker `consumes` is
 * "consumed by". Display only: `semantic` is never rewritten, so a saved diagram drawn in the
 * data-flow direction reads correctly without touching the document.
 *
 * Verbs a holder performs itself (`deliversTo`, `fansOut`, `deadLetters`, `publishes` from object
 * storage, `replicates`, `syncs`, `cdc`, `transforms`) have no entry: they already read in the
 * arrow's direction.
 */
const PASSIVE: Partial<Record<EdgeSemantic, { label: string; when: 'sourceIsStore' | 'sourceIsMessaging' | 'sourceIsHolder' }>> = {
  reads: { label: 'read by', when: 'sourceIsStore' },
  writes: { label: 'written by', when: 'sourceIsStore' },
  readsWrites: { label: 'read / written by', when: 'sourceIsStore' },
  query: { label: 'queried by', when: 'sourceIsStore' },
  searches: { label: 'searched by', when: 'sourceIsStore' },
  invalidates: { label: 'invalidated by', when: 'sourceIsStore' },
  watches: { label: 'watched by', when: 'sourceIsStore' },
  consumes: { label: 'consumed by', when: 'sourceIsMessaging' },
  ingests: { label: 'ingested by', when: 'sourceIsHolder' },
  indexes: { label: 'indexed by', when: 'sourceIsHolder' },
};

/** Whether a semantic has a passive reading at all — used by tests sweeping the matrix. */
export function hasPassiveReading(semantic: EdgeSemantic): boolean {
  return PASSIVE[semantic] !== undefined;
}

/**
 * Whether a connector drawn from `source` to `target` reads in the passive: the arrow starts at the
 * verb's object, and the doer is at the far end. Reading a flow as a sequence asks the same question
 * to draw the message from the doer (`sequence/build.ts`), so the two can't disagree.
 */
export function passiveApplies(semantic: EdgeSemantic, source?: NodeCategory, target?: NodeCategory): boolean {
  const passive = PASSIVE[semantic];
  if (!passive || source === undefined) return false;
  const isStore = STORE_CATEGORIES.has(source);
  const isMessaging = MESSAGING_CATEGORIES.has(source);
  const applies =
    passive.when === 'sourceIsStore' ? isStore : passive.when === 'sourceIsMessaging' ? isMessaging : isStore || isMessaging;
  // A store feeding another store (`reads` on Database → Database) has no subject on either
  // end to make passive about — keep the active form rather than guess.
  const targetActs = target === undefined || !(STORE_CATEGORIES.has(target) || MESSAGING_CATEGORIES.has(target));
  return applies && (targetActs || passive.when === 'sourceIsHolder');
}

/**
 * "Routes to" is a gateway's word: it picks a destination by path. A load balancer picks an
 * instance of one destination, a proxy has no choice to make at all, and a firewall's is whether to.
 */
const ROUTING_VERBS: Partial<Record<NodeCategory, string>> = {
  loadBalancer: 'distributes to',
  proxy: 'forwards to',
  databaseProxy: 'forwards to',
  firewall: 'filters traffic to',
};

/**
 * What a proxy does for the database behind it. A request is not what it is handed: a pooler is given
 * connections and holds fewer of them open, and a proxy that only passes on is given queries. Said of
 * a store alone; a Proxy in front of a service forwards to it as ever.
 */
const PROXIED_STORE_CAPTIONS: Partial<Record<NodeCategory, { stores: ReadonlySet<NodeCategory>; says: Partial<Record<EdgeSemantic, string>> }>> = {
  databaseProxy: { stores: STORE_CATEGORIES, says: { routes: 'pools connections to', query: 'forwards queries to' } },
  proxy: { stores: new Set(['database']), says: { routes: 'forwards queries to' } },
};

/**
 * What a service does at a Database Proxy, which it reaches the database *through*: "calls PgBouncer"
 * names the one shape in the path the service has nothing to ask of. Always active: a Database Proxy
 * holds no data for a passive to be about.
 */
const THROUGH_A_PROXY: Partial<Record<EdgeSemantic, string>> = {
  calls: 'connects through',
  reads: 'reads through',
  writes: 'writes through',
  readsWrites: 'reads / writes through',
  query: 'queries through',
};

/**
 * What something does with each kind of Artifact, said the way it is said out loud. "Reads from" is
 * true of all of them and tells a reader nothing: a service is *configured by* its config,
 * *authenticates with* a secret and *presents* a certificate, and whatever writes a secret or a
 * certificate *issues* it. It is *built with* a package, which whatever writes it *publishes*; it
 * *conforms to* a schema and is *governed by* a policy, which their owner *defines*; and what
 * `uses` one of those two checks against it: a gateway *validates against* a schema and
 * *enforces* a policy. It *loads* a model, which whatever writes it *trains*, and what `uses` one
 * *runs* it. `passive` is the same relationship with the arrow drawn from the artifact.
 * A plain File keeps the store wording, in both directions.
 */
const ARTIFACT_CAPTIONS: Partial<Record<NodeCategory, Partial<Record<EdgeSemantic, { active: string; passive: string }>>>> = {
  artifact: {
    reads: { active: 'reads', passive: 'read by' },
    writes: { active: 'writes', passive: 'written by' },
    watches: { active: 'watches', passive: 'watched by' },
  },
  config: {
    reads: { active: 'configured by', passive: 'configures' },
    writes: { active: 'writes', passive: 'written by' },
    watches: { active: 'reloads on change', passive: 'watched by' },
  },
  secret: {
    reads: { active: 'authenticates with', passive: 'authenticates' },
    writes: { active: 'issues', passive: 'issued by' },
    watches: { active: 'watches for rotation', passive: 'watched by' },
  },
  certificate: {
    reads: { active: 'presents', passive: 'presented by' },
    writes: { active: 'issues', passive: 'issued by' },
    uses: { active: 'trusts', passive: 'trusted by' },
    watches: { active: 'watches for renewal', passive: 'watched by' },
  },
  package: {
    reads: { active: 'built with', passive: 'built into' },
    writes: { active: 'publishes', passive: 'published by' },
    watches: { active: 'watches for releases', passive: 'watched by' },
  },
  schema: {
    reads: { active: 'conforms to', passive: 'describes' },
    writes: { active: 'defines', passive: 'defined by' },
    uses: { active: 'validates against', passive: 'validates' },
    watches: { active: 'watches for changes', passive: 'watched by' },
  },
  policy: {
    reads: { active: 'governed by', passive: 'governs' },
    writes: { active: 'defines', passive: 'defined by' },
    uses: { active: 'enforces', passive: 'enforced by' },
    watches: { active: 'watches for changes', passive: 'watched by' },
  },
  model: {
    reads: { active: 'loads', passive: 'loaded by' },
    writes: { active: 'trains', passive: 'trained by' },
    uses: { active: 'runs', passive: 'run by' },
    watches: { active: 'watches for new versions', passive: 'watched by' },
  },
};

/** The plain caption for a semantic in the arrow's own direction — no response/attempts wording. */
export function relationLabel(semantic: EdgeSemantic, source?: NodeCategory, target?: NodeCategory): string {
  const proxied = source !== undefined && target !== undefined ? PROXIED_STORE_CAPTIONS[source] : undefined;
  if (proxied?.stores.has(target!) && proxied.says[semantic]) return proxied.says[semantic]!;
  if (target === 'databaseProxy' && THROUGH_A_PROXY[semantic]) return THROUGH_A_PROXY[semantic]!;
  // What a router does with a request is the one thing that tells them apart.
  if (semantic === 'routes' && source !== undefined && ROUTING_VERBS[source]) return ROUTING_VERBS[source];
  const toArtifact = target !== undefined ? ARTIFACT_CAPTIONS[target]?.[semantic] : undefined;
  if (toArtifact) return toArtifact.active;
  // Drawn from the artifact, the arrow starts at the verb's object: the same relationship, passive.
  const fromArtifact = source !== undefined ? ARTIFACT_CAPTIONS[source]?.[semantic] : undefined;
  if (fromArtifact && !(target !== undefined && ARTIFACT_CAPTIONS[target])) return fromArtifact.passive;
  // A CDN or web server in front of a bucket or a disk: it reads them, but what the drawing means
  // is where the content it hands out comes from.
  if (semantic === 'reads' && source === 'proxy' && (target === 'objectStorage' || target === 'fileSystem')) return 'serves from';
  if (passiveApplies(semantic, source, target)) {
    // A stream is read, not drained: every consumer group sees every record, so "consumed by" —
    // a queue's word, one message to one worker — would say the wrong thing about it.
    if (semantic === 'consumes' && source === 'stream') return 'read by';
    return PASSIVE[semantic]!.label;
  }
  return SEMANTIC_DEFAULTS[semantic].label;
}

/**
 * Verbs, in the arrow's direction, that finish the sentence "source … target". A protocol is not a
 * relationship — "HTTP" between two services said what carried the call, never that one called the
 * other — so those name the call and the protocol both.
 */
export const SEMANTIC_DEFAULTS: Record<EdgeSemantic, { label: string }> = {
  http: { label: 'calls over HTTP' },
  grpc: { label: 'calls over gRPC' },
  event: { label: 'emits' },
  command: { label: 'sends command to' },
  query: { label: 'queries' },
  reads: { label: 'reads from' },
  writes: { label: 'writes to' },
  readsWrites: { label: 'reads / writes' },
  publishes: { label: 'publishes to' },
  consumes: { label: 'consumes from' },
  calls: { label: 'calls' },
  dependsOn: { label: 'depends on' },
  uses: { label: 'uses' },
  fansOut: { label: 'fans out to' },
  deliversTo: { label: 'delivers to' },
  ingests: { label: 'ingests' },
  replicates: { label: 'replicates to' },
  cdc: { label: 'streams changes to' },
  syncs: { label: 'syncs to' },
  deadLetters: { label: 'dead-letters to' },
  invalidates: { label: 'invalidates' },
  watches: { label: 'watches' },
  searches: { label: 'searches' },
  indexes: { label: 'indexes into' },
  routes: { label: 'routes to' },
  triggers: { label: 'triggers' },
  implementedBy: { label: 'implemented by' },
  implements: { label: 'implements' },
  compensates: { label: 'compensates' },
  transforms: { label: 'transforms' },
  asks: { label: 'asks' },
  delegates: { label: 'delegates to' },
  escalates: { label: 'escalates to' },
  notifies: { label: 'notifies' },
  enters: { label: 'enters' },
  leaves: { label: 'goes out to' },
};
