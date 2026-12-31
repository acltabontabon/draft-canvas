import { describe, expect, it } from 'vitest';
import { compose } from '../../src/agent/compile';
import { AgentError } from '../../src/agent/errors';
import { runJob } from '../../src/agent/jobs';
import { legibilityOf } from '../../src/agent/legibility';
import { applyUpdate, type PatchResult } from '../../src/agent/patch';
import { diffForPreview, diffForReview } from '../../src/agent/proposal';
import { readDiagram } from '../../src/agent/read';
import { readSelectionContext } from '../../src/agent/selection';
import { asSeen, drawnLookup, foldedAway, isFolded, type FoldedCard } from '../../src/document/folding';
import { rectsOverlap } from '../../src/document/operations';
import type { DraftDocument, DraftNode } from '../../src/document/types';
import { deserializeDocument } from '../../src/export/project';

/** A cluster's topics, what publishes to them and what reads them, as an agent would send it. */
function bus(): DraftDocument {
  const parsed = deserializeDocument(
    compose(
      {
        title: 'Orders',
        groups: [{ id: 'bus', label: 'Event bus', kind: 'cluster', technology: 'Amazon MSK' }],
        nodes: [
          { id: 'orders', type: 'api', label: 'Orders API' },
          { id: 'placed', type: 'stream', label: 'orders.placed', group: 'bus' },
          { id: 'refunds', type: 'stream', label: 'refunds.issued', group: 'bus' },
          { id: 'ledger', type: 'worker', label: 'Ledger' },
          { id: 'books', type: 'sql-database', label: 'Books' },
        ],
        relationships: [
          { id: 'r1', from: 'orders', to: 'placed' },
          { id: 'r2', from: 'orders', to: 'refunds' },
          { id: 'r3', from: 'placed', to: 'ledger' },
          { id: 'r4', from: 'ledger', to: 'books' },
        ],
      },
      'd_collapsed000',
    ).text,
  );
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.document;
}

const update = (file: DraftDocument, ...ops: Record<string, unknown>[]): PatchResult => applyUpdate(file, [], ops, undefined);
/** The same, as the app runs it: with what the receipt counts and advises. */
const run = (file: DraftDocument, ops: unknown[]) => {
  const result = runJob({ kind: 'update', file, path: [], ops, layout: undefined }, Infinity);
  if (result.kind !== 'update') throw new Error('not an update');
  return result;
};
const set = (id: string, fields: Record<string, unknown>) => ({ op: 'update', id, set: fields });
const node = (file: DraftDocument, id: string): DraftNode => file.nodes.find((entry) => entry.id === id)!;
const edge = (file: DraftDocument, id: string) => file.edges.find((entry) => entry.id === id)!;
const box = (file: DraftDocument, id: string) => (({ x, y, width, height }) => ({ x, y, width, height }))(node(file, id));
const holds = (file: DraftDocument) => (drawnLookup(file.nodes).get('bus') as FoldedCard).holds;
const closed = () => update(bus(), set('bus', { collapsed: true })).file;
/** Whether what is inside a collapsed cluster stands in the room it opens to. */
const fits = (file: DraftDocument) => {
  const card = node(file, 'bus');
  return file.nodes.filter((entry) => entry.parentId === 'bus').every((entry) => entry.x >= card.x && entry.y >= card.y && entry.x + entry.width <= card.x + card.folded!.width && entry.y + entry.height <= card.y + card.folded!.height);
};
const refusal = (run: () => unknown): AgentError => {
  try {
    run();
  } catch (error) {
    if (error instanceof AgentError) return error;
    throw error;
  }
  throw new Error('expected a refusal');
};

