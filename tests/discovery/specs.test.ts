// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { asyncapiProvider, discover, memoryReader, openapiProvider, parseSnapshot, snapshotText, type Fact, type Snapshot } from '../../src/discovery';
import { MAX_DATA_LENGTH } from '../../src/discovery/providers/data';
import { MAX_OPERATIONS } from '../../src/discovery/providers/openapi';
import { ASYNCAPI_READER, OPENAPI_READER } from '../../src/discovery/sentences';
import { runTwice } from './support';

/**
 * The two specification readers: an OpenAPI or Swagger document, and an AsyncAPI one, read as data
 * and followed nowhere. Each case is a small document and what the reader must make of it,
 * hostile and broken ones among them; then the work each takes, held to the length of the text.
 */

const both = [asyncapiProvider, openapiProvider];
// Read twice more through one frozen parse cache, once with tokens: a specification is never cached, and each case must give the same snapshot.
const read = (files: Record<string, string>): Promise<Snapshot> => runTwice(memoryReader(files), both);
/** Every fact as `reader kind "name" origin/resolution in=parent {attrs} why="…"`, sorted. */
const lines = (snapshot: Snapshot): string[] => {
  const byId = new Map(snapshot.facts.map((fact) => [fact.id, fact]));
  return snapshot.facts
    .map((fact: Fact) => `${fact.by} ${fact.kind} "${fact.name}" ${fact.origin}/${fact.resolution}${fact.within ? ` in=${byId.get(fact.within)?.name}` : ''}${fact.attrs ? ` ${JSON.stringify(fact.attrs)}` : ''}${fact.why ? ` why="${fact.why}"` : ''}`)
    .sort();
};
const units = (snapshot: Snapshot): string[] => snapshot.units.map((unit) => `${unit.provider} ${unit.path} ${unit.state}${unit.reason ? ` "${unit.reason}"` : ''}`).sort();
const links = (snapshot: Snapshot): string[] => {
  const byId = new Map(snapshot.facts.map((fact) => [fact.id, fact]));
  return snapshot.links.map((link) => `${byId.get(link.from)?.name} -${link.kind}-> ${typeof link.to === 'string' ? byId.get(link.to)?.name : `?${link.to.unresolved}`} ${link.resolution}`).sort();
};
const roundTrips = (snapshot: Snapshot): void => {
  expect(parseSnapshot(JSON.parse(snapshotText(snapshot)))).toMatchObject({ ok: true });
};

const OPENAPI = [
  'openapi: 3.0.3',
  'info:',
  '  title: payments-service',
  '  version: 1.0.0',
  'servers:',
  '  - url: https://payments.internal:8443/v1?debug=1#top',
  '  - url: http://payments.staging.internal',
  '  - url: /relative',
  'paths:',
  '  /payments/{orderId}:',
  '    post:',
  '      operationId: chargeOrder',
  '    get:',
  '      operationId: readCharge',
  '    parameters: []',
  '  /health:',
  '    get: {}',
  '  x-internal: true',
  '',
].join('\n');

