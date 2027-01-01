import { beforeEach, describe, expect, it, vi } from 'vitest';
import { planArrange, planTidy } from '../src/agent/layoutPlan';
import { contextMenuCommandsFor, menuItemsOf } from '../src/commands/contextMenu';
import { destinationsFor } from '../src/commands/destinations';
import { commandsFor, multiCommands, nodeCommands, primaryCommandsFor } from '../src/commands/registry';
import { suggestionsFor } from '../src/commands/suggest';
import type { CommandContext } from '../src/commands/types';
import { MATRIX, type NodeCategory } from '../src/document/connectorSemantics';
import { relationshipCaptionLabel, severally } from '../src/document/edgeSemantics';
import { createDocument, type CreateNodeInput } from '../src/document/factory';
import { asSeen, behindOf, countInWords, drawnEdges, drawnLookup, edgesBehind, foldedAway, isFloor, isFolded, openPointsDrawn, pickedAsDrawn, saidAtCard, seenDocument, shownNodes, tierDrawn, type FoldedCard } from '../src/document/folding';
import type { DraftDocument, DraftNode } from '../src/document/types';
import { parseDocument } from '../src/document/validate';
import { nodeReading } from '../src/nodes/readings';
import { renderDocumentSvg } from '../src/render/svg/document';
import { drawnDocument, drawnEdges as linesOf, drawnNodes, lineOf, whereDrawn } from '../src/store/drawn';
import { __resetInteraction, useEditorStore } from '../src/store/editorStore';
import { outageIn, outageNodeReading, outageOfMany } from '../src/store/outage';
import { nodeIndex } from '../src/store/selectors';
import { useUiStore } from '../src/store/uiStore';
import { stubContext } from './commandStubs';

vi.mock('../src/lib/preferences', async (original) => ({ ...(await original<object>()), readPreference: () => null, writePreference: () => undefined }));

const store = () => useEditorStore.getState();
const doc = () => store().document;
const node = (id: string) => doc().nodes.find((entry) => entry.id === id)!;
const context = (): CommandContext => stubContext();
const ids = (commands: { id: string }[]) => commands.map((command) => command.id);
const inMenu = (id: string) => ids(menuItemsOf(contextMenuCommandsFor(context(), { kind: 'node', id }, { x: 0, y: 0 })).map((item) => item.command));
const add = (input: Partial<CreateNodeInput> & Pick<CreateNodeInput, 'type' | 'x' | 'y'>): DraftNode => store().addNode(input as CreateNodeInput)!;
const service = (text: string, x: number, y: number) => add({ type: 'service', serviceKind: 'api', text, x, y });
const topic = (cluster: string, text: string) => store().addInside(cluster, { type: 'queue', queueKind: 'stream', text }, 'Add topic')!;
const join = (from: DraftNode, to: DraftNode) => store().connect(from.id, to.id)!.id;
/** The lines on the canvas, by what each says. */
const said = () => linesOf(store()).map((line) => behindOf(line)?.says ?? line.semantic ?? '');
const inside = (outer: DraftNode, inner: DraftNode) => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;

/** Two services publishing to a cluster's topics, and two reading from them. */
function eventBus() {
  const orders = service('Orders API', 0, 0);
  const payments = service('Payments API', 0, 300);
  const bus = add({ type: 'group', boundaryPreset: 'cluster', text: 'Event bus', technology: 'Amazon MSK', x: 500, y: 0, width: 320, height: 420 });
  const [placed, settled, refunds] = ['orders.placed', 'payments.settled', 'refunds.issued'].map((name) => topic(bus.id, name)) as [DraftNode, DraftNode, DraftNode];
  const fulfilment = service('Fulfilment', 1200, 0);
  const ledger = service('Ledger', 1200, 300);
  const joined = {
    ordersPlaced: join(orders, placed),
    paymentsSettled: join(payments, settled),
    paymentsRefunds: join(payments, refunds),
    placedFulfilment: join(placed, fulfilment),
    settledLedger: join(settled, ledger),
    refundsLedger: join(refunds, ledger),
  };
  return { orders, payments, bus, placed, settled, refunds, fulfilment, ledger, joined };
}
const collapse = (...boundaries: DraftNode[]) => store().collapseBoundaries(boundaries.map((entry) => entry.id), true);
const expand = (...boundaries: DraftNode[]) => store().collapseBoundaries(boundaries.map((entry) => entry.id), false);

