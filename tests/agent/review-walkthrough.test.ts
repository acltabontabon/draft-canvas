import { describe, expect, it } from 'vitest';
import { compose } from '../../src/agent/compile';
import { applyUpdate } from '../../src/agent/patch';
import { diffForPreview, diffForReview, type ElementDiffRow } from '../../src/agent/proposal';
import { readDiagram } from '../../src/agent/read';
import { UPDATE_SET_VALIDATION_SCHEMA } from '../../src/agent/schema';
import { deserializeDocument } from '../../src/export/project';
import type { DraftDocument, DraftFlowStep } from '../../src/document/types';

/**
 * Every agent change is reviewed before it lands, so whatever an agent can set on a flow or one of
 * its steps has to show in the review. The tables below are held to the tool's own schema: a field
 * added there fails here until the review says something about it.
 */
function build(raw: Record<string, unknown>): DraftDocument {
  const parsed = deserializeDocument(compose({ title: 'Store', ...raw }, 'd_reviewtold0').text);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.document;
}

const update = (file: DraftDocument, ops: unknown[], path: string[] = []) => applyUpdate(file, path, ops, undefined).file;

/** A store whose Storefront has an inside view with a flow of its own, and a flow across the top. */
function store(): DraftDocument {
  const file = build({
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
  return update(
    file,
    [
      {
        op: 'add',
        nodes: [
          { id: 'catalog', type: 'component', label: 'Catalog' },
          { id: 'basket', type: 'component', label: 'Basket' },
        ],
        relationships: [{ id: 'add', from: 'catalog', to: 'basket', label: 'Adds' }],
        flows: [{ id: 'in-basket', title: 'Into the basket', steps: ['add'] }],
      },
    ],
    ['storefront'],
  );
}

/** The store with what only a person sets already on it: two pinned views, a note, a way inside. */
function told(): DraftDocument {
  const start = store();
  const steps: DraftFlowStep[] = start.flows[0]!.steps.map((step, index) =>
    index === 0
      ? { ...step, note: 'Mine.', frame: { x: -40, y: -20, width: 900, height: 500 } }
      : index === 1
        ? { ...step, enter: { nodeId: 'storefront', flowId: 'in-basket' } }
        : { ...step, viewport: { x: 5, y: 6, zoom: 1.5 } },
  );
  return { ...start, flows: [{ ...start.flows[0]!, buildUp: true, steps }] };
}

const frameOf = (file: DraftDocument) => ((readDiagram(file, {}, 'r', 'd').flows as Array<{ steps: unknown[] }>)[0]!.steps[1] as { frame: string }).frame;

interface Case {
  what: string;
  from: () => DraftDocument;
  ops: (file: DraftDocument) => unknown[];
  /** Words the review has to carry, and the side of the change they are on. */
  says: Array<{ side: 'before' | 'after'; words: string }>;
}

const steps = (list: unknown[]) => [{ op: 'update', id: 'told', set: { steps: list } }];

const STEP_FIELDS: Record<string, Case[]> = {
  relationship: [
    { what: 'a step taken away', from: store, ops: (file) => steps(['visit', { frame: frameOf(file) }]), says: [{ side: 'before', words: '3. Storefront → Orders: Places an order' }] },
  ],
  caption: [
    { what: 'a caption', from: store, ops: (file) => steps([{ relationship: 'visit', caption: 'Arrives' }, { frame: frameOf(file) }, 'place']), says: [{ side: 'after', words: '— Arrives' }] },
  ],
  note: [
    { what: 'a note', from: store, ops: (file) => steps([{ relationship: 'visit', note: 'Say who the shopper is.' }, { frame: frameOf(file) }, 'place']), says: [{ side: 'after', words: 'Say who the shopper is.' }] },
    { what: 'a long note, to its last word', from: store, ops: (file) => steps([{ relationship: 'visit', note: `${'word '.repeat(398)}the end.` }, { frame: frameOf(file) }, 'place']), says: [{ side: 'after', words: 'word the end.' }] },
    { what: 'a note cleared', from: told, ops: (file) => steps([{ relationship: 'visit', note: null }, { frame: frameOf(file) }, 'place']), says: [{ side: 'before', words: 'Mine.' }] },
  ],
  highlight: [
    { what: 'more lit', from: store, ops: (file) => steps([{ relationship: 'visit', highlight: ['orders'] }, { frame: frameOf(file) }, 'place']), says: [{ side: 'after', words: 'also highlights Orders' }] },
  ],
  inside: [
    {
      what: 'a way inside, and the flow told there',
      from: store,
      ops: (file) => steps(['visit', { frame: frameOf(file), inside: { shape: 'storefront', flow: 'in-basket' } }, 'place']),
      says: [{ side: 'after', words: 'goes inside Storefront' }, { side: 'after', words: 'plays Into the basket' }],
    },
    { what: 'a way inside another shape', from: told, ops: (file) => steps(['visit', { frame: frameOf(file), inside: { shape: 'orders' } }, 'place']), says: [{ side: 'before', words: 'goes inside Storefront' }, { side: 'after', words: 'goes inside Orders' }] },
    { what: 'a way inside taken away', from: told, ops: (file) => steps(['visit', { frame: frameOf(file), inside: null }, 'place']), says: [{ side: 'before', words: 'goes inside Storefront' }, { side: 'after', words: 'stays outside' }] },
  ],
  show: [
    { what: 'the design as it is', from: store, ops: (file) => steps([{ relationship: 'visit', show: 'existing' }, { frame: frameOf(file) }, 'place']), says: [{ side: 'after', words: '(shows the design as it is)' }] },
    { what: 'the design as proposed', from: store, ops: (file) => steps(['visit', { frame: frameOf(file), show: 'proposed' }, 'place']), says: [{ side: 'after', words: '(shows the design as proposed)' }] },
  ],
  down: [
    { what: 'a step shown as an outage', from: store, ops: (file) => steps(['visit', { frame: frameOf(file) }, { relationship: 'place', down: ['orders', 'ledger'] }]), says: [{ side: 'after', words: '(shown as an outage: Orders, Ledger down)' }] },
    {
      what: 'a step that takes nothing down any more',
      from: () => update(store(), steps(['visit', { spotlight: ['storefront'], caption: 'What it is made of' }, { relationship: 'place', down: ['orders'] }])),
      ops: (file) => steps(['visit', { frame: frameOf(file) }, { relationship: 'place', down: null }]),
      says: [{ side: 'before', words: '(shown as an outage: Orders down)' }, { side: 'after', words: '(takes nothing down)' }],
    },
  ],
  pinnedView: [
    { what: 'a pinned picture dropped', from: told, ops: (file) => steps([{ relationship: 'visit', pinnedView: false }, { frame: frameOf(file) }, 'place']), says: [{ side: 'before', words: 'pinned view' }, { side: 'after', words: 'no pinned view' }] },
    { what: 'an older pinned camera dropped', from: told, ops: (file) => steps(['visit', { frame: frameOf(file) }, { relationship: 'place', pinnedView: false }]), says: [{ side: 'before', words: 'pinned view' }, { side: 'after', words: 'no pinned view' }] },
  ],
  spotlight: [
    { what: 'a new step that only lights', from: store, ops: (file) => steps(['visit', { frame: frameOf(file) }, 'place', { spotlight: ['ledger'], caption: 'Kept here' }]), says: [{ side: 'after', words: '4. Frame — Kept here (also highlights Ledger)' }] },
  ],
  frame: [
    { what: 'a kept step lighting something else', from: store, ops: (file) => steps(['visit', { frame: frameOf(file), spotlight: ['orders'] }, 'place']), says: [{ side: 'after', words: '2. Frame — What it is made of (also highlights Orders)' }] },
  ],
};

const set = (fields: Record<string, unknown>) => [{ op: 'update', id: 'told', set: fields }];

const FLOW_FIELDS: Record<string, Case[]> = {
  id: [{ what: 'a new flow', from: store, ops: () => [{ op: 'add', flows: [{ id: 'again', title: 'Again', steps: ['keep'] }] }], says: [{ side: 'after', words: '1. Orders → Ledger: Records' }] }],
  title: [{ what: 'a new title', from: store, ops: () => set({ title: 'One visit' }), says: [{ side: 'before', words: 'A visit' }, { side: 'after', words: 'One visit' }] }],
  color: [{ what: 'a colour', from: store, ops: () => set({ color: 'rose' }), says: [{ side: 'after', words: 'rose' }] }],
  variantOf: [
    {
      what: 'a flow made the alternative telling of another',
      from: () => update(store(), [{ op: 'add', flows: [{ id: 'main', title: 'Main', steps: ['keep'] }] }]),
      ops: () => set({ variantOf: 'main' }),
      says: [{ side: 'after', words: 'main' }],
    },
  ],
  buildUp: [
    { what: 'build-up turned on', from: store, ops: () => set({ buildUp: true }), says: [{ side: 'after', words: 'true' }] },
    { what: 'build-up turned off', from: told, ops: () => set({ buildUp: false }), says: [{ side: 'before', words: 'true' }] },
  ],
  steps: [{ what: 'the order', from: store, ops: (file) => steps(['place', { frame: frameOf(file) }, 'visit']), says: [{ side: 'after', words: '1. Storefront → Orders: Places an order' }] }],
};

type Defs = Record<string, { properties?: Record<string, unknown>; items?: { anyOf: Array<{ properties?: Record<string, unknown> }> } }>;
const defs = UPDATE_SET_VALIDATION_SCHEMA.$defs as Defs;
const schemaStepFields = [...new Set(defs.steps!.items!.anyOf.flatMap((form) => Object.keys(form.properties ?? {})))].sort();
const schemaFlowFields = Object.keys(defs.flow!.properties!).sort();

function reviewed(entry: Case): ElementDiffRow[] {
  const before = entry.from();
  return diffForReview(before, update(before, entry.ops(before)), []);
}

const wordsOn = (rows: ElementDiffRow[], side: 'before' | 'after') =>
  rows.flatMap((row) => [row.label, ...(row.fields ?? []).map((field) => `${field.field}: ${field[side] ?? ''}`)]).join('\n');

describe('what an agent changes in a walkthrough shows in the review', () => {
  it('covers every step field and every flow field the tool takes', () => {
    expect(Object.keys(STEP_FIELDS).sort()).toEqual(schemaStepFields);
    expect(Object.keys(FLOW_FIELDS).sort()).toEqual(schemaFlowFields);
  });

  for (const [field, cases] of [...Object.entries(STEP_FIELDS).map(([name, list]) => [`a step's ${name}`, list] as const), ...Object.entries(FLOW_FIELDS).map(([name, list]) => [`a flow's ${name}`, list] as const)]) {
    for (const entry of cases) {
      it(`${field}: ${entry.what}`, () => {
        const rows = reviewed(entry);
        expect(rows.filter((row) => row.kind === 'flow')).toHaveLength(1);
        for (const { side, words } of entry.says) expect(wordsOn(rows, side)).toContain(words);
      });
    }
  }

  it('a new flow is listed with what its steps say, go inside and note', () => {
    const before = store();
    const after = update(before, [
      {
        op: 'add',
        flows: [
          {
            id: 'second',
            title: 'Paying',
            buildUp: true,
            steps: [
              { relationship: 'place', caption: 'Pays', note: 'Mention the card.', inside: { shape: 'storefront', flow: 'in-basket' } },
              { spotlight: ['ledger'], note: 'And the books.' },
            ],
          },
        ],
      },
    ]);
    const rows = diffForReview(before, after, []);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'flow', id: 'second', change: 'added', label: 'Paying' });
    const words = wordsOn(rows, 'after');
    expect(words).toContain('1. Storefront → Orders: Places an order — Pays (goes inside Storefront, plays Into the basket)');
    expect(words).toContain('2. Frame (also highlights Ledger)');
    expect(words).toContain('1. Mention the card.');
    expect(words).toContain('2. And the books.');
    expect(words).toContain('buildUp: true');
    // Its title is the row's own name, not a field beside it.
    expect(rows[0]!.fields!.some((field) => field.field === 'title')).toBe(false);
  });

  it('a flow nothing changed is not listed', () => {
    const file = told();
    expect(diffForReview(file, update(file, steps((readDiagram(file, {}, 'r', 'd').flows as Array<{ steps: unknown[] }>)[0]!.steps)), [])).toEqual([]);
  });

  it('a flow that is gone from the inside view is named as it is written', () => {
    const start = told();
    const dangling: DraftDocument = { ...start, flows: [{ ...start.flows[0]!, steps: start.flows[0]!.steps.map((step) => (step.enter ? { ...step, enter: { nodeId: 'storefront', flowId: 'gone-since' } } : step)) }] };
    expect(wordsOn(diffForReview(start, dangling, []), 'after')).toContain('(goes inside Storefront, plays gone-since)');
  });

  it('a pinned view that moved shows as changed', () => {
    const start = told();
    const moved: DraftDocument = { ...start, flows: [{ ...start.flows[0]!, steps: start.flows[0]!.steps.map((step) => (step.frame ? { ...step, frame: { ...step.frame, x: step.frame.x + 300 } } : step)) }] };
    expect(diffForReview(start, moved, []).filter((row) => row.kind === 'flow')).toHaveLength(1);
  });

  it('the bounded preview an agent is sent says a long note was cut, never drops the row', () => {
    const before = store();
    const after = update(before, steps([{ relationship: 'visit', note: 'n'.repeat(2000) }, { frame: frameOf(before) }, 'place']));
    const { diff } = diffForPreview(before, after, []);
    expect(diff).toHaveLength(1);
    const notes = (diff[0] as { fields: Array<{ field: string; after?: string; afterTruncated?: boolean }> }).fields.find((field) => field.field === 'notes')!;
    expect(notes.after).toHaveLength(400);
    expect(notes.afterTruncated).toBe(true);
  });
});
