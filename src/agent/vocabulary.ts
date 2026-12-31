/**
 * The words an agent uses for shapes, and the native fields each one means.
 *
 * A native shape is a `type` plus a kind field (`serviceKind`, `databaseKind`, …). An agent names it
 * with one word — `api`, `topic`, `person` — because that is how a diagram is described out loud and
 * because it makes a common request readable without a catalog lookup. Every word maps onto native
 * fields and back again; nothing here is a type of its own, and nothing is stored that the editor
 * doesn't already understand.
 */

import { EDGE_SEMANTICS } from '../document/types';
import type {
  ActorKind,
  ArtifactKind,
  BoundaryPreset,
  ComponentKind,
  DatabaseKind,
  DraftNode,
  DraftNodeType,
  EdgeRouting,
  EdgeSemantic,
  QueueKind,
  ServiceKind,
} from '../document/types';

export interface NativeShape {
  type: DraftNodeType;
  serviceKind?: ServiceKind;
  databaseKind?: DatabaseKind;
  queueKind?: QueueKind;
  actorKind?: ActorKind;
  componentKind?: ComponentKind;
  artifactKind?: ArtifactKind;
  deliveryRole?: 'dead-letter';
}

/** Every element type an agent may ask for, with what it is natively. Order is the order capabilities list them in. */
export const ELEMENT_TYPES: Record<string, NativeShape & { summary: string }> = {
  service: { type: 'service', serviceKind: 'generic', summary: 'An application or service (C4: a software system at context level, a container at container level).' },
  api: { type: 'service', serviceKind: 'api', summary: 'A service whose main job is serving an API.' },
  worker: { type: 'service', serviceKind: 'worker', summary: 'A background worker or consumer process.' },
  scheduler: { type: 'service', serviceKind: 'scheduler', summary: 'A scheduled job or cron runner.' },
  gateway: { type: 'service', serviceKind: 'gateway', summary: 'An API gateway or ingress: authenticates, rate-limits and routes by path.' },
  'load-balancer': { type: 'service', serviceKind: 'load-balancer', summary: 'Spreads requests across instances of the same service.' },
  proxy: { type: 'service', serviceKind: 'proxy', summary: 'A reverse or forward proxy, CDN or sidecar: stands in the path and passes traffic along.' },
  'database-proxy': { type: 'service', serviceKind: 'database-proxy', summary: 'A connection pooler or database proxy (PgBouncer, RDS Proxy, ProxySQL): services connect through it and it reaches the database. Not a gateway, and not a CDC connector.' },
  firewall: { type: 'service', serviceKind: 'firewall', summary: 'A firewall or WAF: stands in the path and decides which traffic may pass.' },
  'web-app': { type: 'service', serviceKind: 'web-app', summary: 'What people use in a browser: a site, a single-page app, a portal. The API behind it is an api.' },
  'mobile-app': { type: 'service', serviceKind: 'mobile-app', summary: 'What people use on a phone or a tablet.' },
  function: { type: 'service', serviceKind: 'function', summary: 'A serverless function: code run once for each call or event (Lambda, Cloud Functions).' },
  server: { type: 'service', serviceKind: 'server', summary: 'A machine, real or virtual, when the machine is the point. What runs on one is a service.' },
  internet: { type: 'service', serviceKind: 'internet', summary: 'The network between one side and the other, drawn as a cloud: only where crossing it is part of the story.' },
  'external-system': { type: 'service', serviceKind: 'external', summary: 'A software system outside the one being described.' },
  database: { type: 'database', databaseKind: 'generic', summary: 'A data store, kind unspecified.' },
  'sql-database': { type: 'database', databaseKind: 'sql', summary: 'A relational database.' },
  'nosql-database': { type: 'database', databaseKind: 'nosql', summary: 'A document, key-value or wide-column store.' },
  cache: { type: 'database', databaseKind: 'cache', summary: 'A cache (Redis, Memcached…).' },
  'file-system': { type: 'database', databaseKind: 'file-system', summary: 'A file system or shared volume.' },
  'object-storage': { type: 'database', databaseKind: 'object-storage', summary: 'Object storage (S3, GCS, Blob…).' },
  'search-index': { type: 'database', databaseKind: 'search-index', summary: 'A search index (Elasticsearch, OpenSearch…).' },
  table: { type: 'database', databaseKind: 'table', summary: 'One table, when the tables themselves are the subject.' },
  queue: { type: 'queue', queueKind: 'queue', summary: 'A point-to-point message queue.' },
  topic: { type: 'queue', queueKind: 'topic', summary: 'A publish/subscribe topic (SNS…). A Kafka topic is a stream.' },
  stream: { type: 'queue', queueKind: 'stream', summary: 'An ordered event stream or log (a Kafka topic, Kinesis…).' },
  'dead-letter-queue': { type: 'queue', queueKind: 'queue', deliveryRole: 'dead-letter', summary: 'Where a queue parks the messages it could not deliver: connect it from that queue (a stream consumer parks its own).' },
  person: { type: 'actor', actorKind: 'human', summary: 'A user or role (C4: a person).' },
  'user-group': { type: 'actor', actorKind: 'group', summary: 'A group of people, a team or department.' },
  'external-actor': { type: 'actor', actorKind: 'thirdParty', summary: 'A third party acting on the system (a partner, a payment provider).' },
  'system-actor': { type: 'actor', actorKind: 'system', summary: 'Another system as an actor that starts interactions.' },
  device: { type: 'actor', actorKind: 'device', summary: 'A device (a phone, a sensor, a terminal).' },
  'ai-agent': { type: 'actor', actorKind: 'agent', summary: 'An AI agent or bot acting on the system (an assistant, an autonomous agent, a chatbot).' },
  component: { type: 'component', componentKind: 'generic', summary: 'A component inside a container (C4 component level).' },
  module: { type: 'component', componentKind: 'module', summary: 'A module or package.' },
  adapter: { type: 'component', componentKind: 'adapter', summary: 'An adapter (hexagonal architecture).' },
  port: { type: 'component', componentKind: 'port', summary: 'A port (hexagonal architecture).' },
  file: { type: 'artifact', artifactKind: 'file', summary: 'A file that matters to the story (an export, a report, a Dockerfile). Read or written, never called.' },
  config: { type: 'artifact', artifactKind: 'config', summary: 'Configuration a service starts with or reloads (a YAML file, env vars, feature flags).' },
  secret: { type: 'artifact', artifactKind: 'secret', summary: 'A secret a service is handed (an API key, a token, a private key).' },
  certificate: { type: 'artifact', artifactKind: 'certificate', summary: 'A certificate a service presents or trusts (TLS, mTLS, a CA).' },
  package: { type: 'artifact', artifactKind: 'package', summary: 'Code built once and shipped into what depends on it (a shared library, an SDK, a container image). Not a module inside one service.' },
  schema: { type: 'artifact', artifactKind: 'schema', summary: 'The agreed shape of an API or a message (an OpenAPI description, a protobuf file, an event schema). One side defines it, the others conform.' },
  policy: { type: 'artifact', artifactKind: 'policy', summary: 'A rule that grants or denies (an IAM role, an RBAC rule, a network policy). Governs what it is attached to.' },
  model: { type: 'artifact', artifactKind: 'model', summary: 'A trained model that is loaded and run (a classifier, an embedding model, model weights). A hosted model you call is an external-system; one that acts on its own is an ai-agent.' },
  junction: { type: 'ellipse', summary: 'A small routing point where connectors meet or split; with a link, one point drawn in several places, which people travel between.' },
};