beforeEach(() => {
  __resetInteraction();
  store().setDocument(createDocument());
  useUiStore.setState({ editRequestId: null, destinationMenu: null });
});

describe('a collapsed boundary', () => {
  it('is drawn as one card that says what it holds, and the rest as it was', () => {
    const { bus, orders, payments, fulfilment, ledger } = eventBus();
    expect(collapse(bus)).toBe(true);
    const shown = shownNodes(doc().nodes);
    expect(shown.map((entry) => entry.id)).toEqual([orders.id, payments.id, bus.id, fulfilment.id, ledger.id]);
    const card = drawnLookup(doc().nodes).get(bus.id) as FoldedCard;
    expect(card.holds).toBe('3 topics');
    expect(nodeReading(card)).toBe('Event bus, cluster, Amazon MSK, collapsed, 3 topics');
    expect([isFloor(card), isFolded(card)]).toEqual([false, true]);
    // Everything else is the very shape it was, so nothing about it is worked out again.
    for (const id of [orders.id, payments.id, fulfilment.id, ledger.id]) expect(shown.find((entry) => entry.id === id)).toBe(node(id));
  });

  it('changes nothing the diagram says', () => {
    const { bus, joined } = eventBus();
    store().createFlow('Checkout');
    store().addEdgeToFlow(doc().flows[0]!.id, joined.ordersPlaced);
    const before = doc();
    collapse(bus);
    expect(doc().edges).toBe(before.edges);
    expect(doc().flows).toBe(before.flows);
    for (const was of before.nodes) if (was.id !== bus.id) expect(node(was.id)).toBe(was);
    const { folded, width: _w, height: _h, ...card } = node(bus.id);
    const { width, height, ...rest } = before.nodes.find((entry) => entry.id === bus.id)!;
    expect(card).toEqual(rest);
    expect(folded).toEqual({ width, height });
  });

  it('opens again to the very diagram there was, however often', () => {
    const { bus } = eventBus();
    const before = doc();
    for (let times = 0; times < 4; times += 1) {
      collapse(bus);
      expect(node(bus.id).width).toBeLessThan(before.nodes.find((entry) => entry.id === bus.id)!.width + 1);
      expand(bus);
      expect(doc().nodes).toEqual(before.nodes);
      expect(doc().edges).toEqual(before.edges);
    }
  });

  it('is one undo step each way', () => {
    const { bus } = eventBus();
    const before = doc();
    collapse(bus);
    expect(store().history.past.at(-1)!.label).toBe('Collapse Event bus');
    const folded = doc();
    store().undo();
    expect(doc().nodes).toEqual(before.nodes);
    store().redo();
    expect(doc().nodes).toEqual(folded.nodes);
  });

  it('hands back the very arrays while nothing is collapsed', () => {
    eventBus();
    expect(shownNodes(doc().nodes)).toBe(doc().nodes);
    expect(drawnEdges(doc().nodes, doc().edges)).toBe(doc().edges);
    expect(seenDocument(doc())).toBe(doc());
    expect(drawnDocument(store())).toBe(doc());
    expect(openPointsDrawn(doc())).toBe(doc().openPoints);
    const picked = { nodes: [doc().nodes[0]!.id], edges: [] };
    expect(pickedAsDrawn(doc(), picked)).toBe(picked);
  });

  it('is offered only for a boundary with something in it, and never for one locked in place', () => {
    const { bus } = eventBus();
    const empty = add({ type: 'group', text: 'Empty', x: 0, y: 900, width: 200, height: 200 });
    expect(collapse(empty)).toBe(false);
    store().holdNodes([bus.id], true);
    expect(collapse(bus)).toBe(false);
    expect(isFolded(node(bus.id))).toBe(false);
  });

  it('is the outermost one that is collapsed, and what is inside it keeps its own', () => {
    const { bus } = eventBus();
    store().setSelection({ nodes: [bus.id], edges: [] });
    store().groupSelection({ text: 'Data VPC', boundaryPreset: 'network' });
    const vpc = doc().nodes.find((entry) => entry.text === 'Data VPC')!;
    collapse(bus);
    collapse(vpc);
    expect(new Set(foldedAway(doc().nodes).values())).toEqual(new Set([vpc.id]));
    expect((drawnLookup(doc().nodes).get(vpc.id) as FoldedCard).holds).toBe('1 cluster · 3 topics');
    expand(vpc);
    expect(isFolded(node(bus.id))).toBe(true);
    expect((drawnLookup(doc().nodes).get(bus.id) as FoldedCard).holds).toBe('3 topics');
  });
});

