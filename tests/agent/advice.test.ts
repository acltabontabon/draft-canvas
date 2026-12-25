import { describe, expect, it } from 'vitest';
import { arrangeAsked, constrainedHint, ID_AND_LINK_LENGTH, junctionAdvice, kindAdvice, recoveryFor, technologyAdvice } from '../../src/agent/advice';
import { AGENT_LIMITS, NEW_ID } from '../../src/agent/input';
import type { QualityIssue } from '../../src/agent/quality';
import { compose } from '../../src/agent/compile';
import { applyUpdate } from '../../src/agent/patch';
import { deserializeDocument } from '../../src/export/project';
import { resolveType, typeNameOf } from '../../src/agent/vocabulary';
import { productNamedIn } from '../../src/nodes/technology';

/** An agent that writes a phrase for an element's technology is told the product name that shows its logo. */

describe('technology advice', () => {
  it('names the product a plain-marked technology starts with', () => {
    expect(productNamedIn('Spring Boot modular monolith')).toBe('Spring Boot');
    expect(productNamedIn('Kafka event bus')).toBe('Apache Kafka');
    // Already showing its logo: nothing to say.
    expect(productNamedIn('Spring Boot 3 modular monolith (Java 21)')).toBeUndefined();
    expect(productNamedIn('PostgreSQL 16')).toBeUndefined();
    // Nothing known first, or too short to be sure it's the brand.
    expect(productNamedIn('In-house rules engine')).toBeUndefined();
    expect(productNamedIn('Go service')).toBeUndefined();
    // Another product whose name starts with a known one: never advised to become it.
    expect(productNamedIn('React Native')).toBeUndefined();
    expect(productNamedIn('React Native 0.76 mobile app')).toBeUndefined();
    expect(productNamedIn('React single-page app')).toBe('React');
  });

  it('gives the update that fixes each, a few at a time', () => {
    const [advice] = technologyAdvice([
      { id: 'c_lib', technology: 'Spring Boot modular monolith' },
      { id: 'c_db', technology: 'PostgreSQL 16' },
      { id: 'c_x', technology: 'Custom thing' },
    ]);
    expect(advice).toContain('"c_lib"');
    expect(advice).toContain('{"op":"update","id":"c_lib","set":{"technology":"Spring Boot"}}');
    expect(advice).not.toContain('c_db');
    expect(advice).not.toContain('c_x');
    expect(technologyAdvice([{ id: 'c_db', technology: 'PostgreSQL 16' }])).toEqual([]);
  });
});

/**
 * An agent that has not looked anything up sends what things are called where they come from, and
 * sends every one of them as a service. The first is accepted for what it plainly is; the second is
 * answered with the kinds that have a drawing of their own.
 */
describe('the words an agent uses for a type', () => {
  it('reads a type from the noun a word ends in', () => {
    expect(typeNameOf('courier-app')).toBe('service');
    expect(typeNameOf('mobile-app')).toBe('mobile-app');
    expect(typeNameOf('checkout-frontend')).toBe('web-app');
    expect(typeNameOf('resize-lambda')).toBe('function');
    expect(typeNameOf('waf')).toBe('firewall');
    expect(typeNameOf('cloud')).toBe('internet');
    expect(typeNameOf('payments-api')).toBe('api');
    expect(typeNameOf('Orders DB')).toBe('database');
    expect(typeNameOf('notification_worker')).toBe('worker');
    expect(typeNameOf('order-events-topic')).toBe('topic');
    expect(typeNameOf('session-cache')).toBe('cache');
    // The longest ending that is a type: an API gateway is a gateway, not an API named "gateway".
    expect(typeNameOf('edge-api-gateway')).toBe('gateway');
    expect(typeNameOf('orders-dead-letter-queue')).toBe('dead-letter-queue');
    // The machine is a server; what somebody named one is the program it runs.
    expect(typeNameOf('virtual-machine')).toBe('server');
    expect(typeNameOf('auth-server')).toBe('service');
    // Somebody's cloud is where things run, not the network between them: said to be no type.
    for (const word of ['aws-cloud', 'private cloud', 'Google Cloud']) expect(typeNameOf(word)).toBeUndefined();
    // Somebody else's, whatever it ends in.
    expect(typeNameOf('external-api')).toBe('external-system');
    expect(typeNameOf('third-party-crm')).toBe('external-system');
    expect(typeNameOf('external-actor')).toBe('external-actor');
    // Not a type by any reading: still refused, with the nearest real ones.
    expect(typeNameOf('message-broker')).toBeUndefined();
    expect(typeNameOf('constructor')).toBeUndefined();
    expect(resolveType('mobile-app')).toEqual({ type: 'service', serviceKind: 'mobile-app' });
  });

  it('draws a request written in those words, where it was refused', () => {
    const { receipt } = compose({
      requestId: 'words',
      title: 'Tracking',
      nodes: [{ id: 'app', type: 'mobile-app', label: 'Courier app' }, { id: 'api', type: 'tracking-api', label: 'Tracking API' }, { id: 'db', type: 'positions-db', label: 'Positions' }],
      relationships: [{ id: 'a', from: 'app', to: 'api' }, { id: 'b', from: 'api', to: 'db' }],
    }, 'd_words000001');
    expect(receipt.created).toMatchObject({ elements: 3, relationships: 2 });
  });
});

