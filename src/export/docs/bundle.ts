/**
 * Use in docs where the app can't write beside a file — the web app, or a desktop canvas that has no
 * file yet: one ZIP holding the picture and its editable source in a `diagrams/` folder, so the
 * Markdown it offers (`![Payments](diagrams/payments.svg)`) is true the moment the archive is
 * unpacked next to the Markdown file. Nothing is uploaded and nothing is linked; it is a snapshot.
 *
 * What is put beside documentation is read by whoever reads the documentation, so the source in the
 * archive leaves out the diagram's source references (the evidence its elements cite, its connected
 * sources) unless the person asked for them in this archive (`DocsBundleOptions.sources`).
 */

import type { DraftDocument } from '../../document/types';
import { downloadBlob } from '../download';
import { fileNameFor, serializeDocument, serializeWithoutSources } from '../project';
import { zipFiles } from '../zip';
import { renderDocsImage } from './image';
import { levelImageNames } from './names';
import type { DocsSettings } from './marker';

export const BUNDLE_FOLDER = 'diagrams';

/**
 * The names the archive uses, from the diagram's title: `payments.svg` (or `payments.ledger.svg` for
 * a level inside), `payments.draftcanvas` — the same names the desktop gives pictures beside a file.
 */
export function bundleNames(file: DraftDocument, view: readonly string[] = []): { image: string; source: string; archive: string; imagePath: string } {
  const stem = fileNameFor(file.metadata.title, '');
  const image = levelImageNames(file, stem, view)[0]!;
  const source = fileNameFor(file.metadata.title);
  return { image, source, archive: fileNameFor(file.metadata.title, '-docs.zip'), imagePath: `${BUNDLE_FOLDER}/${image}` };
}

export interface DocsBundleOptions {
  /** Whether the source in the archive keeps the diagram's source references. Off unless the person chose it for this archive. */
  sources?: boolean;
}

/** The archive's bytes. A snapshot: `sync` means nothing without a file to watch, so it is written off. */
export async function docsBundle(file: DraftDocument, settings: DocsSettings, options: DocsBundleOptions = {}): Promise<Uint8Array<ArrayBuffer>> {
  const names = bundleNames(file, settings.view);
  const rendered = await renderDocsImage(file, names.source, { ...settings, sync: false });
  if (!rendered.ok) throw new Error('The level this image shows no longer exists.');
  const source = options.sources === true ? serializeDocument(file) : serializeWithoutSources(file);
  return zipFiles([
    { name: `${BUNDLE_FOLDER}/${names.image}`, data: rendered.svg },
    { name: `${BUNDLE_FOLDER}/${names.source}`, data: source },
  ]);
}

export async function downloadDocsBundle(file: DraftDocument, settings: DocsSettings, options: DocsBundleOptions = {}): Promise<void> {
  const bytes = await docsBundle(file, settings, options);
  await downloadBlob(new Blob([bytes], { type: 'application/zip' }), bundleNames(file, settings.view).archive);
}