describe('update_diagram and a collapsed boundary', () => {
  it('collapses one and opens it again to the diagram there was', () => {
    const open = bus();
    const file = closed();
    expect(isFolded(node(file, 'bus'))).toBe(true);
    expect(holds(file)).toBe('2 topics');
    for (const entry of open.nodes) if (entry.id !== 'bus') expect(node(file, entry.id)).toEqual(entry);
    expect(file.edges).toEqual(open.edges);
    const again = update(file, set('bus', { collapsed: false })).file;
    expect(again.nodes).toEqual(open.nodes);
    expect(again.edges).toEqual(open.edges);
  });

  it('says why one cannot be', () => {
    const locked = { ...bus(), nodes: bus().nodes.map((entry) => (entry.id === 'bus' ? { ...entry, held: true as const } : entry)) };
    expect(refusal(() => update(locked, set('bus', { collapsed: true }))).message).toMatch(/position-locked by the person/);
    expect(refusal(() => update(bus(), set('orders', { collapsed: true }))).message).toMatch(/not a field of/);
    const empty = update(bus(), { op: 'add', groups: [{ id: 'vpc', label: 'VPC', kind: 'network' }] }).file;
    expect(refusal(() => update(empty, set('vpc', { collapsed: true }))).message).toMatch(/holds nothing/);
  });

  it('puts a new consumer of a hidden topic beside the card, joined to the topic', () => {
    const file = closed();
    const result = update(file, { op: 'add', nodes: [{ id: 'fraud', type: 'worker', label: 'Fraud checks' }], relationships: [{ id: 'r5', from: 'refunds', to: 'fraud' }] });
    expect(result.quality.errors).toEqual([]);
    expect(edge(result.file, 'r5')).toMatchObject({ source: 'refunds', target: 'fraud', semantic: 'consumes', semanticsOrigin: 'inferred' });
    for (const id of ['bus', 'placed', 'refunds', 'orders', 'ledger']) expect(box(result.file, id)).toEqual(box(file, id));
    const [card, fraud] = [box(result.file, 'bus'), box(result.file, 'fraud')];
    // By the card that is drawn, not by where the topic would be with the cluster open.
    expect(fraud.x).toBeGreaterThanOrEqual(card.x + card.width);
    expect(fraud.y).toBeLessThan(card.y + card.height + 160);
  });

  it('puts what is new in it among the rest, and leaves it collapsed', () => {
    const file = closed();
    const result = update(file, {
      op: 'add',
      nodes: [{ id: 'settled', type: 'stream', label: 'payments.settled', group: 'bus' }, { id: 'audit', type: 'worker', label: 'Audit' }],
      relationships: [{ id: 'r5', from: 'orders', to: 'settled' }, { id: 'r6', from: 'settled', to: 'audit' }],
      flows: [{ id: 'f', title: 'Settle', steps: [{ relationship: 'r5' }, { relationship: 'r6' }] }],
    });
    expect(result.quality.errors).toEqual([]);
    expect(isFolded(node(result.file, 'bus'))).toBe(true);
    expect(holds(result.file)).toBe('3 topics');
    expect(node(result.file, 'settled').parentId).toBe('bus');
    expect(foldedAway(result.file.nodes).get('settled')).toBe('bus');
    expect(fits(result.file)).toBe(true);
    for (const id of ['orders', 'ledger', 'books']) expect(box(result.file, id)).toEqual(box(file, id));
    expect(edge(result.file, 'r5')).toMatchObject({ source: 'orders', target: 'settled', semantic: 'publishes' });
    expect(edge(result.file, 'r6')).toMatchObject({ source: 'settled', target: 'audit', semantic: 'consumes' });
    expect(result.file.flows[0]!.steps.map((step) => step.edgeId)).toEqual(['r5', 'r6']);
    // And it opens on all three.
    const open = update(result.file, set('bus', { collapsed: false }));
    expect(open.quality.errors).toEqual([]);
    expect(asSeen(open.file).nodes).toHaveLength(open.file.nodes.length);
  });

  it('moves a shape into one, and renames what is in it', () => {
    const file = closed();
    const audit = update(file, { op: 'add', nodes: [{ id: 'audit', type: 'stream', label: 'audit.log' }] }).file;
    const moved = update(audit, set('audit', { group: 'bus' })).file;
    expect(holds(moved)).toBe('3 topics');
    expect(fits(moved)).toBe(true);
    const renamed = update(moved, set('refunds', { label: 'refunds.issued.to.the.original.payment.method' }));
    expect(renamed.quality.errors).toEqual([]);
    expect(fits(renamed.file)).toBe(true);
    // The name it is drawn by is on the line that leads to it, as ever.
    expect(isFolded(node(renamed.file, 'bus'))).toBe(true);
  });

  it('takes a shape out of one, clear of the card and of what stands beside it now', () => {
    const file = closed();
    const taken = update(file, set('refunds', { group: null }));
    expect(taken.quality.errors).toEqual([]);
    expect(node(taken.file, 'refunds').parentId).toBeUndefined();
    expect(holds(taken.file)).toBe('1 topic');
    // The room the cluster gave up when it was collapsed is somebody else's by now.
    const { x, y } = node(file, 'refunds');
    const crowded = update(file, { op: 'add', nodes: [{ id: 'audit', type: 'worker', label: 'Audit' }] }, set('audit', { place: { x, y } })).file;
    const clear = update(crowded, set('refunds', { group: null }));
    expect(clear.quality.errors).toEqual([]);
    expect(box(clear.file, 'audit')).toEqual(box(crowded, 'audit'));
    expect(rectsOverlap(node(clear.file, 'refunds'), node(clear.file, 'audit'))).toBe(false);
    expect(rectsOverlap(node(clear.file, 'refunds'), node(clear.file, 'bus'))).toBe(false);
  });

  it('sets a shape taken out of an open one down by what is drawn, not by what a card hides', () => {
    // A network drawn right under the card, where the open cluster would be.
    const file = closed();
    const { x, y } = node(file, 'bus');
    const groups = [{ id: 'vpc', label: 'Shop VPC', kind: 'network' }];
    const beside = update(file, { op: 'add', groups, nodes: [{ id: 'jobs', type: 'worker', label: 'Jobs', group: 'vpc' }] }, set('vpc', { place: { x, y: y + 200 } })).file;
    const taken = update(beside, set('jobs', { group: null }));
    expect(taken.quality.errors).toEqual([]);
    // As near as it goes with an empty boundary of the card's size there, and no topics anywhere.
    const bare: DraftDocument = {
      ...beside,
      nodes: beside.nodes.filter((entry) => entry.parentId !== 'bus').map((entry) => (entry.id === 'bus' ? { ...entry, folded: undefined } : entry)),
      edges: beside.edges.filter((entry) => entry.id === 'r4'),
    };
    expect(box(taken.file, 'jobs')).toEqual(box(update(bare, set('jobs', { group: null })).file, 'jobs'));
  });

  it('offers what makes the drawn lines read better, whatever the hidden ones do', () => {
    const file = closed();
    const round = run(file, [{ op: 'add', relationships: [{ id: 'r5', from: 'orders', to: 'ledger', route: { from: 'left', to: 'right' } }] }]);
    const again = { op: 'arrange', move: false };
    expect(round.advisories.join()).toContain(JSON.stringify(again));
    const lines = (at: DraftDocument) => (({ crossings, detours, unresolved }) => crossings + detours.length + unresolved.length)(legibilityOf(asSeen(at).nodes, asSeen(at).edges));
    expect(lines(run(round.file, [again]).file)).toBeLessThan(lines(round.file));
  });

  it('counts what an arrange changed by what is drawn', () => {
    const once = run(closed(), [{ op: 'arrange' }]);
    expect(once.counts.arranged).toBeLessThanOrEqual(asSeen(once.file).nodes.length + asSeen(once.file).edges.length);
    const twice = run(once.file, [{ op: 'arrange' }]);
    expect(twice.counts.arranged).toBe(0);
    expect(twice.unchanged).toBe(true);
  });

  it('arranges what is drawn, and brings what is inside along', () => {
    const file = closed();
    const off = (at: DraftDocument) => [node(at, 'placed').x - node(at, 'bus').x, node(at, 'placed').y - node(at, 'bus').y].map((value) => Math.round(value * 100));
    const result = update(file, { op: 'arrange', direction: 'down' });
    expect(result.quality.errors).toEqual([]);
    expect(box(result.file, 'bus')).not.toMatchObject({ x: node(file, 'bus').x, y: node(file, 'bus').y });
    expect(off(result.file)).toEqual(off(file));
    expect(result.file.edges.map((entry) => [entry.source, entry.target])).toEqual(file.edges.map((entry) => [entry.source, entry.target]));
    expect('holds' in node(result.file, 'bus')).toBe(false);
  });

  it('does not lay out or place what nobody sees, and says how to', () => {
    const file = closed();
    for (const op of [{ op: 'arrange', scope: { group: 'bus' } }, { op: 'arrange', scope: { nodes: ['placed', 'orders'] } }, set('placed', { place: { x: 0, y: 0 } })]) {
      const error = refusal(() => update(file, op));
      expect(error.code).toBe('LAYOUT_CONSTRAINED');
      expect(error.message).toMatch(/collapsed/);
      expect(error.message).toMatch(/collapsed: ?false/);
    }
    // The card itself is a shape like any other.
    expect(update(file, { op: 'arrange', scope: { nodes: ['bus', 'orders'] } }).quality.errors).toEqual([]);
    expect(box(update(file, set('bus', { place: { x: 2000, y: 40 } })).file, 'bus')).toMatchObject({ x: 2000, y: 40, width: node(file, 'bus').width });
  });
});

