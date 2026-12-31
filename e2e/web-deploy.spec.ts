import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

/**
 * What has to be true of the published artifact, served the way it is hosted: the site and the
 * editor each at the root of an origin of their own (draftcanvas.dev, app.draftcanvas.dev).
 * scripts/serve-web.mjs gives each a port.
 *
 * These are failures a single root-served preview cannot see: an asset URL wrong by one directory,
 * the two bundles leaking into each other. They are about
 * behaviour and structure — deliberately not about the copy on the page, which is rewritten often
 * and is not what a test should be pinning down.
 */

const port = Number(process.env.DC_WEB_PORT ?? 4174);
const SITE = '/';
const APP = `http://localhost:${port + 1}/`;

test('the landing page is served at the root, and points at the editor\'s own address', async ({ page }) => {
  const failures: string[] = [];
  page.on('response', (response) => {
    if (response.status() >= 400) failures.push(`${response.status()} ${response.url()}`);
  });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));

  await page.goto(SITE);

  const hero = page.locator('#features');
  await expect(hero.getByRole('heading', { level: 1 })).toBeInViewport();
  // Whatever the page may say about 2.0 on the day it was built, a way into the editor and a way
  // to the downloads are on the first screen.
  await expect(hero.locator('.features-actions a').first()).toBeInViewport();
  await expect(hero.locator('.features-actions a[href="https://app.draftcanvas.dev/"]')).toHaveCount(1);
  await expect(hero.locator('.features-actions a[href="#download"]')).toHaveCount(1);

  // Every picture down the page is there, the size the page said it would be.
  const pictures = page.locator('.plate-figure img');
  await expect(pictures).toHaveCount(5);
  for (const picture of await pictures.all()) {
    await picture.scrollIntoViewIfNeeded();
    await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBe(2400);
    expect(await picture.evaluate((img: HTMLImageElement) => [img.width > 0, img.getAttribute('width'), img.getAttribute('height'), img.loading])).toEqual([true, '2400', '1500', 'lazy']);
  }
  expect(failures, 'nothing on the landing page 404s').toEqual([]);
  expect(errors).toEqual([]);
});

test('the editor is served at the root of its own origin, and survives a refresh', async ({ page }) => {
  const failures: string[] = [];
  page.on('response', (response) => {
    if (response.status() >= 400) failures.push(`${response.status()} ${response.url()}`);
  });

  await page.goto(APP);
  await expect(page.locator('#root')).not.toBeEmpty();

  await page.reload();
  await expect(page.locator('#root')).not.toBeEmpty();
  expect(failures, 'every chunk, style and asset resolves').toEqual([]);
});

/** Safari starts the app without waiting for the stylesheet, and took the unstyled page for a window 8 px tall. */
test('a first visit whose stylesheet comes late still finds room to draw', async ({ page }) => {
  let styled = false;
  await page.route(/\.css$/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 600));
    styled = true;
    await route.continue();
  });
  await page.goto(APP);
  await expect(page.getByRole('button', { name: /^Quick Draft\b/ }).first()).toBeVisible();
  expect(styled, 'the stylesheet was the late one').toBe(true);
  await expect(page.getByText('Made for a larger screen')).toHaveCount(0);
});

test("the editor registers its own service worker; the site registers none", async ({ page }) => {
  await page.goto(APP);
  // A poll over `page.evaluate`, not `waitForFunction`: the latter does not await an async predicate.
  const scopesNow = () =>
    page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).map((registration) => registration.scope));
  await expect.poll(async () => (await scopesNow()).length, { timeout: 30_000 }).toBeGreaterThan(0);
  for (const scope of await scopesNow()) expect(scope).toBe(APP);

  await page.goto(SITE);
  expect(await scopesNow(), 'the landing page has no worker of its own').toEqual([]);
});

test('an ordinary anchor stays on the landing page', async ({ page }) => {
  await page.goto(`${SITE}#features`);
  await expect(page).toHaveURL(/\/#features$/);
  await expect(page.locator('#features')).toBeVisible();
});

for (const colorScheme of ['dark', 'light'] as const) {
  test(`the landing page passes the accessibility scan at desktop width, ${colorScheme}`, async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.emulateMedia({ reducedMotion: 'reduce', colorScheme });
    await page.goto(SITE);
    const audit = await new AxeBuilder({ page }).include('main').exclude('#download').withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
    expect(audit.violations).toEqual([]);
  });
}