describe('advice about kinds', () => {
  const plain = (id: string, label: string) => ({ id, label, shape: { type: 'service', serviceKind: 'generic' } });

  it('gives the update for a plain service named for a kind of service', () => {
    const [advice] = kindAdvice([plain('orders', 'Orders API'), plain('edge', 'API Gateway'), plain('mailer', 'Email worker'), plain('shop', 'Storefront')]);
    expect(advice).toContain('{"op":"update","id":"orders","set":{"type":"api"}}');
    expect(advice).toContain('{"op":"update","id":"edge","set":{"type":"gateway"}}');
    expect(advice).toContain('{"op":"update","id":"mailer","set":{"type":"worker"}}');
    expect(advice).not.toContain('shop');
  });

  it('names what to add a plain service again as when it is not a service at all', () => {
    const advice = kindAdvice([plain('sessions', 'Session cache'), plain('orders-db', 'Orders DB'), plain('events', 'Order events topic')]).join('\n');
    expect(advice).toContain('"sessions" is named for a cache (type "cache")');
    expect(advice).toContain('"orders-db" is named for a database (type "database")');
    expect(advice).toContain('"events" is named for a topic (type "topic")');
    expect(advice).toContain('remove each and add it again');
  });

  it('says nothing of a shape already drawn as its kind, or of a name that says nothing', () => {
    expect(kindAdvice([{ id: 'orders', label: 'Orders API', shape: { type: 'service', serviceKind: 'api' } }, plain('billing', 'Billing')])).toEqual([]);
  });

  it('reaches the receipt of a request that sent everything as a service', () => {
    const { receipt } = compose({
      requestId: 'kinds',
      title: 'Orders',
      nodes: [{ id: 'web', type: 'service', label: 'Storefront' }, { id: 'api', type: 'service', label: 'Orders API' }, { id: 'db', type: 'service', label: 'Orders DB' }],
      relationships: [{ id: 'a', from: 'web', to: 'api' }, { id: 'b', from: 'api', to: 'db' }],
    }, 'd_kinds000001');
    const advice = (receipt.advisories as string[]).join('\n');
    expect(advice).toContain('{"op":"update","id":"api","set":{"type":"api"}}');
    expect(advice).toContain('"db" is named for a database');
  });
});

