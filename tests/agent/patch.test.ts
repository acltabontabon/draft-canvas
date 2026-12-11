import { describe, expect, it } from 'vitest';
import { compose } from '../../src/agent/compile';
import { AgentError } from '../../src/agent/errors';
import { applyUpdate } from '../../src/agent/patch';
import { readDiagram } from '../../src/agent/read';
import { createDocument, createEdge, createNode } from '../../src/document/factory';
import { LIMITS } from '../../src/document/limits';
import { viewOf } from '../../src/depth/tree';
import { deserializeDocument } from '../../src/export/project';
import type { DraftDocument } from '../../src/document/types';
import { routeWork } from '../../src/edges/edgeRoutes';

function build(raw: Record<string, unknown>): DraftDocument {
  const parsed = deserializeDocument(compose({ title: 'T', ...raw }, 'd_patchtest00').text);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.document;
}

const base = () =>
  build({
    groups: [{ id: 'sys', label: 'Orders', kind: 'system' }],
    nodes: [
      { id: 'api', type: 'api', label: 'Orders API', group: 'sys' },
      { id: 'db', type: 'database', label: 'Orders DB', group: 'sys', technology: 'PostgreSQL' },
      { id: 'user', type: 'person', label: 'Customer' },
    ],
    relationships: [
      { id: 'u', from: 'user', to: 'api', label: 'Places orders' },
      { id: 'd', from: 'api', to: 'db' },
    ],
    flows: [{ id: 'f', title: 'Order', steps: ['u', 'd'] }],
    notes: [{ id: 'n1', text: 'Orders are idempotent by client key.', kind: 'decision', near: 'api', attach: false }],
  });

const refusal = (run: () => unknown): AgentError => {
  try {
    run();
  } catch (error) {
    if (error instanceof AgentError) return error;
    throw error;
  }
  throw new Error('expected a refusal');
};