test('a connector runs from each picture to the next, and meets both', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(SITE);
  // The pencil sketch, then the five pictures: five connectors between six things.
  const ends = () =>
    page.evaluate(() => {
      const box = (node: Element) => node.getBoundingClientRect();
      const anchors = [...document.querySelectorAll('[data-wire-anchor]')].map(box);
      return [...document.querySelectorAll('.wire')].map((wire, index) => {
        const from = box(wire.querySelector('.wire-from')!);
        const head = box(wire.querySelector('.wire-head')!);
        const a = anchors[index]!;
        const b = anchors[index + 1]!;
        return {
          // Leaves from under the middle of one picture, or from under its words where they are below it.
          leaves: Math.abs((from.left + from.right) / 2 - (a.left + a.right) / 2) <= 2 && from.top >= a.bottom,
          // Arrives over the middle of the next, its point a few pixels clear of the frame.
          arrives: Math.abs((head.left + head.right) / 2 - (b.left + b.right) / 2) <= 2 && b.top - head.bottom >= 0 && b.top - head.bottom <= 16,
          bends: box(wire.querySelector('.wire-line')!).width > 40,
        };
      });
    });
  expect(await ends()).toEqual(Array.from({ length: 5 }, () => ({ leaves: true, arrives: true, bends: true })));
  await expect(page.locator('.wire-caption')).toHaveText(['becomes', 'checked against', 'opens into', 'told as', 'kept by you']);

  // Stacked, each is the short drop between two plates, and still meets both.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(async () => (await ends()).every((wire) => wire.leaves && wire.arrives && !wire.bends)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'nothing is wider than a phone').toBe(true);
});

test('a connector draws itself once, when it is reached', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(SITE);
  const drawn = page.locator('.wire.is-drawn');
  expect(await drawn.count()).toBeLessThan(5);
  await page.locator('.plate').last().scrollIntoViewIfNeeded();
  await expect(page.locator('.wire').last()).toHaveClass(/is-drawn/);
  await expect(page.locator('.plate').last()).toHaveClass(/is-seen/);
});

/**
 * The film is on the page only when the site was built with one (www/scripts/film.mjs). Until then
 * there is no room for it and no link to it, and what follows about playing it has nothing to ask.
 */
const hasFilm = async (page: Page) => (await page.locator('#film').count()) > 0;

test('the film is all there, or not there at all', async ({ page, request }) => {
  await page.goto(SITE);
  if (!(await hasFilm(page))) {
    await expect(page.locator('a[href="#film"], [data-film-jump], video')).toHaveCount(0);
    return;
  }
  const film = page.locator('#film video');
  // The film's own address is held in `data-src` until it is asked for.
  const source = film.locator('source');
  for (const url of [(await source.getAttribute('data-src')) ?? (await source.getAttribute('src')), await film.locator('track').getAttribute('src'), await film.getAttribute('poster')]) {
    expect((await request.head(new URL(url!, page.url()).href)).status(), url!).toBe(200);
  }
  // A way to it from the first screen, and from each of the five stories to its part.
  await expect(page.locator('#features a[href="#film"]')).toBeInViewport();
  await expect(page.locator('.plate a[href="#film"]')).toHaveCount(5);
  const starts = await page.locator('#film [data-film-step]').evaluateAll((steps) => steps.map((step) => Number((step as HTMLElement).dataset.filmStep)));
  expect(starts).toHaveLength(6);
  expect(starts, 'each part starts after the one before').toEqual([...starts].sort((a, b) => a - b));
  expect(new Set(starts).size).toBe(6);
});

