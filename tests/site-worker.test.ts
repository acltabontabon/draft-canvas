// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
// @ts-expect-error -- a Worker without types
import worker from '../www/cloudflare/site.js';
// @ts-expect-error -- a Node script without types
import { filmProblem } from '../scripts/check-live-site.mjs';

/*
 * The site's Worker (www/cloudflare/site.js), which answers for a part of the film. Cloudflare is
 * stood in for as it was seen to behave: a static asset comes whole whatever was asked, and says no
 * length.
 */

const FILM = 'https://draftcanvas.dev/film/film.mp4';
const bytes = Uint8Array.from({ length: 200_003 }, (_, i) => (i * 31 + (i >> 8)) % 251);
let version = 0;

/** One file on Cloudflare, under an etag of its own, and how often it was asked for. */
function host(headers: Record<string, string> = {}) {
  const etag = `"v${++version}"`;
  const fetch = vi.fn(async (request: Request) => {
    expect(request.headers.has('range'), 'the file is always asked for whole').toBe(false);
    if (new URL(request.url).pathname !== '/film/film.mp4') return new Response('no such page', { status: 404 });
    if (request.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers: { etag } });
    // A file's own stream, as scripts/serve-web.mjs gives: Node's stream of plain bytes can't be read in steps.
    const body = request.method === 'HEAD' ? null : new Blob([bytes]).stream();
    return new Response(body, { headers: { etag, 'content-type': 'video/mp4', 'x-content-type-options': 'nosniff', ...headers } });
  });
  const ask = (headers: Record<string, string> = {}, method = 'GET', url = FILM): Promise<Response> => worker.fetch(new Request(url, { method, headers }), { ASSETS: { fetch } });
  return { etag, fetch, ask };
}
const read = async (response: Response) => new Uint8Array(await response.arrayBuffer());

beforeAll(() => {
  vi.stubGlobal('FixedLengthStream', class extends TransformStream { constructor() { super(); } });
});
afterAll(() => {
  vi.unstubAllGlobals();
});

