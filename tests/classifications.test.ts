import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dimensionNamed, dimensionsOf, removeClass, renameClass, tintsOf, typedClass, type Dimension } from '../src/classifications/names';
import { applyChanges } from '../src/collab/apply';
import { diffFile } from '../src/collab/diff';
import { sanitizeChanges } from '../src/collab/sanitize';
import { litFor, pickedCrossings, readClasses, tagOf, type ClassView } from '../src/classifications/view';
import { classifyStage, editClassesStage } from '../src/commands/classify';
import { contextMenuCommandsFor, menuItemsOf } from '../src/commands/contextMenu';
import { rank } from '../src/commands/fuzzy';
import { commandsFor } from '../src/commands/registry';
import type { CommandContext, CommandOption, CommandStage } from '../src/commands/types';
import { viewOf } from '../src/depth/tree';
import { canClassify, classify, cleanClassifications, withClass } from '../src/document/classifications';
import { createDocument, createEdge, createNode, type CreateNodeInput } from '../src/document/factory';
import { LIMITS } from '../src/document/limits';
import type { Classifications, DraftDocument, DraftEdge, DraftNode } from '../src/document/types';
import { parseDocument } from '../src/document/validate';
import { serializeDocument } from '../src/export/project';
import { renderDocumentSvg } from '../src/render/svg/document';
import { decodeShareLink, encodeShareLink } from '../src/share/link';
import { classesOnScreen, dimensionShown, hideClasses, pickClasses, settlePick, showClasses, tagShown } from '../src/store/classView';
import { __resetInteraction, fileOf, isEdgeFocused, isNodeFocused, useEditorStore } from '../src/store/editorStore';
import { useUiStore } from '../src/store/uiStore';
import { stubContext } from './commandStubs';

vi.mock('../src/lib/preferences', async (original) => ({ ...(await original<object>()), readPreference: () => null, writePreference: () => undefined }));

/**
 * What shapes and Boundaries are declared to be: names a person gives, kept apart from everything else a
 * diagram says. Most of what is held here is what must never happen by itself.
 */
const ZONE = 'Security zone';
const SCOPE = 'Compliance scope';
const store = () => useEditorStore.getState();
const ui = () => useUiStore.getState();
const doc = () => store().document;
const node = (id: string) => doc().nodes.find((entry) => entry.id === id)!;
const context = (): CommandContext => stubContext();
const ids = (commands: { id: string }[]) => commands.map((command) => command.id);
const all = () => ids(commandsFor(context()));
const inMenu = (id: string) => ids(menuItemsOf(contextMenuCommandsFor(context(), { kind: 'node', id }, { x: 0, y: 0 })).map((item) => item.command));
const select = (...nodes: string[]) => store().setSelection({ nodes, edges: [] });
const add = (input: Partial<CreateNodeInput> & Pick<CreateNodeInput, 'type'>, x = 0, y = 0): DraftNode => store().addNode({ x, y, ...input } as CreateNodeInput)!;
const service = (text: string, x = 0, y = 0) => add({ type: 'service', serviceKind: 'api', text }, x, y);
const join = (from: DraftNode, to: DraftNode) => store().connect(from.id, to.id)!.id;
const run = (command: { run: (ctx: CommandContext) => void | CommandStage } | undefined) => command!.run(context());
const command = (id: string) => commandsFor(context()).find((entry) => entry.id === id);
const option = (stage: CommandStage, title: string, hint?: string): CommandOption =>
  [...stage.options].find((entry) => entry.title === title && (hint === undefined || entry.hint?.startsWith(hint)))!;
const values = (dimension: Dimension | undefined) => dimension?.values.map((value) => [value.name, value.count]);
const shown = () => dimensionShown(store(), ui().classView)?.name;
const view = () => classesOnScreen(store(), ui().classView)!;

beforeEach(() => {
  __resetInteraction();
  store().setDocument(createDocument());
  store().exitFocus();
  useUiStore.setState({ classView: null, readOnly: null, commandPaletteStage: null, toasts: [] });
});

