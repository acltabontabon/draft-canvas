/**
 * "Check now": one shape's or connector's references held against the folder its source is
 * connected to on this device, by the same check the command line runs (`checkAnchors`).
 *
 * It says, for each reference, whether the file, the line and the name are still where the
 * reference says. That is all it says: a name still in a file is an anchor intact, never a
 * relationship verified. Nothing it finds is stored, in the diagram or beside it, and nothing in
 * the diagram changes. Loaded only when someone asks for a check.
 */

import { checkAnchors } from '../checks/evidence/anchors';
import type { ReadResult, RepoListing, RepoReader } from '../checks/evidence/reader';
import { createDocument } from '../document/factory';
import type { DraftNode, SourceEvidence } from '../document/types';
import type { Unavailable } from '../sources/access';
import { openSourceReader } from './sourcesStore';

/** What one reference was found to be. `unread` covers everything that is not an answer: too large, not text, outside what is read. */
export type ReferenceCheck = { state: 'there' } | { state: 'moved'; line: number } | { state: 'gone' } | { state: 'unread' };

/** The words a person reads for each. None of them is an alarm. */
export function checkWords(check: ReferenceCheck): string {
  if (check.state === 'there') return 'still there';
  if (check.state === 'moved') return `moved to line ${check.line}`;
  if (check.state === 'gone') return 'no longer found';
  return 'could not be read';
}

const GONE: ReadonlySet<string> = new Set(['evidence/missing-file', 'evidence/missing-symbol', 'evidence/moved-file', 'evidence/line-out-of-range']);

/** A reader that reads each file once, however many references name it. */
function once(reader: RepoReader, listing: RepoListing): RepoReader {
  const reads = new Map<string, Promise<ReadResult>>();
  return {
    list: async () => listing,
    read: (path) => {
      let read = reads.get(path);
      if (!read) reads.set(path, (read = reader.read(path)));
      return read;
    },
  };
}

/**
 * `evidence` held against `reader`, entry by entry: an answer for each one that names `sourceId`,
 * `undefined` for the rest, which are another source's to hold or name none.
 */
export async function checkEvidence(sourceId: string, evidence: readonly SourceEvidence[], reader: RepoReader): Promise<(ReferenceCheck | undefined)[]> {
  const listing = await reader.list();
  const shared = once(reader, listing);
  const results: (ReferenceCheck | undefined)[] = [];
  for (const entry of evidence) {
    if (entry.source !== sourceId) {
      results.push(undefined);
      continue;
    }
    // One reference at a time, on a shape of its own: the check is the command line's, and what it
    // finds about this reference is told apart from the others by there being no others.
    const node: DraftNode = { id: 'checked', type: 'service', x: 0, y: 0, width: 160, height: 72, z: 0, evidence: [entry] };
    const report = await checkAnchors({ ...createDocument(), nodes: [node] }, shared, listing, { source: sourceId });
    const found = report.findings.find((finding) => finding.subjects.includes('checked')) ?? report.findings.find((finding) => finding.rule === 'evidence/incomplete');
    if (!found) results.push(report.intact === 1 ? { state: 'there' } : { state: 'unread' });
    else if (found.rule === 'evidence/moved-symbol' && found.evidence?.[0]?.line !== undefined) results.push({ state: 'moved', line: found.evidence[0].line });
    else if (GONE.has(found.rule)) results.push({ state: 'gone' });
    else results.push({ state: 'unread' });
  }
  return results;
}

export type CheckedReferences = { ok: true; results: (ReferenceCheck | undefined)[] } | { ok: false; unavailable: Unavailable | 'no-reach' };

/** The same, over the folder this device has for the source. Says why when there is none to read. */
export async function checkReferences(sourceId: string, evidence: readonly SourceEvidence[]): Promise<CheckedReferences> {
  const opened = await openSourceReader(sourceId).catch(() => ({ unavailable: 'unreachable' as const }));
  if (opened === null) return { ok: false, unavailable: 'no-reach' };
  if ('unavailable' in opened) return { ok: false, unavailable: opened.unavailable };
  return { ok: true, results: await checkEvidence(sourceId, evidence, opened.reader) };
}
