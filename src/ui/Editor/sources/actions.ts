/**
 * What the Sources panel does with a person's choice: show what adding it would put in the diagram,
 * add it, or say that a fact is a shape that is already there.
 *
 * Showing writes nothing. The preview lives in `uiStore.sourcePreview`, never the document, its
 * history or autosave, and Add works the same choice out again on the diagram as it is then
 * (`sourcesStore.addFromSnapshot`), as one undo step. Nothing here moves or changes a shape that
 * was already there.
 */

import type { AcrossChoice, DiscoverySelection } from '../../../agent/discovered';
import { candidateWords } from '../../../discovery/across';
import { backOut, lookInside } from '../../../commands/depthNavigation';
import { roomsOf, samePath, viewOf } from '../../../depth/tree';
import { displayNameFor } from '../../../document/factory';
import type { DraftDocument, DraftNode } from '../../../document/types';
import { useEditorStore } from '../../../store/editorStore';
import { addAcross, addFromSnapshot, previewAcross, previewFromSnapshot, useSourcesStore, type AddedFromSnapshot, type PreviewedFromSnapshot } from '../../../store/sourcesStore';
import { useUiStore, type SourcePreview } from '../../../store/uiStore';
import { addedWords } from './model';

const NOTHING = 'None of what was chosen can be added.';

/** One sentence for why nothing would be added: the reason given, the one reason everything shares, or a plain one. */
export function whyNothing(result: Pick<AddedFromSnapshot, 'skipped' | 'refused'>): string {
  if (result.refused) return result.refused;
  const reasons = [...new Set(result.skipped.map((entry) => entry.reason))];
  return reasons.length === 1 ? reasons[0]! : NOTHING;
}

/** What `after` holds that `before` does not, across every view: new shapes with the view each is in, new connectors, and elements whose references changed. */
function changeBetween(before: DraftDocument, after: DraftDocument): { nodes: { id: string; path: readonly string[] }[]; edges: string[]; references: number; had: ReadonlySet<string> } {
  const had = { nodes: new Map<string, unknown>(), edges: new Map<string, unknown>() };
  for (const room of roomsOf(before)) {
    for (const node of room.graph.nodes) had.nodes.set(node.id, node.evidence);
    for (const edge of room.graph.edges) had.edges.set(edge.id, edge.evidence);
  }
  const nodes: { id: string; path: readonly string[] }[] = [];
  const edges: string[] = [];
  let references = 0;
  for (const room of roomsOf(after)) {
    for (const node of room.graph.nodes) {
      if (!had.nodes.has(node.id)) nodes.push({ id: node.id, path: room.path });
      else if (had.nodes.get(node.id) !== node.evidence) references += 1;
    }
    for (const edge of room.graph.edges) {
      if (!had.edges.has(edge.id)) edges.push(edge.id);
      else if (had.edges.get(edge.id) !== edge.evidence) references += 1;
    }
  }
  return { nodes, edges, references, had: new Set(had.nodes.keys()) };
}

/**
 * What a projection placed or showed another way than asked, as sentences that name what each is
 * about. One sentence for everything that shares a reason, so ten controllers beside their module
 * are said once.
 */
function notesOf(sourceId: string, notes: readonly { id: string; note: string }[]): string[] {
  if (notes.length === 0) return [];
  const latest = useSourcesStore.getState().snapshots[sourceId]?.latest;
  const names = new Map((latest?.facts ?? []).map((fact) => [fact.id, fact.name]));
  for (const link of latest?.links ?? []) names.set(link.id, `${names.get(link.from) ?? 'a part'} to ${typeof link.to === 'string' ? (names.get(link.to) ?? 'a part') : link.to.unresolved}`);
  const about = new Map<string, string[]>();
  for (const { id, note } of notes) about.set(note, [...(about.get(note) ?? []), names.get(id) ?? '']);
  return [...about].map(([note, of]) => {
    const named = of.filter(Boolean).sort((a, b) => a.localeCompare(b));
    const who = named.length > 3 ? `${named.slice(0, 3).join(', ')} and ${named.length - 3} more` : named.join(', ');
    return who ? `${who}: ${note}` : note;
  });
}

