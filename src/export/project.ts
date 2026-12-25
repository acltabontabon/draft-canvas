import { LIMITS } from '../document/limits';
import { withoutSourceReferences } from '../document/sources';
import { CURRENT_VERSION, DRAFT_FORMAT, type DraftDocument } from '../document/types';
import { parseDocument, type NormalizeResult } from '../document/validate';
import { canonical } from './canonical';

const FILE_EXTENSION = '.draftcanvas';
export const FILE_MIME = 'application/json';

/**
 * Serializes a document to the portable `.draftcanvas` format.
 *
 * The file is plain JSON on purpose: it can be diffed, put in a repository, and
 * read by a human. Field order is fixed at every level — here for the top of the file, in
 * `canonical.ts` for everything inside it — so that the same diagram produces identical bytes
 * however its objects were built, and saving an unchanged document twice changes nothing.
 */
export function serializeDocument(document: DraftDocument): string {
  const payload = {
    format: DRAFT_FORMAT,
    version: CURRENT_VERSION,
    metadata: {
      id: document.metadata.id,
      title: document.metadata.title,
      createdAt: document.metadata.createdAt,
      updatedAt: document.metadata.updatedAt,
      ...(document.metadata.origin ? { origin: document.metadata.origin } : {}),
    },
    nodes: canonical.nodes(document.nodes),
    edges: canonical.edges(document.edges),
    viewport: canonical.viewport(document.viewport),
    settings: canonical.settings(document.settings),
    flows: canonical.flows(document.flows),
    // Sketches only when there are some: a canvas nobody drew on writes exactly the bytes it did.
    ...((document.ink?.length ?? 0) === 0 ? {} : { ink: canonical.ink(document.ink!) }),
    // Same rule as `level` below, and for the same reason: most canvases never raise a point, and an
    // empty array written into every one of them would change the bytes of every file in every
    // repository the moment this shipped. Absent is what `normalizeDocument` reads as none.
    ...((document.openPoints?.length ?? 0) === 0 ? {} : { openPoints: canonical.openPoints(document.openPoints) }),
    // Only written when the canvas actually has one, so a file from a canvas nobody said anything
    // about is byte-identical to what this has always produced.
    ...(document.level === undefined ? {} : { level: document.level }),
    // Only when the diagram has a look of its own: an unstyled one writes the bytes it always did.
    ...(() => {
      const style = document.style === undefined ? undefined : canonical.style(document.style);
      return style === undefined ? {} : { style };
    })(),
    // Only when the diagram is connected to a source: one that is not writes the bytes it always did.
    ...(() => {
      const sources = canonical.sources(document.sources);
      return sources === undefined ? {} : { sources };
    })(),
  };
  return `${JSON.stringify(payload, null, 2)}\n`;
}

/**
 * The same file without its source references: no evidence on any shape or connector, in any room,
 * and no list of connected sources. For a copy that is going somewhere the references should not.
 * The diagram itself is not changed.
 */
export function serializeWithoutSources(document: DraftDocument): string {
  return serializeDocument(withoutSourceReferences(document));
}

export function deserializeDocument(text: string): NormalizeResult {
  return parseDocument(text);
}

/** Turns a title into something safe to hand to a file system. */
export function fileNameFor(title: string, extension = FILE_EXTENSION): string {
  const base =
    // Truncate by code point, not UTF-16 unit: `.slice` could cut an astral letter in half and
    // leave a lone surrogate in the file name.
    Array.from(
      title
        .trim()
        .toLowerCase()
        // Any script's letters and digits survive ("café", "設計"); everything else — path separators
        // and reserved characters included — becomes a dash.
        .replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')
        .replace(/^-+|-+$/g, ''),
    )
      .slice(0, 60)
      .join('') || 'draft-canvas';
  return `${base}${extension}`;
}

/** Why a file is past what an import reads, or null when it isn't. */
export function tooLarge(file: File, limit = LIMITS.maxFileBytes): { ok: false; error: string } | null {
  if (file.size <= limit) return null;
  return {
    ok: false,
    error: `That file is ${(file.size / 1024 / 1024).toFixed(1)} MB. Draft Canvas opens files up to ${limit / 1024 / 1024} MB.`,
  };
}

/** An imported file's text, or why it can't be opened — the size cap and read failure every import
 *  shares, before any format-specific parsing. */
export async function readImportText(file: File, limit = LIMITS.maxFileBytes): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  const large = tooLarge(file, limit);
  if (large) return large;
  try {
    return { ok: true, text: await file.text() };
  } catch {
    // Moved, deleted or not the browser's to read; what it says of that is no help to anybody.
    return { ok: false, error: 'That file couldn’t be read.' };
  }
}

export async function readProjectFile(file: File): Promise<NormalizeResult> {
  const read = await readImportText(file);
  return read.ok ? deserializeDocument(read.text) : read;
}