describe('what an element is declared to be', () => {
  const of = (classifications: unknown) => cleanClassifications(classifications);

  it('is names on one line, one value to a dimension, kept in one order', () => {
    expect(of({ [ZONE]: ' CDE ', [SCOPE]: 'In\nscope' })).toEqual({ [SCOPE]: 'In scope', [ZONE]: 'CDE' });
    expect(Object.keys(of({ [ZONE]: 'CDE', [SCOPE]: 'In scope' })!)).toEqual([SCOPE, ZONE]);
    // The same dimension spelled twice is one dimension, as first written.
    expect(of({ [ZONE]: 'CDE', 'security ZONE': 'NCDE' })).toEqual({ [ZONE]: 'CDE' });
    expect(Object.values(of({ [ZONE]: 'x'.repeat(400) })!)[0]).toHaveLength(LIMITS.maxClassificationLength);
  });

  it('is nothing for anything that is not that, and never an empty record', () => {
    for (const raw of [undefined, null, 'CDE', ['CDE'], {}, { [ZONE]: '' }, { '': 'CDE' }, { [ZONE]: 3 }, { [ZONE]: { a: 1 } }]) expect(of(raw)).toBeUndefined();
    // A name every object inherits is a name like any other, and answers only for itself.
    const odd = of(JSON.parse('{"__proto__":"a","constructor":"b"}'))!;
    expect(Object.getPrototypeOf(odd)).toBe(Object.prototype);
    expect(classify({ nodes: [createNode({ type: 'service', x: 0, y: 0 })] }, [], 'constructor', 'x').nodes[0]!.classifications).toBeUndefined();
  });

  it('holds so many at most, and refuses one more rather than dropping another', () => {
    const many = Object.fromEntries(Array.from({ length: LIMITS.maxClassifications + 4 }, (_, index) => [`D${index}`, 'v']));
    expect(Object.keys(of(many)!)).toHaveLength(LIMITS.maxClassifications);
    const full = { ...createNode({ type: 'service', x: 0, y: 0 }), classifications: of(many)! };
    expect(withClass(full, 'One more', 'v')).toBe(full);
    expect(withClass(full, 'D0', 'w').classifications!.D0).toBe('w');
  });

  it('is said of parts of the architecture and of Boundaries, never of what is written about them', () => {
    const can = (type: DraftNode['type']) => canClassify({ type });
    expect((['service', 'database', 'queue', 'actor', 'component', 'artifact', 'group'] as const).every(can)).toBe(true);
    // A Junction is where lines meet and is nothing itself; it is seen through instead.
    expect((['note', 'text', 'ellipse', 'code', 'sequence'] as const).some(can)).toBe(false);
  });

  it('is kept by a file, from the elements that can have one', () => {
    const orders = service('Orders');
    const note = add({ type: 'note', text: 'CDE?' });
    store().classify([orders.id, note.id], ZONE, 'CDE');
    const file = JSON.parse(serializeDocument(doc())) as { nodes: Record<string, unknown>[] };
    file.nodes.find((entry) => entry.id === note.id)!.classifications = { [ZONE]: 'CDE' };
    const opened = (text: string): DraftDocument => {
      const result = parseDocument(text);
      if (!result.ok) throw new Error(result.error);
      return result.document;
    };
    const read = opened(JSON.stringify(file));
    expect(read.nodes.find((entry) => entry.id === orders.id)!.classifications).toEqual({ [ZONE]: 'CDE' });
    expect(read.nodes.find((entry) => entry.id === note.id)!.classifications).toBeUndefined();
    expect(serializeDocument(opened(serializeDocument(read)))).toBe(serializeDocument(read));
  });

  it('comes with a copy, stays through a change of kind, and is one undo step', () => {
    const orders = service('Orders');
    const billing = service('Billing', 300);
    store().classify([orders.id, billing.id], ZONE, 'NCDE');
    expect([orders, billing].map(({ id }) => node(id).classifications)).toEqual([{ [ZONE]: 'NCDE' }, { [ZONE]: 'NCDE' }]);
    store().undo();
    expect([orders, billing].map(({ id }) => node(id).classifications)).toEqual([undefined, undefined]);
    store().redo();
    select(orders.id);
    store().duplicateSelection();
    expect(node(store().selection.nodes[0]!).classifications).toEqual({ [ZONE]: 'NCDE' });
    select(billing.id);
    store().convertSelection('database');
    expect(node(billing.id)).toMatchObject({ type: 'database', classifications: { [ZONE]: 'NCDE' } });
  });
});

/** A file with a part drawn in two views, and more in the inner one. */
function twoViews(): DraftDocument {
  const base = createDocument();
  const part = (id: string, text: string, extra: Partial<DraftNode> = {}): DraftNode => ({ ...createNode({ type: 'service', serviceKind: 'api', x: 0, y: 0, text }), id, ...extra });
  return {
    ...base,
    nodes: [
      part('cards', 'Cards', { same: 'cards', classifications: { [ZONE]: 'CDE' } }),
      part('shop', 'Shop', {
        classifications: { [ZONE]: 'NCDE' },
        inside: {
          nodes: [part('cards-again', 'Cards', { same: 'cards', classifications: { [ZONE]: 'CDE' } }), part('cart', 'Cart', { classifications: { [ZONE]: 'NCDE', Tier: 'Tier 10' } }), part('till', 'Till', { classifications: { Tier: 'Tier 2' } })],
          edges: [],
          flows: [],
        },
      } as unknown as Partial<DraftNode>),
    ],
  };
}