/**
 * Works out what adding `selection` would put in the diagram and shows it as a ghost, in the view
 * on screen, or inside `inside` (the person is taken into it, since that is where it would go).
 * Changes nothing. When nothing would be added, nothing is shown and the reason is given.
 */
export async function previewAdd(sourceId: string, sourceName: string, selection: DiscoverySelection, inside?: DraftNode): Promise<{ shown: true } | { shown: false; why: string }> {
  const view = [...useEditorStore.getState().path];
  const result = await previewFromSnapshot(sourceId, { ...selection, view, ...(inside ? { inside: inside.id } : {}) });
  return show(result, { sourceId, sourceName, view, selection: { ...selection, view, ...(inside ? { inside: inside.id } : {}) }, ...(inside ? { inside } : {}) });
}

/**
 * Confirming a candidate across two sources, shown as a ghost before anything is written: the ends
 * drawn where they are not, and the one connector between them. Changes nothing; Add confirms it
 * (`commitPreview`), Cancel leaves the candidate as it was, still to be looked at.
 */
export async function previewConfirm(choice: Omit<AcrossChoice, 'view'>): Promise<{ shown: true } | { shown: false; why: string }> {
  const view = [...useEditorStore.getState().path];
  const across: AcrossChoice = { ...choice, view };
  const result = await previewAcross(across);
  const { candidate } = choice;
  const to = choice.to === undefined ? undefined : useSourcesStore.getState().snapshots[candidate.to.source]?.latest?.facts.find((fact) => fact.id === choice.to)?.name;
  return show(result, { sourceId: candidate.from.source, sourceName: `${candidate.from.sourceName} and ${candidate.to.sourceName}`, view, selection: { view }, across, title: candidateWords(candidate, to) });
}

interface Shown {
  sourceId: string;
  sourceName: string;
  view: string[];
  selection: SourcePreview['selection'];
  inside?: DraftNode;
  across?: AcrossChoice;
  title?: string;
}

async function show(result: PreviewedFromSnapshot, shown: Shown): Promise<{ shown: true } | { shown: false; why: string }> {
  const { sourceId, sourceName, view, inside } = shown;
  if (!result.file) return { shown: false, why: whyNothing(result) };
  // An edit made while it was being worked out: what would be shown is of a diagram that is gone.
  if (useEditorStore.getState().revision !== result.revision) return { shown: false, why: 'The diagram changed while this was being worked out. Choose Add to the diagram again.' };
  const change = changeBetween(result.before, result.file);
  if (change.nodes.length + change.edges.length + change.references === 0) return { shown: false, why: whyNothing(result) };
  const path = inside ? [...view, inside.id] : view;
  const room = viewOf(result.file, path) ?? result.file;
  // What goes inside shapes and not into the view the preview opens on: a part goes inside the
  // nearest thing it is part of that is drawn, so one tick can reach several views.
  const deeper = change.nodes.filter((node) => !samePath(node.path, path));
  const views = new Map(deeper.map((node) => [node.path.join('\u0000'), node.path]));
  const notes = notesOf(sourceId, result.notes);
  const preview: SourcePreview = {
    sourceId,
    sourceName,
    path,
    nodes: room.nodes,
    edges: room.edges,
    after: result.file,
    revision: result.revision,
    shapes: change.nodes.length,
    connectors: change.edges.length,
    references: change.references,
    added: { nodes: change.nodes.map((node) => node.id), edges: change.edges },
    // A view inside a shape that is itself new is nowhere to look yet.
    ...(deeper.length > 0 ? { within: { shapes: deeper.length, views: views.size, unseen: [...views.values()].some((each) => each.some((owner) => !change.had.has(owner))) } } : {}),
    ...(notes.length > 0 ? { notes } : {}),
    ...(inside ? { inside: { name: displayNameFor(inside), from: view } } : {}),
    selection: shown.selection,
    ...(shown.across ? { across: shown.across } : {}),
    ...(shown.title ? { title: shown.title } : {}),
  };
  if (inside) await lookInside(inside.id);
  // Still the diagram it was worked out from: stepping inside is no edit.
  if (useEditorStore.getState().revision !== result.revision) return { shown: false, why: 'The diagram changed while this was being worked out. Choose Add to the diagram again.' };
  useUiStore.getState().setSourcePreview(preview);
  return { shown: true };
}