test('a link to a part of the film goes there and starts it at that part', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const fetched: string[] = [];
  page.on('request', (request) => { if (request.url().endsWith('.mp4')) fetched.push(request.url()); });
  await page.goto(SITE);
  test.skip(!(await hasFilm(page)), 'this build has no film');
  const film = page.locator('#film video');
  // Nothing of the film is fetched or playing until it is wanted.
  expect(await film.evaluate((video: HTMLVideoElement) => video.paused && video.currentTime === 0)).toBe(true);
  expect(fetched).toEqual([]);
  const link = page.locator('.plate a[href="#film"]').nth(2);
  const at = Number(await link.getAttribute('data-film-jump'));
  await link.click();
  await expect(page).toHaveURL(SITE + '#film');
  await expect(page.locator('#film .film-stage')).toBeInViewport({ ratio: 0.5 });
  await expect.poll(() => film.evaluate((video: HTMLVideoElement) => (video.paused ? -1 : video.currentTime))).toBeGreaterThanOrEqual(at);
  await expect(page.locator('#film [aria-current="step"]')).toHaveAttribute('data-film-step', String(at));
});

test('a film scrolled to on a busy page plays on', async ({ page }) => {
  // A busy page hands an observer several looks at once: "just coming into view", then "in view".
  // When it does is the browser's business, so the film's are kept from it and handed over here.
  await page.addInitScript(() => {
    const Native = window.IntersectionObserver;
    window.IntersectionObserver = class extends Native {
      constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        super((looks, observer) => {
          if (!looks[0]!.target.matches('[data-film]')) { callback(looks, observer); return; }
          const look = (intersectionRatio: number) => ({ intersectionRatio }) as IntersectionObserverEntry;
          Object.assign(window, { lookTwice: () => callback([look(0.1), look(0.7)], observer) });
        }, options);
      }
    };
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(SITE);
  test.skip(!(await hasFilm(page)), 'this build has no film');
  await page.waitForFunction(() => 'lookTwice' in window);
  await page.locator('.plate a[href="#film"]').nth(2).click();
  const paused = () => page.locator('#film video').evaluate((video: HTMLVideoElement) => video.paused);
  await expect.poll(paused).toBe(false);
  await page.evaluate(() => (window as unknown as { lookTwice: () => void }).lookTwice());
  expect(await paused()).toBe(false);
});

test('the film never starts by itself, and stops when it is scrolled away', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(SITE);
  test.skip(!(await hasFilm(page)), 'this build has no film');
  const film = page.locator('#film video');
  const stage = page.locator('#film .film-stage');
  await stage.scrollIntoViewIfNeeded();
  await page.waitForTimeout(600);
  expect(await film.evaluate((video: HTMLVideoElement) => video.paused)).toBe(true);
  await page.getByRole('button', { name: 'Play the film' }).click();
  await expect.poll(() => film.evaluate((video: HTMLVideoElement) => !video.paused)).toBe(true);
  // Out of sight it waits, and carries on when it is looked at again.
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect.poll(() => film.evaluate((video: HTMLVideoElement) => video.paused)).toBe(true);
  await stage.scrollIntoViewIfNeeded();
  await expect.poll(() => film.evaluate((video: HTMLVideoElement) => !video.paused)).toBe(true);
  // Paused by the visitor, it stays paused.
  await page.getByRole('button', { name: 'Pause the film' }).click();
  await page.evaluate(() => window.scrollTo(0, 0));
  await stage.scrollIntoViewIfNeeded();
  await page.waitForTimeout(600);
  expect(await film.evaluate((video: HTMLVideoElement) => video.paused)).toBe(true);
});

