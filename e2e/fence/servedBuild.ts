import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';

/**
 * One origin, one build at a time: the way a deploy replaces the app at app.draftcanvas.dev. The
 * folder served is swapped with `use()`, so tabs already open keep running the build they loaded
 * while every new request (a new tab, a reload, the service worker's update check) gets the new one.
 *
 * Builds come from `scripts/fence-builds.mjs`.
 */

export const FENCE_BUILDS = resolve('node_modules/.cache/draft-canvas-fence');

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
};

export interface ServedBuild {
  readonly origin: string;
  /** Serve this build from now on: `v1.1.0`, `v1.9.4`, `v1.22.1` or `current`. */
  use(build: string): void;
  /** Requests answered since the last `use`, by path: what the network actually saw. */
  readonly requests: string[];
  close(): Promise<void>;
}

export function buildPath(build: string): string {
  return join(FENCE_BUILDS, build);
}

export function buildsReady(builds: string[]): boolean {
  return builds.every((build) => existsSync(join(buildPath(build), 'index.html')));
}

export async function serveBuilds(port: number): Promise<ServedBuild> {
  let root = '';
  const requests: string[] = [];
  const server: Server = createServer((request, response) => {
    const path = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
    requests.push(path);
    let file = normalize(join(root, path));
    if (!root || !file.startsWith(root)) {
      response.writeHead(404).end();
      return;
    }
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!existsSync(file)) {
      response.writeHead(404, { 'Cache-Control': 'no-store' }).end();
      return;
    }
    // Revalidated every time, as a static host answers a deploy that just changed the files.
    response.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' });
    createReadStream(file).pipe(response);
  });
  await new Promise<void>((done) => server.listen(port, '127.0.0.1', done));
  return {
    origin: `http://localhost:${port}`,
    requests,
    use(build: string) {
      const next = buildPath(build);
      if (!existsSync(join(next, 'index.html'))) throw new Error(`No build of ${build}: run node scripts/fence-builds.mjs`);
      root = next;
      requests.length = 0;
    },
    close: () => new Promise<void>((done) => server.close(() => done())),
  };
}
