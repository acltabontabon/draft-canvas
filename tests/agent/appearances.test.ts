import { describe, expect, it } from 'vitest';
import { AgentError } from '../../src/agent/errors';
import { runJob } from '../../src/agent/jobs';
import { applyUpdate } from '../../src/agent/patch';
import { diffForReview } from '../../src/agent/proposal';
import { readDiagram, readEdit, readLookup } from '../../src/agent/read';
import { fingerprint } from '../../src/checks/finding';
import { line, plainStore, reshaped, shapeIn, storeDrawnThrice } from '../fixtures/drawnAgain';

/*
 * A part drawn in more than one view is one part to an agent too: a read says which elements are
 * drawings of the same part and where the others are, an impact or a check counts it once, and an
 * edit to what one drawing says is made to every drawing, with the others named in the receipt and
 * the review. An agent is given no way to make or break the link itself.
 */

type Read = Record<string, unknown> & { elements: Array<Record<string, unknown>> };

describe('read_diagram on a part drawn in more than one view', () => {
  it('says which elements are drawings of one part, and where the others are', () => {
    const read = readDiagram(storeDrawnThrice(), { view: { inside: ['shop'] } }, 'r', 'd') as Read;
    expect(read.elements.map((element) => [element.id, element.same])).toEqual([
      ['cart', undefined],
      ['orders-shop', 'orders'],
      ['ledger-shop', 'ledger'],
    ]);
    expect(read.appearances).toEqual([
      { same: 'orders', label: 'Orders', places: [{ id: 'orders', view: [] }, { id: 'orders-shop', view: ['shop'] }, { id: 'orders-billing', view: ['billing'] }] },
      { same: 'ledger', label: 'Ledger', places: [{ id: 'ledger', view: [] }, { id: 'ledger-shop', view: ['shop'] }, { id: 'ledger-billing', view: ['billing'] }] },
    ]);
    // The same list from any view that draws the part, and only for parts on the page.
    expect((readDiagram(storeDrawnThrice(), {}, 'r', 'd') as Read).appearances).toEqual(read.appearances);
    expect((readDiagram(storeDrawnThrice(), { view: { inside: ['shop'] }, focus: { nodes: ['cart'] } }, 'r', 'd') as Read).appearances).toBeUndefined();
  });

  it('says when a drawing keeps its own words, and gives the name the others share', () => {
    const read = readDiagram(storeDrawnThrice({ inShop: { text: 'Order desk', ownName: true } }), { view: { inside: ['shop'] } }, 'r', 'd') as Read & { appearances: Array<{ label: string; places: unknown[] }> };
    expect(read.elements[1]).toMatchObject({ id: 'orders-shop', label: 'Order desk', same: 'orders', ownLabel: true });
    expect(read.appearances[0]).toMatchObject({ label: 'Orders', places: [{ id: 'orders', view: [] }, { id: 'orders-shop', view: ['shop'], ownLabel: true }, { id: 'orders-billing', view: ['billing'] }] });
  });

  it('finds every drawing of a part by what the part is known by', () => {
    const lookup = readLookup(storeDrawnThrice(), { query: 'orders' }, 'r', 'd') as { matches: Array<Record<string, unknown>> };
    expect(lookup.matches.filter((match) => match.same === 'orders').map((match) => [match.id, match.view])).toEqual([
      ['orders', { inside: [] }],
      ['orders-shop', { inside: ['shop'] }],
      ['orders-billing', { inside: ['billing'] }],
    ]);
    const edit = readEdit(storeDrawnThrice(), { query: 'ledger' }, 'r', 'd') as { matches: Array<Record<string, unknown>> };
    expect(edit.matches.filter((match) => match.type !== 'relationship').map((match) => [match.id, match.same])).toEqual([
      ['ledger', 'ledger'],
      ['ledger-shop', 'ledger'],
      ['ledger-billing', 'ledger'],
    ]);
  });

  it('counts the part once in an impact read, asked about any of its drawings, in ids an edit can use', () => {
    for (const element of ['orders', 'orders-shop', 'orders-billing']) {
      const { impact } = readDiagram(storeDrawnThrice(), { impact: { element } }, 'r', 'd') as unknown as { impact: Record<string, unknown> };
      expect(impact).toMatchObject({
        element,
        same: 'orders',
        appearances: [{ id: 'orders', view: [] }, { id: 'orders-billing', view: ['billing'] }, { id: 'orders-shop', view: ['shop'] }],
        reaches: { ids: ['ledger'], total: 1 },
        reachedBy: { ids: ['shop', 'cart'], total: 2 },
      });
    }
  });

  it('names a part whose first drawing is gone by a drawing that is there', () => {
    const file = storeDrawnThrice();
    const gone = { ...file, nodes: file.nodes.filter((node) => node.id !== 'ledger'), edges: [] };
    const { impact } = readDiagram(gone, { impact: { element: 'orders' } }, 'r', 'd') as unknown as { impact: { reaches: { ids: string[] } } };
    // `ledger` is what the part is known by and no longer an element: the drawing that stands for it is.
    expect(impact.reaches.ids).toEqual(['ledger-billing']);
  });

  it('reads the checks through the same model', () => {
    const { checks } = readDiagram(storeDrawnThrice(), { include: ['checks'] }, 'r', 'd') as unknown as { checks: { findings: Array<{ rule: string; ids: string[] }> } };
    expect(checks.findings.map((entry) => [entry.rule, entry.ids])).toEqual([['review/unconnected', ['billing']]]);
  });

  it('reads a diagram where every part is drawn once exactly as before', () => {
    // Recorded before a part could be drawn again.
    const read = readDiagram(plainStore(), { include: ['checks'], impact: { element: 'orders' } }, 'r1', 'd1');
    expect(fingerprint(JSON.stringify(read))).toBe('3b8369adab1539f9');
    expect(Object.keys(read)).toEqual(['diagramId', 'title', 'revision', 'view', 'elements', 'relationships', 'groups', 'flows', 'review', 'completeness', 'checks', 'impact']);
  });
});