describe('the names a file uses', () => {
  it('are read from what is classified, over every view, each thing once', () => {
    const file = twoViews();
    expect(dimensionsOf(file).map((entry) => entry.name)).toEqual([ZONE, 'Tier']);
    expect(values(dimensionNamed(file, ZONE))).toEqual([['CDE', 1], ['NCDE', 2]]);
    expect(values(dimensionNamed(file, 'Tier'))).toEqual([['Tier 2', 1], ['Tier 10', 1]]);
    // No list is kept anywhere: what nothing uses is not there.
    expect(dimensionsOf(removeClass(file, 'Tier', null)).map((entry) => entry.name)).toEqual([ZONE]);
    expect(dimensionsOf(createDocument())).toEqual([]);
  });

  it('are listed in the order a known dimension has, and by name otherwise', () => {
    const file = createDocument();
    const with_ = (dimension: string, ...names: string[]) => ({ ...file, nodes: names.map((value) => ({ ...createNode({ type: 'service', x: 0, y: 0 }), classifications: { [dimension]: value } })) });
    expect(dimensionsOf(with_('Data sensitivity', 'Restricted', 'Secret', 'Public', 'Internal'))[0]!.values.map((value) => value.name)).toEqual(['Public', 'Internal', 'Restricted', 'Secret']);
    expect(dimensionsOf(with_('Region', 'us-east-1', 'eu-west-1'))[0]!.values.map((value) => value.name)).toEqual(['eu-west-1', 'us-east-1']);
  });

  it('are the same list while shapes only move', () => {
    const orders = service('Orders');
    store().classify([orders.id], ZONE, 'CDE');
    const before = dimensionsOf(doc());
    store().commitMove(new Map([[orders.id, { x: 90, y: 40 }]]), [orders.id]);
    expect(dimensionsOf(doc())).toBe(before);
  });

  it('are renamed, joined and removed everywhere at once', () => {
    const file = twoViews();
    const inner = (at: DraftDocument, id: string) => viewOf(at, ['shop'])!.nodes.find((entry) => entry.id === id)!.classifications;
    const renamed = renameClass(file, ZONE, 'NCDE', 'Outside CDE');
    expect(inner(renamed, 'cart')).toEqual({ [ZONE]: 'Outside CDE', Tier: 'Tier 10' });
    expect(renamed.nodes[1]!.classifications).toEqual({ [ZONE]: 'Outside CDE' });
    // One value given another's name is that value from then on.
    expect(values(dimensionNamed(renameClass(file, ZONE, 'NCDE', 'CDE'), ZONE))).toEqual([['CDE', 3]]);
    expect(dimensionsOf(renameClass(file, 'Tier', null, 'Criticality')).map((entry) => entry.name)).toEqual(['Criticality', ZONE]);
    // An element may be something in both, so two dimensions are never made one.
    expect(renameClass(file, 'Tier', null, ZONE)).toBe(file);
    expect(renameClass(file, 'Tier', null, ' ')).toBe(file);
    expect(inner(removeClass(file, ZONE, 'NCDE'), 'cart')).toEqual({ Tier: 'Tier 10' });
    expect(removeClass(file, 'Nothing', null)).toBe(file);
  });

  it('take a tint each, never the selection’s, and the known ones keep theirs', () => {
    const dimension = (...names: string[]): Dimension => ({ name: ZONE, values: names.map((name) => ({ name, count: 1 })) });
    const five = tintsOf(dimension('CDE', 'NCDE', 'DMZ', 'Trusted', 'Untrusted'));
    expect(new Set(five.values()).size).toBe(5);
    expect([...five.values()]).not.toContain('teal');
    expect([...five.values()]).not.toContain('neutral');
    const two = tintsOf(dimension('CDE', 'NCDE'));
    expect([two.get('CDE'), two.get('NCDE')]).toEqual([five.get('CDE'), five.get('NCDE')]);
    // More values than tints repeat them; the name is written on every one.
    expect(tintsOf(dimension(...Array.from({ length: 12 }, (_, index) => `Zone ${index}`))).size).toBe(12);
  });

  it('are understood when written out, in the spelling the document has', () => {
    const file = twoViews();
    expect(typedClass('security zone:  cde ', dimensionsOf(file))).toEqual({ dimension: ZONE, value: 'CDE' });
    expect(typedClass('Owner tier: Gold', dimensionsOf(file))).toEqual({ dimension: 'Owner tier', value: 'Gold' });
    for (const typed of ['CDE', 'Security zone:', ': CDE']) expect(typedClass(typed, dimensionsOf(file))).toBeUndefined();
  });
});