/** The words agents reach for without looking anything up, mapped to the real ones. */
const ALIASES: Record<string, string> = {
  microservice: 'service',
  application: 'service',
  app: 'service',
  backend: 'service',
  frontend: 'web-app',
  spa: 'web-app',
  lambda: 'function',
  consumer: 'worker',
  job: 'scheduler',
  cron: 'scheduler',
  lb: 'load-balancer',
  'reverse-proxy': 'proxy',
  'forward-proxy': 'proxy',
  cdn: 'proxy',
  'connection-pooler': 'database-proxy',
  pooler: 'database-proxy',
  'db-proxy': 'database-proxy',
  waf: 'firewall',
  sidecar: 'proxy',
  ingress: 'gateway',
  artifact: 'file',
  configuration: 'config',
  'config-file': 'config',
  key: 'secret',
  credential: 'secret',
  cert: 'certificate',
  library: 'package',
  sdk: 'package',
  'container-image': 'package',
  'docker-image': 'package',
  contract: 'schema',
  'api-spec': 'schema',
  openapi: 'schema',
  protobuf: 'schema',
  'iam-role': 'policy',
  'iam-policy': 'policy',
  rbac: 'policy',
  'network-policy': 'policy',
  'ml-model': 'model',
  'embedding-model': 'model',
  weights: 'model',
  'api-gateway': 'gateway',
  external: 'external-system',
  'external-service': 'external-system',
  'software-system': 'service',
  system: 'service',
  db: 'database',
  datastore: 'database',
  'data-store': 'database',
  sql: 'sql-database',
  postgres: 'sql-database',
  mysql: 'sql-database',
  nosql: 'nosql-database',
  'document-store': 'nosql-database',
  redis: 'cache',
  s3: 'object-storage',
  bucket: 'object-storage',
  elasticsearch: 'search-index',
  'message-queue': 'queue',
  sqs: 'queue',
  sns: 'topic',
  'kafka-topic': 'stream',
  kafka: 'stream',
  'event-stream': 'stream',
  dlq: 'dead-letter-queue',
  user: 'person',
  actor: 'person',
  human: 'person',
  team: 'user-group',
  'third-party': 'external-actor',
  agent: 'ai-agent',
  'ai-assistant': 'ai-agent',
  assistant: 'ai-agent',
  bot: 'ai-agent',
  chatbot: 'ai-agent',
  llm: 'ai-agent',
  // What a part is called by people who have not seen this list: each read as the nearest thing here.
  mobile: 'mobile-app',
  ios: 'mobile-app',
  'ios-app': 'mobile-app',
  android: 'mobile-app',
  'android-app': 'mobile-app',
  web: 'web-app',
  website: 'web-app',
  browser: 'web-app',
  ui: 'web-app',
  portal: 'web-app',
  client: 'service',
  monolith: 'service',
  serverless: 'function',
  cloud: 'internet',
  vm: 'server',
  'virtual-machine': 'server',
  'virtual-server': 'server',
  'physical-server': 'server',
  host: 'server',
  pubsub: 'topic',
  'event-bus': 'topic',
  storage: 'object-storage',
  warehouse: 'sql-database',
  customer: 'person',
  admin: 'person',
  'identity-provider': 'external-system',
  idp: 'external-system',
  saas: 'external-system',
  // Named by the product, or by a word for the same thing: each refused a whole diagram once.
  webapp: 'web-app',
  dashboard: 'web-app',
  graphql: 'api',
  bff: 'service',
  auth: 'service',
  nginx: 'proxy',
  pgbouncer: 'database-proxy',
  proxysql: 'database-proxy',
  'rds-proxy': 'database-proxy',
  debezium: 'worker',
  'cdc-connector': 'worker',
  'source-connector': 'worker',
  'sink-connector': 'worker',
  etl: 'worker',
  batch: 'worker',
  faas: 'function',
  postgresql: 'sql-database',
  mariadb: 'sql-database',
  oracle: 'sql-database',
  sqlite: 'sql-database',
  snowflake: 'sql-database',
  bigquery: 'sql-database',
  redshift: 'sql-database',
  mongodb: 'nosql-database',
  mongo: 'nosql-database',
  dynamodb: 'nosql-database',
  cassandra: 'nosql-database',
  'key-value-store': 'nosql-database',
  'vector-store': 'database',
  memcached: 'cache',
  opensearch: 'search-index',
  'data-lake': 'object-storage',
  datalake: 'object-storage',
  rabbitmq: 'queue',
  eventbus: 'topic',
  eventbridge: 'topic',
  kinesis: 'stream',
  secrets: 'secret',
  'feature-flags': 'config',
};