describe('the lines at a collapsed boundary', () => {
  it('say which topic each leads to, and are one where they run between the same two shapes', () => {
    const { bus, joined } = eventBus();
    collapse(bus);
    expect(said()).toEqual(['publishes to orders.placed', 'publishes to payments.settled, refunds.issued', 'orders.placed read by', 'payments.settled, refunds.issued read by']);
    const line = lineOf(store(), joined.paymentsRefunds)!;
    // Counted where there is no room for two names.
    expect(behindOf(line)!.short).toBe('publishes to 2 topics');
    expect(line.id).toBe(joined.paymentsSettled);
    expect(edgesBehind(line)).toEqual([joined.paymentsSettled, joined.paymentsRefunds]);
  });

  it('are the picked connector’s when one of several is picked, and say that one', () => {
    const { bus, joined } = eventBus();
    collapse(bus);
    store().setSelection({ nodes: [], edges: [joined.paymentsRefunds] });
    const line = lineOf(store(), joined.paymentsRefunds)!;
    expect(line.id).toBe(joined.paymentsRefunds);
    expect(behindOf(line)!.says).toBe('publishes to refunds.issued');
    expect(said()).toHaveLength(4);
    // Delete takes what is named, and nothing else that ran along it.
    store().deleteSelection();
    expect(doc().edges.map((edge) => edge.id)).not.toContain(joined.paymentsRefunds);
    expect(doc().edges.map((edge) => edge.id)).toContain(joined.paymentsSettled);
  });

  it('are the same objects while nothing they are drawn from changed', () => {
    const { bus, orders } = eventBus();
    collapse(bus);
    const before = linesOf(store());
    store().updateNodeText(orders.id, 'Orders');
    const after = linesOf(store());
    expect(after.map((line, index) => line === before[index])).toEqual([true, true, true, true]);
  });

  it('keep the steps of the flow on screen, and what has an open question, on lines of their own', () => {
    const { bus, joined } = eventBus();
    const flow = store().createFlow('Settle')!;
    store().addEdgeToFlow(flow, joined.paymentsRefunds);
    collapse(bus);
    store().setSelectedFlowId(flow);
    expect(said()).toEqual(['publishes to orders.placed', 'publishes to payments.settled', 'publishes to refunds.issued', 'orders.placed read by', 'payments.settled, refunds.issued read by']);
    store().setSelectedFlowId(null);
    store().addOpenPoint('awaiting', [{ kind: 'edge', id: joined.refundsLedger }]);
    expect(said()).toEqual(['publishes to orders.placed', 'publishes to payments.settled, refunds.issued', 'orders.placed read by', 'payments.settled read by', 'refunds.issued read by']);
  });

  it('say a typed label with the name it leads to', () => {
    const { bus, joined } = eventBus();
    store().updateEdgeLabel(joined.ordersPlaced, 'OrderPlaced v2');
    collapse(bus);
    expect(said()[0]).toBe('OrderPlaced v2 · orders.placed');
    expect(saidAtCard(doc().nodes, doc().edges.find((edge) => edge.id === joined.paymentsSettled)!)).toBe('publishes to payments.settled');
  });

  it('say what is common to several, never one connector’s own words for all of them', () => {
    const { bus, joined } = eventBus();
    store().updateEdgeLabel(joined.paymentsSettled, 'Settled');
    store().updateEdgeLabel(joined.paymentsRefunds, 'Refunded');
    collapse(bus);
    expect(said()).toContain('publishes to payments.settled, refunds.issued');
    store().setSelection({ nodes: [], edges: [joined.paymentsRefunds] });
    expect(said()).toContain('Refunded · refunds.issued');
    // With the same words on both, those are what it says.
    store().updateEdgeLabel(joined.paymentsRefunds, 'Settled');
    store().setSelection({ nodes: [], edges: [] });
    expect(said()).toContain('Settled · payments.settled, refunds.issued');
  });

  it('keep an action that is put back, and what puts it back, apart from the rest', () => {
    const orders = service('Orders', 0, 0);
    const billing = add({ type: 'group', boundaryPreset: 'system', text: 'Billing', x: 500, y: 0, width: 320, height: 420 });
    const [charges, refunds, ledger] = ['Charges', 'Refunds', 'Ledger'].map((text) => store().addInside(billing.id, { type: 'service', serviceKind: 'api', text }, 'Add')!) as [DraftNode, DraftNode, DraftNode];
    const charge = join(orders, charges);
    join(orders, refunds);
    join(orders, ledger);
    store().addCompensation(charge, refunds.id);
    collapse(billing);
    const lines = linesOf(store());
    expect(lines.map((line) => [edgesBehind(line).length, behindOf(line)?.says, Boolean(line.compensationFor)])).toEqual([
      [1, 'calls Charges', false],
      [2, 'calls Refunds, Ledger', false],
      [1, undefined, true],
    ]);
    // It ends at the card like the one it puts back, so the two are still drawn as a pair.
    expect(lines.map((line) => [line.source, line.target])).toEqual(Array.from({ length: 3 }, () => [orders.id, billing.id]));
  });

  it('are none for a connector that stays inside', () => {
    const { bus, placed, refunds } = eventBus();
    const within = join(placed, refunds);
    collapse(bus);
    expect(linesOf(store()).flatMap(edgesBehind)).not.toContain(within);
    expect(lineOf(store(), within)).toBeUndefined();
    // Asked for by name, it is picked as the card it is in.
    store().setSelection({ nodes: [], edges: [within] });
    expect(store().selection).toEqual({ nodes: [bus.id], edges: [] });
  });

  it('are plural where several topics speak', () => {
    const captions = new Set(
      Object.entries(MATRIX).flatMap(([pair, { relations }]) => {
        const [source, target] = pair.split('>') as [NodeCategory, NodeCategory];
        return relations.map((semantic) => relationshipCaptionLabel(semantic, { source, target }));
      }),
    );
    expect(captions.size).toBeGreaterThan(30);
    /** What one of them does, from what several do. */
    const alone = (verb: string) => (/[^aeiou]y$/.test(verb) ? `${verb.slice(0, -1)}ies` : /(ss|sh|ch|x|o)$/.test(verb) ? `${verb}es` : `${verb}s`);
    for (const caption of captions) {
      const [one, several] = [caption, severally(caption)].map((text) => text.split(' ')[0]!) as [string, string];
      expect(several === one ? /[^s]s$/.test(one) : alone(several) !== one, caption).toBe(false);
    }
    expect(severally('delivers to')).toBe('deliver to');
  });
});