/** Takes the preview away and, where the person was taken inside a shape to see it, back out again. Nothing was written, so nothing is left. */
export async function cancelPreview(): Promise<void> {
  const ui = useUiStore.getState();
  const preview = ui.sourcePreview;
  if (!preview) return;
  ui.setSourcePreview(null);
  if (preview.inside && samePath(useEditorStore.getState().path, preview.path)) await backOut();
}

/** What the bar says would be added. */
export function previewWords(preview: Pick<SourcePreview, 'shapes' | 'connectors' | 'references' | 'sourceName' | 'inside' | 'within'>): string {
  const what = addedWords(preview.shapes, preview.connectors, preview.references, preview.within);
  // With views in it the count has commas of its own, and the source is set off by one more.
  return `${what}${preview.inside ? ` inside ${preview.inside.name}` : ''}${preview.within ? ',' : ''} from ${preview.sourceName}`;
}

/**
 * Adds what the preview shows, as one undo step, and returns the shapes that were added to the
 * view on screen; `null` when nothing went in (the diagram changed under the preview, or a gesture
 * holds it). Nothing is selected: selecting raises the selection's own bar at the moment the
 * person wants to look at what arrived, and the canvas already shows an arrival (`useChangeFeedback`).
 */
export async function commitPreview(): Promise<string[] | null> {
  const ui = useUiStore.getState();
  const preview = ui.sourcePreview;
  if (!preview) return null;
  const before = useEditorStore.getState().history.past.at(-1);
  // Said first: the edit that follows is this preview going in, and whoever watches for the diagram
  // changing under a preview must not take it for one.
  ui.setSourcePreview({ ...preview, committing: true });
  const result = preview.across ? await addAcross(preview.across) : await addFromSnapshot(preview.sourceId, preview.selection);
  useUiStore.getState().setSourcePreview(null);
  if (!result.added) {
    ui.notify(result.refused ?? whyNothing(result), 'error');
    return null;
  }
  const editor = useEditorStore.getState();
  const entry = editor.history.past.at(-1);
  ui.notify(`Added ${previewWords(preview)}.`, 'info', entry && entry !== before ? undoOf(entry) : undefined);
  return preview.added.nodes.filter((id) => editor.document.nodes.some((node) => node.id === id));
}

/** Undo for the toast, only while that step is still the latest: after anything else, Undo here would undo that. */
function undoOf(entry: unknown) {
  return {
    label: 'Undo',
    run: () => {
      const latest = useEditorStore.getState();
      if (latest.history.past.at(-1) === entry) latest.undo();
    },
  };
}

/**
 * `This is ‹shape›`: the fact's references go on a shape the person chose, as one undo step.
 * Nothing is drawn, and nothing else about the shape changes.
 */
export async function attachToShape(sourceId: string, factId: string, node: DraftNode): Promise<{ ok: true } | { ok: false; why: string }> {
  const before = useEditorStore.getState().history.past.at(-1);
  const result = await addFromSnapshot(sourceId, { drawnAs: { [factId]: node.id }, attach: [factId] });
  if (!result.added) return { ok: false, why: result.refused ?? (result.skipped.length > 0 ? whyNothing(result) : 'That shape already holds these references.') };
  const entry = useEditorStore.getState().history.past.at(-1);
  useUiStore.getState().notify(`References added to ${displayNameFor(node)}.`, 'info', entry && entry !== before ? undoOf(entry) : undefined);
  return { ok: true };
}