describe('what an agent and a reviewer are told of it', () => {
  it('reads a collapsed boundary as one, with everything it holds', () => {
    type Read = { groups: { id: string; collapsed?: boolean }[]; elements: { id: string; group?: string }[]; relationships: { id: string }[] };
    const read = readDiagram(closed(), {}, 'r', 'd') as unknown as Read;
    expect(read.groups).toEqual([expect.objectContaining({ id: 'bus', collapsed: true })]);
    expect(read.elements.filter((entry) => entry.group === 'bus').map((entry) => entry.id)).toEqual(['placed', 'refunds']);
    expect(read.relationships).toHaveLength(4);
    expect('collapsed' in (readDiagram(bus(), {}, 'r', 'd') as unknown as Read).groups[0]!).toBe(false);
    const picked = readSelectionContext(closed(), [], { nodes: ['bus'], edges: [] }, 'r', 'd') as unknown as Read;
    expect(picked.groups[0]).toMatchObject({ id: 'bus', collapsed: true });
  });

  it('names it in the review, and never as a size', () => {
    const [open, file] = [bus(), closed()];
    expect(diffForReview(open, file, []).find((row) => row.id === 'bus')!.fields!.map((field) => field.field).sort()).toEqual(['collapsed', 'height', 'width']);
    expect(diffForPreview(open, file, []).diff).toEqual([expect.objectContaining({ id: 'bus', fields: [{ field: 'collapsed', before: undefined, after: 'true' }] })]);
  });
});
