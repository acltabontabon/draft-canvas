/**
 * The relays a person has saved, in their own IndexedDB database (`draft-canvas-relays`), apart from
 * diagrams and styles. Never a token: those are the platform's keychain's on desktop and only ever in
 * memory in a browser (`store/relayStore.ts`).
 *
 * Every read tolerates a missing or blocked database — without storage a relay still works for the
 * session, it just isn't remembered — and everything read is checked (`relayProfileOf`) before use.
 */
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { MAX_RELAY_PROFILES, relayProfileOf, type RelayProfile } from '../collab/relayProfile';

const RELAY_DB_NAME = 'draft-canvas-relays';
const RELAY_DB_VERSION = 1;

interface RelayDb extends DBSchema {
  profiles: { key: string; value: RelayProfile };
}

let opening: Promise<IDBPDatabase<RelayDb> | null> | null = null;

function database(): Promise<IDBPDatabase<RelayDb> | null> {
  opening ??= openDB<RelayDb>(RELAY_DB_NAME, RELAY_DB_VERSION, {
    upgrade(db) {
      if (!db.objectStoreNames.contains('profiles')) db.createObjectStore('profiles', { keyPath: 'id' });
    },
  }).catch(() => {
    opening = null;
    return null;
  });
  return opening;
}

export function __resetRelayDbForTests(): void {
  opening = null;
}

/** Every relay saved on this device, oldest first. */
export async function readRelayProfiles(): Promise<RelayProfile[]> {
  try {
    const rows = (await (await database())?.getAll('profiles')) ?? [];
    const seen = new Set<string>();
    return rows
      .map(relayProfileOf)
      .filter((profile): profile is RelayProfile => profile !== null && profile.source !== 'policy')
      .sort((a, b) => a.updatedAt - b.updatedAt || a.id.localeCompare(b.id))
      // One profile per endpoint: a second written by another tab is the same relay.
      .filter((profile) => !seen.has(profile.endpoint) && seen.add(profile.endpoint) !== undefined)
      .slice(0, MAX_RELAY_PROFILES);
  } catch {
    return [];
  }
}

export async function writeRelayProfile(profile: RelayProfile): Promise<void> {
  // Policy relays are the organization's, read fresh every time; never kept as the person's own.
  if (profile.source === 'policy') return;
  try {
    await (await database())?.put('profiles', profile);
  } catch {
    // Not remembered; the relay still works for this session.
  }
}

export async function removeRelayProfile(id: string): Promise<void> {
  try {
    await (await database())?.delete('profiles', id);
  } catch {
    // Already gone.
  }
}
