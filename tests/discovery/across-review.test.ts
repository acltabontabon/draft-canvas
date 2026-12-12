// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compose } from '../../src/agent/compile';
import { applyUpdate } from '../../src/agent/patch';
import { applyChanges } from '../../src/collab/apply';
import type { Change } from '../../src/collab/changes';
import { sanitizeChanges } from '../../src/collab/sanitize';
import { candidatesAcross, candidateWords, hostRefusal, keyWords, type Candidate } from '../../src/discovery/across';
import { discover, memoryReader, PROVIDERS, type Snapshot } from '../../src/discovery';
import { reconnectEdge, reverseEdge, updateEdge } from '../../src/document/operations';
import { withSources } from '../../src/document/sources';
import type { DraftDocument, SourceEvidence } from '../../src/document/types';
import { normalizeDocument, parseDocument } from '../../src/document/validate';
import { deserializeDocument, serializeDocument } from '../../src/export/project';
import { ticking } from './support';

/**
 * What a review of reading across sources found, each held as a case: a key counted as pointing at
 * one thing when a third source also stated it and was not read to its end; hosts that mean a
 * different machine everywhere; one repository connected twice; brokers that were not the same;
 * a join that outlived what it joined. The rule each case holds to: when the app cannot be sure,
 * it offers nothing, and says why once.
 */

const ROOT = join(import.meta.dirname, '..', 'fixtures', 'sources', 'across');
function repository(name: string, changes: Record<string, string | null> = {}): Record<string, string> {
  const root = join(ROOT, name);
  const files: Record<string, string> = {};
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) if (entry.isFile()) files[relative(root, join(entry.parentPath, entry.name)).split(sep).join('/')] = readFileSync(join(entry.parentPath, entry.name), 'utf8');
  for (const [path, text] of Object.entries(changes)) {
    if (text === null) delete files[path];
    else files[path] = text;
  }
  return files;
}
const read = (name: string, files: Record<string, string> = repository(name), id = `src_${name}`, extra: { revision?: { commit?: string } } = {}): Promise<Snapshot> => discover(memoryReader(files), { source: { id, name }, providers: PROVIDERS, now: ticking(), ...extra });
const said = (candidates: readonly Candidate[]): string[] => candidates.map((candidate) => `${candidateWords(candidate)} | ${keyWords(candidate.key)} | ${candidate.from.source} -> ${candidate.to.source}`).sort();

/** An application of code, named by its configuration, with what else it holds. */
const application = (name: string, config: string, more: Record<string, string> = {}): Record<string, string> => ({
  'settings.gradle.kts': `rootProject.name = "${name}"`,
  'src/main/resources/application.properties': `spring.application.name=${name}\n${config}`,
  [`src/main/java/com/${name.replaceAll('-', '')}/App.java`]: `package com.${name.replaceAll('-', '')};\nimport org.springframework.boot.autoconfigure.SpringBootApplication;\n@SpringBootApplication\npublic class App {}\n`,
  ...more,
});
const openapi = (title: string, servers: string, paths = 'paths: {}\n') => `openapi: 3.0.3\ninfo:\n  title: ${title}\n${servers}${paths}`;
const ONE_SERVER = 'servers:\n  - url: http://payments.internal:8080\n';