describe('a card on the canvas', () => {
  it('is what is picked when something inside it is asked for', () => {
    const { bus, placed, settled, orders } = eventBus();
    collapse(bus);
    store().setSelection({ nodes: [placed.id, settled.id, orders.id], edges: [] });
    expect(store().selection.nodes).toEqual([bus.id, orders.id]);
  });

  it('carries what it holds, whatever moves it', () => {
    const { bus, placed, orders } = eventBus();
    const off = { x: placed.x - bus.x, y: placed.y - bus.y };
    collapse(bus);
    const stands = () => ({ x: node(placed.id).x - node(bus.id).x, y: node(placed.id).y - node(bus.id).y });
    store().setSelection({ nodes: [bus.id], edges: [] });
    store().nudgeSelection(30, -20);
    expect(stands()).toEqual(off);
    store().setSelection({ nodes: [bus.id, orders.id], edges: [] });
    store().align('bottom');
    expect(stands()).toEqual(off);
    store().commitMove(new Map([[bus.id, { x: 900, y: 700 }]]), [bus.id]);
    expect(node(bus.id)).toMatchObject({ x: 900, y: 700 });
    expect(stands()).toEqual(off);
    expand(bus);
    expect(stands()).toEqual(off);
    expect(inside(node(bus.id), node(placed.id))).toBe(true);
  });

  it('carries what is locked in place inside it: that is locked in there', () => {
    const { bus, placed } = eventBus();
    store().holdNodes([placed.id], true);
    collapse(bus);
    store().commitMove(new Map([[bus.id, { x: 900, y: 700 }]]), [bus.id]);
    expect(node(placed.id)).toMatchObject({ x: placed.x + 400, y: placed.y + 700, held: true });
    expand(bus);
    expect(inside(node(bus.id), node(placed.id))).toBe(true);
  });

  it('is as big as its words, and opens to the size it had', () => {
    const { bus } = eventBus();
    const { width, height } = node(bus.id);
    collapse(bus);
    const small = node(bus.id).width;
    store().updateNodeText(bus.id, 'The event bus everything here publishes its changes to');
    expect(node(bus.id).width).toBeGreaterThan(small);
    expand(bus);
    expect(node(bus.id)).toMatchObject({ width, height });
  });

  it('takes one more in without opening, and holds it when it does', () => {
    const { bus } = eventBus();
    collapse(bus);
    const made = topic(bus.id, 'payments.failed');
    expect(isFolded(node(bus.id))).toBe(true);
    expect((drawnLookup(doc().nodes).get(bus.id) as FoldedCard).holds).toBe('4 topics');
    expect(store().selection.nodes).toEqual([bus.id]);
    const loose = add({ type: 'queue', queueKind: 'stream', text: 'audit.log', x: 0, y: 900 });
    expect(store().putInBoundary([loose.id], bus.id)).toBe(true);
    expect((drawnLookup(doc().nodes).get(bus.id) as FoldedCard).holds).toBe('5 topics');
    expand(bus);
    for (const id of [made.id, loose.id]) expect(inside(node(bus.id), node(id))).toBe(true);
  });

  it('makes room for itself where something was put beside it since', () => {
    const { bus, fulfilment } = eventBus();
    collapse(bus);
    const near = service('Search', node(bus.id).x + node(bus.id).width + 40, 0);
    const wasAt = node(near.id).x;
    expand(bus);
    const open = node(bus.id);
    expect(node(near.id).x).toBeGreaterThanOrEqual(open.x + open.width);
    expect(node(near.id).x).toBeGreaterThan(wasAt);
    // By what is missing and no more.
    expect(node(near.id).x - (open.x + open.width)).toBeLessThanOrEqual(80);
    expect(node(fulfilment.id).x).toBeGreaterThan(node(near.id).x);
  });

  it('gives everything back when it is ungrouped, and takes everything with it when it is deleted', () => {
    const { bus, placed, settled, refunds } = eventBus();
    collapse(bus);
    store().setSelection({ nodes: [bus.id], edges: [] });
    store().ungroupSelection();
    expect(foldedAway(doc().nodes).size).toBe(0);
    for (const id of [placed.id, settled.id, refunds.id]) expect(node(id).parentId).toBeUndefined();
    store().undo();
    expect(isFolded(node(bus.id))).toBe(true);
    store().deleteSelection();
    expect(doc().nodes.map((entry) => entry.text)).toEqual(['Orders API', 'Payments API', 'Fulfilment', 'Ledger']);
  });

  it('is copied collapsed, with what it holds', () => {
    const { bus } = eventBus();
    collapse(bus);
    store().setSelection({ nodes: [bus.id], edges: [] });
    store().duplicateSelection();
    const copy = node(store().selection.nodes[0]!);
    expect(store().selection.nodes).toHaveLength(1);
    expect(copy.id).not.toBe(bus.id);
    expect(isFolded(copy)).toBe(true);
    expect((drawnLookup(doc().nodes).get(copy.id) as FoldedCard).holds).toBe('3 topics');
    expand(copy);
    const held = doc().nodes.filter((entry) => entry.parentId === copy.id);
    expect(held.map((entry) => entry.text)).toEqual(['orders.placed', 'payments.settled', 'refunds.issued']);
    for (const each of held) expect(inside(node(copy.id), each)).toBe(true);
  });

  it('wears the open points of what is inside it', () => {
    const { bus, placed } = eventBus();
    store().addOpenPoint('awaiting', [{ kind: 'node', id: placed.id }], 'How long are these kept?');
    collapse(bus);
    expect(openPointsDrawn(doc())[0]!.targets).toEqual([{ kind: 'node', id: bus.id }]);
    expect(doc().openPoints[0]!.targets).toEqual([{ kind: 'node', id: placed.id }]);
  });
});