/** One view of shapes joined up, each declared as given. */
function graph(nodes: Record<string, Partial<DraftNode> & { is?: string }>, edges: [string, string][]): { nodes: DraftNode[]; edges: DraftEdge[] } {
  return {
    nodes: Object.entries(nodes).map(([id, { is, ...extra }]) => ({
      ...createNode({ type: extra.type ?? 'service', x: 0, y: 0, text: id }),
      ...extra,
      id,
      ...(is ? { classifications: { [ZONE]: is } as Classifications } : {}),
    })),
    edges: edges.map(([source, target]) => createEdge({ source, target, id: `${source}>${target}` })),
  };
}
const reading = (made: ReturnType<typeof graph>): ClassView => readClasses(made, dimensionNamed({ ...createDocument(), ...made }, ZONE)!);
const crossed = (seen: ClassView) => seen.crossings.map(({ edge, between }) => `${edge} ${between.map((pair) => pair.join('→')).join(', ')}`);

describe('what a view declares', () => {
  it('counts each value and what has none, and says nothing of a Boundary without one', () => {
    const seen = reading(graph({ a: { is: 'CDE' }, b: { is: 'NCDE' }, c: {}, zone: { type: 'group' }, vault: { type: 'group', is: 'CDE' }, note: { type: 'note' } }, []));
    expect(seen.rows.map((row) => [row.value, row.ids])).toEqual([['CDE', ['a', 'vault']], ['NCDE', ['b']]]);
    expect(seen.undeclared).toEqual(['c']);
  });

  it('never takes a value from the Boundary round a shape', () => {
    const seen = reading(graph({ zone: { type: 'group', is: 'CDE' }, inner: { parentId: 'zone' }, other: { is: 'NCDE' } }, [['inner', 'other']]));
    expect(seen.undeclared).toEqual(['inner']);
    expect(seen.crossings).toEqual([]);
    expect(seen.unknown).toBe(1);
  });

  it('finds the connectors between things declared differently, and counts what it cannot tell', () => {
    const seen = reading(graph({ a: { is: 'CDE' }, b: { is: 'NCDE' }, c: { is: 'CDE' }, d: {} }, [['a', 'b'], ['b', 'c'], ['a', 'c'], ['a', 'd']]));
    expect(crossed(seen)).toEqual(['a>b CDE→NCDE', 'b>c NCDE→CDE']);
    expect(seen.unknown).toBe(1);
  });

  it('sees through a Junction to what it leads on to', () => {
    const seen = reading(graph({ a: { is: 'NCDE' }, j: { type: 'ellipse' }, b: { is: 'CDE' }, c: { is: 'NCDE' } }, [['a', 'j'], ['j', 'b'], ['j', 'c']]));
    // The trunk leads to both, one of them declared otherwise; the branch to the same zone crosses nothing.
    expect(crossed(seen)).toEqual(['a>j NCDE→CDE', 'j>b NCDE→CDE']);
    expect(seen.undeclared).toEqual([]);
    expect(seen.unknown).toBe(0);
  });

  it('answers for a Boundary at an end with what the Boundary itself is', () => {
    const seen = reading(graph({ a: { is: 'NCDE' }, bus: { type: 'group', is: 'CDE' }, topic: { type: 'queue', parentId: 'bus' } }, [['a', 'bus'], ['a', 'topic']]));
    expect(crossed(seen)).toEqual(['a>bus NCDE→CDE']);
    expect(seen.unknown).toBe(1);
  });

  it('lights the values picked, and the connectors between them when that is what is asked', () => {
    const seen = reading(graph({ a: { is: 'CDE' }, b: { is: 'NCDE' }, c: { is: 'DMZ' }, d: {} }, [['a', 'b'], ['b', 'c'], ['a', 'd']]));
    const lit = (picked: (string | null)[], between = false) => litFor(seen, { dimension: ZONE, values: picked, between });
    expect(lit(['CDE'])).toEqual({ nodeIds: ['a'], edgeIds: [] });
    expect(lit(['CDE', null])).toEqual({ nodeIds: ['a', 'd'], edgeIds: [] });
    expect(lit([], true)).toEqual({ nodeIds: ['a', 'b', 'c'], edgeIds: ['a>b', 'b>c'] });
    // One picked: from it to anything declared otherwise. Two: only what joins those two.
    expect(pickedCrossings(seen, ['DMZ']).map(({ edge }) => edge)).toEqual(['b>c']);
    expect(pickedCrossings(seen, ['CDE', 'NCDE']).map(({ edge }) => edge)).toEqual(['a>b']);
    expect(pickedCrossings(seen, ['CDE', 'DMZ'])).toEqual([]);
  });
});

