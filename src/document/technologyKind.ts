/**
 * The technology fixes the kind: Redis on a Data Store is a cache, Kafka on a Queue is a stream,
 * Stripe on a Service is something outside the system. A short table of product names, matched the
 * way an outage's product facts match them (`traffic/technology.ts`): the product on its own, with an
 * optional version or parenthetical ("PostgreSQL 16", "Redis (sessions)"), never a stack of several
 * products or a phrase that merely mentions one ("Kafka client").
 */

import type { DatabaseKind, DraftNode, QueueKind, ServiceKind } from './types';

type KindPatch =
  | { type: 'service'; serviceKind: ServiceKind }
  | { type: 'database'; databaseKind: DatabaseKind }
  | { type: 'queue'; queueKind: QueueKind };

// Maps, not plain objects: the key is text the person typed, and "constructor", "__proto__" or
// "toString" on a plain `{}` table finds Object.prototype's function, which then lands in
// `databaseKind` and makes the file impossible to structured-clone (every autosave failed).
const DATABASE = new Map<string, DatabaseKind>();
const QUEUE = new Map<string, QueueKind>();
const SERVICE = new Map<string, ServiceKind>();

function add<K extends string>(table: Map<string, K>, kind: K, names: string[]) {
  for (const name of names) table.set(name, kind);
}

