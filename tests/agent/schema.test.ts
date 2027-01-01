/**
 * The sidecar compiles `src-tauri/mcp/tools.json` in; `src/agent/schema.ts` is where the tools are
 * defined. A schema change that isn't regenerated would ship an agent a contract the app no longer
 * honours — so the two must match byte for byte (`npm run agent:schemas` rewrites the file).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ENTRY_TOOLS, FULL_TOOLS, TOOLS } from '../../src/agent/schema';

const toolsJson = () => readFileSync(join(process.cwd(), 'src-tauri/mcp/tools.json'), 'utf8');

// oxlint-disable-next-line typescript/no-explicit-any -- a JSON Schema node, walked by key below
type Loose = Record<string, any>;
const tool = (name: string): Loose => TOOLS.find((t) => t.name === name) as unknown as Loose;
const fullTool = (name: string): Loose => FULL_TOOLS.find((t) => t.name === name) as unknown as Loose;

/**
 * Just enough JSON Schema to hold a request against the published shape — the keywords these schemas
 * use (type, properties, required, additionalProperties, enum, oneOf, items, local $ref) and nothing
 * else. The app validates with `input.ts`, not a schema; this checks that the schema a client sees
 * refuses what the app refuses, which is the only reason to type it tightly.
 */
function conforms(schema: Loose, value: unknown, root: Loose): boolean {
  if (typeof schema.$ref === 'string') {
    const name = schema.$ref.replace('#/$defs/', '');
    const target = root.$defs?.[name];
    if (!target) throw new Error(`dangling ${schema.$ref}`);
    return conforms(target, value, root);
  }
  if (Array.isArray(schema.oneOf)) return schema.oneOf.filter((s: Loose) => conforms(s, value, root)).length === 1;
  if (Array.isArray(schema.anyOf)) return schema.anyOf.some((s: Loose) => conforms(s, value, root));
  if (Array.isArray(schema.enum)) return schema.enum.includes(value);
  if (schema.type === 'object') {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
    const record = value as Record<string, unknown>;
    for (const key of schema.required ?? []) if (!(key in record)) return false;
    for (const [key, item] of Object.entries(record)) {
      const property = schema.properties?.[key];
      if (!property) {
        if (schema.additionalProperties === false) return false;
        if (schema.additionalProperties && typeof schema.additionalProperties === 'object' && !conforms(schema.additionalProperties, item, root)) return false;
        continue;
      }
      if (!conforms(property, item, root)) return false;
    }
    return true;
  }
  if (schema.type === 'array') return Array.isArray(value) && (!schema.items || value.every((item) => conforms(schema.items, item, root)));
  if (schema.type === 'string') return typeof value === 'string';
  if (schema.type === 'boolean') return typeof value === 'boolean';
  if (schema.type === 'number' || schema.type === 'integer') return typeof value === 'number';
  return true;
}

/** Every `$ref` string under `schema`. */
function refsIn(schema: unknown, out: string[] = []): string[] {
  if (Array.isArray(schema)) schema.forEach((s) => refsIn(s, out));
  else if (schema && typeof schema === 'object') {
    for (const [key, value] of Object.entries(schema)) {
      if (key === '$ref' && typeof value === 'string') out.push(value);
      else refsIn(value, out);
    }
  }
  return out;
}

