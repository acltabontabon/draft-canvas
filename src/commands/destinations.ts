import { carriesMessages, clusterEnd, clusterOf, messagingClusters, resourceMadeIn, resourcesIn } from '../document/destinations';
import { holdsTheOther } from '../document/connectorSemantics';
import { displayNameFor } from '../document/factory';
import { drawnFor, isFolded } from '../document/folding';
import { pipelineEnd } from '../document/technologyKind';
import type { DraftDocument, DraftEdge, DraftNode } from '../document/types';
import { useEditorStore } from '../store/editorStore';
import { useUiStore, type DestinationMenuState } from '../store/uiStore';
import type { Rankable } from './fuzzy';
import type { Command, CommandContext } from './types';

/**
 * Which topic an arrow means. One list, asked for in several places: the drop that drew an arrow to a
 * cluster, a connector's own panel and menu, and **Publish to…** on a shape. An arrow to a cluster is
 * already drawn when the list opens, and leaving the list leaves it as it is.
 */

/** Where an arrow can be made to end: something drawn, or a topic still to be made. */
export type Landing = { id: string } | { inside: string } | { beside: true };

export interface Destination extends Rankable {
  id: string;
  kind: 'whole' | 'existing' | 'new';
  title: string;
  /** Beside the title: which cluster it is in, or that these two are joined already. */
  hint?: string;
  /** What the row draws. */
  shape: Pick<DraftNode, 'type'> & Partial<DraftNode>;
  to: Landing;
  /** Where the arrow ends now. */
  current?: boolean;
  /** Made with the name typed here or not at all: in a collapsed cluster there is no shape to type it on after. */
  named?: true;
}

const nameOf = (node: DraftNode) => displayNameFor(node).split('\n')[0]!.trim();

/** What a topic of its own is, beside a shape and in no cluster. */
const LOOSE_TOPIC = { type: 'queue', queueKind: 'stream', text: 'Topic' } as const;
const ON_ITS_OWN: Destination = { id: 'new', kind: 'new', title: 'New topic', shape: LOOSE_TOPIC, to: { beside: true } };

function existing(node: DraftNode, joined: (id: string) => boolean, home: string | undefined, at?: string): Destination {
  return {
    id: node.id,
    kind: 'existing',
    title: nameOf(node),
    shape: { type: 'queue', queueKind: node.queueKind, deliveryRole: node.deliveryRole },
    to: { id: node.id },
    ...(node.id === at ? { current: true } : joined(node.id) ? { hint: 'connected' } : home ? { hint: home } : {}),
    ...(home ? { keywords: [home] } : {}),
  };
}

/** The cluster itself: named by what it is where one cluster is asked about, by its own name among several. */
function whole(cluster: DraftNode, among: boolean, at?: string): Destination {
  return {
    id: cluster.id,
    kind: 'whole',
    ...(among ? { title: nameOf(cluster), hint: 'whole cluster' } : { title: 'Whole cluster', keywords: [nameOf(cluster)] }),
    shape: { type: 'group', boundaryPreset: 'cluster', accent: cluster.accent },
    to: { id: cluster.id },
    ...(cluster.id === at ? { current: true } : {}),
  };
}

function another(doc: DraftDocument, cluster: DraftNode, several: boolean): Destination {
  const made = resourceMadeIn(doc, cluster);
  return {
    id: `new:${cluster.id}`,
    kind: 'new',
    title: `New ${made.text.toLowerCase()}`,
    ...(several ? { hint: nameOf(cluster) } : {}),
    shape: { type: made.type, queueKind: made.queueKind },
    to: { inside: cluster.id },
    ...(drawnFor(doc.nodes, cluster.id) !== cluster.id || isFolded(cluster) ? { named: true as const } : {}),
  };
}

