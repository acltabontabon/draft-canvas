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
import { __resetSourcesDbForTests, readSource, writeDecision } from '../../src/sources/storage';
import { __resetClipboardSync, __resetInteraction, fileOf, useEditorStore } from '../../src/store/editorStore';
import { __resetSourcesStore, ACROSS_DECISIONS, ACROSS_LET_GO, addAcross, addFromSnapshot, decideAcross, importSnapshotAsSource, importSnapshotText, previewAcross, reconsiderAcross, useSourcesStore } from '../../src/store/sourcesStore';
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

describe('confirming, against what is already drawn and what this device can keep', () => {
  const nodes = () => roomsOf(file()).flatMap((room) => room.graph.nodes);

  it('draws no second shape for an application already drawn from its source', async () => {
    for (const name of ['orders', 'payments']) await importSnapshotAsSource(snapshotText(await read(name)));
    const held = useSourcesStore.getState().snapshots;
    const spring = (id: string) => held[id]!.latest!.facts.find((fact) => fact.kind === 'application' && fact.by === 'spring')!;
    await addFromSnapshot('src_payments', { facts: [spring('src_payments').id] });
    await addFromSnapshot('src_orders', { facts: [spring('src_orders').id] });
    expect(nodes().map((node) => node.text).sort()).toEqual(['Storefront', 'orders-api', 'payments-service']);
    const [candidate] = offered();
    expect(await addAcross({ candidate: candidate! })).toMatchObject({ added: true });
    expect(nodes().map((node) => node.text).sort()).toEqual(['Storefront', 'orders-api', 'payments-service']);
    expect(edges()).toHaveLength(1);
    // The shape cites the specification it was found by too.
    const payments = nodes().find((node) => node.text === 'payments-service')!;
    expect(payments.evidence!.map((entry) => entry.via).sort()).toEqual(['openapi/1', 'spring/2', 'spring/2']);
  });

  it('adds no step to the history when confirmed again with nothing new to write', async () => {
    for (const name of ['orders', 'payments']) await importSnapshotAsSource(snapshotText(await read(name)));
    const [candidate] = offered();
    await addAcross({ candidate: candidate! });
    const past = useEditorStore.getState().history.past.length;
    await reconsiderAcross(candidate!.id, 'src_orders');
    expect(await addAcross({ candidate: candidate! })).toMatchObject({ added: false });
    expect(useEditorStore.getState().history.past).toHaveLength(past);
    expect(edges()).toHaveLength(1);
    expect(useSourcesStore.getState().records.src_orders?.decisions[candidate!.id]).toBeDefined();
  });

  it('draws nothing when the decision cannot be kept on this device', async () => {
    for (const name of ['orders', 'payments']) await importSnapshotAsSource(snapshotText(await read(name)));
    const [candidate] = offered();
    const before = file();
    globalThis.indexedDB = { open: () => { throw new Error('no storage'); } } as unknown as IDBFactory;
    __resetSourcesDbForTests();
    expect(await addAcross({ candidate: candidate! })).toMatchObject({ added: false, refused: 'The decision could not be kept on this device, so nothing was added.' });
    expect(file()).toBe(before);
  });

  it('lets the oldest decisions go past what a source keeps, and counts them', async () => {
    for (const name of ['orders', 'payments']) await importSnapshotAsSource(snapshotText(await read(name)));
    const [candidate] = offered();
    const id = file().metadata.id;
    const old = { ...JSON.parse(JSON.stringify(candidate)), decided: 'ignored' };
    for (let index = 0; index < ACROSS_DECISIONS.perSource; index += 1) await writeDecision(id, 'src_orders', `c_${index.toString(16).padStart(16, '0')}`, { ...old, at: Date.UTC(2026, 0, 1) + index });
    await decideAcross(candidate!, 'ignored');
    const record = await readSource(id, 'src_orders');
    expect(Object.keys(record!.decisions).filter((key) => key.startsWith('c_'))).toHaveLength(ACROSS_DECISIONS.perSource);
    expect(record!.decisions[candidate!.id]).toBeDefined();
    expect(record!.decisions['c_0000000000000000']).toBeUndefined();
    expect(record!.decisions[ACROSS_LET_GO]).toBe(1);
  });
});