test('when the film ends, the stage points on to the ways in', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(SITE);
  test.skip(!(await hasFilm(page)), 'this build has no film');
  const film = page.locator('#film video');
  await page.locator('#film .film-stage').scrollIntoViewIfNeeded();
  // From the keyboard, so focus is on the stage's own control when it ends (a click does not
  // focus a button in WebKit).
  await page.getByRole('button', { name: 'Play the film' }).focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => film.evaluate((video: HTMLVideoElement) => !video.paused && video.readyState > 0)).toBe(true);
  await film.evaluate((video: HTMLVideoElement) => { video.currentTime = video.duration - 0.2; });
  const end = page.locator('#film .film-end');
  await expect(end).toBeVisible({ timeout: 15_000 });
  await expect(end.getByRole('link', { name: 'Now draw yours' })).toHaveAttribute('href', '#start');
  await expect(page.locator('#start')).toHaveCount(1);
  await expect(end.getByRole('button', { name: 'Watch again' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(end).toBeHidden();
  await expect(page.locator('#film .film-toggle')).toBeFocused();
  await expect.poll(() => film.evaluate((video: HTMLVideoElement) => !video.paused && video.currentTime < 5)).toBe(true);
});

test('the film keeps the viewer’s sound choice when jumping to a part', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(SITE);
  test.skip(!(await hasFilm(page)), 'this build has no film');
  const film = page.locator('#film video');
  await page.locator('#film .film-stage').scrollIntoViewIfNeeded();
  await page.getByRole('button', { name: 'Turn the sound off' }).click();
  const part = page.locator('#film [data-film-step]').nth(1);
  const at = Number(await part.getAttribute('data-film-step'));
  await part.click();
  await expect.poll(() => film.evaluate((video: HTMLVideoElement) => (video.paused ? -1 : video.currentTime))).toBeGreaterThanOrEqual(at);
  await expect(page.getByRole('button', { name: 'Turn the sound on' })).toBeVisible();
  expect(await film.evaluate((video: HTMLVideoElement) => video.muted && video.textTracks[0]?.mode === 'showing')).toBe(true);
});

test.describe('the landing page with scripting disabled', () => {
  test.use({ javaScriptEnabled: false });

  test('everything is on the page, and the downloads are available inline', async ({ page }) => {
    await page.goto(SITE);
    // Nothing waits on a script to be shown: every plate's words and picture are there to read.
    for (const plate of await page.locator('.plate').all()) {
      await plate.scrollIntoViewIfNeeded();
      await expect(plate.getByRole('heading', { level: 2 })).toBeVisible();
      await expect(plate.locator('.plate-figure')).toHaveCSS('opacity', '1');
    }
    if (await hasFilm(page)) {
      await expect(page.locator('#film video')).toHaveAttribute('controls', '');
      await expect(page.locator('#film .film-toggle')).toBeHidden();
    }
    await page.locator('#features a[href="#download"]').first().click();
    await expect(page).toHaveURL(`${SITE}#download`);
    await expect(page.locator('#targets a')).toHaveCount(3);
    await expect(page.locator('#targets a').first()).toBeVisible();
    await expect(page.locator('#download [data-close]')).toBeHidden();
  });
});

test('the two bundles stay apart', async ({ page }) => {
  await page.goto(SITE);
  const siteAssets = await page.evaluate(() =>
    [...document.querySelectorAll('script[src], link[rel="stylesheet"]')].map(
      (node) => node.getAttribute('src') ?? node.getAttribute('href') ?? '',
    ),
  );
  expect(siteAssets.every((url) => url.startsWith('./') || url.startsWith('/'))).toBe(true);

  await page.goto(APP);
  const editorAssets = await page.evaluate(() =>
    [...document.querySelectorAll('script[src], link[rel="stylesheet"]')].map(
      (node) => node.getAttribute('src') ?? node.getAttribute('href') ?? '',
    ),
  );
  // Every asset from the editor's own origin, none of them climbing out of its own build. Written
  // relative in the page; a lazy chunk's stylesheet is added later by Vite's preload, resolved
  // against the chunk's own address, so it arrives absolute but on the same origin.
  for (const url of editorAssets) {
    expect(url.startsWith('..'), `${url} reaches out of the editor`).toBe(false);
    const resolved = new URL(url, APP);
    expect(resolved.origin, `${url} loads from another origin`).toBe(new URL(APP).origin);
    expect(resolved.pathname.startsWith(new URL(APP).pathname), `${url} reaches out of the editor`).toBe(true);
  }
});

test('a path the site does not have gets its 404 page', async ({ page }) => {
  const response = await page.goto('/no-such-page/');
  expect(response?.status()).toBe(404);
  await expect(page.getByRole('link', { name: 'Open the editor' })).toHaveAttribute('href', 'https://app.draftcanvas.dev/');
});

