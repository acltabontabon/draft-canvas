/**
 * What a Docker Compose file declares: its services, and which of them say they depend on which.
 *
 * The file is parsed, never executed: no variable is expanded, no `include` or `extends` is
 * followed, no image is looked up. What is kept of a service is its name and where it is declared.
 * Its image is looked at once, against a short list of well-known stores and brokers, to say what
 * kind of thing the service is; the image itself, the ports, the volumes and every value under
 * `environment` are never stored. Its sentences are declared in `sentences.ts`; the one that
 * names anything names a product from its own list.
 *
 * `readCompose` is the one reading of the format: the provider below and the check that holds a
 * diagram against a Compose file (`checks/evidence/compose.ts`) both rest on it.
 */

import { LineCounter, isMap, isPair, isScalar, isSeq, parseDocument } from 'yaml';
import type { FoundFact, FoundLink, FoundUnit, Provider, ProviderContext, ProviderResult } from '../run';
import { own, type Kept } from '../sanitize';
import { COMPOSE_READER } from '../sentences';

export const COMPOSE_FILE = /(^|\/)(docker-)?compose(\.[A-Za-z0-9_-]+)?\.ya?ml$/;
/** Compose files read in one run, shallowest first. */
export const MAX_COMPOSE_FILES = 12;
/** Services read from one file. */
export const MAX_COMPOSE_SERVICES = 200;
/**
 * Characters of one file that are parsed. A Compose file is a few thousand; parsing is one step
 * that no budget and no Cancel can interrupt, so what is handed to it is bounded here.
 */
export const MAX_COMPOSE_LENGTH = 512 * 1024;

export interface ComposeService {
  name: string;
  dependsOn: string[];
  /**
   * As written, when the image is what the service runs. For telling what kind of thing the service
   * is, and never kept. Absent when the service is built here (`build`): its image is then only
   * the name the build is tagged with, and says nothing of what is inside.
   */
  image?: string;
}

/** A Compose document read once: every service it declares, and the line each is named on. */
interface ComposeFile {
  services: ComposeService[];
  lines: Map<string, number>;
}

/**
 * Parsed, with nothing said: a warning from the parser would repeat text from the file (a tag, a
 * key) on the terminal, so none is printed. Any error is "not a Compose file".
 */
function composeFile(text: string): ComposeFile | null {
  if (text.length > MAX_COMPOSE_LENGTH) return null;
  let root: unknown;
  const lines = new Map<string, number>();
  try {
    const counter = new LineCounter();
    // Aliases are capped so a small file can't expand into a huge one.
    // `error`: nothing is printed, and a second document in the file is still an error.
    // The parser's own check for a key written twice compares every key of a map with every other,
    // which a file of fifty thousand services turns into minutes; it is made here in one pass.
    const parsed = parseDocument(text, { prettyErrors: false, lineCounter: counter, logLevel: 'error', uniqueKeys: false });
    if (!parsed || parsed.errors.length > 0 || repeatsKey(parsed.contents)) return null;
    root = parsed.toJS({ maxAliasCount: 64 });
    const services = isMap(parsed.contents) ? parsed.contents.get('services', true) : undefined;
    if (isMap(services)) {
      for (const pair of services.items) {
        const key = pair.key;
        if (isScalar(key) && typeof key.value === 'string' && key.range) lines.set(key.value, counter.linePos(key.range[0]).line);
      }
    }
  } catch {
    return null;
  }
  if (!isRecord(root) || !isRecord(root.services)) return null;
  const services: ComposeService[] = [];
  for (const [name, value] of Object.entries(root.services)) {
    const depends = isRecord(value) ? value.depends_on : undefined;
    const dependsOn = Array.isArray(depends) ? depends.filter((item): item is string => typeof item === 'string') : isRecord(depends) ? Object.keys(depends) : [];
    const image = isRecord(value) && value.build === undefined && typeof value.image === 'string' ? value.image : undefined;
    services.push({ name, dependsOn, ...(image === undefined ? {} : { image }) });
  }
  return { services, lines };
}

