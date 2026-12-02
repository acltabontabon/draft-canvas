/**
 * A realistic library, seeded from the vendored starters gallery (`tests/fixtures/starters/`):
 * 18 real diagrams, 15 of them with rooms inside shapes, varied so that no two copies read the
 * same, with the gallery's own styles on some, connected sources on others, exact copies here
 * and there and a few files that are not diagrams at all.
 *
 * Deterministic: the same size gives the same files on every machine (no randomness, no clock).
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { DraftDocument, DraftNode } from '../../src/document/types';
import { parseDocument } from '../../src/document/validate';
import { readStyleFile } from '../../src/document/styleFile';

const STARTERS = join(import.meta.dirname, '../../tests/fixtures/starters');

function filesUnder(dir: string, suffix: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir).sort()) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) out.push(...filesUnder(path, suffix));
    else if (entry.endsWith(suffix)) out.push(path);
  }
  return out;
}

let cached: { starters: DraftDocument[]; styles: NonNullable<DraftDocument['style']>[] } | null = null;

function gallery() {
  if (cached) return cached;
  const starters = filesUnder(join(STARTERS, 'starters'), '.draftcanvas').map((path) => {
    const parsed = parseDocument(readFileSync(path, 'utf8'));
    if (!parsed.ok) throw new Error(`starter ${path} does not open: ${parsed.error}`);
    return parsed.document;
  });
  const styles = filesUnder(join(STARTERS, 'styles'), '.draftstyle').flatMap((path) => {
    const read = readStyleFile(readFileSync(path, 'utf8'));
    return read.ok ? [read.style] : [];
  });
  cached = { starters, styles };
  return cached;
}

const AREAS = ['Checkout', 'Catalog', 'Payments', 'Orders', 'Inventory', 'Shipping', 'Returns', 'Search', 'Pricing', 'Loyalty', 'Reviews', 'Fulfilment'];
const VIEWS = ['overview', 'flow', 'deployment', 'data model', 'event map', 'sketch', 'integration', 'failure walk'];

function renamed(nodes: DraftNode[], suffix: string): DraftNode[] {
  return nodes.map((node) => ({
    ...node,
    text: node.text ? `${node.text} ${suffix}` : node.text,
    inside: node.inside ? { ...node.inside, nodes: renamed(node.inside.nodes, suffix) } : node.inside,
  }));
}

export interface LibraryFile {
  /** A stable name, as a file in a folder would have. */
  name: string;
  text: string;
}

/**
 * `count` diagram files. Every 50th is an exact copy of the one before it (same drawing, its own
 * id and title); every 97th is not a diagram; every 7th wears a gallery style; every 5th lists
 * connected sources.
 */
export function seededLibrary(count: number): LibraryFile[] {
  const { starters, styles } = gallery();
  const files: LibraryFile[] = [];
  let previous: DraftDocument | null = null;
  for (let i = 0; i < count; i += 1) {
    const area = AREAS[i % AREAS.length]!;
    const view = VIEWS[Math.floor(i / AREAS.length) % VIEWS.length]!;
    const name = `${area} ${view} ${i}`;
    if (i % 97 === 96) {
      files.push({ name, text: `{"metadata": {"title": "${name}"}, "nodes": [` });
      continue;
    }
    const base = starters[i % starters.length]!;
    let document: DraftDocument;
    if (i % 50 === 49 && previous) {
      document = { ...previous, metadata: { ...previous.metadata, id: `d_lib${i}`, title: `${previous.metadata.title} copy` } };
    } else {
      document = {
        ...base,
        metadata: { ...base.metadata, id: `d_lib${i}`, title: name, createdAt: 1_700_000_000_000 + i, updatedAt: 1_700_000_000_000 + i * 1_000 },
        nodes: renamed(base.nodes, `${area} ${Math.floor(i / starters.length)}`),
      };
      if (i % 7 === 3 && styles.length > 0) document = { ...document, style: styles[i % styles.length] };
      if (i % 5 === 1) document = { ...document, sources: [{ id: `src_${i % 11}`, name: `${area.toLowerCase()}-service` }] };
    }
    previous = document;
    files.push({ name, text: JSON.stringify(document) });
  }
  return files;
}