add(DATABASE, 'cache', [
  'redis', 'memcached', 'valkey', 'keydb', 'dragonfly', 'dragonflydb', 'hazelcast', 'elasticache', 'amazon elasticache',
  'aws elasticache', 'memorystore', 'google memorystore', 'azure cache for redis', 'upstash', 'momento',
]);
add(DATABASE, 'sql', [
  'postgresql', 'postgres', 'mysql', 'mariadb', 'sql server', 'microsoft sql server', 'mssql', 'oracle', 'oracle database',
  'sqlite', 'cockroachdb', 'cockroach labs', 'amazon rds', 'aws rds', 'cloud sql', 'google cloud sql', 'aurora',
  'amazon aurora', 'aws aurora', 'azure sql', 'azure sql database', 'spanner', 'cloud spanner', 'google cloud spanner',
  'tidb', 'yugabytedb', 'yugabyte', 'planetscale', 'vitess', 'supabase', 'neon', 'turso', 'timescale', 'timescaledb',
  'singlestore', 'db2', 'ibm db2', 'duckdb',
]);
// Everything that is a system of record without being relational: document, wide-column, key-value,
// graph and time-series stores alike. The kind says "not SQL"; the logo says which.
add(DATABASE, 'nosql', [
  'mongodb', 'mongo', 'dynamodb', 'amazon dynamodb', 'aws dynamodb', 'cassandra', 'apache cassandra', 'couchbase',
  'couchdb', 'firestore', 'cloud firestore', 'cosmos db', 'azure cosmos db', 'cosmosdb', 'scylladb', 'scylla',
  'documentdb', 'amazon documentdb', 'bigtable', 'google bigtable', 'cloud bigtable', 'hbase', 'apache hbase', 'neo4j',
  'amazon neptune', 'neptune', 'arangodb', 'dgraph', 'surrealdb', 'fauna', 'influxdb', 'amazon timestream',
  'timestream', 'etcd',
]);
add(DATABASE, 'object-storage', [
  's3', 'amazon s3', 'aws s3', 'gcs', 'google cloud storage', 'cloud storage', 'azure blob storage', 'azure blob', 'minio',
  'cloudflare r2', 'r2', 'backblaze', 'backblaze b2', 'wasabi', 'digitalocean spaces', 'ceph',
]);
// A hierarchy of files something mounts, as opposed to a bucket something calls.
add(DATABASE, 'file-system', [
  'efs', 'amazon efs', 'aws efs', 'nfs', 'hdfs', 'apache hadoop', 'hadoop', 'azure files', 'filestore',
  'google filestore', 'fsx', 'amazon fsx', 'glusterfs', 'smb', 'sftp', 'ftp',
]);
// A vector database is a search index: it is built from the data and asked for the nearest matches.
add(DATABASE, 'search-index', [
  'elasticsearch', 'opensearch', 'amazon opensearch', 'algolia', 'meilisearch', 'solr', 'apache solr', 'typesense',
  'elastic', 'azure ai search', 'azure cognitive search', 'pinecone', 'qdrant', 'weaviate', 'milvus', 'chroma',
  'chromadb', 'pgvector',
]);
// Data platforms: a lakehouse or warehouse table, the job that refines it, and what schedules it.
add(DATABASE, 'table', [
  'delta lake', 'delta', 'delta table', 'apache iceberg', 'iceberg', 'apache hudi', 'hudi', 'snowflake', 'bigquery',
  'google bigquery', 'redshift', 'amazon redshift', 'azure synapse', 'synapse', 'clickhouse', 'unity catalog',
  'apache druid', 'druid', 'apache pinot', 'pinot', 'apache hive', 'hive',
  'teradata', 'microsoft fabric',
]);
// A topic hands each message to whoever subscribes and is done with it. SNS, Pub/Sub and an event
// bus work that way; so does a broker with no log behind it (core NATS, MQTT).
add(QUEUE, 'topic', [
  'sns', 'amazon sns', 'aws sns', 'pub/sub', 'pubsub', 'google pub/sub', 'cloud pub/sub', 'eventbridge',
  'amazon eventbridge', 'aws eventbridge', 'event grid', 'azure event grid', 'pulsar', 'apache pulsar', 'nats', 'nats.io',
  'mqtt', 'mosquitto', 'eclipse mosquitto', 'emqx', 'hivemq', 'redis pub/sub', 'redis pubsub', 'aws iot core', 'iot core',
]);
// A stream is a retained log each consumer group reads at its own pace, from its own offset. That is
// what a Kafka topic is, whatever Kafka calls it: nothing is delivered and nothing is used up, which
// is why its consumers are "read by" and why it, not a queue per consumer, is what holds an outage.
// Kafka was filed under Topic once, by its own word for a log; the agent skill always said Stream.
add(QUEUE, 'stream', [
  'kafka', 'apache kafka', 'amazon msk', 'aws msk', 'confluent', 'redpanda', 'kinesis', 'amazon kinesis', 'aws kinesis',
  'kinesis data streams', 'event hubs', 'azure event hubs', 'redis streams', 'nats jetstream', 'jetstream',
  'dynamodb streams',
]);
add(QUEUE, 'queue', [
  'sqs', 'amazon sqs', 'aws sqs', 'rabbitmq', 'rabbit mq', 'activemq', 'apache activemq', 'service bus', 'azure service bus',
  'amazon mq', 'ibm mq', 'azure queue storage', 'cloud tasks', 'google cloud tasks', 'beanstalkd', 'bullmq',
]);
// Someone else's system, reached over their API: payments, identity, messaging, the model provider.
add(SERVICE, 'external', [
  'stripe', 'twilio', 'auth0', 'okta', 'sendgrid', 'paypal', 'mailgun', 'plaid', 'adyen', 'braintree', 'postmark',
  'klarna', 'square', 'razorpay', 'wise', 'clerk', 'mailchimp', 'hubspot', 'salesforce', 'zendesk', 'intercom',
  'shopify', 'slack', 'github', 'openai', 'anthropic', 'segment', 'datadog', 'sentry', 'pagerduty', 'google maps',
  'amazon ses', 'aws ses', 'ses',
]);
add(SERVICE, 'worker', [
  'spark', 'apache spark', 'databricks', 'auto loader', 'delta live tables', 'dlt', 'lakeflow', 'dbt', 'flink', 'apache flink',
  'aws glue', 'glue', 'dataflow', 'google dataflow', 'apache beam', 'beam', 'celery', 'sidekiq', 'resque', 'hangfire',
  'kafka streams', 'kafka connect', 'logstash', 'fluentd', 'fluent bit', 'apache nifi', 'nifi', 'airbyte', 'aws batch',
  'apache storm', 'storm',
]);
// What reads a database's own change log and passes each change on (`tailsChangeLog`).
const LOG_TAILERS = [
  'debezium', 'maxwell', 'aws dms', 'dms', 'aws database migration service', 'database migration service', 'datastream',
  'google datastream', 'goldengate', 'oracle goldengate', 'qlik replicate', 'striim',
];
add(SERVICE, 'worker', LOG_TAILERS);
add(SERVICE, 'scheduler', [
  'airflow', 'apache airflow', 'databricks workflows', 'lakeflow jobs', 'dagster', 'prefect', 'cron', 'quartz',
  'cloud scheduler', 'google cloud scheduler', 'eventbridge scheduler', 'amazon eventbridge scheduler', 'kubernetes cronjob',
  'cronjob', 'argo workflows', 'luigi',
]);
add(SERVICE, 'external', ['fivetran']);
add(SERVICE, 'gateway', [
  'kong', 'api gateway', 'amazon api gateway', 'aws api gateway', 'apigee', 'azure api management', 'tyk', 'krakend',
  'zuul', 'spring cloud gateway', 'apollo router', 'apollo gateway', 'aws appsync', 'appsync', 'ambassador', 'emissary',
]);
// What stands in front of services and spreads traffic across their instances, and what stands in
// the path and passes it along. Products that do several of these jobs are filed under the one they
// are best known for; the kind is one click away when a diagram means another.
add(SERVICE, 'load-balancer', [
  'haproxy', 'elb', 'aws elb', 'elastic load balancing', 'alb', 'aws alb', 'application load balancer', 'nlb', 'aws nlb',
  'network load balancer', 'azure load balancer', 'cloud load balancing', 'google cloud load balancing', 'f5', 'metallb',
  'azure application gateway', 'azure front door',
]);
add(SERVICE, 'proxy', [
  'nginx', 'envoy', 'traefik', 'caddy', 'squid', 'varnish', 'cloudflare', 'cloudfront', 'amazon cloudfront', 'aws cloudfront',
  'fastly', 'akamai', 'istio', 'linkerd', 'bunny.net', 'bunny cdn', 'azure cdn', 'cloud cdn', 'google cloud cdn', 'ngrok',
]);
// What speaks a database's own protocol and stands in front of one. These two lists were part of the
// one above, where PgBouncer was the same thing as nginx and its line to PostgreSQL was called unusual.
add(SERVICE, 'database-proxy', [
  'pgbouncer', 'pgcat', 'pgdog', 'pgpool', 'pgpool-ii', 'odyssey', 'yandex odyssey', 'supavisor', 'rds proxy', 'amazon rds proxy',
  'aws rds proxy', 'hyperdrive', 'cloudflare hyperdrive', 'prisma accelerate', 'twemproxy',
]);
// Of them, the ones that choose a database for each query, or only carry it there (`routesQueries`).
const QUERY_ROUTERS = [
  'proxysql', 'maxscale', 'mariadb maxscale', 'mysql router', 'vtgate', 'cloud sql auth proxy', 'google cloud sql auth proxy',
];
add(SERVICE, 'database-proxy', QUERY_ROUTERS);
// Code run for each request or event by somebody else's machines, and nothing to run it on in sight.
add(SERVICE, 'function', [
  'lambda', 'aws lambda', 'azure functions', 'google cloud functions', 'cloud functions', 'cloudflare workers',
  'firebase functions', 'supabase edge functions', 'netlify functions', 'vercel functions', 'openfaas', 'knative',
]);
// What inspects traffic and stops some of it: network firewalls, and the web ones sold as a service.
add(SERVICE, 'firewall', [
  'aws waf', 'waf', 'azure firewall', 'aws network firewall', 'azure waf', 'cloudflare waf', 'cloud armor', 'google cloud armor',
  'palo alto networks', 'palo alto', 'fortinet', 'fortigate', 'pfsense', 'opnsense', 'modsecurity', 'imperva', 'sophos',
]);
// Machines, and only machines: Tomcat is what a service of somebody's runs in, not the thing drawn.
add(SERVICE, 'server', [
  'ec2', 'amazon ec2', 'aws ec2', 'compute engine', 'google compute engine', 'azure virtual machines', 'azure vm',
  'digitalocean droplet', 'proxmox', 'vmware esxi',
]);
// What only ever draws something for a person to use, in a browser or on a phone. A language or a
// server framework says nothing of the kind: Spring Boot is what a Service is built with.
add(SERVICE, 'web-app', [
  'react', 'next.js', 'nextjs', 'vue.js', 'vue', 'vuejs', 'nuxt', 'nuxt.js', 'angular', 'angularjs', 'svelte', 'sveltekit', 'solid',
  'solidjs', 'preact', 'ember.js', 'ember', 'remix', 'gatsby', 'astro', 'alpine.js',
]);
add(SERVICE, 'mobile-app', [
  'react native', 'flutter', 'swiftui', 'jetpack compose', 'expo', 'ionic', 'capacitor', 'android', 'ios', 'xamarin', '.net maui', 'kotlin multiplatform',
]);

