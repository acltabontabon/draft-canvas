/**
 * What an OpenAPI (3.x) or Swagger (2.0) document declares: the API it describes, the hosts it
 * says it is served at, and its operations.
 *
 * The document is read as data (`data.ts`) and nothing in it is followed: a `$ref` is not read,
 * whether it points into this file or another one, and nothing is fetched. A specification says
 * what an API is meant to offer and where; it never says that anything answers there.
 *
 * One `application` fact for each document, named by its `info.title` (`specs.ts`'s
 * `documentName`). The hosts of its `servers` (a Swagger document's `host`) are attributes of it,
 * read through `sanitizeUrlHost`: no scheme, user, path, query or fragment is kept, and an address
 * that says who to sign in as is refused whole, its host with it. An address written with server
 * variables is not read as a host, and the document says so. Each operation is an `entry-point`
 * within the application, named `METHOD /path` (`sanitizeEndpoint`), with its `operationId`.
 */

import type { FoundFact, FoundLink, FoundUnit, Provider, ProviderContext, ProviderResult } from '../run';
import type { Kept } from '../sanitize';
import { HTTP_METHODS } from '../sanitize';
import { OPENAPI_READER } from '../sentences';
import { entriesOf, isSeq, itemsOf, MAX_DATA_LENGTH, parseData, textOf, valueAt } from './data';
import { documentName, hostOf, MAX_SPEC_FILES, refKey, selectSpecs, STEPS_PER_UNIT } from './specs';

/** Operations read from one document. */
export const MAX_OPERATIONS = 2_000;
/** Server hosts kept on one document: `host`, `host2` … */
export const MAX_SERVER_HOSTS = 4;
/** Servers looked at in one document. */
const MAX_SERVERS = 64;

const ANYWHERE = /^openapi[A-Za-z0-9._-]{0,64}\.(?:ya?ml|json)$/;
const PLACED = /^(?:openapi|swagger)\.(?:ya?ml|json)$/;

const METHODS: ReadonlySet<string> = new Set(HTTP_METHODS.filter((method) => method !== 'ANY').map((method) => method.toLowerCase()));

export const openapiProvider: Provider = {
  id: OPENAPI_READER.id,
  version: OPENAPI_READER.version,
  reader: OPENAPI_READER,
  select: (paths) => selectSpecs(paths, ANYWHERE, PLACED),
  limit: MAX_SPEC_FILES,
  async discover(context: ProviderContext): Promise<ProviderResult> {
    const facts: FoundFact[] = [];
    const links: FoundLink[] = [];
    const units: FoundUnit[] = [];
    for (const path of context.files) {
      const read = await context.read(path);
      if (read.status === 'stopped') break;
      if (read.status !== 'ok') continue;
      const done = readDocument(context, path, read.text, facts);
      units.push(done.unit);
      if (!context.charge(Math.ceil(done.steps / STEPS_PER_UNIT))) break;
    }
    return { facts, links, units };
  },
};

/** What one document gave: its unit, and the steps of work its walk took. */
interface Read {
  unit: FoundUnit;
  steps: number;
}