test('the editor asks not to be indexed as a second landing page', async ({ page }) => {
  await page.goto(APP);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  // Off a release tag the editor here is the latest release, which can predate a change of
  // address, so this asks only that it never claims the landing page's place. The exact address
  // is pinned against the current source in tests/site-isolation.test.ts.
  const canonical = await page.locator('link[rel="canonical"]').getAttribute('href');
  expect(canonical).toMatch(/^https:\/\//);
  expect(canonical).not.toBe('https://draftcanvas.dev/');

  await page.goto(SITE);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://draftcanvas.dev/');
});

test.describe('the documentation', () => {
  /*
   * docs/ rendered into pages by www/scripts/docs.mjs. The build already refuses a link to a page,
   * section or image it did not publish; this checks the other half — that what it published is
   * where those links say, as it is served, which a build cannot see.
   */
  const DOCS = `${SITE}docs/`;
  const START = `${DOCS}getting-started/`;

  test('every page, and everything it links to on this site, is there', async ({ page }) => {
    const failures: string[] = [];
    page.on('response', (response) => {
      if (response.status() >= 400) failures.push(`${response.status()} ${response.url()}`);
    });

    const pages = new Set<string>([START]);
    const visited = new Set<string>();
    const elsewhere = new Set<string>();
    while (visited.size < pages.size) {
      const next = [...pages].find((path) => !visited.has(path))!;
      visited.add(next);
      await page.goto(next);
      await expect(page.locator('h1')).toBeVisible();
      const targets = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLAnchorElement | HTMLImageElement>('a[href], img[src]')]
          .map((node) => ('href' in node ? node.href : node.src))
          .filter((url) => new URL(url).origin === location.origin),
      );
      for (const target of targets) {
        const { pathname } = new URL(target);
        if (pathname.startsWith(DOCS) && pathname.endsWith('/')) pages.add(pathname);
        else elsewhere.add(pathname);
      }
    }

    expect(visited.size, 'every guide and the published references').toBeGreaterThan(10);
    for (const path of elsewhere) {
      const response = await page.request.get(path);
      expect(response.status(), path).toBe(200);
    }
    expect(failures, 'no page, stylesheet or screenshot 404s').toEqual([]);
  });

  test('is reached from the landing page, and finds its way around', async ({ page }) => {
    await page.goto(SITE);
    await page.getByRole('navigation', { name: 'Resources' }).getByRole('link', { name: 'Docs', exact: true }).click();
    await expect(page).toHaveURL(START);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Getting started');
    const sidebar = page.getByRole('navigation', { name: 'Documentation' });
    await expect(sidebar.getByRole('link', { name: 'Getting started' })).toHaveAttribute('aria-current', 'page');
    // Styled, not merely served: a stylesheet that 404'd leaves the body transparent.
    await expect(page.locator('body')).toHaveCSS('background-color', /rgb\(/);

    await expect(page.getByRole('link', { name: 'Open web editor' })).toHaveAttribute('href', 'https://app.draftcanvas.dev/');
  });

  test('redirects the old docs home and opens the current topic in the sidebar', async ({ page }) => {
    await page.goto(DOCS);
    await expect(page).toHaveURL(START);
    const sidebar = page.getByRole('navigation', { name: 'Documentation' });
    await expect(sidebar.locator('details[open]')).toHaveCount(0);
    await sidebar.getByText('Save and share', { exact: true }).click();
    await sidebar.getByRole('link', { name: 'Saving and sharing', exact: true }).click();
    await expect(sidebar.locator('details[open] > summary')).toHaveText('Save and share');
    await expect(sidebar.getByRole('link', { name: 'Saving and sharing', exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(sidebar.getByRole('link', { name: 'Shapes and connectors', exact: true })).toBeHidden();
  });

  test('searches guide text locally and opens the matching section', async ({ page }) => {
    await page.goto(`${DOCS}shapes-and-connectors/`);
    await page.getByRole('button', { name: 'Search documentation' }).click();
    const search = page.getByRole('searchbox', { name: 'Search documentation' });
    const results = page.getByRole('region', { name: 'Search results' });
    await search.fill('Fulfilment worker');
    const match = results.getByRole('link', { name: /Draw Service.*Queue.*Worker/ });
    await expect(match).toBeVisible();
    await search.fill('zzznosuchdoc');
    await expect(results.getByRole('status')).toHaveText('No results. Try a different term.');
    await search.press('Escape');
    await expect(results).toBeHidden();
    await page.getByRole('button', { name: 'Search documentation' }).click();

    await search.fill('Fulfilment worker');
    await match.click();
    await expect(page).toHaveURL(/\/docs\/getting-started\/#draw-service--queue--worker$/);
  });

  test('opens search from a guide and follows a reference result on the site', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${DOCS}getting-started/`);
    const trigger = page.getByRole('button', { name: 'Search documentation' });
    const dialog = page.getByRole('dialog', { name: 'Search documentation' });
    const search = dialog.getByRole('searchbox');
    await trigger.click();
    await expect(search).toBeFocused();
    await search.fill('Privacy and security');
    const reference = dialog.getByRole('link', { name: 'Privacy and security', exact: true });
    await expect(reference).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
    await trigger.click();
    await reference.click();
    await expect(page).toHaveURL(`${DOCS}privacy/`);
    await expect(page.getByRole('heading', { level: 1, name: 'Privacy and security' })).toBeVisible();
  });

  test('links directly to Privacy and security with private vulnerability reporting', async ({ page }) => {
    await page.goto(START);
    const sidebar = page.getByRole('navigation', { name: 'Documentation' });
    const privacy = sidebar.getByRole('link', { name: 'Privacy and security', exact: true });
    // A group of the sidebar with more than one page is folded until one of its pages is open.
    const group = sidebar.locator('details:not([open])', { has: page.locator('a[href$="/privacy/"]') });
    if (await group.count()) await group.locator('summary').click();
    await expect(privacy).toBeVisible();
    await privacy.click();
    await expect(page).toHaveURL(`${DOCS}privacy/`);
    await expect(page.getByRole('link', { name: 'Report a vulnerability privately' })).toHaveAttribute(
      'href', 'https://github.com/acltabontabon/draft-canvas/security/advisories/new',
    );
    await page.goto(`${DOCS}security/`);
    await expect(page).toHaveURL(`${DOCS}privacy/`);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByText('All docs', { exact: true }).click();
    await expect(privacy).toBeVisible();
    await expect(privacy).toHaveAttribute('aria-current', 'page');
  });

  test('omits unpublished documents from navigation, search, and public routes', async ({ page }) => {
    await page.goto(START);
    const sidebar = page.getByRole('navigation', { name: 'Documentation' });
    await expect(sidebar.getByText('Contributing and maintenance')).toHaveCount(0);
    const unpublished = [
      ['changelog', 'Changelog'],
      ['contributing', 'Contributing'],
      ['releases', 'Releases'],
      ['semantics', 'Semantics'],
      ['schema', 'Document schema'],
      ['mermaid-import', 'Mermaid import'],
      ['architecture', 'Architecture'],
      ['performance', 'Performance'],
      ['agent-integration', 'Agent integration'],
      ['evolution', 'Canvas Evolution: design and security'],
    ] as const;
    for (const [, title] of unpublished) {
      await expect(sidebar.getByRole('link', { name: title, exact: true })).toHaveCount(0);
    }
    await page.getByRole('button', { name: 'Search documentation' }).click();
    const search = page.getByRole('searchbox');
    const results = page.getByRole('region', { name: 'Search results' });
    for (const [slug, title] of unpublished) {
      await search.fill(title);
      await expect(results).toBeVisible();
      await expect(results.locator(`a[href*="/docs/${slug}/"]`)).toHaveCount(0);
      expect((await page.request.get(`${DOCS}${slug}/`)).status()).toBe(404);
    }
  });

  test('serves guide search under the same policy as the landing page', async ({ page }) => {
    await page.goto(`${DOCS}getting-started/`);
    await expect(page.locator('meta[http-equiv="Content-Security-Policy"]')).toHaveAttribute(
      'content',
      /connect-src 'none'/,
    );
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://draftcanvas.dev/docs/getting-started/');
  });
});