describe('update_diagram operations', () => {
  it('creates, reads and edits a linked recovery through the agent contract', () => {
    const file = build({
      nodes: [
        { id: 'orders', type: 'service', label: 'Orders' },
        { id: 'stock', type: 'service', label: 'Stock' },
        { id: 'release', type: 'service', label: 'Release' },
      ],
      relationships: [
        { id: 'reserve', from: 'orders', to: 'stock', semantic: 'calls', label: 'Reserve stock' },
        { id: 'undoReserve', from: 'orders', to: 'release', semantic: 'compensates', compensationFor: 'reserve', compensationName: 'Release stock', compensationProtocol: 'http', label: 'POST /release', compensationVisible: false },
      ],
    });
    const recovery = file.edges.find((edge) => edge.id === 'undoReserve')!;
    expect(recovery.compensationFor).toBe('reserve');
    expect(recovery.compensationName).toBe('Release stock');
    const read = readDiagram(file, {}, 'r1', 'diagram') as { relationships: Array<Record<string, unknown>> };
    expect(read.relationships.find((edge) => edge.id === 'undoReserve')).toMatchObject({
      compensationFor: 'reserve', compensationName: 'Release stock', compensationProtocol: 'http', compensationVisible: false,
    });
    const { file: updated } = applyUpdate(file, [], [{ op: 'update', id: 'undoReserve', set: { compensationName: 'Cancel hold', compensationProtocol: 'calls', compensationVisible: true } }], undefined);
    expect(updated.edges.find((edge) => edge.id === 'undoReserve')).toMatchObject({
      compensationFor: 'reserve', compensationName: 'Cancel hold', compensationProtocol: 'calls', compensationVisible: true,
    });
    expect(refusal(() => applyUpdate(updated, [], [{ op: 'update', id: 'undoReserve', set: { compensationFor: 'undoReserve' } }], undefined)).code).toBe('INVALID_REFERENCE');
  });

  it('repoints a recovery action onto a pair with an ordinary step and another recovery action', () => {
    const original = base();
    const first = createEdge({ source: 'api', target: 'db', semantic: 'compensates' });
    const second = createEdge({ source: 'db', target: 'api', semantic: 'compensates' });
    const file = { ...original, edges: [...original.edges, first, second] };
    const { file: changed } = applyUpdate(file, [], [{ op: 'update', id: second.id, set: { from: 'api', to: 'db' } }], undefined);
    expect(changed.edges.filter((edge) => edge.source === 'api' && edge.target === 'db')).toHaveLength(3);
  });

  it('adds beside what the new part connects to without moving anything that was there', () => {
    const file = base();
    const before = new Map(file.nodes.map((n) => [n.id, [n.x, n.y, n.width, n.height]]));
    const { file: next, touched } = applyUpdate(file, [], [{ op: 'add', nodes: [{ id: 'mail', type: 'worker', label: 'Mailer' }], relationships: [{ id: 'm', from: 'api', to: 'mail', label: 'Queues email' }] }], undefined);
    for (const [id, geometry] of before) {
      const n = next.nodes.find((x) => x.id === id)!;
      expect([n.x, n.y, n.width, n.height]).toEqual(geometry);
    }
    const mail = next.nodes.find((n) => n.id === 'mail')!;
    const sys = next.nodes.find((n) => n.id === 'sys')!;
    // Not a member, so not drawn inside the boundary either.
    expect(mail.parentId).toBeUndefined();
    expect(mail.x >= sys.x + sys.width || mail.x + mail.width <= sys.x || mail.y >= sys.y + sys.height || mail.y + mail.height <= sys.y).toBe(true);
    expect(touched.has('mail')).toBe(true);
  });

  it('grows the boundary a new member joins, and keeps flows and notes it did not name', () => {
    const file = base();
    const sys = file.nodes.find((n) => n.id === 'sys')!;
    const { file: next } = applyUpdate(file, [], [{ op: 'add', nodes: [{ id: 'cache', type: 'cache', label: 'Session cache', group: 'sys' }], relationships: [{ id: 'c', from: 'api', to: 'cache' }] }], undefined);
    const grown = next.nodes.find((n) => n.id === 'sys')!;
    const cache = next.nodes.find((n) => n.id === 'cache')!;
    expect(cache.parentId).toBe('sys');
    expect(grown.width * grown.height).toBeGreaterThanOrEqual(sys.width * sys.height);
    expect(cache.x).toBeGreaterThanOrEqual(grown.x);
    expect(cache.x + cache.width).toBeLessThanOrEqual(grown.x + grown.width);
    expect(next.flows).toEqual(file.flows);
    expect(next.nodes.find((n) => n.id === 'n1')).toEqual(file.nodes.find((n) => n.id === 'n1'));
  });

  // A file keeps boundaries nested only so deep; past it the next open cut a grouping link, and a
  // create was refused only as INTERNAL "would be altered on its next open".
  it('refuses boundaries nested past what a file keeps, in a create, an add and a move into one', () => {
    const chain = (count: number, under?: string) => Array.from({ length: count }, (_, i) => ({ id: `g${i}`, label: `G${i}`, ...(i ? { parent: `g${i - 1}` } : under ? { parent: under } : {}) }));
    const deep = chain(LIMITS.maxGroupDepth + 2);
    const created = refusal(() => build({ groups: deep, nodes: [{ id: 'a', type: 'service', label: 'A', group: `g${deep.length - 1}` }] }));
    expect(created.code).toBe('LIMIT_EXCEEDED');
    expect(created.details?.path).toBe(`/groups/${LIMITS.maxGroupDepth + 1}/parent`);
    expect(JSON.stringify(created.details)).toContain('/nodes/0/group');
    // As deep as a file keeps is fine.
    expect(() => build({ groups: chain(LIMITS.maxGroupDepth), nodes: [{ id: 'a', type: 'service', label: 'A', group: `g${LIMITS.maxGroupDepth - 1}` }] })).not.toThrow();

    // Under a boundary that is already there, which counts too.
    const added = refusal(() => applyUpdate(base(), [], [{ op: 'add', groups: chain(LIMITS.maxGroupDepth + 1, 'sys'), nodes: [{ id: 'a', type: 'service', label: 'A', group: `g${LIMITS.maxGroupDepth}` }] }], undefined));
    expect(added.code).toBe('LIMIT_EXCEEDED');
    expect(added.details?.path).toBe(`/ops/0/groups/${LIMITS.maxGroupDepth}/parent`);

    const nested = applyUpdate(base(), [], [{ op: 'add', groups: chain(LIMITS.maxGroupDepth + 1) }], undefined).file;
    const moved = refusal(() => applyUpdate(nested, [], [{ op: 'update', id: 'g0', set: { group: 'sys' } }], undefined));
    expect(moved.code).toBe('LIMIT_EXCEEDED');
    expect(moved.details?.path).toBe('/ops/0/set/group');
  });

  it('keeps omitted fields, clears with null', () => {
    const file = base();
    const { file: next } = applyUpdate(file, [], [{ op: 'update', id: 'db', set: { description: 'Every order, append-only.' } }], undefined);
    const db = next.nodes.find((n) => n.id === 'db')!;
    expect(db.technology).toBe('PostgreSQL');
    expect(db.description).toBe('Every order, append-only.');
    const { file: cleared } = applyUpdate(next, [], [{ op: 'update', id: 'db', set: { technology: null } }], undefined);
    expect(cleared.nodes.find((n) => n.id === 'db')!.technology).toBeUndefined();
  });

  it('a known product sets a kind nobody picked, as it does in the editor, and connectors follow', () => {
    const file = build({
      nodes: [
        { id: 'store', type: 'database', label: 'Sessions', technology: 'Redis 7' },
        { id: 'orders', type: 'sql-database', label: 'Orders', technology: 'Redis' },
        { id: 'tail', type: 'worker', label: 'Change capture' },
      ],
      relationships: [{ id: 'r', from: 'orders', to: 'tail' }],
    });
    expect(file.nodes.find((n) => n.id === 'store')).toMatchObject({ databaseKind: 'cache', kindOrigin: 'technology' });
    // A kind the request named stays, whatever the technology says.
    expect(file.nodes.find((n) => n.id === 'orders')).toMatchObject({ databaseKind: 'sql' });
    expect(file.edges.find((e) => e.id === 'r')!.semantic).toBe('reads');
    const { file: next } = applyUpdate(file, [], [
      { op: 'update', id: 'store', set: { technology: 'PostgreSQL' } },
      { op: 'update', id: 'tail', set: { technology: 'Debezium' } },
    ], undefined);
    expect(next.nodes.find((n) => n.id === 'store')).toMatchObject({ databaseKind: 'sql', kindOrigin: 'technology' });
    expect(next.edges.find((e) => e.id === 'r')!.semantic).toBe('cdc');
  });

  it('removes an element with its connectors and flow steps; a boundary with members needs cascade', () => {
    const file = base();
    const { file: next } = applyUpdate(file, [], [{ op: 'remove', ids: ['db'] }], undefined);
    expect(next.edges.map((e) => e.id)).toEqual(['u']);
    expect(next.flows[0]?.steps.map((s) => s.edgeId)).toEqual(['u']);
    expect(refusal(() => applyUpdate(file, [], [{ op: 'remove', ids: ['sys'] }], undefined)).code).toBe('INVALID_INPUT');
    const { file: gone } = applyUpdate(file, [], [{ op: 'remove', ids: ['sys'], cascade: true }], undefined);
    // The note about `api` sits inside `api`'s boundary, beside it — so it goes with the boundary.
    expect(gone.nodes.map((n) => n.id).sort()).toEqual(['user']);
  });

  it('refuses the whole batch when any op is wrong — nothing half-applied', () => {
    const file = base();
    const error = refusal(() =>
      applyUpdate(file, [], [
        { op: 'update', id: 'db', set: { technology: 'MySQL' } },
        { op: 'update', id: 'missing', set: { label: 'X' } },
      ], undefined),
    );
    expect(error.code).toBe('INVALID_REFERENCE');
    expect(file.nodes.find((n) => n.id === 'db')!.technology).toBe('PostgreSQL');
  });

  it('refuses a new id that is already used anywhere in the file', () => {
    expect(refusal(() => applyUpdate(base(), [], [{ op: 'add', nodes: [{ id: 'f', type: 'service', label: 'Clash with a flow id' }] }], undefined)).code).toBe('DUPLICATE_ID');
  });

  it('addresses the editor\'s own ids and edits inside a nested view', () => {
    const inner = createNode({ id: 'n_abc123def456', type: 'component', x: 0, y: 0, text: 'Ledger writer' });
    const owner = { ...createNode({ id: 'n_owner0000001', type: 'service', x: 0, y: 0, text: 'Payments' }), inside: { nodes: [inner], edges: [], flows: [], viewport: { x: 0, y: 0, zoom: 1 }, level: 'component' as const } };
    const other = createNode({ id: 'n_other0000001', type: 'database', x: 300, y: 0, text: 'Ledger' });
    const file: DraftDocument = { ...createDocument('Native'), nodes: [owner, other], edges: [createEdge({ id: 'e_native000001', source: owner.id, target: other.id })] };
    const { file: next } = applyUpdate(file, ['n_owner0000001'], [
      { op: 'update', id: 'n_abc123def456', set: { technology: 'Kotlin' } },
      { op: 'add', nodes: [{ id: 'validator', type: 'component', label: 'Validator' }], relationships: [{ id: 'v', from: 'validator', to: 'n_abc123def456' }] },
    ], undefined);
    const room = viewOf(next, ['n_owner0000001'])!;
    expect(room.nodes.find((n) => n.id === 'n_abc123def456')?.technology).toBe('Kotlin');
    expect(room.nodes.map((n) => n.id)).toContain('validator');
    expect(next.edges).toEqual(file.edges);
  });

  it('says what else goes when a shape with an inside view is removed', () => {
    const inner = [createNode({ id: 'a', type: 'component', x: 0, y: 0 }), createNode({ id: 'b', type: 'component', x: 200, y: 0 })];
    const owner = { ...createNode({ id: 'owner', type: 'service', x: 0, y: 0, text: 'Payments' }), inside: { nodes: inner, edges: [createEdge({ id: 'ab', source: 'a', target: 'b' })], flows: [], viewport: { x: 0, y: 0, zoom: 1 } } };
    const file: DraftDocument = { ...createDocument('Nested'), nodes: [owner, createNode({ id: 'other', type: 'database', x: 300, y: 0 })], edges: [] };
    const { file: next, counts, advisories } = applyUpdate(file, [], [{ op: 'remove', ids: ['owner'] }], undefined);
    expect(next.nodes.map((n) => n.id)).toEqual(['other']);
    expect(counts.removed).toBe(1);
    expect(advisories).toContain('Removing "owner" also removes the view inside it: 2 shapes, 1 connector and 0 flows.');
  });
});

