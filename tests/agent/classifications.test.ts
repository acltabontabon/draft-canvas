import { describe, expect, it } from 'vitest';
import { dimensionsOf } from '../../src/classifications/names';
import { capabilities } from '../../src/agent/capabilities';
import { compose } from '../../src/agent/compile';
import { validateToolInput } from '../../src/agent/contract';
import { AgentError } from '../../src/agent/errors';
import { applyUpdate } from '../../src/agent/patch';
import { diffForReview, prepareProposal } from '../../src/agent/proposal';
import { readDiagram } from '../../src/agent/read';
import { readSelectionContext } from '../../src/agent/selection';
import { reviewRows } from '../../src/desktop/ui/reviewRows';
import { LIMITS } from '../../src/document/limits';
import type { DraftDocument } from '../../src/document/types';
import { deserializeDocument } from '../../src/export/project';

/**
 * Classifications as an agent meets them: written as a person declares them, read back name by name, shown
 * to whoever reviews a change, and never filled in for anything nobody spoke of.
 */
const ZONE = 'Security zone';
const SCOPE = 'Compliance scope';

function create(request: Record<string, unknown>): DraftDocument {
  validateToolInput('create_diagram', { requestId: 'r', title: 'Cards', ...request });
  const parsed = deserializeDocument(compose({ title: 'Cards', ...request }, 'd_classes00001').text);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.document;
}

const cards = () =>
  create({
    groups: [{ id: 'vault-zone', label: 'Payments subnet', kind: 'subnet', classifications: { [ZONE]: 'CDE' } }],
    nodes: [
      { id: 'orders', type: 'api', label: 'Orders API', classifications: { [ZONE]: 'NCDE', [SCOPE]: 'In scope' } },
      {
        id: 'cards',
        type: 'api',
        label: 'Card API',
        group: 'vault-zone',
        classifications: { 'security zone': 'cde' },
        inside: { nodes: [{ id: 'tokens', type: 'component', label: 'Tokeniser', classifications: { [ZONE]: 'CDE' } }] },
      },
      { id: 'vault', type: 'sql-database', label: 'Card vault', group: 'vault-zone' },
    ],
    relationships: [
      { id: 'charge', from: 'orders', to: 'cards' },
      { id: 'store', from: 'cards', to: 'vault' },
    ],
    notes: [{ id: 'why', text: 'Assessed in May', about: 'cards', attach: false }],
  });

const update = (file: DraftDocument, ...ops: unknown[]) => {
  validateToolInput('update_diagram', { requestId: 'r', diagramId: 'd', expectedRevision: 'f:1', ops }, { deferUpdateSet: true });
  return applyUpdate(file, [], ops, undefined).file;
};
const set = (file: DraftDocument, id: string, classifications: unknown) => update(file, { op: 'update', id, set: { classifications } });
const said = (file: DraftDocument, id: string) => file.nodes.find((node) => node.id === id)!.classifications;
function problems(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    if (error instanceof AgentError) return JSON.stringify([error.message, error.details]);
    throw error;
  }
  throw new Error('Expected a refusal');
}

describe('writing them', () => {
  it('keeps what a request says of an element, a group and what is inside one, each name in one spelling', () => {
    const file = cards();
    expect(said(file, 'orders')).toEqual({ [SCOPE]: 'In scope', [ZONE]: 'NCDE' });
    expect(said(file, 'vault-zone')).toEqual({ [ZONE]: 'CDE' });
    expect(said(file, 'cards')).toEqual({ [ZONE]: 'CDE' });
    expect(dimensionsOf(file).map((dimension) => [dimension.name, dimension.values.map((value) => value.name)])).toEqual([[SCOPE, ['In scope']], [ZONE, ['CDE', 'NCDE']]]);
  });

  it('gives nothing to what it was not said of, whatever that stands in', () => {
    expect(said(cards(), 'vault')).toBeUndefined();
    const file = update(cards(), { op: 'add', nodes: [{ id: 'audit', type: 'worker', label: 'Audit worker', group: 'vault-zone' }] });
    expect(said(file, 'audit')).toBeUndefined();
  });

  it('changes the names it is given and keeps the rest, in the spelling the diagram has', () => {
    const file = cards();
    expect(said(set(file, 'orders', { 'security ZONE': 'cde' }), 'orders')).toEqual({ [SCOPE]: 'In scope', [ZONE]: 'CDE' });
    expect(said(set(file, 'orders', { [SCOPE]: null }), 'orders')).toEqual({ [ZONE]: 'NCDE' });
    expect(said(set(file, 'orders', null), 'orders')).toBeUndefined();
    expect(said(set(file, 'vault-zone', { [ZONE]: 'DMZ' }), 'vault-zone')).toEqual({ [ZONE]: 'DMZ' });
    // The rest of a request spells a new name as its first use did.
    const two = update(file, { op: 'update', id: 'orders', set: { classifications: { Tier: 'One' } } }, { op: 'add', nodes: [{ id: 'mail', type: 'worker', label: 'Mailer', classifications: { tier: 'ONE' } }] });
    expect([said(two, 'orders')!.Tier, said(two, 'mail')]).toEqual(['One', { Tier: 'One' }]);
  });

  it('replaces one on an element that holds all it can, and refuses one more', () => {
    const many = Object.fromEntries(Array.from({ length: LIMITS.maxClassifications }, (_, index) => [`D${index}`, 'v']));
    const full = set(cards(), 'vault', many);
    expect(Object.keys(said(full, 'vault')!)).toHaveLength(LIMITS.maxClassifications);
    expect(said(set(full, 'vault', { New: 'v', D0: null }), 'vault')).toMatchObject({ New: 'v' });
    expect(problems(() => set(full, 'vault', { New: 'v' }))).toContain('as many as one element holds');
    expect(problems(() => create({ nodes: [{ id: 'a', type: 'api', label: 'A', classifications: { ...many, New: 'v' } }] }))).toContain(`at most ${LIMITS.maxClassifications}`);
  });

  it('refuses what is no declaration, and what nothing can be declared of, with the way to say it', () => {
    const file = cards();
    expect(problems(() => set(file, 'orders', 'CDE'))).toContain('classifications');
    expect(problems(() => set(file, 'orders', { [ZONE]: 3 }))).toContain('classifications');
    expect(problems(() => set(file, 'orders', { [ZONE]: 'x'.repeat(200) }))).toContain('classifications');
    expect(problems(() => set(file, 'why', { [ZONE]: 'CDE' }))).toContain('not a field of a note');
    expect(problems(() => create({ nodes: [{ id: 'j', type: 'junction', label: 'A', classifications: { [ZONE]: 'CDE' } }] }))).toContain('belong to an architecture element or a group');
    // Sent under a name it goes by elsewhere, it is told what it is called here.
    expect(problems(() => update(file, { op: 'update', id: 'orders', set: { tags: { [ZONE]: 'CDE' } } }))).toContain('classifications');
  });
});