describe('advice about junctions', () => {
  const room = {
    relationships: [
      { id: 'far', from: 'a', to: 'z', label: 'Audits' },
      { id: 'step', from: 'a', to: 'b' },
      { id: 'near', from: 'b', to: 'c' },
    ],
    flows: [{ id: 'f', title: 'Main', steps: [{ relationship: 'step' }] }],
  } as unknown as Parameters<typeof junctionAdvice>[0];

  it('offers a pair of linked junctions, whole, for a connector that goes round the view', () => {
    const [advice] = junctionAdvice(room, { detours: ['far'], crossed: [] });
    expect(advice).toContain('"far"');
    expect(advice).toContain('{"op":"remove","ids":["far"]}');
    expect(advice).toContain('{"id":"far-out","type":"junction","label":"A","link":"via-far"}');
    expect(advice).toContain('{"id":"far-in","type":"junction","label":"A","link":"via-far"}');
    expect(advice).toContain('{"id":"far-a","from":"a","to":"far-out","label":"Audits"}');
    expect(advice).toContain('{"id":"far-b","from":"far-in","to":"z"}');
  });

  it('gives ops that apply as they are, to two junctions that are one point', () => {
    const parsed = deserializeDocument(compose({
      requestId: 'j',
      title: 'Pipeline',
      nodes: [{ id: 'a', type: 'api', label: 'Orders API' }, { id: 'q', type: 'queue', label: 'Orders queue' }, { id: 'w', type: 'worker', label: 'Worker' }, { id: 'z', type: 'database', label: 'Audit log' }],
      relationships: [{ id: 'aq', from: 'a', to: 'q' }, { id: 'qw', from: 'q', to: 'w' }, { id: 'wz', from: 'w', to: 'z' }, { id: 'far', from: 'a', to: 'z', label: 'Audits' }],
    }, 'd_junction001').text);
    if (!parsed.ok) throw new Error(parsed.error);
    const [advice] = junctionAdvice({ relationships: [{ id: 'far', from: 'a', to: 'z', label: 'Audits' }], flows: [] } as unknown as Parameters<typeof junctionAdvice>[0], { detours: ['far'], crossed: [] });
    const ops = JSON.parse(advice!.slice(advice!.indexOf('[{"op"'), advice!.lastIndexOf(']') + 1)) as unknown[];
    const { file } = applyUpdate(parsed.document, [], ops, undefined);
    expect(file.edges.some((edge) => edge.id === 'far')).toBe(false);
    const junctions = file.nodes.filter((node) => node.link === 'via-far');
    expect(junctions.map((node) => node.text)).toEqual(['A', 'A']);
    expect(file.edges.find((edge) => edge.id === 'far-a')).toMatchObject({ source: 'a', target: 'far-out', label: 'Audits' });
    expect(file.edges.find((edge) => edge.id === 'far-b')).toMatchObject({ source: 'far-in', target: 'z' });
  });

  it('cuts a long relationship id so the ids and link it makes are ones an op takes', () => {
    const id = `r${'x'.repeat(63)}`;
    const [advice] = junctionAdvice({ relationships: [{ id, from: 'a', to: 'z' }], flows: [] } as unknown as Parameters<typeof junctionAdvice>[0], { detours: [id], crossed: [] });
    const ops = JSON.parse(advice!.slice(advice!.indexOf('[{"op"'), advice!.lastIndexOf(']') + 1)) as { op: string; nodes?: { id: string; link: string }[]; relationships?: { id: string }[] }[];
    const add = ops.find((op) => op.op === 'add')!;
    for (const made of [...add.nodes!, ...add.relationships!]) expect(made.id).toMatch(NEW_ID);
    for (const node of add.nodes!) expect(node.link.length).toBeLessThanOrEqual(AGENT_LIMITS.linkLength);
    // The length the advice cuts to is the one the app reads.
    expect(ID_AND_LINK_LENGTH).toBe(AGENT_LIMITS.linkLength);
    expect(NEW_ID.test(`a${'b'.repeat(ID_AND_LINK_LENGTH - 1)}`) && !NEW_ID.test(`a${'b'.repeat(ID_AND_LINK_LENGTH)}`)).toBe(true);
    // The same id gives the same cut, and another long id with the same start another one.
    expect(junctionAdvice({ relationships: [{ id, from: 'a', to: 'z' }], flows: [] } as unknown as Parameters<typeof junctionAdvice>[0], { detours: [id], crossed: [] })[0]).toBe(advice);
    const other = `${id.slice(0, -1)}y`;
    expect(junctionAdvice({ relationships: [{ id: other, from: 'a', to: 'z' }], flows: [] } as unknown as Parameters<typeof junctionAdvice>[0], { detours: [other], crossed: [] })[0]).not.toBe(advice);
  });

  it('offers it for one that cuts across several others, and never for a step of a flow', () => {
    expect(junctionAdvice(room, { detours: [], crossed: [['near', 'x'], ['near', 'y'], ['z', 'near']] })[0]).toContain('"near"');
    expect(junctionAdvice(room, { detours: [], crossed: [['near', 'x'], ['near', 'y']] })).toEqual([]);
    expect(junctionAdvice(room, { detours: ['step'], crossed: [] })).toEqual([]);
  });
});

