import { describe, expect, it } from 'vitest';
import { createDocument, createEdge, createNode } from '../../src/document/factory';
import { isKept, parseKept, parseLeftOut, withAspect, MAX_LEFT_OUT } from '../../src/document/intent';
import { migrateToCurrent } from '../../src/document/migrate';
import { canonicalSources, normalizeSources, withSources } from '../../src/document/sources';
import { CURRENT_VERSION, type DraftDocument } from '../../src/document/types';
import { parseDocument } from '../../src/document/validate';
import type { Change } from '../../src/collab/changes';
import { sanitizeChanges } from '../../src/collab/sanitize';
import { serializeDocument } from '../../src/export/project';

/** The changes a sanitizer kept, failing the test when it refused the whole patch. */
const kept = (result: ReturnType<typeof sanitizeChanges>): Change[] => {
  if (!result.ok) throw new Error(result.reason);
  return result.changes;
};

/** Intent in the file: what the person keeps as drawn, and what they left out. The owner's, and only theirs. */

const FACT_A = 'f_0123456789abcdef';
const FACT_B = 'f_fedcba9876543210';

function owned(): DraftDocument {
  const base = createDocument('Shop');
  return {
    ...base,
    sources: [{ id: 'src_shop', name: 'shop', leftOut: [FACT_A] }],
    nodes: [
      { ...createNode({ id: 'n_api', type: 'service', text: 'Orders API', x: 0, y: 0 }), kept: ['name'] },
      createNode({ id: 'n_db', type: 'database', text: 'Orders', x: 300, y: 0 }),
    ],
    edges: [{ ...createEdge({ id: 'e_rw', source: 'n_api', target: 'n_db' }), kept: ['presence'] }],
  };
}

describe('kept and leftOut in a file', () => {
  it('reads only the vocabulary, each once, in its order', () => {
    expect(parseKept(['technology', 'name', 'name', 'bogus', 3], 'node')).toEqual(['name', 'technology']);
    expect(parseKept(['meaning', 'name'], 'edge')).toEqual(['meaning']);
    expect(parseKept([], 'node')).toBeUndefined();
    expect(parseKept('name', 'node')).toBeUndefined();
    expect(parseLeftOut([FACT_B, FACT_A, FACT_A, 'f_short', '../x'])).toEqual([FACT_A, FACT_B]);
    expect(parseLeftOut(Array.from({ length: MAX_LEFT_OUT + 50 }, (_, i) => `f_${i.toString(16).padStart(16, '0')}`))).toHaveLength(MAX_LEFT_OUT);
  });

  it('survives a save and a load, and moves the version so an older build refuses the file', () => {
    // v40 moved for `kept` and `leftOut`; a later format still holds them.
    expect(CURRENT_VERSION).toBeGreaterThanOrEqual(40);
    const reopened = parseDocument(serializeDocument(owned()));
    expect(reopened.ok).toBe(true);
    if (!reopened.ok) return;
    expect(reopened.document.nodes[0]!.kept).toEqual(['name']);
    expect(reopened.document.nodes[1]!.kept).toBeUndefined();
    expect(reopened.document.edges[0]!.kept).toEqual(['presence']);
    expect(reopened.document.sources).toEqual([{ id: 'src_shop', name: 'shop', leftOut: [FACT_A] }]);
  });

  it('opens a v39 file as it was', () => {
    const old = { ...JSON.parse(serializeDocument(createDocument('Old'))), version: 39 };
    // Every step from v39 to the current format, each of them a no-op for this file.
    expect(migrateToCurrent(old).applied).toEqual(Array.from({ length: CURRENT_VERSION - 39 }, (_, i) => 39 + i));
  });

  it('is written with the source and compared with it', () => {
    expect(canonicalSources([{ id: 'src_b', name: 'b', leftOut: [] }, { id: 'src_a', name: 'a', leftOut: [FACT_A] }])).toEqual([
      { id: 'src_a', name: 'a', leftOut: [FACT_A] },
      { id: 'src_b', name: 'b' },
    ]);
    expect(normalizeSources([{ id: 'src_a', name: 'a', leftOut: 'all' }]).sources).toEqual([{ id: 'src_a', name: 'a' }]);
    const file = owned();
    expect(withSources(file, file.sources)).toBe(file);
    expect(withSources(file, [{ id: 'src_shop', name: 'shop', leftOut: [FACT_A, FACT_B] }]).sources![0]!.leftOut).toEqual([FACT_A, FACT_B]);
  });

  it('keeps one aspect without touching the others', () => {
    const node = { ...createNode({ id: 'n', type: 'service', text: 'A', x: 0, y: 0 }), kept: ['name' as const] };
    const both = withAspect(node, 'node', 'technology', true);
    expect(both.kept).toEqual(['name', 'technology']);
    expect(isKept(both, 'name') && isKept(both, 'technology') && !isKept(both, 'presence')).toBe(true);
    expect(withAspect(both, 'node', 'technology', true)).toBe(both);
    const none = withAspect(withAspect(both, 'node', 'name', false), 'node', 'technology', false);
    expect(none).not.toHaveProperty('kept');
  });
});

describe('kept is the owner\'s', () => {
  it('ignores a collaborator setting or clearing it, and keeps the rest of their change', () => {
    const file = owned();
    const changes: Change[] = [
      { kind: 'fields', target: 'node', id: 'n_api', set: { text: 'Orders' }, unset: ['kept'] },
      { kind: 'fields', target: 'node', id: 'n_db', set: { kept: ['presence'] } },
      { kind: 'fields', target: 'edge', id: 'e_rw', set: {}, unset: ['kept'] },
    ] as Change[];
    const read = kept(sanitizeChanges(JSON.parse(JSON.stringify(changes)), file));
    expect(read).toEqual([{ kind: 'fields', target: 'node', id: 'n_api', set: { text: 'Orders' } }]);
  });

  it('holds the owner\'s mark on a whole shape or connector a collaborator sends, and gives a new one none', () => {
    const file = owned();
    const api = file.nodes[0]!;
    const changes = [
      { kind: 'node', id: 'n_api', room: 'root', value: { ...api, kept: undefined, text: 'Orders' } },
      { kind: 'node', id: 'n_new', room: 'root', value: { ...createNode({ id: 'n_new', type: 'service', text: 'New', x: 0, y: 200 }), kept: ['name'] } },
      { kind: 'edge', id: 'e_rw', room: 'root', value: { ...file.edges[0]!, kept: ['meaning'] } },
    ];
    const read = kept(sanitizeChanges(JSON.parse(JSON.stringify(changes)), file));
    const values = new Map(read.map((change) => [(change as unknown as { id: string }).id, (change as unknown as { value: { kept?: unknown } }).value]));
    expect(values.get('n_api')!.kept).toEqual(['name']);
    expect(values.get('n_new')!.kept).toBeUndefined();
    expect(values.get('e_rw')!.kept).toEqual(['presence']);
  });

  it('carries the owner\'s own change to it, sent or read by a collaborator', () => {
    const file = owned();
    const change = [{ kind: 'fields', target: 'node', id: 'n_db', set: { kept: ['presence'] } }];
    expect(kept(sanitizeChanges(change, file, { own: true }))).toEqual(change);
    expect(kept(sanitizeChanges(change, file, { fromOwner: true }))).toEqual(change);
  });
});