/** Everything this arrow could end at, in the order the canvas reads. Empty when what it is about is gone. */
export function destinationsFor(doc: DraftDocument, asked: DestinationMenuState): Destination[] {
  if ('edges' in asked) {
    const drawn = doc.edges.filter((edge) => asked.edges.includes(edge.id));
    const found = drawn[0] && clusterEnd(doc, drawn[0]);
    if (!found || found.end !== asked.end) return [];
    const { cluster, at, end } = found;
    const far = end === 'target' ? 'source' : 'target';
    // Joined already by another arrow, from every shape these leave: there is nothing left to draw.
    const joined = (id: string) =>
      drawn.every((edge) => doc.edges.some((other) => other.id !== edge.id && other[end] === id && other[far] === edge[far]));
    // From one topic to another of the same cluster (a dead letter topic), the cluster holds both ends
    // and is not somewhere to go; nor is the topic the arrow leaves.
    const others = doc.nodes.filter((node) => drawn.some((edge) => edge[far] === node.id));
    const holdsThem = others.some((node) => holdsTheOther(cluster, node, doc.nodes));
    return [
      ...(holdsThem ? [] : [whole(cluster, false, at.id)]),
      ...resourcesIn(doc, cluster.id)
        .filter((node) => !others.includes(node))
        .map((node) => existing(node, joined, undefined, at.id)),
      another(doc, cluster, false),
    ];
  }

  const { shape, way } = asked;
  if (!doc.nodes.some((node) => node.id === shape)) return [];
  const joined = (id: string) => doc.edges.some((edge) => (way === 'publish' ? edge.source === shape && edge.target === id : edge.source === id && edge.target === shape));
  const clusters = messagingClusters(doc);
  const loose = doc.nodes.filter((node) => node.type === 'queue' && !clusterOf(doc, node)).sort((a, b) => a.y - b.y || a.x - b.x);
  const several = clusters.length + (loose.length > 0 ? 1 : 0) > 1;
  return [
    ...clusters.flatMap((cluster) => resourcesIn(doc, cluster.id).map((node) => existing(node, joined, several ? nameOf(cluster) : undefined))),
    ...loose.map((node) => existing(node, joined, undefined)),
    ...clusters.map((cluster) => whole(cluster, true)),
    ...clusters.map((cluster) => another(doc, cluster, several)),
    // One of its own, for a topic nobody has drawn a cluster round. Only for what publishes: a new
    // topic nothing writes to is not somewhere to read from.
    ...(way === 'publish' ? [{ ...ON_ITS_OWN, ...(clusters.length > 0 ? { hint: 'on its own' } : {}) }] : []),
  ];
}

/** Ends the arrow where the list was told, making the topic first where it is a new one. One undo step. */
export function takeDestination(asked: DestinationMenuState, chosen: Destination, name?: string): void {
  const editor = useEditorStore.getState();
  // Nobody has named it: it opens ready to be typed on, as every shape made by hand does.
  const nameNext = (id: string | null | undefined) => {
    if (id && !name) useUiStore.getState().requestEdit(id);
  };
  const { to } = chosen;
  if ('edges' in asked) {
    if ('beside' in to) return;
    const landed = editor.landEnds(asked.edges, asked.end, 'inside' in to ? { ...to, ...(name ? { text: name } : {}) } : to, { joins: asked.drawn });
    if ('inside' in to) nameNext(landed);
    return;
  }

  const { shape, way } = asked;
  const join = (id: string) => (way === 'publish' ? editor.connect(shape, id) : editor.connect(id, shape));
  const label = way === 'publish' ? 'Publish to topic' : 'Consume from topic';
  if ('id' in to) {
    join(to.id);
  } else if ('beside' in to) {
    editor.addCompanion(shape, { ...LOOSE_TOPIC, ...(name ? { text: name } : {}) }, label);
    nameNext(useEditorStore.getState().selection.nodes[0]);
  } else {
    const cluster = editor.document.nodes.find((node) => node.id === to.inside);
    if (!cluster) return;
    editor.beginInteraction(label);
    const made = editor.addInside(cluster.id, { ...resourceMadeIn(editor.document, cluster), ...(name ? { text: name } : {}) }, label);
    if (made && join(made.id) && !name) editor.setSelection({ nodes: [made.id], edges: [] });
    useEditorStore.getState().endInteraction(label);
    nameNext(made?.id);
  }
}