/** Whether any map under `root` has the same plain key twice: what the parser refuses when it is left to check. */
function repeatsKey(root: unknown): boolean {
  const pending: unknown[] = [root];
  while (pending.length > 0) {
    const node = pending.pop();
    if (isMap(node)) {
      const seen = new Set<unknown>();
      for (const pair of node.items) {
        const key = isScalar(pair.key) ? pair.key.value : undefined;
        if (key !== undefined) {
          if (seen.has(key)) return true;
          seen.add(key);
        }
        pending.push(pair.key, pair.value);
      }
    } else if (isSeq(node)) {
      for (const item of node.items) pending.push(isPair(item) ? item.value : item);
    }
  }
  return false;
}

/** The services a Compose document declares, the first `MAX_COMPOSE_SERVICES` of them, or `null` when it is not one. */
export function readCompose(text: string): ComposeService[] | null {
  return composeFile(text)?.services.slice(0, MAX_COMPOSE_SERVICES) ?? null;
}

/** Every Compose file among `paths`, shallowest first, then by name. */
function everyComposeFile(paths: readonly string[]): string[] {
  return paths.filter((path) => COMPOSE_FILE.test(path)).sort((a, b) => a.split('/').length - b.split('/').length || (a < b ? -1 : a > b ? 1 : 0));
}

/** The Compose files among `paths` that are read, in the order they are read: the first `MAX_COMPOSE_FILES`. */
export function composeFiles(paths: readonly string[]): string[] {
  return everyComposeFile(paths).slice(0, MAX_COMPOSE_FILES);
}

/**
 * Images that are a product and nothing else, by the last part of the image's name. A service that
 * runs one is that kind of thing, whatever it is called; the product named is from this list, never
 * from the file.
 *
 * A broker is a broker, not a channel: Kafka carries topics, it is not one. Redis is listed as a
 * store, which is what it is unless something says how it is used, and an image does not say.
 */
const KNOWN_IMAGES: Readonly<Record<string, { kind: 'store' | 'broker'; technology: Kept }>> = {
  postgres: { kind: 'store', technology: own('PostgreSQL') },
  postgresql: { kind: 'store', technology: own('PostgreSQL') },
  postgis: { kind: 'store', technology: own('PostgreSQL') },
  timescaledb: { kind: 'store', technology: own('PostgreSQL') },
  mysql: { kind: 'store', technology: own('MySQL') },
  mariadb: { kind: 'store', technology: own('MariaDB') },
  mongo: { kind: 'store', technology: own('MongoDB') },
  mongodb: { kind: 'store', technology: own('MongoDB') },
  redis: { kind: 'store', technology: own('Redis') },
  valkey: { kind: 'store', technology: own('Valkey') },
  memcached: { kind: 'store', technology: own('Memcached') },
  elasticsearch: { kind: 'store', technology: own('Elasticsearch') },
  opensearch: { kind: 'store', technology: own('OpenSearch') },
  cassandra: { kind: 'store', technology: own('Cassandra') },
  clickhouse: { kind: 'store', technology: own('ClickHouse') },
  'clickhouse-server': { kind: 'store', technology: own('ClickHouse') },
  cockroach: { kind: 'store', technology: own('CockroachDB') },
  minio: { kind: 'store', technology: own('MinIO') },
  kafka: { kind: 'broker', technology: own('Kafka') },
  'cp-kafka': { kind: 'broker', technology: own('Kafka') },
  redpanda: { kind: 'broker', technology: own('Redpanda') },
  rabbitmq: { kind: 'broker', technology: own('RabbitMQ') },
  nats: { kind: 'broker', technology: own('NATS') },
  pulsar: { kind: 'broker', technology: own('Pulsar') },
  activemq: { kind: 'broker', technology: own('ActiveMQ') },
};

/** The product an image is, when it is one of the well-known ones: read from the image's name, tag and registry aside. */
export function knownImage(image: string | undefined): { kind: 'store' | 'broker'; technology: Kept } | undefined {
  if (!image) return undefined;
  const name = image.trim().toLowerCase().split('@')[0]!.split('/').pop()!.split(':')[0]!;
  return Object.hasOwn(KNOWN_IMAGES, name) ? KNOWN_IMAGES[name] : undefined;
}

