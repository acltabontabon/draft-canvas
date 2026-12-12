/*
 * The drawings a release may name in its changelog section (`<!-- illustration: name -->`).
 * `illustrations.tsx` draws one for each, and does not compile until it does;
 * `tests/changelog.test.ts` fails a changelog that names one not listed here.
 */
export const RELEASE_SKETCH_NAMES = ['sequence', 'history', 'outage', 'routing', 'together', 'grounded'] as const;

export type ReleaseSketchName = (typeof RELEASE_SKETCH_NAMES)[number];

/** Whether the app has a drawing by this name. */
export function hasReleaseSketch(name: string | undefined): name is ReleaseSketchName {
  return name !== undefined && (RELEASE_SKETCH_NAMES as readonly string[]).includes(name);
}