/**
 * What a relationship means, by the words an agent writes for it. Only a word with one reading is
 * here: "sends" may be a call, a command or an event, so it is still asked about.
 */
const SEMANTIC_ALIASES: Readonly<Record<string, EdgeSemantic>> = {
  call: 'calls',
  invoke: 'calls',
  invokes: 'calls',
  requests: 'calls',
  use: 'uses',
  https: 'http',
  rest: 'http',
  read: 'reads',
  queries: 'query',
  write: 'writes',
  stores: 'writes',
  persists: 'writes',
  'reads-writes': 'readsWrites',
  'read-write': 'readsWrites',
  'reads-and-writes': 'readsWrites',
  publish: 'publishes',
  produces: 'publishes',
  emits: 'publishes',
  consume: 'consumes',
  subscribes: 'consumes',
  'subscribes-to': 'consumes',
  subscribesto: 'consumes',
  'listens-to': 'consumes',
  'depends-on': 'dependsOn',
  'delivers-to': 'deliversTo',
  delivers: 'deliversTo',
  'routes-to': 'routes',
  trigger: 'triggers',
  'replicates-to': 'replicates',
};

/** The semantic a word names: itself, or the one it is another word for. */
export function semanticNameOf(word: string): EdgeSemantic | undefined {
  if ((EDGE_SEMANTICS as readonly string[]).includes(word)) return word as EdgeSemantic;
  const key = word.trim().toLowerCase().replace(/[\s_]+/g, '-');
  return Object.hasOwn(SEMANTIC_ALIASES, key) ? SEMANTIC_ALIASES[key] : EDGE_SEMANTICS.find((name) => name.toLowerCase() === key);
}