describe('the OpenAPI reader', () => {
  it('reads one application a document, its server hosts and its operations, and nothing else', async () => {
    const snapshot = await read({ 'openapi.yaml': OPENAPI });
    expect(lines(snapshot)).toEqual([
      // A path on its own is served wherever the document is: not every host it is served at is said.
      'openapi application "payments-service" found/resolved {"host":"payments.internal","host2":"payments.staging.internal","port":8443,"port2":80,"servers":3}',
      'openapi entry-point "GET /health" found/resolved in=payments-service',
      'openapi entry-point "GET /payments/{orderId}" found/resolved in=payments-service {"operationId":"readCharge"}',
      'openapi entry-point "POST /payments/{orderId}" found/resolved in=payments-service {"operationId":"chargeOrder"}',
    ]);
    expect(units(snapshot)).toEqual(['openapi openapi.yaml scanned']);
    // Of an address only its host and its port: no scheme, path, query or fragment.
    expect(snapshotText(snapshot)).not.toMatch(/https?:|\/v1|debug|#top|relative/);
    // Where each was read: the title's line for the document, the method's for an operation.
    expect(snapshot.facts.find((fact) => fact.kind === 'application')!.refs).toEqual([{ path: 'openapi.yaml', line: 3, symbol: 'payments-service' }]);
    expect(snapshot.facts.find((fact) => fact.name === 'POST /payments/{orderId}')!.refs).toEqual([{ path: 'openapi.yaml', line: 11, symbol: 'chargeOrder' }]);
    roundTrips(snapshot);
  });

  it.each([
    ['a title with spaces is named with dashes, and says so', 'openapi: 3.1.0\ninfo:\n  title: Payments API\n', 'openapi application "Payments-API" inferred/resolved why="Named from its info.title, written with dashes for spaces."'],
    ['no title is named for its folder', 'openapi: 3.1.0\ninfo: {}\n', 'openapi application "payments" inferred/resolved why="Named for its folder; its info.title is not kept."'],
    ['a title that is a secret is not kept, and the folder names it', 'openapi: 3.1.0\ninfo:\n  title: "token=c2VjcmV0LXZhbHVlLW5vdC1rZXB0"\n', 'openapi application "payments" inferred/resolved why="Named for its folder; its info.title is not kept."'],
    ['a Swagger 2.0 host is its server', 'swagger: "2.0"\ninfo:\n  title: legacy\nhost: legacy-erp.internal:8080\nbasePath: /api\n', 'openapi application "legacy" found/resolved {"host":"legacy-erp.internal","port":8080,"servers":1,"serversComplete":true}'],
  ])('%s', async (_name, text, line) => {
    const snapshot = await read({ 'api/payments/openapi.yaml': text });
    expect(lines(snapshot)).toEqual([line]);
    expect(snapshotText(snapshot)).not.toMatch(/c2VjcmV0|token=/);
    roundTrips(snapshot);
  });

  it('keeps no credential an address carries, and no host with one', async () => {
    const snapshot = await read({ 'openapi.json': JSON.stringify({ openapi: '3.0.0', info: { title: 'payments' }, servers: [{ url: 'https://deploy:hunter2-secret@payments.internal/v1' }, { url: 'https://api.payments.internal?token=sk_live_0000000000000000' }] }) });
    const text = snapshotText(snapshot);
    expect(text).not.toMatch(/deploy|hunter2|sk_live|token/);
    // The one that signs in is refused whole, its host with it; the other keeps its host alone.
    expect(snapshot.facts.find((fact) => fact.kind === 'application')!.attrs).toEqual({ host: 'api.payments.internal', port: 443, servers: 2 });
    expect(units(snapshot)).toEqual(['openapi openapi.json unresolved "1 name was not kept."']);
    roundTrips(snapshot);
  });

  it('follows no $ref, and says what it points at as a key', async () => {
    const snapshot = await read({ 'openapi.yaml': 'openapi: 3.0.0\ninfo:\n  title: orders\npaths:\n  /orders:\n    $ref: ./paths/orders.yaml#/orders\n  /local:\n    $ref: "#/components/pathItems/local"\n' });
    expect(lines(snapshot)).toEqual([
      'openapi application "orders" found/resolved',
      'openapi entry-point "local" found/unresolved in=orders {"path":"/local"} why="Its operations are in local, another file; it was not followed."',
      'openapi entry-point "orders.yaml" found/unresolved in=orders {"path":"/orders"} why="Its operations are in orders.yaml, another file; it was not followed."',
    ]);
    expect(units(snapshot)).toEqual(['openapi openapi.yaml unresolved "A reference to another file was not followed."']);
    roundTrips(snapshot);
  });

  it('reads no host out of a server written with variables, and says so', async () => {
    const snapshot = await read({ 'openapi.yaml': 'openapi: 3.0.0\ninfo:\n  title: orders\nservers:\n  - url: https://{region}.orders.internal\n' });
    expect(lines(snapshot)).toEqual(['openapi application "orders" found/resolved {"servers":1}']);
    expect(units(snapshot)).toEqual(['openapi openapi.yaml unresolved "A server address is written with variables; it was not read as a host."']);
  });

  it.each([
    ['not YAML at all', '{ openapi: [3.0'],
    ['YAML that is not a specification', 'name: orders\nversion: 3\n'],
    ['a version it does not read', 'openapi: 4.0.0\ninfo:\n  title: x\n'],
    ['two documents in one file', 'openapi: 3.0.0\n---\nopenapi: 3.0.0\n'],
    ['the same key twice', 'openapi: 3.0.0\ninfo:\n  title: a\n  title: b\n'],
    ['a top that is a list', '- openapi: 3.0.0\n'],
    ['nothing', ''],
  ])('says %s was not read as a specification, and keeps nothing from it', async (_name, text) => {
    const snapshot = await read({ 'openapi.yaml': text });
    expect(snapshot.facts).toEqual([]);
    expect(units(snapshot)).toEqual(['openapi openapi.yaml unsupported "Not read as an OpenAPI or Swagger specification."']);
    roundTrips(snapshot);
  });

  it('expands no alias, and stops at the operations it reads in one document', async () => {
    const bomb = `openapi: 3.0.0\ninfo:\n  title: x\na: &a ["x","x","x","x","x","x","x","x","x"]\nb: &b [*a,*a,*a,*a,*a,*a,*a,*a,*a]\nc: &c [*b,*b,*b,*b,*b,*b,*b,*b,*b]\nd: &d [*c,*c,*c,*c,*c,*c,*c,*c,*c]\npaths:\n  /x: *d\n`;
    const aliased = await read({ 'openapi.yaml': bomb });
    expect(lines(aliased)).toEqual(['openapi application "x" found/resolved']);
    const many = `openapi: 3.0.0\ninfo:\n  title: x\npaths:\n${Array.from({ length: MAX_OPERATIONS + 10 }, (_unused, index) => `  /p${index}:\n    get: {}\n`).join('')}`;
    const capped = await read({ 'openapi.yaml': many });
    expect(capped.facts.filter((fact) => fact.kind === 'entry-point')).toHaveLength(MAX_OPERATIONS);
    expect(units(capped)).toEqual([`openapi openapi.yaml unresolved "Only the first ${MAX_OPERATIONS} operations were read."`]);
  });

  it('reads the files that are specifications, and none under a build, a dependency or a test', () => {
    const paths = ['openapi.yaml', 'swagger.json', 'api/swagger.yaml', 'docs/v2/swagger.yml', 'services/orders/openapi-v2.json', 'lib/swagger.yaml', 'node_modules/x/openapi.yaml', 'src/test/resources/openapi.yaml', 'tests/fixtures/openapi.yaml', 'build/openapi.yaml', 'openapi.txt'];
    expect(openapiProvider.select(paths)).toEqual(['openapi.yaml', 'swagger.json', 'api/swagger.yaml', 'docs/v2/swagger.yml', 'services/orders/openapi-v2.json']);
    expect(asyncapiProvider.select(['asyncapi.yaml', 'contracts/orders/asyncapi.json', 'service/asyncapi.yaml', 'test/asyncapi.yaml', 'asyncapi-old.yaml'])).toEqual(['asyncapi.yaml', 'contracts/orders/asyncapi.json']);
  });
});

const ASYNC_2 = [
  'asyncapi: 2.6.0',
  'info:',
  '  title: orders-api',
  'servers:',
  '  production:',
  '    url: kafka-1.internal:9092',
  '    protocol: kafka',
  'channels:',
  '  orders.created.v1:',
  '    subscribe:',
  '      operationId: orderCreated',
  '  orders.refunds:',
  '    publish:',
  '      operationId: refundRequested',
  '',
].join('\n');

const ASYNC_3 = [
  'asyncapi: 3.0.0',
  'info:',
  '  title: orders-api',
  'servers:',
  '  production:',
  '    host: kafka-1.internal:9092',
  '    protocol: kafka',
  'channels:',
  '  orderCreated:',
  '    address: orders.created.v1',
  '  refunds:',
  '    address: orders.refunds',
  '  byTenant:',
  '    address: orders.{tenant}',
  '  unknown:',
  '    address: null',
  'operations:',
  '  publishOrderCreated:',
  '    action: send',
  '    channel:',
  "      $ref: '#/channels/orderCreated'",
  '  onRefund:',
  '    action: receive',
  '    channel:',
  "      $ref: '#/channels/refunds'",
  '',
].join('\n');

describe('the AsyncAPI reader', () => {
  it('reads 2.x the way 2.x says it: subscribe is what the application sends, publish what it receives', async () => {
    const snapshot = await read({ 'asyncapi.yaml': ASYNC_2 });
    expect(lines(snapshot)).toEqual([
      'asyncapi application "orders-api" found/resolved {"asyncapi":2,"host":"kafka-1.internal","port":9092,"protocol":"kafka","servers":1}',
      'asyncapi channel "orders.created.v1" found/resolved in=orders-api',
      'asyncapi channel "orders.refunds" found/resolved in=orders-api',
      'asyncapi consumer "refundRequested" found/resolved in=orders-api why="Read as AsyncAPI 2, where publish means the application receives."',
      'asyncapi producer "orderCreated" found/resolved in=orders-api why="Read as AsyncAPI 2, where subscribe means the application sends."',
    ]);
    // Each operation, and the application itself: what an operation sends, its application sends.
    expect(links(snapshot)).toEqual([
      'orderCreated -publishes-> orders.created.v1 resolved',
      'orders-api -consumes-> orders.refunds resolved',
      'orders-api -publishes-> orders.created.v1 resolved',
      'refundRequested -consumes-> orders.refunds resolved',
    ]);
    expect(units(snapshot)).toEqual(['asyncapi asyncapi.yaml scanned']);
    roundTrips(snapshot);
  });

  it('reads 3.x by its actions, follows a pointer inside the document, and keeps a channel with no name by its key', async () => {
    const snapshot = await read({ 'asyncapi.yaml': ASYNC_3 });
    expect(lines(snapshot)).toEqual([
      'asyncapi application "orders-api" found/resolved {"asyncapi":3,"host":"kafka-1.internal","port":9092,"protocol":"kafka","servers":1}',
      'asyncapi channel "byTenant" found/unresolved in=orders-api',
      'asyncapi channel "orders.created.v1" found/resolved in=orders-api',
      'asyncapi channel "orders.refunds" found/resolved in=orders-api',
      'asyncapi channel "unknown" found/unresolved in=orders-api why="Its address is not given in the document, so the channel is not known by one."',
      'asyncapi consumer "onRefund" found/resolved in=orders-api why="Read as AsyncAPI 3: the operation receives."',
      'asyncapi producer "publishOrderCreated" found/resolved in=orders-api why="Read as AsyncAPI 3: the operation sends."',
    ]);
    expect(links(snapshot)).toEqual([
      'onRefund -consumes-> orders.refunds resolved',
      'orders-api -consumes-> orders.refunds resolved',
      'orders-api -publishes-> orders.created.v1 resolved',
      'publishOrderCreated -publishes-> orders.created.v1 resolved',
    ]);
    // The channel with a parameter in its address is not a name: one name not kept.
    expect(units(snapshot)).toEqual(['asyncapi asyncapi.yaml unresolved "1 name was not kept."']);
    roundTrips(snapshot);
  });

  it('follows no pointer into another file, and keeps no credential a server carries', async () => {
    const snapshot = await read({
      'asyncapi.yaml': "asyncapi: 3.0.0\ninfo:\n  title: billing\nservers:\n  main:\n    host: 'admin:hunter2@broker.internal:5672'\n    protocol: amqp\noperations:\n  onInvoice:\n    action: receive\n    channel:\n      $ref: './channels.yaml#/invoices'\n",
    });
    expect(snapshotText(snapshot)).not.toMatch(/admin|hunter2/);
    expect(lines(snapshot)).toEqual([
      'asyncapi application "billing" found/resolved {"asyncapi":3,"protocol":"amqp","servers":1}',
      'asyncapi consumer "onInvoice" found/unresolved in=billing why="Read as AsyncAPI 3: the operation receives."',
    ]);
    expect(links(snapshot)).toEqual(['billing -consumes-> ?channels.yaml unresolved', 'onInvoice -consumes-> ?channels.yaml unresolved']);
    expect(units(snapshot)).toEqual(['asyncapi asyncapi.yaml unresolved "A reference to another file was not followed."']);
    roundTrips(snapshot);
  });

  it.each([
    ['a version it does not read', 'asyncapi: 1.2.0\ninfo:\n  title: x\n'],
    ['a document of another kind', 'openapi: 3.0.0\ninfo:\n  title: x\n'],
    ['broken YAML', 'asyncapi: [3'],
  ])('says %s was not read', async (_name, text) => {
    const snapshot = await read({ 'asyncapi.yaml': text });
    expect(snapshot.facts).toEqual([]);
    expect(units(snapshot)).toEqual(['asyncapi asyncapi.yaml unsupported "Not read as an AsyncAPI specification."']);
  });

  it('says only what a specification says: never that anything answers or was sent', () => {
    for (const sentence of [...Object.values(OPENAPI_READER.sentences), ...Object.values(ASYNCAPI_READER.sentences)]) expect(sentence).not.toMatch(/\b(answers|responds|was sent|is called|running|runs|deployed|likely|probably)\b/i);
  });
});

describe('work in proportion to the text', () => {
  const hostile: [string, string, (n: number) => string][] = [
    ['many paths', 'openapi.yaml', (n) => `openapi: 3.0.0\ninfo:\n  title: x\npaths:\n${Array.from({ length: Math.floor(n / 24) }, (_unused, index) => `  /p${index}:\n    get: {}\n`).join('')}`],
    ['many servers', 'openapi.yaml', (n) => `openapi: 3.0.0\ninfo:\n  title: x\nservers:\n${'  - url: http://a.internal\n'.repeat(Math.floor(n / 27))}`],
    ['one long title', 'openapi.yaml', (n) => `openapi: 3.0.0\ninfo:\n  title: ${'a'.repeat(n)}\n`],
    ['a title of spaces', 'openapi.yaml', (n) => `openapi: 3.0.0\ninfo:\n  title: "${' x'.repeat(n / 2)}"\n`],
    ['one long line of JSON', 'openapi.json', (n) => JSON.stringify({ openapi: '3.0.0', info: { title: 'x' }, paths: Object.fromEntries(Array.from({ length: Math.floor(n / 20) }, (_unused, index) => [`/p${index}`, { get: {} }])) })],
    ['deep nesting', 'openapi.yaml', (n) => `openapi: 3.0.0\ninfo:\n  title: x\nx: ${'['.repeat(Math.min(n / 2, 20_000))}${']'.repeat(Math.min(n / 2, 20_000))}\n`],
    ['many channels', 'asyncapi.yaml', (n) => `asyncapi: 2.6.0\ninfo:\n  title: x\nchannels:\n${Array.from({ length: Math.floor(n / 40) }, (_unused, index) => `  c${index}:\n    subscribe: {}\n`).join('')}`],
    ['many operations', 'asyncapi.yaml', (n) => `asyncapi: 3.0.0\ninfo:\n  title: x\nchannels:\n  a:\n    address: a\noperations:\n${Array.from({ length: Math.floor(n / 70) }, (_unused, index) => `  o${index}:\n    action: send\n    channel:\n      $ref: '#/channels/a'\n`).join('')}`],
  ];
  const timeOf = async (path: string, text: string): Promise<number> => {
    const reader = { list: async () => ({ paths: [path], truncated: false }), read: async () => ({ status: 'ok' as const, text }) };
    const start = performance.now();
    const snapshot = await discover(reader, { source: { id: 'src_x', name: 'x' }, providers: both });
    parseSnapshot(JSON.parse(snapshotText(snapshot)));
    return performance.now() - start;
  };

  it.each(hostile)('%s', async (_name, path, make) => {
    const most = MAX_DATA_LENGTH - 64;
    await timeOf(path, make(1000));
    const once = Math.min(await timeOf(path, make(Math.floor(most / 4))), await timeOf(path, make(Math.floor(most / 4))));
    const twice = Math.min(await timeOf(path, make(Math.floor(most / 2))), await timeOf(path, make(Math.floor(most / 2))));
    // In proportion: doubled, about twice. With room for a busy machine; the square would be minutes.
    expect(twice).toBeLessThan(Math.max(400, once * 4));
    expect(await timeOf(path, make(most))).toBeLessThan(10_000);
    // Past what is parsed, nothing is: said, and at once.
    expect(await timeOf(path, make(2_000_000))).toBeLessThan(2000);
  }, 60_000);

  it('says a document past the length it parses was not read, and reads nothing into it', async () => {
    const long = `openapi: 3.0.0\ninfo:\n  title: x\n${'# padding\n'.repeat(60_000)}`;
    expect(long.length).toBeGreaterThan(MAX_DATA_LENGTH);
    const snapshot = await read({ 'openapi.yaml': long });
    expect(units(snapshot)).toEqual(['openapi openapi.yaml skipped "It is longer than a specification this reader reads."']);
    expect(snapshot.facts).toEqual([]);
  });
});

describe('which servers a document lists, and when that is all of them', () => {
  const doc = (servers: string) => `openapi: 3.0.3\ninfo:\n  title: gw\n${servers}paths: {}\n`;
  const attrs = async (text: string) => (await read({ 'openapi.yaml': text })).facts.find((fact) => fact.kind === 'application')!.attrs;

  it('says every host is known only when every server is read with its port', async () => {
    expect(await attrs(doc('servers:\n  - url: https://pay.shop.example.net\n'))).toEqual({ host: 'pay.shop.example.net', port: 443, servers: 1, serversComplete: true });
    // No servers is the server `/`: wherever the document is.
    expect(await attrs(doc(''))).toBeUndefined();
    // A Swagger host with one scheme is on that scheme's port; with none, the port is not known.
    expect((await read({ 'swagger.json': JSON.stringify({ swagger: '2.0', info: { title: 'p' }, host: 'pay.shop.example.net', schemes: ['https'] }) })).facts[0]!.attrs).toEqual({ host: 'pay.shop.example.net', port: 443, servers: 1, serversComplete: true });
    expect((await read({ 'swagger.json': JSON.stringify({ swagger: '2.0', info: { title: 'p' }, host: 'pay.shop.example.net' }) })).facts[0]!.attrs).toEqual({ host: 'pay.shop.example.net', servers: 1 });
  });

  it('says so when its servers are an alias, not a list, or more than it keeps', async () => {
    const alias = await read({ 'openapi.yaml': 'x-servers: &s\n  - url: http://payments.internal:8080\nopenapi: 3.0.3\ninfo: {title: gw}\nservers: *s\npaths: {}\n' });
    expect(units(alias)).toEqual(['openapi openapi.yaml unresolved "Its servers are not written as a list this reader reads."']);
    expect(alias.facts[0]!.attrs?.serversComplete).toBeUndefined();
    const five = await read({ 'openapi.yaml': doc(`servers:\n${[1, 2, 3, 4, 5].map((n) => `  - url: https://gw${n}.shop.example.net\n`).join('')}`) });
    expect(units(five)).toEqual(['openapi openapi.yaml unresolved "More servers are listed than this reader keeps; not all of them were read."']);
    expect(five.facts[0]!.attrs?.serversComplete).toBeUndefined();
    const many = await read({ 'openapi.yaml': doc(`servers:\n${'  - url: https://gw.shop.example.net\n'.repeat(70)}`) });
    expect(units(many)).toEqual(['openapi openapi.yaml unresolved "More servers are listed than this reader keeps; not all of them were read."']);
  });

  it('reads an AsyncAPI document as neither version when its shape says the other', async () => {
    const v3as2 = 'asyncapi: 2.6.0\ninfo: {title: orders}\nservers:\n  prod: {host: kafka-1.internal:9092, protocol: kafka}\nchannels:\n  orderCreated:\n    address: orders.created.v1\noperations:\n  sendIt: {action: send, channel: {$ref: "#/channels/orderCreated"}}\n';
    const v2as3 = 'asyncapi: 3.0.0\ninfo: {title: orders}\nchannels:\n  orders.created.v1:\n    subscribe: {operationId: x}\n';
    for (const text of [v3as2, v2as3]) {
      const snapshot = await read({ 'asyncapi.yaml': text });
      expect(snapshot.facts).toEqual([]);
      expect(units(snapshot)).toEqual(['asyncapi asyncapi.yaml unsupported "Its declared version and the way it is written do not agree; it was not read as either."']);
    }
  });
});
