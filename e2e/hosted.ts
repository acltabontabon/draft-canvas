import type { BrowserContext } from '@playwright/test';
import { existsSync, statSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';

/** The hosted channels' exact origins, as the editor tells them apart (`src/lib/channel.ts`). */
export const STABLE = 'https://app.draftcanvas.dev';
export const PREVIEW = 'https://preview.draftcanvas.dev';

/**
 * Serves the built editor (`dist/`) at both hosted origins, so a page really runs at
 * `https://preview.draftcanvas.dev` or `https://app.draftcanvas.dev`: its own origin, its own
 * storage, and the channel the editor reads from it. Nothing reaches the network; any other address
 * is refused. Service workers are left out (`serviceWorkers: 'block'`), since requests a worker makes
 * do not pass through the page's routes.
 */
export async function serveHosted(context: BrowserContext, dist = resolve('dist')): Promise<void> {
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== STABLE && url.origin !== PREVIEW) return route.abort('blockedbyclient');
    let path = decodeURIComponent(url.pathname);
    if (path.endsWith('/')) path += 'index.html';
    const file = resolve(join(dist, path));
    if (!file.startsWith(dist + sep) || !existsSync(file) || !statSync(file).isFile()) {
      return route.fulfill({ status: 404, body: 'not found' });
    }
    return route.fulfill({ path: file });
  });
}