describe('what a refused update is told to do', () => {
  it('tells a request that arranged what its arrange held fixed, never to add one', () => {
    // A real agent sent {op:"arrange", primaryFlow:"f1"}, was refused and told to "add {op:"arrange"}".
    const asked = arrangeAsked([{ op: 'add', nodes: [] }, { op: 'arrange', primaryFlow: 'f1' }]);
    expect(asked).toEqual({ primaryFlow: 'f1', scoped: false });
    const hint = constrainedHint(undefined, asked);
    expect(hint).not.toContain('add {op:"arrange"}');
    expect(hint).toContain('without primaryFlow "f1"');
    expect(hint).toContain('details.suggestedOp');
    expect(constrainedHint(undefined, arrangeAsked([{ op: 'arrange', direction: 'down', scope: { ids: ['a'] } }]))).toContain('without direction "down" or its scope');
    expect(constrainedHint(undefined, arrangeAsked([{ op: 'arrange' }]))).toContain('spacing "spacious"');
  });

  it('names the op it suggests, and never tells a request to drop a scope the suggestion keeps', () => {
    const suggestedOp = { op: 'arrange', scope: { group: 'orders' } };
    const hint = constrainedHint(undefined, { primaryFlow: 'f1', scoped: true, suggestedOp });
    expect(hint).toContain('without primaryFlow "f1"');
    expect(hint).not.toContain('its scope');
    expect(hint).toContain(JSON.stringify(suggestedOp));
    expect(constrainedHint(undefined, { scoped: true, suggestedOp: { op: 'arrange' } })).toContain('without its scope');
  });

  it('keeps the old advice for a request without an arrange, and the other view’s for one elsewhere', () => {
    expect(arrangeAsked([{ op: 'add' }])).toBeUndefined();
    expect(arrangeAsked(undefined)).toBeUndefined();
    expect(constrainedHint(undefined, undefined)).toContain('add {op:"arrange"}');
    expect(constrainedHint('Fix it inside orders.', { scoped: false })).toBe("Nothing changed. Fix it inside orders. Don't create a replacement diagram.");
  });
});

describe('recoveryFor', () => {
  const overlap = (ids: [string, string], view?: string[]): QualityIssue => ({ kind: 'overlap', ids, message: `${ids[0]} and ${ids[1]} overlap.`, extent: 10, ...(view ? { view } : {}) });

  it('tells a problem in the top view from one in the view an update inside another changes', () => {
    // An update inside "orders": its own problem has no view, one it made in the top view has `view: []`.
    const asked: (readonly string[])[] = [];
    const recovery = recoveryFor(
      [overlap(['a', 'b']), overlap(['x', 'y'], [])],
      () => undefined,
      (_found, at) => {
        asked.push(at);
        return { op: 'arrange' };
      },
      ['orders'],
    );
    expect(asked).toEqual([['orders'], []]);
    const arranges = recovery.filter((r) => r.action === 'arrange');
    expect(arranges).toHaveLength(2);
    expect(arranges[0]).not.toHaveProperty('view');
    expect(arranges[0]!.targets).toEqual(['a', 'b']);
    expect(arranges[1]).toMatchObject({ view: [], targets: ['x', 'y'] });
  });

  it('says nothing of a view for a create, where the request is the top view', () => {
    const [arrange] = recoveryFor([overlap(['a', 'b'])], () => undefined, () => ({ op: 'arrange' }));
    expect(arrange).not.toHaveProperty('view');
  });
});
