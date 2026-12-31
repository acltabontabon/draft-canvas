import { isArchitecture } from './architectureShapes';
import { runsConnectors } from './boundaryKinds';
import { carriesMessages } from './destinations';
import { isFloor } from './folding';
import type { BoundaryPreset, DraftDocument, DraftNode } from './types';

/**
 * Which Boundary something new belongs in, for where it is put down when nobody pointed: beside a shape
 * that stands in one, or with one selected. Only for that. Any shape and any Boundary can be put in any
 * other by hand, nothing is checked against what is said here, and nothing drawn is read by it.
 */

/** The Boundaries a shape stands in, outermost first. */
export function boundariesRound(byId: ReadonlyMap<string, DraftNode>, id: string): DraftNode[] {
  const chain: DraftNode[] = [];
  const seen = new Set<string>([id]);
  for (let at = byId.get(id)?.parentId; at && !seen.has(at); at = byId.get(at)?.parentId) {
    seen.add(at);
    const boundary = byId.get(at);
    if (boundary) chain.unshift(boundary);
  }
  return chain;
}

type Made = Pick<DraftNode, 'type' | 'serviceKind'>;

/**
 * What a Boundary is for, where its kind says so: topics and queues stand in a messaging cluster, and
 * connectors in the runtime that runs them. A consumer made from a topic is not one of the brokers'.
 */
function takes(doc: Pick<DraftDocument, 'nodes'>, boundary: DraftNode, made: Made): boolean {
  if (carriesMessages(doc, boundary)) return made.type === 'queue' || made.type === 'group';
  if (runsConnectors(boundary)) return made.serviceKind === 'worker' || made.type === 'group';
  return true;
}

export interface Rooms {
  /** The Boundaries round the host that can hold it, innermost first. */
  within: readonly DraftNode[];
  /** Those round the host that it is no part of, innermost first: it stands past the last of them. */
  notIn: readonly DraftNode[];
}

const OPEN: Rooms = { within: [], notIn: [] };

/** The Boundaries something made beside `host` can be put down in, and the ones it stands outside of. */
export function roomsFor(doc: Pick<DraftDocument, 'nodes'>, host: Pick<DraftNode, 'id' | 'parentId'>, made: Made): Rooms {
  if (!host.parentId) return OPEN;
  const round = boundariesRound(new Map(doc.nodes.map((node) => [node.id, node])), host.id).filter(isFloor).reverse();
  let first = 0;
  round.forEach((boundary, index) => {
    if (!takes(doc, boundary, made)) first = index + 1;
  });
  return { within: round.slice(first), notIn: round.slice(0, first) };
}

/** Who and what a Boundary is drawn to leave out: people, the internet and somebody else's system. */
export const standsOutside = (node: Pick<DraftNode, 'type' | 'serviceKind'>): boolean =>
  node.type === 'actor' || node.serviceKind === 'internet' || node.serviceKind === 'external';

/** Whether a Boundary already holds one of those, and so is for them: "Customers", "Partners". */
export const holdsOutsiders = (doc: Pick<DraftDocument, 'nodes'>, boundary: Pick<DraftNode, 'id'>): boolean =>
  doc.nodes.some((node) => node.parentId === boundary.id && standsOutside(node));

const SUBNETS: readonly BoundaryPreset[] = ['subnet', 'public-subnet', 'private-subnet'];
const LOOSE: readonly BoundaryPreset[] = ['group', 'boundary'];
/** What is drawn round a part of a system, wherever that runs: anything a deployment is made of may be in it. */
const RUNS_ANYWHERE: readonly BoundaryPreset[] = ['deployment', 'network', 'zone', ...SUBNETS, 'cluster'];

/** The kinds usually drawn in a Boundary of each. A kind as often drawn beside another of its own is left
 *  out, so a second subnet lands next to the first. */
const USUALLY_HOLDS: Record<BoundaryPreset, readonly BoundaryPreset[]> = {
  deployment: ['network', 'zone', 'cluster', ...LOOSE],
  network: ['zone', ...SUBNETS, 'cluster', ...LOOSE],
  zone: [...SUBNETS, 'cluster', ...LOOSE],
  subnet: ['cluster', ...LOOSE],
  'public-subnet': ['cluster', ...LOOSE],
  'private-subnet': ['cluster', ...LOOSE],
  cluster: ['deployment', ...LOOSE],
  group: RUNS_ANYWHERE,
  boundary: RUNS_ANYWHERE,
  system: [...RUNS_ANYWHERE, ...LOOSE],
  domain: [...RUNS_ANYWHERE, ...LOOSE, 'system'],
};

/**
 * Whether what is made by its name while `host` is selected goes in it, with nothing pointed at. A part of
 * the architecture does, and what a Boundary is drawn to leave out does not, unless one of those is in it.
 * Never a collapsed one, where it would be out of sight as soon as it was made.
 */
export function goesInside(doc: Pick<DraftDocument, 'nodes'>, made: Pick<DraftNode, 'type' | 'serviceKind' | 'boundaryPreset' | 'failureDomain'>, host: DraftNode): boolean {
  if (!isFloor(host) || !takes(doc, host, made)) return false;
  if (made.type !== 'group') return isArchitecture(made) && (!standsOutside(made) || holdsOutsiders(doc, host));
  const kind = host.boundaryPreset ?? 'boundary';
  // A region is a deployment that says what fails together, and is drawn in an account.
  if (made.failureDomain === 'region') return kind === 'deployment' && !host.failureDomain;
  return USUALLY_HOLDS[kind].includes(made.boundaryPreset ?? 'boundary');
}