describe('where what is said of something is drawn', () => {
  it('is on the card for what is inside it, and on the line for what leads out', () => {
    const { bus, placed, orders, settled, refunds, joined } = eventBus();
    const within = join(settled, refunds);
    const at = (kind: 'node' | 'edge', id: string) => whereDrawn(store(), { kind, id });
    expect([at('node', placed.id), at('edge', within)]).toEqual([{ kind: 'node', id: placed.id }, { kind: 'edge', id: within }]);
    collapse(bus);
    expect(at('node', placed.id)).toEqual({ kind: 'node', id: bus.id });
    expect(at('node', orders.id)).toEqual({ kind: 'node', id: orders.id });
    expect(at('edge', within)).toEqual({ kind: 'node', id: bus.id });
    expect(at('edge', joined.ordersPlaced)).toEqual({ kind: 'edge', id: joined.ordersPlaced });
    // Two on one line are both on it, whichever of them it goes by.
    expect(at('edge', joined.paymentsRefunds)).toEqual({ kind: 'edge', id: joined.paymentsSettled });
  });

  it('tells a card as the most told of what it holds', () => {
    const { bus, placed, settled, orders } = eventBus();
    collapse(bus);
    const tiers = (told: Record<string, 'active' | 'shown'>) => (id: string) => told[id] ?? 'faded';
    const card = (told: Record<string, 'active' | 'shown'>) => tierDrawn(doc().nodes, bus.id, tiers(told) as never);
    expect([card({}), card({ [settled.id]: 'shown' }), card({ [settled.id]: 'shown', [placed.id]: 'active' }), card({ [bus.id]: 'active' })]).toEqual(['faded', 'shown', 'active', 'active']);
    expect(tierDrawn(doc().nodes, orders.id, tiers({ [placed.id]: 'active' }) as never)).toBe('faded');
  });

  it('previews somebody else’s diagram with its cards closed, and leaves an open one alone', () => {
    const { bus, joined } = eventBus();
    expect(asSeen(doc())).toBe(doc());
    collapse(bus);
    const seen = asSeen(doc());
    expect(seen.nodes).toHaveLength(5);
    // Payments' two are one line there and Ledger's are another.
    expect(seen.edges.map((edge) => edge.id)).toEqual([joined.ordersPlaced, joined.paymentsSettled, joined.placedFulfilment, joined.settledLedger]);
  });
});