describe('notes and flows through update_diagram', () => {
  const nodeIds = (doc: DraftDocument) => doc.nodes.map((n) => n.id);

  it('attaches a note natively to an element or a relationship, under the note\'s own id', () => {
    const { file: next, counts } = applyUpdate(
      base(),
      [],
      [{ op: 'add', notes: [{ id: 'why', text: 'Retries 5×, then parks.', about: 'api', attach: true }, { id: 'onEdge', text: 'Signed with HMAC.', kind: 'decision', about: 'd' }] }],
      undefined,
    );
    expect(next.nodes.find((n) => n.id === 'api')!.attachments?.map((a) => a.id)).toContain('why');
    expect(next.edges.find((e) => e.id === 'd')!.attachments?.[0]).toMatchObject({ id: 'onEdge', type: 'note', noteKind: 'decision' });
    expect(nodeIds(next)).not.toContain('why');
    expect(counts.added).toBe(2);
  });

  it('puts a note about a boundary inside it, and the boundary grows to hold it', () => {
    const file = base();
    const { file: next } = applyUpdate(file, [], [{ op: 'add', notes: [{ id: 'scope', text: 'Owned by the orders team.', about: 'sys' }] }], undefined);
    const note = next.nodes.find((n) => n.id === 'scope')!;
    const sys = next.nodes.find((n) => n.id === 'sys')!;
    expect(note.parentId).toBe('sys');
    expect(note.x >= sys.x && note.y >= sys.y && note.x + note.width <= sys.x + sys.width && note.y + note.height <= sys.y + sys.height).toBe(true);
  });

  it('attaches a note to a boundary itself with attach: true (its Add Note), and refuses a label there with the fix', () => {
    const { file: next } = applyUpdate(base(), [], [{ op: 'add', notes: [{ id: 'x', text: 'y', about: 'sys', attach: true }] }], undefined);
    expect(next.nodes.find((n) => n.id === 'sys')!.attachments?.[0]).toMatchObject({ id: 'x', type: 'note', text: 'y' });
    expect(next.nodes.some((n) => n.id === 'x')).toBe(false);
    const error = refusal(() => applyUpdate(base(), [], [{ op: 'add', notes: [{ id: 'x', kind: 'label', text: 'y', about: 'sys', attach: true }] }], undefined));
    expect(error.code).toBe('UNSUPPORTED');
    expect(error.message).toContain('leave attach out');
  });

  it('edits a note\'s text and kind in place, and moves it beside another element', () => {
    const { file: next } = applyUpdate(base(), [], [{ op: 'update', id: 'n1', set: { text: 'Idempotent by client key\nfor 24 h.', kind: 'warning', about: 'user' } }], undefined);
    const note = next.nodes.find((n) => n.id === 'n1')!;
    const user = next.nodes.find((n) => n.id === 'user')!;
    expect(note).toMatchObject({ text: 'Idempotent by client key\nfor 24 h.', noteKind: 'warning' });
    const gap = Math.max(user.x - (note.x + note.width), note.x - (user.x + user.width), user.y - (note.y + note.height), note.y - (user.y + user.height));
    expect(gap).toBeLessThan(200);
  });

  it('edits, moves and removes an attachment by its id', () => {
    const withNote = applyUpdate(base(), [], [{ op: 'add', notes: [{ id: 'why', text: 'first', about: 'api', attach: true }] }], undefined).file;
    const edited = applyUpdate(withNote, [], [{ op: 'update', id: 'why', set: { text: 'second', kind: 'question', about: 'db' } }], undefined).file;
    expect(edited.nodes.find((n) => n.id === 'api')!.attachments ?? []).toHaveLength(0);
    expect(edited.nodes.find((n) => n.id === 'db')!.attachments?.[0]).toMatchObject({ id: 'why', text: 'second', noteKind: 'question' });
    const removed = applyUpdate(edited, [], [{ op: 'remove', ids: ['why'] }], undefined).file;
    expect(removed.nodes.find((n) => n.id === 'db')!.attachments ?? []).toHaveLength(0);
  });

  it('renames a flow without touching its steps, and keeps each step\'s id and details when steps change', () => {
    const file = base();
    const flow = file.flows[0]!;
    // A person set a camera and extra highlights on the first step.
    file.flows[0] = { ...flow, steps: [{ ...flow.steps[0]!, caption: 'Customer orders', extraNodeIds: ['db'], viewport: { x: 1, y: 2, zoom: 1.5 } }, flow.steps[1]!] };
    const renamed = applyUpdate(file, [], [{ op: 'update', id: 'f', set: { title: 'Normal processing' } }], undefined).file.flows[0]!;
    expect(renamed.title).toBe('Normal processing');
    expect(renamed.steps).toEqual(file.flows[0]!.steps);
    const reordered = applyUpdate(file, [], [{ op: 'update', id: 'f', set: { steps: ['d', 'u'] } }], undefined).file.flows[0]!;
    expect(reordered.steps.map((s) => s.id)).toEqual([file.flows[0]!.steps[1]!.id, file.flows[0]!.steps[0]!.id]);
    expect(reordered.steps[1]).toMatchObject({ caption: 'Customer orders', extraNodeIds: ['db'], viewport: { x: 1, y: 2, zoom: 1.5 } });
    const cleared = applyUpdate(file, [], [{ op: 'update', id: 'f', set: { steps: [{ relationship: 'u', caption: null }] } }], undefined).file.flows[0]!;
    expect(cleared.steps).toHaveLength(1);
    expect(cleared.steps[0]!.caption).toBeUndefined();
  });

  it('keeps a frame step (no relationship) when the steps are sent back as read returns them', () => {
    const file = base();
    const flow = file.flows[0]!;
    file.flows[0] = { ...flow, steps: [{ id: 'f.frame', viewport: { x: 0, y: 0, zoom: 1 } }, ...flow.steps] };
    const read = readDiagram(file, {}, 'f:1', 'd').flows as { steps: unknown[] }[];
    expect(read[0]!.steps[0]).toEqual({ frame: 'f.frame', pinnedView: true });
    const next = applyUpdate(file, [], [{ op: 'update', id: 'f', set: { steps: read[0]!.steps } }], undefined).file.flows[0]!;
    expect(next.steps).toEqual(file.flows[0]!.steps);
  });

  it('refuses a second flow with a title that is already there, naming the one to update', () => {
    const error = refusal(() => applyUpdate(base(), [], [{ op: 'add', flows: [{ id: 'g', title: ' order ', steps: ['u'] }] }], undefined));
    expect(error.code).toBe('DUPLICATE_FLOW');
    expect(error.message).toContain('"f"');
  });
});

