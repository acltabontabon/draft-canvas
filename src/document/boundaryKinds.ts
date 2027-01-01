import type { Accent, BoundaryPreset, DraftNode } from './types';
import { productOf } from './technologyKind';

/**
 * What each Boundary kind starts with and what a cluster's product says about it.
 *
 * A cluster is a Boundary, never one shape: Amazon MSK is not a topic, it is what holds the topics,
 * and the arrows of a diagram go to the topics. So the product lives on the Boundary
 * (`DraftNode.technology`) and each topic stays a part of its own that can be named, connected and
 * followed like any other.
 */

/**
 * The colour a Boundary of each kind is *made* with. Written on the Boundary when it is made and
 * never worked out when it is drawn, so a diagram made before this, or a Boundary somebody left
 * neutral, looks as it always did. Only the kinds that nest in one another have one: those are what
 * has to be told apart at a glance. Shapes stay neutral, so a colour a person picks still stands out.
 */
const DEFAULT_ACCENTS: Partial<Record<BoundaryPreset, Accent>> = {
  network: 'teal',
  'public-subnet': 'green',
  'private-subnet': 'blue',
  cluster: 'violet',
};

export function defaultBoundaryAccent(preset: BoundaryPreset | undefined): Accent | undefined {
  return preset ? DEFAULT_ACCENTS[preset] : undefined;
}

/**
 * The colour a shape lends the connectors that leave it. A Boundary's own kind colour stays on the
 * Boundary: nobody picked it, and a violet arrow out of a cluster would read as meaning something.
 */
export function lentAccent(node: Partial<Pick<DraftNode, 'type' | 'accent' | 'boundaryPreset'>> | undefined): Accent | undefined {
  return node?.type === 'group' && node.accent === defaultBoundaryAccent(node.boundaryPreset) ? undefined : node?.accent;
}

/**
 * The colour a change of kind brings with it, as a patch: only while the Boundary still wears what
 * its old kind was made with. One a person picked, or a neutral one from an older diagram, stays.
 */
export function accentForKindChange(before: Pick<DraftNode, 'boundaryPreset' | 'accent'>, preset: BoundaryPreset): { accent?: Accent | undefined } {
  const next = defaultBoundaryAccent(preset);
  if (before.accent !== defaultBoundaryAccent(before.boundaryPreset ?? 'boundary') || before.accent === next) return {};
  return { accent: next };
}

/** What one kind of cluster holds and what it is made of. */
export interface ClusterProduct {
  /** As it is written on the cluster. */
  name: string;
  /** Other ways it is written. Lower case. */
  aliases: readonly string[];
  /** What it carries, where that is one thing: a Kafka cluster holds streams, a RabbitMQ one queues. */
  holds?: 'stream' | 'queue';
  /**
   * It runs the connectors of a data pipeline. Those are Workers with names of their own, so the
   * cluster is somewhere to run and carries nothing itself: an arrow ends at the connector in it.
   */
  runs?: 'connectors';
  /** What its members are called, where there is a number of them to state. */
  members?: 'broker' | 'node' | 'worker';
  /** The product whose logo it wears, when its own is not in the catalogue. */
  logo?: string;
}

export const CLUSTER_PRODUCTS: readonly ClusterProduct[] = [
  { name: 'Amazon MSK', aliases: ['msk', 'aws msk', 'managed kafka', 'amazon managed streaming for apache kafka'], holds: 'stream', members: 'broker', logo: 'Apache Kafka' },
  { name: 'Apache Kafka', aliases: ['kafka'], holds: 'stream', members: 'broker' },
  { name: 'Confluent Cloud', aliases: ['confluent', 'confluent kafka', 'confluent platform'], holds: 'stream', members: 'broker', logo: 'Apache Kafka' },
  { name: 'Redpanda', aliases: [], holds: 'stream', members: 'broker' },
  { name: 'RabbitMQ', aliases: ['rabbit mq'], holds: 'queue', members: 'broker' },
  { name: 'Amazon MQ', aliases: ['aws mq'], holds: 'queue', members: 'broker' },
  { name: 'Kafka Connect', aliases: ['apache kafka connect', 'confluent connect'], runs: 'connectors', members: 'worker', logo: 'Apache Kafka' },
  { name: 'Amazon MSK Connect', aliases: ['msk connect', 'aws msk connect'], runs: 'connectors', members: 'worker', logo: 'Apache Kafka' },
  { name: 'Kubernetes', aliases: ['k8s'], members: 'node' },
  { name: 'Amazon EKS', aliases: ['eks', 'aws eks', 'elastic kubernetes service'], members: 'node', logo: 'Kubernetes' },
  { name: 'Google Kubernetes Engine', aliases: ['gke', 'google gke'], members: 'node', logo: 'Kubernetes' },
  { name: 'Azure Kubernetes Service', aliases: ['aks', 'azure aks'], members: 'node', logo: 'Kubernetes' },
  // ECS on Fargate has no machines to count, so it is never asked how many.
  { name: 'Amazon ECS', aliases: ['ecs', 'aws ecs', 'elastic container service', 'fargate', 'aws fargate'] },
];