describe('what reads the diagram', () => {
  it('finds the same outage whether a cluster is drawn open or collapsed', () => {
    const { bus, placed, ledger, fulfilment } = eventBus();
    const facts = () => {
      const outage = outageIn(store())!;
      return { headline: outage.headline, lost: [...outage.lost].sort(), notes: outage.notes.map((entry) => entry.text), nodes: [...outage.nodes].sort() };
    };
    for (const down of [placed.id, bus.id]) {
      store().takeDown(down);
      const open = facts();
      store().endOutage();
      collapse(bus);
      store().takeDown(down);
      expect(facts()).toEqual(open);
      store().endOutage();
      expand(bus);
    }
    // One of three topics down: the card is hit, and not wholly.
    store().takeDown(placed.id);
    const readings = [placed.id, ...doc().nodes.filter((entry) => entry.parentId === bus.id && entry.id !== placed.id).map((entry) => entry.id)].map((id) => outageNodeReading(store(), id));
    expect(outageOfMany(readings)).toBe('degraded');
    expect([ledger.id, fulfilment.id].map((id) => outageNodeReading(store(), id))).not.toContain(null);
  });

  it('lays out what is drawn, and brings what is inside along', () => {
    const { bus, placed, fulfilment } = eventBus();
    const off = { x: placed.x - bus.x, y: placed.y - bus.y };
    collapse(bus);
    store().commitMove(new Map([[fulfilment.id, { x: 1200, y: 37 }]]), [fulfilment.id]);
    const arranged = planArrange(doc());
    expect(arranged.kind).toBe('plan');
    const view = arranged.kind === 'plan' ? arranged.plan.options[arranged.plan.direction]! : doc();
    const at = new Map(view.nodes.map((entry) => [entry.id, entry]));
    expect(view.nodes.map((entry) => entry.id)).toEqual(doc().nodes.map((entry) => entry.id));
    expect(view.edges.map((edge) => [edge.id, edge.source, edge.target])).toEqual(doc().edges.map((edge) => [edge.id, edge.source, edge.target]));
    expect({ x: at.get(placed.id)!.x - at.get(bus.id)!.x, y: at.get(placed.id)!.y - at.get(bus.id)!.y }).toEqual(off);
    expect('holds' in at.get(bus.id)!).toBe(false);
    // As close as cards stand, not as far as the cluster would need open.
    const card = at.get(bus.id)!;
    expect(at.get(fulfilment.id)!.x - (card.x + card.width)).toBeLessThan(320);
    const tidied = planTidy(doc());
    if (tidied.kind === 'plan') expect(tidied.plan.view.edges.map((edge) => edge.target)).toEqual(doc().edges.map((edge) => edge.target));
  });

  it('exports the card and its lines, and nothing it hides', () => {
    const { bus } = eventBus();
    collapse(bus);
    const { svg } = renderDocumentSvg(doc(), { theme: 'light' });
    const text = svg.replace(/<[^>]+>/g, ' ');
    expect(text).toContain('3 topics');
    expect(text).toContain('publishes to orders.placed');
    expect(text).toMatch(/publishes to (2 topics|payments\.settled, refunds\.issued)/);
    // The names of topics are only ever said by the lines that lead to them.
    expect(text.replace(/publishes to orders\.placed|orders\.placed read by/g, '')).not.toContain('orders.placed');
    // Exported on its own, by something inside it, the card is what there is to show.
    const only = renderDocumentSvg(doc(), { theme: 'light', only: new Set([doc().nodes.find((entry) => entry.text === 'orders.placed')!.id]) });
    expect(only.svg.replace(/<[^>]+>/g, ' ')).toContain('Event bus');
  });

  it('reads it back from a file, and drops one that makes no sense', () => {
    const { bus } = eventBus();
    collapse(bus);
    const again = parseDocument(JSON.parse(JSON.stringify(doc())));
    expect(again.ok && again.document.nodes.find((entry) => entry.id === bus.id)!.folded).toEqual(node(bus.id).folded);
    const broken = JSON.parse(JSON.stringify(doc())) as DraftDocument;
    const nodes = broken.nodes as (DraftNode & { folded?: unknown })[];
    nodes.find((entry) => entry.id === bus.id)!.folded = { width: 'wide', height: null } as never;
    nodes[0]!.folded = { width: 100, height: 100 };
    const read = parseDocument(broken);
    expect(read.ok && read.document.nodes.filter((entry) => entry.folded)).toEqual([]);
  });
});

