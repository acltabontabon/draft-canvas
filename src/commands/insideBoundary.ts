import { hasNamespaces, isCluster, runsConnectors } from '../document/boundaryKinds';
import { boundariesRound } from '../document/belonging';
import { carriesMessages, resourceMadeIn } from '../document/destinations';
import type { CreateNodeInput } from '../document/factory';
import { isFolded } from '../document/folding';
import type { DraftDocument, DraftNode } from '../document/types';
import { useEditorStore } from '../store/editorStore';
import { useUiStore } from '../store/uiStore';
import type { Command, CommandContext } from './types';

type Inside = Omit<CreateNodeInput, 'x' | 'y' | 'parentId'>;

/** Puts a new shape in a boundary with its name ready to be typed, as every other shape is made. */
function addInsideBoundary(boundaryId: string, what: Inside, label: string): void {
  const made = useEditorStore.getState().addInside(boundaryId, what, label);
  if (made) useUiStore.getState().requestEdit(made.id);
}

type Row = [id: string, title: string, what: Inside, keywords: string[]];

const SUBNETS: Row[] = [
  ['add-inside-private-subnet', 'Add private subnet', { type: 'group', boundaryPreset: 'private-subnet', text: 'Private Subnet' }, ['subnet', 'inside', 'cidr']],
  ['add-inside-public-subnet', 'Add public subnet', { type: 'group', boundaryPreset: 'public-subnet', text: 'Public Subnet' }, ['subnet', 'inside', 'cidr']],
];
const ZONE: Row = ['add-inside-zone', 'Add availability zone', { type: 'group', boundaryPreset: 'zone', failureDomain: 'zone', text: 'Availability Zone' }, ['az', 'zone', 'inside']];
const NETWORK: Row = ['add-inside-network', 'Add network', { type: 'group', boundaryPreset: 'network', text: 'VPC' }, ['vpc', 'vnet', 'inside']];
const NAMESPACE: Row = ['add-inside-namespace', 'Add namespace', { type: 'group', boundaryPreset: 'group', text: 'Namespace' }, ['kubernetes', 'k8s', 'inside']];
const SERVICE: Row = ['add-inside-service', 'Add service', { type: 'service' }, ['workload', 'pod', 'inside']];

/**
 * What a Boundary is asked to hold next, where its kind says: another topic or queue in a cluster
 * whose product carries them, a connector where those run, a namespace or a service where anything
 * runs, a subnet or a zone in a network, a network in a region. Every other Boundary is filled by
 * putting shapes into it, and what goes in one is anybody's guess. Nothing here says what has to be
 * in what: a subnet can be drawn anywhere, with or without a network round it. Nothing on a collapsed one,
 * where what was added would be out of sight as soon as it was made.
 */
export function insideBoundaryCommands(ctx: CommandContext, node: DraftNode): Command[] {
  return insideOf(ctx.editor.document, node).map(([id, title, what, keywords]) => ({ id, title, group: 'selection', keywords, primary: true, run: () => addInsideBoundary(node.id, what, title) }));
}

/** Which of them a Boundary is offered now, as one word a selector can compare. */
export function insideOffers(doc: DraftDocument, node: DraftNode): string {
  return insideOf(doc, node).map(([id]) => id).join(' ');
}

function insideOf(doc: DraftDocument, node: DraftNode): Row[] {
  if (isFolded(node)) return [];
  if (node.boundaryPreset === 'network') return [...SUBNETS, ZONE];
  // A zone of a network is where its subnets are. One that is a data center, or a cluster's, is not.
  if (node.boundaryPreset === 'zone') return boundariesRound(new Map(doc.nodes.map((entry) => [entry.id, entry])), node.id).some((round) => round.boundaryPreset === 'network') ? SUBNETS : [];
  if (node.failureDomain === 'region') return [NETWORK];
  if (!isCluster(node)) return [];
  if (runsConnectors(node)) {
    return [
      ['add-inside-source', 'Add source connector', { type: 'service', serviceKind: 'worker', text: 'Source Connector' }, ['cdc', 'debezium', 'ingest', 'inside']],
      ['add-inside-sink', 'Add sink connector', { type: 'service', serviceKind: 'worker', text: 'Sink Connector' }, ['export', 'load', 'inside']],
    ];
  }
  if (carriesMessages(doc, node)) {
    const made = resourceMadeIn(doc, node);
    return made.queueKind === 'queue'
      ? [['add-inside-queue', 'Add queue', made, ['queue', 'inside']]]
      : [['add-inside-topic', 'Add topic', made, ['topic', 'stream', 'inside']]];
  }
  return hasNamespaces(node) ? [NAMESPACE, SERVICE] : [SERVICE];
}

/** The ids these are run by, in the order a menu shows them. */
export const INSIDE_IDS = [...SUBNETS, ZONE, NETWORK, NAMESPACE].map(([id]) => id).concat('add-inside-topic', 'add-inside-queue', 'add-inside-source', 'add-inside-sink', SERVICE[0]);