describe('one thing on the other side: a third that states the key and is not settled makes it no key', () => {
  it('a gateway specification with a path it did not follow', async () => {
    const gateway = application('gateway', '', { 'openapi.yaml': openapi('gateway', ONE_SERVER, 'paths:\n  /payments:\n    $ref: ./payments.yaml\n') });
    const snapshots = [await read('orders'), await read('gateway', gateway)];
    expect(snapshots[1]!.units.find((unit) => unit.provider === 'openapi')?.state).toBe('unresolved');
    // Alone, it lists the host and was not read to its end.
    expect(candidatesAcross(snapshots)).toMatchObject({ candidates: [], notes: ['payments.internal:8080 is listed by a specification that was not read to its end, so nothing is offered for it.'] });
    // Beside the payments document, which was: two list it, and that is said.
    expect(candidatesAcross([...snapshots, await read('payments')])).toMatchObject({ candidates: [], notes: ['payments.internal:8080 is listed by 2 specifications, so it does not say which one is which.'] });
  });

  it('a specification whose servers were not all read: five, an alias, a variable, or none at all', async () => {
    const five = openapi('gateway', `servers:\n${['a', 'b', 'c', 'd', 'payments'].map((name) => `  - url: http://${name}.internal:8080\n`).join('')}`);
    const alias = 'x-servers: &s\n  - url: http://payments.internal:8080\nopenapi: 3.0.3\ninfo: {title: gateway}\nservers: *s\npaths: {}\n';
    const variable = openapi('gateway', 'servers:\n  - url: http://{region}.payments.internal:8080\n');
    const none = openapi('gateway', '');
    for (const text of [five, alias, variable, none]) {
      const gateway = await read('gateway', application('gateway', '', { 'openapi.yaml': text }));
      const reading = candidatesAcross([await read('orders'), await read('payments'), gateway]);
      expect(reading.candidates, text).toEqual([]);
      expect(reading.notes, text).toEqual(['The servers of gateway in gateway are not all known, so payments.internal:8080 is not matched.']);
    }
  });

  it('an application named only under a profile, or by a setting with a default', async () => {
    const inventory = await read('stock', application('stock', '').valueOf() as Record<string, string>);
    const named = { ...application('stock', ''), 'src/main/resources/application.properties': 'spring.application.name=inventory\n' };
    const stock = await read('stock', named);
    expect(said(candidatesAcross([await read('orders'), stock]).candidates)).toEqual(['orders-api calls inventory | same service name inventory | src_orders -> src_stock']);
    expect(inventory.facts.some((fact) => fact.kind === 'application')).toBe(true);
    for (const config of ['spring.application.name=${APP_NAME:inventory}\n', 'spring.application.name=warehouse\n---\nspring.config.activate.on-profile=prod\nspring.application.name=inventory\n']) {
      const other = await read('warehouse', { ...application('warehouse', ''), 'src/main/resources/application.properties': config });
      const reading = candidatesAcross([await read('orders'), stock, other]);
      expect(reading.candidates, config).toEqual([]);
      expect(reading.notes, config).toEqual(['An application in warehouse is named by a setting the files do not settle, so inventory is not matched.']);
    }
  });

  it('a listed source not read yet, or read only in part', async () => {
    const [orders, payments] = [await read('orders'), await read('payments')];
    const listed = [{ id: 'src_orders', name: 'orders' }, { id: 'src_payments', name: 'payments' }];
    expect(candidatesAcross([orders, payments], { listed })).toMatchObject({ candidates: [{ kind: 'calls' }] });
    expect(candidatesAcross([orders, payments], { listed: [...listed, { id: 'src_gateway', name: 'shop-gateway' }] })).toMatchObject({ candidates: [], notes: ['shop-gateway has not been read, so nothing is offered yet.'] });
    const cut: Snapshot = { ...payments, units: payments.units.map((unit, index) => (index === 0 ? { ...unit, state: 'budget' as const } : unit)) };
    expect(candidatesAcross([orders, cut], { listed })).toMatchObject({ candidates: [], notes: ['payments was read only in part, so nothing is offered yet.'] });
    const incomplete: Snapshot = { ...payments, listing: { ...payments.listing, complete: false } };
    expect(candidatesAcross([orders, incomplete], { listed })).toMatchObject({ candidates: [], notes: ['payments was read only in part, so nothing is offered yet.'] });
  });
});

describe('a host is a key only when it names one machine whoever reads it', () => {
  it('refuses this machine in every spelling, private addresses, local and cluster names, and names kept for examples', () => {
    const refused = ['127.1', '0177.0.0.1', '2130706433', '0x7f.1', '127.0.0.1', '0.0.0.0', 'localhost.localdomain', 'api.localhost', '10.0.0.5', '172.17.0.1', '192.168.1.10', '169.254.169.254', '100.64.0.1', 'printer.local', 'router.home.arpa', 'host.docker.internal', 'kubernetes.docker.internal', 'payments.default.svc', 'payments.default.svc.cluster.local', 'api.cluster.local', 'api.example.com', 'example.net', 'pay.example.org', 'shop.example', 'api.test', 'api.invalid', '127.0.0.1.nip.io', 'app.10.0.0.1.sslip.io', 'localtest.me', 'kafka'];
    for (const host of refused) expect(hostRefusal(host), host).not.toBeNull();
    for (const host of ['payments.internal', 'pay.shop.co', '8.8.8.8', 'xn--bcher-kva.shop.co', 'kafka-1.internal']) expect(hostRefusal(host), host).toBeNull();
  });

  it('says once that a host was not used, and why', async () => {
    const client = repository('orders', { 'src/main/resources/application.yml': 'spring:\n  application:\n    name: orders-api\npayments:\n  base-url: http://10.0.0.5:8080\n' });
    const reading = candidatesAcross([await read('orders', client), await read('payments', repository('payments', { 'openapi.yaml': openapi('payments-service', 'servers:\n  - url: http://10.0.0.5:8080\n') }))]);
    expect(reading.candidates).toEqual([]);
    expect(reading.notes).toEqual(['10.0.0.5 is not used to match: it is a private address, another machine in every network.']);
  });

  it('compares an address with the port its scheme implies, and one with no scheme and no port with none', async () => {
    const implied = repository('orders', { 'src/main/resources/application.yml': 'spring:\n  application:\n    name: orders-api\npayments:\n  base-url: https://pay.shop.co\n' });
    const listed = repository('payments', { 'openapi.yaml': openapi('payments-service', 'servers:\n  - url: https://pay.shop.co:443\n') });
    expect(said(candidatesAcross([await read('orders', implied), await read('payments', listed)]).candidates)).toEqual(['orders-api calls payments-service | same host pay.shop.co:443 | src_orders -> src_payments']);
    const bare = repository('orders', { 'src/main/resources/application.yml': 'spring:\n  application:\n    name: orders-api\npayments:\n  base-url: pay.shop.co\n' });
    const reading = candidatesAcross([await read('orders', bare), await read('payments', listed)]);
    expect(reading.candidates).toEqual([]);
    expect(reading.notes).toEqual(['pay.shop.co is written without a port or a scheme, so it is not compared.']);
  });
});

describe('a specification is where something is served only beside an application of code', () => {
  it('a repository of specifications with a build file of its own still only describes', async () => {
    const specs = await read('specs', { 'package.json': '{ "name": "specs", "scripts": { "lint": "spectral lint" } }', 'openapi.yaml': openapi('payments', ONE_SERVER) });
    expect(said(candidatesAcross([await read('orders'), specs]).candidates)).toEqual([]);
    expect(said(candidatesAcross([specs, await read('payments')]).candidates)).toEqual(['The payments specification describes payments-service | same server host payments.internal:8080 | src_specs -> src_payments']);
  });

  it('the end is the one application of code beside the document, citing the document; with several, the document itself, said to be', async () => {
    const calls = candidatesAcross([await read('orders'), await read('payments')]).candidates[0]!;
    const payments = await read('payments');
    const spring = payments.facts.find((fact) => fact.kind === 'application' && fact.by === 'spring')!;
    const document = payments.facts.find((fact) => fact.kind === 'application' && fact.by === 'openapi')!;
    expect(calls).toMatchObject({ to: { fact: spring.id, name: 'payments-service' }, cites: { to: document.id } });
    expect(calls.to.specification).toBeUndefined();
    const mono = { ...repository('payments'), 'refunds/settings.gradle.kts': 'rootProject.name = "refunds"', 'refunds/src/main/resources/application.properties': 'spring.application.name=refunds\n', 'refunds/src/main/java/com/refunds/App.java': 'package com.refunds;\nimport org.springframework.boot.autoconfigure.SpringBootApplication;\n@SpringBootApplication\npublic class App {}\n', 'settings.gradle.kts': 'rootProject.name = "payments"\ninclude(":refunds")\n' };
    const both = candidatesAcross([await read('orders'), await read('payments', mono)]).candidates[0]!;
    expect(both.to).toMatchObject({ fact: document.id, specification: true });
    expect(candidateWords(both)).toBe('orders-api calls what the payments-service specification describes');
  });
});

describe('one repository connected twice', () => {
  it('is never paired with itself, and is said to be read from the same files', async () => {
    const [orders, copy, payments] = [await read('orders'), await read('orders-copy', repository('orders'), 'src_orders-copy'), await read('payments')];
    const reading = candidatesAcross([orders, copy, payments]);
    expect(reading.notes).toEqual(['orders and orders-copy were read from the same files.']);
    // Nothing between the two; each is still what it is to a third.
    for (const candidate of reading.candidates) expect([candidate.from.source, candidate.to.source].sort()).not.toEqual(['src_orders', 'src_orders-copy']);
    // A sender and a receiver that are one application are never two ends, whatever sources they came through.
    const both = repository('orders', { 'src/main/java/com/shop/orders/events/Listen.java': 'package com.shop.orders.events;\nimport org.springframework.kafka.annotation.KafkaListener;\nimport org.springframework.stereotype.Component;\n@Component\npublic class Listen {\n  @KafkaListener(topics = "orders.created.v1") void on(String id) {}\n}\n' });
    const one = await read('orders', both, 'src_orders', { revision: { commit: 'a'.repeat(40) } });
    const two = await read('orders-copy', { ...both, 'README.md': 'a copy' }, 'src_orders-copy');
    expect(candidatesAcross([one, two]).candidates).toEqual([]);
    // Read at the same commit and scope, keyed or not: the same files.
    const keyed = await discover(memoryReader(both), { source: { id: 'src_orders-copy', name: 'orders-copy' }, providers: PROVIDERS, key: 'k'.repeat(32), revision: { commit: 'a'.repeat(40) } });
    expect(candidatesAcross([one, keyed]).notes).toEqual(['orders and orders-copy were read from the same files.']);
  });
});

describe('what makes two sources set against the same brokers', () => {
  const sender = (config: string, call = 'rabbit.convertAndSend("orders.q", id);') =>
    application('sender', `spring.rabbitmq.host=rabbit.shop.co\n${config}`, { 'src/main/java/com/sender/Send.java': `package com.sender;\nimport org.springframework.amqp.rabbit.core.RabbitTemplate;\nimport org.springframework.stereotype.Component;\n@Component\npublic class Send {\n  private final RabbitTemplate rabbit;\n  public Send(RabbitTemplate rabbit) { this.rabbit = rabbit; }\n  public void send(String id) { ${call} }\n}\n` });
  const receiver = (config: string) =>
    application('receiver', `spring.rabbitmq.host=rabbit.shop.co\n${config}`, { 'src/main/java/com/receiver/Take.java': 'package com.receiver;\nimport org.springframework.amqp.rabbit.annotation.RabbitListener;\nimport org.springframework.stereotype.Component;\n@Component\npublic class Take {\n  @RabbitListener(queues = "orders.q") void on(String id) {}\n}\n' });
  const offered = async (one: Record<string, string>, other: Record<string, string>) => said(candidatesAcross([await read('sender', one), await read('receiver', other)]).candidates);

  it('RabbitMQ: the same host and the same virtual host, settled', async () => {
    expect(await offered(sender(''), receiver(''))).toEqual(['sender publishes orders.q, receiver consumes it | same queue on rabbit.shop.co | src_sender -> src_receiver']);
    expect(await offered(sender('spring.rabbitmq.virtual-host=orders\n'), receiver('spring.rabbitmq.virtual-host=orders\n'))).toHaveLength(1);
    // Another virtual host is other queues on the same machine.
    expect(await offered(sender('spring.rabbitmq.virtual-host=orders\n'), receiver(''))).toEqual([]);
    // Unset with configuration imported from elsewhere: which one is not known.
    expect(await offered(sender('spring.config.import=optional:configserver:\n'), receiver(''))).toEqual([]);
    // One name and a message through a template given an exchange: a routing key, not that queue.
    expect(await offered(sender('spring.rabbitmq.template.exchange=orders\n'), receiver(''))).toEqual([]);
  });

  it('Kafka: a role set against brokers of its own is not settled by the global ones', async () => {
    const kafka = (role: string) => repository('notifications', { 'src/main/resources/application.properties': `spring.application.name=notifications\nspring.kafka.bootstrap-servers=kafka-2.internal:9092,kafka-1.internal:9092\n${role}` });
    expect(said(candidatesAcross([await read('orders'), await read('notifications', kafka(''))]).candidates)).toHaveLength(1);
    // The same hosts again for its consumer: still the same brokers.
    expect(said(candidatesAcross([await read('orders'), await read('notifications', kafka('spring.kafka.consumer.bootstrap-servers=kafka-1.internal:9092,kafka-2.internal:9092\n'))]).candidates)).toHaveLength(1);
    for (const role of ['spring.kafka.consumer.bootstrap-servers=kafka-eu.internal:9092\n', 'spring.kafka.streams.bootstrap-servers=kafka-eu.internal:9092\n', 'spring.cloud.stream.kafka.binder.brokers=kafka-eu.internal:9092\n', 'spring.kafka.consumer.bootstrap-servers=${CONSUMER_BROKERS}\n']) {
      expect(said(candidatesAcross([await read('orders'), await read('notifications', kafka(role))]).candidates), role).toEqual([]);
    }
  });

  it('Feign: a name is asked for only when no address is set for it under its name, its contextId or default', async () => {
    const stock = await read('stock', { ...application('stock', ''), 'src/main/resources/application.properties': 'spring.application.name=inventory\n' });
    const orders = (config: string, annotation = '@FeignClient(name = "inventory")') =>
      read('orders', repository('orders', {
        'src/main/resources/application.properties': config,
        'src/main/java/com/shop/orders/inventory/InventoryClient.java': repository('orders')['src/main/java/com/shop/orders/inventory/InventoryClient.java']!.replace('@FeignClient(name = "inventory")', annotation),
      }));
    expect(said(candidatesAcross([await orders(''), stock]).candidates)).toEqual(['orders-api calls inventory | same service name inventory | src_orders -> src_stock']);
    for (const [config, annotation] of [
      ['spring.cloud.openfeign.client.config.inventory.url: http://inventory.shop.co\n', undefined],
      ['spring.cloud.openfeign.client.config.stock-client.url: http://inventory.shop.co\n', '@FeignClient(name = "inventory", contextId = "stock-client")'],
      ['spring.cloud.openfeign.client.config.default.url: http://inventory.shop.co\n', undefined],
      ['feign.client.config.default.url: http://inventory.shop.co\n', undefined],
      ['', '@FeignClient(name = "inventory", contextId = "${STOCK_CONTEXT}")'],
    ] as const) {
      expect(said(candidatesAcross([await orders(config.replace(': ', '='), annotation), stock]).candidates), config || annotation).toEqual([]);
    }
  });
});

describe('a join holds only while it is true', () => {
  const evidence: SourceEvidence[] = [
    { path: 'A.java', basis: 'observed', source: 'srcA', via: 'spring/2' },
    { path: 'openapi.yaml', basis: 'observed', source: 'srcB', via: 'openapi/1' },
  ];
  const raw = (sources = [{ id: 'srcA', name: 'orders' }, { id: 'srcB', name: 'payments' }]) => ({
    format: 'draft-canvas',
    version: 38,
    metadata: { id: 'd1', title: 't', createdAt: 0, updatedAt: 0 },
    sources,
    nodes: ['a', 'b', 'c'].map((id, index) => ({ id, type: 'service', x: index * 300, y: 0, width: 160, height: 80, z: 0, text: id })),
    edges: [{ id: 'e1', source: 'a', target: 'b', semantic: 'calls', confirmed: true, evidence }],
    flows: [], openPoints: [], viewport: { x: 0, y: 0, zoom: 1 }, settings: {},
  });
  const loaded = (value: unknown = raw()): DraftDocument => {
    const result = normalizeDocument(value);
    if (!result.ok) throw new Error(result.error);
    return result.document;
  };
  const joined = (file: DraftDocument) => file.edges.find((edge) => edge.id === 'e1')?.confirmed;
  const reloaded = (file: DraftDocument) => {
    const parsed = parseDocument(serializeDocument(file));
    if (!parsed.ok) throw new Error(parsed.error);
    return parsed.document;
  };

  it('is kept on load only on references of two sources the file lists', () => {
    expect(joined(loaded())).toBe(true);
    expect(joined(loaded(raw([{ id: 'srcA', name: 'orders' }])))).toBeUndefined();
    expect(joined(loaded(raw([])))).toBeUndefined();
  });

  it('goes when an agent changes its references or its ends, and an agent can never set it', () => {
    const file = loaded();
    for (const set of [{ evidence: null }, { evidence: [evidence[0]] }, { to: 'c' }, { from: 'c' }]) {
      const next = applyUpdate(file, [], [{ op: 'update', id: 'e1', set }], undefined).file;
      expect(joined(next), JSON.stringify(set)).toBeUndefined();
      expect(joined(reloaded(next))).toBeUndefined();
    }
    // A label is not what it joins.
    expect(joined(applyUpdate(file, [], [{ op: 'update', id: 'e1', set: { label: 'charges' } }], undefined).file)).toBe(true);
    expect(() => applyUpdate(file, [], [{ op: 'add', relationships: [{ id: 'e2', from: 'a', to: 'c', confirmed: true }] }], undefined)).toThrow();
  });

  it('goes when the person re-points it, turns it round, or changes its references', () => {
    const file = loaded();
    expect(joined(reconnectEdge(file, 'e1', 'target', 'c', undefined))).toBeUndefined();
    expect(joined(reverseEdge(file, 'e1'))).toBeUndefined();
    expect(joined(updateEdge(file, 'e1', { evidence: [evidence[1]!] }))).toBeUndefined();
    expect(joined(updateEdge(file, 'e1', { label: 'charges' }))).toBe(true);
  });

  it('goes with a source taken off the list, and stays gone after a reload', () => {
    const removed = withSources(loaded(), [{ id: 'srcA', name: 'orders' }]);
    expect(joined(removed)).toBeUndefined();
    expect(joined(reloaded(removed))).toBeUndefined();
  });

  it('is the owner\'s in a session: a collaborator can neither make it nor keep it on something else', () => {
    const file = loaded();
    const plain = { ...file, edges: file.edges.map(({ confirmed: _confirmed, ...edge }) => edge) };
    const set = sanitizeChanges([{ kind: 'fields', target: 'edge', id: 'e1', set: { confirmed: true } }], plain);
    expect(set.ok && joined(applyChanges(plain, set.changes))).toBeFalsy();
    const unset = sanitizeChanges([{ kind: 'fields', target: 'edge', id: 'e1', set: {}, unset: ['confirmed'] }], file);
    expect(unset.ok && joined(applyChanges(file, unset.changes))).toBe(true);
    const label = sanitizeChanges([{ kind: 'fields', target: 'edge', id: 'e1', set: { label: 'charges' } }], file);
    expect(label.ok && joined(applyChanges(file, label.changes))).toBe(true);
    const moved = sanitizeChanges([{ kind: 'fields', target: 'edge', id: 'e1', set: { target: 'c' } }], file);
    expect(moved.ok && joined(applyChanges(file, moved.changes))).toBeFalsy();
    const whole = sanitizeChanges([{ kind: 'edge', id: 'e1', room: 'root', value: { ...file.edges[0]!, target: 'c' } } as Change], file);
    expect(whole.ok && joined(applyChanges(file, whole.changes))).toBeFalsy();
    // The owner's own: as they made it.
    const own = sanitizeChanges([{ kind: 'fields', target: 'edge', id: 'e1', set: { confirmed: true } }], plain, { own: true });
    expect(own.ok && joined(applyChanges(plain, own.changes))).toBe(true);
  });
});

describe('a diagram made for these cases', () => {
  it('is a plain diagram', () => {
    const parsed = deserializeDocument(compose({ title: 'x', nodes: [{ id: 'a', type: 'service', label: 'a' }] }, 'd_review').text);
    expect(parsed.ok).toBe(true);
  });
});
