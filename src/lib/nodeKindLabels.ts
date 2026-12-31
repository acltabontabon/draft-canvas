import type {
  ActorKind,
  ArtifactKind,
  BoundaryPreset,
  ComponentKind,
  DatabaseKind,
  NoteKind,
  QueueKind,
  ServiceKind,
  TextRole,
  DraftNodeType,
} from '../document/types';

/**
 * Per-type option labels for a node's "kind"/preset field — shared between `Inspector.tsx`'s
 * multi-selection bar and `ElementInspectorPopover`'s single-element compact row, which both need
 * the exact same option lists so the two surfaces can't drift apart. Split into its own module
 * (rather than exported from either component) so both keep fast refresh working.
 */
export const NOTE_LABELS: Record<NoteKind, string> = {
  note: 'Note',
  question: 'Question',
  warning: 'Warning',
  decision: 'Decision',
};

export const BOUNDARY_PRESET_OPTION_LABELS: Record<BoundaryPreset, string> = {
  boundary: 'Boundary',
  system: 'System',
  domain: 'Domain',
  network: 'Network',
  zone: 'Zone',
  subnet: 'Subnet',
  'public-subnet': 'Public subnet',
  'private-subnet': 'Private subnet',
  cluster: 'Cluster',
  deployment: 'Deployment',
  group: 'Group',
};

/** What each boundary kind is *for*, in a line — shown under its name in the kind picker, so the
 *  choice can be made without the docs. Deliberately modest claims: a Network is a scope, not a
 *  security guarantee; a Deployment is where something runs, not necessarily one machine. */
export const BOUNDARY_PRESET_DESCRIPTIONS: Record<BoundaryPreset, string> = {
  boundary: 'An enclosure with no stated meaning',
  group: 'Belongs together for this explanation',
  system: 'Inside one software system’s scope',
  domain: 'Shares a domain responsibility',
  network: 'Within one network scope',
  zone: 'In one availability zone or data center',
  subnet: 'A range of one network',
  'public-subnet': 'A subnet the internet can route to',
  'private-subnet': 'A subnet with no route from the internet',
  cluster: 'Several machines run as one: Kafka, Kubernetes',
  deployment: 'Runs in one runtime or hosting scope',
};

export const SERVICE_KIND_OPTION_LABELS: Record<ServiceKind, string> = {
  generic: 'Generic',
  api: 'API',
  worker: 'Worker',
  external: 'External',
  scheduler: 'Scheduler',
  gateway: 'Gateway',
  'load-balancer': 'Load Balancer',
  proxy: 'Proxy',
  'database-proxy': 'Database Proxy',
  internet: 'Internet',
  'web-app': 'Web App',
  'mobile-app': 'Mobile App',
  function: 'Function',
  firewall: 'Firewall',
  server: 'Server',
};

export const DATABASE_KIND_OPTION_LABELS: Record<DatabaseKind, string> = {
  generic: 'Generic',
  sql: 'SQL',
  nosql: 'NoSQL',
  cache: 'Cache',
  'file-system': 'File System',
  'object-storage': 'Object Storage',
  'search-index': 'Search Index',
  table: 'Table',
};

export const QUEUE_KIND_OPTION_LABELS: Record<QueueKind, string> = {
  queue: 'Queue',
  topic: 'Topic',
  stream: 'Stream',
};

export const ACTOR_KIND_OPTION_LABELS: Record<ActorKind, string> = {
  human: 'Human',
  system: 'System',
  device: 'Device',
  group: 'Group',
  thirdParty: 'Third Party',
  agent: 'AI Agent',
};

export const ARTIFACT_KIND_OPTION_LABELS: Record<ArtifactKind, string> = {
  file: 'File',
  config: 'Config',
  secret: 'Secret',
  certificate: 'Certificate',
  package: 'Package',
  schema: 'Schema',
  policy: 'Policy',
  model: 'Model',
};

export const COMPONENT_KIND_OPTION_LABELS: Record<ComponentKind, string> = {
  generic: 'Generic',
  module: 'Module',
  adapter: 'Adapter',
  port: 'Port',
};

/** Also reused by `commands/registry.ts`'s staged "Text role…" command, so the popover's dropdown
 *  and ⌘K/right-click never show two different names for the same role. */
/** What each shape type is called, wherever one is named on its own. */
export const NODE_TYPE_LABELS: Record<DraftNodeType, string> = {
  ellipse: 'Junction',
  text: 'Text',
  note: 'Note',
  code: 'Code',
  group: 'Boundary',
  service: 'Service',
  database: 'Data store',
  queue: 'Queue',
  actor: 'Actor',
  component: 'Component',
  sequence: 'Sequence',
  artifact: 'Artifact',
};

export const TEXT_ROLE_OPTION_LABELS: Record<TextRole, string> = {
  body: 'Body',
  label: 'Label',
  heading: 'Heading',
  title: 'Title',
  technical: 'Technical',
};
