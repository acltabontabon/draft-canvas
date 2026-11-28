import { describe, expect, it } from 'vitest';
import { compose } from '../../src/agent/compile';
import { validateToolInput } from '../../src/agent/contract';
import { AgentError } from '../../src/agent/errors';
import { applyUpdate } from '../../src/agent/patch';
import { readDiagram } from '../../src/agent/read';
import { deserializeDocument } from '../../src/export/project';
import { LIMITS } from '../../src/document/limits';
import { parseDocument } from '../../src/document/validate';
import type { DraftDocument, DraftFlowStep } from '../../src/document/types';
import { starterOf } from '../fixtures/gallery';

/**
 * A walkthrough's own fields through the agent tools: a step's `note` and `inside`, a flow's
 * `buildUp`, and a view a person pinned (a `frame` now, a `viewport` before). Read as they are
 * written back, and a step sent back unchanged keeps every one of them.
 */
function build(raw: Record<string, unknown>): DraftDocument {
  const result = compose({ title: 'Store', ...raw }, 'd_walkthrough0', starterOf(raw));
  const parsed = deserializeDocument(result.text);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.document;
}

const refusal = (run: () => unknown): AgentError => {
  try {
    run();
  } catch (error) {
    if (error instanceof AgentError) return error;
    throw error;
  }
  throw new Error('expected a refusal');
};

const update = (file: DraftDocument, ops: unknown[], path: string[] = []) => applyUpdate(file, path, ops, undefined);
const flowsOf = (file: DraftDocument) => readDiagram(file, {}, 'r', 'd').flows as Array<{ id: string; buildUp?: boolean; steps: unknown[] }>;

/** A store whose Storefront has an inside view with a flow of its own, and a flow across the top. */
function store(): DraftDocument {
  let file = build({
    nodes: [
      { id: 'shopper', type: 'person', label: 'Shopper' },
      { id: 'storefront', type: 'service', label: 'Storefront' },
      { id: 'orders', type: 'service', label: 'Orders' },
      { id: 'ledger', type: 'database', label: 'Ledger' },
    ],
    relationships: [
      { id: 'visit', from: 'shopper', to: 'storefront', label: 'Opens' },
      { id: 'place', from: 'storefront', to: 'orders', label: 'Places an order' },
      { id: 'keep', from: 'orders', to: 'ledger', label: 'Records' },
    ],
    flows: [{ id: 'told', title: 'A visit', steps: ['visit', { spotlight: ['storefront'], caption: 'What it is made of' }, 'place'] }],
  });
  file = update(file, [
    {
      op: 'add',
      nodes: [
        { id: 'catalog', type: 'component', label: 'Catalog' },
        { id: 'basket', type: 'component', label: 'Basket' },
      ],
      relationships: [{ id: 'add', from: 'catalog', to: 'basket', label: 'Adds' }],
      flows: [{ id: 'in-basket', title: 'Into the basket', steps: ['add'] }],
    },
  ], ['storefront']).file;
  return file;
}

