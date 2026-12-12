/**
 * "Copies from before 2.0", downloaded.
 *
 * Each kept copy goes out exactly as its 1.x build wrote it, never migrated, so it opens in 1.x as
 * well as here. Two forms:
 *  - protected: one protected `.dcenc` file per diagram (a `.dcenc` holds exactly one document),
 *    all under one passphrase, zipped. Names are neutral (`diagram-001.dcenc`): a title is content,
 *    and a protected file must not give it away. The default whenever any copy was stored encrypted.
 *  - plain: a backup ZIP of `.draftcanvas` files that 1.x's own Restore reads. Chosen explicitly,
 *    with the person told how many of the copies were encrypted where they were stored.
 *
 * The plaintext of an encrypted copy exists only in memory, on its way into the download.
 */

import { encryptForExport, SECURE_EXPORT_FILE_EXTENSION } from '../crypto/passphraseExport';
import { zipFiles } from '../export/zip';
import { isRecord } from '../lib/isRecord';
import type { KeptOriginal } from './IndexedDbRepository';

export type OriginalsExportForm = { form: 'protected'; passphrase: string } | { form: 'plain' };

export interface OriginalsExport {
  bytes: Uint8Array<ArrayBuffer>;
  fileName: string;
  /** Diagrams in the archive. */
  count: number;
  /** Copies left out because they could not be read (an encrypted one whose key is gone). */
  unreadable: number;
}

/** Shortest passphrase the protected form accepts, the same rule every protected export follows. */
export const MIN_PASSPHRASE_LENGTH = 8;

/** The form offered first: protected as soon as any copy was stored encrypted. */
export function defaultOriginalsForm(encrypted: number): OriginalsExportForm['form'] {
  return encrypted > 0 ? 'protected' : 'plain';
}

function day(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** The ZIP of every readable kept copy, in the chosen form. */
export async function buildOriginalsExport(
  originals: readonly KeptOriginal[],
  choice: OriginalsExportForm,
  now = new Date(),
): Promise<OriginalsExport> {
  if (choice.form === 'protected' && choice.passphrase.length < MIN_PASSPHRASE_LENGTH) {
    throw new Error(`Use a passphrase of at least ${MIN_PASSPHRASE_LENGTH} characters.`);
  }
  const readable = [...originals]
    .filter((original) => isRecord(original.document))
    .sort((a, b) => a.keptAt - b.keptAt);
  const width = Math.max(3, String(readable.length).length);
  const entries: { name: string; data: string }[] = [];
  // Document id → project id, so 1.x's Restore puts a copy back in its project where that exists.
  const membership: Record<string, string> = Object.create(null) as Record<string, string>;
  for (const [index, original] of readable.entries()) {
    const name = `diagram-${String(index + 1).padStart(width, '0')}`;
    const document = original.document as Record<string, unknown>;
    if (choice.form === 'protected') {
      entries.push({ name: `${name}${SECURE_EXPORT_FILE_EXTENSION}`, data: await encryptForExport(document, choice.passphrase) });
    } else {
      entries.push({ name: `${name}.draftcanvas`, data: `${JSON.stringify(document, null, 2)}\n` });
      const metadata = isRecord(document.metadata) ? document.metadata : null;
      if (metadata && typeof metadata.id === 'string' && typeof metadata.projectId === 'string') membership[metadata.id] = metadata.projectId;
    }
  }
  if (choice.form === 'plain') entries.push({ name: 'projects.json', data: `${JSON.stringify({ projects: [], membership }, null, 2)}\n` });
  return {
    bytes: zipFiles(entries),
    fileName: `draft-canvas-before-2.0-${choice.form}-${day(now)}.zip`,
    count: readable.length,
    unreadable: originals.length - readable.length,
  };
}
