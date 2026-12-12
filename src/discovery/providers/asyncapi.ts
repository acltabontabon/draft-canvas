/**
 * What an AsyncAPI (2.x or 3.x) document declares: the application it describes, its channels,
 * what it sends and receives on each, and the servers it names.
 *
 * Read as data (`data.ts`), and nothing in it is followed: a `$ref` into another file is not read,
 * and nothing is fetched. A document says what an application is meant to send and receive; it
 * never says that anything was sent.
 *
 * The two versions say the same thing two ways, and each operation says which it was read as. In
 * 3.x an operation's `action` is what the application does: `send` or `receive`. In 2.x the words
 * are the other way round, as the specification defines them: a channel's `publish` is what others
 * publish to the application, which it receives, and `subscribe` is what others subscribe to,
 * which it sends. So a 2.x `subscribe` is a `producer`, and a `publish` a `consumer`.
 *
 * A channel is named by its address through the channel sanitizer. A 3.x channel with no address,
 * or one with parameters in it (`orders.{id}`), is not known by a name: it is kept under its key in
 * the document, unresolved. A server's protocol and the first of its hosts are attributes of the
 * application; a host is read as a host and nothing more, and one written with variables is not.
 *
 * What an operation sends or receives, its application sends or receives: beside the link from
 * each operation there is one from the application to the channel, however many operations say it,
 * read at each of them. An operation is a detail nobody draws; without the application's own link
 * a document's application and its channels would be found with nothing between them.
 */

import { DISCOVERY_LIMITS } from '../contract';
import type { FoundFact, FoundLink, FoundUnit, Provider, ProviderContext, ProviderResult } from '../run';
import type { Kept } from '../sanitize';
import { ASYNCAPI_READER } from '../sentences';
import { entriesOf, MAX_DATA_LENGTH, parseData, textOf, valueAt, type DataDocument } from './data';
import { documentName, hostOf, MAX_SPEC_FILES, refKey, selectSpecs, STEPS_PER_UNIT } from './specs';

/** Channels read from one document. */
export const MAX_CHANNELS = 1_000;
/** Operations read from one document. */
const MAX_OPERATIONS = 2_000;
/** Servers looked at in one document. */
const MAX_SERVERS = 64;

const PLACED = /^asyncapi\.(?:ya?ml|json)$/;

export const asyncapiProvider: Provider = {
  id: ASYNCAPI_READER.id,
  version: ASYNCAPI_READER.version,
  reader: ASYNCAPI_READER,
  select: (paths) => selectSpecs(paths, null, PLACED),
  limit: MAX_SPEC_FILES,
  async discover(context: ProviderContext): Promise<ProviderResult> {
    const facts: FoundFact[] = [];
    const links: FoundLink[] = [];
    const units: FoundUnit[] = [];
    for (const path of context.files) {
      const read = await context.read(path);
      if (read.status === 'stopped') break;
      if (read.status !== 'ok') continue;
      const done = readDocument(context, path, read.text, facts, links);
      units.push(done.unit);
      if (!context.charge(Math.ceil(done.steps / STEPS_PER_UNIT))) break;
    }
    return { facts, links, units };
  },
};

/** What one application sends to and receives from, for the link from the application itself: by kind and channel. */
type Flows = Map<string, { kind: 'publishes' | 'consumes'; to: string | { unresolved: Kept }; refs: { path: string; line?: number }[] }>;

interface Tally {
  steps: number;
  unkept: number;
  notFollowed: boolean;
  variables: boolean;
  capped: boolean;
}

