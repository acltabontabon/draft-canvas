/**
 * Records a presentation from start to finish, for a before/after comparison of two builds.
 *
 *   npx tsx e2e/story-evidence.ts --dist <built dist> --label before --out <directory>
 *   npx tsx e2e/story-evidence.ts --dist dist --label after --out <directory>
 *   npx tsx e2e/story-evidence.ts --url http://localhost:5180 --label after --out <directory>
 *
 * It is not a test and is not run by `npm test` or `npm run e2e`. It opens a diagram file (by
 * default two of the starters pinned for the browser journeys, `--files` for others), presents its
 * first flow and steps through it with real keys, the way a presenter would, and keeps a video of
 * the whole thing and a picture of the opening, of each step at rest and of the end. With `ffmpeg`
 * on the path it also writes a GIF beside each video; without it the WebM is what there is.
 *
 * Like `benchmark/interaction/presenting.ts`, it asks only for what any build has had since Present
 * existed (the mode on the editor, the bar's count, the picker's rows), so a build made before a
 * change to the presentation and one made after are recorded by the same script.
 *
 * `--dist` is served from this process on a port of its own, on this machine only. Nothing here
 * leaves it: where the recordings go afterwards is the person's to decide.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { basename, extname, join, resolve } from 'node:path';
import { chromium, type Page } from '@playwright/test';

function flag(name: string): string | undefined {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? undefined : process.argv[at + 1];
}

/** Progress, on the terminal that ran this. */
function say(line: string): void {
  process.stdout.write(`${line}\n`);
}

const VIEWPORT = { width: 1440, height: 900 };
const PINNED = join('e2e', 'fixtures', 'starters', 'starters', 'architectures');
/** The diagrams presented: files, opened the way anyone opens one. */
const FILES = (flag('files') ?? [join(PINNED, 'bff', 'bff.draftcanvas'), join(PINNED, 'event-driven', 'event-driven.draftcanvas')].join(','))
  .split(',')
  .map((file) => file.trim())
  .filter(Boolean);
const THEMES = (flag('themes') ?? 'light,dark').split(',').filter((theme): theme is 'light' | 'dark' => theme === 'light' || theme === 'dark');
/** How long a step is left on screen once it has come to rest, so a recording can be read. */
const HOLD_MS = 900;

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
  '.wasm': 'application/wasm',
};

/** Every file under a folder, by the address it is served at. */
function filesUnder(root: string): Map<string, string> {
  const found = new Map<string, string>();
  const walk = (folder: string, at: string) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(join(folder, entry.name), `${at}${entry.name}/`);
      else if (entry.isFile()) found.set(`${at}${entry.name}`, join(folder, entry.name));
    }
  };
  walk(root, '/');
  return found;
}

/**
 * A built `dist`, served to this machine alone. The folder is listed once, and a request is
 * answered only by looking its address up in that list: nothing a request says is ever made into
 * a path, so there is no address that reaches a file outside the folder.
 */
