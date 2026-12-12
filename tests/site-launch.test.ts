// @vitest-environment node
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error -- a plain script of the site's build
import { checkFilm, fillFilm, FILM_FILES, readFilm } from '../www/scripts/film.mjs';
// @ts-expect-error -- a plain script of the site's build
import { fillLaunchCopy, launchCopy, siteState, STATES } from '../www/scripts/siteState.mjs';

const WWW = join(import.meta.dirname, '..', 'www');
const page = readFileSync(join(WWW, 'index.html'), 'utf8');

describe('what the landing page may say about 2.0', () => {
  const state = (version: string, env: Record<string, string> = {}, override = 'auto') => siteState({ version, env, override });

  it('is released only once the app itself is a stable 2.0 or later', () => {
    expect(state('2.0.0')).toBe('released');
    expect(state('2.3.1', { DC_PREVIEW_VERSION: '2.4.0-beta.1' })).toBe('released');
    expect(state('3.0.0')).toBe('released');
    expect(state('2.0.0-rc.1')).toBe('upcoming');
    expect(state('1.22.1')).toBe('upcoming');
    expect(state('not a version')).toBe('upcoming');
  });

  it('is in Preview only while the deploy says a 2.x is live there, and the override allows it', () => {
    expect(state('1.22.1', { DC_PREVIEW_VERSION: '2.0.0-beta.1' })).toBe('preview');
    expect(state('2.0.0-rc.1', { DC_PREVIEW_VERSION: '2.0.0-rc.1' })).toBe('preview');
    expect(state('1.22.1', { DC_PREVIEW_VERSION: '2.0.0-beta.1' }, 'hidden')).toBe('upcoming');
    // A Preview of something that is not 2.0 says nothing about 2.0.
    expect(state('1.22.1', { DC_PREVIEW_VERSION: '1.23.0-beta.1' })).toBe('upcoming');
    expect(state('1.22.1', { DC_PREVIEW_VERSION: '"><script>' })).toBe('upcoming');
  });

  it('can be picked by hand, to look at each one', () => {
    for (const picked of STATES) expect(state('1.22.1', { DC_SITE_STATE: picked }, 'hidden')).toBe(picked);
    expect(state('1.22.1', { DC_SITE_STATE: 'shipped' })).toBe('upcoming');
  });

  it('says no more than is true in each state', () => {
    const released = launchCopy('released', '2.0.0');
    expect(released.eyebrow).toBe('Draft Canvas 2.0');
    expect(released.actions).toContain('href="https://app.draftcanvas.dev/"');
    expect(released.actions).not.toContain('preview.draftcanvas.dev');
    expect(released.note + released.closing).toBe('');

    const preview = launchCopy('preview', '1.22.1');
    expect(preview.eyebrow).toContain('in Preview');
    // Preview is the way in to 2.0; Stable is still offered, under its own version.
    expect(preview.actions.indexOf('https://preview.draftcanvas.dev/')).toBeLessThan(preview.actions.indexOf('https://app.draftcanvas.dev/'));
    expect(preview.actions).toContain('Open Stable 1.22.1');
    expect(preview.actions).toContain('Download Stable 1.22.1');
    expect(preview.note).toBe('Preview keeps its diagrams apart from Stable.');

    const upcoming = launchCopy('upcoming', '1.22.1');
    expect(upcoming.eyebrow).toContain('coming soon');
    expect(upcoming.actions).not.toContain('preview.draftcanvas.dev');
    expect(upcoming.note).toContain('2.0 is on its way.');
    expect(upcoming.note).toContain('1.22.1');
    // No date, and nothing that says it has arrived.
    for (const copy of [preview, upcoming]) {
      const said = Object.values(copy).join(' ');
      expect(said).not.toMatch(/\b20\d\d\b|released|is here|now available|out now/i);
    }
  });

  it('names a version only when it reads as one', () => {
    const copy = launchCopy('preview', '"><script>');
    expect(Object.values(copy).join(' ')).not.toContain('script');
    expect(copy.actions).toContain('Open Stable<');
  });

  it('fills every place the page keeps for it, in every state', () => {
    for (const picked of STATES) {
      const html = fillLaunchCopy(page, launchCopy(picked, '1.22.1'));
      expect(html).not.toMatch(/__SITE_|<!-- site:/);
      expect(html).toContain(`<title>${launchCopy(picked, '1.22.1').title}</title>`);
      // The ways in are offered at the top and again at the foot.
      expect(html.split('data-download>Download').length).toBeGreaterThanOrEqual(3);
    }
  });
});