/** The product a technology names on its own: lower case, single-spaced, without a trailing
 *  version ("16", "v3.2") or parenthetical. `null` for a stack ("Kafka + Redis", "Go, Postgres"). */
export function productOf(technology: string): string | null {
  let text = technology.trim().toLowerCase().replace(/\s+/g, ' ');
  text = text.replace(/\s*\([^)]*\)\s*$/, '');
  text = text.replace(/\s+v?\d+(?:\.\d+)*$/, '');
  if (!text || /[+,&;|]|\band\b|\bwith\b/.test(text)) return null;
  return text;
}

/**
 * Whether a Service's technology is a change-data-capture tool: something that tails a database's
 * log rather than querying it, so the arrow from that database is its changes streaming out
 * (`connectorSemantics.ts`'s `refinementBetween`).
 */
export function tailsChangeLog(technology: string | undefined): boolean {
  const product = technology ? productOf(technology) : null;
  return product !== null && LOG_TAILERS.includes(product);
}

/** A name that says what its shape does with a database, where no technology does. */
const CHANGE_CAPTURE_NAME = /\b(cdc|change[\s-]data[\s-]capture|debezium)\b/i;

/**
 * Whether a shape is drawn as the reader of a database's change log: by its technology, or by a name
 * that says so in as many words. Kafka Connect is neither. It hosts connectors that read tables,
 * files and APIs as readily as a log, so a Worker that is only that much says nothing about how it
 * reads.
 */
