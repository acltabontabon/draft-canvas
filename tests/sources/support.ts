import type { FromWorker, Port, ToWorker } from '../../src/discovery/protocol';
import { serveDiscovery } from '../../src/discovery/serve';
import type { Provider } from '../../src/discovery/run';
import type { DiscoveryWorker } from '../../src/sources/discoveryClient';
import type { DirectoryHandleLike, FileHandleLike, FileLike } from '../../src/sources/directoryReader';

/** What a test folder holds: text, bytes, or a folder of more. `symlink` stands for anything that is neither a file nor a folder. */
export type Tree = { [name: string]: string | Uint8Array | Tree | { kind: string } };

export interface FakeFolder extends DirectoryHandleLike {
  /** Every file that was opened, by the name it was opened under. */
  readonly opened: string[];
}

const isOther = (value: unknown): value is { kind: string } => typeof value === 'object' && value !== null && !(value instanceof Uint8Array) && typeof (value as { kind?: unknown }).kind === 'string' && Object.keys(value).length === 1;

/** A `FileSystemDirectoryHandle` over a tree in memory. `grow`: bytes a file gains between being measured and being read. */
export function folder(tree: Tree, options: { name?: string; opened?: string[]; grow?: Record<string, number>; fail?: string[] } = {}): FakeFolder {
  const opened = options.opened ?? [];
  const file = (name: string, content: string | Uint8Array): FileHandleLike => ({
    kind: 'file',
    name,
    getFile: async (): Promise<FileLike> => {
      opened.push(name);
      if (options.fail?.includes(name)) throw new DOMException('gone', 'NotFoundError');
      const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content;
      const grown = options.grow?.[name] ?? 0;
      const actual = grown > 0 ? new Uint8Array(bytes.byteLength + grown).fill(120) : bytes;
      return { size: bytes.byteLength, slice: (start, end) => ({ arrayBuffer: async () => actual.slice(start, end).buffer as ArrayBuffer }) };
    },
  });
  return {
    kind: 'directory',
    name: options.name ?? 'shop',
    opened,
    async *entries() {
      for (const [name, value] of Object.entries(tree)) {
        if (typeof value === 'string' || value instanceof Uint8Array) yield [name, file(name, value)];
        else if (isOther(value)) yield [name, value];
        else yield [name, folder(value as Tree, { ...options, name, opened })];
      }
    },
  };
}

/**
 * A worker that is the real serving code (`discovery/serve.ts`) on the same thread, with messages
 * delivered a turn later, as a real one delivers them. `sent` and `received` keep every message.
 */
export function inlineWorker(providers: readonly Provider[]): DiscoveryWorker & { sent: ToWorker[]; received: FromWorker[]; terminated: boolean } {
  const sent: ToWorker[] = [];
  const received: FromWorker[] = [];
  const inside: Port<ToWorker, FromWorker> = { onmessage: null, postMessage: (message) => void later(() => deliver(message)) };
  const later = (work: () => void) => void Promise.resolve().then(work);
  const worker = {
    sent,
    received,
    terminated: false,
    onmessage: null as ((event: { data: FromWorker }) => void) | null,
    onerror: null as ((event: unknown) => void) | null,
    postMessage(message: ToWorker) {
      sent.push(message);
      later(() => !worker.terminated && inside.onmessage?.({ data: structuredClone(message) }));
    },
    terminate() {
      worker.terminated = true;
    },
  };
  const deliver = (message: FromWorker) => {
    if (worker.terminated) return;
    received.push(message);
    worker.onmessage?.({ data: structuredClone(message) });
  };
  serveDiscovery(inside, providers);
  return worker;
}

export const COMPOSE = ['services:', '  orders-api:', '    image: shop/orders', '    depends_on: [db]', '  db:', '    image: postgres:16', ''].join('\n');
