/**
 * Questions asked of one selected part: what it reaches, what reaches it, what is around it and
 * which flows include it.
 *
 * Every way in — the line in the shape's popover, the palette, the right-click menu — arrives here,
 * so each asks the same question of the same drawing and gets the same answer. The answer is a
 * view and nothing more: a focus that says what it is showing (`FocusState.question`), or a flow
 * put on as the lens. Nothing is selected, moved, saved or undone by asking: the selection, the
 * camera and the drawing are untouched, and are as they were when the answer is left. Other views
 * are not: like any focus, asking ends an outage walk, a spotlight put together by hand and a
 * flow being played, and leaving the answer brings none of them back.
 *
 * The words say what the arrows show and no more than that: "reaches", never "depends on" or
 * "calls". Which way work or failure travels is the outage walk's reading, not this one's.
 */
import { drawingOf } from '../appearances/groups';
import { whereOf } from '../appearances/places';
import type { ReachWay } from '../checks/impact';
import { isArchitecture } from '../document/architectureShapes';
import { displayNameFor } from '../document/factory';
import type { DraftNode } from '../document/types';
import { pathKey } from '../depth/tree';
import { count } from '../lib/plural';
import { modelOf, shapeOf } from '../model/model';
import { fileOf, useEditorStore, type FileState, type FocusQuestion } from '../store/editorStore';
import { answerOf, exploreOf } from '../store/explore';
import { nodeIndex } from '../store/selectors';
import { goToDrawing } from './appearances';
import { lensOption } from './flowLens';
import { fresh } from './travel';
import type { Command, CommandContext, CommandOption, CommandStage } from './types';

/** The questions a part offers, by id: what menus pick and the read-only list allows. */
export const REACHES = 'explore-reaches';
export const REACHED_BY = 'explore-reached-by';
export const FLOWS = 'explore-flows';
/** Both ways at once. The id is older than the question: it was "Show what it touches". */
export const AROUND = 'show-impact';

/** What each question is called, wherever it is offered. */
export const QUESTIONS = {
  reaches: 'What does this reach?',
  reachedBy: 'What reaches this?',
  around: 'What’s around this?',
  flows: 'Which flows include this?',
} as const;

/** What is said when the drawing has no answer: a fact about the drawing, like the answer would be. */
const NOTHING: Record<ReachWay, string> = {
  reaches: 'It reaches nothing, as drawn.',
  reachedBy: 'Nothing reaches it, as drawn.',
  around: 'It reaches nothing and nothing reaches it, as drawn.',
};

/**
 * Lights the answer to one question about the shape `nodeId` of the view on screen: itself, and
 * everything the arrows lead to that way, however many relations on. The selection, the camera
 * and the drawing are left alone; Escape, or the indicator's close, leaves the answer.
 */
export function ask(ctx: CommandContext, nodeId: string, way: ReachWay): void {
  const now = fresh(ctx);
  if (!now.editor.askAbout(nodeId, way)) now.ui.notify(NOTHING[way]);
}

/** Puts a flow on as the lens. A focus or an outage walk would keep it from showing, so each is left first. */
function showFlow(ctx: CommandContext, flowId: string): void {
  const { editor } = fresh(ctx);
  if (editor.focus.active) editor.exitFocus();
  if (editor.outage.active) editor.endOutage();
  editor.setSelectedFlowId(flowId);
}

/**
 * The flows of this view that include the shape. One is shown at once, as the lens; several come
 * back as a picker of those flows alone, in the rows "Switch flow…" lists them with.
 */
export function whichFlows(ctx: CommandContext, nodeId: string): void | CommandStage {
  const now = fresh(ctx);
  const included = new Set((exploreOf(now.editor, nodeId)?.flows ?? []).map((flow) => flow.id));
  const flows = now.editor.document.flows.filter((flow) => included.has(flow.id));
  if (flows.length === 0) {
    now.ui.notify('No flow in this view includes it.');
    return;
  }
  if (flows.length === 1) return showFlow(now, flows[0]!.id);
  return { prompt: QUESTIONS.flows, options: flows.map((flow) => lensOption(now, flow, showFlow)) };
}