export const composeProvider: Provider = {
  id: COMPOSE_READER.id,
  version: COMPOSE_READER.version,
  reader: COMPOSE_READER,
  // Every one of them is a unit. The run reads the first `limit` and says the rest were left unread.
  select: everyComposeFile,
  limit: MAX_COMPOSE_FILES,
  async discover(context: ProviderContext): Promise<ProviderResult> {
    const { because } = context;
    const facts: FoundFact[] = [];
    const links: FoundLink[] = [];
    const units: FoundUnit[] = [];
    for (const path of context.files) {
      const read = await context.read(path);
      if (read.status === 'stopped') break;
      if (read.status !== 'ok') continue;
      if (read.text.length > MAX_COMPOSE_LENGTH) {
        units.push({ path, state: 'skipped', reason: because('tooLong') });
        continue;
      }
      const file = composeFile(read.text);
      if (!file) {
        units.push({ path, state: 'unsupported', reason: because('notCompose') });
        continue;
      }
      // No more than the first of them are read into facts. The rest are still declared: a name
      // among them is not one the file fails to resolve.
      const services = file.services.slice(0, MAX_COMPOSE_SERVICES);
      const named = new Set(file.services.map((service) => service.name));
      /** The services of this file that are kept, by the name the file gives them. */
      const declared = new Map<string, { name: Kept; key: string; kind: 'application' | 'store' | 'broker' }>();
      let unkept = 0;
      for (const service of services) {
        const name = context.sanitize.name(service.name);
        const symbol = name === null ? null : context.sanitize.symbol(name);
        if (name === null || symbol === null) {
          unkept += 1;
          continue;
        }
        const line = file.lines.get(service.name);
        const known = knownImage(service.image);
        // Known by the name exactly as the file spells it: two services whose names are the same
        // letters composed two ways are two services, and read as one name.
        const key = serviceKey(path, service.name);
        declared.set(service.name, { name, key, kind: known?.kind ?? 'application' });
        facts.push({
          kind: known?.kind ?? 'application',
          key,
          name,
          origin: known ? 'inferred' : 'found',
          refs: [{ path, symbol, ...(line === undefined ? {} : { line }) }],
          ...(known ? { attrs: { technology: known.technology }, why: because('product', known.technology) } : {}),
        });
      }
      for (const service of services) {
        const from = declared.get(service.name);
        const symbol = from ? context.sanitize.symbol(from.name) : null;
        if (!from || !symbol) continue;
        const line = file.lines.get(service.name);
        for (const dependency of service.dependsOn) {
          const to = declared.get(dependency);
          // Declared in this file, and not kept (past the cut, or a name that is not one): neither
          // a link to it nor a name the file is said not to resolve.
          if (!to && named.has(dependency)) continue;
          // A dependency on a service this file does not declare is kept as the name it asks for,
          // unresolved: an `include` or another file may be where it is.
          const asked = to ? null : context.sanitize.key(context.sanitize.name(dependency));
          const end = to ? context.factId(to.kind, to.key) : asked === null ? null : { unresolved: asked };
          if (end === null) {
            unkept += 1;
            continue;
          }
          links.push({ kind: 'depends', from: context.factId(from.kind, from.key), to: end, origin: 'found', refs: [{ path, symbol, ...(line === undefined ? {} : { line }) }] });
        }
      }
      // A file read as far as a limit was not read to its end, and is not said to have been.
      if (file.services.length > services.length) units.push({ path, state: 'unresolved', reason: because('firstServices', services.length) });
      else if (unkept > 0) units.push({ path, state: 'unresolved', reason: unkept === 1 ? because('oneUnkept') : because('someUnkept', unkept) });
      else units.push({ path, state: 'scanned' });
    }
    return { facts, links, units };
  },
};

/** What tells one declared service from every other: the file it is declared in, and its name there, as the file spells both. */
function serviceKey(path: string, name: string): string {
  return `${path}#${name}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