describe('update_diagram on a part drawn in more than one view', () => {
  const rename = [{ op: 'update', id: 'orders-shop', set: { label: 'Order management service', technology: 'Kotlin' } }];

  it('makes a change to what one drawing says on every drawing, and names the others', () => {
    const file = storeDrawnThrice();
    const result = applyUpdate(file, ['shop'], rename, undefined);
    for (const id of ['orders', 'orders-shop', 'orders-billing']) expect(shapeIn(result.file, id)).toMatchObject({ text: 'Order management service', technology: 'Kotlin', same: 'orders' });
    expect(result.advisories).toContain(
      'Part "orders" is drawn in more than one view and says the same in each: 2 other drawings changed with it: "orders" (in the top view), "orders-billing" (inside billing).',
    );
    // The others are judged like anything else the request changed.
    expect([...result.touched]).toEqual(['orders-shop', 'orders', 'orders-billing']);
    expect(result.quality.errors).toEqual([]);
    // Where a drawing sits and how it is described stay its own.
    expect(shapeIn(result.file, 'ledger')).toBe(shapeIn(file, 'ledger'));
  });

  it('lists each drawing it reached in the review, with its view', () => {
    const file = storeDrawnThrice();
    const rows = diffForReview(file, applyUpdate(file, ['shop'], rename, undefined).file, ['shop']);
    // The change reached the view around the one it was sent to, so it is reviewed from there.
    expect(rows.map((row) => [row.id, row.path, row.label, row.fields?.map((field) => field.field)])).toEqual([
      ['orders', [], 'Order management service', ['label', 'technology']],
      ['orders-shop', ['shop'], 'Shop ▸ Order management service', ['label', 'technology']],
      ['orders-billing', ['billing'], 'Billing ▸ Order management service', ['label', 'technology']],
    ]);
    // Sent to the top view, the drawings in the views inside it are listed as being elsewhere.
    const top = diffForReview(file, applyUpdate(file, [], [{ op: 'update', id: 'ledger', set: { technology: 'PostgreSQL 16' } }], undefined).file, []);
    expect(top.map((row) => [row.id, row.path])).toEqual([
      ['ledger', undefined],
      ['ledger-shop', ['shop']],
      ['ledger-billing', ['billing']],
    ]);
  });

  it('grows the other drawings to show a longer name, as it does the one that was renamed', () => {
    const file = storeDrawnThrice();
    const long = 'Order management and fulfilment service for the whole online store, every region';
    const result = applyUpdate(file, ['shop'], [{ op: 'update', id: 'orders-shop', set: { label: long } }], undefined);
    const grown = shapeIn(result.file, 'orders-shop');
    expect(grown.width * grown.height).toBeGreaterThan(shapeIn(file, 'orders-shop').width * shapeIn(file, 'orders-shop').height);
    for (const id of ['orders', 'orders-billing']) expect([shapeIn(result.file, id).width, shapeIn(result.file, id).height]).toEqual([grown.width, grown.height]);
  });

  it('says so in the receipt an agent gets', () => {
    const file = storeDrawnThrice();
    const job = runJob({ kind: 'update', file, path: ['shop'], ops: rename, layout: undefined, scope: undefined }, Number.POSITIVE_INFINITY);
    expect(job.kind === 'update' && job.advisories.some((line) => line.startsWith('Part "orders" is drawn in more than one view'))).toBe(true);
  });

  it('refuses a scoped change that would reach a drawing outside the selection', () => {
    const file = storeDrawnThrice();
    let refusal: AgentError | undefined;
    try {
      applyUpdate(file, ['shop'], rename, undefined, { nodes: ['orders-shop'], edges: [] });
    } catch (error) {
      if (error instanceof AgentError) refusal = error;
    }
    expect(refusal?.code).toBe('OUT_OF_SCOPE');
    expect(JSON.stringify(refusal?.details)).toContain('\\"orders\\" (in the top view)');
  });

  it('leaves the others alone when the drawing keeps its own words, or when only its own fields change', () => {
    const own = storeDrawnThrice({ inShop: { text: 'Order desk', ownName: true } });
    const renamed = applyUpdate(own, ['shop'], [{ op: 'update', id: 'orders-shop', set: { label: 'Front desk' } }], undefined);
    expect(shapeIn(renamed.file, 'orders').text).toBe('Orders');
    expect(renamed.advisories.filter((line) => line.startsWith('Part "'))).toEqual([]);
    const file = storeDrawnThrice();
    const described = applyUpdate(file, ['shop'], [{ op: 'update', id: 'orders-shop', set: { description: 'Takes orders', color: 'blue' } }], undefined);
    expect(shapeIn(described.file, 'orders')).toBe(shapeIn(file, 'orders'));
    expect(shapeIn(described.file, 'orders-shop')).toMatchObject({ description: 'Takes orders', accent: 'blue' });
  });

  it('infers again the relationships drawn at the other drawings, and lists them for review', () => {
    const base = storeDrawnThrice();
    // In Billing the Ledger is drawn into Orders, with a meaning nobody chose.
    const file = reshaped(base, (node) => (node.id === 'billing' ? { ...node, inside: { ...node.inside!, edges: [...node.inside!.edges, line('tails', 'ledger-billing', 'orders-billing', 'reads', { semanticsOrigin: 'inferred' })] } } : node));
    const result = applyUpdate(file, ['shop'], [{ op: 'update', id: 'orders-shop', set: { technology: 'Debezium' } }], undefined);
    const billing = shapeIn(result.file, 'billing').inside!;
    expect(billing.edges.find((edge) => edge.id === 'tails')).toMatchObject({ semantic: 'cdc', semanticsOrigin: 'inferred' });
    // The one somebody chose is as it was.
    expect(billing.edges.find((edge) => edge.id === 'billing-o-l')).toBe(shapeIn(file, 'billing').inside!.edges.find((edge) => edge.id === 'billing-o-l'));
    const rows = diffForReview(file, result.file, ['shop']);
    expect(rows.filter((row) => row.kind === 'relationship').map((row) => [row.id, row.path, row.fields?.map((field) => [field.field, field.before, field.after])])).toEqual([['tails', ['billing'], [['semantic', 'reads', 'cdc']]]]);
    // A captured selection never lets it through unseen.
    expect(() => applyUpdate(file, ['shop'], [{ op: 'update', id: 'orders-shop', set: { technology: 'Debezium' } }], undefined, { nodes: ['orders-shop'], edges: [] })).toThrow(AgentError);
  });

  it('carries a new kind and a new count of instances to every drawing', () => {
    const file = storeDrawnThrice();
    const result = applyUpdate(file, ['shop'], [{ op: 'update', id: 'orders-shop', set: { type: 'api', replicas: 3 } }], undefined);
    for (const id of ['orders', 'orders-shop', 'orders-billing']) expect(shapeIn(result.file, id)).toMatchObject({ serviceKind: 'api', replicas: 3 });
  });

  it('carries a classification to every drawing, and takes it off every one', () => {
    const file = storeDrawnThrice();
    const drawings = ['orders', 'orders-shop', 'orders-billing'];
    const declare = (from: typeof file, value: string | null) =>
      applyUpdate(from, ['shop'], [{ op: 'update', id: 'orders-shop', set: { classifications: { 'Security zone': value } } }], undefined);

    const declared = declare(file, 'CDE');
    for (const id of drawings) expect(shapeIn(declared.file, id).classifications).toEqual({ 'Security zone': 'CDE' });
    expect(declared.advisories.join(' ')).toContain('2 other drawings changed with it');
    expect(diffForReview(file, declared.file, ['shop']).map((row) => [row.id, row.fields?.map((field) => field.field)])).toEqual(drawings.map((id) => [id, ['classifications']]));

    for (const id of drawings) expect(shapeIn(declare(declared.file, null).file, id).classifications).toBeUndefined();
  });

  it('changes nothing in a diagram where every part is drawn once', () => {
    const file = plainStore();
    const result = applyUpdate(file, [], [{ op: 'update', id: 'web', set: { label: 'Storefront' } }], undefined);
    expect(result.advisories.filter((line) => line.startsWith('Part "'))).toEqual([]);
    expect([...result.touched]).toEqual(['web']);
  });
});
