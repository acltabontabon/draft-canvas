import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { createDocument, createEdge, createNode } from '../../src/document/factory';
import { createFlow } from '../../src/document/flow';
import { LIMITS } from '../../src/document/limits';
import { removeElements } from '../../src/document/operations';
import { NODE_TYPES, type DraftDocument, type DraftNode } from '../../src/document/types';
import { CAN_HOLD_INSIDE, parseDocument } from '../../src/document/validate';
import { diffFile } from '../../src/collab/diff';
import { HostCore, idsUnique } from '../../src/collab/hostCore';
import { HostSession } from '../../src/collab/hostSession';
import { applyChanges } from '../../src/collab/apply';
import { encode, MAX_MESSAGE_BYTES, parseWire, readGuestMessage, readHostMessage } from '../../src/collab/protocol';
import { Replica } from '../../src/collab/replica';
import { sanitizeChanges } from '../../src/collab/sanitize';
import { randomEdit, rngFrom, seededFile } from './support';

/** Values shaped like changes, with every field liable to be wrong. */
const anyId = fc.oneof(fc.constant(''), fc.constant('n_1'), fc.constant('e_1'), fc.string({ maxLength: 8 }), fc.string({ minLength: 129, maxLength: 140 }), fc.integer());
const changeLike = fc.record(
  {
    kind: fc.constantFrom('node', 'edge', 'flow', 'point', 'move', 'title', 'settings', 'style', 'level', 'order', 'bogus'),
    id: anyId,
    room: fc.oneof(fc.constant(''), anyId),
    target: fc.constantFrom('node', 'edge', 'flow', 'x'),
    collection: fc.constantFrom('nodes', 'edges', 'flows', 'points', 'x'),
    ids: fc.array(anyId, { maxLength: 5 }),
    value: fc.oneof(fc.constant(null), fc.anything({ maxDepth: 3 }), fc.record({ id: anyId, type: fc.string(), source: anyId, target: anyId, steps: fc.anything(), targets: fc.anything(), kind: fc.string() })),
  },
  { requiredKeys: ['kind'] },
);

