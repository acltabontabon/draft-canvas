import type { ReactElement } from 'react';
import { hasReleaseSketch, type ReleaseSketchName } from './sketchNames';

/*
 * About's drawings: small, hand-set line drawings in the app's own colours, each a handful of
 * strokes. They are pictures beside the words, never the words: every one is hidden from a screen
 * reader, and nothing is lost where one is absent.
 *
 * A stroke carries `--i`, its place in the order the drawing is made: with motion on, each fades
 * in as its line is drawn, one after another, once (`about.css`). With motion reduced the drawing
 * is simply there.
 */

type Tone = 'line' | 'accent' | 'faint' | 'guide';

/** One stroke: `d`, how it is toned, and its place in the order the drawing is made. */
export function Stroke({ d, tone = 'line', i, dashed }: { d: string; tone?: Tone; i: number; dashed?: boolean }) {
  return dashed ? (
    // A dashed line can't also be drawn by its dashes, so it only fades in, in its turn.
    <path className="dc-about-sketch-stroke" data-tone={tone} data-dashed="" d={d} style={{ '--i': i } as React.CSSProperties} />
  ) : (
    <path className="dc-about-sketch-stroke" data-tone={tone} d={d} pathLength={1} style={{ '--i': i } as React.CSSProperties} />
  );
}

export function Caption({ x, y, i, anchor, children }: { x: number; y: number; i: number; anchor?: 'start' | 'middle' | 'end'; children: string }) {
  return (
    <text className="dc-about-sketch-caption" x={x} y={y} textAnchor={anchor} style={{ '--i': i } as React.CSSProperties}>
      {children}
    </text>
  );
}

/**
 * The product, in one drawing: a loose thought (freeform) settles into shapes and arrows
 * (grounded), and one of them stays tied to the file it was read from (aware).
 */
export function IdentitySketch() {
  return (
    <svg className="dc-about-sketch dc-about-sketch--identity" viewBox="0 0 280 236" fill="none" aria-hidden="true" focusable="false">
      {/* The thought, before it is anything. */}
      <Stroke i={0} tone="faint" d="M58 50c-22-6-38 12-30 28 9 18 40 12 42-8 2-17-22-26-34-12-10 12 0 28 16 26 12-2 18-14 10-22" />
      <Stroke i={1} tone="faint" d="M62 62c14 6 26 10 34 26" />
      <Caption i={1} x={84} y={34}>
        freeform
      </Caption>

      {/* What it settles into. */}
      <Stroke i={2} tone="accent" d="M83 93l66-2c3 0 4 1 4 4l1 34c0 3-1 4-4 4l-66 2c-3 0-4-1-4-4l-1-34c0-3 1-4 4-4z" />
      <Stroke i={3} tone="accent" d="M156 112c20 0 34 4 37 20l1 14" />
      <Stroke i={3} tone="accent" d="M188 139l6 8 5-9" />
      <Stroke i={4} tone="accent" d="M170 160c0-8 50-9 50-1l1 30c0 8-50 9-50 1z" />
      <Stroke i={4} tone="accent" d="M170 160c1 8 49 7 50-1" />
      <Stroke i={5} tone="line" d="M112 137l1 38" />
      <Stroke i={5} tone="line" d="M107 168l6 8 5-9" />
      <Stroke i={6} tone="line" d="M78 181l68-2c3 0 4 1 4 4l1 30c0 3-1 4-4 4l-68 2c-3 0-4-1-4-4l-1-30c0-3 1-4 4-4z" />
      <Caption i={4} x={168} y={100}>
        grounded
      </Caption>

      {/* What it stays tied to: the file it was read from. */}
      <Stroke i={7} tone="guide" dashed d="M153 200h46" />
      <Stroke i={8} tone="line" d="M206 184h22l10 10v32h-32z" />
      <Stroke i={8} tone="line" d="M228 184v10h10" />
      <Stroke i={9} tone="faint" d="M213 204h16M213 211h11" />
      <Stroke i={9} tone="accent" d="M213 219l3 3 6-7" />
      <Caption i={8} x={244} y={214}>
        aware
      </Caption>

      <Stroke i={10} tone="guide" d="M30 118h12m-6-6v12M246 70h10m-5-5v10" />
    </svg>
  );
}

