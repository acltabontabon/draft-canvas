import { CLUSTER_PRODUCTS, clusterProduct } from '../document/boundaryKinds';
import type { BoundaryPreset, DraftNode, FailureDomainWord } from '../document/types';

/**
 * What a Boundary could be, going by the name being typed on it: "VPC" is a network, "msk" a
 * cluster of Amazon MSK. An offer and nothing more. It is shown under the name, taken with Tab or a
 * press, and a name kept without taking it makes the Boundary nothing it was not.
 */
export interface BoundaryOffer {
  /** As the offer reads: "Network", "Amazon MSK cluster". */
  label: string;
  patch: Pick<DraftNode, 'boundaryPreset'> & { text: string; technology?: string; failureDomain?: FailureDomainWord };
}

/** Read in this order: "public subnet" is one before it is a subnet, and a subnet before a network. */
const WORDS: readonly { says: RegExp; label: string; preset: BoundaryPreset; failureDomain?: FailureDomainWord }[] = [
  { says: /\bpublic subnet\b/, label: 'Public subnet', preset: 'public-subnet' },
  { says: /\bprivate subnet\b/, label: 'Private subnet', preset: 'private-subnet' },
  { says: /\bsubnet\b/, label: 'Subnet', preset: 'subnet' },
  { says: /\b(az|availability zone)\b|\b[a-z]{2}-[a-z]+-\d[a-z]\b/, label: 'Availability zone', preset: 'zone', failureDomain: 'zone' },
  { says: /\b(vpc|vnet|virtual private cloud|virtual network|dmz)\b/, label: 'Network', preset: 'network' },
  { says: /\bregion\b|\b[a-z]{2}-[a-z]+-\d\b/, label: 'Region', preset: 'deployment', failureDomain: 'region' },
  { says: /\b(aws|azure|gcp|cloud) (account|subscription|project)\b/, label: 'Cloud account', preset: 'deployment' },
  { says: /\bnamespace\b/, label: 'Namespace', preset: 'group' },
  { says: /\bconnector runtime\b/, label: 'Connector runtime', preset: 'cluster' },
  { says: /\bcluster\b/, label: 'Cluster', preset: 'cluster' },
];

/** The cluster product a name says, whole words only: "Orders MSK" does, "mskills" does not. */
function productIn(name: string): string | undefined {
  const exact = clusterProduct(name.replace(/\s*\bcluster$/, ''));
  if (exact) return exact.name;
  // A name with other words in it has to say which product by one of its own names, longest first.
  const names = CLUSTER_PRODUCTS.flatMap((product) => [product.name.toLowerCase(), ...product.aliases].map((alias) => ({ alias, product: product.name }))).sort((a, b) => b.alias.length - a.alias.length);
  return names.find(({ alias }) => new RegExp(`(^|\\s)${alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$)`).test(name))?.product;
}

/** The offer for `typed`, or `undefined` where the name says nothing or the Boundary is that already. */
export function boundaryOffer(typed: string, node: Pick<DraftNode, 'type' | 'boundaryPreset' | 'technology' | 'failureDomain'>): BoundaryOffer | undefined {
  if (node.type !== 'group' || typed.length > 80) return undefined;
  const text = typed.trim();
  const name = text.toLowerCase().replace(/\s+/g, ' ');
  if (name.length < 2) return undefined;

  const word = WORDS.find(({ says }) => says.test(name));
  const product = !word || word.preset === 'cluster' ? productIn(name) : undefined;
  if (product) {
    if (node.boundaryPreset === 'cluster' && node.technology) return undefined;
    // Typed as a nickname and nothing else, the product's own spelling is the better name.
    const nickname = clusterProduct(name)?.name === product;
    return { label: `${product} cluster`, patch: { boundaryPreset: 'cluster', technology: product, text: nickname ? product : text } };
  }
  if (!word || node.boundaryPreset === word.preset) return undefined;
  return {
    label: word.label,
    patch: { boundaryPreset: word.preset, text, ...(word.failureDomain && !node.failureDomain ? { failureDomain: word.failureDomain } : {}) },
  };
}