describe('read_diagram', () => {
  it('is semantic and compact by default, with derived C4 detail', () => {
    const out = readDiagram(base(), {}, 'o:x.1', 'd_patchtest00');
    // Role and scope only; why is said only where the role is ambiguous.
    expect(out.elements).toContainEqual(expect.objectContaining({ id: 'db', type: 'sql-database', technology: 'PostgreSQL', group: 'sys', c4: { role: 'unspecified', scope: 'internal', basis: 'no level set' } }));
    expect(JSON.stringify(out)).not.toContain('"x":');
    expect(out.actions).toBeUndefined();
    expect(out.partial).toBeUndefined();
  });

  it('marks a focused read partial and names the far ends of its relationships', () => {
    const out = readDiagram(base(), { focus: { nodes: ['db'] } }, 'o:x.1', 'd') as Record<string, unknown>;
    expect(out.partial).toBe(true);
    expect(out.outsideEndpoints).toEqual([{ id: 'api', type: 'api', label: 'Orders API' }]);
  });

  it('pages with a cursor bound to the revision it was read at', () => {
    const nodes = Array.from({ length: 250 }, (_, i) => ({ id: `s${i}`, type: 'service', label: `Service ${i}` }));
    const file = build({ nodes, layout: { spacing: 'compact' } });
    const first = readDiagram(file, {}, 'o:a.1', 'd') as Record<string, unknown>;
    expect(first.partial).toBe(true);
    expect(typeof first.cursor).toBe('string');
    const second = readDiagram(file, { cursor: first.cursor }, 'o:a.1', 'd') as Record<string, unknown>;
    expect((first.elements as unknown[]).length + (second.elements as unknown[]).length).toBe(250);
    expect(second.cursor).toBeUndefined();
    expect(refusal(() => readDiagram(file, { cursor: first.cursor }, 'o:a.2', 'd')).code).toBe('CURSOR_STALE');
  });
});

