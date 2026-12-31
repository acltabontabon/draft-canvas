import { dimensionsOf, EXAMPLES, inOrder, typedClass, type Dimension } from '../classifications/names';
import { canClassify, classIn, cleanClassName, sameClassName } from '../document/classifications';
import { displayNameFor } from '../document/factory';
import { descendantsOf } from '../document/operations';
import type { DraftNode } from '../document/types';
import { count } from '../lib/plural';
import { dimensionShown, hideClasses, showClasses } from '../store/classView';
import { fileOf, useEditorStore } from '../store/editorStore';
import { useUiStore } from '../store/uiStore';
import type { Command, CommandContext, CommandOption, CommandStage } from './types';

/**
 * Saying what shapes and Boundaries are, in the person's own words, and looking at the diagram by it
 * (`document/classifications.ts`). Everything is a name picked or typed in one list: there is nothing to
 * set up before the first one, and no place where they are managed. What is said is shown at once, because
 * a declaration nobody can see on the drawing would look like nothing had happened.
 */
export const CLASSIFY = 'classify';
export const SHOW_CLASSES = 'classes-show';

const nameOf = (node: DraftNode) => displayNameFor(node).split('\n')[0]!.trim();
const elements = (n: number) => count(n, 'element');

const chosenOf = (ctx: CommandContext, ids: readonly string[]): DraftNode[] => ctx.editor.document.nodes.filter((node) => ids.includes(node.id) && canClassify(node));

/** Whether anything in the file is classified: what decides if a menu, a legend or a reader has a row for it. */
export function hasClasses(ctx: Pick<CommandContext, 'editor'>): boolean {
  return dimensionsOf(fileOf(ctx.editor)).length > 0;
}

function declare(ctx: CommandContext, ids: readonly string[], dimension: string, value: string | null): void {
  if (!ctx.editor.classify(ids, dimension, value) || value === null) return;
  showClasses(dimension);
  // Being inside a Boundary declares nothing, which is worth saying at the one moment it could be taken
  // otherwise, with the way to do it for whoever meant to.
  const now = { ...ctx, editor: useEditorStore.getState() };
  const boundary = ids.length === 1 ? chosenOf(now, ids).find((node) => node.type === 'group') : undefined;
  const stage = boundary && insideStage(now, boundary, dimension);
  if (stage && stage.options.length > 0) {
    ctx.ui.notify(`Only the boundary is ${value}, not what is in it.`, 'info', { label: 'Classify what is inside…', run: () => useUiStore.getState().openCommandPaletteOn(stage) });
  }
}

/* ---------------------------------------------------------- classifying -- */

/** A value gives way to a classification by its own name, where a word is in both: that one declares nothing yet. */
const VALUE_HANDICAP = 0.5;

/** The rows that say `nodes` are a value of `dimension`, or are no longer anything in it. */
function valueRows(nodes: readonly DraftNode[], ids: readonly string[], dimension: string, values: readonly string[]): CommandOption[] {
  const rows = values.map((value): CommandOption => ({
    id: `classify:${dimension}:${value}`,
    title: value,
    hint: nodes.every((node) => classIn(node, dimension) === value) ? `${dimension} · current` : dimension,
    // As it is said in one breath, too: "security zone cde", "data restricted".
    keywords: [dimension, `${dimension} ${value}`, `${dimension.split(' ')[0]} ${value}`],
    handicap: VALUE_HANDICAP,
    run: (inner) => declare(inner, ids, dimension, value),
  }));
  if (nodes.some((node) => classIn(node, dimension) !== undefined)) {
    rows.push({
      id: `classify:${dimension}:`,
      title: 'Not classified',
      hint: dimension,
      keywords: [dimension, 'remove', 'clear', 'none', 'unclassify'],
      handicap: VALUE_HANDICAP,
      run: (inner) => declare(inner, ids, dimension, null),
    });
  }
  return rows;
}

