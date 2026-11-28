/**
 * What a Docker Compose file declares: its services, and which of them say they depend on which.
 *
 * The file is parsed, never executed: no variable is expanded, no `include` or `extends` is
 * followed, no image is looked up. What is kept of a service is its name and where it is declared.
 * Its image is looked at once, against a short list of well-known stores and brokers, to say what
 * kind of thing the service is; the image itself, the ports, the volumes and every value under
 * `environment` are never stored. The one sentence it writes (why a service is taken for a
 * product) is its own words around a name from its own list (`ProviderContext.because`).
 *
 * `readCompose` is the one reading of the format: the provider below and the check that holds a
 * diagram against a Compose file (`checks/evidence/compose.ts`) both rest on it.
 */

import { LineCounter, isMap, isScalar, parse, parseDocument } from 'yaml';
import type { FoundFact, FoundLink, FoundUnit, Provider, ProviderContext, ProviderResult } from '../run';
import { own, type Kept } from '../sanitize';

export const COMPOSE_FILE = /(^|\/)(docker-)?compose(\.[A-Za-z0-9_-]+)?\.ya?ml$/;
/** Compose files read in one run, shallowest first. */
export const MAX_COMPOSE_FILES = 12;
/** Services read from one file. */
export const MAX_COMPOSE_SERVICES = 200;

export interface ComposeService {
  name: string;
  dependsOn: string[];
  /** As written. For telling what kind of thing the service is, and never kept. */
  image?: string;
}

/** The services a Compose document declares, or `null` when it is not one. */
export function readCompose(text: string): ComposeService[] | null {
  let root: unknown;
  try {
    // Aliases are capped so a small file can't expand into a huge one.
    root = parse(text, { maxAliasCount: 64, prettyErrors: false });
  } catch {
    return null;
  }
  if (!isRecord(root) || !isRecord(root.services)) return null;
  const out: ComposeService[] = [];
  for (const [name, value] of Object.entries(root.services).slice(0, MAX_COMPOSE_SERVICES)) {
    const depends = isRecord(value) ? value.depends_on : undefined;
    const dependsOn = Array.isArray(depends) ? depends.filter((item): item is string => typeof item === 'string') : isRecord(depends) ? Object.keys(depends) : [];
    const image = isRecord(value) && typeof value.image === 'string' ? value.image : undefined;
    out.push({ name, dependsOn, ...(image === undefined ? {} : { image }) });
  }
  return out;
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

/** The line each service's name is on. Best effort: a file the document parser stumbles on has none. */
function serviceLines(text: string): Map<string, number> {
  const lines = new Map<string, number>();
  try {
    const counter = new LineCounter();
    const parsed = parseDocument(text, { lineCounter: counter, prettyErrors: false });
    const services = isMap(parsed.contents) ? parsed.contents.get('services', true) : undefined;
    if (!isMap(services)) return lines;
    for (const pair of services.items) {
      const key = pair.key;
      if (isScalar(key) && typeof key.value === 'string' && key.range) lines.set(key.value, counter.linePos(key.range[0]).line);
    }
  } catch {
    // No lines, then: the names and where the file is are what matters.
  }
  return lines;
}

export const composeProvider: Provider = {
  id: 'compose',
  version: 1,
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
      const services = readCompose(read.text);
      if (!services) {
        units.push({ path, state: 'unsupported', reason: because`Not read as a Compose file.` });
        continue;
      }
      const lines = serviceLines(read.text);
      /** The services of this file that are kept, by the name the file gives them. */
      const declared = new Map<string, { name: Kept; kind: 'application' | 'store' | 'broker' }>();
      let unkept = 0;
      for (const service of services) {
        const name = context.sanitize.name(service.name);
        const symbol = name === null ? null : context.sanitize.symbol(name);
        if (name === null || symbol === null) {
          unkept += 1;
          continue;
        }
        const line = lines.get(service.name);
        const known = knownImage(service.image);
        declared.set(service.name, { name, kind: known?.kind ?? 'application' });
        facts.push({
          kind: known?.kind ?? 'application',
          key: serviceKey(path, name),
          name,
          origin: known ? 'inferred' : 'found',
          refs: [{ path, symbol, ...(line === undefined ? {} : { line }) }],
          ...(known ? { attrs: { technology: known.technology }, why: because`Declared as a service whose image is a ${known.technology} image.` } : {}),
        });
      }
      for (const service of services) {
        const from = declared.get(service.name);
        const symbol = from ? context.sanitize.symbol(from.name) : null;
        if (!from || !symbol) continue;
        const line = lines.get(service.name);
        for (const dependency of service.dependsOn) {
          const to = declared.get(dependency);
          // A dependency on a service this file does not declare is kept as the name it asks for,
          // unresolved: an `include` or another file may be where it is.
          const asked = to ? null : context.sanitize.key(context.sanitize.name(dependency));
          const end = to ? context.factId(to.kind, serviceKey(path, to.name)) : asked === null ? null : { unresolved: asked };
          if (end === null) {
            unkept += 1;
            continue;
          }
          links.push({ kind: 'depends', from: context.factId(from.kind, serviceKey(path, from.name)), to: end, origin: 'found', refs: [{ path, symbol, ...(line === undefined ? {} : { line }) }] });
        }
      }
      units.push(unkept === 0 ? { path, state: 'scanned' } : { path, state: 'unresolved', reason: unkept === 1 ? because`1 name was not kept.` : because`${unkept} names were not kept.` });
    }
    return { facts, links, units };
  },
};

/** What tells one declared service from every other: the file it is declared in, and its name there. */
function serviceKey(path: string, name: string): string {
  return `${path}#${name}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