/** Nothing to show, drawn: an open frame and the place a line would start. */
export function EmptySketch() {
  return (
    <svg className="dc-about-sketch dc-about-sketch--empty" viewBox="0 0 120 72" fill="none" aria-hidden="true" focusable="false">
      <Stroke i={0} tone="guide" dashed d="M22 14l74-2 2 44-76 2z" />
      <Stroke i={1} tone="faint" d="M48 36c8-8 16 8 26-2" />
      <Stroke i={2} tone="guide" d="M12 36h8m-4-4v8M100 36h8m-4-4v8" />
    </svg>
  );
}

const RELEASE_VIEWBOX = '0 0 220 128';

/*
 * A release's drawing, by the name its changelog section gives (`<!-- illustration: name -->`).
 * Each is about what that release was about, in the product's own vocabulary of boxes and lines.
 * Adding one is adding its name to `sketchNames.ts` and its drawing here: this does not compile
 * while a name has none.
 */
const RELEASE_SKETCHES: Record<ReleaseSketchName, () => ReactElement> = {
  /** Lifelines, messages between them, and a pencil's line over the top. */
  sequence: () => (
    <>
      <Stroke i={0} tone="line" d="M22 14l36-1 1 16-37 1zM92 14l36-1 1 16-37 1zM162 14l36-1 1 16-37 1z" />
      <Stroke i={1} tone="guide" dashed d="M40 32v84M110 32v84M180 32v84" />
      <Stroke i={2} tone="accent" d="M42 50h64m-7-5 7 5-7 5" />
      <Stroke i={3} tone="accent" d="M112 70h64m-7-5 7 5-7 5" />
      <Stroke i={4} tone="line" dashed d="M108 92H44m7-5-7 5 7 5" />
      <Stroke i={5} tone="faint" d="M128 100c12-10 16 10 28 0s14 8 26-2" />
    </>
  ),
  /** A line of versions, one way tried beside it, and the frame they are versions of. */
  history: () => (
    <>
      <Stroke i={0} tone="line" d="M16 84h124" />
      <Stroke i={1} tone="line" d="M30 79a5 5 0 1 0 .1 0zM66 79a5 5 0 1 0 .1 0zM102 79a5 5 0 1 0 .1 0z" />
      <Stroke i={2} tone="accent" d="M70 80c10-2 14-30 30-32h36" />
      <Stroke i={3} tone="accent" d="M118 43a5 5 0 1 0 .1 0z" />
      <Stroke i={4} tone="accent" d="M150 26l52-2 2 44-53 2z" />
      <Stroke i={5} tone="faint" d="M160 38l16-1v10l-16 1zM184 50l10-1v8l-10 1zM176 43c6 0 8 4 8 8" />
      <Stroke i={6} tone="line" d="M152 79a5 5 0 1 0 .1 0z" />
      <Stroke i={7} tone="guide" dashed d="M158 84h44" />
    </>
  ),
  /** Three parts in a row, the middle one taken down, and what lies beyond it. */
  outage: () => (
    <>
      <Stroke i={0} tone="line" d="M12 46l44-1 1 32-45 1z" />
      <Stroke i={1} tone="line" d="M60 62h24m-7-5 7 5-7 5" />
      <Stroke i={2} tone="accent" dashed d="M90 46l44-1 1 32-45 1z" />
      <Stroke i={3} tone="accent" d="M102 54l20 16m0-16-20 16" />
      <Stroke i={4} tone="guide" dashed d="M138 62h24" />
      <Stroke i={5} tone="faint" d="M166 46l44-1 1 32-45 1z" />
      <Stroke i={6} tone="line" d="M34 80c2 22 10 28 42 28h80c20 0 30-8 32-26" />
      <Stroke i={6} tone="line" d="M182 88l6-8 5 9" />
    </>
  ),
  /** A connector finding its own way round what stands between its two ends. */
  routing: () => (
    <>
      <Stroke i={0} tone="line" d="M12 20l44-1 1 30-45 1z" />
      <Stroke i={1} tone="faint" d="M86 40l46-1 1 44-47 1z" />
      <Stroke i={2} tone="line" d="M164 82l44-1 1 30-45 1z" />
      <Stroke i={3} tone="accent" d="M58 34h8c6 0 8 2 8 8v52c0 6 2 8 8 8h78" />
      <Stroke i={4} tone="accent" d="M153 97l7 5-7 5" />
      <Stroke i={5} tone="guide" dashed d="M58 40l104 54" />
    </>
  ),
  /** One shape, and two people at it at once. */
  together: () => (
    <>
      <Stroke i={0} tone="line" d="M70 38l78-2 2 52-79 2z" />
      <Stroke i={1} tone="faint" d="M86 56h46M86 68h30" />
      <Stroke i={2} tone="accent" d="M40 26l4 22 6-8 10 0z" />
      <Stroke i={3} tone="accent" d="M52 54h28" />
      <Stroke i={4} tone="line" d="M172 84l4 22 6-8 10 0z" />
      <Stroke i={5} tone="line" d="M184 112h24" />
      <Stroke i={6} tone="guide" dashed d="M150 62h26c8 0 12 4 12 12" />
    </>
  ),
  /** A rough box, drawn again as a diagram, and one of its shapes tied to the file it was read from. */
  grounded: () => (
    <>
      {/* The thought: a box drawn in one go, corners overshot, a word not yet written. */}
      <Stroke i={0} tone="faint" d="M10 24c16-3 34-2 52-3 3 12 2 25 1 39-17 2-36 2-53 1-2-12-2-25 0-37z" />
      <Stroke i={1} tone="faint" d="M22 41c7-5 11 5 18 0s9-3 13 1" />
      <Stroke i={2} tone="guide" dashed d="M70 42h20" />
      {/* The diagram it becomes: a shape, what it calls, what that keeps. */}
      <Stroke i={3} tone="accent" d="M98 24l46-1c3 0 4 1 4 4l1 28c0 3-1 4-4 4l-46 1c-3 0-4-1-4-4l-1-28c0-3 1-4 4-4z" />
      <Stroke i={4} tone="line" d="M106 36h24M106 45h15" />
      <Stroke i={5} tone="accent" d="M152 42h22" />
      <Stroke i={5} tone="accent" d="M168 37l7 5-7 5" />
      <Stroke i={6} tone="accent" d="M182 31c0-7 28-7 28 0l1 22c0 7-28 7-28 0z" />
      <Stroke i={6} tone="accent" d="M182 31c1 7 27 6 28 0" />
      {/* What it is held to: the file, and the line that still matches. */}
      <Stroke i={7} tone="guide" dashed d="M121 64v20" />
      <Stroke i={8} tone="line" d="M106 88h22l9 9v25h-31z" />
      <Stroke i={8} tone="line" d="M128 88v9h9" />
      <Stroke i={9} tone="faint" d="M112 104h17M112 110h11" />
      <Stroke i={10} tone="accent" d="M112 116l3 3 6-7" />
      <Stroke i={11} tone="guide" d="M30 92h10m-5-5v10M196 96h10m-5-5v10" />
    </>
  ),
};

/** A release's drawing, or nothing where it names none (or one the app doesn't have). */
export function ReleaseSketch({ name }: { name: string | undefined }) {
  if (!hasReleaseSketch(name)) return null;
  const Drawing = RELEASE_SKETCHES[name];
  return (
    <svg className="dc-about-sketch dc-about-sketch--release" viewBox={RELEASE_VIEWBOX} fill="none" aria-hidden="true" focusable="false" data-sketch={name}>
      <Drawing />
    </svg>
  );
}