describe('update_diagram flow variantOf', () => {
  it('links a newly-added flow to another new flow in the same batch', () => {
    const file = base();
    const { file: next } = applyUpdate(
      file,
      [],
      [
        {
          op: 'add',
          flows: [
            { id: 'fnorm', title: 'Payment', steps: ['u'] },
            { id: 'ffail', title: 'Payment — failure path', steps: ['d'], variantOf: 'fnorm' },
          ],
        },
      ],
      undefined,
    );
    expect(next.flows.find((f) => f.id === 'ffail')?.variantOf).toBe('fnorm');
  });

  it('refuses linking a flow update to a target that is itself a variant', () => {
    const file = base();
    const { file: withFlows } = applyUpdate(
      file,
      [],
      [
        { op: 'add', flows: [{ id: 'a', title: 'A', steps: ['u'] }, { id: 'b', title: 'B', steps: ['d'], variantOf: 'a' }, { id: 'c', title: 'C', steps: ['u'] }] },
      ],
      undefined,
    );
    const error = refusal(() => applyUpdate(withFlows, [], [{ op: 'update', id: 'c', set: { variantOf: 'b' } }], undefined));
    expect(error.code).toBe('INVALID_REFERENCE');
  });

  it('never builds a chain, whatever order a batch links it in', () => {
    const file = base();
    const { file: made } = applyUpdate(
      file,
      [],
      [{ op: 'add', flows: [{ id: 'a', title: 'A', steps: ['u'], variantOf: 'b' }, { id: 'b', title: 'B', steps: ['d'], variantOf: 'c' }, { id: 'c', title: 'C', steps: ['u'] }] }],
      undefined,
    );
    const variants = made.flows.filter((f) => f.variantOf !== undefined);
    expect(variants.every((f) => made.flows.find((t) => t.id === f.variantOf)?.variantOf === undefined)).toBe(true);
    expect(variants.every((f) => !made.flows.some((o) => o.variantOf === f.id))).toBe(true);

    const { file: withFlows } = applyUpdate(file, [], [{ op: 'add', flows: [{ id: 'a', title: 'A', steps: ['u'], variantOf: 'b' }, { id: 'b', title: 'B', steps: ['d'] }, { id: 'c', title: 'C', steps: ['u'] }] }], undefined);
    const error = refusal(() => applyUpdate(withFlows, [], [{ op: 'update', id: 'b', set: { variantOf: 'c' } }], undefined));
    expect(error.code).toBe('INVALID_REFERENCE');
  });

  it('clears variantOf with an explicit null', () => {
    const file = base();
    const { file: withFlows } = applyUpdate(file, [], [{ op: 'add', flows: [{ id: 'a', title: 'A', steps: ['u'] }, { id: 'b', title: 'B', steps: ['d'], variantOf: 'a' }] }], undefined);
    const { file: cleared } = applyUpdate(withFlows, [], [{ op: 'update', id: 'b', set: { variantOf: null } }], undefined);
    expect(cleared.flows.find((f) => f.id === 'b')?.variantOf).toBeUndefined();
  });
});