const BY_NAME = new Map(CLUSTER_PRODUCTS.flatMap((product) => [product.name.toLowerCase(), ...product.aliases].map((name) => [name, product] as const)));

/** The cluster a technology names ("Amazon MSK", "msk", "Apache Kafka 3.7"), or `undefined`. */
export function clusterProduct(technology: string | undefined): ClusterProduct | undefined {
  const product = technology ? productOf(technology) : null;
  return product ? BY_NAME.get(product) : undefined;
}

type ClusterLike = Pick<DraftNode, 'type' | 'boundaryPreset' | 'technology' | 'replicas'>;

/** Whether a cluster is one divided into namespaces: a Kubernetes one, by whichever name it runs. */
export function hasNamespaces(node: ClusterLike): boolean {
  const product = isCluster(node) ? clusterProduct(node.technology) : undefined;
  return product !== undefined && (product.name === 'Kubernetes' || product.logo === 'Kubernetes');
}

export const isCluster = (node: Pick<DraftNode, 'type' | 'boundaryPreset'>): boolean => node.type === 'group' && node.boundaryPreset === 'cluster';

/** What a cluster carries, read from its product. A cluster of an unknown product says nothing. */
export function clusterHolds(node: ClusterLike): 'stream' | 'queue' | undefined {
  return isCluster(node) ? clusterProduct(node.technology)?.holds : undefined;
}

/** A runtime by the only thing it was said to be: its name. */
const RUNTIME_NAME = /\b(connector|connect) runtime\b|\b(kafka|msk) connect\b/i;

/**
 * Whether a cluster is where connectors run, for what to offer inside it: by its product, or by its
 * name while it names none. Nothing else is read from that name (`technologyRead` says why).
 */
export function runsConnectors(node: ClusterLike & Pick<DraftNode, 'text'>): boolean {
  if (!isCluster(node)) return false;
  return node.technology ? clusterProduct(node.technology)?.runs === 'connectors' : RUNTIME_NAME.test(node.text ?? '');
}

/** What a cluster's members are called, or `undefined` where nobody is asked how many there are. */
export function clusterMembers(node: ClusterLike): 'broker' | 'node' | 'worker' | undefined {
  if (!isCluster(node)) return undefined;
  const product = clusterProduct(node.technology);
  return product ? product.members : 'node';
}

/** "3 brokers": how many members a cluster was said to have. */
export function clusterCount(node: ClusterLike): string | undefined {
  const members = clusterMembers(node) ?? (isCluster(node) ? 'node' : undefined);
  return members && node.replicas && node.replicas > 1 ? `${node.replicas} ${members}s` : undefined;
}

/**
 * The technology a shape is read with: its own, or that of the innermost cluster it stands in where
 * the cluster carries things of its kind. A topic in an MSK cluster is a Kafka topic without anyone
 * typing it twice. Worked out when asked and never written on the shape; nothing is read from a
 * Boundary that is not a cluster, nor from what one is called.
 */
export function technologyRead(node: DraftNode, byId: ReadonlyMap<string, DraftNode>): string | undefined {
  if (node.technology || node.type !== 'queue') return node.technology;
  const cluster = clusterRound(node, byId);
  return cluster && clusterHolds(cluster) ? cluster.technology : undefined;
}

/** The innermost cluster a shape stands in. */
function clusterRound(node: DraftNode, byId: ReadonlyMap<string, DraftNode>): DraftNode | undefined {
  const seen = new Set<string>();
  for (let at = node.parentId; at && !seen.has(at); at = byId.get(at)?.parentId) {
    seen.add(at);
    const boundary = byId.get(at);
    if (boundary && isCluster(boundary)) return boundary;
  }
  return undefined;
}

/**
 * What a Queue is called when several are counted. A log in a messaging cluster is a topic to everyone who
 * runs one, and "Add topic" is what the app says there; on its own it is a stream.
 */
export function queueWord(node: DraftNode, byId: ReadonlyMap<string, DraftNode>): 'queue' | 'topic' | 'stream' {
  if (node.queueKind !== 'stream') return node.queueKind ?? 'queue';
  const cluster = clusterRound(node, byId);
  return cluster && (!cluster.technology || clusterHolds(cluster) === 'stream') ? 'topic' : 'stream';
}