describe('collapsing and expanding by command', () => {
  it('opens ⌘K on Expand, and has nothing to rearrange in one drawn closed', () => {
    const { bus, orders } = eventBus();
    store().setSelection({ nodes: [bus.id], edges: [] });
    const opening = () => suggestionsFor(context(), commandsFor(context()))!.sections[0]!.commands.map((command) => command.id);
    expect(opening()).not.toContain('boundary-expand');
    expect(ids(commandsFor(context()))).toContain('arrange-selection');
    collapse(bus);
    expect(opening()[0]).toBe('boundary-expand');
    expect(opening()).not.toContain('ungroup');
    expect(ids(commandsFor(context()))).not.toContain('arrange-selection');
    // With another shape it is laid out like one.
    store().setSelection({ nodes: [bus.id, orders.id], edges: [] });
    expect(ids(commandsFor(context()))).toContain('arrange-selection');
  });

  it('has one of the two on a boundary, and only Expand among a card’s own actions', () => {
    const { bus } = eventBus();
    store().setSelection({ nodes: [bus.id], edges: [] });
    expect(inMenu(bus.id)).toContain('boundary-collapse');
    expect(inMenu(bus.id)).not.toContain('boundary-expand');
    expect(ids(primaryCommandsFor(context(), node(bus.id)))).toEqual(['add-inside-topic', 'ungroup']);
    nodeCommands(context(), node(bus.id)).find((command) => command.id === 'boundary-collapse')!.run(context());
    expect(isFolded(node(bus.id))).toBe(true);
    expect(inMenu(bus.id)).toContain('boundary-expand');
    for (const id of ['boundary-collapse', 'add-inside-topic', 'select-contents', 'fit-to-contents']) expect(inMenu(bus.id)).not.toContain(id);
    expect(ids(primaryCommandsFor(context(), node(bus.id)))).toEqual(['boundary-expand']);
  });

  it('does several at once', () => {
    const { bus, orders, payments } = eventBus();
    store().setSelection({ nodes: [orders.id, payments.id], edges: [] });
    store().groupSelection({ text: 'Apps' });
    const apps = doc().nodes.find((entry) => entry.text === 'Apps')!;
    store().setSelection({ nodes: [apps.id, bus.id], edges: [] });
    const both = multiCommands(context()).find((command) => command.id === 'boundary-collapse')!;
    expect(both.title).toBe('Collapse 2 boundaries');
    both.run(context());
    expect(shownNodes(doc().nodes).map((entry) => entry.text)).toEqual(['Event bus', 'Fulfilment', 'Ledger', 'Apps']);
    // Both ends hidden: one line, card to card, that says both.
    expect(linesOf(store()).filter((line) => line.source === apps.id).map((line) => behindOf(line)!.says)).toEqual(['Orders API, Payments API publish to 3 topics']);
  });

  it('asks a new topic’s name first when the cluster is collapsed', () => {
    const { orders, bus } = eventBus();
    collapse(bus);
    const rows = destinationsFor(doc(), { shape: orders.id, way: 'publish' });
    expect(rows.find((row) => row.kind === 'new' && 'inside' in row.to)!.named).toBe(true);
    expect(drawnNodes(store()).some((entry) => entry.text === 'orders.placed')).toBe(false);
    expect(rows.filter((row) => row.kind === 'existing').map((row) => row.title)).toEqual(['orders.placed', 'payments.settled', 'refunds.issued']);
  });
});

describe('what a card says it holds', () => {
  it('counts what matters most, by what each is', () => {
    const of = (...inputs: Partial<CreateNodeInput>[]) => {
      store().setDocument(createDocument());
      return countInWords(inputs.map((input, index) => add({ type: 'service', x: index * 300, y: 0, ...input } as CreateNodeInput)), nodeIndex(doc().nodes));
    };
    // A log is a topic in the cluster that carries it (above), and a stream where it stands by itself.
    expect(of({ type: 'queue', queueKind: 'stream' }, { type: 'queue', queueKind: 'queue' })).toBe('1 stream · 1 queue');
    expect(of({ type: 'database', databaseKind: 'sql' }, { type: 'database', databaseKind: 'sql' })).toBe('2 data stores');
    expect(of({ type: 'service' })).toBe('1 service');
  });
});