describe('sanitizeChanges', () => {
  it('never throws, and whatever it accepts leaves the owner’s file valid', () => {
    fc.assert(
      fc.property(fc.integer(), fc.array(changeLike, { maxLength: 12 }), (seed, raw) => {
        const host = new HostCore(seededFile(rngFrom(seed), 10));
        const outcome = host.receivePatch('p', { role: 'editor', lastClientSeq: 0 }, 1, raw);
        expect(outcome.commit !== undefined || outcome.ack !== undefined).toBe(true);
        const parsed = parseDocument(JSON.parse(JSON.stringify(host.file)));
        expect(parsed.ok).toBe(true);
        expect(parsed.ok && parsed.repairs).toEqual([]);
      }),
      { seed: 1022, numRuns: 400 },
    );
  });

  it('accepts what an honest copy sends, unchanged', () => {
    fc.assert(
      fc.property(fc.integer(), (seed) => {
        const rng = rngFrom(seed);
        const file = seededFile(rng, 10);
        const changes = diffFile(file, randomEdit(randomEdit(file, rng), rng));
        const result = sanitizeChanges(JSON.parse(JSON.stringify(changes)), file);
        expect(result.ok).toBe(true);
        expect(result.ok && result.changes).toEqual(JSON.parse(JSON.stringify(changes)));
      }),
      { seed: 33, numRuns: 200 },
    );
  });

  it('keeps every spotlight reference in a flow covering the maximum number of shapes', () => {
    const nodes = Array.from({ length: LIMITS.maxNodes }, (_, i) => createNode({ id: `n_${i}`, type: 'service', x: i, y: 0 }));
    const flow = createFlow({ title: 'Whole system' });
    for (let i = 0; i < nodes.length; i += LIMITS.maxExtraMembersPerStep) {
      flow.steps.push({ id: `step_${i}`, extraNodeIds: nodes.slice(i, i + LIMITS.maxExtraMembersPerStep).map((node) => node.id) });
    }
    const file = { ...createDocument('Full'), nodes, flows: [flow] };
    const parsed = parseDocument(file);
    expect(parsed.ok && parsed.repairs).toEqual([]);

    const changes = [{ kind: 'flow', id: flow.id, room: '', value: flow }];
    const result = sanitizeChanges(changes, file);
    expect(result.ok).toBe(true);
    expect(result.ok && result.changes).toEqual(changes);
  });

  describe('a walkthrough’s fields travel with its flow, whole', () => {
    const shared = () => {
      const shop: DraftNode = {
        ...createNode({ id: 'n_shop', type: 'service', text: 'Shop', x: 0, y: 0 }),
        inside: { nodes: [createNode({ id: 'n_cart', type: 'component', text: 'Cart', x: 0, y: 0 })], edges: [], flows: [{ id: 'f_inner', title: 'Inner', steps: [{ id: 'i1', extraNodeIds: ['n_cart'] }] }], viewport: { x: 0, y: 0, zoom: 1 } },
      };
      const pay = createNode({ id: 'n_pay', type: 'service', text: 'Pay', x: 400, y: 0 });
      return { ...createDocument('Told'), nodes: [shop, pay], edges: [createEdge({ id: 'e_pay', source: shop.id, target: pay.id })] };
    };
    const told = () => ({
      id: 'f_told',
      title: 'A visit',
      buildUp: true as const,
      steps: [
        { id: 's1', frame: { x: -40, y: -20, width: 900, height: 500 }, caption: 'The store', note: 'Start slowly.' },
        // A flow of another room: named, never checked.
        { id: 's2', extraNodeIds: ['n_shop'], enter: { nodeId: 'n_shop', flowId: 'f_inner' } },
        { id: 's3', edgeId: 'e_pay', enter: { nodeId: 'n_shop', flowId: 'f_gone_since' }, note: 'Money.' },
      ],
    });

    it('sanitize keeps note, frame, enter and buildUp as an honest copy sends them', () => {
      const changes = [{ kind: 'flow', id: 'f_told', room: '', value: told() }];
      const result = sanitizeChanges(JSON.parse(JSON.stringify(changes)), shared());
      expect(result.ok).toBe(true);
      expect(result.ok && result.changes).toEqual(changes);
    });

    it('diff, sanitize and apply carry them from one copy to the other', () => {
      const before = shared();
      const after = { ...before, flows: [told()] };
      const changes = diffFile(before, after);
      const wire = sanitizeChanges(JSON.parse(JSON.stringify(changes)), before);
      expect(wire.ok).toBe(true);
      const applied = applyChanges(before, wire.ok ? wire.changes : []);
      expect(JSON.parse(JSON.stringify(applied.flows))).toEqual([told()]);
      // Turned off again, and a note cleared: the fields go, they are not left behind.
      const plain = { ...after, flows: [{ id: 'f_told', title: 'A visit', steps: [{ id: 's3', edgeId: 'e_pay' }] }] };
      const back = applyChanges(applied, diffFile(applied, plain));
      expect(JSON.parse(JSON.stringify(back.flows))).toEqual(plain.flows);
    });

    it('what is not a walkthrough’s is cleaned out of them', () => {
      const hostile = {
        ...told(),
        buildUp: 'always',
        steps: [
          { id: 's1', frame: { x: 'left', y: 0, width: 10, height: 10 }, extraNodeIds: ['n_pay'], note: 42 },
          { id: 's2', extraNodeIds: ['n_shop'], enter: { nodeId: 'n_shop', flowId: { $ne: null }, script: 'x' }, note: 'n'.repeat(LIMITS.maxStepNoteLength + 100) },
          { id: 's3', enter: 'n_shop', frame: { x: 0, y: 0, width: 1e12, height: 50 } },
        ],
      };
      const result = sanitizeChanges([{ kind: 'flow', id: 'f_told', room: '', value: hostile }], shared());
      expect(result.ok).toBe(true);
      const flow = (result.ok ? result.changes[0] : undefined) as unknown as { value: { buildUp?: unknown; steps: Array<Record<string, unknown>> } };
      expect('buildUp' in flow.value).toBe(false);
      expect(flow.value.steps).toEqual([
        { id: 's1', extraNodeIds: ['n_pay'] },
        { id: 's2', extraNodeIds: ['n_shop'], enter: { nodeId: 'n_shop' }, note: 'n'.repeat(LIMITS.maxStepNoteLength) },
        { id: 's3', frame: { x: 0, y: 0, width: LIMITS.maxCoordinate * 2, height: 50 } },
      ]);
    });

    it('the owner drops `enter` with the shape it went inside, and keeps the step that still shows something', () => {
      const file = { ...shared(), flows: [told()] };
      const host = new HostCore(file);
      const removal = diffFile(file, removeElements(file, ['n_shop'], []));
      // A guest who deleted the shape but not the references to it: the owner's repair is what holds.
      const withoutFlowChange = removal.filter((change) => change.kind !== 'flow');
      const outcome = host.receivePatch('p', { role: 'editor', lastClientSeq: 0 }, 1, JSON.parse(JSON.stringify(withoutFlowChange)));
      expect(outcome.commit).toBeDefined();
      expect(host.file.flows[0]!.steps).toEqual([{ id: 's1', frame: { x: -40, y: -20, width: 900, height: 500 }, caption: 'The store', note: 'Start slowly.' }]);
      const parsed = parseDocument(JSON.parse(JSON.stringify(host.file)));
      expect(parsed.ok && parsed.repairs).toEqual([]);
    });

    // A flow is checked against stand-in shapes, so only the owner's real room can say whether the
    // shape a step goes inside is one that can hold an inside. Kept on one that cannot, the owner's
    // file held a step that the next open dropped, and every later joiner was sent it.
    describe('a way inside a shape that cannot hold one never stays in the owner’s file', () => {
      const asAFileKeeps = (file: DraftDocument) => {
        const parsed = parseDocument(JSON.parse(JSON.stringify(file)));
        expect(parsed.ok && parsed.repairs).toEqual([]);
        return parsed.ok ? parsed.document.flows : undefined;
      };
      const entering = (target: string) => ({
        id: 'f_in',
        title: 'In',
        steps: [
          // Nothing but the way in: with that gone, the step shows nothing and goes too.
          { id: 's1', enter: { nodeId: target, flowId: 'f_inner' }, caption: 'In here', note: 'Mine.' },
          { id: 's2', edgeId: 'e_pay', enter: { nodeId: target } },
        ],
      });

      for (const type of NODE_TYPES) {
        const holds = CAN_HOLD_INSIDE.includes(type);
        const withTarget = () => {
          const file = shared();
          return { ...file, nodes: [...file.nodes, createNode({ id: 'n_target', type, text: 'Target', x: 0, y: 400 })] };
        };

        it(`${type}: sent by a guest`, () => {
          const host = new HostCore(withTarget());
          const outcome = host.receivePatch('p', { role: 'editor', lastClientSeq: 0 }, 1, [{ kind: 'flow', id: 'f_in', room: '', value: entering('n_target') }]);
          expect(outcome.commit).toBeDefined();
          expect(JSON.parse(JSON.stringify(host.file.flows))).toEqual(asAFileKeeps(host.file));
          expect(host.file.flows[0]!.steps).toEqual(holds ? entering('n_target').steps : [{ id: 's2', edgeId: 'e_pay' }]);
          // What every copy is sent is what the owner holds.
          const copy = new Replica(withTarget(), 0);
          const wire = sanitizeChanges(JSON.parse(JSON.stringify(outcome.commit!.changes)), copy.confirmed);
          expect(wire.ok && copy.receiveCommit(outcome.commit!.seq, wire.changes)).toBe('applied');
          expect(JSON.parse(JSON.stringify(copy.confirmed.flows))).toEqual(JSON.parse(JSON.stringify(host.file.flows)));
        });

        it(`${type}: written by the owner`, () => {
          const state = { file: withTarget() as DraftDocument };
          const host = new HostSession(
            { readFile: () => state.file, applyRemote: (next) => ((state.file = next), true), isBusy: () => false, appVersion: '0.0.0' },
            { peers: () => {}, presence: () => {} },
            { name: 'Owner' },
            { now: () => 0, setTimeout: () => 0, clearTimeout: () => {} },
          );
          state.file = { ...state.file, flows: [entering('n_target')] };
          host.commitLocal();
          expect(JSON.parse(JSON.stringify(state.file.flows))).toEqual(asAFileKeeps(state.file));
          expect(state.file.flows[0]!.steps).toEqual(holds ? entering('n_target').steps : [{ id: 's2', edgeId: 'e_pay' }]);
          host.end();
        });
      }

      it('whatever a flow says of a walkthrough’s fields, about whichever shapes are there, the owner’s file stays one a load keeps', () => {
        const number = fc.oneof(fc.integer({ min: -3000, max: 3000 }), fc.double(), fc.constantFrom<unknown>('wide', null, 1e12));
        const step = fc.record({
          target: fc.nat(),
          lit: fc.nat(),
          leads: fc.boolean(),
          lights: fc.boolean(),
          goesInside: fc.boolean(),
          flow: fc.oneof(fc.constant(undefined), fc.string({ maxLength: 140 }), fc.integer()),
          frame: fc.option(fc.record({ x: number, y: number, width: number, height: number })),
          note: fc.option(fc.oneof(fc.string({ maxLength: 60 }), fc.integer())),
        });
        let kept = 0;
        let cleared = 0;
        fc.assert(
          fc.property(fc.integer(), fc.array(step, { minLength: 1, maxLength: 6 }), fc.constantFrom<unknown>(true, false, 'always', undefined), (seed, specs, buildUp) => {
            const file = seededFile(rngFrom(seed), 14);
            const host = new HostCore(file);
            const at = <T,>(list: readonly T[], n: number): T | undefined => (list.length ? list[n % list.length] : undefined);
            const steps = specs.map((spec, index) => {
              const node = at(file.nodes, spec.target);
              const edge = at(file.edges, spec.lit);
              return {
                id: `s${index}`,
                ...(spec.leads && edge ? { edgeId: edge.id } : {}),
                ...(spec.lights && node ? { extraNodeIds: [node.id] } : {}),
                ...(spec.goesInside && node ? { enter: { nodeId: node.id, flowId: spec.flow } } : {}),
                ...(spec.frame ? { frame: spec.frame } : {}),
                ...(spec.note === null ? {} : { note: spec.note }),
              };
            });
            const sent = [{ kind: 'flow', id: 'f_fuzz', room: '', value: { id: 'f_fuzz', title: 'Fuzz', buildUp, steps } }];
            const outcome = host.receivePatch('p', { role: 'editor', lastClientSeq: 0 }, 1, JSON.parse(JSON.stringify(sent)));
            expect(outcome.commit !== undefined || outcome.ack !== undefined).toBe(true);
            const parsed = parseDocument(JSON.parse(JSON.stringify(host.file)));
            expect(parsed.ok && parsed.repairs).toEqual([]);
            expect(parsed.ok && JSON.parse(JSON.stringify(parsed.document.flows))).toEqual(JSON.parse(JSON.stringify(host.file.flows)));
            const types = new Map(host.file.nodes.map((node) => [node.id, node.type]));
            const stored = host.file.flows.find((flow) => flow.id === 'f_fuzz')?.steps ?? [];
            for (const entry of stored) if (entry.enter) expect(CAN_HOLD_INSIDE).toContain(types.get(entry.enter.nodeId));
            kept += stored.filter((entry) => entry.enter).length;
            cleared += steps.filter((entry) => 'enter' in entry).length - stored.filter((entry) => entry.enter).length;
          }),
          { seed: 20261129, numRuns: 300 },
        );
        // Both happened: ways inside that held, and ones the owner's room turned down.
        expect(kept).toBeGreaterThan(20);
        expect(cleared).toBeGreaterThan(20);
      });

      it('a shape that stops being one that can hold an inside takes the way in with it', () => {
        const file = { ...shared(), flows: [entering('n_pay')] };
        const host = new HostCore(file);
        const outcome = host.receivePatch('p', { role: 'editor', lastClientSeq: 0 }, 1, [{ kind: 'fields', target: 'node', id: 'n_pay', set: { type: 'note' } }]);
        expect(outcome.commit).toBeDefined();
        expect(host.file.nodes.find((node) => node.id === 'n_pay')!.type).toBe('note');
        expect(JSON.parse(JSON.stringify(host.file.flows))).toEqual(asAFileKeeps(host.file));
        expect(host.file.flows[0]!.steps.some((step) => step.enter)).toBe(false);
      });
    });
  });

  it('keeps a compensating action linked to the connector it undoes', () => {
    const a = createNode({ id: 'n_a', type: 'service', x: 0, y: 0 });
    const b = createNode({ id: 'n_b', type: 'service', x: 300, y: 0 });
    const charge = createEdge({ id: 'e_charge', source: a.id, target: b.id, semantic: 'calls' });
    const refund = createEdge({ id: 'e_refund', source: a.id, target: b.id, semantic: 'compensates', compensationFor: charge.id, compensationVisible: false });
    const file = { ...createDocument('Saga'), nodes: [a, b], edges: [charge, refund] };
    const parsed = parseDocument(file);
    expect(parsed.ok && parsed.repairs).toEqual([]);

    // Before, the one-edge validation dropped the link, so a guest renaming the action unlinked it in the owner's file.
    const changes = [{ kind: 'edge', id: refund.id, room: '', value: { ...refund, label: 'Refund' } }];
    const result = sanitizeChanges(changes, file);
    expect(result.ok && result.changes).toEqual(changes);
    const host = new HostCore(file);
    host.receivePatch('p', { role: 'editor', lastClientSeq: 0 }, 1, changes);
    expect(host.file.edges.find((edge) => edge.id === refund.id)).toMatchObject({ label: 'Refund', compensationFor: charge.id, compensationVisible: false });

    // A link on a connector that is not a compensation is still not kept.
    const plain = sanitizeChanges([{ kind: 'edge', id: 'e_x', room: '', value: { id: 'e_x', source: a.id, target: b.id, compensationFor: charge.id } }], file);
    expect(plain.ok && (plain.changes[0] as { value: object }).value).not.toHaveProperty('compensationFor');
  });

  it('puts a connector’s end on a point its shape really has, as a file from disk would be', () => {
    const service = createNode({ id: 'n_api', type: 'service', x: 0, y: 0 });
    const junction = createNode({ id: 'n_join', type: 'ellipse', text: 'J', x: 400, y: 0 });
    const host = new HostCore({ ...createDocument('Anchors'), nodes: [service, junction] });
    // A Junction has only the middle of each side: a modified copy names a point it doesn't have.
    const edge = { id: 'e_odd', source: service.id, target: junction.id, sourceAnchor: { side: 'right', offset: 0.2 }, targetAnchor: { side: 'left', offset: 0.2 } };
    const outcome = host.receivePatch('p', { role: 'editor', lastClientSeq: 0 }, 1, [{ kind: 'edge', id: edge.id, room: '', value: edge }]);

    expect(outcome.commit).toBeDefined();
    const kept = host.file.edges.find((candidate) => candidate.id === edge.id);
    expect(kept?.targetAnchor).toEqual({ side: 'left', offset: 0.5 });
    // The Service's own end stays where it was put: it has that point.
    expect(kept?.sourceAnchor).toEqual({ side: 'right', offset: 0.2 });
    // What the commit says is what everyone applies, and what the owner's file reopens as.
    expect(outcome.commit!.changes).toContainEqual(expect.objectContaining({ kind: 'edge', value: kept }));
    const reopened = parseDocument(JSON.parse(JSON.stringify(host.file)));
    expect(reopened.ok && reopened.document.edges).toEqual(host.file.edges);
    // And a collaborator holds an owner's commit to the same rule.
    const copy = new Replica({ ...createDocument('Anchors'), nodes: [service, junction] }, 0);
    expect(copy.receiveCommit(1, [{ kind: 'edge', id: edge.id, room: '', value: edge as never }])).toBe('invalid');
  });

  it('refuses ids validation would have to rename', () => {
    expect(sanitizeChanges([{ kind: 'node', id: 'bad\u0001id', room: '', value: { id: 'bad\u0001id', type: 'service' } }], createDocument()).ok).toBe(false);
    expect(sanitizeChanges([{ kind: 'edge', id: 'e', room: '', value: { id: 'e', source: 'a', target: 'a' } }], createDocument()).ok).toBe(false);
    expect(sanitizeChanges([{ kind: 'node', id: 'a', room: '', value: { id: 'b', type: 'service' } }], createDocument()).ok).toBe(false);
  });

  it('never lets a node value smuggle in a room', () => {
    const result = sanitizeChanges([
      { kind: 'node', id: 'a', room: '', value: { id: 'a', type: 'service', inside: { nodes: [{ id: 'x', type: 'service' }], edges: [], flows: [] } } },
    ], createDocument());
    expect(result.ok && result.changes[0]).toMatchObject({ kind: 'node', id: 'a' });
    expect(result.ok && 'inside' in (result.changes[0] as { value: object }).value).toBe(false);
  });

  it('cuts text to the same limits a file is held to', () => {
    const raw = `  ${'x'.repeat(5000)}  `;
    const result = sanitizeChanges([{ kind: 'title', value: raw }], createDocument());
    const fromFile = parseDocument({ ...createDocument(), metadata: { ...createDocument().metadata, title: raw } });
    expect(result.ok && result.changes[0]).toEqual({ kind: 'title', value: fromFile.ok && fromFile.document.metadata.title });
    expect(result.ok && (result.changes[0] as { value: string }).value.length).toBeLessThanOrEqual(200);
  });
});

