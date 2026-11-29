/**
 * What every analysis does with a change someone proposes: by default it reads what exists and
 * lists what is proposed apart; asked for the design as it would be, it reads it with the rest.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { main } from '../cli/main';
import { applyUpdate } from '../src/agent/patch';
import { diffForReview } from '../src/agent/proposal';
import { readDiagram } from '../src/agent/read';
import { checkDiagram, impactOf, proposedSection } from '../src/checks';
import { askedAbout, reachScope } from '../src/checks/impact';
import { builtinFindings } from '../src/checks/rules';
import { createDocument, createEdge, createNode } from '../src/document/factory';
import { cleanOwner, linkHost, parseLinks, webAddress } from '../src/document/partContext';
import { existingOf } from '../src/document/proposed';
import type { DraftDocument, DraftEdge, DraftNode } from '../src/document/types';
import { serializeDocument } from '../src/export/project';
import { architectureChanges, architectureChangesOf, modelOf, proposedOf } from '../src/model';

const at = { x: 0, y: 0 };
// Fields the factory does not take are put on the shape as a file would hold them.
const service = (id: string, text: string, extra: Partial<DraftNode> = {}): DraftNode => ({ ...createNode({ id, type: 'service', text, ...at }), ...extra });
const queue = (id: string, text: string, extra: Partial<DraftNode> = {}): DraftNode => ({ ...createNode({ id, type: 'queue', text, ...at }), ...extra });
const edge = (id: string, source: string, target: string, extra: Partial<DraftEdge> = {}): DraftEdge => ({ ...createEdge({ id, source, target, semantic: 'calls', semanticsOrigin: 'explicit' }), ...extra });
const file = (nodes: DraftNode[], edges: DraftEdge[] = []): DraftDocument => ({ ...createDocument('Shop'), nodes, edges });

/** Web calls Orders, which exists; a proposed Payments service, called by Orders, and a proposed Events queue nothing consumes. */
const shop = () =>
  file(
    [service('web', 'Web'), service('orders', 'Orders'), service('pay', 'Payments', { proposed: true }), queue('events', 'Events', { proposed: true })],
    [edge('e1', 'web', 'orders'), edge('e2', 'orders', 'pay'), edge('e3', 'orders', 'events', { semantic: 'publishes' }), edge('e4', 'web', 'pay', { proposed: true })],
  );

