import { describe, expect, it } from 'vitest';
import { createDocument, createNode } from '../../src/document/factory';
import { addNodes } from '../../src/document/operations';
import { LibraryClient, inPagePorts, type ClientPort } from '../../src/library/client';
import type { FromWorker, Port, ToWorker } from '../../src/library/protocol';
import { serveLibrary } from '../../src/library/serve';

function client(): LibraryClient {
  return new LibraryClient(() => {
    const { page, worker } = inPagePorts();
    serveLibrary(worker);
    return page;
  });
}

/**
 * A client whose messages reach the worker together when they were sent in one turn, in the order
 * sent. `inPagePorts` gives each message a timer of its own, and a timer set a millisecond after
 * another can fire a turn of the event loop later: the queue takes its next job in between, so
 * whether one request was "still waiting when a newer one came" was decided by the clock. On a slow
 * runner the second of three searches was answered before the third arrived.
 */
function clientSendingTogether(): LibraryClient {
  return new LibraryClient(() => {
    let sent: ToWorker[] = [];
    const page: ClientPort = {
      onmessage: null,
      postMessage: (message) => {
        if (sent.push(message) > 1) return;
        setTimeout(() => {
          const batch = sent;
          sent = [];
          for (const each of batch) worker.onmessage?.({ data: each });
        }, 0);
      },
    };
    const worker: Port<ToWorker, FromWorker> = { onmessage: null, postMessage: (message) => setTimeout(() => page.onmessage?.({ data: message }), 0) };
    serveLibrary(worker);
    return page;
  });
}

function bigDiagram(i: number) {
  const nodes = Array.from({ length: 300 }, (_, n) => createNode({ type: 'service', x: n * 20, y: 0, text: `Part ${n} of ${i}` }));
  return addNodes(createDocument(`Diagram ${i}`), nodes);
}

describe('library worker scheduling', () => {
  it('answers a search before background reading finishes', async () => {
    const library = client();
    library.rows(Array.from({ length: 40 }, (_, i) => ({ id: `d${i}`, name: `Diagram ${i}`, activity: 0 })));
    const order: string[] = [];
    const items = Array.from({ length: 40 }, (_, i) => ({ id: `d${i}`, revision: 'r1', input: bigDiagram(i) }));
    const reading = library.read('browser', 0, 0, 3, items).then((reply) => {
      order.push('read');
      return reply;
    });
    // Let reading start, then type.
    await new Promise((resolve) => setTimeout(resolve, 5));
    const found = await library.search('diagram 7');
    order.push('search');
    const read = await reading;
    expect(order).toEqual(['search', 'read']);
    expect(found?.result.hits[0]).toMatchObject({ id: 'd7' });
    expect(found!.read).toBeLessThan(40);
    expect(read.results).toHaveLength(40);
    expect(read.results.every((result) => result.derived?.contentHash.length === 64)).toBe(true);
    library.close();
  });

  it('answers only the newest of the searches still waiting', async () => {
    const library = clientSendingTogether();
    library.rows([{ id: 'a', name: 'Orders', activity: 0 }]);
    const [first, second, third] = await Promise.all([library.search('o'), library.search('or'), library.search('orders')]);
    // The first ran at once; the second was still waiting when the third came.
    expect(first?.result.hits.map((hit) => hit.id)).toEqual(['a']);
    expect(second).toBeNull();
    expect(third?.result.hits.map((hit) => hit.id)).toEqual(['a']);
    library.close();
  });

  it('answers a related request still waiting when a newer search comes', async () => {
    const library = clientSendingTogether();
    library.rows([{ id: 'a', name: 'Orders', activity: 0 }]);
    // The first search runs at once; the related request waits behind it in the same queue, and the
    // second search used to clear that queue whole, leaving the related request unanswered.
    const answered = await Promise.race([
      Promise.all([library.search('o'), library.related('a'), library.search('orders')]),
      new Promise<'hung'>((resolve) => setTimeout(() => resolve('hung'), 500)),
    ]);
    expect(answered).not.toBe('hung');
    const [, related, search] = answered as [unknown, unknown[], { result: { hits: { id: string }[] } } | null];
    expect(related).toEqual([]);
    expect(search?.result.hits.map((hit) => hit.id)).toEqual(['a']);
    library.close();
  });

  it('drops a read asked under an older generation or epoch', async () => {
    const library = client();
    library.rows([{ id: 'a', name: 'Orders', activity: 0 }]);
    library.current('browser', 2, 0);
    const stale = await library.read('browser', 1, 0, 3, [{ id: 'a', revision: 'r', input: bigDiagram(1) }]);
    expect(stale).toEqual({ results: [], dropped: true });
    library.current('browser', 2, 1);
    const cleared = await library.read('browser', 2, 0, 3, [{ id: 'a', revision: 'r', input: bigDiagram(1) }]);
    expect(cleared.dropped).toBe(true);
    // Nothing from a dropped read reached the index.
    expect((await library.search('part'))?.result.hits).toEqual([]);
    library.close();
  });

  it('reads nothing on the page when no worker can start, and still searches names', async () => {
    const library = new LibraryClient(() => null);
    expect(library.reads).toBe(false);
    library.rows([{ id: 'a', name: 'Orders', activity: 0 }]);
    const read = await library.read('browser', 0, 0, 3, [{ id: 'a', revision: 'r', input: bigDiagram(1) }]);
    expect(read.dropped).toBe(true);
    expect((await library.search('orders'))?.result.hits.map((hit) => hit.id)).toEqual(['a']);
    library.close();
  });

  it('reports diagrams it cannot read without stopping', async () => {
    const library = client();
    library.rows([{ id: 'a', name: 'A', activity: 0 }, { id: 'b', name: 'B', activity: 0 }]);
    const reply = await library.read('browser', 0, 0, 3, [
      { id: 'a', revision: 'r', input: '{broken' },
      { id: 'b', revision: 'r', input: bigDiagram(2) },
    ]);
    expect(reply.results.map((result) => [result.id, result.failed ?? 'ok'])).toEqual([['a', 'unreadable'], ['b', 'ok']]);
    library.close();
  });
});