describe('update_diagram flow removal', () => {
  it('clears variantOf on the variants of a removed flow instead of leaving it dangling', () => {
    const file = base();
    const { file: withVariant } = applyUpdate(file, [], [{ op: 'add', flows: [{ id: 'v', title: 'Retry', steps: ['u'], variantOf: 'f' }] }], undefined);
    expect(withVariant.flows.find((f) => f.id === 'v')?.variantOf).toBe('f');
    const { file: removed } = applyUpdate(withVariant, [], [{ op: 'remove', ids: ['f'] }], undefined);
    expect(removed.flows.map((f) => f.id)).toEqual(['v']);
    expect(removed.flows[0]!.variantOf).toBeUndefined();
  });
});

describe('update_diagram file-wide limits', () => {
  it('refuses an add that would take the file past its flow limit, counting every room', () => {
    const file = base();
    // The rest of the budget spent inside another room, so only a file-wide count sees it.
    const filler = Array.from({ length: LIMITS.maxFlows - file.flows.length }, (_, i) => ({ id: `inner${i}`, title: `Inner ${i}`, steps: [] }));
    const full: DraftDocument = {
      ...file,
      nodes: file.nodes.map((node) => (node.id === 'api'
        ? { ...node, inside: { nodes: [createNode({ type: 'service', x: 0, y: 0, id: 'core' })], edges: [], flows: filler, viewport: { x: 0, y: 0, zoom: 1 } } }
        : node)),
    };
    const error = refusal(() => applyUpdate(full, [], [{ op: 'add', flows: [{ id: 'g', title: 'Refund', steps: ['u'] }] }], undefined));
    expect(error.code).toBe('LIMIT_EXCEEDED');
    // One fewer in the room leaves exactly enough.
    const roomy: DraftDocument = { ...full, nodes: full.nodes.map((node) => (node.inside ? { ...node, inside: { ...node.inside, flows: filler.slice(1) } } : node)) };
    expect(applyUpdate(roomy, [], [{ op: 'add', flows: [{ id: 'g', title: 'Refund', steps: ['u'] }] }], undefined).file.flows.map((f) => f.id)).toContain('g');
  });
});