describe('a walkthrough’s fields, read and written by an agent', () => {
  it('writes a note, a way inside and build-up, and reads them back as it wrote them', () => {
    const before = store();
    const frame = flowsOf(before)[0]!.steps[1] as { frame: string };
    const { file } = update(before, [
      {
        op: 'update',
        id: 'told',
        set: {
          buildUp: true,
          steps: [
            { relationship: 'visit', note: 'Say who the shopper is.\nThen go on.' },
            { frame: frame.frame, inside: { shape: 'storefront', flow: 'in-basket' } },
            'place',
          ],
        },
      },
    ]);
    const flow = file.flows[0]!;
    expect(flow.buildUp).toBe(true);
    expect(flow.steps[0]).toMatchObject({ edgeId: 'visit', note: 'Say who the shopper is.\nThen go on.' });
    expect(flow.steps[1]).toMatchObject({ extraNodeIds: ['storefront'], enter: { nodeId: 'storefront', flowId: 'in-basket' }, caption: 'What it is made of' });

    const read = flowsOf(file)[0]!;
    expect(read.buildUp).toBe(true);
    expect(read.steps).toEqual([
      { relationship: 'visit', note: 'Say who the shopper is.\nThen go on.' },
      { frame: frame.frame, spotlight: ['storefront'], caption: 'What it is made of', inside: { shape: 'storefront', flow: 'in-basket' } },
      'place',
    ]);
    // What was read validates against the tool's own schema, as input.
    expect(() => validateToolInput('update_diagram', { diagramId: 'd_walkthrough0', requestId: 'r', expectedRevision: 'r1', ops: [{ op: 'update', id: 'told', set: { buildUp: read.buildUp, steps: read.steps } }] })).not.toThrow();
  });

  it('a step sent back unchanged keeps all of them, and a view a person pinned', () => {
    const start = store();
    const pinned: DraftFlowStep[] = start.flows[0]!.steps.map((step, index) =>
      index === 0
        ? { ...step, note: 'Mine.', frame: { x: -40, y: -20, width: 900, height: 500 } }
        : index === 1
          ? { ...step, enter: { nodeId: 'storefront', flowId: 'a-flow-deleted-since' }, note: 'In here.' }
          : { ...step, viewport: { x: 5, y: 6, zoom: 1.5 } },
    );
    const file: DraftDocument = { ...start, flows: [{ ...start.flows[0]!, buildUp: true, steps: pinned }] };
    const read = flowsOf(file)[0]!;
    // A frame and an older camera both read as a pinned view: which one is the app's business.
    expect(read.steps[0]).toEqual({ relationship: 'visit', note: 'Mine.', pinnedView: true });
    expect(read.steps[2]).toEqual({ relationship: 'place', pinnedView: true });
    // A flow that has gone is still read as named, and sent back as read it is kept, not refused.
    expect(read.steps[1]).toMatchObject({ inside: { shape: 'storefront', flow: 'a-flow-deleted-since' }, note: 'In here.' });

    const back = update(file, [{ op: 'update', id: 'told', set: { steps: read.steps } }]).file;
    expect(back.flows[0]!.steps).toEqual(pinned);
    expect(back.flows[0]!.buildUp).toBe(true);
    // A title alone leaves steps and build-up as they were.
    const renamed = update(file, [{ op: 'update', id: 'told', set: { title: 'One visit' } }]).file;
    expect(renamed.flows[0]!.steps).toEqual(pinned);
    expect(renamed.flows[0]!.buildUp).toBe(true);
    // A step named by its relationship alone keeps what it had too.
    const bare = update(file, [{ op: 'update', id: 'told', set: { steps: ['visit', read.steps[1], 'place'] } }]).file;
    expect(bare.flows[0]!.steps).toEqual(pinned);
  });

  it('clears each with null or false, and drops a pinned view of either kind', () => {
    const start = store();
    const steps: DraftFlowStep[] = start.flows[0]!.steps.map((step, index) =>
      index === 0 ? { ...step, note: 'Mine.', frame: { x: 0, y: 0, width: 400, height: 300 } } : index === 1 ? { ...step, enter: { nodeId: 'storefront' } } : { ...step, viewport: { x: 5, y: 6, zoom: 1.5 } },
    );
    const file: DraftDocument = { ...start, flows: [{ ...start.flows[0]!, buildUp: true, steps }] };
    const frame = (flowsOf(file)[0]!.steps[1] as { frame: string }).frame;
    const next = update(file, [
      {
        op: 'update',
        id: 'told',
        set: { buildUp: false, steps: [{ relationship: 'visit', note: null, pinnedView: false }, { frame, inside: null }, { relationship: 'place', pinnedView: false }] },
      },
    ]).file;
    expect('buildUp' in next.flows[0]!).toBe(false);
    expect(next.flows[0]!.steps.map(({ id: _id, ...rest }) => rest)).toEqual([{ edgeId: 'visit' }, { extraNodeIds: ['storefront'], caption: 'What it is made of' }, { edgeId: 'place' }]);
  });

  it('refuses a way inside that cannot be: no such element, one that holds nothing, a flow that is not in there', () => {
    const file = store();
    const frame = (flowsOf(file)[0]!.steps[1] as { frame: string }).frame;
    const attempt = (inside: unknown) => refusal(() => update(file, [{ op: 'update', id: 'told', set: { steps: ['visit', { frame, inside }, 'place'] } }]));
    expect(attempt({ shape: 'nobody' }).message).toContain('no element "nobody" in this view');
    expect(attempt({ shape: 'ledger' }).message).toContain('"ledger" has no inside view: only a service or a component does');
    expect(attempt({ shape: 'storefront', flow: 'checkout' }).message).toContain('no flow "checkout" inside "storefront" (its flows are "in-basket"); leave flow out to show the inside view as a whole');
    expect(attempt({ shape: 'orders', flow: 'checkout' }).message).toContain('it has no flows yet');
    // An agent cannot pin a view: that is a person's, in the app.
    expect(refusal(() => update(file, [{ op: 'update', id: 'told', set: { steps: [{ relationship: 'visit', pinnedView: true }, { frame }, 'place'] } }])).message).toContain('only a person pins a camera view');
  });

  it('a new flow takes them too, and says what it could not keep', () => {
    const before = store();
    const { file, advisories } = update(before, [
      {
        op: 'add',
        flows: [
          {
            id: 'second',
            title: 'Paying',
            buildUp: true,
            steps: [
              { relationship: 'place', note: 'Short.', inside: { shape: 'storefront', flow: 'in-basket' } },
              { spotlight: ['ledger'], inside: { shape: 'ledger' } },
              { relationship: 'keep', inside: { shape: 'orders', flow: 'not-yet' } },
            ],
          },
        ],
      },
    ]) as { file: DraftDocument; advisories?: string[] };
    const flow = file.flows.find((entry) => entry.id === 'second')!;
    expect(flow.buildUp).toBe(true);
    expect(flow.steps[0]).toMatchObject({ edgeId: 'place', note: 'Short.', enter: { nodeId: 'storefront', flowId: 'in-basket' } });
    // A database holds no inside: the step stays, the way in does not.
    expect(flow.steps[1]).toEqual({ id: 'second.s2', extraNodeIds: ['ledger'] });
    expect(flow.steps[2]!.enter).toEqual({ nodeId: 'orders', flowId: 'not-yet' });
    expect((advisories ?? []).join('\n')).toContain('Step 2 of flow "second" does not go inside "ledger"');
    expect((advisories ?? []).join('\n')).toContain('names flow "not-yet", which is not inside "orders" yet');
  });

  it('holds the flow a new step names to what the app keeps as an id', () => {
    const file = store();
    const adding = (flow: unknown) => [{ op: 'add', flows: [{ id: 'second', title: 'Paying', steps: [{ relationship: 'place', inside: { shape: 'orders', flow } }] }] }];
    const longest = 'f'.repeat(LIMITS.maxIdLength);
    // A name that is not there yet is kept (and said): as long as an id may be, and no longer.
    expect(update(file, adding(longest)).file.flows[1]!.steps[0]!.enter).toEqual({ nodeId: 'orders', flowId: longest });
    for (const flow of [`${longest}f`, 'f'.repeat(5000), 7]) {
      const refused = refusal(() => update(file, adding(flow)));
      expect(refused.code).toBe('INVALID_INPUT');
      expect(JSON.stringify(refused.details)).toContain('/inside/flow');
    }
    // No name at all is no flow named, as it always was.
    for (const flow of ['', '   ']) expect(update(file, adding(flow)).file.flows[1]!.steps[0]!.enter).toEqual({ nodeId: 'orders' });
    // Kept as a load keeps it, so what is written is what reopens.
    const spaced = update(file, adding(' in-basket ')).file;
    expect(spaced.flows[1]!.steps[0]!.enter).toEqual({ nodeId: 'orders', flowId: 'in-basket' });
    const reopened = parseDocument(JSON.parse(JSON.stringify(spaced)));
    expect(reopened.ok && reopened.repairs).toEqual([]);
    expect(reopened.ok && reopened.document.flows).toEqual(JSON.parse(JSON.stringify(spaced.flows)));

    // The schema says so too, for a client that checks before it sends.
    const request = (flow: string) => ({ diagramId: 'd_walkthrough0', requestId: 'r', expectedRevision: 'r1', ops: adding(flow) });
    expect(() => validateToolInput('update_diagram', request(longest))).not.toThrow();
    expect(() => validateToolInput('update_diagram', request(`${longest}f`))).toThrow();
  });
});