describe('the model reads what exists by default', () => {
  it('leaves a proposed part out, and every connector to or from it, marked or not', () => {
    const existing = modelOf(shop());
    expect([...existing.entities.keys()]).toEqual(['web', 'orders']);
    expect(existing.relations.map((relation) => relation.id)).toEqual(['e1']);
    expect(proposedOf(existing)).toEqual({ parts: [], relations: [] });
  });

  it('reads the design as it would be when asked, each proposed thing marked', () => {
    const whole = modelOf(shop(), { proposed: true });
    expect([...whole.entities.values()].filter((part) => part.proposed).map((part) => part.id)).toEqual(['pay', 'events']);
    // e2 is not marked: it reaches a proposed part, so it is proposed too.
    expect(whole.relations.filter((relation) => relation.proposed).map((relation) => relation.id)).toEqual(['e2', 'e3', 'e4']);
    expect(whole.relations.find((relation) => relation.id === 'e1')!.proposed).toBeUndefined();
  });

  it('reads a marked connector between two existing parts as proposed', () => {
    const doc = file([service('a', 'A'), service('b', 'B')], [edge('ab', 'a', 'b', { proposed: true })]);
    expect(modelOf(doc).relations).toEqual([]);
    expect(modelOf(doc, { proposed: true }).relations.map((relation) => relation.proposed)).toEqual([true]);
  });

  it('reads a part drawn as existing in one view and as proposed in another as existing', () => {
    const inner = service('orders-in', 'Orders', { same: 'orders', proposed: true });
    const owner = { ...service('shopfront', 'Shopfront'), inside: { nodes: [inner, service('cart', 'Cart')], edges: [edge('in', 'cart', 'orders-in')], flows: [], viewport: { x: 0, y: 0, zoom: 1 } } };
    const doc = file([owner, service('orders', 'Orders', { same: 'orders' })]);
    const model = modelOf(doc);
    expect(model.entities.get('orders')?.proposed).toBeUndefined();
    expect(model.relations.map((relation) => relation.id)).toEqual(['in']);
    // Drawn as proposed only, in both places, it is proposed.
    const both = file([{ ...owner }, service('orders', 'Orders', { same: 'orders', proposed: true })]);
    expect(modelOf(both).entities.has('orders')).toBe(false);
    expect(modelOf(both, { proposed: true }).entities.get('orders')?.proposed).toBe(true);
  });

  it('leaves out a Junction that only led to what is proposed, and its other legs, but not one that dangled anyway', () => {
    const junction = (id: string, extra: Partial<DraftNode> = {}): DraftNode => ({ ...createNode({ id, type: 'ellipse', ...at }), ...extra });
    const dangling = (doc: DraftDocument) => builtinFindings(doc).filter((entry) => entry.rule === 'model/dangling-junction');
    const ids = (doc: DraftDocument) => [doc.nodes.map((node) => node.id), doc.edges.map((e) => e.id)];
    // A → J → proposed B: J's way on is proposed, so J and A → J are too.
    const onward = file([service('a', 'A'), junction('j'), service('b', 'B', { proposed: true })], [edge('aj', 'a', 'j'), edge('jb', 'j', 'b')]);
    expect(ids(existingOf(onward))).toEqual([['a'], []]);
    expect(dangling(onward)).toEqual([]);
    // The connector into the Junction is the one marked.
    const into = file([service('a', 'A'), junction('j'), service('b', 'B')], [edge('aj', 'a', 'j', { proposed: true }), edge('jb', 'j', 'b')]);
    expect(ids(existingOf(into))).toEqual([['a', 'b'], []]);
    expect(dangling(into)).toEqual([]);
    // Through two Junctions, until nothing more is left with one side gone.
    const chain = file([service('a', 'A'), junction('j1'), junction('j2'), service('b', 'B', { proposed: true })], [edge('a1', 'a', 'j1'), edge('12', 'j1', 'j2'), edge('2b', 'j2', 'b')]);
    expect(ids(existingOf(chain))).toEqual([['a'], []]);
    // A Junction that still leads somewhere stays, with the leg that does.
    const split = file([service('a', 'A'), junction('j'), service('b', 'B'), service('c', 'C', { proposed: true })], [edge('aj', 'a', 'j'), edge('jb', 'j', 'b'), edge('jc', 'j', 'c')]);
    expect(ids(existingOf(split))).toEqual([['a', 'j', 'b'], ['aj', 'jb']]);
    // Linked Junctions are one Junction: the group goes only when the group has no way on.
    const linked = file([service('a', 'A'), junction('j1', { link: 'j_x' }), junction('j2', { link: 'j_x' }), service('b', 'B', { proposed: true })], [edge('a1', 'a', 'j1'), edge('2b', 'j2', 'b')]);
    expect(ids(existingOf(linked))).toEqual([['a'], []]);
    // Dangling in the whole drawing, it is still reported.
    const already = file([service('a', 'A'), junction('j'), service('c', 'C', { proposed: true })], [edge('aj', 'a', 'j')]);
    expect(dangling(already)).toHaveLength(1);
  });

  it('costs nothing for a file that proposes nothing', () => {
    const plain = file([service('a', 'A'), service('b', 'B')], [edge('ab', 'a', 'b')]);
    expect(existingOf(plain)).toBe(plain);
    expect(modelOf(plain)).toBe(modelOf(plain, { proposed: true }));
    expect(proposedSection(plain)).toBeUndefined();
  });
});