export const ELEMENT_TYPE_NAMES = Object.keys(ELEMENT_TYPES);

/** Other words an agent may use for a type; `resolveType` accepts them, the schema's enum does not list them. */
export const ELEMENT_TYPE_ALIASES: readonly string[] = Object.keys(ALIASES);

/** The real type a word names outright: its own name, or one of the other words for it. */
function namedType(key: string): string | undefined {
  // Own keys only: "constructor" or "__proto__" from an agent is not a type.
  return Object.hasOwn(ELEMENT_TYPES, key) ? key : Object.hasOwn(ALIASES, key) ? ALIASES[key] : undefined;
}

/**
 * The type a word names, as `typeNameOf` reads it: outright, or by the noun it ends in. An agent
 * that has not looked the types up writes what the thing is called where it comes from
 * ("mobile-app", "orders-db", "payments-api", "notification worker"), and the last word of that is
 * nearly always a type or another word for one. Refusing it cost a round trip to learn that a
 * payments API is an api; the longest ending that is a type is what it is drawn as. Except that what
 * is called some kind of server ("auth-server", "web-server") is software that serves, and only the
 * word by itself is the machine; and that somebody's cloud ("aws-cloud", "private-cloud") is where
 * things run, a boundary, and never the network between them.
 */
export function typeNameOf(word: string): string | undefined {
  const parts = word.trim().toLowerCase().replace(/[\s_]+/g, '-').split('-').filter(Boolean);
  for (let from = 0; from < parts.length; from += 1) {
    const ending = parts.slice(from).join('-');
    const named = from > 0 && ending === 'cloud' ? undefined : namedType(ending);
    if (named) return named === 'server' && from > 0 ? 'service' : named;
    // "external-api", "third-party-crm": whatever it ends in, it is somebody else's system first.
    if (from === 0 && parts.length > 1 && (parts[0] === 'external' || (parts[0] === 'third' && parts[1] === 'party'))) return 'external-system';
  }
  return undefined;
}

export function resolveType(word: string): NativeShape | undefined {
  const named = typeNameOf(word);
  const direct = named === undefined ? undefined : ELEMENT_TYPES[named];
  if (!direct) return undefined;
  const { summary: _summary, ...shape } = direct;
  return shape;
}

/**
 * Up to three real type names a refused word may be a slip of, nearest first. Only near ones: with
 * no limit "nginx" was answered "did you mean ai-agent, person, api?", and an agent took one of them.
 */
export function suggestTypes(word: string): string[] {
  const key = word.trim().toLowerCase();
  const near = Math.min(3, Math.floor(key.length / 3));
  const scored = [...ELEMENT_TYPE_NAMES, ...Object.keys(ALIASES)]
    .filter((name) => Math.abs(name.length - key.length) <= near)
    .map((name) => ({ name, d: distance(key, name) }))
    .filter(({ d }) => d <= near);
  scored.sort((a, b) => a.d - b.d || (a.name < b.name ? -1 : 1));
  const out: string[] = [];
  for (const { name } of scored) {
    const real = ELEMENT_TYPES[name] ? name : ALIASES[name];
    if (real && !out.includes(real)) out.push(real);
    if (out.length === 3) break;
  }
  return out;
}