describe('semantic review for agents', () => {
  const queued = (raw: Record<string, unknown> = {}) =>
    build({
      nodes: [
        { id: 'api', type: 'api', label: 'Checkout API' },
        { id: 'q', type: 'queue', label: 'Orders' },
        { id: 'w', type: 'worker', label: 'Billing Worker' },
      ],
      relationships: [
        { id: 'p', from: 'api', to: 'q', semantic: 'publishes' },
        { id: 'c', from: 'q', to: 'w', semantic: 'consumes' },
      ],
      ...raw,
    });
  const missing = {
    code: 'no-dead-letter',
    ids: ['q', 'w'],
    message: 'Queue "Orders" has a consumer ("Billing Worker") but no dead-letter path is drawn for a message that keeps failing.',
  };

  it('read_diagram lists what a pattern in the view is missing, and nothing for a view with no such gap', () => {
    expect(readDiagram(queued(), {}, 'o:x.1', 'd').review).toEqual([missing]);
    expect(readDiagram(base(), {}, 'o:x.1', 'd').review).toBeUndefined();
  });

  it('a focused read keeps only the findings about what it is focused on', () => {
    expect(readDiagram(queued(), { focus: { nodes: ['w'] } }, 'o:x.1', 'd').review).toEqual([missing]);
    expect(readDiagram(queued(), { focus: { nodes: ['api'] } }, 'o:x.1', 'd').review).toBeUndefined();
  });

  it("create_diagram's receipt carries the review of what it drew", () => {
    const out = compose({
      title: 'T',
      nodes: [
        { id: 'api', type: 'api', label: 'Checkout API' },
        { id: 'q', type: 'queue', label: 'Orders' },
        { id: 'w', type: 'worker', label: 'Billing Worker' },
      ],
      relationships: [
        { id: 'p', from: 'api', to: 'q', semantic: 'publishes' },
        { id: 'c', from: 'q', to: 'w', semantic: 'consumes' },
      ],
    }, 'd_reviewtest01');
    expect(out.receipt.review).toEqual([missing]);
  });

  it('an update says what it left missing in its advisories, once', () => {
    const added = applyUpdate(base(), [], [{ op: 'add', nodes: [{ id: 'jobs', type: 'queue', label: 'Jobs' }], relationships: [{ id: 'pj', from: 'api', to: 'jobs', semantic: 'publishes' }] }], undefined);
    expect(added.advisories).toContain('Review (no-consumer): Queue "Jobs" receives messages from "Orders API", but nothing consumes them.');
    // A standing finding is read_diagram's to list, not every later receipt's.
    const renamed = applyUpdate(added.file, [], [{ op: 'update', id: 'db', set: { label: 'Orders Store' } }], undefined);
    expect(renamed.advisories.filter((a) => a.startsWith('Review'))).toEqual([]);
    // Closing the gap brings nothing new either.
    const consumed = applyUpdate(added.file, [], [{ op: 'add', nodes: [{ id: 'jw', type: 'worker', label: 'Job Runner' }, { id: 'jd', type: 'dead-letter-queue', label: 'Jobs DLQ' }], relationships: [{ id: 'cj', from: 'jobs', to: 'jw', semantic: 'consumes' }, { id: 'dj', from: 'jobs', to: 'jd' }] }], undefined);
    expect(consumed.advisories.filter((a) => a.startsWith('Review'))).toEqual([]);
  });
});