describe('the site’s Worker', () => {
  const N = bytes.length;
  it.each([
    ['the start', 'bytes=0-999', 0, 999],
    ['all of it', 'bytes=0-', 0, N - 1],
    ['the rest from a place', 'bytes=130000-', 130_000, N - 1],
    ['across what is read at once', 'bytes=65530-140000', 65_530, 140_000],
    ['the end', 'bytes=-500', N - 500, N - 1],
    ['more than there is', `bytes=${N - 5}-99999999`, N - 5, N - 1],
    ['more of the end than there is', 'bytes=-99999999', 0, N - 1],
  ])('gives %s', async (_, range, start, end) => {
    const answer = await host().ask({ range });
    expect(answer.status).toBe(206);
    expect(answer.headers.get('content-range')).toBe(`bytes ${start}-${end}/${N}`);
    expect(answer.headers.get('content-length')).toBe(String(end - start + 1));
    expect(answer.headers.get('x-content-type-options')).toBe('nosniff');
    expect(Buffer.compare(await read(answer), bytes.subarray(start, end + 1))).toBe(0);
  });

  it('gives the whole film when no part is asked for, or none that makes sense, and says parts can be had', async () => {
    for (const range of [undefined, 'bytes=9-5', 'bytes=-', 'bytes=0-1,5-6', 'seconds=1-2']) {
      const answer = await host().ask(range ? { range } : {});
      expect(answer.status, range).toBe(200);
      expect(answer.headers.get('accept-ranges')).toBe('bytes');
      expect(answer.headers.has('content-range')).toBe(false);
      expect((await read(answer)).length).toBe(N);
    }
  });

  it('says when a part lies past the end', async () => {
    for (const range of [`bytes=${N}-`, 'bytes=-0']) {
      const answer = await host().ask({ range });
      expect(answer.status).toBe(416);
      expect(answer.headers.get('content-range')).toBe(`bytes */${N}`);
    }
  });

  it('never adds a part to a film that has changed since', async () => {
    const { ask, etag } = host();
    expect((await ask({ range: 'bytes=5-9', 'if-range': etag })).status).toBe(206);
    for (const held of ['"another"', `W/${etag}`, 'Fri, 01 Jan 2027 00:00:00 GMT']) expect((await ask({ range: 'bytes=5-9', 'if-range': held })).status).toBe(200);
    expect((await ask({ range: 'bytes=5-9', 'if-none-match': etag })).status).toBe(304);
  });

  it('counts the film once for each version of it', async () => {
    const { ask, fetch } = host();
    await read(await ask({ range: 'bytes=0-9' }));
    expect(fetch).toHaveBeenCalledTimes(2);
    await read(await ask({ range: 'bytes=10-19' }));
    expect(fetch).toHaveBeenCalledTimes(3);
    const told = host({ 'content-length': String(N) });
    await read(await told.ask({ range: 'bytes=0-9' }));
    expect(told.fetch).toHaveBeenCalledTimes(1);
  });

  it('leaves everything else as it was served', async () => {
    const { ask } = host();
    const missing = await ask({ range: 'bytes=0-9' }, 'GET', 'https://draftcanvas.dev/nope');
    expect([missing.status, await missing.text()]).toEqual([404, 'no such page']);
    const head = await ask({ range: 'bytes=0-9' }, 'HEAD');
    expect([head.status, head.headers.get('accept-ranges')]).toEqual([200, 'bytes']);
    const packed = await host({ 'content-encoding': 'br' }).ask({ range: 'bytes=0-9' });
    expect([packed.status, packed.headers.has('accept-ranges')]).toEqual([200, false]);
  });

  it('stops reading when the visitor leaves', async () => {
    let stopped = false;
    const body = () => new ReadableStream({ type: 'bytes', pull: (c) => c.enqueue(new Uint8Array(65_536)), cancel: () => { stopped = true; } });
    const answer: Response = await worker.fetch(new Request(FILM, { headers: { range: 'bytes=10-' } }), {
      ASSETS: { fetch: async () => new Response(body(), { headers: { etag: '"endless"', 'content-length': '999999999' } }) },
    });
    const reader = answer.body!.getReader();
    await reader.read();
    await reader.cancel();
    await vi.waitFor(() => expect(stopped).toBe(true));
  });
});

describe('the check of the live site', () => {
  const page = (html: string) => new Response(html, { headers: { 'content-type': 'text/html' } });
  const WITH_FILM = '<video><source data-src="./film/film.mp4" type="video/mp4" /></video>';
  const site = (film: (request: Request) => Promise<Response> | Response) => async (url: string, init: RequestInit) =>
    url === 'https://draftcanvas.dev/' ? page(WITH_FILM) : film(new Request(url, { headers: init.headers }));

  it('passes the Worker, and a site built without a film', async () => {
    const { fetch } = host();
    expect(await filmProblem(undefined, site((request) => worker.fetch(request, { ASSETS: { fetch } })))).toBeNull();
    expect(await filmProblem(undefined, async () => page('<h1>Draft Canvas</h1>'))).toBeNull();
  });

  it('fails a host that sends the whole film, the wrong part or nothing', async () => {
    expect(await filmProblem(undefined, site(() => new Response(bytes.slice())))).toContain('it answered 200 with 200003 bytes');
    expect(await filmProblem(undefined, site((request) => {
      const range = request.headers.get('range');
      if (!range) return new Response(bytes.slice());
      return new Response(bytes.slice(1), { status: 206, headers: { 'content-range': `bytes 0-${bytes.length - 1}/${bytes.length}` } });
    }))).toContain('it sent other bytes');
    expect(await filmProblem(undefined, site(() => new Response('gone', { status: 404 })))).toContain('answered 404');
    expect(await filmProblem(undefined, async () => page('<video><source data-src="./film/film.webm" /></video>'))).toContain('no address');
  });
});
