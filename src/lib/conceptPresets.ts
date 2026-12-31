import {
  ACTOR_KIND_OPTION_LABELS,
  ARTIFACT_KIND_OPTION_LABELS,
  BOUNDARY_PRESET_OPTION_LABELS,
  COMPONENT_KIND_OPTION_LABELS,
  DATABASE_KIND_OPTION_LABELS,
  QUEUE_KIND_OPTION_LABELS,
  SERVICE_KIND_OPTION_LABELS,
} from './nodeKindLabels';
import { ALL_PRESETS, type Preset, type PresetStart } from './presets';

/**
 * The things people draw, by the names they call them.
 *
 * The rail holds eight shapes and the vocabulary underneath it is deliberately small: a handful of
 * types, each with a few kinds. But nobody sets out to draw "a Service of kind Load Balancer" —
 * they set out to draw a load balancer, a CDN, a config file, a TLS certificate. This table is the
 * bridge: each entry is a name someone would type, and the existing shape and kind it means. Picked,
 * it lands already set to that kind, and already named when the name is more specific than the kind
 * ("CDN" is a Proxy called CDN).
 *
 * It adds no vocabulary. Every entry resolves to a type and kind `document/types.ts` already has,
 * so a file made with these is the same file as one made the long way round (shape, then kind, then
 * name). That is also the rule for what belongs here versus in `types.ts`: a new *kind* has to
 * change how the shape draws or what it may say to its neighbours; anything a kind plus a name can
 * already say is one more row in this table. None of it is on the rail or in a menu: it is found
 * by typing, in the shape picker and in the command palette. The services with a drawing of their
 * own are also pictured at the foot of the picker's list (`PICTURED_SERVICES`), for whoever is
 * looking for a cloud or a firewall and does not know what it goes by here.
 */
interface Concept {
  /** What it is called, and what the row reads. Also the shape's name when `named` is set. */
  label: string;
  type: Preset['type'];
  start?: PresetStart;
  /** The label is more specific than the kind, so the shape arrives carrying it. */
  named?: true;
  /** One line on what it is, for the row's tooltip and the palette. */
  description: string;
  /**
   * Other things people type for it. Matched from the start of a word.
   *
   * Leave out a product that starts like another one: `technologyShapes` answers it with the product
   * itself, and "kafka connect" here put Source Connector above Apache Kafka for "kafka".
   *
   * None may begin with another entry's name, or with the first word of one. A keyword typed from
   * its start outranks a title in `⌘K` (an "Add …" title spends that bonus on its verb), so "tls
   * termination" on Reverse Proxy took "tls" from TLS Certificate, and "firewall" on WAF took it
   * from Firewall. Put the word later in the phrase ("terminates tls") and it still finds the
   * entry, after the one actually called that. `tests/commands-registry.test.ts` holds this.
   *
   * "Database" is the exception, and the reason `conceptShapes` puts what goes by a word before what
   * is only called something longer that starts with it: a Database Proxy is not what anybody typing
   * "database" is after.
   */
  keywords: string[];
}