describe('the tag', () => {
  const tag = (made: ReturnType<typeof graph>, id: string) => tagOf(made.nodes, made.nodes.find((entry) => entry.id === id)!, dimensionNamed({ ...createDocument(), ...made }, ZONE)!)?.text;
  const folded = { width: 300, height: 200 };

  it('is what the element itself is declared, and nothing on one that is not', () => {
    const made = graph({ zone: { type: 'group' }, a: { is: 'CDE', parentId: 'zone' } }, []);
    expect(tag(made, 'a')).toBe('CDE');
    expect(tag(made, 'zone')).toBeUndefined();
  });

  it('of a collapsed Boundary says what it holds apart from what it is', () => {
    const inside = { a: { is: 'CDE', parentId: 'zone' }, b: { is: 'NCDE', parentId: 'zone' }, c: { parentId: 'zone' } };
    expect(tag(graph({ zone: { type: 'group', folded }, ...inside }, []), 'zone')).toBe('Holds CDE, NCDE');
    expect(tag(graph({ zone: { type: 'group', folded, is: 'CDE' }, ...inside }, []), 'zone')).toBe('CDE · holds NCDE');
    expect(tag(graph({ zone: { type: 'group', folded, is: 'CDE' }, a: inside.a }, []), 'zone')).toBe('CDE');
    expect(tag(graph({ zone: { type: 'group', folded }, ...inside, d: { is: 'DMZ', parentId: 'zone' } }, []), 'zone')).toBe('Holds CDE, NCDE +1');
  });
});

describe('showing them', () => {
  it('belongs to the diagram it was asked of, and to names it still uses', () => {
    const orders = service('Orders');
    store().classify([orders.id], ZONE, 'CDE');
    showClasses(ZONE);
    expect(shown()).toBe(ZONE);
    expect(tagShown(store(), ui().classView, node(orders.id))?.text).toBe('CDE');
    // Nothing is classified any more: nothing is shown, and an undo brings both back.
    store().undo();
    expect(shown()).toBeUndefined();
    store().redo();
    expect(shown()).toBe(ZONE);
    const other = twoViews();
    store().setDocument(other);
    expect(shown()).toBeUndefined();
  });

  it('is no change to the diagram: not saved, and nothing to undo', () => {
    const orders = service('Orders');
    store().classify([orders.id], ZONE, 'CDE');
    const before = doc();
    showClasses(ZONE);
    pickClasses(view(), { dimension: ZONE, values: ['CDE'], between: false });
    hideClasses();
    expect(doc()).toBe(before);
    expect(store().focus.active).toBe(false);
  });

  it('lights only the connectors asked for, and keeps them true to the drawing', () => {
    const [orders, cards, vault] = [service('Orders'), service('Cards', 300), service('Vault', 600)];
    store().classify([orders.id], ZONE, 'NCDE');
    store().classify([cards.id, vault.id], ZONE, 'CDE');
    const [between, within] = [join(orders, cards), join(cards, vault)];
    const again = join(cards, orders);
    showClasses(ZONE);
    pickClasses(view(), { dimension: ZONE, values: [], between: true });
    const edge = (id: string) => doc().edges.find((entry) => entry.id === id)!;
    expect(isEdgeFocused(store().focus, edge(between))).toBe(true);
    expect(isEdgeFocused(store().focus, edge(again))).toBe(true);
    expect(isEdgeFocused(store().focus, edge(within))).toBe(false);
    expect(isNodeFocused(store().focus, vault.id)).toBe(false);
    // Said to be the same after all: what ran between them no longer does.
    store().classify([orders.id], ZONE, 'CDE');
    settlePick(view());
    expect(store().focus.active).toBe(false);
  });

  it('reads the view again only when something it says has changed', () => {
    const orders = service('Orders');
    store().classify([orders.id], ZONE, 'CDE');
    showClasses(ZONE);
    const before = view();
    store().commitMove(new Map([[orders.id, { x: 400, y: 10 }]]), [orders.id]);
    expect(view()).toBe(before);
    service('Billing', 800);
    expect(view().undeclared).toHaveLength(1);
  });
});