/** `whichFlows` for a surface with no picker of its own: several flows open the palette on theirs. */
export function showFlows(ctx: CommandContext, nodeId: string): void {
  const stage = whichFlows(ctx, nodeId);
  if (stage) fresh(ctx).ui.openCommandPaletteOn(stage);
}

/* ------------------------------------------------------------ what a focus says -- */

/** What a shape is called in a sentence: the first line of its name, or what it is when it has none. */
export function nameIn(node: DraftNode): string {
  const first = node.text?.split('\n')[0]?.trim();
  return first || `this ${displayNameFor(node)}`;
}

export interface Sentence {
  /** `What Orders reaches · 5 parts`, `… · 3 parts, 1 boundary`, `… · 1 boundary`. */
  says: string;
  /** `2 in other views`, when some of them are not drawn in the view on screen. */
  elsewhere: string | null;
}

const SUBJECTS: Record<ReachWay, (name: string) => string> = {
  reaches: (name) => `What ${name} reaches`,
  reachedBy: (name) => `What reaches ${name}`,
  around: (name) => `What’s around ${name}`,
};

/**
 * The indicator's words for a focus that answers a question: which question, of what, and how many
 * parts the answer is, each counted once however often it is drawn. A Boundary an arrow is drawn to
 * is said to be a boundary, apart from the parts: it is not one, and the drawing does not say the
 * arrow reaches what it holds.
 */
export function sentenceOf(way: ReachWay, name: string, found: { parts: number; boundaries: number }, away: number): Sentence {
  const boundaries = found.boundaries === 1 ? '1 boundary' : `${found.boundaries} boundaries`;
  const counted = found.boundaries === 0 ? count(found.parts, 'part') : found.parts === 0 ? boundaries : `${count(found.parts, 'part')}, ${boundaries}`;
  return {
    says: `${SUBJECTS[way](name)} · ${counted}`,
    elsewhere: away === 0 ? null : away === 1 ? '1 in another view' : `${away} in other views`,
  };
}

/** `inside Shop` as it leads a row's hint: `Inside Shop`. */
const sentence = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);

/**
 * The parts of an answer that the view on screen does not draw, as a picker: one row to a part,
 * rows for one view together, each saying where it is in the words every surface uses (`whereOf`).
 * Choosing one goes there by the journey a drawing in another view is reached by, so Back returns.
 * `null` when everything in the answer is on screen.
 */
export function elsewhereStage(state: FileState, question: FocusQuestion): CommandStage | null {
  const answer = answerOf(state, question);
  const asked = nodeIndex(state.document.nodes).get(question.nodeId);
  if (!answer || !asked || answer.away.length === 0) return null;
  const file = fileOf(state);
  // Read whole: an answer asked of a proposed part may lead to other proposed parts.
  const model = modelOf(file, { proposed: true });
  const places = answer.away.flatMap((id) => {
    const part = model.entities.get(id);
    // A Boundary is known by its own shape's id; a part by its own, or its stand-in's when it is drawn more than once.
    const drawing = drawingOf(file, part ? shapeOf(part) : id);
    return drawing ? [drawing] : [];
  });
  // Nearest first as the walk found them, then gathered by view, in the order each view first appears.
  const order = new Map<string, number>();
  for (const place of places) if (!order.has(pathKey(place.path))) order.set(pathKey(place.path), order.size);
  places.sort((a, b) => order.get(pathKey(a.path))! - order.get(pathKey(b.path))!);
  const options: CommandOption[] = places.map((place) => ({
    // A place, not an action: the palette's history keeps commands, and leaves `jump-` rows out.
    id: `jump-reach:${place.node.id}`,
    title: displayNameFor(place.node),
    hint: sentence(whereOf(place.owners)),
    keywords: place.owners.map(displayNameFor),
    run: (inner) => void goToDrawing(inner, { id: place.node.id, path: place.path }, question.nodeId),
  }));
  return { prompt: `${SUBJECTS[question.ask](nameIn(asked))}, in other views`, options };
}