describe('MCP tool definitions', () => {
  it('are the ones the sidecar compiles in', () => {
    expect(readFileSync(join(process.cwd(), 'src-tauri/mcp/entry-tools.json'), 'utf8')).toBe(`${JSON.stringify(ENTRY_TOOLS, null, 2)}\n`);
    expect(toolsJson()).toBe(`${JSON.stringify(TOOLS, null, 2)}\n`);
  });

  it('keeps the connected tool catalog within its compact JSON size budget', () => {
    // The wrapper offered alone under `--entry-tool`: enough to say how help, a read and an update are called.
    expect(Buffer.byteLength(JSON.stringify(ENTRY_TOOLS))).toBeLessThanOrEqual(700);
    // The checked-in file is indented; tools/list serializes compact JSON for clients.
    // Includes what `set` takes for each kind of target, once, on update_diagram.
    // 16,500 until diagram_history (Canvas Evolution, about 740 bytes): the catalog was already at 16,496.
    // 17,300 until it became what every agent is offered first, and said what it had left to a
    // topic nobody asked for: every element type by name (they sent five), the lengths a name and a
    // sentence read well at, what a junction pair and an inside view are for, and to read the receipt.
    // 18,800 until an agent could say what stands in for what (2026-12-12): the names of the fields a
    // shape, a boundary and a relationship take for it, one composed op (standIn), one read option and
    // one topic, about 230 bytes. What each means is in the `resilience` topic, not here.
    // 19,000 until six more kinds of service had a drawing of their own: their names, about 60 bytes.
    // 19,050 until (2026-12-31) a database proxy had a type, a boundary could be drawn collapsed and
    // anything could be classified: those names where they are taken, about 60 bytes. What each is
    // for, and that a classification is never inferred, is in the field notes, not here.
    expect(Buffer.byteLength(JSON.stringify(TOOLS))).toBeLessThanOrEqual(19_150);
  });

  it('name the documented tools, each with an object input schema and annotations', () => {
    expect(TOOLS.map((t) => t.name)).toEqual([
      'get_capabilities',
      'list_diagrams',
      'read_diagram',
      'read_attachment',
      'read_selection',
      'get_implementation_context',
      'render_diagram',
      'create_diagram',
      'update_diagram',
      'preview_diagram',
      'submit_proposal',
      'get_proposal',
      'list_proposals',
      'diagram_history',
    ]);
    for (const tool of TOOLS) {
      expect(tool.inputSchema.type).toBe('object');
      expect(tool.annotations).toBeDefined();
      expect(tool.description.length).toBeGreaterThan(20);
    }
  });

  it('mark the reads read-only and the edits idempotent by request id', () => {
    type Loose = { annotations: Record<string, unknown>; inputSchema: { required?: readonly string[] } };
    const by = new Map<string, Loose>(TOOLS.map((t) => [t.name, t as unknown as Loose]));
    for (const name of ['get_capabilities', 'list_diagrams', 'read_diagram', 'render_diagram']) expect(by.get(name)?.annotations.readOnlyHint).toBe(true);
    for (const name of ['create_diagram', 'update_diagram']) {
      expect(by.get(name)?.annotations.readOnlyHint).toBe(false);
      expect(by.get(name)?.annotations.idempotentHint).toBe(true);
      expect(by.get(name)?.inputSchema.required ?? []).toContain('requestId');
    }
    expect(by.get('update_diagram')?.annotations.destructiveHint).toBe(true);
  });

  it('gives submit_proposal the exact same layout schema as update_diagram, never a hand-copy', () => {
    // `submit_proposal.layout` once hand-duplicated `update_diagram.layout`'s shape and silently
    // fell behind it when `viewport`/`normalizePeerSizes` were added there — this pins them to the
    // same object so that class of drift can't recur.
    type Loose = { inputSchema: { properties: Record<string, unknown> } };
    const by = new Map<string, Loose>(FULL_TOOLS.map((t) => [t.name, t as unknown as Loose]));
    expect(by.get('submit_proposal')?.inputSchema.properties.layout).toBe(by.get('update_diagram')?.inputSchema.properties.layout);
    expect(by.get('submit_proposal')?.inputSchema.properties.rename).toBe(by.get('update_diagram')?.inputSchema.properties.rename);
  });

  it('describe update_diagram ops as one closed schema per op, shared with submit_proposal', () => {
    const update = fullTool('update_diagram').inputSchema;
    const variants: Loose[] = update.properties.ops.items.oneOf;
    expect(variants.map((v) => v.properties.op.enum)).toEqual([['add'], ['update'], ['remove'], ['setLevel'], ['arrange'], ['moveInside'], ['moveOutside'], ['standIn']]);
    for (const variant of variants) {
      expect(variant.additionalProperties).toBe(false);
      expect(variant.required).toContain('op');
    }
    // One object, so a field added to an op for update_diagram can never be missing from a proposal
    // (the app validates previews and proposals against these full schemas).
    expect(fullTool('submit_proposal').inputSchema.properties.ops.items).toBe(fullTool('update_diagram').inputSchema.properties.ops.items);
    expect(fullTool('preview_diagram').inputSchema.properties.ops.items).toBe(fullTool('update_diagram').inputSchema.properties.ops.items);
    expect(fullTool('submit_proposal').inputSchema.properties.ops.minItems).toBeUndefined();
    expect(update.properties.ops.minItems).toBe(1);
  });

  it('defers detailed authoring schemas without narrowing accepted requests', () => {
    for (const t of TOOLS) {
      const full = fullTool(t.name).inputSchema;
      expect(Object.keys((t.inputSchema as Loose).properties)).toEqual(Object.keys(full.properties));
      expect(t.inputSchema.required).toEqual(full.required);
      expect(refsIn(t.inputSchema)).toEqual([]);
      expect('outputSchema' in t).toBe(false);
    }
    // The grammar is stated once, on update_diagram; the other two point at it.
    expect(tool('update_diagram').inputSchema.properties.ops.items.type).toBe('object');
    expect(tool('update_diagram').inputSchema.properties.ops.description).toContain('op:"update"');
    for (const name of ['preview_diagram', 'submit_proposal']) {
      expect(tool(name).inputSchema.properties.ops.items).toEqual({ type: 'object' });
      expect(tool(name).inputSchema.properties.ops.description).toContain('update_diagram');
    }
    for (const name of ['update_diagram', 'preview_diagram', 'submit_proposal']) expect(fullTool(name).inputSchema.$defs).toBeDefined();
  });

  it('refuses, in every op, a field that belongs to another op or to no op', () => {
    const root = fullTool('update_diagram').inputSchema;
    const op = root.properties.ops.items;
    const accepted = [
      { op: 'add', nodes: [{ id: 'a', type: 'service', label: 'A' }], relationships: [{ id: 'r', from: 'a', to: 'a', kind: 'async' }], openPoints: [{ kind: 'awaiting', about: ['a'] }] },
      { op: 'update', id: 'a', set: { label: 'B', group: null } },
      { op: 'remove', ids: ['a', 'r'], cascade: true },
      { op: 'setLevel', level: null },
      { op: 'setLevel', level: 'container' },
      { op: 'arrange' },
      { op: 'arrange', scope: { group: 'g' }, connectors: 'keep', move: false, direction: 'down', spacing: 'compact', primaryFlow: 'f' },
    ];
    for (const sample of accepted) expect(conforms(op, sample, root), JSON.stringify(sample)).toBe(true);
    const refused = [
      { op: 'add', ids: ['a'] },
      { op: 'add', id: 'a', set: {} },
      { op: 'add', nodes: [{ id: 'a', type: 'service', label: 'A', lable: 'typo' }] },
      { op: 'update', id: 'a', set: {}, cascade: true },
      { op: 'update', id: 'a' },
      { op: 'remove', ids: ['a'], set: {} },
      { op: 'remove', ids: ['a'], scope: { group: 'g' } },
      { op: 'setLevel' },
      { op: 'setLevel', level: 'context', nodes: [] },
      { op: 'arrange', nodes: [] },
      { op: 'arrange', level: 'context' },
      { op: 'explode' },
      { nodes: [] },
    ];
    for (const sample of refused) expect(conforms(op, sample, root), JSON.stringify(sample)).toBe(false);
  });

  it('type an element\'s inside view to the depth limit, through local $defs that all resolve', () => {
    for (const name of ['create_diagram', 'update_diagram', 'submit_proposal']) {
      const root = fullTool(name).inputSchema;
      const defs = root.$defs as Record<string, Loose>;
      const element = (depth: number): Loose => defs[`element${depth}`] ?? expect.fail(`no element${depth} in ${name}'s $defs`);
      expect(element(0).properties.inside.properties.nodes.items).toEqual({ $ref: '#/$defs/element1' });
      expect(element(1).properties.inside.properties.nodes.items).toEqual({ $ref: '#/$defs/element2' });
      expect(element(2).properties.inside.properties.nodes.items).toEqual({ $ref: '#/$defs/element3' });
      expect(element(3).properties.inside).toBeUndefined();
      // Every reference is local and resolves in this very tool: a client resolves nothing elsewhere.
      const refs = refsIn(root);
      expect(refs.length).toBeGreaterThan(0);
      for (const ref of refs) expect(ref.startsWith('#/$defs/') && ref.replace('#/$defs/', '') in defs, ref).toBe(true);
    }
    // No tool references what it doesn't define.
    for (const t of TOOLS) if (!(t.inputSchema as Loose).$defs) expect(refsIn(t.inputSchema)).toEqual([]);

    // A misspelt field three rooms down is caught like one at the top; a fourth room is not a room.
    const root = fullTool('create_diagram').inputSchema;
    const nested = (leaf: Loose) => ({
      requestId: 'r',
      title: 'T',
      nodes: [{ id: 'a', type: 'service', label: 'A', inside: { nodes: [{ id: 'b', type: 'service', label: 'B', inside: { nodes: [{ id: 'c', type: 'service', label: 'C', inside: { nodes: [leaf] } }] } }] } }],
    });
    expect(conforms(root, nested({ id: 'd', type: 'service', label: 'D' }), root)).toBe(true);
    expect(conforms(root, nested({ id: 'd', type: 'service', label: 'D', lable: 'typo' }), root)).toBe(false);
    expect(conforms(root, nested({ id: 'd', type: 'service', label: 'D', inside: { nodes: [] } }), root)).toBe(false);
  });

  it('offer read_diagram as structured reads, and render_diagram as a picture, with the formats the app has', () => {
    expect(tool('read_diagram').inputSchema.properties.format.enum).toEqual(['draft', 'edit', 'outline']);
    const render = tool('render_diagram').inputSchema;
    expect(render.properties.format.enum).toEqual(['png', 'svg']);
    expect(render.properties.scale.enum).toEqual([1, 2, 3]);
    expect(render.properties.theme.enum).toEqual(['light', 'dark']);
    expect(render.required).toEqual(['diagramId']);
    expect(tool('render_diagram').annotations).toMatchObject({ readOnlyHint: true, openWorldHint: false });
  });

});

// Was: capabilities.ts answered a `resilience` topic and the docs offered it, but the schema's
// enum left it out, so asking for it was refused as invalid input.
describe('get_capabilities topics', () => {
  it('accepts every topic the capabilities answer', async () => {
    const { validateToolInput } = await import('../../src/agent/contract');
    const { CAPABILITY_TOPICS } = await import('../../src/agent/capabilities');
    for (const topic of CAPABILITY_TOPICS) expect(() => validateToolInput('get_capabilities', { topics: [topic] }), topic).not.toThrow();
  });
});