describe('the commands', () => {
  it('leave a diagram that classifies nothing as it was', () => {
    const orders = service('Orders');
    select(orders.id);
    expect(all()).toContain('classify');
    expect(all().filter((id) => id.startsWith('classes-') || id === 'classify-inside')).toEqual([]);
    expect(inMenu(orders.id)).not.toContain('classify');
    store().classify([orders.id], ZONE, 'CDE');
    expect(inMenu(orders.id)).toContain('classify');
    expect(all()).toEqual(expect.arrayContaining(['classes-show', 'classes-edit']));
    select(add({ type: 'note', text: 'n' }).id);
    expect(all()).not.toContain('classify');
  });

  it('offer common names first, and the document’s own before those once it has some', () => {
    const orders = service('Orders');
    const first = classifyStage(context(), [orders.id]);
    expect(first.options.slice(0, 2).map((entry) => `${entry.hint}: ${entry.title}`)).toEqual([`${ZONE}: CDE`, `${ZONE}: NCDE`]);
    run(option(first, 'Restricted'));
    expect(node(orders.id).classifications).toEqual({ 'Data sensitivity': 'Restricted' });
    // What was just said is on show, so a declaration is never something that seems not to have happened.
    expect(shown()).toBe('Data sensitivity');
    const next = classifyStage(context(), [orders.id]);
    expect(next.options.slice(0, 5).map((entry) => entry.title)).toEqual(['Public', 'Internal', 'Confidential', 'Restricted', 'Not classified']);
    expect(option(next, 'Restricted').hint).toBe('Data sensitivity · current');
    run(option(next, 'Not classified'));
    expect(node(orders.id).classifications).toBeUndefined();
  });

  it('find a classification by its own name, and declare nothing until its value is picked', () => {
    const orders = service('Orders');
    const first = (query: string) => {
      const stage = classifyStage(context(), [orders.id]);
      return rank(query, stage.options, undefined, () => true)[0]?.entry ?? stage.typed!(query)[0]!;
    };
    // Picked with Enter: the first row is the classification and never its first value.
    for (const query of ['Security zone', 'security', 'sec', 'zone', 'Security zone:', 'security zone: ']) expect([query, first(query).title]).toEqual([query, ZONE]);
    for (const [query, name] of [['scope', 'Compliance scope'], ['data', 'Data sensitivity'], ['criticality', 'Business criticality']]) expect(first(query!).title).toBe(name);
    // A value by its own name is that value, alone or said with what it is of.
    for (const [query, name] of [['cde', 'CDE'], ['critical', 'Critical'], ['public', 'Public'], ['security ncde', 'NCDE'], ['security zone cde', 'CDE'], ['data restricted', 'Restricted']]) expect([query, first(query!).title]).toEqual([query, name]);
    const inner = run(first('security')) as CommandStage;
    expect(node(orders.id).classifications).toBeUndefined();
    expect([inner.prompt, ...inner.options.map((entry) => entry.title)]).toEqual([ZONE, 'CDE', 'NCDE', 'DMZ', 'Trusted', 'Untrusted']);
    expect(inner.typed!('cde')).toEqual([]);
    run(inner.typed!('Vault')[0]);
    expect(node(orders.id).classifications).toEqual({ [ZONE]: 'Vault' });
    // It is what is typed that asks for one: the list as it opens already says each beside its values.
    expect(classifyStage(context(), [orders.id]).options.filter((entry) => entry.whenTyped).map((entry) => entry.title)).toEqual([ZONE, 'Compliance scope', 'Data sensitivity', 'Business criticality']);
  });

  it('take what is typed as a new value, a whole pair, or a new classification', () => {
    const orders = service('Orders');
    store().classify([orders.id], ZONE, 'CDE');
    const stage = classifyStage(context(), [orders.id]);
    expect(stage.typed!('Vault only').map((entry) => [entry.title, entry.hint])).toEqual([['Vault only', `New in ${ZONE}`], ['New classification “Vault only”…', 'Then its value']]);
    expect(stage.typed!('Cost centre: 4410').map((entry) => [entry.title, entry.hint])).toEqual([['4410', 'Cost centre · new']]);
    // What is already in the list is not offered a second time as something new.
    expect(stage.typed!('cde').map((entry) => entry.title)).toEqual(['New classification “cde”…']);
    expect(stage.typed!('security zone')).toEqual(expect.not.arrayContaining([expect.objectContaining({ hint: 'Then its value' })]));
    const inner = run(stage.typed!('Tier').at(-1)) as CommandStage;
    expect(inner.prompt).toBe('Tier');
    run(inner.typed!('One')[0]);
    expect(node(orders.id).classifications).toEqual({ [ZONE]: 'CDE', Tier: 'One' });
  });

  it('classify several at once, as one step', () => {
    const chosen = [service('Orders'), service('Billing', 300), add({ type: 'group', text: 'VPC', width: 300, height: 200 } as never, 0, 300), add({ type: 'note', text: 'n' }, 600)];
    select(...chosen.map((entry) => entry.id));
    const stage = run(command('classify')) as CommandStage;
    expect(stage.prompt).toBe('Classify 3 elements');
    run(option(stage, 'CDE'));
    expect(chosen.map((entry) => node(entry.id).classifications)).toEqual([{ [ZONE]: 'CDE' }, { [ZONE]: 'CDE' }, { [ZONE]: 'CDE' }, undefined]);
    store().undo();
    expect(chosen.some((entry) => node(entry.id).classifications)).toBe(false);
  });

  it('say that what is in a Boundary was left alone, and classify it only when asked', () => {
    const zone = add({ type: 'group', text: 'Payments', width: 500, height: 300 } as never);
    const [cards, vault] = [add({ type: 'service', text: 'Cards', parentId: zone.id } as never, 40, 80), add({ type: 'service', text: 'Vault', parentId: zone.id } as never, 260, 80)];
    store().classify([vault.id], ZONE, 'DMZ');
    run(option(classifyStage(context(), [zone.id]), 'CDE'));
    expect([zone, cards, vault].map(({ id }) => node(id).classifications?.[ZONE])).toEqual(['CDE', undefined, 'DMZ']);
    const [notice] = ui().toasts;
    expect(notice!.message).toBe('Only the boundary is CDE, not what is in it.');
    notice!.action!.run();
    const stage = ui().commandPaletteStage!;
    expect(stage.options.map((entry) => [entry.title, entry.hint])).toEqual([['CDE for 1 element', `${ZONE} · only what has none`], ['CDE for all 2', `${ZONE} · replaces 1`]]);
    run(stage.options[0]);
    expect([cards, vault].map(({ id }) => node(id).classifications?.[ZONE])).toEqual(['CDE', 'DMZ']);
    select(zone.id);
    run((run(command('classify-inside')) as CommandStage).options.at(-1));
    expect([cards, vault].map(({ id }) => node(id).classifications?.[ZONE])).toEqual(['CDE', 'CDE']);
    // Everything in it is as it is: there is nothing left to offer.
    expect(all()).not.toContain('classify-inside');
  });

  it('rename, join and remove a name wherever it is used, from one list', () => {
    const [orders, cards] = [service('Orders'), service('Cards', 300)];
    store().classify([orders.id], ZONE, 'NCDE');
    store().classify([cards.id], ZONE, 'CDE');
    showClasses(ZONE);
    const value = run(option(editClassesStage(context(), ZONE), 'NCDE')) as CommandStage;
    expect(value.options.map((entry) => entry.title)).toEqual(['Join with CDE', 'Remove NCDE']);
    expect(value.typed!('cde')).toEqual([]);
    run(value.typed!('Out of the CDE')[0]);
    expect(node(orders.id).classifications).toEqual({ [ZONE]: 'Out of the CDE' });
    const dimension = run(option(editClassesStage(context()), ZONE)) as CommandStage;
    run(dimension.typed!('Zone')[0]);
    expect([orders, cards].map(({ id }) => Object.keys(node(id).classifications!))).toEqual([['Zone'], ['Zone']]);
    // Still what is on show, by its new name.
    expect(shown()).toBe('Zone');
    run((run(option(editClassesStage(context()), 'Zone')) as CommandStage).options.at(-1));
    expect([orders, cards].some(({ id }) => node(id).classifications)).toBe(false);
    store().undo();
    expect(shown()).toBe('Zone');
  });

  it('let a reader and a presenter look, and neither of them declare anything', () => {
    const orders = service('Orders');
    store().classify([orders.id], ZONE, 'CDE');
    select(orders.id);
    useUiStore.setState({ readOnly: { sharedTitle: 'Shared' } });
    expect(all()).toContain('classes-show');
    expect(all().filter((id) => ['classify', 'classify-inside', 'classes-edit'].includes(id))).toEqual([]);
    store().classify([orders.id], ZONE, 'NCDE');
    expect(node(orders.id).classifications).toEqual({ [ZONE]: 'CDE' });
    useUiStore.setState({ readOnly: null });
    store().setMode('present');
    expect(all()).toContain('classes-show');
    run(command('classes-show'));
    expect(shown()).toBe(ZONE);
    expect(all()).toContain('classes-hide');
    store().setMode('edit');
    expect(shown()).toBe(ZONE);
    run(command('classes-hide'));
    expect(shown()).toBeUndefined();
  });

  it('ask which one to show only when there are several', () => {
    const orders = service('Orders');
    store().classify([orders.id], ZONE, 'CDE');
    store().classify([orders.id], SCOPE, 'In scope');
    const stage = run(command('classes-show')) as CommandStage;
    expect(stage.options.map((entry) => entry.title)).toEqual([SCOPE, ZONE]);
    run(stage.options[1]);
    expect(shown()).toBe(ZONE);
  });
});