/**
 * Asks which topic an arrow just drawn to a cluster means, beside where it was let go. `drawn` says
 * the arrow was made by this gesture, so the answer is part of the same undo step. Silent wherever
 * next-shape suggestions are turned off, and for an arrow that already ends at a topic.
 */
export function offerDestinations(edges: readonly string[], at: { x: number; y: number }, drawn = true): void {
  const ui = useUiStore.getState();
  const { document } = useEditorStore.getState();
  const first = document.edges.find((edge) => edge.id === edges[0]);
  const found = first && clusterEnd(document, first);
  if (!ui.continuationsEnabled || !found || found.at.id !== found.cluster.id) return;
  ui.setDestinationMenu({ edges, end: found.end, at, beside: found.cluster.id, ...(drawn ? { drawn } : {}) });
}

/** For a connector that stands at a cluster, or at a topic in one: which topic it means. */
export function destinationCommands(ctx: CommandContext, edge: DraftEdge): Command[] {
  const found = clusterEnd(ctx.editor.document, edge);
  if (!found) return [];
  const word = resourceMadeIn(ctx.editor.document, found.cluster).text.toLowerCase();
  return [
    {
      id: 'edge-destination',
      title: found.at.id === found.cluster.id ? `Choose ${word}…` : `Change ${word}…`,
      group: 'connector',
      keywords: ['topic', 'queue', 'stream', 'destination', 'cluster', 'reconnect', 'retarget'],
      hint: nameOf(found.cluster),
      // Beside what was right-clicked while a menu is open, else beside the connector itself.
      run: (inner) => inner.ui.setDestinationMenu({ edges: [edge.id], end: found.end, ...(inner.ui.contextMenu ? { at: inner.ui.contextMenu.screenPosition } : {}) }),
    },
  ];
}

/**
 * A service's topics, without dragging an arrow across the canvas to them. Offered once the view has
 * a topic, a queue or a cluster that carries them, so a diagram without messaging never hears of it;
 * a connector that brings data in is offered its topic from the start, since there is nowhere else
 * for what it reads to go. Its tile, and that of one that takes data out.
 */
export function messagingCommands(ctx: CommandContext, node: DraftNode): Command[] {
  if (node.type !== 'service') return [];
  const { document } = ctx.editor;
  const some = hasDestinations(document);
  const pipeline = pipelineEnd(node);
  const commands: Command[] = [];
  if (some || pipeline === 'source') {
    commands.push({
      id: 'publish-to-topic',
      title: some ? 'Publish to…' : 'Publish to topic',
      group: 'selection',
      keywords: ['topic', 'queue', 'stream', 'kafka', 'produce', 'send', 'emit', 'event', 'destination'],
      hint: some ? 'A topic or queue' : 'Add the topic its changes go to',
      ...(pipeline === 'source' ? { primary: true } : {}),
      // With one place to go there is nothing to choose: the topic is made and named.
      run: (inner) => (some ? inner.ui.setDestinationMenu({ shape: node.id, way: 'publish' }) : takeDestination({ shape: node.id, way: 'publish' }, ON_ITS_OWN)),
    });
  }
  if (some) {
    commands.push({
      id: 'consume-from-topic',
      title: 'Consume from…',
      group: 'selection',
      keywords: ['topic', 'queue', 'stream', 'kafka', 'subscribe', 'listen', 'read', 'event'],
      hint: 'A topic or queue',
      ...(pipeline === 'sink' && !consumes(document, node.id) ? { primary: true } : {}),
      run: (inner) => inner.ui.setDestinationMenu({ shape: node.id, way: 'consume' }),
    });
  }
  return commands;
}

/** Whether the view has a topic, a queue, or a cluster to put one in. */
export function hasDestinations(doc: DraftDocument): boolean {
  return doc.nodes.some((node) => node.type === 'queue' || carriesMessages(doc, node));
}

/** Whether something it takes messages from is drawn. */
export function consumes(doc: DraftDocument, id: string): boolean {
  const from = new Set(doc.edges.filter((edge) => edge.target === id).map((edge) => edge.source));
  return doc.nodes.some((node) => from.has(node.id) && (node.type === 'queue' || carriesMessages(doc, node)));
}
