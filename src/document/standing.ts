/**
 * How a part stands among others like it: the role it is labelled with (`standsAs`), the set it
 * stands in (`standsWith`), its place when one of the set is lost (`succession`), what a store keeps
 * (`durability`), an objective someone documented (`recovery`), and the scope a Boundary fails in
 * (`failureDomain`).
 *
 * All of it is what a person said about the architecture. Nothing here is worked out from a word, a
 * technology or a position: a shape labelled "primary" holds the work only if `succession` says so,
 * and a Boundary is a failure domain only if someone marked it one. What these mean when something
 * goes down is read by the outage walk (`traffic/outage.ts`), never stored.
 *
 * Pure, and free of the DOM: it runs in validation, in the agent worker and in a collaboration
 * session's sanitizer alike, and reads one node at a time. A set is an opaque id on each member, so
 * a value no other shape shares is a set of one, never an error.
 */
import { LIMITS } from './limits';
import { isArchitecture } from './architectureShapes';
import { categoryOf, type CategorizableNode } from './connectorSemantics';
import { MESSAGING_CATEGORIES } from './edgeSemantics';
import {
  DELIVERY_GUARANTEES,
  DURABILITIES,
  FAILURE_DOMAIN_WORDS,
  REPLICATION_MODES,
  ROLE_WORDS,
  SUCCESSIONS,
  type DeliveryGuarantee,
  type DraftEdge,
  type DraftNode,
  type Durability,
  type EdgeSemantic,
  type ReplicationMode,
  type Succession,
} from './types';

/** What a set's id starts with when the editor makes one. An id from elsewhere need not. */
export const STANDING_SET_PREFIX = 'r';

/** Control and bidirectional-override characters: nothing a reader sees. */
// oxlint-disable-next-line no-control-regex -- stripping them is the point
const HIDDEN = /[\u0000-\u001F\u007F​-‏‪-‮⁦-⁩﻿]/g;

/** One line of plain words: hidden characters dropped, runs of space made one, trimmed and capped. */
function line(raw: string, max: number): string {
  if (raw.length > max * 4) raw = raw.slice(0, max * 4);
  return raw.replace(HIDDEN, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim();
}

/** A word the editor offers is kept in its one spelling; anything else is kept as written. */
function settled(words: readonly string[], value: string): string {
  const lower = value.toLowerCase();
  return words.includes(lower) ? lower : value;
}

/** A role as it is kept: one short line, a known word in lower case, or `undefined` for none. */
export function cleanStandsAs(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const value = line(raw, LIMITS.maxRoleLength);
  return value ? settled(ROLE_WORDS, value) : undefined;
}

/** A failure scope as it is kept. "data center" and "availability zone" settle on the offered words. */
export function cleanFailureDomain(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const value = line(raw, LIMITS.maxRoleLength);
  if (!value) return undefined;
  const lower = value.toLowerCase();
  if (lower === 'data center' || lower === 'data centre' || lower === 'datacentre') return 'datacenter';
  if (lower === 'availability zone' || lower === 'az') return 'zone';
  return settled(FAILURE_DOMAIN_WORDS, value);
}

/** A documented objective as it is kept: one line of someone's own words. */
export function cleanRecovery(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  return line(raw, LIMITS.maxRecoveryLength) || undefined;
}

export function cleanSuccession(raw: unknown): Succession | undefined {
  return typeof raw === 'string' && (SUCCESSIONS as readonly string[]).includes(raw) ? (raw as Succession) : undefined;
}

export function cleanSuccessionOrder(raw: unknown): number | undefined {
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1) return undefined;
  return Math.min(raw, LIMITS.maxSuccessionOrder);
}

export function cleanDurability(raw: unknown): Durability | undefined {
  return typeof raw === 'string' && (DURABILITIES as readonly string[]).includes(raw) ? (raw as Durability) : undefined;
}

export function cleanReplicationMode(raw: unknown): ReplicationMode | undefined {
  return typeof raw === 'string' && (REPLICATION_MODES as readonly string[]).includes(raw) ? (raw as ReplicationMode) : undefined;
}

export function cleanDelivery(raw: unknown): DeliveryGuarantee | undefined {
  return typeof raw === 'string' && (DELIVERY_GUARANTEES as readonly string[]).includes(raw) ? (raw as DeliveryGuarantee) : undefined;
}

/** Whether a shape can say what it keeps: a store or something that holds messages. */
export function keepsState(node: Pick<DraftNode, 'type'>): boolean {
  return node.type === 'database' || node.type === 'queue';
}

/** The fields this module owns on a shape, for the places that name them together. */
export const STANDING_FIELDS = ['standsAs', 'standsWith', 'succession', 'successionOrder', 'durability', 'recovery', 'failureDomain'] as const;
export type StandingField = (typeof STANDING_FIELDS)[number];

/**
 * What of `candidate`'s standing a shape of this type keeps. Each field is read on its own and
 * against the shape it sits on, never against another shape, so one node can be checked alone.
 */
