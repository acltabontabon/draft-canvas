/**
 * What a file declares, by name: every dimension anything in it is classified in, the values used in each
 * and how many things have them. Read from the shapes, over every view, and never kept anywhere: there is no
 * list to maintain, and one that is no longer used is no longer there (`document/classifications.ts`).
 */
import { logicalId } from '../appearances/groups';
import { mapRooms, walkGraphs } from '../depth/tree';
import { classIn, cleanClassName, sameClassName, withClass } from '../document/classifications';
import type { Accent, DraftDocument, DraftNode } from '../document/types';

export interface ClassValue {
  name: string;
  /** Things declared so, each once however often it is drawn. */
  count: number;
}

export interface Dimension {
  name: string;
  values: readonly ClassValue[];
}

/**
 * Ways architecture diagrams are commonly read, offered while someone is choosing so that nothing has to be
 * set up or spelled first. Only names: nothing here is applied, checked or given a meaning, and a document
 * is free to use none of them. Their order is the order their values are listed in.
 */
export const EXAMPLES: readonly { name: string; values: readonly string[] }[] = [
  { name: 'Security zone', values: ['CDE', 'NCDE', 'DMZ', 'Trusted', 'Untrusted'] },
  { name: 'Compliance scope', values: ['In scope', 'Out of scope', 'Pending assessment'] },
  { name: 'Data sensitivity', values: ['Public', 'Internal', 'Confidential', 'Restricted'] },
  { name: 'Business criticality', values: ['Critical', 'High', 'Standard'] },
];

const byName = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/** `names` as they are listed: the order a known dimension gives them, then the rest by name ("Tier 2" before "Tier 10"). */
export function inOrder(dimension: string, names: Iterable<string>): string[] {
  const known = EXAMPLES.find((entry) => sameClassName(entry.name, dimension))?.values ?? [];
  const place = (name: string) => {
    const at = known.findIndex((entry) => sameClassName(entry, name));
    return at < 0 ? known.length : at;
  };
  return [...names].sort((a, b) => place(a) - place(b) || byName.compare(a, b) || (a < b ? -1 : 1));
}

function read(file: DraftDocument): readonly Dimension[] {
  const found = new Map<string, Map<string, Set<string>>>();
  walkGraphs(file, (graph) => {
    for (const node of graph.nodes) {
      if (!node.classifications) continue;
      for (const [dimension, value] of Object.entries(node.classifications)) {
        let values = found.get(dimension);
        if (!values) found.set(dimension, (values = new Map()));
        let things = values.get(value);
        if (!things) values.set(value, (things = new Set()));
        things.add(logicalId(node));
      }
    }
  });
  return [...found.keys()]
    .sort((a, b) => byName.compare(a, b) || (a < b ? -1 : 1))
    .map((name) => {
      const values = found.get(name)!;
      return { name, values: inOrder(name, values.keys()).map((value) => ({ name: value, count: values.get(value)!.size })) };
    });
}

const sameDimensions = (a: readonly Dimension[], b: readonly Dimension[]): boolean =>
  a.length === b.length &&
  a.every((one, index) => {
    const other = b[index]!;
    return one.name === other.name && one.values.length === other.values.length && one.values.every((value, at) => value.name === other.values[at]!.name && value.count === other.values[at]!.count);
  });

const cache = new WeakMap<readonly DraftNode[], readonly Dimension[]>();
/** The last answer, handed back while it still says the same: a drag gives the file new shapes on every frame. */
let last: readonly Dimension[] = [];

/** Every dimension `file` classifies anything in, by name, with its values in the order they are listed. */
export function dimensionsOf(file: DraftDocument): readonly Dimension[] {
  const known = cache.get(file.nodes);
  if (known) return known;
  const now = read(file);
  if (!sameDimensions(now, last)) last = now;
  cache.set(file.nodes, last);
  return last;
}

export function dimensionNamed(file: DraftDocument, name: string): Dimension | undefined {
  return dimensionsOf(file).find((dimension) => dimension.name === name);
}

/* ------------------------------------------------------------- editing -- */

/** `file` with `change` made to every element classified in `dimension`, as `value` where one is given. */
function eachDeclared(file: DraftDocument, dimension: string, value: string | null, change: (node: DraftNode, value: string) => DraftNode): DraftDocument {
  return mapRooms(file, (graph) => {
    let changed = false;
    const nodes = graph.nodes.map((node) => {
      const own = classIn(node, dimension);
      if (own === undefined || (value !== null && own !== value)) return node;
      const next = change(node, own);
      if (next !== node) changed = true;
      return next;
    });
    return changed ? { ...graph, nodes } : graph;
  });
}