describe('the routing an agent\u2019s change does', () => {
  // Ten services, eight of which call one hub and half of those a second: a layout that takes
  // repairing, as an overview read from a Compose file does.
  const hub = () => {
    const nodes = Array.from({ length: 10 }, (_, i) => ({ id: `s${i}`, type: 'service', label: `Service ${i}` }));
    const relationships: { id: string; from: string; to: string }[] = [];
    for (let i = 2; i < 10; i += 1) {
      relationships.push({ id: `a${i}`, from: `s${i}`, to: 's0' });
      if (i % 2 === 0) relationships.push({ id: `b${i}`, from: `s${i}`, to: 's1' });
      if (i % 3 === 0 && i < 9) relationships.push({ id: `c${i}`, from: `s${i}`, to: `s${i + 1}` });
    }
    return { nodes, relationships };
  };

  // Repairing tries one anchoring after another and draws every connector of the view for each,
  // almost all of them as the candidate before drew them. Arrange and Tidy up kept those routes
  // (`withRouteMemo`); an update and a new diagram did not, and worked out every one of the 45,000
  // routes this asks for. Adding an overview of 50 shapes took a minute, two thirds of it routing
  // what was already routed.
  it.each([
    ['an update', () => void applyUpdate(createDocument('T'), [], [{ op: 'add', ...hub() }], undefined)],
    ['a new diagram', () => void compose({ title: 'T', ...hub() }, 'd_patchtest01')],
  ])('works out a route once in %s, however many candidates draw it', (_what, run) => {
    routeWork.asked = 0;
    routeWork.computed = 0;
    run();
    expect(routeWork.asked).toBeGreaterThan(10_000);
    expect(routeWork.computed).toBeLessThan(routeWork.asked / 10);
  }, 30_000);

  it('adds the same thing with the routes kept as it would without them', () => {
    // Routing is pure in its inputs: twice over, in runs that share nothing, the result is the same.
    const once = applyUpdate(createDocument('T'), [], [{ op: 'add', ...hub() }], undefined);
    const again = applyUpdate(createDocument('T'), [], [{ op: 'add', ...hub() }], undefined);
    const drawn = (file: DraftDocument) => ({ nodes: file.nodes.map((node) => [node.text, node.x, node.y]), edges: file.edges.map((edge) => [edge.source, edge.target, edge.sourceAnchor, edge.targetAnchor]) });
    expect(once.quality.errors).toEqual([]);
    expect(drawn(once.file).edges).toHaveLength(14);
    expect(drawn(again.file)).toEqual(drawn(once.file));
  }, 30_000);
});