describe('the wire', () => {
  it('refuses keys that only exist to reach an object’s prototype', () => {
    expect(parseWire('{"t":"ping","n":1,"__proto__":{"polluted":true}}')).toBeNull();
    expect(parseWire('{"t":"patch","clientSeq":1,"changes":[{"constructor":{}}]}')).toBeNull();
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('refuses what is too large before parsing it', () => {
    expect(parseWire(' '.repeat(MAX_MESSAGE_BYTES + 1))).toBeNull();
  });

  it('reads only well-formed messages', () => {
    expect(readGuestMessage(parseWire(encode({ t: 'ping', n: 3 })))).toEqual({ t: 'ping', n: 3 });
    expect(readGuestMessage({ t: 'patch', clientSeq: 0, changes: [] })).toBeNull();
    expect(readGuestMessage({ t: 'hello', v: 1, app: '2.0.0', doc: 21, name: '‮evil\u0000' })).toEqual({ t: 'hello', v: 1, app: '2.0.0', doc: 21, name: 'evil' });
    expect(readGuestMessage({ t: 'hello', v: 1, app: '2.0.0', doc: 21, name: '   ' })).toBeNull();
    expect(readHostMessage({ t: 'commit', seq: 0, changes: [], origin: 'host' })).toBeNull();
    expect(readHostMessage({ t: 'end', reason: 'nonsense' })).toBeNull();
    expect(readHostMessage({ t: 'presence', peer: 'p', presence: { room: '', pointer: { x: Infinity, y: 0 }, selection: { nodes: [], edges: [] }, editing: null } })).toBeNull();
  });

  it('never throws on arbitrary input', () => {
    fc.assert(
      fc.property(fc.anything(), (value) => {
        readGuestMessage(value);
        readHostMessage(value);
      }),
      { seed: 5, numRuns: 500 },
    );
  });
});

/**
 * The diff and apply cover every root field of a document by name. A field added to `DraftDocument`
 * without being shared (or deliberately left out, as cameras and bookkeeping are) would silently
 * stop reaching collaborators — so adding one fails here until someone decides which it is.
 */
it('accounts for every field of a document', () => {
  const shared = ['metadata', 'nodes', 'edges', 'flows', 'ink', 'settings', 'openPoints', 'level', 'style'];
  // Shared only in a session whose owner chose to share source references (`HostOptions.shareSources`),
  // as each element's `evidence` is: see `tests/collab/sources.test.ts`.
  const sharedByChoice = ['sources'];
  const notShared = ['format', 'version', 'viewport'];
  const keys = Object.keys({ ...createDocument(), level: 'context', ink: [], style: { v: 1, hand: { base: 'clean' } }, sources: [] }).sort();
  expect(keys).toEqual([...shared, ...sharedByChoice, ...notShared].sort());
});

describe('one id, one element', () => {
  const owner = () => {
    const service = { id: 'n_s', type: 'service', x: 0, y: 0, width: 176, height: 68, z: 0 };
    return { ...createDocument('Ids'), nodes: [service] } as ReturnType<typeof createDocument>;
  };
  const node = { id: 'X', type: 'service', x: 10, y: 10, width: 100, height: 60, z: 1 };

  it('refuses a patch that names the same element twice', () => {
    expect(sanitizeChanges([{ kind: 'node', id: 'X', room: '', value: node }, { kind: 'node', id: 'X', room: 'n_s', value: node }], owner()).ok).toBe(false);
  });

  it('adds an id new to the file in one room only, even when applying unchecked changes', () => {
    const applied = applyChanges(owner(), [
      { kind: 'node', id: 'X', room: '', value: node as never },
      { kind: 'node', id: 'X', room: 'n_s', value: node as never },
    ]);
    expect(idsUnique(applied)).toBe(true);
  });
});

describe('a change to some fields of a shape or connector', () => {
  const start = () => {
    const api: DraftNode = { ...createNode({ id: 'n_api', type: 'service', text: 'API', x: 0, y: 0 }), inside: { nodes: [createNode({ id: 'n_in', type: 'component', text: 'Handler', x: 0, y: 0 })], edges: [], flows: [], viewport: { x: 0, y: 0, zoom: 1 } } };
    const db = createNode({ id: 'n_db', type: 'database', text: 'Store', x: 400, y: 0 });
    const cache = createNode({ id: 'n_cache', type: 'database', text: 'Cache', x: 800, y: 0 });
    const reads = createEdge({ id: 'e_reads', source: api.id, target: db.id, label: 'reads' });
    return { ...createDocument('Fields'), nodes: [api, db, cache], edges: [reads] };
  };
  const editor = () => ({ role: 'editor' as const, lastClientSeq: 0 });
  const fields = (target: 'node' | 'edge', id: string, set: Record<string, unknown>, unset?: string[]) => [{ kind: 'fields', target, id, set, ...(unset ? { unset } : {}) }];
  /** What the owner makes of one patch: its answer, and its file afterwards, which must open clean. */
  const receive = (raw: unknown, file = start()) => {
    const host = new HostCore(file);
    const outcome = host.receivePatch('p', editor(), 1, JSON.parse(JSON.stringify(raw)));
    const parsed = parseDocument(JSON.parse(JSON.stringify(host.file)));
    expect(parsed.ok && parsed.repairs).toEqual([]);
    // Whoever applies the owner's commit ends where the owner is.
    if (outcome.commit) {
      const copy = new Replica(file, 0);
      const wire = sanitizeChanges(JSON.parse(JSON.stringify(outcome.commit.changes)), copy.confirmed);
      expect(wire.ok && copy.receiveCommit(1, wire.changes)).toBe('applied');
      expect(JSON.parse(JSON.stringify(copy.confirmed.nodes))).toEqual(JSON.parse(JSON.stringify(host.file.nodes)));
      expect(JSON.parse(JSON.stringify(copy.confirmed.edges))).toEqual(JSON.parse(JSON.stringify(host.file.edges)));
    }
    return { host, outcome, node: (id: string) => host.file.nodes.find((node) => node.id === id), edge: (id: string) => host.file.edges.find((edge) => edge.id === id) };
  };

  it('is what an honest copy sends for a shape that is already there, and lands as sent', () => {
    const file = start();
    const next = { ...file, nodes: file.nodes.map((node) => (node.id === 'n_db' ? { ...node, text: 'Orders DB', x: 440 } : node)), edges: [{ ...file.edges[0]!, label: 'writes' }] };
    const changes = diffFile(file, next);
    expect(changes).toEqual([
      { kind: 'fields', target: 'node', id: 'n_db', set: { text: 'Orders DB', x: 440 } },
      { kind: 'fields', target: 'edge', id: 'e_reads', set: { label: 'writes' } },
    ]);
    const { outcome, node, edge } = receive(changes, file);
    expect(outcome.commit?.changes).toEqual(changes);
    expect(node('n_db')).toMatchObject({ text: 'Orders DB', x: 440 });
    expect(edge('e_reads')?.label).toBe('writes');
    // A field that is gone is named, never sent as an empty value.
    const cleared = diffFile(next, { ...next, nodes: next.nodes.map((node) => (node.id === 'n_db' ? (({ text: _text, ...rest }) => rest)(node) : node)) });
    expect(cleared).toEqual([{ kind: 'fields', target: 'node', id: 'n_db', set: {}, unset: ['text'] }]);
    // A change to what is inside a shape is never a change to the shape.
    const inner = { ...file, nodes: file.nodes.map((node) => (node.id === 'n_api' ? { ...node, inside: { ...node.inside!, nodes: [{ ...node.inside!.nodes[0]!, text: 'Router' }] } } : node)) };
    expect(diffFile(file, inner)).toEqual([{ kind: 'fields', target: 'node', id: 'n_in', set: { text: 'Router' } }]);
  });

  it('can never say which element it is, or what is inside it', () => {
    const smuggled = { nodes: [{ id: 'n_x', type: 'service' }], edges: [], flows: [] };
    for (const raw of [
      fields('node', 'n_db', { id: 'n_api' }),
      fields('node', 'n_db', { text: 'ok', id: 'n_db' }),
      fields('node', 'n_db', { inside: smuggled }),
      fields('node', 'n_api', { inside: null }),
      fields('node', 'n_db', {}, ['id']),
      fields('node', 'n_api', {}, ['inside']),
      fields('edge', 'e_reads', { id: 'e_other' }),
      [{ kind: 'fields', target: 'node', id: 'n_db', set: JSON.parse('{"__proto__": {"polluted": true}, "text": "x"}') }],
    ]) {
      const { outcome, host, node } = receive(raw);
      expect(outcome).toEqual({ ack: { clientSeq: 1, rejected: 'malformed' } });
      expect(host.seq).toBe(0);
      expect(node('n_db')).toEqual(start().nodes[1]);
      expect(node('n_api')!.inside!.nodes.map((inner) => inner.id)).toEqual(['n_in']);
    }
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
    // Unchecked, straight into `applyChanges`: still neither.
    const applied = applyChanges(start(), [{ kind: 'fields', target: 'node', id: 'n_db', set: { id: 'n_api', inside: smuggled, text: 'Renamed' } as never, unset: ['id', 'inside'] as never }]);
    expect(applied.nodes.map((node) => node.id)).toEqual(['n_api', 'n_db', 'n_cache']);
    expect(applied.nodes[1]).toEqual({ ...start().nodes[1], text: 'Renamed' });
  });

  it('refuses a field of the wrong type, and a value past what a file keeps', () => {
    for (const set of [
      { type: 42 },
      { type: 'spaceship' },
      { type: null },
      { x: 'left' },
      { width: [300] },
      { z: { value: 3 } },
      { databaseKind: 'quantum' },
      { databaseKind: 7 },
    ]) {
      const { outcome, node } = receive(fields('node', 'n_db', set));
      expect(outcome.ack?.rejected).toBe('malformed');
      expect(node('n_db')).toEqual(start().nodes[1]);
    }
    // A value a load leaves off, for a field the shape does not have: nothing to change.
    for (const set of [{ accent: 'ultraviolet' }, { replicas: 2 }, { held: 'yes' }, { parentId: 'n_db' }, { parentId: 42 }, { description: 7 }]) {
      const { outcome, node } = receive(fields('node', 'n_db', set));
      expect(outcome).toEqual({ ack: { clientSeq: 1 } });
      expect(node('n_db')).toEqual(start().nodes[1]);
    }
    // For a field it does have, that is the field taken away, as the same value in a whole shape
    // would be: never kept as sent, and never a reason for the two ends to disagree.
    const emptied = receive(fields('node', 'n_db', { text: { nested: 'name' } }));
    expect(emptied.outcome.commit?.changes).toEqual([{ kind: 'fields', target: 'node', id: 'n_db', set: {}, unset: ['text'] }]);
    expect('text' in emptied.node('n_db')!).toBe(false);
    // Text is trimmed and cut the way a load cuts it, never kept past its length.
    const long = receive(fields('node', 'n_db', { text: 'x'.repeat(LIMITS.maxTextLength + 50), technology: ` ${'t'.repeat(5000)} ` }));
    expect(long.node('n_db')!.text).toHaveLength(LIMITS.maxTextLength);
    expect(long.node('n_db')!.technology!.length).toBeLessThan(500);
    const worded = receive(fields('edge', 'e_reads', { label: ` ${'x'.repeat(100000)} `, condition: 'when paid ' }));
    expect(worded.edge('e_reads')!.label!.length).toBeLessThan(1000);
    expect(worded.edge('e_reads')!.condition).toBe('when paid');
    // A number is tidied the way a load tidies it, never kept past a limit.
    const sized = receive(fields('node', 'n_db', { x: Number.MAX_VALUE, y: -Number.MAX_VALUE, width: 1e9, z: 1e12 }));
    expect(sized.node('n_db')).toMatchObject({ x: LIMITS.maxCoordinate, y: -LIMITS.maxCoordinate, width: LIMITS.maxNodeSize, z: LIMITS.maxZ });
    // And a list is cut to what a shape may carry.
    const notes = Array.from({ length: LIMITS.maxAttachmentsPerNode + 5 }, (_, i) => ({ id: `a_${i}`, type: 'note', text: 'x'.repeat(100000), noteKind: 'note' }));
    const noted = receive(fields('node', 'n_db', { attachments: notes }));
    expect(noted.node('n_db')!.attachments).toHaveLength(LIMITS.maxAttachmentsPerNode);
    expect(JSON.stringify(noted.node('n_db')).length).toBeLessThan(LIMITS.maxAttachmentsPerNode * (LIMITS.maxTextLength + 200));
    for (const set of [{ source: 42 }, { target: '' }, { target: 'bad\u0001id' }, { routing: 'zigzag' }]) {
      const { outcome, edge } = receive(fields('edge', 'e_reads', set));
      expect(outcome.ack?.rejected).toBe('malformed');
      expect(edge('e_reads')).toEqual(start().edges[0]);
    }
    // More names than an element has fields.
    const many = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`k${i}`, i]));
    expect(receive(fields('node', 'n_db', many)).outcome.ack?.rejected).toBe('malformed');
    expect(receive(fields('node', 'n_db', {}, Array.from({ length: 200 }, (_, i) => `k${i}`))).outcome.ack?.rejected).toBe('malformed');
    expect(receive([{ kind: 'fields', target: 'node', id: 'n_db', set: 'text' }]).outcome.ack?.rejected).toBe('malformed');
    expect(receive([{ kind: 'fields', target: 'node', id: 'n_db', set: {}, unset: [42] }]).outcome.ack?.rejected).toBe('malformed');
    expect(receive([{ kind: 'fields', target: 'flow', id: 'n_db', set: {} }]).outcome.ack?.rejected).toBe('malformed');
    // A field every shape has cannot be taken away.
    expect(receive(fields('node', 'n_db', {}, ['type'])).outcome.ack?.rejected).toBe('malformed');
    expect(receive(fields('node', 'n_db', {}, ['x'])).outcome.ack?.rejected).toBe('malformed');
    expect(receive(fields('edge', 'e_reads', {}, ['source'])).outcome.ack?.rejected).toBe('malformed');
  });

  it('drops what the element does not take, and keeps the rest of the change', () => {
    // A name the schema does not have; a kind for another type of shape; text that is no text.
    const { outcome, node } = receive(fields('node', 'n_db', { bogus: { deep: [1, 2, 3] }, serviceKind: 'api', replicas: 3, description: 7, text: 'Orders DB' }, ['nothing']));
    expect(outcome.commit?.changes).toEqual([{ kind: 'fields', target: 'node', id: 'n_db', set: { text: 'Orders DB' } }]);
    expect(node('n_db')).toEqual({ ...start().nodes[1], text: 'Orders DB' });
    // Nothing left of it: answered, nothing committed.
    expect(receive(fields('node', 'n_db', { bogus: 1, serviceKind: 'api' })).outcome).toEqual({ ack: { clientSeq: 1 } });
    expect(receive(fields('node', 'n_db', { text: 'Store' })).outcome).toEqual({ ack: { clientSeq: 1 } });
  });

  /** A Text shape in bold and a connector with everything a load keeps only while it is truthy. */
  const flagged = () => {
    const base = start();
    const words = { ...createNode({ id: 'n_words', type: 'text', text: 'Heading', x: 0, y: 300 }), textBold: true, textItalic: true };
    const reads = { ...base.edges[0]!, async: true, hasResponse: true, portal: true, condition: 'when paid', details: { language: 'json' as const, code: '{}' } };
    return { ...base, nodes: [...base.nodes, words], edges: [reads] };
  };

  it('takes a field set to a value a load leaves off as the field taken away', () => {
    // What "bold off" is when an editor writes `false`: a load keeps `textBold` only while it is true.
    const off = receive(fields('node', 'n_words', { textBold: false, textItalic: false }), flagged());
    expect(off.outcome.commit?.changes).toEqual([{ kind: 'fields', target: 'node', id: 'n_words', set: {}, unset: ['textBold', 'textItalic'] }]);
    expect('textBold' in off.node('n_words')!).toBe(false);
    expect('textItalic' in off.node('n_words')!).toBe(false);
    // The same for a connector's flags, an emptied condition and emptied details.
    const plain = receive(fields('edge', 'e_reads', { async: false, hasResponse: false, portal: false, condition: '', details: { language: 'json', code: '' } }), flagged());
    expect(plain.outcome.commit?.changes).toEqual([{ kind: 'fields', target: 'edge', id: 'e_reads', set: {}, unset: ['async', 'hasResponse', 'portal', 'condition', 'details'] }]);
    expect(plain.edge('e_reads')).toEqual(start().edges[0]);
  });

  it('sends the owner’s own edit as a load keeps it, so every copy holds the owner’s file', () => {
    const file = flagged();
    const host = new HostCore(file);
    const copy = new Replica(file, 0);
    // The owner's editor writes what a load would not keep: flags turned off as `false`, a condition
    // with a space after it, a name padded out.
    const next = {
      ...file,
      nodes: file.nodes.map((node) => (node.id === 'n_words' ? { ...node, textBold: false } : node)),
      edges: [{ ...file.edges[0]!, async: false, condition: 'when shipped ', label: ' reads ' }],
    };
    const commit = host.commitLocal(next)!;
    // Read as strictly as anybody's: nothing in it a collaborator has to refuse or alter.
    const wire = JSON.parse(JSON.stringify(commit.changes));
    const read = sanitizeChanges(wire, copy.confirmed);
    expect(read.ok && read.changes).toEqual(wire);
    expect(read.ok && copy.receiveCommit(commit.seq, read.changes)).toBe('applied');
    expect(JSON.parse(JSON.stringify({ nodes: copy.confirmed.nodes, edges: copy.confirmed.edges }))).toEqual(JSON.parse(JSON.stringify({ nodes: host.file.nodes, edges: host.file.edges })));
    expect('textBold' in host.file.nodes.find((node) => node.id === 'n_words')!).toBe(false);
    expect(host.file.edges[0]).toMatchObject({ condition: 'when shipped', label: 'reads' });
    expect('async' in host.file.edges[0]!).toBe(false);
    // And what the owner's file reopens as.
    const reopened = parseDocument(JSON.parse(JSON.stringify(host.file)));
    expect(reopened.ok && JSON.parse(JSON.stringify(reopened.document.edges))).toEqual(JSON.parse(JSON.stringify(host.file.edges)));
    // An edit that is already as a load keeps it leaves the owner's file the very object it was given.
    const tidy = { ...host.file, nodes: host.file.nodes.map((node) => (node.id === 'n_db' ? { ...node, text: 'Orders DB' } : node)) };
    host.commitLocal(tidy);
    expect(host.file).toBe(tidy);
    // The same untidy file again says nothing new.
    expect(host.commitLocal({ ...host.file, edges: [{ ...host.file.edges[0]!, async: false }] })).toBeNull();
  });

  it('keeps a shape whole when a change of type takes its other fields with it', () => {
    // Sent as a bare change of type: what a Data Store carried that a Queue does not goes too.
    const { outcome, node } = receive(fields('node', 'n_db', { type: 'queue' }));
    expect(outcome.commit).toBeDefined();
    expect(node('n_db')).toMatchObject({ type: 'queue', queueKind: 'queue' });
    expect('databaseKind' in node('n_db')!).toBe(false);
    // A shape with something inside it cannot become one that holds nothing.
    const kept = receive(fields('node', 'n_api', { type: 'note' }));
    expect(kept.outcome.commit).toBeUndefined();
    expect(kept.node('n_api')).toMatchObject({ type: 'service', serviceKind: 'generic' });
    expect(kept.node('n_api')!.inside!.nodes).toHaveLength(1);
  });

  it('does nothing to an element that is not there, and never makes one', () => {
    const { outcome, host } = receive(fields('node', 'n_ghost', { type: 'service', text: 'Ghost', x: 0, y: 0, width: 100, height: 60, z: 0 }));
    expect(outcome).toEqual({ ack: { clientSeq: 1 } });
    expect(host.file.nodes.map((node) => node.id)).toEqual(['n_api', 'n_db', 'n_cache']);
    expect(receive(fields('edge', 'e_ghost', { source: 'n_api', target: 'n_db' })).outcome).toEqual({ ack: { clientSeq: 1 } });
    // Named twice, as a value and as fields, is still not an edit anybody made.
    const twice = [{ kind: 'node', id: 'n_new', room: '', value: createNode({ id: 'n_new', type: 'service', x: 0, y: 300 }) }, ...fields('node', 'n_new', { text: 'Twice' })];
    expect(receive(twice).outcome.ack?.rejected).toBe('malformed');
    expect(receive([...fields('node', 'n_db', { text: 'A' }), ...fields('node', 'n_db', { text: 'B' })]).outcome.ack?.rejected).toBe('malformed');
  });

  it('never brings back a shape somebody deleted while the change was on its way', () => {
    const file = start();
    const host = new HostCore(file);
    const late = new Replica(file, 0);
    // One person renames the shape and drags it, on a copy that still has it.
    const renamed = { ...file, nodes: file.nodes.map((node) => (node.id === 'n_db' ? { ...node, text: 'Orders DB', x: 440 } : node)) };
    const patch = late.propose(diffFile(late.local, renamed))!;
    // The owner deletes it first.
    const commit = host.commitLocal(removeElements(file, ['n_db']))!;
    const outcome = host.receivePatch('late', editor(), patch.clientSeq, JSON.parse(JSON.stringify(patch.changes)));
    expect(outcome).toEqual({ ack: { clientSeq: 1 } });
    expect(host.file.nodes.map((node) => node.id)).toEqual(['n_api', 'n_cache']);
    expect(host.file.edges).toEqual([]);
    // The late copy agrees once it has heard both answers.
    const heard = sanitizeChanges(JSON.parse(JSON.stringify(commit.changes)), late.confirmed);
    expect(heard.ok && late.receiveCommit(commit.seq, heard.changes)).toBe('applied');
    expect(late.local.nodes.map((node) => node.id)).toEqual(['n_api', 'n_cache']);
    late.acknowledge(patch.clientSeq);
    expect(late.pending).toHaveLength(0);
    expect(late.local.nodes.map((node) => node.id)).toEqual(['n_api', 'n_cache']);
    // Only putting it back whole undoes a deletion: what undoing the deletion sends.
    const back = host.receivePatch('late', editor(), 2, JSON.parse(JSON.stringify(diffFile(host.file, file))));
    expect(back.commit).toBeDefined();
    expect(host.file.nodes.map((node) => node.id).sort()).toEqual(['n_api', 'n_cache', 'n_db']);
  });

  it('leaves a connector alone when a change would give it one shape at both ends', () => {
    // Each half is an honest edit; together they are no connector. The later one is not applied.
    const host = new HostCore(start());
    expect(host.receivePatch('a', editor(), 1, fields('edge', 'e_reads', { source: 'n_cache' })).commit).toBeDefined();
    expect(host.receivePatch('b', editor(), 1, fields('edge', 'e_reads', { target: 'n_cache' }))).toEqual({ ack: { clientSeq: 1 } });
    expect(host.file.edges[0]).toMatchObject({ source: 'n_cache', target: 'n_db' });
    // An end on a shape that is not there is settled as any dangling connector is: it goes.
    const dangling = receive(fields('edge', 'e_reads', { target: 'n_ghost' }));
    expect(dangling.host.file.edges).toEqual([]);
  });

  it('holds an owner’s commit to the same rules', () => {
    const copy = new Replica(start(), 0);
    for (const raw of [fields('node', 'n_db', { inside: { nodes: [], edges: [], flows: [] } }), fields('node', 'n_db', { id: 'n_api' }), fields('node', 'n_db', { type: 42 }), fields('node', 'n_db', { type: 'spaceship' })]) {
      expect(sanitizeChanges(raw, copy.confirmed).ok).toBe(false);
    }
    const read = sanitizeChanges(fields('node', 'n_db', { text: 'Orders DB', bogus: 1 }), copy.confirmed);
    expect(read).toEqual({ ok: true, changes: [{ kind: 'fields', target: 'node', id: 'n_db', set: { text: 'Orders DB' } }] });
  });

  it('whatever fields it is sent, for elements that are there, the owner’s file stays one a load keeps', () => {
    const names = ['id', 'inside', 'type', 'x', 'y', 'width', 'height', 'z', 'text', 'technology', 'description', 'serviceKind', 'databaseKind', 'queueKind', 'replicas', 'accent', 'parentId', 'attachments', 'evidence', 'sequence', 'same', 'ownName', 'link', 'held', 'source', 'target', 'label', 'semantic', 'kind', 'sourceAnchor', 'waypoints', 'compensationFor', 'bogus', '__proto__', 'constructor'];
    const value = fc.oneof(
      fc.anything({ maxDepth: 2 }),
      fc.constantFrom<unknown>('service', 'database', 'queue', 'note', 'ellipse', 'group', 'sequence', 'n_api', 'n_db', 'n_cache', 'e_reads', 'api', 'generic', 'calls', true, null, 0, -1, 3, 1e9, { side: 'left', offset: 0.5 }, [{ x: 1, y: 2 }]),
    );
    const change = fc.record({
      kind: fc.constant('fields'),
      target: fc.constantFrom('node', 'edge'),
      id: fc.constantFrom('n_api', 'n_db', 'n_cache', 'n_in', 'e_reads', 'n_ghost'),
      set: fc.dictionary(fc.constantFrom(...names), value, { maxKeys: 5 }),
      unset: fc.array(fc.constantFrom(...names), { maxLength: 3 }),
    });
    let committed = 0;
    fc.assert(
      fc.property(fc.array(change, { minLength: 1, maxLength: 4 }), (patches) => {
        const host = new HostCore(start());
        const copy = new Replica(start(), 0);
        const ledger = editor();
        patches.forEach((raw, index) => {
          const outcome = host.receivePatch('p', ledger, index + 1, JSON.parse(JSON.stringify([raw])));
          if (!outcome.commit) return;
          committed += 1;
          const wire = sanitizeChanges(JSON.parse(JSON.stringify(outcome.commit.changes)), copy.confirmed);
          expect(wire.ok && copy.receiveCommit(outcome.commit.seq, wire.changes)).toBe('applied');
        });
        const parsed = parseDocument(JSON.parse(JSON.stringify(host.file)));
        expect(parsed.ok && parsed.repairs).toEqual([]);
        expect(idsUnique(host.file)).toBe(true);
        expect(JSON.parse(JSON.stringify({ nodes: copy.confirmed.nodes, edges: copy.confirmed.edges }))).toEqual(JSON.parse(JSON.stringify({ nodes: host.file.nodes, edges: host.file.edges })));
        expect(host.file.nodes.find((node) => node.id === 'n_api')?.inside?.nodes.map((node) => node.id)).toEqual(['n_in']);
      }),
      { seed: 20261128, numRuns: 1500 },
    );
    // Not every one refused: some of what it tried was real.
    expect(committed).toBeGreaterThan(50);
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
  });
});
