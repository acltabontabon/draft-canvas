import { InkStroke } from '../InkedWords';
import type { Mark } from './thoughts';

/**
 * The pencil marks a headline may wear: each one drawn once, by hand, as a path, and stretched
 * over the words it is on (so it is as long as they are, at any size, and sharp on any screen).
 * Decoration only: hidden from assistive technology, and never in the way of a pointer.
 *
 * The geometry lives here and nowhere else; where each sits relative to its words is
 * `headline.css`. The double stroke is the one the app has always signed with (`InkStroke`).
 */
const PATHS: Record<Exclude<Mark, 'double'>, { box: string; d: string }> = {
  // One pass, pressed a little harder in the middle, lifting at the end.
  sweep: { box: '0 0 200 18', d: 'M4 12C38 7 84 4 128 5C156 6 180 8 197 11' },
  // Round the word and a little past where it began, the way a loop is closed in a hurry.
  circle: { box: '0 0 220 76', d: 'M196 20C168 5 92 1 44 9C12 15 2 34 10 50C20 68 78 75 132 72C182 69 214 54 212 34C210 18 184 8 150 7' },
  // Three quick strokes off the shoulder of a word.
  accent: { box: '0 0 24 24', d: 'M3 17L7 6M11 20L19 9M15 23L23 19' },
  // Under the tail of the phrase and on past it, rising as the hand leaves the page.
  flourish: { box: '0 0 200 30', d: 'M3 21C38 27 84 26 120 17C148 10 172 7 197 4' },
  // An underline not yet inked in.
  dotted: { box: '0 0 200 18', d: 'M4 10C50 6 126 5 196 9' },
};

export function MarkStroke({ mark }: { mark: Mark }) {
  if (mark === 'double') return <InkStroke className="dc-mark-stroke" />;
  const { box, d } = PATHS[mark];
  return (
    <svg className="dc-mark-stroke" viewBox={box} preserveAspectRatio="none" aria-hidden="true" focusable="false">
      {/* A broken line is revealed, not drawn: its dashes are its own. */}
      <path d={d} {...(mark === 'dotted' ? {} : { pathLength: 1 })} />
    </svg>
  );
}
