/**
 * Why two diagrams are related, as facts (#288): they name the same parts (the library worker's
 * `related`), are connected to the same source (`Facts.sources`), or sit in the same project. Never
 * identity, never a dependency: the same name is not proof of the same thing. Bounded: a few of
 * each kind, and none the person dismissed for this diagram.
 */

import type { LibraryHost } from '../../../library/host';
import type { LibraryEntry } from '../../../library/types';

export type RelationKind = 'names' | 'source' | 'project';

export interface Relation {
  entry: LibraryEntry;
  kind: RelationKind;
  why: string;
}

/** The key a dismissed related diagram is kept under (`UserMeta.dismissed`). */
export const relatedKey = (id: string) => `rel:${id}`.slice(0, 120);

const EACH = 6;

/** Code-point order of ids, the last tie-break: the same on every engine and every listing. */
const idOrder = (a: LibraryEntry, b: LibraryEntry) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export async function relationsOf(host: LibraryHost, entry: LibraryEntry): Promise<Relation[]> {
  const found = await host.related(entry.id);
  const snapshot = host.snapshot();
  const byId = new Map(snapshot.entries.map((candidate) => [candidate.id, candidate]));
  const dismissed = new Set(entry.meta.dismissed ?? []);
  const live = (other: LibraryEntry | undefined): other is LibraryEntry =>
    other !== undefined && other.id !== entry.id && other.available && other.meta.deleted === undefined && !dismissed.has(relatedKey(other.id));
  const out: Relation[] = [];
  for (const item of found) {
    const other = byId.get(item.id);
    if (!live(other)) continue;
    const words = item.names.slice(0, 3).join(', ');
    out.push({ entry: other, kind: 'names', why: `names ${item.count} of the same parts (${words}${item.count > 3 ? ', …' : ''})` });
  }
  const mine = new Set(entry.facts?.sources ?? []);
  if (mine.size > 0) {
    const shared = snapshot.entries
      .filter(live)
      .map((other) => ({ other, both: (other.facts?.sources ?? []).filter((name) => mine.has(name)) }))
      .filter(({ both }) => both.length > 0)
      // The most shared first, then by id: never the order a host happened to list them in.
      .sort((a, b) => b.both.length - a.both.length || idOrder(a.other, b.other))
      .slice(0, EACH);
    for (const { other, both } of shared) out.push({ entry: other, kind: 'source', why: `connected to ${both.join(', ')}, as this is` });
  }
  if (entry.project) {
    const project = snapshot.projects.find((candidate) => candidate.id === entry.project)?.name ?? 'this project';
    const siblings = snapshot.entries
      .filter((other) => live(other) && other.project === entry.project)
      .sort((a, b) => b.updatedAt - a.updatedAt || idOrder(a, b))
      .slice(0, EACH);
    for (const other of siblings) out.push({ entry: other, kind: 'project', why: `also in ${project}` });
  }
  return out;
}