const CONCEPTS: Concept[] = [
  // Service kinds, each by its own name.
  { label: 'API', type: 'service', start: { serviceKind: 'api' }, description: 'A service whose main job is serving an API.', keywords: ['rest', 'graphql', 'grpc', 'endpoint', 'backend'] },
  { label: 'Worker', type: 'service', start: { serviceKind: 'worker' }, description: 'A background process that works through a queue or a batch.', keywords: ['consumer', 'job', 'background', 'processor', 'batch'] },
  { label: 'Scheduler', type: 'service', start: { serviceKind: 'scheduler' }, description: 'Something that starts work on a schedule.', keywords: ['timer', 'schedule', 'recurring'] },
  { label: 'Gateway', type: 'service', start: { serviceKind: 'gateway' }, description: 'The front door: authenticates, rate-limits and routes each request.', keywords: ['api gateway', 'edge', 'router', 'entry'] },
  { label: 'Load Balancer', type: 'service', start: { serviceKind: 'load-balancer' }, description: 'Spreads requests across several instances of the same thing.', keywords: ['lb', 'alb', 'nlb', 'elb', 'balancer', 'l4', 'l7', 'traffic', 'failover'] },
  { label: 'Proxy', type: 'service', start: { serviceKind: 'proxy' }, description: 'Stands in the path of traffic and passes it along.', keywords: ['intermediary', 'relay', 'tunnel'] },
  { label: 'Firewall', type: 'service', start: { serviceKind: 'firewall' }, description: 'Decides which traffic may pass.', keywords: ['security group', 'packet filter', 'traffic filter', 'ngfw'] },
  { label: 'Function', type: 'service', start: { serviceKind: 'function' }, description: 'Code that runs once for each call or event, with no server of yours to look after.', keywords: ['lambda', 'faas', 'runs serverless', 'edge function'] },
  { label: 'Server', type: 'service', start: { serviceKind: 'server' }, description: 'A machine, real or virtual, when the machine is the point.', keywords: ['host', 'vm', 'virtual machine', 'bare metal', 'instance', 'rack', 'mainframe'] },
  { label: 'Web App', type: 'service', start: { serviceKind: 'web-app' }, description: 'What people use in a browser.', keywords: ['frontend', 'spa', 'website', 'site', 'browser', 'ui', 'client', 'page', 'portal'] },
  { label: 'Mobile App', type: 'service', start: { serviceKind: 'mobile-app' }, description: 'What people use on a phone or a tablet.', keywords: ['ios', 'android', 'phone', 'tablet', 'frontend', 'client'] },
  { label: 'Internet', type: 'service', start: { serviceKind: 'internet' }, description: 'The network between one side and the other, drawn as a cloud.', keywords: ['cloud', 'www', 'world wide web', 'wan', 'the public network'] },
  { label: 'External System', type: 'service', start: { serviceKind: 'external' }, description: 'A system outside the one being described.', keywords: ['saas', 'vendor', 'partner', 'outside', 'external service'] },

  // What one of those, or a plain Service, is usually called.
  { label: 'Reverse Proxy', type: 'service', start: { serviceKind: 'proxy' }, named: true, description: 'A proxy in front of your services: clients talk to it, not to them.', keywords: ['nginx', 'terminates tls', 'ssl termination', 'edge'] },
  { label: 'Forward Proxy', type: 'service', start: { serviceKind: 'proxy' }, named: true, description: 'A proxy your services call out through.', keywords: ['outbound', 'squid', 'http proxy'] },
  // A kind, and listed with the names all the same: "proxy" means the ordinary ones first.
  { label: 'Database Proxy', type: 'service', start: { serviceKind: 'database-proxy' }, description: 'What services reach a database through: it shares connections, or picks which database answers.', keywords: ['db proxy', 'pools connections', 'query router', 'read write splitting'] },
  { label: 'Connection Pooler', type: 'service', start: { serviceKind: 'database-proxy' }, named: true, description: 'Keeps a few connections to a database open and shares them among many callers.', keywords: ['connection pool', 'connection pooling', 'pooler', 'pooling'] },
  { label: 'CDC Connector', type: 'service', start: { serviceKind: 'worker' }, named: true, description: 'Reads a database’s change log and passes each change on. An arrow into it from the database says so.', keywords: ['change data capture', 'reads the change log', 'log based replication', 'transactional outbox relay'] },
  { label: 'Source Connector', type: 'service', start: { serviceKind: 'worker' }, named: true, description: 'Brings data from somewhere else into a topic.', keywords: ['jdbc', 'brings data in', 'ingestion'] },
  { label: 'Sink Connector', type: 'service', start: { serviceKind: 'worker' }, named: true, description: 'Takes what arrives on a topic and writes it somewhere else.', keywords: ['writes data out', 'exports data'] },
  { label: 'CDN', type: 'service', start: { serviceKind: 'proxy' }, named: true, description: 'A content delivery network: an edge proxy that caches close to the client.', keywords: ['content delivery network', 'edge cache', 'static assets'] },
  { label: 'WAF', type: 'service', start: { serviceKind: 'firewall' }, named: true, description: 'A web application firewall inspecting requests on the way in.', keywords: ['application firewall', 'filter', 'owasp'] },
  { label: 'Sidecar', type: 'service', start: { serviceKind: 'proxy' }, named: true, description: 'A helper that runs beside one service and handles its traffic. Draw both inside a Pod.', keywords: ['service mesh', 'mesh', 'istio', 'linkerd', 'dapr'] },
  { label: 'Ingress', type: 'service', start: { serviceKind: 'gateway' }, named: true, description: 'Where traffic enters a cluster and is routed by host and path.', keywords: ['ingress controller', 'kubernetes', 'k8s', 'entry'] },
  { label: 'Egress', type: 'service', start: { serviceKind: 'gateway' }, named: true, description: 'The one way out of a cluster or a network, where what leaves can be watched and allowed.', keywords: ['egress gateway', 'way out', 'outbound traffic'] },
  { label: 'Internet Gateway', type: 'service', start: { serviceKind: 'gateway' }, named: true, description: 'Joins a network to the internet, both ways.', keywords: ['igw', 'way in and out'] },
  { label: 'NAT Gateway', type: 'service', start: { serviceKind: 'gateway' }, named: true, description: 'Lets what is in a private subnet call out, and lets nothing in.', keywords: ['nat', 'address translation', 'snat', 'outbound only'] },
  { label: 'VPN', type: 'service', start: { serviceKind: 'gateway' }, named: true, description: 'A private way in over a public network.', keywords: ['vpn gateway', 'wireguard', 'openvpn', 'ipsec', 'site to site', 'remote access'] },
  { label: 'DNS', type: 'service', start: { serviceKind: 'generic' }, named: true, description: 'Turns a name into the address to call.', keywords: ['resolver', 'nameserver', 'name server', 'hostname', 'route 53'] },
  { label: 'BFF', type: 'service', start: { serviceKind: 'api' }, named: true, description: 'A backend for one frontend: composes the services its screens need.', keywords: ['backend for frontend', 'aggregator'] },
  { label: 'Identity Provider', type: 'service', start: { serviceKind: 'external' }, named: true, description: 'Signs people in and issues the tokens services trust.', keywords: ['idp', 'sso', 'auth', 'authentication', 'oauth', 'oidc', 'saml', 'login'] },
  { label: 'Cron Job', type: 'service', start: { serviceKind: 'scheduler' }, named: true, description: 'A job that runs at set times.', keywords: ['cronjob', 'nightly', 'periodic'] },
  { label: 'Webhook', type: 'service', start: { serviceKind: 'api' }, named: true, description: 'An address somebody else’s system calls when something happens there.', keywords: ['callback', 'hook', 'http callback'] },
  { label: 'Desktop App', type: 'service', start: { serviceKind: 'generic' }, named: true, description: 'An application people install on their computer.', keywords: ['native app', 'windows app', 'macos app', 'electron', 'installed app'] },
  { label: 'Payment Provider', type: 'service', start: { serviceKind: 'external' }, named: true, description: 'Takes the money, and says whether it went through.', keywords: ['checkout', 'card payments', 'psp', 'billing'] },
  { label: 'Email Service', type: 'service', start: { serviceKind: 'external' }, named: true, description: 'Sends the email people get.', keywords: ['mail', 'smtp', 'mailer', 'newsletter'] },
  { label: 'Notification Service', type: 'service', start: { serviceKind: 'generic' }, named: true, description: 'Tells people what happened: by push, text or email.', keywords: ['sms', 'push', 'alerts people'] },
  { label: 'Monitoring', type: 'service', start: { serviceKind: 'generic' }, named: true, description: 'Watches what runs, and says when something is wrong.', keywords: ['observability', 'metrics', 'alerting', 'telemetry', 'dashboard', 'collects logs', 'apm'] },

  // Data Store kinds, and their common names.
  { label: 'SQL Database', type: 'database', start: { databaseKind: 'sql' }, description: 'A relational database.', keywords: ['relational', 'rdbms', 'database', 'db'] },
  { label: 'NoSQL Database', type: 'database', start: { databaseKind: 'nosql' }, description: 'A document, key-value or wide-column store.', keywords: ['document store', 'key value', 'kv', 'wide column', 'database', 'db'] },
  { label: 'Cache', type: 'database', start: { databaseKind: 'cache' }, description: 'Keeps recent answers close so they are not worked out again.', keywords: ['in memory', 'session store'] },
  { label: 'File System', type: 'database', start: { databaseKind: 'file-system' }, description: 'A file system or shared volume.', keywords: ['volume', 'disk', 'nfs', 'folder', 'directory', 'mount'] },
  { label: 'Object Storage', type: 'database', start: { databaseKind: 'object-storage' }, description: 'Buckets of files, addressed by key.', keywords: ['bucket', 'blob', 'blob storage'] },
  { label: 'Search Index', type: 'database', start: { databaseKind: 'search-index' }, description: 'An index built for searching.', keywords: ['full text', 'search engine', 'inverted index'] },
  { label: 'Table', type: 'database', start: { databaseKind: 'table' }, description: 'One table, when the tables themselves are the subject.', keywords: ['collection', 'outbox', 'read model', 'projection'] },
  { label: 'Vector Database', type: 'database', start: { databaseKind: 'search-index' }, named: true, description: 'Finds what is nearest in meaning.', keywords: ['similarity search', 'semantic search', 'stores embeddings', 'rag'] },
  { label: 'Data Lake', type: 'database', start: { databaseKind: 'object-storage' }, named: true, description: 'Raw data kept as files, to be refined later.', keywords: ['lake', 'lakehouse', 'raw zone'] },
  { label: 'Data Warehouse', type: 'database', start: { databaseKind: 'sql' }, named: true, description: 'Where refined data is kept for analysis.', keywords: ['warehouse', 'analytics', 'olap', 'dwh'] },
  { label: 'Secrets Manager', type: 'database', start: { databaseKind: 'generic' }, named: true, description: 'Where secrets and keys are kept and handed out.', keywords: ['vault', 'kms', 'key management', 'secret store', 'keystore'] },
  { label: 'Container Registry', type: 'database', start: { databaseKind: 'object-storage' }, named: true, description: 'Where built images are pushed and pulled from.', keywords: ['registry', 'image registry', 'artifact repository', 'docker hub', 'ecr'] },

  // Queue kinds.
  { label: 'Topic', type: 'queue', start: { queueKind: 'topic' }, description: 'Every subscriber gets every message.', keywords: ['pub/sub', 'pubsub', 'publish subscribe', 'fan out'] },
  { label: 'Stream', type: 'queue', start: { queueKind: 'stream' }, description: 'An ordered log that consumers read at their own pace.', keywords: ['event stream', 'log', 'partition'] },
  { label: 'Event Bus', type: 'queue', start: { queueKind: 'topic' }, named: true, description: 'The shared channel events are published to.', keywords: ['bus', 'message bus'] },

  // Actor kinds.
  { label: 'User', type: 'actor', start: { actorKind: 'human' }, description: 'A person using the system.', keywords: ['customer', 'admin', 'administrator', 'operator', 'employee', 'visitor', 'human'] },
  { label: 'AI Agent', type: 'actor', start: { actorKind: 'agent' }, description: 'A machine that decides what to do next on someone’s behalf.', keywords: ['llm', 'assistant', 'chatbot', 'bot', 'robot', 'copilot'] },
  { label: 'Device', type: 'actor', start: { actorKind: 'device' }, description: 'A phone, sensor or other device taking part.', keywords: ['iot', 'sensor', 'phone', 'laptop', 'computer', 'tablet', 'pos terminal', 'wearable', 'hardware'] },
  { label: 'User Group', type: 'actor', start: { actorKind: 'group' }, description: 'Several people acting together: a team, a segment.', keywords: ['team', 'users', 'people', 'segment', 'audience'] },
  { label: 'Third Party', type: 'actor', start: { actorKind: 'thirdParty' }, description: 'A person or organisation outside your own.', keywords: ['vendor', 'partner', 'supplier', 'organisation', 'organization', 'company'] },
  { label: 'System Actor', type: 'actor', start: { actorKind: 'system' }, description: 'Another system acting as a participant.', keywords: ['machine', 'client system', 'service account'] },

  // Component kinds.
  { label: 'Module', type: 'component', start: { componentKind: 'module' }, description: 'An internal subdivision of one deployment.', keywords: ['package', 'library', 'code namespace'] },
  { label: 'Adapter', type: 'component', start: { componentKind: 'adapter' }, description: 'Translates between the core and something outside it.', keywords: ['hexagonal', 'driver', 'a connector', 'anti-corruption'] },
  { label: 'Port', type: 'component', start: { componentKind: 'port' }, description: 'A contract: an interface one side defines and the other implements.', keywords: ['interface', 'contract', 'hexagonal'] },

  // Artifact kinds, and the files people actually name.
  { label: 'File', type: 'artifact', start: { artifactKind: 'file' }, description: 'A file that matters to the story.', keywords: ['document', 'report', 'export', 'csv', 'pdf'] },
  { label: 'Config', type: 'artifact', start: { artifactKind: 'config' }, description: 'The settings a service starts with.', keywords: ['configuration', 'settings', 'yaml', 'json', 'toml', 'properties', 'configmap'] },
  { label: 'Secret', type: 'artifact', start: { artifactKind: 'secret' }, description: 'Something a service is handed and must never show.', keywords: ['credential', 'credentials', 'password', 'key', 'keys'] },
  { label: 'Certificate', type: 'artifact', start: { artifactKind: 'certificate' }, description: 'What a service presents to prove who it is.', keywords: ['cert', 'x509', 'x.509', 'pem', 'ca', 'trust'] },
  { label: 'Package', type: 'artifact', start: { artifactKind: 'package' }, description: 'Code built once and shipped into whatever depends on it.', keywords: ['dependency', 'build artifact', 'npm', 'jar', 'wheel', 'gem', 'crate', 'nuget'] },
  { label: 'Schema', type: 'artifact', start: { artifactKind: 'schema' }, description: 'The agreed shape of a message or an API.', keywords: ['contract', 'data contract', 'json schema', 'idl'] },
  { label: 'Policy', type: 'artifact', start: { artifactKind: 'policy' }, description: 'A rule about who or what may do something.', keywords: ['rule', 'permission', 'permissions', 'access control', 'authorization', 'opa', 'rego'] },
  { label: 'Model', type: 'artifact', start: { artifactKind: 'model' }, description: 'What training produced: loaded by whatever runs it.', keywords: ['ml model', 'machine learning', 'weights', 'checkpoint', 'classifier', 'language model', 'onnx'] },
  { label: 'Env File', type: 'artifact', start: { artifactKind: 'config' }, named: true, description: 'Environment variables a service starts with.', keywords: ['.env', 'dotenv', 'environment variables', 'env vars'] },
  { label: 'Feature Flags', type: 'artifact', start: { artifactKind: 'config' }, named: true, description: 'Switches that turn behaviour on and off without a deploy.', keywords: ['flag', 'toggle', 'feature toggle', 'rollout'] },
  { label: 'Manifest', type: 'artifact', start: { artifactKind: 'config' }, named: true, description: 'A deployment described as a file.', keywords: ['helm chart', 'chart', 'kubernetes', 'k8s', 'terraform', 'infrastructure as code', 'iac', 'compose'] },
  { label: 'API Key', type: 'artifact', start: { artifactKind: 'secret' }, named: true, description: 'A key that identifies a caller to an API.', keywords: ['apikey', 'access key', 'client secret'] },
  { label: 'Token', type: 'artifact', start: { artifactKind: 'secret' }, named: true, description: 'A token a caller presents with each request.', keywords: ['jwt', 'access token', 'bearer', 'refresh token', 'session'] },
  { label: 'Private Key', type: 'artifact', start: { artifactKind: 'secret' }, named: true, description: 'The half of a key pair that is never shared.', keywords: ['ssh key', 'signing key', 'key pair', 'keypair', 'rsa'] },
  { label: 'TLS Certificate', type: 'artifact', start: { artifactKind: 'certificate' }, named: true, description: 'The certificate a server presents for HTTPS.', keywords: ['ssl', 'ssl certificate', 'https', 'mtls', 'cert'] },
  { label: 'Library', type: 'artifact', start: { artifactKind: 'package' }, named: true, description: 'Shared code several services are built with.', keywords: ['lib', 'shared library', 'shared code', 'common'] },
  { label: 'SDK', type: 'artifact', start: { artifactKind: 'package' }, named: true, description: 'A client library published for someone else’s API.', keywords: ['client library', 'api client', 'software development kit'] },
  { label: 'Container Image', type: 'artifact', start: { artifactKind: 'package' }, named: true, description: 'A built, shippable image of a service.', keywords: ['docker image', 'image', 'oci', 'base image'] },
  { label: 'Dockerfile', type: 'artifact', start: { artifactKind: 'file' }, named: true, description: 'The recipe an image is built from.', keywords: ['containerfile', 'build file'] },
  { label: 'OpenAPI Spec', type: 'artifact', start: { artifactKind: 'schema' }, named: true, description: 'An HTTP API described as a file.', keywords: ['openapi', 'swagger', 'api spec', 'api description'] },
  { label: 'Protobuf', type: 'artifact', start: { artifactKind: 'schema' }, named: true, description: 'Messages and services described for gRPC.', keywords: ['proto', 'protocol buffers', 'grpc'] },
  { label: 'Event Schema', type: 'artifact', start: { artifactKind: 'schema' }, named: true, description: 'The shape of an event its consumers rely on.', keywords: ['avro', 'asyncapi', 'message schema'] },
  { label: 'GraphQL Schema', type: 'artifact', start: { artifactKind: 'schema' }, named: true, description: 'The types and queries a GraphQL API offers.', keywords: ['graphql', 'sdl'] },
  { label: 'Embedding Model', type: 'artifact', start: { artifactKind: 'model' }, named: true, description: 'Turns text or images into vectors to search by.', keywords: ['embeddings', 'embedding', 'encoder', 'text to vectors'] },
  { label: 'IAM Role', type: 'artifact', start: { artifactKind: 'policy' }, named: true, description: 'What a service is allowed to do in the cloud.', keywords: ['iam', 'role', 'iam policy', 'service account'] },
  { label: 'RBAC Rule', type: 'artifact', start: { artifactKind: 'policy' }, named: true, description: 'Who may do what, by role.', keywords: ['rbac', 'role binding', 'access role', 'acl'] },
  { label: 'Network Policy', type: 'artifact', start: { artifactKind: 'policy' }, named: true, description: 'Which traffic may reach what.', keywords: ['nacl', 'allowlist', 'traffic rule', 'allowed traffic'] },
  { label: 'Log File', type: 'artifact', start: { artifactKind: 'file' }, named: true, description: 'What a service writes down as it runs.', keywords: ['logs', 'audit log', 'access log'] },

  // Boundaries people ask for by name.
  { label: 'System', type: 'group', start: { boundaryPreset: 'system' }, named: true, description: 'One system, and what it is made of.', keywords: ['platform', 'product'] },
  { label: 'Domain', type: 'group', start: { boundaryPreset: 'domain' }, named: true, description: 'One part of the business, and what belongs to it.', keywords: ['bounded context', 'ddd', 'subdomain'] },
  { label: 'Network', type: 'group', start: { boundaryPreset: 'network' }, named: true, description: 'One network, and what is on it.', keywords: ['lan', 'network zone', 'network segment'] },
  { label: 'Public Cloud', type: 'group', start: { boundaryPreset: 'deployment' }, named: true, description: 'Everything that runs with one cloud provider.', keywords: ['aws', 'azure', 'gcp', 'a cloud provider'] },
  { label: 'Account', type: 'group', start: { boundaryPreset: 'deployment' }, named: true, description: 'One account, subscription or project with a cloud provider, and what runs in it.', keywords: ['aws account', 'azure subscription', 'gcp project', 'cloud account', 'landing zone'] },
  { label: 'On-Premises', type: 'group', start: { boundaryPreset: 'deployment' }, named: true, description: 'What runs on machines of your own.', keywords: ['on prem', 'onprem', 'own data center', 'a private cloud'] },
  { label: 'Pod', type: 'group', start: { boundaryPreset: 'deployment' }, named: true, description: 'Containers deployed together: a service and its sidecars.', keywords: ['kubernetes', 'k8s', 'service and sidecar', 'containers'] },
  { label: 'Namespace', type: 'group', start: { boundaryPreset: 'group' }, named: true, description: 'One named part of a cluster, and what runs in it.', keywords: ['kubernetes', 'k8s'] },
  { label: 'Deployment', type: 'group', start: { boundaryPreset: 'deployment' }, named: true, description: 'Where something runs: one runtime, one machine, or the copies of one workload.', keywords: ['kubernetes', 'k8s', 'replica set', 'runtime environment'] },
  { label: 'Cluster', type: 'group', start: { boundaryPreset: 'cluster' }, named: true, description: 'Several machines working as one, and what they hold or run.', keywords: ['kubernetes', 'k8s', 'nodes'] },
  { label: 'Connector Runtime', type: 'group', start: { boundaryPreset: 'cluster' }, named: true, description: 'Where source and sink connectors run: a Kafka Connect cluster, or a managed one. Optional: a connector can be drawn on its own.', keywords: ['runs connectors', 'connect cluster'] },
  { label: 'VPC', type: 'group', start: { boundaryPreset: 'network' }, named: true, description: 'One private network.', keywords: ['virtual private cloud', 'vnet', 'isolated network'] },
  { label: 'Subnet', type: 'group', start: { boundaryPreset: 'subnet' }, named: true, description: 'One part of a network.', keywords: ['cidr block', 'subnetwork'] },
  { label: 'Public Subnet', type: 'group', start: { boundaryPreset: 'public-subnet' }, named: true, description: 'A part of a network the internet can reach.', keywords: ['public facing', 'web facing subnet'] },
  { label: 'Private Subnet', type: 'group', start: { boundaryPreset: 'private-subnet' }, named: true, description: 'A part of a network nothing outside reaches directly.', keywords: ['internal subnet', 'isolated subnet'] },
  { label: 'Availability Zone', type: 'group', start: { boundaryPreset: 'zone', failureDomain: 'zone' }, named: true, description: 'One zone of a region: what stands in it fails together.', keywords: ['az', 'fault domain'] },
  { label: 'DMZ', type: 'group', start: { boundaryPreset: 'network' }, named: true, description: 'The network zone between the internet and the inside.', keywords: ['perimeter', 'edge network', 'a public subnet'] },
  { label: 'Region', type: 'group', start: { boundaryPreset: 'deployment', failureDomain: 'region' }, named: true, description: 'Everything that runs in one region.', keywords: ['datacenter', 'data center'] },
];