export function standingOfNode(candidate: Record<string, unknown>, node: Pick<DraftNode, 'type'>): Partial<Pick<DraftNode, StandingField>> {
  const kept: Partial<Pick<DraftNode, StandingField>> = {};
  if (node.type === 'group') {
    const failureDomain = cleanFailureDomain(candidate.failureDomain);
    if (failureDomain) kept.failureDomain = failureDomain;
    return kept;
  }
  if (!isArchitecture(node)) return kept;
  const standsAs = cleanStandsAs(candidate.standsAs);
  if (standsAs) kept.standsAs = standsAs;
  const standsWith = setId(candidate.standsWith);
  if (standsWith) {
    kept.standsWith = standsWith;
    // Only beside a set: a place in line means nothing for a shape that stands with no other.
    const succession = cleanSuccession(candidate.succession);
    if (succession) {
      kept.succession = succession;
      const order = succession === 'candidate' ? cleanSuccessionOrder(candidate.successionOrder) : undefined;
      if (order !== undefined) kept.successionOrder = order;
    }
  }
  if (keepsState(node)) {
    const durability = cleanDurability(candidate.durability);
    if (durability) kept.durability = durability;
  }
  const recovery = cleanRecovery(candidate.recovery);
  if (recovery) kept.recovery = recovery;
  return kept;
}

function setId(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return trimmed && trimmed.length <= LIMITS.maxIdLength ? trimmed : undefined;
}

/**
 * A patch to a shape, held to what a load keeps: a place in line without a set, an order without a
 * candidate and a field on the wrong kind of shape are dropped here as validation would drop them,
 * so what is saved is what is read back. `node` is the shape as it will be once patched.
 */
export function standingAsKept(node: DraftNode): DraftNode {
  const kept = standingOfNode(node as unknown as Record<string, unknown>, node);
  let next = node;
  for (const field of STANDING_FIELDS) {
    if (node[field] === kept[field]) continue;
    if (next === node) next = { ...node };
    if (kept[field] === undefined) delete next[field];
    else (next as Record<StandingField, unknown>)[field] = kept[field];
  }
  return next;
}

/** The semantics that copy data from one store or broker to another. */
const COPIES: ReadonlySet<EdgeSemantic> = new Set<EdgeSemantic>(['replicates', 'syncs', 'cdc']);

/** Whether a connector is a copy of data between two places, the only kind a replication mode is read on. */
export function copiesData(edge: Pick<DraftEdge, 'semantic'>): boolean {
  return edge.semantic !== undefined && COPIES.has(edge.semantic);
}

/** The relations by which a queue, topic or stream hands a message to what processes it. */
const HANDS_OFF: ReadonlySet<EdgeSemantic> = new Set<EdgeSemantic>(['consumes', 'deliversTo', 'fansOut']);

/**
 * Whether a connector is a hand-off of messages to something that processes them: the only kind a
 * delivery guarantee is read on. One end holds messages and the other does not, whichever way the
 * arrow is drawn ("consumes" points at the queue), and the relation is one that hands them on, or
 * is left for the pairing to say.
 */
export function handsMessages(edge: Pick<DraftEdge, 'semantic'>, source: CategorizableNode | undefined, target: CategorizableNode | undefined): boolean {
  if (!source || !target) return false;
  const from = MESSAGING_CATEGORIES.has(categoryOf(source));
  const to = MESSAGING_CATEGORIES.has(categoryOf(target));
  if (from === to) return false;
  if (edge.semantic === undefined) return from;
  return HANDS_OFF.has(edge.semantic);
}

/** A role as it is shown: the word in the case it is drawn in. */
export function roleLabel(standsAs: string): string {
  return standsAs.toUpperCase();
}

const DOMAIN_LABELS: Readonly<Record<string, string>> = {
  zone: 'Zone',
  region: 'Region',
  datacenter: 'Data center',
  site: 'Site',
  rack: 'Rack',
  host: 'Host',
  cluster: 'Cluster',
};

/** A failure scope as a person reads it in a menu or a sentence: "Zone", "Data center", or their own word. */
export function failureDomainLabel(failureDomain: string): string {
  return DOMAIN_LABELS[failureDomain] ?? failureDomain;
}

/** The scope in running text: "zone", "data center". */
export function failureDomainNoun(failureDomain: string): string {
  return (DOMAIN_LABELS[failureDomain] ?? failureDomain).toLowerCase();
}

/**
 * The failure domains a shape sits in, innermost first: every Boundary around it that someone
 * marked as one. `byId` is the shape's own room; a Boundary never spans rooms.
 */
export function failureDomainsOf(node: Pick<DraftNode, 'parentId'>, byId: ReadonlyMap<string, DraftNode>): DraftNode[] {
  const chain: DraftNode[] = [];
  const seen = new Set<string>();
  let parentId = node.parentId;
  while (parentId && !seen.has(parentId)) {
    seen.add(parentId);
    const parent = byId.get(parentId);
    if (!parent) break;
    if (parent.type === 'group' && parent.failureDomain) chain.push(parent);
    parentId = parent.parentId;
  }
  return chain;
}

/** The innermost failure domain two shapes of one room both sit in, if any. */
export function sharedFailureDomain(a: Pick<DraftNode, 'parentId'>, b: Pick<DraftNode, 'parentId'>, byId: ReadonlyMap<string, DraftNode>): DraftNode | undefined {
  const around = new Set(failureDomainsOf(b, byId).map((domain) => domain.id));
  return failureDomainsOf(a, byId).find((domain) => around.has(domain.id));
}