function readDocument(context: ProviderContext, path: string, text: string, facts: FoundFact[], links: FoundLink[]): { unit: FoundUnit; steps: number } {
  const { because, sanitize } = context;
  if (text.length > MAX_DATA_LENGTH) return { unit: { path, state: 'skipped', reason: because('tooLong') }, steps: 0 };
  const parsed = parseData(text);
  const version = textOf(valueAt(parsed?.root, 'asyncapi'));
  const major = version === undefined ? undefined : version.match(/^([23])\.[0-9]{1,3}(?:\.[0-9]{1,3})?$/)?.[1];
  if (!parsed || major === undefined) return { unit: { path, state: 'unsupported', reason: because('notSpecification') }, steps: 1 };
  const root = parsed.root;
  // The two versions are written differently. One that says it is one and is written as the other
  // is read as neither: which way its words go is the one thing a reader must not guess.
  if (!agrees(root, major === '2' ? '2' : '3')) return { unit: { path, state: 'unsupported', reason: because('versionShape') }, steps: 1 };
  const tally: Tally = { steps: 1, unkept: 0, notFollowed: false, variables: false, capped: false };

  const titleNode = valueAt(valueAt(root, 'info'), 'title');
  const named = documentName(context, path, textOf(titleNode));
  if (!named) return { unit: { path, state: 'unresolved', reason: because('oneUnkept') }, steps: tally.steps };
  const symbol = sanitize.symbol(named.name);
  const at = { path, line: parsed.line(titleNode) ?? parsed.line(root) ?? 1, ...(symbol ? { symbol } : {}) };

  // Its servers: the protocol and the host of each, the first of each kept as an attribute.
  const protocols: Kept[] = [];
  const hosts = new Map<string, { host: Kept; port?: number }>();
  let servers = 0;
  for (const server of entriesOf(valueAt(root, 'servers')).slice(0, MAX_SERVERS)) {
    tally.steps += 1;
    servers += 1;
    const written = textOf(valueAt(server.value, major === '2' ? 'url' : 'host'));
    const protocol = textOf(valueAt(server.value, 'protocol'));
    if (protocol !== undefined) {
      const word = sanitize.name(protocol.toLowerCase());
      if (word === null) tally.unkept += 1;
      else if (!protocols.includes(word)) protocols.push(word);
    }
    if (written === undefined) continue;
    if (written.includes('{')) {
      tally.variables = true;
      continue;
    }
    const host = hostOf(context, written);
    if (host === null) tally.unkept += 1;
    else hosts.set(`${host.host}:${host.port ?? ''}`, host);
  }
  const firstHost = [...hosts.values()].sort((a, b) => (a.host < b.host ? -1 : a.host > b.host ? 1 : (a.port ?? 0) - (b.port ?? 0)))[0];
  const firstProtocol = protocols.slice().sort()[0];
  const attrs: Record<string, Kept | number> = {
    asyncapi: Number(major),
    ...(firstProtocol ? { protocol: firstProtocol } : {}),
    ...(firstHost ? { host: firstHost.host, ...(firstHost.port === undefined ? {} : { port: firstHost.port }) } : {}),
    ...(servers > 0 ? { servers } : {}),
  };

  const key = `asyncapi:${path}`;
  const appId = context.factId('application', key);
  facts.push({ kind: 'application', key, name: named.name, origin: named.origin, refs: [at], attrs, ...(named.sentence ? { why: because(named.sentence) } : {}) });

  const flows: Flows = new Map();
  if (major === '2') readVersion2(context, parsed, path, appId, tally, facts, links, flows);
  else readVersion3(context, parsed, path, appId, tally, facts, links, flows);
  for (const flow of flows.values()) links.push({ kind: flow.kind, from: appId, to: flow.to, origin: 'found', refs: flow.refs });

  if (tally.capped) return { unit: { path, state: 'unresolved', reason: because('firstChannels', MAX_CHANNELS) }, steps: tally.steps };
  if (tally.notFollowed) return { unit: { path, state: 'unresolved', reason: because('notFollowed') }, steps: tally.steps };
  if (tally.variables) return { unit: { path, state: 'unresolved', reason: because('serverVariables') }, steps: tally.steps };
  if (tally.unkept > 0) return { unit: { path, state: 'unresolved', reason: tally.unkept === 1 ? because('oneUnkept') : because('someUnkept', tally.unkept) }, steps: tally.steps };
  return { unit: { path, state: 'scanned' }, steps: tally.steps };
}