const KIND_LABEL = (concept: Concept): string | undefined => {
  const start = concept.start ?? {};
  if (start.serviceKind) return SERVICE_KIND_OPTION_LABELS[start.serviceKind];
  if (start.databaseKind) return DATABASE_KIND_OPTION_LABELS[start.databaseKind];
  if (start.queueKind) return QUEUE_KIND_OPTION_LABELS[start.queueKind];
  if (start.actorKind) return ACTOR_KIND_OPTION_LABELS[start.actorKind];
  if (start.componentKind) return COMPONENT_KIND_OPTION_LABELS[start.componentKind];
  if (start.artifactKind) return ARTIFACT_KIND_OPTION_LABELS[start.artifactKind];
  if (start.boundaryPreset) return BOUNDARY_PRESET_OPTION_LABELS[start.boundaryPreset];
  return undefined;
};

const slug = (label: string) => label.toLowerCase().replace(/[^a-z0-9]+/g, '-');

function presetOf(concept: Concept): Preset {
  const base = ALL_PRESETS.find((preset) => preset.type === concept.type)!;
  const kind = KIND_LABEL(concept);
  // "Generic" is the absence of a kind, not one worth reading out.
  const hint = kind && kind !== 'Generic' ? `${base.label} · ${kind}` : base.label;
  return {
    id: `concept:${slug(concept.label)}`,
    label: concept.label,
    type: concept.type,
    shortcut: '',
    hint,
    description: concept.description,
    // A Service kind that is a picture of its own shows it; everything else shows its family's.
    glyph: concept.start?.serviceKind && concept.start.serviceKind !== 'generic' ? concept.start.serviceKind : base.id,
    start: concept.start,
    ...(concept.named ? { text: concept.label } : {}),
  };
}

