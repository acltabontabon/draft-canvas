import { semanticNameOf } from './vocabulary';

/**
 * A request as it was meant, where the words it used have one reading.
 *
 * An agent that has not read the schema sends `edges` with `source` and `target`, calls an element's
 * label its `name`, and writes `publish` for `publishes`. Each was refused, and a refused create is
 * written out again in full, thousands of tokens to change one word. Only a field this API does not
 * have, whose own field is absent, is renamed: anything else is left for the contract to answer
 * (`validateToolInput`), so a real mistake is still named. Nothing about provenance is touched
 * (`trustEvidence`), and the request it is given is never changed.
 */

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);

/** `value` with each field of `names` under its own name, when only the other one was sent. */
function renamed(value: Json, names: Readonly<Record<string, string>>): Json {
  let out = value;
  for (const [sent, own] of Object.entries(names)) {
    if (!Object.hasOwn(value, sent) || Object.hasOwn(out, own)) continue;
    out = Object.fromEntries(Object.entries(out).map(([key, item]) => [key === sent ? own : key, item]));
  }
  return out;
}

const ROOM = { elements: 'nodes', edges: 'relationships', connectors: 'relationships', boundaries: 'groups' } as const;
const DIRECTIONS: Readonly<Record<string, 'right' | 'down'>> = {
  lr: 'right', horizontal: 'right', 'left-to-right': 'right', 'left-right': 'right',
  tb: 'down', td: 'down', vertical: 'down', 'top-down': 'down', 'top-to-bottom': 'down', 'top-bottom': 'down',
};

const each = (value: unknown, meant: (item: Json) => Json): unknown => (Array.isArray(value) ? value.map((item) => (isObject(item) ? meant(item) : item)) : value);

function semantics(value: Json): Json {
  const semantic = typeof value.semantic === 'string' ? semanticNameOf(value.semantic) : undefined;
  return semantic && semantic !== value.semantic ? { ...value, semantic } : value;
}

const relationship = (value: Json): Json => semantics(renamed(value, { source: 'from', target: 'to', name: 'label' }));

const element = (value: Json): Json => {
  const out = renamed(value, { name: 'label', parent: 'group' });
  return isObject(out.inside) ? { ...out, inside: room(out.inside) } : out;
};

/** A room, or an `add` op, which carries the same collections. */
function room(value: Json): Json {
  const out = { ...renamed(value, ROOM) };
  if ('nodes' in out) out.nodes = each(out.nodes, element);
  if ('relationships' in out) out.relationships = each(out.relationships, relationship);
  if ('groups' in out) out.groups = each(out.groups, (item) => renamed(item, { name: 'label', group: 'parent' }));
  if ('flows' in out) out.flows = each(out.flows, (item) => renamed(item, { name: 'title', label: 'title' }));
  return out;
}

function layout(value: unknown): unknown {
  if (!isObject(value) || typeof value.direction !== 'string') return value;
  const direction = DIRECTIONS[value.direction.trim().toLowerCase().replace(/[\s_]+/g, '-')];
  return direction ? { ...value, direction } : value;
}

function op(value: Json): Json {
  if (value.op === 'add') return room(value);
  // `source` and `target` are an end here too; `name` is not read as a label, which a flow calls its title.
  if (value.op === 'update' && isObject(value.set)) return { ...value, set: semantics(renamed(value.set, { source: 'from', target: 'to' })) };
  return value;
}

/** `args` of `tool` with the other words for what it takes put in its own. */
export function asMeant(tool: string, args: Json): Json {
  if (!['create_diagram', 'update_diagram', 'preview_diagram', 'submit_proposal'].includes(tool)) return args;
  const out = { ...(tool === 'create_diagram' ? room(args) : args) };
  if ('ops' in out) out.ops = each(out.ops, op);
  if ('layout' in out) out.layout = layout(out.layout);
  return out;
}
