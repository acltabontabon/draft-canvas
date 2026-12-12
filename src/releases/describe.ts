import { CATEGORY_LABELS } from './article';
import type { ChangeCategory, ProductRelease } from './types';

/*
 * The few words a release is given where it has not written its own: read from what it holds,
 * never made up. A release with a headline is called by it; one without is called by its first
 * highlight; one with neither says how many changes it has of each kind, which is all that is known.
 */

const ORDER: readonly ChangeCategory[] = ['added', 'changed', 'fixed', 'removed', 'deprecated', 'security'];

const COUNTED: Record<ChangeCategory, [one: string, many: string]> = {
  added: ['addition', 'additions'],
  changed: ['change', 'changes'],
  fixed: ['fix', 'fixes'],
  removed: ['removal', 'removals'],
  deprecated: ['deprecation', 'deprecations'],
  security: ['security fix', 'security fixes'],
};

/** `2 additions, 1 change, 5 fixes`, or null for a release whose notes count nothing. */
export function countsLine(counts: ProductRelease['counts']): string | null {
  if (!counts) return null;
  const parts = ORDER.filter((category) => (counts[category] ?? 0) > 0).map((category) => {
    const count = counts[category]!;
    return `${count} ${COUNTED[category][count === 1 ? 0 : 1]}`;
  });
  return parts.length > 0 ? parts.join(', ') : null;
}

/** Each kind of change a release's notes hold, with how many, in the order the page sets them. */
export function countsOf(counts: ProductRelease['counts']): { category: ChangeCategory; label: string; count: number }[] {
  if (!counts) return [];
  return ORDER.filter((category) => (counts[category] ?? 0) > 0).map((category) => ({ category, label: CATEGORY_LABELS[category], count: counts[category]! }));
}

/** What a release is called in a list: its headline, else its first highlight, else what it counts. */
export function releaseTitle(release: ProductRelease): string | null {
  return release.summary ?? release.highlights[0]?.title ?? countsLine(release.counts);
}