interface Entry {
  preset: Preset;
  name: string;
  nameWords: string[];
  keywords: string[];
}

const wordsOf = (text: string) => text.toLowerCase().split(/[^a-z0-9.+#/]+/).filter(Boolean);

const ENTRIES: Entry[] = CONCEPTS.map((concept) => ({
  preset: presetOf(concept),
  name: concept.label.toLowerCase(),
  nameWords: wordsOf(concept.label),
  keywords: concept.keywords.map((keyword) => keyword.toLowerCase()),
}));

/** Every concept, as presets: what the command palette lists as "Add …". */
export const CONCEPT_PRESETS: Preset[] = ENTRIES.map((entry) => entry.preset);

/**
 * The services with a drawing of their own, by their own names: what the shape picker pictures under
 * its list. In the order a system is usually drawn in, from the people using it inwards.
 */
export const PICTURED_SERVICES: Preset[] = (
  ['web-app', 'mobile-app', 'internet', 'firewall', 'gateway', 'load-balancer', 'api', 'proxy', 'database-proxy', 'worker', 'function', 'scheduler', 'server', 'external'] as const
).map((kind) => ENTRIES.find(({ preset }) => preset.start?.serviceKind === kind && preset.text === undefined)!.preset);

/** The other names a concept answers to, for the palette's own matcher. */
export function conceptKeywords(preset: Preset): string[] {
  return ENTRIES.find((entry) => entry.preset.id === preset.id)?.keywords ?? [];
}

/** A few good answers, not the table. */
const LIMIT = 6;

/**
 * The concepts `query` names, best first. Every word typed has to start a word of the name or of
 * one of its other names ("rev pro" is a Reverse Proxy; "tls" is a TLS Certificate): "contains
 * these letters" finds far too much in a table this size. A name that starts with what was typed is
 * the best answer, then something that goes by exactly that ("cloud" is the Internet before it is a
 * Public Cloud), then a name that has it further in, then an alias that begins with it. The first two
 * change places where what was typed is a whole word of a longer name: "database" is what people call
 * a SQL Database before it is the start of Database Proxy.
 */
export function conceptShapes(query: string): Preset[] {
  const typed = wordsOf(query);
  if (typed.length === 0 || typed.join('').length < 2) return [];
  const whole = typed.join(' ');
  const ranked: { preset: Preset; rank: number; order: number }[] = [];
  ENTRIES.forEach((entry, order) => {
    const inName = typed.every((word) => entry.nameWords.some((candidate) => candidate.startsWith(word)));
    const keyword = entry.keywords.find((candidate) => {
      const parts = wordsOf(candidate);
      return typed.every((word) => parts.some((part) => part.startsWith(word)));
    });
    if (!inName && keyword === undefined) return;
    const goesBy = entry.keywords.includes(whole);
    const rank = entry.name === whole ? 0 : entry.name.startsWith(`${whole} `) ? 2 : entry.name.startsWith(whole) ? 1 : goesBy ? 1.5 : inName ? 3 : 4;
    ranked.push({ preset: entry.preset, rank, order });
  });
  return ranked
    .sort((a, b) => a.rank - b.rank || a.order - b.order)
    .slice(0, LIMIT)
    .map((entry) => entry.preset);
}
