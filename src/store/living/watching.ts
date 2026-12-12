/**
 * Whether Living Architecture runs on this device now. Small and apart from the analysis, so the
 * command palette and the canvas can ask without loading the comparison.
 */

import { readPreference } from '../../lib/preferences';
import { isSharedEditing, useCollabStore } from '../collabStore';

/** The preference that turns Living Architecture off on this device. */
export const WATCH_PREFERENCE = 'living.watch';

/** Whether this device watches connected sources: on unless the person turned it off. */
export function watchingSources(): boolean {
  return readPreference(WATCH_PREFERENCE) !== 'off';
}

/** Whether Living Architecture runs here now: not for a collaborator, and not while it is turned off. */
export function livingOff(): boolean {
  return !watchingSources() || (isSharedEditing() && useCollabStore.getState().role === 'guest');
}