describe('a thing drawn in more than one view', () => {
  it('is declared the same in all of them', () => {
    store().setDocument(twoViews());
    store().classify(['cards'], SCOPE, 'In scope');
    expect(viewOf(fileOf(store()), ['shop'])!.nodes.find((entry) => entry.id === 'cards-again')!.classifications).toEqual({ [ZONE]: 'CDE', [SCOPE]: 'In scope' });
  });
});

describe('an exported picture', () => {
  const picture = (classes?: string) => renderDocumentSvg(doc(), { theme: 'light', ...(classes ? { classes: dimensionNamed(doc(), classes) } : {}) });

  it('carries the tags and a key when they are shown, and is the picture it was when they are not', () => {
    const orders = service('Orders');
    service('Billing', 300);
    const plain = picture();
    store().classify([orders.id], ZONE, 'CDE');
    expect(picture().svg).toBe(plain.svg);
    const tagged = picture(ZONE);
    expect(tagged.svg.match(/>CDE</g)).toHaveLength(2);
    expect(tagged.svg).toContain('>Security zone<');
    expect(tagged.svg).toContain('>1 not classified<');
    expect(tagged.height).toBeGreaterThan(plain.height);
  });

  it('counts what is in it, and has no key for a view that uses none', () => {
    const [orders, billing] = [service('Orders'), service('Billing', 300)];
    store().classify([orders.id], ZONE, 'CDE');
    store().classify([billing.id], ZONE, 'NCDE');
    const only = renderDocumentSvg(doc(), { theme: 'light', only: new Set([orders.id]), classes: dimensionNamed(doc(), ZONE) });
    expect(only.svg).toContain('>CDE<');
    expect(only.svg).not.toContain('NCDE');
    const none = renderDocumentSvg({ ...createDocument(), nodes: [createNode({ type: 'service', x: 0, y: 0 })] }, { theme: 'light', classes: dimensionNamed(doc(), ZONE) });
    expect(none.svg).not.toContain('Security zone');
  });
});