describe('checks, impact and the explore line read what exists', () => {
  it('finds nothing about a proposed queue unless the proposed design is read', () => {
    const rules = (proposed: boolean) => builtinFindings(shop(), undefined, { proposed }).map((entry) => entry.rule);
    expect(rules(false)).not.toContain('review/no-consumer');
    expect(rules(true)).toContain('review/no-consumer');
  });

  it('lists what is proposed beside a check, and says whether it was read', async () => {
    const report = await checkDiagram(shop());
    expect(report.checked).toMatchObject({ parts: 2, relations: 1 });
    expect(report.proposed).toEqual({
      included: false,
      parts: [
        { id: 'pay', shape: 'pay', name: 'Payments' },
        { id: 'events', shape: 'events', name: 'Events' },
      ],
      relations: [
        { id: 'e2', from: 'Orders', to: 'Payments', edges: ['e2'] },
        { id: 'e3', from: 'Orders', to: 'Events', edges: ['e3'] },
        { id: 'e4', from: 'Web', to: 'Payments', edges: ['e4'] },
      ],
    });
    const whole = await checkDiagram(shop(), { proposed: true });
    expect(whole.checked).toMatchObject({ parts: 4, relations: 4 });
    expect(whole.proposed?.included).toBe(true);
  });

  it('reaches only what exists, unless asked of a proposed part or for the proposed design', () => {
    expect(impactOf(shop(), 'web')!.downstream.ids).toEqual(['orders']);
    expect(impactOf(shop(), 'web', undefined, { proposed: true })!.downstream.ids.sort()).toEqual(['events', 'orders', 'pay']);
    expect(impactOf(shop(), 'pay')).toBeUndefined();
    expect(askedAbout(shop(), [], 'pay')).toEqual({ proposed: true });
    expect(askedAbout(shop(), [], 'web')).toEqual({});
    expect(reachScope(shop(), [], 'web', 'reaches').parts).toBe(1);
    expect(reachScope(shop(), [], 'pay', 'reachedBy').parts).toBe(2);
  });

  it('says a part or relation still drawn, now as proposed or as existing, is that, never removed or added', () => {
    const before = file([service('web', 'Web'), service('pay', 'Payments')], [edge('e', 'web', 'pay')]);
    const after = { ...before, nodes: [before.nodes[0]!, { ...before.nodes[1]!, proposed: true as const }] };
    const said = (a: DraftDocument, b: DraftDocument, proposed = false) => architectureChangesOf(a, b, { proposed }).map((change) => [change.kind, change.text]);
    expect(said(before, after)).toEqual([['part-now-proposed', 'Service "Payments" is now drawn as proposed.']]);
    expect(said(after, before)).toEqual([
      ['part-now-existing', 'Service "Payments" is now drawn as existing.'],
      ['relation-now-existing', 'The relation from "Web" to "Payments" is now drawn as existing.'],
    ]);
    // Read with what is proposed, the part is there both times and only its standing changed.
    expect(said(before, after, true)).toEqual([['part-now-proposed', 'Service "Payments" is now drawn as proposed.']]);
    // A connector marked on its own, between two parts that exist.
    const marked = { ...before, edges: [{ ...before.edges[0]!, proposed: true as const }] };
    expect(said(before, marked)).toEqual([['relation-now-proposed', 'The relation from "Web" to "Payments" is now drawn as proposed.']]);
    expect(said(marked, before)).toEqual([['relation-now-existing', 'The relation from "Web" to "Payments" is now drawn as existing.']]);
    // Taken out of the drawing altogether is still a removal.
    expect(said(before, file([service('web', 'Web')]))).toEqual([['part-removed', 'Service "Payments" is no longer in the drawing.']]);
    // Without the whole reading the bare comparison still reads what exists only.
    expect(architectureChanges(modelOf(before), modelOf(after)).map((change) => change.text)).toEqual(['Service "Payments" is no longer in the drawing.']);
  });
});

