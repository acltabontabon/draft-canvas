import { expect } from 'vitest';
import { validateToolInput } from '../../src/agent/contract';
import { projectDiscovery, type DiscoverySelection, type Projection } from '../../src/agent/discovered';
import { applyUpdate } from '../../src/agent/patch';
import { roomsOf } from '../../src/depth/tree';
import { createDocument } from '../../src/document/factory';
import { withSources } from '../../src/document/sources';
import type { DraftDocument, DraftEdge, DraftNode } from '../../src/document/types';
import { parseDocument } from '../../src/document/validate';
import { discover, memoryReader, PROVIDERS, type Fact, type Snapshot } from '../../src/discovery';
import { serializeDocument } from '../../src/export/project';
import { fixture } from '../discovery/spring-support';

export const SOURCE = { id: 'src_shop', name: 'shop' };

/** The shop fixture: a Spring Boot build with four applications, Kafka, RabbitMQ and two stores. */
export const SHOP = (): Record<string, string> => fixture('shop');

/** A reading of `files`, handed the earlier one so a file that is gone is said to be. */
/** A whole read of the shop takes a few seconds, and more than vitest's ten for a hook on a loaded
 *  CI runner with coverage on: every hook that reads it waits this long. */
export const READ_TIMEOUT = 60_000;

export const read = (files: Record<string, string>, previous?: Snapshot, options: { budget?: number; commit?: string } = {}): Promise<Snapshot> =>
  discover(memoryReader(files), {
    source: SOURCE,
    providers: PROVIDERS,
    now: () => 0,
    ...(previous ? { previous } : {}),
    ...(options.budget ? { budget: options.budget } : {}),
    ...(options.commit ? { revision: { commit: options.commit } } : {}),
  });

/** Tokens a reader would give: the same for the same text, by path, in path order. */
export const tokensOf = (files: Record<string, string>): [string, string][] =>
  Object.keys(files)
    .sort()
    .map((path) => {
      let hash = 0;
      for (const char of files[path]!) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) | 0;
      return [path, (hash >>> 0).toString(16).padStart(8, '0').repeat(4)];
    });

/** Every request as the app runs it: the published schema first, then the engine. */
export function send(file: DraftDocument, projection: Projection): DraftDocument {
  let next = file;
  for (const [index, request] of projection.requests.entries()) {
    validateToolInput('update_diagram', { requestId: `r${index}`, diagramId: 'd', expectedRevision: 'f:1', ops: request.ops, ...(request.view.length ? { view: { inside: request.view } } : {}) }, { deferUpdateSet: true });
    next = applyUpdate(next, request.view, request.ops, undefined).file;
  }
  const parsed = parseDocument(serializeDocument(next));
  if (!parsed.ok) throw new Error(parsed.error);
  expect(parsed.repairs).toEqual([]);
  return parsed.document;
}

/** A diagram connected to the shop, with what `selection` draws from `snapshot`. */
export function drawn(snapshot: Snapshot, selection: DiscoverySelection): DraftDocument {
  const file = withSources(createDocument('Shop'), [SOURCE]);
  return send(file, projectDiscovery(file, snapshot, selection));
}

export const byName = (snapshot: Snapshot, kind: Fact['kind'], name: string): Fact => {
  const found = snapshot.facts.filter((fact) => fact.kind === kind && fact.name === name);
  if (found.length !== 1) throw new Error(`${found.length} ${kind} facts are called ${name}`);
  return found[0]!;
};

export const nodesOf = (file: DraftDocument): DraftNode[] => roomsOf(file).flatMap((room) => room.graph.nodes);
export const edgesOf = (file: DraftDocument): DraftEdge[] => roomsOf(file).flatMap((room) => room.graph.edges);
