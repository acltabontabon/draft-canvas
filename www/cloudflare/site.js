// The film, a part at a time. draftcanvas.dev is static files, and Cloudflare answers a request for
// part of one (`Range`) with the whole of it. A browser can then only play a video from where it has
// got to: Chromium and Firefox started the film from the beginning whichever part was asked for.
//
// site.jsonc sends the film here first. Everything else is served as it was: a path that is no file
// also arrives here, and goes straight back for its redirect or the 404 page.

/** Read this much at once, so that stepping over the start of the film takes few turns. */
const STEP = 64 * 1024;

export default {
  async fetch(request, env) {
    if (request.method !== 'GET' && request.method !== 'HEAD') return env.ASSETS.fetch(request);

    const headers = new Headers(request.headers);
    headers.delete('range');
    headers.delete('if-range');
    const ask = () => env.ASSETS.fetch(new Request(request, { headers }));
    const whole = await ask();
    // Not found, moved, not changed since; or packed, where a byte of it is no byte of the file.
    if (whole.status !== 200 || whole.headers.has('content-encoding')) return whole;

    const answer = new Headers(whole.headers);
    answer.set('accept-ranges', 'bytes');
    const etag = whole.headers.get('etag');
    const size = request.method === 'GET' && request.headers.has('range') ? await sizeOf(whole, etag, ask) : 0;
    const range = size ? rangeOf(request.headers, etag, size) : null;
    if (!range) return new Response(whole.body, { status: 200, headers: answer });

    if (range.start >= size) {
      await whole.body.cancel();
      answer.delete('content-length');
      answer.set('content-range', `bytes */${size}`);
      return new Response(null, { status: 416, headers: answer });
    }
    const length = range.end - range.start + 1;
    answer.set('content-length', String(length));
    answer.set('content-range', `bytes ${range.start}-${range.end}/${size}`);
    return new Response(length === size ? whole.body : partOf(whole.body, range.start, length), { status: 206, headers: answer });
  },
};

/** Sizes already counted, by `etag`: that names the file's contents, so a size never goes stale. */
const sizes = new Map();

/**
 * How long the file is, which every answer for a part must say. Cloudflare does not tell a Worker (a
 * static asset comes with no `Content-Length`), so it is counted, once for each version of the file.
 */
async function sizeOf(whole, etag, ask) {
  const told = Number(whole.headers.get('content-length'));
  if (told) return told;
  if (sizes.has(etag)) return sizes.get(etag);
  const reader = (await ask()).body.getReader({ mode: 'byob' });
  let size = 0;
  let buffer = new ArrayBuffer(STEP);
  for (;;) {
    const { value, done } = await reader.read(new Uint8Array(buffer), { min: STEP });
    size += value?.byteLength ?? 0;
    if (done) break;
    buffer = value.buffer;
  }
  if (etag) sizes.set(etag, size);
  return size;
}

/**
 * The one range asked for, both ends included, or null for the whole file: none was asked for, it
 * makes no sense, there are several (which a server may ignore), or the file has changed since the
 * browser got the part it already holds (`If-Range`). A `start` at or past `size` can't be given.
 */
export function rangeOf(headers, etag, size) {
  const asked = /^bytes=(\d*)-(\d*)$/i.exec(headers.get('range')?.trim() ?? '');
  if (!asked || (!asked[1] && !asked[2])) return null;
  const held = headers.get('if-range');
  if (held !== null && (held !== etag || held.startsWith('W/'))) return null;
  // `-500` is the last 500 bytes; of none at all, nothing can be given.
  if (!asked[1]) return { start: Number(asked[2]) ? Math.max(0, size - Number(asked[2])) : size, end: size - 1 };
  const start = Number(asked[1]);
  const end = asked[2] ? Number(asked[2]) : Infinity;
  return end < start ? null : { start, end: Math.min(end, size - 1) };
}

/** `length` bytes of a body from `start` on, sent as they are read and never held whole. */
function partOf(body, start, length) {
  const { readable, writable } = new FixedLengthStream(length);
  const reader = body.getReader({ mode: 'byob' });
  const writer = writable.getWriter();
  const send = async () => {
    let skip = start;
    let left = length;
    let buffer = new ArrayBuffer(STEP);
    while (left > 0) {
      const { value, done } = await reader.read(new Uint8Array(buffer), { min: STEP });
      if (done && !value?.byteLength) throw new Error('The file ended before the part asked for.');
      const from = Math.min(skip, value.byteLength);
      skip -= from;
      const bytes = value.subarray(from, from + left);
      if (bytes.byteLength) {
        left -= bytes.byteLength;
        await writer.write(bytes);
        buffer = new ArrayBuffer(STEP);
      } else buffer = value.buffer; // only stepped over: nobody else holds it
    }
    await writer.close();
    await reader.cancel();
  };
  // A visitor who jumps again or leaves drops the connection: stop reading, there is no one to tell.
  send().catch(async (error) => {
    await Promise.allSettled([writer.abort(error), reader.cancel(error)]);
  });
  return readable;
}