/** A channel as a fact: named by its address, or under its key, unresolved, when it has none that is a name. */
function channelFact(context: ProviderContext, path: string, appId: string, id: string, address: string | undefined, line: number | undefined, tally: Tally, facts: FoundFact[]): string | null {
  const { because, sanitize } = context;
  const ref = { path, ...(line === undefined ? {} : { line }) };
  const name = address === undefined ? null : sanitize.channel(address);
  if (name !== null) {
    const key = `${path}#channel:${name}`;
    facts.push({ kind: 'channel', key, name, origin: 'found', within: appId, refs: [ref] });
    return context.factId('channel', key);
  }
  const open = sanitize.key(id);
  if (open === null) {
    tally.unkept += 1;
    return null;
  }
  // A channel whose address is not given, or not one that is a name, is not known by one.
  if (address !== undefined) tally.unkept += 1;
  const key = `${path}#channel:?${id}`;
  facts.push({ kind: 'channel', key, name: open, origin: 'found', resolution: 'unresolved', within: appId, refs: [ref], ...(address === undefined ? { why: because('addressUnknown') } : {}) });
  return context.factId('channel', key);
}

function operationFact(context: ProviderContext, path: string, appId: string, kind: 'producer' | 'consumer', name: Kept, key: string, line: number | undefined, sentence: string, to: string | { unresolved: Kept }, facts: FoundFact[], links: FoundLink[], flows: Flows): void {
  const ref = { path, ...(line === undefined ? {} : { line }) };
  const id = context.factId(kind, key);
  const does = kind === 'producer' ? 'publishes' : 'consumes';
  facts.push({ kind, key, name, origin: 'found', ...(typeof to === 'string' ? {} : { resolution: 'unresolved' as const }), within: appId, refs: [ref], why: context.because(sentence) });
  links.push({ kind: does, from: id, to, origin: 'found', refs: [ref] });
  // And its application does: said once for each channel, at every operation that says it.
  const flow = `${does}\u0000${typeof to === 'string' ? to : `?${to.unresolved}`}`;
  const held = flows.get(flow);
  if (held) {
    // As many places as a link may be read at; an operation past them still has its own link.
    if (held.refs.length < DISCOVERY_LIMITS.refs) held.refs.push(ref);
  } else flows.set(flow, { kind: does, to, refs: [ref] });
}

/** AsyncAPI 2: operations sit on their channel, and their words are the other way round. */
function readVersion2(context: ProviderContext, parsed: DataDocument, path: string, appId: string, tally: Tally, facts: FoundFact[], links: FoundLink[], flows: Flows): void {
  const { because, sanitize } = context;
  let channels = 0;
  for (const entry of entriesOf(valueAt(parsed.root, 'channels'))) {
    tally.steps += 1;
    if (channels >= MAX_CHANNELS) {
      tally.capped = true;
      return;
    }
    channels += 1;
    const line = parsed.line(entry.keyNode);
    const ref = textOf(valueAt(entry.value, '$ref'));
    if (ref !== undefined) {
      tally.notFollowed = true;
      const pointer = refKey(context, ref);
      if (pointer === null) tally.unkept += 1;
      else facts.push({ kind: 'channel', key: `${path}#channel:?${entry.key}`, name: pointer, origin: 'found', resolution: 'unresolved', within: appId, refs: [{ path, ...(line === undefined ? {} : { line }) }], why: because('elsewhere', pointer) });
      continue;
    }
    const channel = channelFact(context, path, appId, entry.key, entry.key, line, tally, facts);
    if (channel === null) continue;
    for (const operation of entriesOf(entry.value)) {
      tally.steps += 1;
      if (operation.key !== 'publish' && operation.key !== 'subscribe') continue;
      const kind = operation.key === 'subscribe' ? 'producer' : 'consumer';
      const rawId = textOf(valueAt(operation.value, 'operationId'));
      const name = (rawId === undefined ? null : sanitize.name(rawId)) ?? sanitize.name(entry.key);
      if (rawId !== undefined && sanitize.name(rawId) === null) tally.unkept += 1;
      if (name === null) {
        tally.unkept += 1;
        continue;
      }
      operationFact(context, path, appId, kind, name, `${path}#${operation.key}:${entry.key}`, parsed.line(operation.keyNode), kind === 'producer' ? 'sends2' : 'receives2', channel, facts, links, flows);
    }
  }
}