/** The values of one classification, for whoever named that first, and whatever else is typed as one more. */
function valueStage(ctx: CommandContext, ids: readonly string[], dimension: string, values: readonly string[]): CommandStage {
  return {
    prompt: dimension,
    placeholder: values.length > 0 ? 'Choose one, or type your own' : 'Its value for this, such as High',
    options: valueRows(chosenOf(ctx, ids), ids, dimension, values),
    typed: (typed) => {
      const value = cleanClassName(typed);
      return value && !values.some((entry) => sameClassName(entry, value)) ? [newValue(ids, dimension, value, values.length > 0 ? `New in ${dimension}` : dimension)] : [];
    },
  };
}

const newValue = (ids: readonly string[], dimension: string, value: string, hint: string): CommandOption => ({
  id: `classify-new:${dimension}:${value}`,
  title: value,
  hint,
  run: (inner) => declare(inner, ids, dimension, value),
});

/** A classification there is to choose in, with its values as they are listed: one in use, or one commonly used. */
interface Choice {
  name: string;
  values: readonly string[];
  used: boolean;
}

/**
 * Every value to choose from: those of what is on show first, since one shape after another is usually said
 * to be something in the same way, then the document's others, then what is commonly used and not there yet.
 * Typing the name of a classification finds that one first, and picking it asks for the value.
 */
export function classifyStage(ctx: CommandContext, ids: readonly string[]): CommandStage {
  const nodes = chosenOf(ctx, ids);
  const shown = dimensionShown(ctx.editor, ctx.ui.classView);
  const all = dimensionsOf(fileOf(ctx.editor));
  const used = shown ? [shown, ...all.filter((dimension) => dimension !== shown)] : all;
  const choices: Choice[] = [
    ...used.map((dimension) => ({ name: dimension.name, values: valuesOf(dimension), used: true })),
    ...EXAMPLES.filter((entry) => !used.some((dimension) => sameClassName(dimension.name, entry.name))).map((entry) => ({ ...entry, used: false })),
  ];
  return {
    prompt: `Classify ${nodes.length === 1 ? nameOf(nodes[0]!) : elements(nodes.length)}`,
    placeholder: 'Choose one, or type your own: Security zone: CDE',
    options: [
      ...choices.flatMap(({ name, values }) => valueRows(nodes, ids, name, values)),
      ...choices.map((choice) => ({ ...choiceRow(ids, choice), whenTyped: true as const })),
    ],
    typed: (query) => newClass(query, ids, choices),
  };
}

const choiceRow = (ids: readonly string[], { name, values }: Choice): CommandOption => ({
  id: `classify:${name}`,
  title: name,
  hint: values.join(', '),
  run: (inner) => valueStage(inner, ids, name, values),
});

/** The values of a dimension in use, with those it commonly has beside them. */
function valuesOf({ name, values }: Dimension): string[] {
  const own = values.map((value) => value.name);
  const known = EXAMPLES.find((entry) => sameClassName(entry.name, name))?.values ?? [];
  return inOrder(name, [...own, ...known.filter((value) => !own.some((entry) => sameClassName(entry, value)))]);
}

/**
 * What was typed, as something new: whole ("Security zone: PCI"), as one more value of a dimension there is,
 * or as a dimension of its own, whose value is asked for next.
 */
function newClass(query: string, ids: readonly string[], choices: readonly Choice[]): CommandOption[] {
  const whole = typedClass(query, choices.map(({ name, values }) => ({ name, values: values.map((value) => ({ name: value })) })));
  if (whole) return [newValue(ids, whole.dimension, whole.value, choices.some((choice) => choice.used && choice.name === whole.dimension) ? whole.dimension : `${whole.dimension} · new`)];
  const name = cleanClassName(query.replace(/:\s*$/, ''));
  if (!name) return [];
  const known = choices.find((choice) => sameClassName(choice.name, name));
  // By its name alone it is in the list already, which its colon takes it out of.
  if (known) return query.includes(':') ? [choiceRow(ids, known)] : [];
  return [
    ...(query.includes(':') ? [] : choices.filter((choice) => choice.used && !choice.values.some((value) => sameClassName(value, name))).map((choice) => newValue(ids, choice.name, name, `New in ${choice.name}`))),
    { id: `classify-new-dimension:${name}`, title: `New classification “${name}”…`, hint: 'Then its value', run: (inner) => valueStage(inner, ids, name, []) },
  ];
}

