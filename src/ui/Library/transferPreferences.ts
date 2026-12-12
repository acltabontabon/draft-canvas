import { CURRENT_VERSION } from '../../document/types';
import { readPreference } from '../../lib/preferences';
import { parseVersion } from '../../lib/semver';
import { PRODUCT } from '../../product';

/** What Draft Canvas Preview remembers about itself and Bring to Stable: tiny preferences, never a diagram. */

/** Set once the Preview intro has been put away, in Preview's own storage. */
export const PREVIEW_INTRO_PREFERENCE = 'preview-intro-seen';
/** The Preview version whose "Ready for Stable?" was put away; a later version may ask again. */
export const READY_FOR_STABLE_PREFERENCE = 'ready-for-stable-dismissed';
/** The highest document format the Stable this Preview last reached reads. */
export const STABLE_FORMATS_PREFERENCE = 'stable-formats-max';
/** When diagrams were last brought to Stable (ISO time). */
export const BROUGHT_AT_PREFERENCE = 'brought-to-stable-at';

/**
 * Whether Stable can take what this Preview makes: this Preview is itself a stable release (Preview
 * runs the newest release of any kind), or the Stable it last reached said it reads this format. No
 * network call: the second is only what an earlier Bring to Stable heard.
 */
export function stableCanTakeThis(version: string = PRODUCT.version, stableMax: string | null = readPreference(STABLE_FORMATS_PREFERENCE)): boolean {
  const parsed = parseVersion(version);
  if (parsed && parsed.prerelease.length === 0) return true;
  const max = Number(stableMax);
  return stableMax !== null && Number.isInteger(max) && max >= CURRENT_VERSION;
}