/** A JSON pointer's part as it is written: `~1` is `/`, `~0` is `~`. */
const unescaped = (part: string): string => part.replaceAll('~1', '/').replaceAll('~0', '~');

/** AsyncAPI 3: channels and operations apart, an operation naming its channel by a pointer. */
function readVersion3(context: ProviderContext, parsed: DataDocument, path: string, appId: string, tally: Tally, facts: FoundFact[], links: FoundLink[], flows: Flows): void {
  const { sanitize } = context;
  const byId = new Map<string, string>();
  let channels = 0;
  for (const entry of entriesOf(valueAt(parsed.root, 'channels'))) {
    tally.steps += 1;
    if (channels >= MAX_CHANNELS) {
      tally.capped = true;
      break;
    }
    channels += 1;
    const line = parsed.line(entry.keyNode);
    if (textOf(valueAt(entry.value, '$ref')) !== undefined) {
      tally.notFollowed = true;
      continue;
    }
    const address = textOf(valueAt(entry.value, 'address'));
    const channel = channelFact(context, path, appId, entry.key, address, line, tally, facts);
    if (channel !== null) byId.set(entry.key, channel);
  }
  let operations = 0;
  for (const entry of entriesOf(valueAt(parsed.root, 'operations'))) {
    tally.steps += 1;
    if (operations >= MAX_OPERATIONS) {
      tally.capped = true;
      return;
    }
    operations += 1;
    const action = textOf(valueAt(entry.value, 'action'));
    if (action !== 'send' && action !== 'receive') {
      tally.unkept += 1;
      continue;
    }
    const name = sanitize.name(entry.key);
    if (name === null) {
      tally.unkept += 1;
      continue;
    }
    const pointer = textOf(valueAt(valueAt(entry.value, 'channel'), '$ref'));
    let to: string | { unresolved: Kept } | null = null;
    if (pointer !== undefined && pointer.startsWith('#/channels/') && !pointer.slice('#/channels/'.length).includes('/')) to = byId.get(unescaped(pointer.slice('#/channels/'.length))) ?? null;
    else if (pointer !== undefined) {
      // Into another file: not followed, and kept as where it points.
      tally.notFollowed = true;
      const key = refKey(context, pointer);
      to = key === null ? null : { unresolved: key };
    }
    if (to === null) {
      tally.unkept += 1;
      continue;
    }
    const kind = action === 'send' ? 'producer' : 'consumer';
    operationFact(context, path, appId, kind, name, `${path}#operation:${entry.key}`, parsed.line(entry.keyNode), kind === 'producer' ? 'sends3' : 'receives3', to, facts, links, flows);
  }
}

/** Whether a document is written the way its declared version is: AsyncAPI 2 and 3 tell themselves apart by their shape. */
function agrees(root: unknown, major: '2' | '3'): boolean {
  const channels = entriesOf(valueAt(root, 'channels')).slice(0, MAX_CHANNELS);
  const servers = entriesOf(valueAt(root, 'servers')).slice(0, MAX_SERVERS);
  const has = (node: unknown, key: string): boolean => valueAt(node, key) !== undefined;
  if (major === '2') return !has(root, 'operations') && !channels.some((entry) => has(entry.value, 'address')) && !servers.some((entry) => has(entry.value, 'host') && !has(entry.value, 'url'));
  return !channels.some((entry) => has(entry.value, 'publish') || has(entry.value, 'subscribe')) && !servers.some((entry) => has(entry.value, 'url') && !has(entry.value, 'host'));
}
