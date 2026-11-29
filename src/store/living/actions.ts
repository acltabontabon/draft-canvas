/**
 * What the person does with a change read from a source: Apply, Keep as drawn, Not relevant here,
 * Review later, Update references, Compare on this branch. Each that changes the diagram is one
 * undo step, through `applyToFile` on the revision it was worked out from; the rest are the
 * device's. Nothing here runs on its own: every action is the person's.
 *
 * Apply is checked against now (AGENTS.md, Living Architecture, invariant 4): the records are worked
 * out again on the file as it is, and the folder is observed again with the files the change rests
 * on read from their bytes. Anything that moved refuses, with nothing changed, and the fresh state is
 * what the person sees next.
 */

import { projectChanges, type Repaired } from '../../agent/discovered';
import { samePath, mapRooms } from '../../depth/tree';
import { withAspect, MAX_LEFT_OUT } from '../../document/intent';
import type { DraftDocument } from '../../document/types';
import type { ChangeRecord, Subject } from '../../living/contract';
import { keptAspectsOf } from '../../living/drift';
import { LATER_PREFIX, laterToLetGo } from '../../living/review';
import { runDiscovery as runOnWorker } from '../../sources/discoveryClient';
import { sourceAccess } from '../../sources/reach';
import { readSnapshots, readSource, sourceKey, writeDecision } from '../../sources/storage';
import { fileOf, isInteracting, useEditorStore } from '../editorStore';
import { useLivingStore } from '../livingStore';
import { applyProjected } from '../sourcesStore';
import { analyseSource, carryBaseline, openKey } from './analyse';

export interface Outcome {
  done: boolean;
  /** Why nothing changed, in a sentence. */
  refused?: string;
  /** References the change rewrote, old place to new. */
  repaired?: readonly Repaired[];
}

const refuse = (refused: string): Outcome => ({ done: false, refused });
const MOVED = 'The source changed while this was open. Nothing was changed.';
const DIAGRAM_MOVED = 'The diagram changed while this was being worked out. Nothing was changed.';

function held(sourceId: string, recordIds: readonly string[]): { records: ChangeRecord[] } | string {
  const state = useLivingStore.getState().bySource[sourceId];
  if (!state?.drift || !state.current) return 'There is nothing read from that source to apply.';
  const records = recordIds.map((id) => state.drift!.records.find((record) => record.id === id));
  if (records.some((record) => record === undefined)) return 'That change is no longer read so.';
  return { records: records as ChangeRecord[] };
}

/** The diagram as it would be with `recordIds` applied, worked out and not applied: for the preview. */
export async function previewRecords(sourceId: string, recordIds: readonly string[]): Promise<{ before: DraftDocument; revision: number; after?: DraftDocument; repaired: readonly Repaired[]; skipped: readonly { id: string; reason: string }[]; refused?: string }> {
  const editor = useEditorStore.getState();
  const before = fileOf(editor);
  const revision = editor.revision;
  const state = useLivingStore.getState().bySource[sourceId];
  if (!state?.drift || !state.current) return { before, revision, repaired: [], skipped: [], refused: 'There is nothing read from that source yet.' };
  const projection = projectChanges(before, state.current, state.drift, recordIds);
  try {
    const after = await applyProjected(before, projection.requests);
    return { before, revision, repaired: projection.repaired, skipped: projection.skipped, ...(after === before ? {} : { after }) };
  } catch {
    return { before, revision, repaired: [], skipped: projection.skipped, refused: 'That change could not be worked out on the diagram as it is.' };
  }
}

/**
 * Whether the source still reads as it did when the records were worked out. On the desktop, the
 * folder is observed again with the files the records rest on read from their bytes; where there is
 * no observation (a browser), the source is read again in full, nothing taken on trust.
 */
async function sourceUnchanged(sourceId: string, records: readonly ChangeRecord[]): Promise<boolean> {
  const diagramId = openKey();
  const state = useLivingStore.getState().bySource[sourceId];
  const reach = sourceAccess();
  if (!state?.current) return false;
  // A source with no folder on this device is the snapshots brought in: unchanged while no newer one was.
  const latestKept = async (): Promise<boolean> => (await readSnapshots(diagramId, sourceId)).latest?.revision.content === state.current!.revision.content;
  const record = await readSource(diagramId, sourceId);
  if (!reach || record?.scopeLost) return latestKept();
  const scope = record?.scope ?? '';
  if (reach.observe && state.tree) {
    const fresh = [...new Set(records.flatMap((entry) => entry.refs.map((ref) => ref.path)))].sort();
    const seen = await reach.observe(diagramId, sourceId, scope, state.tree, fresh);
    if ('unavailable' in seen) return state.freshness === 'unavailable' && latestKept();
    return seen.unchanged;
  }
  const opened = await reach.open(diagramId, sourceId, scope);
  if ('unavailable' in opened) return state.freshness === 'unavailable' ? latestKept() : opened.unavailable === 'not-connected' && latestKept();
  const key = await sourceKey(diagramId, sourceId);
  const source = fileOf(useEditorStore.getState()).sources?.find((entry) => entry.id === sourceId);
  if (!source) return false;
  const outcome = await runOnWorker({ reader: opened.reader, request: { source: { id: source.id, name: source.name }, scope, ...(opened.revision ? { revision: opened.revision } : {}), ...(key ? { key } : {}), tokens: 'ignore' }, keep: true });
  return outcome.status === 'done' && outcome.snapshot.revision.content === state.current.revision.content;
}

