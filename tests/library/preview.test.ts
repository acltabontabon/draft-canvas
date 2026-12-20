import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDocument, createNode } from '../../src/document/factory';
import { addNodes } from '../../src/document/operations';
import type { DraftDocument } from '../../src/document/types';
import { LibraryClient, inPagePorts } from '../../src/library/client';
import { PREVIEW_MAX_NODES, renderPreview } from '../../src/library/preview';
import { serveLibrary } from '../../src/library/serve';
import { __resetLibraryStore, clearLibraryCache, putPreview, readPreview } from '../../src/storage/libraryStore';
import { Previews } from '../../src/storage/previews';

beforeEach(() => __resetLibraryStore());
afterEach(() => __resetLibraryStore());

function shop(): DraftDocument {
  return addNodes(createDocument('Shop'), [
    createNode({ type: 'service', x: 0, y: 0, text: 'Checkout' }),
    createNode({ type: 'database', x: 300, y: 0, text: 'Orders DB' }),
  ]);
}

function workerClient(): LibraryClient {
  return new LibraryClient(() => {
    const { page, worker } = inPagePorts();
    serveLibrary(worker);
    return page;
  });
}

describe('renderPreview', () => {
  it('draws the diagram with its words, and says its canvas colour', async () => {
    const outcome = await renderPreview(shop(), { theme: 'dark' });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.svg).toContain('Checkout');
    expect(outcome.svg).not.toMatch(/<script|foreignObject|on\w+=/i);
    expect(outcome.background).toMatch(/^#[0-9a-f]{3,8}$/i);
  });

  it('frames a tile on the architecture when notes reach far beyond it, hiding nothing', async () => {
    const doc = addNodes(shop(), [createNode({ type: 'note', x: 0, y: 2_000, width: 300, height: 200, text: 'Far below' })]);
    const outcome = await renderPreview(doc, { theme: 'light' });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    // Still drawn, only outside the frame.
    expect(outcome.svg).toContain('Far below');
    expect(outcome.height).toBeLessThan(1_000);
    expect(outcome.width / outcome.height).toBeGreaterThanOrEqual(1.39);
  });

  it('leaves a view too large for a tile to its silhouette', async () => {
    const nodes = Array.from({ length: PREVIEW_MAX_NODES + 1 }, (_, i) => createNode({ type: 'service', x: (i % 30) * 200, y: Math.floor(i / 30) * 120 }));
    expect(await renderPreview(addNodes(createDocument('Big'), nodes), { theme: 'light' })).toEqual({ ok: false, reason: 'complex' });
    expect(await renderPreview('{not', { theme: 'light' })).toEqual({ ok: false, reason: 'unreadable' });
  });
});