function readDocument(context: ProviderContext, path: string, text: string, facts: FoundFact[]): Read {
  const { because, sanitize } = context;
  if (text.length > MAX_DATA_LENGTH) return { unit: { path, state: 'skipped', reason: because('tooLong') }, steps: 0 };
  const parsed = parseData(text);
  const root = parsed?.root;
  const openapi = textOf(valueAt(root, 'openapi'));
  const swagger = textOf(valueAt(root, 'swagger'));
  const v3 = openapi !== undefined && /^3\.[0-9]{1,3}(?:\.[0-9]{1,3})?$/.test(openapi);
  const v2 = !v3 && swagger !== undefined && /^2\.0(?:\.0)?$/.test(swagger);
  if (!parsed || (!v3 && !v2)) return { unit: { path, state: 'unsupported', reason: because('notSpecification') }, steps: 1 };

  let steps = 1;
  let unkept = 0;
  let variables = false;
  let notFollowed = false;
  const info = valueAt(root, 'info');
  const titleNode = valueAt(info, 'title');
  const named = documentName(context, path, textOf(titleNode));
  if (!named) return { unit: { path, state: 'unresolved', reason: because('oneUnkept') }, steps };
  const symbol = sanitize.symbol(named.name);
  const at = { path, line: parsed.line(titleNode) ?? parsed.line(root) ?? 1, ...(symbol ? { symbol } : {}) };

  // Where it says it is served: hosts and ports, each once, in the order of their hosts.
  const hosts = new Map<string, { host: Kept; port?: number }>();
  const keep = (host: { host: Kept; port?: number } | null): void => {
    if (host === null) unkept += 1;
    else hosts.set(`${host.host}:${host.port ?? ''}`, host);
  };
  let servers = 0;
  /** Every host it is served at is known, each with its port: what `serversComplete` says. */
  let complete = true;
  let serversCapped = false;
  let notList = false;
  if (v3) {
    const listed = valueAt(root, 'servers');
    // No servers is the one server `/`: wherever the document is, which is not a host it says.
    if (listed === undefined) complete = false;
    else if (!isSeq(listed)) {
      // An alias, a map, a word: not a list this reader reads, so which servers there are is not known.
      notList = true;
      complete = false;
    }
    const entries = itemsOf(listed);
    if (entries.length > MAX_SERVERS) serversCapped = true;
    for (const server of entries.slice(0, MAX_SERVERS)) {
      steps += 1;
      servers += 1;
      const url = textOf(valueAt(server, 'url'));
      if (url === undefined) {
        unkept += 1;
        complete = false;
        continue;
      }
      // `{region}.payments.internal`: a template, which says which host only once its variables are known.
      if (url.includes('{')) {
        variables = true;
        complete = false;
      } else if (url.includes('://')) {
        const host = sanitize.urlHost(url);
        keep(host);
        if (host === null || host.port === undefined) complete = false;
      } else {
        // A path on its own (`/v1`) is served wherever the document is: there is no host to say.
        complete = false;
      }
    }
  } else {
    const host = textOf(valueAt(root, 'host'));
    if (host === undefined) complete = false;
    else {
      servers = 1;
      if (host.includes('{')) {
        variables = true;
        complete = false;
      } else {
        const kept = hostOf(context, host);
        // A Swagger host without a port is on the port its one scheme implies; with no scheme or
        // several, the port is not known.
        const schemes = itemsOf(valueAt(root, 'schemes')).map(textOf).filter((scheme): scheme is string => scheme !== undefined);
        const implied = schemes.length === 1 && (schemes[0] === 'https' || schemes[0] === 'http') ? (schemes[0] === 'https' ? 443 : 80) : undefined;
        const withPort = kept && kept.port === undefined && implied !== undefined ? { ...kept, port: implied } : kept;
        keep(withPort);
        if (withPort === null || withPort.port === undefined) complete = false;
      }
    }
  }
  if (hosts.size > MAX_SERVER_HOSTS) serversCapped = true;
  if (serversCapped) complete = false;
  const kept = [...hosts.values()].sort((a, b) => (a.host < b.host ? -1 : a.host > b.host ? 1 : (a.port ?? 0) - (b.port ?? 0))).slice(0, MAX_SERVER_HOSTS);
  const attrs: Record<string, Kept | number | boolean> = {};
  kept.forEach((host, index) => {
    const suffix = index === 0 ? '' : String(index + 1);
    attrs[`host${suffix}`] = host.host;
    if (host.port !== undefined) attrs[`port${suffix}`] = host.port;
  });
  if (servers > 0) attrs.servers = servers;
  // What a reading across sources may take as every host it is served at: only when it is.
  const serversComplete = complete && kept.length > 0;

  const key = `openapi:${path}`;
  const appId = context.factId('application', key);
  facts.push({ kind: 'application', key, name: named.name, origin: named.origin, refs: [at], attrs: { ...attrs, ...(serversComplete ? { serversComplete: true } : {}) }, ...(named.sentence ? { why: because(named.sentence) } : {}) });

  let operations = 0;
  let capped = false;
  for (const entry of entriesOf(valueAt(root, 'paths'))) {
    steps += 1;
    if (!entry.key.startsWith('/')) continue;
    const line = parsed.line(entry.keyNode);
    const ref = textOf(valueAt(entry.value, '$ref'));
    if (ref !== undefined) {
      // Its operations are written elsewhere: not followed, and named by where they are.
      notFollowed = true;
      const pointer = refKey(context, ref);
      if (pointer === null) {
        unkept += 1;
        continue;
      }
      const template = sanitize.pathTemplate(entry.key);
      facts.push({ kind: 'entry-point', key: `${path}#?${entry.key}`, name: pointer, origin: 'found', resolution: 'unresolved', within: appId, refs: [{ path, ...(line === undefined ? {} : { line }) }], ...(template ? { attrs: { path: template } } : {}), why: because('elsewhere', pointer) });
      continue;
    }
    for (const operation of entriesOf(entry.value)) {
      steps += 1;
      if (!METHODS.has(operation.key)) continue;
      if (operations >= MAX_OPERATIONS) {
        capped = true;
        break;
      }
      operations += 1;
      const method = operation.key.toUpperCase();
      const name = sanitize.endpoint(method, entry.key);
      if (name === null) {
        unkept += 1;
        continue;
      }
      const rawId = textOf(valueAt(operation.value, 'operationId'));
      const operationId = rawId === undefined ? null : sanitize.name(rawId);
      if (rawId !== undefined && operationId === null) unkept += 1;
      const opLine = parsed.line(operation.keyNode);
      facts.push({ kind: 'entry-point', key: `${path}#${name}`, name, origin: 'found', within: appId, refs: [{ path, ...(opLine === undefined ? {} : { line: opLine }), ...(operationId && sanitize.symbol(operationId) ? { symbol: sanitize.symbol(operationId)! } : {}) }], ...(operationId ? { attrs: { operationId } } : {}) });
    }
    if (capped) break;
  }

  // A document read as far as a limit, or with something in it not followed or not kept, was not
  // read to its end: it is not said to have been.
  if (capped) return { unit: { path, state: 'unresolved', reason: because('firstOperations', MAX_OPERATIONS) }, steps };
  if (notFollowed) return { unit: { path, state: 'unresolved', reason: because('notFollowed') }, steps };
  if (notList) return { unit: { path, state: 'unresolved', reason: because('serversNotList') }, steps };
  if (serversCapped) return { unit: { path, state: 'unresolved', reason: because('serversCapped') }, steps };
  if (variables) return { unit: { path, state: 'unresolved', reason: because('serverVariables') }, steps };
  if (unkept > 0) return { unit: { path, state: 'unresolved', reason: unkept === 1 ? because('oneUnkept') : because('someUnkept', unkept) }, steps };
  return { unit: { path, state: 'scanned' }, steps };
}