describe('what leaves the app', () => {
  it('carries them in a read-only link, in every view', async () => {
    const link = await encodeShareLink(twoViews(), 'https://example.test/app/');
    if (!('url' in link)) throw new Error('Expected a link');
    const opened = await decodeShareLink(new URL(link.url).hash);
    if (!opened?.ok) throw new Error('Expected the shared diagram');
    expect(dimensionsOf(opened.document)).toEqual(dimensionsOf(twoViews()));
  });

  it('reaches a collaborator as one field, and takes only what a file could say from one', () => {
    const before = twoViews();
    const after = renameClass(before, ZONE, 'CDE', 'Cardholder data');
    const changes = diffFile(before, after);
    expect(changes.map((change) => (change.kind === 'fields' ? Object.keys(change.set) : change.kind))).toEqual([['classifications'], ['classifications']]);
    const received = sanitizeChanges(JSON.parse(JSON.stringify(changes)), before);
    if (!received.ok) throw new Error(received.reason);
    expect(dimensionsOf(applyChanges(before, received.changes))).toEqual(dimensionsOf(after));
    const odd = sanitizeChanges([{ kind: 'fields', target: 'node', id: 'cards', set: { classifications: { [ZONE]: { nested: true }, Tier: ' One ' } } }], before);
    if (!odd.ok) throw new Error(odd.reason);
    expect(applyChanges(before, odd.changes).nodes[0]!.classifications).toEqual({ Tier: 'One' });
  });
});