describe('reading them', () => {
  it('returns each as written, and says nothing of an element without any', () => {
    const read = readDiagram(cards(), {}, 'f:1', 'd') as unknown as { elements: Record<string, unknown>[]; groups: Record<string, unknown>[] };
    const of = (id: string) => [...read.elements, ...read.groups].find((entry) => entry.id === id)!;
    expect(of('orders').classifications).toEqual({ [SCOPE]: 'In scope', [ZONE]: 'NCDE' });
    expect(of('vault-zone').classifications).toEqual({ [ZONE]: 'CDE' });
    expect('classifications' in of('vault')).toBe(false);
  });

  it('comes with a selection, so what is asked about one is answered from what it is', () => {
    const file = cards();
    const read = readSelectionContext(file, [], { nodes: ['orders', 'vault-zone'], edges: [] }, 'f:1', 'd') as unknown as { elements: Record<string, unknown>[]; groups: Record<string, unknown>[] };
    expect(read.elements.find((entry) => entry.id === 'orders')!.classifications).toEqual({ [SCOPE]: 'In scope', [ZONE]: 'NCDE' });
    expect(read.groups[0]!.classifications).toEqual({ [ZONE]: 'CDE' });
  });

  it('is told, before it writes any, that they are the person’s to declare', () => {
    const text = JSON.stringify(capabilities({ topics: ['readability'] }));
    expect(text).toContain('Never work one out');
    expect(text).toContain('NCDE is not out of scope');
  });
});

describe('reviewing them', () => {
  const rows = (before: DraftDocument, after: DraftDocument) => reviewRows(diffForReview(before, after, []), (id) => id).rows.filter((row) => row.fields?.some((field) => field.field === 'Classified'));

  it('names what was declared and what would be, on what changes and on what is new', () => {
    const before = cards();
    const after = update(before, { op: 'update', id: 'orders', set: { classifications: { [ZONE]: 'CDE' } } }, { op: 'add', nodes: [{ id: 'mail', type: 'worker', label: 'Mailer', classifications: { [SCOPE]: 'Out of scope' } }] });
    expect(rows(before, after).map((row) => [row.change, row.label, row.fields])).toEqual([
      ['modified', 'Orders API', [{ field: 'Classified', before: `${SCOPE}: In scope · ${ZONE}: NCDE`, after: `${SCOPE}: In scope · ${ZONE}: CDE` }]],
      ['added', 'Mailer', [{ field: 'Classified', after: `${SCOPE}: Out of scope` }]],
    ]);
  });

  it('is a change on its own, held to what it was when the proposal was written', () => {
    const file = cards();
    const proposal = prepareProposal(file, [], [{ op: 'update', id: 'vault', set: { classifications: { [ZONE]: 'CDE' } } }], undefined, undefined);
    expect(proposal.counts).toMatchObject({ added: 0, updated: 1, removed: 0 });
    // Saying again what is already so is no change, and nothing is put before the person.
    expect(problems(() => prepareProposal(file, [], [{ op: 'update', id: 'cards', set: { classifications: { [ZONE]: 'cde' } } }], undefined, undefined))).toContain('make no changes');
  });
});
