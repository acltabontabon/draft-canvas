import { IDBFactory } from 'fake-indexeddb';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { compose } from '../../src/agent/compile';
import { roomsOf } from '../../src/depth/tree';
import { acrossDecisionOf, candidatesAcross } from '../../src/discovery/across';
import { discover, memoryReader, PROVIDERS, snapshotText, type Snapshot } from '../../src/discovery';
import type { DraftDocument } from '../../src/document/types';
import { deserializeDocument } from '../../src/export/project';
import { __resetSourcesDbForTests, readSource } from '../../src/sources/storage';
import { __resetClipboardSync, __resetInteraction, fileOf, useEditorStore } from '../../src/store/editorStore';
import { __resetSourcesStore, addAcross, decideAcross, importSnapshotAsSource, importSnapshotText, previewAcross, reconsiderAcross, useSourcesStore } from '../../src/store/sourcesStore';
import { useUiStore } from '../../src/store/uiStore';

/**
 * Deciding about a candidate across sources, as the panel does it: the decision kept on this
 * device under the first end's source and nowhere in the diagram, kept over a refresh, taken back
 * without touching what confirming drew; and confirming as one undo step.
 */

const ROOT = join(import.meta.dirname, '..', 'fixtures', 'sources', 'across');
function repository(name: string): Record<string, string> {
  const root = join(ROOT, name);
  const files: Record<string, string> = {};
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) if (entry.isFile()) files[relative(root, join(entry.parentPath, entry.name)).split(sep).join('/')] = readFileSync(join(entry.parentPath, entry.name), 'utf8');
  return files;
}
const read = (name: string): Promise<Snapshot> => discover(memoryReader(repository(name)), { source: { id: `src_${name}`, name }, providers: PROVIDERS });

function open(): void {
  const parsed = deserializeDocument(compose({ title: 'Store', nodes: [{ id: 'web', type: 'service', label: 'Storefront' }] }, 'd_across0002').text);
  if (!parsed.ok) throw new Error(parsed.error);
  __resetInteraction();
  __resetClipboardSync();
  useEditorStore.setState({ document: parsed.document as DraftDocument, outer: null, path: [], history: { past: [], future: [] }, selection: { nodes: [], edges: [] }, revision: 0 });
}
const file = () => fileOf(useEditorStore.getState());
const edges = () => roomsOf(file()).flatMap((room) => room.graph.edges);
const offered = () => {
  const held = useSourcesStore.getState().snapshots;
  return candidatesAcross(['src_orders', 'src_payments'].map((id) => held[id]!.latest!)).candidates;
};

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  __resetSourcesDbForTests();
  __resetSourcesStore();
  useUiStore.setState({ readOnly: null });
  open();
});

afterEach(() => __resetSourcesStore());

describe('a candidate across two sources', () => {
  it('is confirmed as one undo step, its decision kept on this device and not in the diagram, and kept over a refresh', async () => {
    for (const name of ['orders', 'payments']) expect(await importSnapshotAsSource(snapshotText(await read(name)))).toMatchObject({ ok: true });
    const [candidate] = offered();
    expect(candidate).toBeDefined();
    // Shown first, and nothing written by showing it.
    const before = file();
    const preview = await previewAcross({ candidate: candidate! });
    expect(preview.file).toBeDefined();
    expect(file()).toBe(before);
    const past = useEditorStore.getState().history.past.length;
    expect(await addAcross({ candidate: candidate! })).toMatchObject({ added: true });
    expect(useEditorStore.getState().history.past).toHaveLength(past + 1);
    expect(edges()).toHaveLength(1);
    expect(edges()[0]).toMatchObject({ semantic: 'calls', confirmed: true });
    // The decision: under the first end's source, by the candidate's id, and in no part of the file.
    const record = await readSource(file().metadata.id, 'src_orders');
    expect(acrossDecisionOf(record?.decisions[candidate!.id])).toMatchObject({ decided: 'confirmed', from: { source: 'src_orders' }, to: { source: 'src_payments' } });
    expect(JSON.stringify(file())).not.toContain(candidate!.id);
    // Read again: the same candidate, still decided.
    expect(await importSnapshotText('src_payments', snapshotText(await read('payments')))).toEqual({ ok: true });
    expect(offered().map((entry) => entry.id)).toEqual([candidate!.id]);
    expect((await readSource(file().metadata.id, 'src_orders'))?.decisions[candidate!.id]).toBeDefined();
    // Undone, the connector goes; the decision is the device's and stays until it is taken back.
    useEditorStore.getState().undo();
    expect(edges()).toEqual([]);
  });

  it('is reconsidered: the decision goes, and what was drawn stays as it is', async () => {
    for (const name of ['orders', 'payments']) await importSnapshotAsSource(snapshotText(await read(name)));
    const [candidate] = offered();
    await addAcross({ candidate: candidate! });
    expect(edges()).toHaveLength(1);
    expect(await reconsiderAcross(candidate!.id, 'src_orders')).toBe(true);
    expect((await readSource(file().metadata.id, 'src_orders'))?.decisions[candidate!.id]).toBeUndefined();
    expect(useSourcesStore.getState().records.src_orders?.decisions[candidate!.id]).toBeUndefined();
    expect(edges()).toHaveLength(1);
    expect(edges()[0]!.confirmed).toBe(true);
  });

  it('is set aside as not the same, which changes nothing in the diagram', async () => {
    for (const name of ['orders', 'payments']) await importSnapshotAsSource(snapshotText(await read(name)));
    const [candidate] = offered();
    const before = file();
    expect(await decideAcross(candidate!, 'ignored')).toBe(true);
    expect(file()).toBe(before);
    expect(acrossDecisionOf(useSourcesStore.getState().records.src_orders?.decisions[candidate!.id])).toMatchObject({ decided: 'ignored' });
  });
});