/* -------------------------------------------------------- what is inside -- */

/** What stands inside a Boundary and can be classified, at any depth of it. */
const heldBy = (ctx: CommandContext, id: string): DraftNode[] => chosenOf(ctx, [...descendantsOf(ctx.editor.document, id)]);

/**
 * Giving what a Boundary is declared to what is inside it: asked for, and never what being inside means.
 * Where something inside already says otherwise, leaving that as it is comes first and replacing it says so.
 */
function insideStage(ctx: CommandContext, boundary: DraftNode, only?: string): CommandStage {
  const held = heldBy(ctx, boundary.id);
  const declared = Object.entries(boundary.classifications ?? {}).filter(([dimension]) => only === undefined || dimension === only);
  return {
    prompt: `Classify what is in ${nameOf(boundary)}`,
    options: declared.flatMap(([dimension, value]): CommandOption[] => {
      const without = held.filter((node) => classIn(node, dimension) === undefined);
      const other = held.filter((node) => classIn(node, dimension) !== undefined && classIn(node, dimension) !== value);
      const row = (id: string, nodes: readonly DraftNode[], hint: string): CommandOption => ({
        id: `classify-inside:${id}:${dimension}`,
        title: `${value} for ${id === 'all' ? `all ${held.length}` : elements(nodes.length)}`,
        hint,
        keywords: [dimension],
        run: (inner) => declare(inner, nodes.map((node) => node.id), dimension, value),
      });
      return [
        ...(without.length > 0 ? [row('without', without, other.length > 0 ? `${dimension} · only what has none` : dimension)] : []),
        ...(other.length > 0 ? [row('all', [...without, ...other], `${dimension} · replaces ${other.length}`)] : []),
      ];
    }),
  };
}

/* ------------------------------------------------------ looking, editing -- */

/** Which dimension to show, in a document with several. */
function showStage(dimensions: readonly Dimension[]): CommandStage {
  return {
    prompt: 'Show classifications',
    options: dimensions.map(({ name, values }) => ({
      id: `classes-show:${name}`,
      title: name,
      hint: values.map((value) => value.name).join(', '),
      keywords: values.map((value) => value.name),
      run: () => showClasses(name),
    })),
  };
}

/** Showing and hiding them. Changes nothing, so a reader and a presenter have it too. */
export function classViewCommands(ctx: CommandContext): Command[] {
  const dimensions = dimensionsOf(fileOf(ctx.editor));
  if (dimensions.length === 0) return [];
  const shown = dimensionShown(ctx.editor, ctx.ui.classView);
  const words = ['classification', 'tag', 'label', 'zone', 'scope', 'legend', 'highlight', ...dimensions.map((dimension) => dimension.name)];
  const commands: Command[] = [];
  if (!shown || dimensions.length > 1) {
    commands.push({
      id: SHOW_CLASSES,
      title: dimensions.length > 1 ? 'Show classifications…' : 'Show classifications',
      group: 'view',
      keywords: words,
      hint: dimensions.length > 1 ? undefined : dimensions[0]!.name,
      run: () => (dimensions.length > 1 ? showStage(dimensions) : showClasses(dimensions[0]!.name)),
    });
  }
  if (shown) commands.push({ id: 'classes-hide', title: 'Hide classifications', group: 'view', keywords: words, hint: shown.name, run: () => hideClasses() });
  return commands;
}

