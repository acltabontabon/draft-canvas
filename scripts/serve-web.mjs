#!/usr/bin/env node
/*
 * Serves the staged build the way it is hosted, one port per origin:
 *
 *   :PORT     the site        (draftcanvas.dev, Cloudflare)
 *   :PORT+1   the editor      (app.draftcanvas.dev, Cloudflare)
 *
 * `vite preview` is close, but not close enough to be worth trusting for this: it answers a
 * directory without its trailing slash with a 404, where the host redirects to the slash form.
 * That matters because every build here uses a relative `base` — a page served without its
 * trailing slash would resolve its relative URLs one directory too high and they would 404.
 *
 * Like the host, it answers a request for part of a file with all of it, except where the site's own
 * Worker (www/cloudflare/site.js, as built into dist-web/) stands in front: that runs here too. When
 * this server gave out parts by itself, the live film could not be jumped about in and no test knew.
 *
 * Run through `npm run site:preview`, which builds, assembles and stages first.
 */

import { createReadStream, existsSync, openAsBlob, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, join, posix } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { parseJsonc } from './release-channel.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const staged = join(root, '.preview-web');
const cloudflare = join(root, 'dist-web', 'cloudflare');
const port = Number(process.argv[2] ?? 4174);

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.map': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.vtt': 'text/vtt; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.mp4': 'video/mp4',
  '.ico': 'image/x-icon',
};

if (!existsSync(staged)) {
  console.error('serve-web: .preview-web is missing — run `npm run site:preview`.');
  process.exit(1);
}

// The one thing site.js uses that only Cloudflare has: a stream that says its length beforehand.
globalThis.FixedLengthStream ??= class extends TransformStream {
  constructor() {
    super();
  }
};

/** The site's Worker and the paths it is asked for first, both as they would be deployed. */
const { default: worker } = await import(new URL('../dist-web/cloudflare/site.js', import.meta.url));
const first = parseJsonc(readFileSync(join(cloudflare, 'site.jsonc'), 'utf8')).assets.run_worker_first.map(
  (pattern) => new RegExp(`^${pattern.split('*').map((text) => text.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`),
);

/** Sends one file through the Worker. Like Cloudflare, the file it is given says no length. */
async function throughWorker(request, response, file, headers) {
  const ASSETS = { fetch: async () => new Response((await openAsBlob(file)).stream(), { headers }) };
  const asked = new Request(new URL(request.url, 'http://localhost'), { method: request.method, headers: request.headers });
  const answer = await worker.fetch(asked, { ASSETS });
  response.writeHead(answer.status, Object.fromEntries(answer.headers));
  if (!answer.body || request.method === 'HEAD') response.end();
  // A browser that jumps again drops the connection part-way, which is no fault of anybody's.
  else await pipeline(Readable.fromWeb(answer.body), response).catch(() => {});
}

/** One static host. `notFound` is the page a missing path gets, as each real host does it. */
function serve(root, notFound, workerFirst = []) {
  return createServer((request, response) => {
    let path;
    try {
      // A URL path, so POSIX on every platform: Windows' `normalize` turned `/` into `\`, and the
      // trailing-slash redirect below sent the browser to `\/`.
      path = posix.normalize(decodeURIComponent(new URL(request.url, 'http://localhost').pathname));
    } catch {
      // A stray `%` is a bad request, not a reason for the server to exit.
      response.writeHead(400).end('bad request');
      return;
    }
    // No climbing out of the staged tree, however the path is spelled.
    if (path.includes('..')) {
      response.writeHead(403).end('forbidden');
      return;
    }

    let file = join(root, path);
    if (existsSync(file) && statSync(file).isDirectory()) {
      if (!path.endsWith('/')) {
        response.writeHead(301, { location: `${path}/` }).end();
        return;
      }
      file = join(file, 'index.html');
    }

    if (!existsSync(file) || statSync(file).isDirectory()) {
      // Never the app shell: falling back to index.html would hide exactly the broken-link failures
      // this preview exists to surface.
      const page = notFound && join(root, notFound);
      if (page && existsSync(page)) {
        response.writeHead(404, { 'content-type': TYPES['.html'] });
        createReadStream(page).pipe(response);
      } else {
        response.writeHead(404, { 'content-type': 'text/plain' }).end('404');
      }
      return;
    }

    const { size, mtimeMs } = statSync(file);
    const headers = { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' };
    if (workerFirst.some((pattern) => pattern.test(path))) {
      void throughWorker(request, response, file, { ...headers, etag: `"${size}-${mtimeMs}"` }).catch((error) => {
        console.error(error);
        response.destroy(error);
      });
      return;
    }
    response.writeHead(200, { ...headers, 'content-length': size });
    createReadStream(file).pipe(response);
  });
}

serve(join(staged, 'site'), '404.html', first).listen(port);
serve(join(staged, 'app'), null).listen(port + 1, () => {
  console.log(`serve-web: site    http://localhost:${port}/`);
  console.log(`serve-web: editor  http://localhost:${port + 1}/`);
});