async function serve(dist: string): Promise<{ url: string; server: Server }> {
  const root = resolve(dist);
  const files = filesUnder(root);
  if (!files.has('/index.html')) throw new Error(`No index.html in ${root}: build it first.`);
  const server = createServer((request, response) => {
    const asked = (request.url ?? '/').split('?')[0]!;
    const file = files.get(asked === '/' ? '/index.html' : asked);
    if (!file) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    response.end(readFileSync(file));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('The server has no port.');
  return { url: `http://127.0.0.1:${address.port}`, server };
}

/**
 * The camera has held still and nothing on the canvas is still animating.
 *
 * Handed to the page as text: `tsx` wraps a function that has named functions inside it in a
 * helper of its own (`__name`), which the page does not have.
 */
const AT_REST = `new Promise((done) => {
  let last = null;
  let still = 0;
  const moving = () =>
    document.getAnimations().some((animation) => {
      const effect = animation.effect;
      const target = effect && effect.target;
      return (
        animation.playState === 'running' &&
        target instanceof Element &&
        target.closest('.react-flow') !== null &&
        effect.getComputedTiming().iterations !== Infinity
      );
    });
  const tick = () => {
    const viewport = document.querySelector('.react-flow__viewport');
    const now = viewport ? viewport.style.transform : '';
    still = now === last && !moving() ? still + 1 : 0;
    last = now;
    if (still >= 8) done();
    else requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})`;

async function atRest(page: Page): Promise<void> {
  await page.evaluate(AT_REST);
}

/** "Step 3 / 7", "3 / 7" or "7 steps": how many steps the bar says the flow has. */
async function stepsOf(page: Page): Promise<number> {
  const text = (await page.locator('.dc-explain-count').first().textContent()) ?? '';
  const numbers = text.match(/\d+/g)?.map(Number) ?? [];
  return numbers.length === 0 ? 0 : numbers[numbers.length - 1]!;
}

async function record(base: string, out: string, label: string, file: string, theme: 'light' | 'dark'): Promise<void> {
  const name = `${label}-${basename(file, extname(file)).toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${theme}`;
  const browser = await chromium.launch();
  const context = await browser.newContext({
    baseURL: base,
    viewport: VIEWPORT,
    colorScheme: theme,
    recordVideo: { dir: join(out, 'raw'), size: VIEWPORT },
  });
  const page = await context.newPage();
  try {
    await page.goto('/');
    const input = page.locator('input[type="file"]').first();
    await input.waitFor({ state: 'attached' });
    await input.setInputFiles({ name: basename(file), mimeType: 'application/json', buffer: readFileSync(file) });
    await page.locator('.dc-editor').waitFor();
    await atRest(page);
    await page.waitForTimeout(HOLD_MS);
    await page.screenshot({ path: join(out, `${name}-0-editor.png`) });

    await page.keyboard.press('ControlOrMeta+Enter');
    await page.locator('.dc-editor[data-mode="present"]').waitFor();
    await page.locator('.dc-explain-count, .dc-flow-picker').first().waitFor();
    if ((await page.locator('.dc-explain-count').count()) === 0) {
      await page.waitForTimeout(HOLD_MS);
      await page.screenshot({ path: join(out, `${name}-1-picker.png`) });
      await page.locator('.dc-flow-picker [role="menuitemradio"]').first().click();
      await page.locator('.dc-explain-count').first().waitFor();
    }
    await atRest(page);
    await page.waitForTimeout(HOLD_MS * 2);
    await page.screenshot({ path: join(out, `${name}-2-opening.png`) });

    const steps = await stepsOf(page);
    for (let step = 1; step <= steps; step += 1) {
      await page.keyboard.press('ArrowRight');
      await atRest(page);
      await page.waitForTimeout(HOLD_MS);
      await page.screenshot({ path: join(out, `${name}-3-step-${String(step).padStart(2, '0')}.png`) });
    }
    await page.keyboard.press('ArrowRight');
    await atRest(page);
    await page.waitForTimeout(HOLD_MS * 2);
    await page.screenshot({ path: join(out, `${name}-4-closing.png`) });

    await page.keyboard.press('Escape');
    await page.locator('.dc-editor[data-mode="edit"]').waitFor();
    await atRest(page);
    await page.waitForTimeout(HOLD_MS);
    await page.screenshot({ path: join(out, `${name}-5-back.png`) });
    say(`${name}: ${steps} steps`);
  } finally {
    const video = page.video();
    await context.close();
    await browser.close();
    const raw = video ? await video.path() : null;
    if (raw && existsSync(raw)) {
      const webm = join(out, `${name}.webm`);
      renameSync(raw, webm);
      toGif(webm, join(out, `${name}.gif`));
    }
  }
}

/** A GIF beside the video, where `ffmpeg` is installed. Called by argument list, never through a shell. */
function toGif(webm: string, gif: string): void {
  const made = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', webm, '-vf', 'fps=12,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=bayer', gif], { stdio: 'inherit' });
  if (made.error || made.status !== 0) say(`  (no GIF for ${webm}: ffmpeg is not available or refused it)`);
}

async function main(): Promise<void> {
  const out = resolve(flag('out') ?? 'story-evidence');
  const label = flag('label') ?? 'after';
  const dist = flag('dist');
  const url = flag('url');
  if (!dist && !url) throw new Error('Give --dist <built dist> or --url <a running editor>.');
  mkdirSync(join(out, 'raw'), { recursive: true });
  const served = dist ? await serve(dist) : null;
  try {
    for (const file of FILES) for (const theme of THEMES) await record(served?.url ?? url!, out, label, resolve(file), theme);
  } finally {
    served?.server.close();
  }
  say(`Kept in ${out}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