/**
 * `file` with a dimension, or one value of it, called `name` wherever it is used. Unchanged for a name that
 * is no name, and for a dimension given another dimension's: an element may already be something in both.
 */
export function renameClass(file: DraftDocument, dimension: string, value: string | null, name: string): DraftDocument {
  const to = cleanClassName(name);
  if (!to || to === (value ?? dimension)) return file;
  if (value !== null) return eachDeclared(file, dimension, value, (node) => withClass(node, dimension, to));
  if (dimensionsOf(file).some((entry) => entry.name !== dimension && sameClassName(entry.name, to))) return file;
  return eachDeclared(file, dimension, null, (node, own) => withClass(withClass(node, dimension, undefined), to, own));
}

/** `file` with a dimension, or one value of it, taken off everything. */
export function removeClass(file: DraftDocument, dimension: string, value: string | null): DraftDocument {
  return eachDeclared(file, dimension, value, (node) => withClass(node, dimension, undefined));
}

/* -------------------------------------------------------------- colour -- */

/** Teal is what is selected and neutral is what is said of nothing in particular, so neither is a value's. */
const TINTS: readonly Accent[] = ['violet', 'blue', 'green', 'amber', 'rose'];

/** A number from a name: the same name takes the same tint wherever it can, whatever is added beside it. */
function hashOf(name: string): number {
  let hash = 0;
  for (const char of name.toLocaleLowerCase()) hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  return hash;
}

const tints = new WeakMap<Dimension, ReadonlyMap<string, Accent>>();

/**
 * The tint each value of `dimension` is shown in. A help to the eye and never the only sign: the value's name
 * is written wherever its tint is. Worked out, not chosen, so it cannot be taken for a shape's own colour or
 * for a verdict, and past as many values as there are tints it repeats.
 */
export function tintsOf(dimension: Dimension): ReadonlyMap<string, Accent> {
  const known = tints.get(dimension);
  if (known) return known;
  const order = EXAMPLES.find((entry) => sameClassName(entry.name, dimension.name))?.values ?? [];
  const taken = new Set<number>();
  const out = new Map<string, Accent>();
  for (const { name } of dimension.values) {
    const at = order.findIndex((entry) => sameClassName(entry, name));
    let slot = (at < 0 ? hashOf(name) : at) % TINTS.length;
    if (taken.size < TINTS.length) while (taken.has(slot)) slot = (slot + 1) % TINTS.length;
    taken.add(slot);
    out.set(name, TINTS[slot]!);
  }
  tints.set(dimension, out);
  return out;
}

/* ------------------------------------------------------------ by typing -- */

export interface TypedClass {
  dimension: string;
  value: string;
}

/** As much of a `Dimension` as spelling needs. */
interface Names {
  name: string;
  values: readonly { name: string }[];
}

/** A dimension and a value in it, each in the one spelling it goes by. A value of `null` stays that. */
export type ClassSpelling = <V extends string | null>(dimension: string, value: V) => { dimension: string; value: V };

/**
 * One spelling for one name, for whoever writes several: "cde" beside the document's "CDE" would be read as
 * a second value. What the document has is kept, then whatever was given first.
 */
export function spelledAs(dimensions: readonly Names[]): ClassSpelling {
  const known = new Map(dimensions.map(({ name, values }) => [name.toLocaleLowerCase(), { name, values: new Map(values.map((value) => [value.name.toLocaleLowerCase(), value.name])) }]));
  return (dimension, value) => {
    let entry = known.get(dimension.toLocaleLowerCase());
    if (!entry) known.set(dimension.toLocaleLowerCase(), (entry = { name: dimension, values: new Map() }));
    if (value === null) return { dimension: entry.name, value };
    const key = value.toLocaleLowerCase();
    if (!entry.values.has(key)) entry.values.set(key, value);
    return { dimension: entry.name, value: entry.values.get(key)! as typeof value };
  };
}

/**
 * What `typed` names when it is written out, "Security zone: PCI": spelled as the document already spells
 * whatever part of it is there. `undefined` for anything without both halves.
 */
export function typedClass(typed: string, dimensions: readonly Names[]): TypedClass | undefined {
  const at = typed.indexOf(':');
  if (at < 0) return undefined;
  const dimension = cleanClassName(typed.slice(0, at));
  const value = cleanClassName(typed.slice(at + 1));
  return dimension && value ? spelledAs(dimensions)(dimension, value) : undefined;
}