describe('the command line', () => {
  const dir = mkdtempSync(join(tmpdir(), 'draftcanvas-proposed-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'shop.draftcanvas');
  writeFileSync(path, serializeDocument(shop()));
  const plain = join(dir, 'plain.draftcanvas');
  writeFileSync(plain, serializeDocument(file([service('a', 'A'), service('b', 'B')], [edge('ab', 'a', 'b')])));

  it('inspects what exists, says what is proposed apart, and reads it with --with-proposed', async () => {
    const text = (await main(['inspect', path])).stdout;
    expect(text).toContain('2 parts');
    expect(text).toContain('Proposed, not read (add --with-proposed to read it)\n  Payments\n  Events\n  Orders → Payments');
    const whole = (await main(['inspect', path, '--with-proposed'])).stdout;
    expect(whole).toContain('4 parts');
    expect(whole).toContain('Payments  [service]  (proposed)');
    const json = JSON.parse((await main(['inspect', path, '--json'])).stdout);
    expect(json.schema).toBe('draftcanvas.inspect/1');
    expect(json.proposed.parts.map((part: { name: string }) => part.name)).toEqual(['Payments', 'Events']);
    expect('proposed' in JSON.parse((await main(['inspect', plain, '--json'])).stdout)).toBe(false);
  });

  it('checks what exists unless --with-proposed', async () => {
    const existing = JSON.parse((await main(['check', path, '--json', '--fail-on', 'never'])).stdout);
    expect(existing.findings.map((entry: { rule: string }) => entry.rule)).not.toContain('review/no-consumer');
    expect(existing.proposed.included).toBe(false);
    const whole = JSON.parse((await main(['check', path, '--json', '--fail-on', 'never', '--with-proposed'])).stdout);
    expect(whole.findings.map((entry: { rule: string }) => entry.rule)).toContain('review/no-consumer');
    expect((await main(['check', path])).stdout).toContain('Proposed, not read');
  });

  it('refuses to read the impact of a proposed part as if it existed, and says how to', async () => {
    const refused = await main(['impact', path, 'Payments']);
    expect(refused.code).toBe(2);
    expect(refused.stderr).toContain('is proposed, not part of what exists. Add --with-proposed');
    const whole = await main(['impact', path, 'Payments', '--with-proposed']);
    expect(whole.code).toBe(0);
    expect(whole.stdout).toContain('Reached by:  Orders, Web');
  });

  it('diffs what exists, and lists what the later version proposes', async () => {
    const marked = join(dir, 'marked.draftcanvas');
    writeFileSync(marked, serializeDocument(file([service('a', 'A'), service('b', 'B', { proposed: true })], [edge('ab', 'a', 'b')])));
    const standing = await main(['diff', plain, marked]);
    expect(standing.stdout).toContain('Service "B" is now drawn as proposed.');
    expect(standing.stdout).not.toContain('no longer in the drawing');
    expect(JSON.parse((await main(['diff', plain, marked, '--json'])).stdout).architecture.map((change: { kind: string }) => change.kind)).toEqual(['part-now-proposed']);
    const result = await main(['diff', plain, path]);
    expect(result.stdout).toContain('Proposed, not read');
    expect(JSON.parse((await main(['diff', plain, path, '--json'])).stdout).proposed.included).toBe(false);
    expect(JSON.parse((await main(['diff', plain, path, '--json', '--with-proposed'])).stdout).proposed.included).toBe(true);
  });
});

describe('agents', () => {
  it('read what exists, with what is proposed listed apart in the same shape', () => {
    const read = readDiagram(shop(), {}, 'r', 'd') as Record<string, unknown> & { elements: { id: string }[]; relationships: { id: string }[]; proposed: { elements: { id: string; proposed?: true }[]; relationships: { id: string; proposed?: true }[] } };
    expect(read.elements.map((element) => element.id)).toEqual(['web', 'orders']);
    expect(read.relationships.map((relationship) => relationship.id)).toEqual(['e1']);
    expect(read.proposed.elements.map((element) => [element.id, element.proposed])).toEqual([['pay', true], ['events', true]]);
    expect(read.proposed.relationships.map((relationship) => [relationship.id, relationship.proposed])).toEqual([['e2', true], ['e3', true], ['e4', true]]);
  });

  it('read the design as it would be with include "proposed"', () => {
    const read = readDiagram(shop(), { include: ['proposed', 'checks'] }, 'r', 'd') as Record<string, unknown> & { elements: { id: string; proposed?: true }[]; checks: { findings: { rule: string }[] } };
    expect(read.elements.map((element) => [element.id, element.proposed ?? false])).toEqual([['web', false], ['orders', false], ['pay', true], ['events', true]]);
    expect(read.proposed).toBeUndefined();
    expect(read.checks.findings.map((entry) => entry.rule)).toContain('review/no-consumer');
    const existing = readDiagram(shop(), { include: ['checks'] }, 'r', 'd') as { checks: { findings: { rule: string }[] } };
    expect(existing.checks.findings.map((entry) => entry.rule)).not.toContain('review/no-consumer');
  });

  it('read who looks after a part, its links and the replies on an open point', () => {
    const doc = file([service('a', 'A', { owner: 'Payments team', links: [{ title: 'Runbook', url: 'https://example.org/runbook' }] })]);
    const withPoint: DraftDocument = { ...doc, openPoints: [{ id: 'op1', kind: 'awaiting', targets: [{ kind: 'node', id: 'a' }], replies: [{ id: 'rp_x_1', by: 'Sam', text: 'Agreed.', at: Date.UTC(2026, 0, 1) }] }] };
    const read = readDiagram(withPoint, {}, 'r', 'd') as { elements: Record<string, unknown>[]; openPoints: Record<string, unknown>[] };
    expect(read.elements[0]).toMatchObject({ owner: 'Payments team', links: [{ title: 'Runbook', url: 'https://example.org/runbook' }] });
    expect(read.openPoints[0]!.replies).toEqual([{ id: 'rp_x_1', by: 'Sam', text: 'Agreed.', at: Date.UTC(2026, 0, 1) }]);
  });

  it('may mark a part or a relationship proposed, set who looks after it and its links, and reply, each reviewed', () => {
    const base = file([service('web', 'Web'), service('pay', 'Payments')], [edge('e', 'web', 'pay')]);
    const withPoint: DraftDocument = { ...base, openPoints: [{ id: 'op1', kind: 'awaiting', targets: [{ kind: 'node', id: 'pay' }] }] };
    const next = applyUpdate(withPoint, [], [
      { op: 'update', id: 'pay', set: { proposed: true, owner: 'Payments team', links: [{ url: 'https://example.org/pay' }] } },
      { op: 'update', id: 'e', set: { proposed: true } },
      { op: 'update', id: 'op1', set: { reply: 'The team agreed on Tuesday.' } },
    ], undefined).file;
    const pay = next.nodes.find((node) => node.id === 'pay')!;
    expect(pay).toMatchObject({ proposed: true, owner: 'Payments team', links: [{ url: 'https://example.org/pay' }] });
    expect(next.edges[0]!.proposed).toBe(true);
    const reply = next.openPoints[0]!.replies![0]!;
    expect(reply.text).toBe('The team agreed on Tuesday.');
    expect(reply.by).toBeUndefined();
    const fields = diffForReview(withPoint, next, []).flatMap((row) => (row.fields ?? []).map((field) => field.field));
    expect(fields).toEqual(expect.arrayContaining(['proposed', 'owner', 'links']));
    // And back: false marks it as existing again.
    const back = applyUpdate(next, [], [{ op: 'update', id: 'pay', set: { proposed: false, owner: null, links: null } }], undefined).file;
    expect(back.nodes.find((node) => node.id === 'pay')).not.toHaveProperty('proposed');
    expect(back.nodes.find((node) => node.id === 'pay')).not.toHaveProperty('owner');
  });

  it('may add a proposed element and relationship', () => {
    const base = file([service('web', 'Web')]);
    const next = applyUpdate(base, [], [{ op: 'add', nodes: [{ id: 'pay', type: 'service', label: 'Payments', proposed: true, owner: 'Payments team' }], relationships: [{ id: 'e', from: 'web', to: 'pay', proposed: true }] }], undefined).file;
    expect(next.nodes.find((node) => node.id === 'pay')).toMatchObject({ proposed: true, owner: 'Payments team' });
    expect(next.edges[0]!.proposed).toBe(true);
  });

  it('refuses a link that is not a web address, and proposed on a note', () => {
    const base = file([service('web', 'Web'), createNode({ id: 'n', type: 'note', text: 'Hi', ...at })]);
    for (const url of ['javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', 'https://user:pw@example.org/']) {
      expect(() => applyUpdate(base, [], [{ op: 'update', id: 'web', set: { links: [{ url }] } }], undefined), url).toThrow(/http or https/);
    }
    expect(() => applyUpdate(base, [], [{ op: 'update', id: 'web', set: { links: Array.from({ length: 6 }, (_, i) => ({ url: `https://example.org/${i}` })) } }], undefined)).toThrow();
  });
});

describe('a sentence of context', () => {
  it('keeps only web addresses a person could open', () => {
    expect(webAddress('https://example.org/a b')).toBeUndefined();
    expect(webAddress(' https://example.org/runbook ')).toBe('https://example.org/runbook');
    expect(webAddress('http://example.org')).toBe('http://example.org/');
    for (const bad of ['javascript:alert(1)', 'JAVASCRIPT:alert(1)', 'data:text/html,x', 'file:///x', 'mailto:a@b.c', 'https://u:p@example.org', 'example.org', '', `https://example.org/${'a'.repeat(3000)}`, `https://exa${String.fromCharCode(0x202e)}mple.org`]) {
      expect(webAddress(bad), bad).toBeUndefined();
    }
  });

  it('names the host beside a link’s title, so a title cannot pass for another address', () => {
    expect(linkHost({ url: 'https://evil.example.net/login', title: 'https://bank.example.com' })).toBe('evil.example.net');
    expect(linkHost({ url: 'https://xn--80ak6aa92e.com/', title: 'Runbook' })).toBe('xn--80ak6aa92e.com');
    // Without a title the address is the label, and says it already.
    expect(linkHost({ url: 'https://example.org/runbook' })).toBeUndefined();
  });

  it('keeps at most five links, each once, with titles cleaned', () => {
    const links = parseLinks([
      { url: 'https://example.org/1', title: '  Runbook\n  one ' },
      { url: 'https://example.org/1' },
      { url: 'javascript:alert(1)' },
      'https://example.org/bare',
      ...Array.from({ length: 8 }, (_, i) => ({ url: `https://example.org/more/${i}` })),
    ]);
    expect(links).toHaveLength(5);
    expect(links![0]).toEqual({ title: 'Runbook one', url: 'https://example.org/1' });
    expect(parseLinks([])).toBeUndefined();
    expect(parseLinks('https://example.org')).toBeUndefined();
  });

  it('keeps who looks after a part as one short line', () => {
    expect(cleanOwner('  Payments\nteam  ')).toBe('Payments team');
    expect(cleanOwner('   ')).toBeUndefined();
    expect(cleanOwner(42)).toBeUndefined();
    expect(cleanOwner('x'.repeat(500))).toHaveLength(80);
  });
});