/**
 * Keeps a focus that answers a question true to the drawing it is asked of. The answer was read
 * when the question was asked; an edit under it (a connector drawn, an undo, a collaborator's
 * change) may have made it another answer, and the indicator counts the one the drawing gives now.
 * So what is lit follows: asked again, or left when there is nothing to show any more. Called by
 * the indicator, the one thing mounted for exactly as long as a focus is on.
 */
export function settleAnswer(): void {
  const editor = useEditorStore.getState();
  const { focus } = editor;
  if (!focus.active || !focus.question) return;
  const answer = answerOf(editor, focus.question);
  if (!answer) {
    editor.exitFocus();
    return;
  }
  const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id, index) => id === b[index]);
  if (!same(answer.nodeIds, focus.nodeIds) || !same(answer.edgeIds, focus.edgeIds)) editor.enterFocus(answer.nodeIds, answer.edgeIds, focus.question);
}

/* --------------------------------------------------------------- the commands -- */

/**
 * The questions a selected part can be asked, each only while its answer is not empty: a part
 * joined to nothing and in no flow offers none of them, and neither does a note with a line to
 * one, which is annotation and no relation. All of them move the eye and nothing else, so they
 * stay on a shared, read-only diagram.
 */
export function exploreCommands(ctx: CommandContext, node: DraftNode): Command[] {
  if (!isArchitecture(node)) return [];
  const reading = exploreOf(ctx.editor, node.id);
  if (!reading) return [];
  const commands: Command[] = [];
  // Asked whenever an arrow leads anywhere that way, to a part or to a Boundary.
  const reaches = reading.reaches.parts + reading.reaches.boundaries;
  const reachedBy = reading.reachedBy.parts + reading.reachedBy.boundaries;
  if (reaches + reachedBy > 0) {
    // Everything the arrows lead to from it and everything that leads to it, at once. The focus
    // says what it is showing, and how much of it is in other views, so nothing is said in a toast.
    commands.push({
      id: AROUND,
      title: QUESTIONS.around,
      group: 'selection',
      hint: 'What it reaches and what reaches it',
      keywords: ['touches', 'what it touches', 'whats around', "what's around", 'neighbours', 'neighbors', 'impact', 'blast radius', 'depends', 'dependencies', 'upstream', 'downstream', 'reach', 'consumers', 'what breaks'],
      run: (inner) => ask(inner, node.id, 'around'),
    });
  }
  if (reaches > 0) {
    commands.push({
      id: REACHES,
      title: QUESTIONS.reaches,
      group: 'selection',
      hint: 'Follows the arrows from it',
      keywords: ['reaches', 'downstream', 'depends', 'dependencies', 'uses', 'calls', 'where does it go', 'impact'],
      run: (inner) => ask(inner, node.id, 'reaches'),
    });
  }
  if (reachedBy > 0) {
    commands.push({
      id: REACHED_BY,
      title: QUESTIONS.reachedBy,
      group: 'selection',
      hint: 'Follows the arrows that lead to it',
      keywords: ['reached by', 'upstream', 'dependents', 'consumers', 'callers', 'used by', 'who uses', 'impact'],
      run: (inner) => ask(inner, node.id, 'reachedBy'),
    });
  }
  if (reading.flows.length > 0) {
    commands.push({
      id: FLOWS,
      title: QUESTIONS.flows,
      group: 'selection',
      hint: reading.flows.length === 1 ? reading.flows[0]!.title : count(reading.flows.length, 'flow'),
      keywords: ['flow', 'flows', 'steps', 'passes through', 'walkthrough', 'lens', 'story'],
      run: (inner) => whichFlows(inner, node.id),
    });
  }
  return commands;
}
