/**
 * Who a reply on an open point is from, as far as this device can say, which is not far.
 *
 * There are no accounts, so a reply carries no identity. It carries a name somebody typed (`by`):
 * the name they go by in a live session, else the name this device was given for sessions, else
 * nothing. And its id starts with a tag this device can recompute (`rp_<tag>_…`), so the device that
 * wrote a reply can offer to edit or delete it. The tag is a keyed hash of the diagram's id under a
 * random secret kept on this device: the same device gets the same tag in one diagram, and two
 * diagrams' tags do not reveal they came from one device. It is a convenience, not a lock: anyone
 * with the file can change or remove any reply, and the interface says so.
 */
import { hmacSha256Hex } from '../lib/sha256';
import { readPreference, writePreference } from '../lib/preferences';
import { isSharedEditing, useCollabStore } from '../store/collabStore';
import { readDisplayName } from '../ui/collab/collabCopy';

const SECRET_KEY = 'openPoints.replySecret';

function secret(create: boolean): string | null {
  const known = readPreference(SECRET_KEY);
  if (known && /^[0-9a-f]{32}$/.test(known)) return known;
  if (!create) return null;
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const made = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  writePreference(SECRET_KEY, made);
  return made;
}

/**
 * This device's tag in the diagram `diagramId`: what the replies it writes start with. `null` when
 * the device has not written a reply anywhere yet and `create` is off, so reading a diagram stores
 * nothing.
 */
export function replyTag(diagramId: string, create = false): string | null {
  const key = secret(create);
  return key ? hmacSha256Hex(key, `reply:${diagramId}`).slice(0, 8) : null;
}

/** The name a new reply is signed with: the one used in a live session, else this device's, else none. */
export function replyAuthorName(): string | undefined {
  const session = isSharedEditing() ? useCollabStore.getState().selfName.trim() : '';
  return session || readDisplayName().trim() || undefined;
}

const SAME_DAY = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const SAME_YEAR = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
const OTHER_YEAR = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/** When a reply was written, as short as it can be said: the time today, the day this year, else the date. */
export function whenWritten(at: number, now = Date.now()): string {
  const day = new Date(at);
  const today = new Date(now);
  if (day.toDateString() === today.toDateString()) return SAME_DAY.format(day);
  return (day.getFullYear() === today.getFullYear() ? SAME_YEAR : OTHER_YEAR).format(day);
}