describe('the landing page’s copy', () => {
  const words = page.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ');

  it('keeps to the voice: no exclamation marks, none of the words that oversell', () => {
    expect(words).not.toContain('!');
    expect(words).not.toMatch(/\b(powerful|seamless|revolutionary|effortless|supercharge|unlock|robust|next-generation|game-changing|simply|just)\b/i);
  });

  it('does not say an agent’s change waits for review: only a proposal does', () => {
    expect(words).not.toMatch(/reviewed before it lands/i);
    expect(words).toContain('ask for a proposal to review first');
  });

  it('tells the five stories by name, in order, each with a picture for either theme', () => {
    const titles = [...page.matchAll(/<h2 id="\w+-title">([^<]+)<\/h2>/g)].map((match) => match[1]);
    expect(titles.slice(0, 5)).toEqual(['Start with a thought.', 'Ground it in your code.', 'See the whole system.', 'Tell its story.', 'Yours, all the way down.']);
    for (const name of ['01-freeform', '02-grounded', '03-aware', '04-present', '05-yours']) {
      for (const theme of ['dark', 'light']) expect(() => readFileSync(join(WWW, 'public', 'stories', `${name}-${theme}.webp`))).not.toThrow();
      expect(page).toContain(`srcset="./stories/${name}-light.webp" media="(prefers-color-scheme: light)"`);
      expect(page).toContain(`src="./stories/${name}-dark.webp" width="2400" height="1500" loading="lazy" decoding="async"`);
    }
  });
});

describe('the film’s place on the landing page', () => {
  const chapters = (times: number[]) => times.map((at, index) => ({ name: `Part ${index + 1}`, label: `P${index + 1}`, at }));
  const filmDir = (files: string[]) => {
    const dir = join(mkdtempSync(join(tmpdir(), 'dc-site-film-')), 'film');
    mkdirSync(dir);
    for (const file of files) writeFileSync(join(dir, file), '');
    return dir;
  };
  const filmJson = (film: unknown) => {
    const file = join(mkdtempSync(join(tmpdir(), 'dc-site-film-')), 'film.json');
    writeFileSync(file, JSON.stringify(film));
    return file;
  };

  it('is nowhere on the page while there is no film', () => {
    expect(readFilm(filmDir([]), join(WWW, 'film.json'))).toBeNull();
    expect(readFilm(join(tmpdir(), 'dc-no-such-folder'), join(WWW, 'film.json'))).toBeNull();
    const html = fillFilm(page, null);
    expect(html).not.toMatch(/film:|__FILM_|<video|id="film"|href="#film"|data-film/);
    // Only the film went: the stories and the ways in are all still there.
    expect(html.match(/<article class="plate/g)).toHaveLength(5);
    expect(html).toContain('id="start"');
  });

  it('is written in whole once there is one', () => {
    const film = { duration: 127, chapters: chapters([0, 12, 40, 61.5, 88, 115]) };
    expect(readFilm(filmDir(Object.values(FILM_FILES)), filmJson(film))).toEqual(film);
    const html = fillFilm(page, film);
    expect(html).not.toMatch(/film:|__FILM_/);
    expect(html).toContain('data-film-step="61.5" aria-label="Part 4, 1:01"');
    expect(html.match(/data-film-step=/g)).toHaveLength(6);
    expect(html).toContain('data-film-seconds="127"');
    expect(html).toContain('Watch the film <span class="features-film-length">2:07</span>');
    // Each story links to its own part.
    expect([...html.matchAll(/class="plate-film" href="#film" data-film-jump="([\d.]+)"/g)].map((match) => Number(match[1]))).toEqual([0, 12, 40, 61.5, 88]);
    for (const file of Object.values(FILM_FILES)) expect(html).toContain(`./film/${file}`);
  });

  it('stops the build over a film it could not show honestly', () => {
    const film = { duration: 127, chapters: chapters([0, 12, 40, 61.5, 88, 115]) };
    expect(() => readFilm(filmDir([FILM_FILES.video, FILM_FILES.captions]), filmJson(film))).toThrow(/poster/);
    expect(() => readFilm(filmDir([FILM_FILES.video, FILM_FILES.poster]), filmJson(film))).toThrow(/vtt/);
    expect(() => checkFilm({ ...film, duration: 0 })).toThrow(/duration/);
    expect(() => checkFilm({ duration: 127, chapters: chapters([0, 0, 0, 0, 0, 0]) })).toThrow(/chapter 2/);
    expect(() => checkFilm({ duration: 127, chapters: chapters([3, 12, 40, 61, 88, 115]) })).toThrow(/chapter 1/);
    expect(() => checkFilm({ duration: 100, chapters: chapters([0, 12, 40, 61, 88, 115]) })).toThrow(/chapter 6/);
    expect(() => checkFilm({ duration: 127, chapters: [{ name: '"><script>', label: 'x', at: 0 }, ...chapters([12, 40])] })).toThrow(/plain/);
  });

  it('ships with its parts named and their times still to be filled in', () => {
    const { chapters: parts } = JSON.parse(readFileSync(join(WWW, 'film.json'), 'utf8'));
    expect(parts.map((part: { name: string }) => part.name)).toEqual([
      'Start with a thought', 'Ground it in your code', 'See the whole system', 'Tell its story', 'Yours, all the way down', 'Draft Canvas 2.0',
    ]);
  });
});