describe('Previews', () => {
  it('draws once, keeps the drawing for that look, and draws again for another', async () => {
    const createObjectURL = vi.fn(() => `blob:${createObjectURL.mock.calls.length}`);
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }));
    const client = workerClient();
    const render = vi.spyOn(client, 'render');
    const inputs = vi.fn(async (ids: string[]) => new Map(ids.map((id) => [id, shop()] as const)));
    const previews = new Previews(client, inputs);

    const first = await previews.get('a', 'r1', { theme: 'dark' }, 'dark');
    expect(first?.url).toMatch(/^blob:/);
    expect(await readPreview('a', Previews.keyOf('r1', 'dark'))).not.toBeNull();
    await previews.get('a', 'r1', { theme: 'dark' }, 'dark');
    expect(render).toHaveBeenCalledTimes(1);

    // A fresh page reads the kept drawing instead of drawing it again.
    const again = new Previews(client, inputs);
    expect(await again.get('a', 'r1', { theme: 'dark' }, 'dark')).not.toBeNull();
    expect(render).toHaveBeenCalledTimes(1);

    await again.get('a', 'r1', { theme: 'light' }, 'light');
    await again.get('a', 'r2', { theme: 'light' }, 'light');
    expect(render).toHaveBeenCalledTimes(3);
    client.close();
    vi.unstubAllGlobals();
  });

  it('drops a drawing that arrives after a newer one is shown, and keeps the newer one’s URL', async () => {
    const revoked: string[] = [];
    let made = 0;
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => `blob:${(made += 1)}`), revokeObjectURL: vi.fn((url: string) => revoked.push(url)) }));
    const client = workerClient();
    const previews = new Previews(client, async (ids) => new Map(ids.map((id) => [id, shop()] as const)));
    // The newer revision's drawing is kept; the older one has to be drawn, and arrives last.
    await putPreview('a', Previews.keyOf('r2', 'dark'), '<svg xmlns="http://www.w3.org/2000/svg"/>', undefined);
    const older = previews.get('a', 'r1', { theme: 'dark' }, 'dark');
    const newer = await previews.get('a', 'r2', { theme: 'dark' }, 'dark');
    expect(newer).not.toBeNull();
    expect(await older).toBeNull();
    expect(revoked).not.toContain(newer!.url);
    expect((await previews.get('a', 'r2', { theme: 'dark' }, 'dark'))?.url).toBe(newer!.url);
    client.close();
    vi.unstubAllGlobals();
  });

  it('lets the least recently shown drawing go when the cache is full, and a drawing put again takes no one’s place', async () => {
    const limits = { count: 3, bytes: 1_000_000 };
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"/>';
    for (const [at, id] of ['a', 'b', 'c'].entries()) await putPreview(id, 'k', svg, undefined, 1000 + at, limits);
    // The same drawing again is a replacement: nothing goes.
    await putPreview('b', 'k', svg, undefined, 2000, limits);
    expect(await Promise.all(['a', 'b', 'c'].map((id) => readPreview(id, 'k', 2000)))).toEqual([expect.anything(), expect.anything(), expect.anything()]);
    // A new one past the limit takes the one shown longest ago: `a` (put at 1000; `b` was put again at 2000).
    await putPreview('d', 'k', svg, undefined, 3000, limits);
    expect(await readPreview('a', 'k', 3000)).toBeNull();
    expect(await Promise.all(['b', 'c', 'd'].map((id) => readPreview(id, 'k', 3000)))).toEqual([expect.anything(), expect.anything(), expect.anything()]);
  });

  it('keeps the cache under its byte limit once it is full by count', async () => {
    // Every drawing past the count limit is evicted for, so the row count stands still: the cache is
    // still weighed every 64 drawings put, and let go down to its byte limit.
    const limits = { count: 4, bytes: 250 };
    const svg = `<svg xmlns="http://www.w3.org/2000/svg">${'x'.repeat(50)}</svg>`;
    for (let at = 0; at < 65; at += 1) await putPreview(`p${at}`, 'k', svg, undefined, 1000 + at, limits);
    const kept = await Promise.all(Array.from({ length: 65 }, (_, at) => readPreview(`p${at}`, 'k', 5000)));
    expect(kept.filter(Boolean).length * svg.length).toBeLessThanOrEqual(limits.bytes);
    expect(kept[64]).not.toBeNull();
  });

  it('does not ask again for a drawing that could not be made, until the diagram changes', async () => {
    const client = workerClient();
    const render = vi.spyOn(client, 'render');
    const previews = new Previews(client, async (ids) => new Map(ids.map((id) => [id, '{broken'] as const)));
    expect(await previews.get('a', 'r1', { theme: 'dark' }, 'dark')).toBeNull();
    expect(await previews.get('a', 'r1', { theme: 'dark' }, 'dark')).toBeNull();
    expect(render).toHaveBeenCalledTimes(1);
    await previews.get('a', 'r2', { theme: 'dark' }, 'dark');
    expect(render).toHaveBeenCalledTimes(2);
    client.close();
  });

  it('asks nothing of a worker that cannot draw, and loses kept drawings when the cache is cleared', async () => {
    const page = new LibraryClient(() => null);
    const inputs = vi.fn(async () => new Map());
    expect(await new Previews(page, inputs).get('a', 'r1', { theme: 'dark' }, 'dark')).toBeNull();
    expect(inputs).not.toHaveBeenCalled();

    const client = workerClient();
    await new Previews(client, async (ids) => new Map(ids.map((id) => [id, shop()] as const))).get('a', 'r1', { theme: 'dark' }, 'dark');
    expect(await readPreview('a', Previews.keyOf('r1', 'dark'))).not.toBeNull();
    await clearLibraryCache();
    expect(await readPreview('a', Previews.keyOf('r1', 'dark'))).toBeNull();
    client.close();
  });
});