export function readsChangeLog(node: { text?: string; technology?: string }): boolean {
  return tailsChangeLog(node.technology) || CHANGE_CAPTURE_NAME.test(node.text ?? '');
}

/** A name that says which end of a pipeline a connector is. */
const PIPELINE_END_NAME = /\b(source|sink)[\s-]connector\b/i;

/**
 * Which end of a pipeline a shape is, for what is worth offering next to it: one that brings data in
 * leads to a topic, one that takes it out leads to a store. What reads a change log always brings it
 * in. Said by the shape's name otherwise, since the same product runs both, so this is asked to make
 * an offer and never to decide what a connection means.
 */
export function pipelineEnd(node: { text?: string; technology?: string }): 'source' | 'sink' | undefined {
  const named = PIPELINE_END_NAME.exec(node.text ?? '')?.[1]?.toLowerCase();
  if (named === 'source' || named === 'sink') return named;
  return readsChangeLog(node) ? 'source' : undefined;
}

/** Whether a database proxy is known for sending each query to a database of its choosing, not for pooling connections. */
export function routesQueries(technology: string | undefined): boolean {
  const product = technology ? productOf(technology) : null;
  return product !== null && QUERY_ROUTERS.includes(product);
}

/** The kind `technology` implies for a shape of `type`, if this table knows one. */
export function kindForTechnology(type: DraftNode['type'], technology: string | undefined): KindPatch | null {
  if (!technology) return null;
  const product = productOf(technology);
  if (!product) return null;
  if (type === 'database') {
    const databaseKind = DATABASE.get(product);
    if (databaseKind) return { type, databaseKind };
  }
  if (type === 'queue') {
    const queueKind = QUEUE.get(product);
    if (queueKind) return { type, queueKind };
  }
  if (type === 'service') {
    const serviceKind = SERVICE.get(product);
    if (serviceKind) return { type, serviceKind };
  }
  return null;
}