/**
 * Applies the records the person accepted, as one undo step, with the references of what they
 * change. Refused while a gesture is held, for a record that no longer reads the same, and when the
 * source or the diagram moved since it was worked out.
 */
export async function applyRecords(sourceId: string, recordIds: readonly string[]): Promise<Outcome> {
  if (recordIds.length === 0) return refuse('Nothing was chosen.');
  if (isInteracting()) return refuse('Something is being dragged on the canvas.');
  const diagramId = openKey();
  const before = held(sourceId, recordIds);
  if (typeof before === 'string') return refuse(before);
  // Worked out again on the file as it is: the same records must still be there, reading the same.
  await analyseSource(sourceId, { snapshot: useLivingStore.getState().bySource[sourceId]!.current! });
  const now = held(sourceId, recordIds);
  if (typeof now === 'string') return refuse(now);
  if (now.records.some((record, index) => record.fingerprint !== before.records[index]!.fingerprint)) return refuse('That change reads differently now. Look at it again.');
  if (!(await sourceUnchanged(sourceId, now.records))) {
    void analyseSource(sourceId, { force: true });
    return refuse(MOVED);
  }
  if (openKey() !== diagramId) return refuse(DIAGRAM_MOVED);
  const preview = await previewRecords(sourceId, recordIds);
  if (preview.refused) return refuse(preview.refused);
  if (!preview.after) return refuse(preview.skipped[0]?.reason ?? 'There was nothing to change.');
  const count = preview.repaired.length;
  const label = count > 0 ? `Update from source · ${count} ${count === 1 ? 'reference' : 'references'}` : 'Update from source';
  const applied = useEditorStore.getState().applyToFile(label, () => preview.after!, preview.revision, { asGiven: true });
  if (!applied) return refuse(DIAGRAM_MOVED);
  await analyseSource(sourceId, { snapshot: useLivingStore.getState().bySource[sourceId]!.current! });
  return { done: true, repaired: preview.repaired };
}

/** Rewrites every reference this device resolved quietly, as one undo step that lists them. */
export async function updateReferences(sourceId: string): Promise<Outcome> {
  if (isInteracting()) return refuse('Something is being dragged on the canvas.');
  const state = useLivingStore.getState().bySource[sourceId];
  if (!state?.drift || !state.current) return refuse('There is nothing read from that source yet.');
  const editor = useEditorStore.getState();
  const before = fileOf(editor);
  const projection = projectChanges(before, state.current, state.drift, [], 'all');
  if (projection.repaired.length === 0) return refuse('No reference has moved.');
  const after = await applyProjected(before, projection.requests);
  const count = projection.repaired.length;
  const applied = useEditorStore.getState().applyToFile(`Update ${count} ${count === 1 ? 'reference' : 'references'}`, () => after, editor.revision, { asGiven: true });
  if (!applied) return refuse(DIAGRAM_MOVED);
  await analyseSource(sourceId, { snapshot: state.current });
  return { done: true, repaired: projection.repaired };
}

/** `file` with `aspects` kept (or no longer) on each subject, in the room it is drawn in. */
function keptIn(file: DraftDocument, subjects: readonly Subject[], aspects: readonly ReturnType<typeof keptAspectsOf>[number][], on: boolean): DraftDocument {
  return mapRooms(file, (graph, path) => {
    const here = subjects.filter((subject) => samePath(subject.path, path));
    if (here.length === 0) return graph;
    const ids = (kind: Subject['kind']) => new Set(here.filter((subject) => subject.kind === kind).map((subject) => subject.id));
    const nodes = ids('node');
    const edges = ids('edge');
    const mark = <T extends { id: string; kept?: readonly never[] | readonly string[] }>(element: T, kind: 'node' | 'edge'): T =>
      aspects.reduce((next, aspect) => withAspect(next as never, kind, aspect, on) as T, element);
    const nextNodes = graph.nodes.map((node) => (nodes.has(node.id) ? mark(node as never, 'node') : node));
    const nextEdges = graph.edges.map((edge) => (edges.has(edge.id) ? mark(edge as never, 'edge') : edge));
    return nextNodes.some((node, index) => node !== graph.nodes[index]) || nextEdges.some((edge, index) => edge !== graph.edges[index]) ? { ...graph, nodes: nextNodes, edges: nextEdges } : graph;
  });
}