/** One name, of a dimension or of a value in it, and what can be done to it wherever it is used. */
function nameStage(ctx: CommandContext, dimension: Dimension, value: string | null): CommandStage {
  const name = value ?? dimension.name;
  const uses = value === null ? undefined : dimension.values.find((entry) => entry.name === value)?.count;
  const others = value === null ? [] : dimension.values.filter((entry) => entry.name !== value);
  const taken = value === null ? dimensionsOf(fileOf(ctx.editor)).filter((entry) => entry.name !== dimension.name) : others;
  const rename = (id: string, title: string, to: string, hint?: string): CommandOption => ({
    id,
    title,
    ...(hint ? { hint } : {}),
    run: (inner) => {
      const showing = dimensionShown(inner.editor, inner.ui.classView)?.name === dimension.name;
      if (inner.editor.renameClassification(dimension.name, value, to) && value === null && showing) showClasses(to);
    },
  });
  return {
    prompt: name,
    placeholder: 'Type a new name, or choose',
    options: [
      ...others.map((entry) => rename(`classes-join:${entry.name}`, `Join with ${entry.name}`, entry.name, elements(entry.count))),
      {
        id: 'classes-remove',
        title: value === null ? `Remove ${name} from everything` : `Remove ${name}`,
        hint: uses === undefined ? count(dimension.values.length, 'value') : elements(uses),
        keywords: ['delete', 'clear'],
        run: (inner) => void inner.editor.removeClassification(dimension.name, value),
      },
    ],
    typed: (query) => {
      const to = cleanClassName(query);
      if (!to || to === name || taken.some((entry) => sameClassName(entry.name, to))) return [];
      return [rename('classes-rename', `Rename to “${to}”`, to, 'Everywhere it is used')];
    },
  };
}

/** The names a document uses, to rename, join or remove: of the dimension given, or of all of them. */
export function editClassesStage(ctx: CommandContext, only?: string): CommandStage {
  const dimensions = dimensionsOf(fileOf(ctx.editor)).filter((dimension) => only === undefined || dimension.name === only);
  return {
    prompt: only ?? 'Classifications',
    options: dimensions.flatMap((dimension): CommandOption[] => [
      { id: `classes-edit:${dimension.name}`, title: dimension.name, hint: 'Rename or remove', run: (inner) => nameStage(inner, dimension, null) },
      ...dimension.values.map((value) => ({
        id: `classes-edit:${dimension.name}:${value.name}`,
        title: value.name,
        hint: `${only === undefined ? `${dimension.name} · ` : ''}${elements(value.count)}`,
        keywords: [dimension.name],
        run: (inner: CommandContext) => nameStage(inner, dimension, value.name),
      })),
    ]),
  };
}

/** What applies to the selected shapes and Boundaries, and the document's own names. */
export function classifyCommands(ctx: CommandContext, ids: readonly string[]): Command[] {
  const nodes = chosenOf(ctx, ids);
  if (nodes.length === 0) return [];
  const commands: Command[] = [
    {
      id: CLASSIFY,
      title: 'Classify…',
      group: 'selection',
      keywords: ['classification', 'tag', 'zone', 'scope', 'sensitivity', 'criticality', 'cde', 'ncde', 'dmz', ...EXAMPLES.map((entry) => entry.name)],
      ...(nodes.length === 1 && nodes[0]!.classifications ? { hint: Object.values(nodes[0]!.classifications).join(' · ') } : {}),
      run: (inner) => classifyStage(inner, ids),
    },
  ];
  const [only] = nodes;
  if (nodes.length === 1 && only!.classifications && insideStage(ctx, only!).options.length > 0) {
    commands.push({
      id: 'classify-inside',
      title: 'Classify what is inside…',
      group: 'selection',
      keywords: ['apply', 'spread', 'contents', 'propagate', 'everything in it'],
      hint: 'As this boundary is',
      run: (inner) => insideStage(inner, only!),
    });
  }
  return commands;
}

export function classNamesCommands(ctx: CommandContext): Command[] {
  if (!hasClasses(ctx)) return [];
  return [
    {
      id: 'classes-edit',
      title: 'Edit classifications…',
      group: 'canvas',
      keywords: ['rename', 'remove', 'merge', 'tags', 'names', 'manage'],
      hint: 'Rename or remove one everywhere',
      run: (inner) => editClassesStage(inner),
    },
  ];
}
