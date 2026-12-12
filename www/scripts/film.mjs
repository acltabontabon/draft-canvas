import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The launch film's place on the landing page, decided when the site is built.
 *
 * The film is three files in `www/public/film/`, and its parts are listed once, in `www/film.json`:
 *
 *   draft-canvas-2.mp4          1080p H.264, faststart
 *   draft-canvas-2.vtt          captions
 *   draft-canvas-2-poster.jpg   what is shown before it plays
 *
 *   film.json   "duration" in seconds, and "chapters": the five stories and the end card, each
 *               with the second it starts at ("at"). A re-cut film changes these and nothing else.
 *
 * With no `draft-canvas-2.mp4` there is no film on the page at all: no room for it and no link to
 * it, never a player with nothing to play. With one, anything else missing or out of order stops
 * the build and says what, for the same reason.
 */

export const FILM_FILES = {
  video: 'draft-canvas-2.mp4',
  captions: 'draft-canvas-2.vtt',
  poster: 'draft-canvas-2-poster.jpg',
};

export const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

/** The film as the page needs it, or null when there is none. `filmDir` is `www/public/film`. */
export function readFilm(filmDir, chaptersFile) {
  if (!existsSync(join(filmDir, FILM_FILES.video))) return null;
  for (const file of [FILM_FILES.captions, FILM_FILES.poster]) {
    if (!existsSync(join(filmDir, file))) throw new Error(`film: ${FILM_FILES.video} is here without ${file}`);
  }
  return checkFilm(JSON.parse(readFileSync(chaptersFile, 'utf8')));
}

/** Refuses a list of parts the player could not show honestly: no length, or times out of order. */
export function checkFilm({ duration, chapters }) {
  if (!(Number.isFinite(duration) && duration > 0)) throw new Error('film: film.json needs the film’s "duration" in seconds');
  if (!Array.isArray(chapters) || chapters.length < 2) throw new Error('film: film.json needs its "chapters"');
  chapters.forEach((chapter, index) => {
    const { name, label, at } = chapter;
    if (typeof name !== 'string' || typeof label !== 'string' || !/^[\w .,’'-]+$/.test(name + label)) {
      throw new Error(`film: chapter ${index + 1} needs a plain "name" and "label"`);
    }
    const after = index === 0 ? -1 : chapters[index - 1].at;
    if (!(Number.isFinite(at) && at > after && at < duration) || (index === 0 && at !== 0)) {
      throw new Error(`film: chapter ${index + 1} (“${name}”) starts at ${at}; the first starts at 0 and each one after the last, inside ${duration} s`);
    }
  });
  return { duration, chapters };
}

const BLOCK = /[ \t]*<!-- film:start -->[\s\S]*?<!-- film:end -->\n?/g;

/**
 * Writes the film into the page, or takes every trace of it out.
 *
 * In index.html, anything between `<!-- film:start -->` and `<!-- film:end -->` is there only with a
 * film. Inside those: `__FILM_LENGTH__` is its length as 2:07, `__FILM_SECONDS__` the same in
 * seconds, `<!-- film:chapters -->` the buttons for its parts, and `__FILM_AT_n__` the second part
 * n (from 0) starts at, for a link that starts the film there.
 */
export function fillFilm(html, film) {
  if (!film) return html.replace(BLOCK, '');
  const chapters = film.chapters
    .map(({ name, label, at }) => `<li><button type="button" data-film-step="${at}" aria-label="${name}, ${clock(at)}"><span></span><em>${label}</em></button></li>`)
    .join('\n              ');
  return html
    .replace(/[ \t]*<!-- film:(?:start|end) -->\n?/g, '')
    .replaceAll('<!-- film:chapters -->', chapters)
    .replaceAll('__FILM_LENGTH__', clock(film.duration))
    .replaceAll('__FILM_SECONDS__', String(film.duration))
    .replace(/__FILM_AT_(\d+)__/g, (_, index) => String(film.chapters[Number(index)]?.at ?? 0));
}