/** "Keep as drawn": what the record would change is kept on what it is about. One undo step, in the file, the owner's. */
export async function keepAsDrawn(sourceId: string, recordId: string): Promise<Outcome> {
  const found = held(sourceId, [recordId]);
  if (typeof found === 'string') return refuse(found);
  const record = found.records[0]!;
  const aspects = keptAspectsOf(record);
  if (aspects.length === 0 || record.subjects.length === 0) return refuse('There is nothing drawn to keep.');
  const done = useEditorStore.getState().applyToFile('Keep as drawn', (now) => keptIn(now, record.subjects, aspects, true), undefined, { asGiven: true });
  if (!done) return refuse(DIAGRAM_MOVED);
  await analyseSource(sourceId, { snapshot: useLivingStore.getState().bySource[sourceId]!.current! });
  return { done: true };
}

/** `file` with `id` left out of (or brought back to) one source's entry. */
function leftOutIn(file: DraftDocument, sourceId: string, id: string, on: boolean): DraftDocument {
  const sources = file.sources;
  if (!sources) return file;
  let changed = false;
  const next = sources.map((source) => {
    if (source.id !== sourceId) return source;
    const held = new Set(source.leftOut ?? []);
    if (held.has(id) === on || (on && held.size >= MAX_LEFT_OUT)) return source;
    changed = true;
    if (on) held.add(id);
    else held.delete(id);
    const { leftOut: _leftOut, ...rest } = source;
    return held.size > 0 ? { ...rest, leftOut: [...held].sort() } : rest;
  });
  return changed ? { ...file, sources: next } : file;
}

/** "Not relevant here": the new fact or link is left out of this diagram. One undo step, in the file. */
export async function leaveOut(sourceId: string, recordId: string): Promise<Outcome> {
  const found = held(sourceId, [recordId]);
  if (typeof found === 'string') return refuse(found);
  const record = found.records[0]!;
  if ((record.kind !== 'part-new' && record.kind !== 'link-new') || !record.after) return refuse('Only something new can be left out.');
  const done = useEditorStore.getState().applyToFile('Not relevant here', (now) => leftOutIn(now, sourceId, record.after!, true), undefined, { asGiven: true });
  if (!done) return refuse(DIAGRAM_MOVED);
  await analyseSource(sourceId, { snapshot: useLivingStore.getState().bySource[sourceId]!.current! });
  return { done: true };
}

/** Brings something left out back: it is offered again where it is relevant. One undo step. */
export async function bringBack(sourceId: string, factId: string): Promise<Outcome> {
  const done = useEditorStore.getState().applyToFile('Bring back', (now) => leftOutIn(now, sourceId, factId, false), undefined, { asGiven: true });
  if (!done) return refuse('It is not left out.');
  const current = useLivingStore.getState().bySource[sourceId]?.current;
  if (current) await analyseSource(sourceId, { snapshot: current });
  return { done: true };
}

/** "Review later": this observation is listed and not counted, on this device, until it reads differently. */
export async function putOffForLater(sourceId: string, recordId: string, later = true): Promise<Outcome> {
  const diagramId = openKey();
  const found = held(sourceId, [recordId]);
  if (typeof found === 'string') return refuse(found);
  const record = found.records[0]!;
  if (later) {
    const decisions = (await readSource(diagramId, sourceId))?.decisions ?? {};
    for (const key of laterToLetGo(decisions)) await writeDecision(diagramId, sourceId, key, undefined);
  }
  const kept = await writeDecision(diagramId, sourceId, `${LATER_PREFIX}${record.id}`, later ? { fingerprint: record.fingerprint, at: Date.now() } : undefined);
  if (!kept) return refuse('That could not be kept on this device.');
  await analyseSource(sourceId, { snapshot: useLivingStore.getState().bySource[sourceId]!.current! });
  return { done: true };
}

/** "Compare on this branch": what was reviewed elsewhere is compared here, removals one at a time. */
export async function compareOnThisBranch(sourceId: string): Promise<Outcome> {
  if (!(await carryBaseline(sourceId))) return refuse('There is nothing reviewed to compare with.');
  await analyseSource(sourceId, { force: true });
  return { done: true };
}
