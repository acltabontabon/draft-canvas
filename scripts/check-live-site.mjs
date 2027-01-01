#!/usr/bin/env node
// Asks the live site for part of its film, and fails unless exactly that part comes back: without it
// a browser can't jump to a part of the film, and plays it from the beginning instead. Only the live
// site can answer this. Cloudflare's static files ignore such a request, and the server the browser
// tests use once did not, so every test passed while nobody could jump.
//
//   node scripts/check-live-site.mjs [https://draftcanvas.dev/]
//
// Read-only and without credentials. Run it by hand after a production deploy: Cloudflare's Bot Fight
// Mode challenges GitHub's runners, so in a workflow it gets a 403 and never reaches the film.

import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const SITE = 'https://draftcanvas.dev/';

/** What is wrong with how `site` serves its film, or null. A site built without a film has none. */
export async function filmProblem(site = SITE, fetcher = fetch) {
  const ask = async (url, headers = {}) => {
    const response = await fetcher(url, { headers, cache: 'no-store', signal: AbortSignal.timeout(60_000) });
    return { status: response.status, range: response.headers.get('content-range'), bytes: new Uint8Array(await response.arrayBuffer()) };
  };
  const page = await ask(site);
  if (page.status !== 200) return `${site} answered ${page.status}.`;
  const html = new TextDecoder().decode(page.bytes);
  const address = /<source\b[^>]*?\s(?:data-)?src="([^"]+\.mp4)"/.exec(html);
  if (!address) return /<video\b/.test(html) ? 'The page has a film, but no address for it was found.' : null;

  const film = new URL(address[1], site).href;
  const whole = await ask(film);
  const size = whole.bytes.length;
  if (whole.status !== 200 || size < 4096) return `${film} answered ${whole.status} with ${size} bytes.`;
  const middle = Math.floor(size / 2);
  for (const [asked, start, end] of [
    ['bytes=0-', 0, size - 1],
    [`bytes=${middle}-${middle + 999}`, middle, middle + 999],
    [`bytes=${middle}-`, middle, size - 1],
  ]) {
    const part = await ask(film, { range: asked });
    if (part.status !== 206) return `Asked for ${asked} of ${film}, it answered ${part.status} with ${part.bytes.length} bytes, not that part (206).`;
    const range = `bytes ${start}-${end}/${size}`;
    if (part.range !== range) return `Asked for ${asked} of ${film}, it said ${part.range}, not ${range}.`;
    if (Buffer.compare(part.bytes, whole.bytes.subarray(start, end + 1)) !== 0) return `Asked for ${asked} of ${film}, it sent other bytes.`;
  }
  return null;
}

/** Tries again for a while: a deploy takes a moment to reach every Cloudflare location. */
async function main() {
  const site = process.argv[2] ?? SITE;
  for (let left = 6; ; left--) {
    const problem = await filmProblem(site).catch((error) => `${site} could not be read: ${error.message}`);
    if (!problem) break;
    if (left === 1) throw new Error(problem);
    console.log(`${problem} Trying again.`);
    await new Promise((resolve) => setTimeout(resolve, 10_000));
  }
  console.log(`${site} serves its film a part at a time.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`::error::${error.message}`);
    process.exitCode = 1;
  });
}