/** Edit distance between two words: how many letters to add, drop or change. */
export function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let previous = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const current = row[j] as number;
      row[j] = Math.min(current + 1, (row[j - 1] as number) + 1, (previous as number) + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = current;
    }
  }
  return row[b.length] as number;
}

/** A table rather than a chain of conditions, so a new actor kind can't fall through to "device". */
const ACTOR_TYPE_NAMES: Record<ActorKind, string> = {
  human: 'person',
  group: 'user-group',
  thirdParty: 'external-actor',
  system: 'system-actor',
  device: 'device',
  agent: 'ai-agent',
};

/** The agent's word for a native shape — the inverse of `resolveType`, used when reading. */
export function typeWordOf(node: DraftNode): string {
  switch (node.type) {
    case 'service':
      return node.serviceKind === 'external' ? 'external-system' : node.serviceKind && node.serviceKind !== 'generic' ? node.serviceKind : 'service';
    case 'database': {
      const kind = node.databaseKind ?? 'generic';
      if (kind === 'generic') return 'database';
      if (kind === 'sql') return 'sql-database';
      if (kind === 'nosql') return 'nosql-database';
      return kind;
    }
    case 'queue':
      if (node.deliveryRole === 'dead-letter') return 'dead-letter-queue';
      return node.queueKind ?? 'queue';
    case 'actor': {
      const kind = node.actorKind ?? 'human';
      return ACTOR_TYPE_NAMES[kind];
    }
    case 'component':
      return node.componentKind && node.componentKind !== 'generic' ? node.componentKind : 'component';
    case 'artifact':
      return node.artifactKind ?? 'file';
    case 'ellipse':
      return 'junction';
    default:
      return node.type;
  }
}

/** Boundary kinds, by the names agents use. Only `system` is a C4 software-system boundary. */
export const GROUP_KINDS: Record<string, { preset: BoundaryPreset; summary: string }> = {
  system: { preset: 'system', summary: 'A software system boundary (C4): what is inside is part of that system.' },
  domain: { preset: 'domain', summary: 'A business domain or bounded context.' },
  network: { preset: 'network', summary: 'A network (VPC, VNet, DMZ).' },
  zone: { preset: 'zone', summary: 'An availability zone.' },
  subnet: { preset: 'subnet', summary: 'A subnet, when nobody said whether the internet reaches it.' },
  'public-subnet': { preset: 'public-subnet', summary: 'A subnet the internet reaches.' },
  'private-subnet': { preset: 'private-subnet', summary: 'A subnet nothing outside reaches directly.' },
  cluster: { preset: 'cluster', summary: 'Machines working as one: a managed Kafka (technology "Amazon MSK") holding its topics as elements of type stream, Kubernetes holding services and namespaces (a group each), or a connector runtime (technology "Kafka Connect") holding CDC connectors. Takes technology, and replicas for its brokers or nodes.' },
  deployment: { preset: 'deployment', summary: 'A deployment environment (a region, a cloud account, a host).' },
  group: { preset: 'group', summary: 'A plain visual grouping, with only the meaning its name gives it (a Kubernetes namespace, a team).' },
  boundary: { preset: 'boundary', summary: 'A titled boundary with no preset caption.' },
};

export function groupKindOf(preset: BoundaryPreset | undefined): string {
  return preset ?? 'boundary';
}

export const NOTE_KIND_NAMES = ['note', 'question', 'warning', 'decision'] as const;

/**
 * What a note in a request may be, as reads report it: one of the note kinds, a code snippet
 * (`code`, the editor's Code card) or a plain label (`label`, the editor's Text element). All three
 * attach to what they are about, or stand on the canvas, exactly as the editor's cards do.
 */
export const NOTE_FORM_NAMES = [...NOTE_KIND_NAMES, 'code', 'label'] as const;

/** A connector's line, by the names the inspector shows (Stepped, Curved, Straight). */
export const LINE_STYLES = { stepped: 'smoothstep', curved: 'bezier', straight: 'straight' } as const satisfies Record<string, EdgeRouting>;
export type LineStyleName = keyof typeof LINE_STYLES;
export const LINE_STYLE_NAMES = Object.keys(LINE_STYLES) as LineStyleName[];

export function lineStyleOf(routing: EdgeRouting): LineStyleName {
  return (Object.entries(LINE_STYLES) as [LineStyleName, EdgeRouting][]).find(([, native]) => native === routing)?.[0] ?? 'stepped';
}
