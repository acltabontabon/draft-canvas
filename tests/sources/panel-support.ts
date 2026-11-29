import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { vi } from 'vitest';
import { compose } from '../../src/agent/compile';
import { composeProvider, discover, manifestProvider, memoryReader, parseSnapshot, PROVIDERS, type Snapshot } from '../../src/discovery';
import type { DraftDocument } from '../../src/document/types';
import { deserializeDocument } from '../../src/export/project';
import type { SourceAccess } from '../../src/sources/access';
import { __resetClipboardSync, __resetInteraction, fileOf, useEditorStore } from '../../src/store/editorStore';

/** An online store's source, small: three applications, a store, a cache and a broker, and two folders with a build file. */
export const SHOP_COMPOSE = [
  'services:',
  '  storefront:',
  '    image: shop/storefront',
  '    depends_on: [orders, catalog]',
  '  orders:',
  '    image: shop/orders',
  '    depends_on: [orders-db, events]',
  '  catalog:',
  '    image: shop/catalog',
  '    depends_on: [catalog-cache]',
  '  orders-db:',
  '    image: postgres:16',
  '  catalog-cache:',
  '    image: redis:7',
  '  events:',
  '    image: apache/kafka:3.7',
  '',
].join('\n');

export const SHOP_FILES: Record<string, string> = { 'docker-compose.yml': SHOP_COMPOSE, 'orders/package.json': '{"name":"orders"}', 'storefront/package.json': '{"name":"storefront"}' };

export const COMMIT = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';

/** A snapshot of `files`, read the way a run reads them, at a time of the test's choosing. */
export function snapshotOf(source: { id: string; name: string }, files: Record<string, string> = SHOP_FILES, options: { previous?: Snapshot; commit?: string; at?: number } = {}): Promise<Snapshot> {
  const at = options.at ?? Date.now();
  return discover(memoryReader(files), {
    source,
    providers: [composeProvider, manifestProvider],
    ...(options.previous ? { previous: options.previous } : {}),
    ...(options.commit ? { revision: { commit: options.commit } } : {}),
    now: () => at,
  });
}

const SPRING = resolve(__dirname, '../fixtures/sources/spring');

/** The files of the Spring Boot shop (`tests/fixtures/sources/spring/shop`), by their path in it. */
export function shopFiles(): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (dir: string, at: string) => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      const inside = at ? `${at}/${name}` : name;
      if (statSync(path).isDirectory()) walk(path, inside);
      else files[inside] = readFileSync(path, 'utf8');
    }
  };
  walk(join(SPRING, 'shop'), '');
  return files;
}

/** The shop as the Spring Boot reader alone read it, as pinned beside the fixture. */
export function pinnedShop(): Snapshot {
  const parsed = parseSnapshot(JSON.parse(readFileSync(join(SPRING, 'shop.discovery.json'), 'utf8')));
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.snapshot;
}

/** The shop as every reader that ships reads it together: what a person who connects that folder gets. */
export function shopRead(source: { id: string; name: string } = { id: 'src_shop', name: 'shop' }): Promise<Snapshot> {
  return discover(memoryReader(shopFiles()), { source, providers: PROVIDERS, now: () => Date.now() });
}

/** The store as it is drawn before any source is connected: a Storefront and Orders, joined. */
export function shopDocument(id = 'd_shop000001'): DraftDocument {
  const parsed = deserializeDocument(
    compose(
      {
        title: 'Online store',
        nodes: [
          { id: 'web', type: 'service', label: 'Storefront' },
          { id: 'orders', type: 'service', label: 'Orders' },
          { id: 'stock', type: 'database', label: 'Stock' },
        ],
        relationships: [{ id: 'web-orders', from: 'web', to: 'orders', semantic: 'calls' }],
      },
      id,
    ).text,
  );
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.document;
}

export function openDocument(doc: DraftDocument): void {
  __resetInteraction();
  __resetClipboardSync();
  useEditorStore.setState({ document: doc, outer: null, path: [], mode: 'edit', history: { past: [], future: [] }, selection: { nodes: [], edges: [] }, revision: 0 });
}

export const openFile = (): DraftDocument => fileOf(useEditorStore.getState());

/** A device's way to its sources, in memory: what was picked, and a folder to read that a test can change or hold. */
export function fakeAccess(files: Record<string, string> = { ...SHOP_FILES }, over: Partial<SourceAccess> = {}) {
  const connected = new Set<string>();
  const state = { files, hint: 'unknown' as 'contains' | 'absent' | 'unknown', hold: null as null | Promise<void> };
  const access: SourceAccess = {
    connect: vi.fn(async (_diagram, source) => {
      connected.add(source);
      return { name: 'shop' };
    }),
    reconnect: vi.fn(async (_diagram, source) => {
      connected.add(source);
      return { name: 'shop', commit: state.hint };
    }),
    open: vi.fn(async (_diagram, source) => {
      if (!connected.has(source)) return { unavailable: 'not-connected' as const };
      const inner = memoryReader(state.files);
      return {
        reader: {
          list: () => inner.list(),
          read: async (path: string) => {
            if (state.hold) await state.hold;
            return inner.read(path);
          },
        },
        revision: { commit: COMMIT },
      };
    }),
    setScope: vi.fn(async (_diagram, _source, scope) => scope === '' || Object.keys(state.files).some((path) => path.startsWith(`${scope}/`))),
    forget: vi.fn(async (_diagram, source) => void connected.delete(source)),
    ...over,
  };
  return { access, connected, state };
}