/**
 * The shape a technology is, where this table knows it on its own: Kafka is a Queue (a stream), Redis
 * a Data Store (a cache), Stripe a Service (external). `null` for a technology that is what shapes
 * are built with rather than a shape itself (Go, Spring Boot), or one the table has never heard of.
 */
export function shapeForTechnology(technology: string | undefined): KindPatch | null {
  return kindForTechnology('database', technology) ?? kindForTechnology('queue', technology) ?? kindForTechnology('service', technology);
}

const DEFAULT_KIND = { service: 'generic', database: 'generic', queue: 'queue' } as const;

/**
 * What a new shape of `type` made *as* a technology starts with: the technology, and the kind it
 * implies — marked as following the technology, exactly as if the shape had been drawn first and
 * the technology typed onto it, so changing the technology later still moves the kind.
 */
export function technologyStart(
  type: DraftNode['type'],
  technology: string,
): { technology: string } & Partial<Pick<DraftNode, 'serviceKind' | 'databaseKind' | 'queueKind'>> & { kindOrigin?: 'technology' } {
  return { technology, ...technologyKindPatch({ type } as DraftNode, technology) };
}

/**
 * The kind fields a technology change should write, or `null` to leave the kind alone. A kind is
 * only ever moved off its type's default, off a kind an earlier technology set
 * (`kindOrigin: 'technology'`), or off one a suggestion inferred from the view around it
 * (`'inferred'`) — never off one the person picked. Clearing or replacing that technology with one
 * this table doesn't know puts a technology's kind back to the default; an inferred one stays.
 * A dead-letter queue stays a queue: that role only belongs to one.
 */
/** What a technology writes: a kind, and that the technology chose it (or nothing, when it is the default). */
export type TechnologyKindPatch = Partial<Pick<DraftNode, 'serviceKind' | 'databaseKind' | 'queueKind'>> & { kindOrigin?: 'technology' };

export function technologyKindPatch(node: DraftNode, technology: string | undefined): TechnologyKindPatch | null {
  if (node.type !== 'service' && node.type !== 'database' && node.type !== 'queue') return null;
  if (node.deliveryRole) return null;
  const field = node.type === 'service' ? 'serviceKind' : node.type === 'database' ? 'databaseKind' : 'queueKind';
  const current = node[field] ?? DEFAULT_KIND[node.type];
  const followsTechnology = node.kindOrigin === 'technology';
  const inferred = node.kindOrigin === 'inferred';
  if (current !== DEFAULT_KIND[node.type] && !followsTechnology && !inferred) return null;
  const implied = kindForTechnology(node.type, technology);
  if (implied) {
    const kind = (implied as Record<string, string>)[field]!;
    if (kind === current && (followsTechnology || kind === DEFAULT_KIND[node.type])) return null;
    return { [field]: kind, kindOrigin: kind === DEFAULT_KIND[node.type] ? undefined : 'technology' } as TechnologyKindPatch;
  }
  if (!followsTechnology) return null;
  return { [field]: DEFAULT_KIND[node.type], kindOrigin: undefined } as TechnologyKindPatch;
}
