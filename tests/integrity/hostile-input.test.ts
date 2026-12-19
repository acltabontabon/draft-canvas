import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { CURRENT_VERSION } from '../../src/document/types';
import { parseDocument, realRepairs } from '../../src/document/validate';
import { serializeDocument } from '../../src/export/project';
import { brokenInvariants } from './support';

/**
 * Files nobody wrote with the app: wrong types, numbers that are not numbers, ids used twice,
 * shapes that are their own parent, connectors to nothing, rooms inside rooms. Whatever opens must
 * open whole, and what it opens as must be what a save writes: a second open repairs nothing.
 */
const id = fc.constantFrom('a', 'b', 'c', 'd', 'e', 'f', 'g', 'a', 'b', '', 'x\u0000y', ' padded ', '__proto__', 'constructor');
const hostile: fc.Arbitrary<unknown> = fc.constantFrom<unknown>(
  Number.NaN,
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
  1e308,
  -1e308,
  0.5,
  -0,
  null,
  undefined,
  '',
  'text',
  [],
  {},
  true,
  [null],
  { length: 3 },
);
const number = fc.oneof({ weight: 3, arbitrary: fc.integer({ min: -3000, max: 3000 }) as fc.Arbitrary<unknown> }, { weight: 1, arbitrary: hostile });
const type = fc.oneof(
  { weight: 8, arbitrary: fc.constantFrom<unknown>('service', 'database', 'queue', 'group', 'group', 'note', 'ellipse', 'component', 'actor', 'text', 'code', 'sequence', 'artifact') },
  { weight: 1, arbitrary: hostile },
);
const maybe = <T>(arbitrary: fc.Arbitrary<T>) => fc.option(arbitrary, { nil: undefined });

const attachment = fc.record({ id: maybe(id), type: fc.constantFrom<unknown>('note', 'code', 'text', 'service', 7), text: maybe(fc.constantFrom<unknown>('hello', 5, null)) });

const anchor = fc.record({ side: fc.constantFrom<unknown>('top', 'left', 'nowhere', 3), offset: number, participantId: maybe(id) });

const { graph } = fc.letrec<{ graph: Record<string, unknown>; node: Record<string, unknown> }>((tie) => ({
  node: fc.record({
    id: fc.oneof({ weight: 6, arbitrary: id as fc.Arbitrary<unknown> }, { weight: 1, arbitrary: hostile }),
    type,
    x: number,
    y: number,
    width: number,
    height: number,
    z: number,
    // Not the empty string: that one is kept as written, and has a test of its own (`findings.test.ts`).
    parentId: maybe(fc.oneof({ weight: 6, arbitrary: id.filter((value) => value !== '') as fc.Arbitrary<unknown> }, { weight: 1, arbitrary: hostile.filter((value) => value !== '') })),
    text: maybe(fc.constantFrom<unknown>('Orders', '', 9, null, 'x'.repeat(30_000))),
    held: maybe(fc.constantFrom<unknown>(true, false, 'yes')),
    link: maybe(id),
    same: maybe(id),
    ownName: maybe(fc.constantFrom<unknown>(true, 1)),
    attachments: maybe(fc.oneof(fc.array(attachment, { maxLength: 3 }) as fc.Arbitrary<unknown>, hostile)),
    inside: maybe(fc.oneof({ weight: 3, arbitrary: tie('graph') as fc.Arbitrary<unknown>, depthSize: 'small' }, { weight: 1, arbitrary: hostile })),
    sequence: maybe(
      fc.record({
        participants: fc.oneof(fc.array(fc.record({ id: maybe(id), name: fc.constantFrom<unknown>('A', 3), type: type, ref: maybe(id) }), { maxLength: 4 }) as fc.Arbitrary<unknown>, hostile),
        items: fc.oneof(
          fc.array(fc.record({ id: maybe(id), t: fc.constantFrom<unknown>('message', 'fragment', 'note', 4), from: maybe(id), to: maybe(id), label: maybe(fc.constantFrom<unknown>('call', 1)) }), { maxLength: 4 }) as fc.Arbitrary<unknown>,
          hostile,
        ),
      }),
    ),
  }),
  graph: fc.record({
    nodes: fc.oneof({ weight: 8, arbitrary: fc.array(fc.oneof({ weight: 9, arbitrary: tie('node') as fc.Arbitrary<unknown> }, { weight: 1, arbitrary: hostile }), { maxLength: 7 }) as fc.Arbitrary<unknown> }, { weight: 1, arbitrary: hostile }),
    edges: fc.oneof(
      {
        weight: 8,
        arbitrary: fc.array(
          fc.record({
            id: maybe(id),
            source: fc.oneof({ weight: 8, arbitrary: id as fc.Arbitrary<unknown> }, { weight: 1, arbitrary: hostile }),
            target: fc.oneof({ weight: 8, arbitrary: id as fc.Arbitrary<unknown> }, { weight: 1, arbitrary: hostile }),
            label: maybe(fc.constantFrom<unknown>('calls', '   ', 4)),
            semantic: maybe(fc.constantFrom<unknown>('compensates', 'http', 'publishes', 'nope')),
            compensationFor: maybe(id),
            waypoints: maybe(fc.oneof(fc.array(fc.record({ x: number, y: number }), { maxLength: 3 }) as fc.Arbitrary<unknown>, hostile)),
            sourceAnchor: maybe(anchor),
            targetAnchor: maybe(anchor),
            attachments: maybe(fc.array(attachment, { maxLength: 2 })),
          }),
          { maxLength: 7 },
        ) as fc.Arbitrary<unknown>,
      },
      { weight: 1, arbitrary: hostile },
    ),
    flows: maybe(
      fc.array(
        fc.record({
          id: maybe(id),
          title: maybe(fc.constantFrom<unknown>('Checkout', 3)),
          variantOf: maybe(id),
          steps: fc.oneof(
            fc.array(
              fc.record({
                id: maybe(id),
                edgeId: maybe(id),
                extraEdgeIds: maybe(fc.array(id, { maxLength: 3 })),
                extraNodeIds: maybe(fc.array(id, { maxLength: 3 })),
                enter: maybe(fc.record({ nodeId: id, flowId: maybe(id) })),
                viewport: maybe(fc.record({ x: number, y: number, zoom: number })),
                frame: maybe(fc.record({ x: number, y: number, width: number, height: number })),
              }),
              { maxLength: 4 },
            ) as fc.Arbitrary<unknown>,
            hostile,
          ),
        }),
        { maxLength: 3 },
      ),
    ),
    ink: maybe(fc.oneof(fc.array(fc.record({ id: maybe(id), tool: fc.constantFrom<unknown>('pen', 'crayon'), color: fc.constantFrom<unknown>('red', 1), size: number, points: fc.oneof(fc.array(number, { maxLength: 8 }) as fc.Arbitrary<unknown>, hostile) }), { maxLength: 3 }) as fc.Arbitrary<unknown>, hostile)),
    viewport: maybe(fc.oneof(fc.record({ x: number, y: number, zoom: number }) as fc.Arbitrary<unknown>, hostile)),
    level: maybe(fc.constantFrom<unknown>('context', 'none', 'deep', 3)),
  }),
}));

const file = fc
  .tuple(
    graph,
    fc.record({
      metadata: fc.oneof(
        fc.record({ id: maybe(id), title: maybe(fc.constantFrom<unknown>('Title', 3, '')), createdAt: number, updatedAt: number, projectId: maybe(id) }) as fc.Arbitrary<unknown>,
        hostile,
      ),
      settings: maybe(fc.oneof(fc.record({ grid: fc.constantFrom<unknown>('dots', 'hex'), showSequence: fc.constantFrom<unknown>(true, false, 0) }) as fc.Arbitrary<unknown>, hostile)),
      openPoints: maybe(
        fc.oneof(
          fc.array(
            fc.record({
              id: maybe(id),
              kind: fc.constantFrom<unknown>('awaiting', 'parked', 'nope'),
              targets: fc.oneof(fc.array(fc.record({ kind: fc.constantFrom<unknown>('node', 'edge', 'room'), id }), { maxLength: 4 }) as fc.Arbitrary<unknown>, hostile),
              replies: maybe(fc.array(fc.record({ id: maybe(id), text: fc.constantFrom<unknown>('yes', 2), at: number }), { maxLength: 3 })),
            }),
            { maxLength: 4 },
          ) as fc.Arbitrary<unknown>,
          hostile,
        ),
      ),
      style: maybe(hostile),
      sources: maybe(fc.oneof(fc.array(fc.record({ id: maybe(id), name: fc.constantFrom<unknown>('repo', 1) }), { maxLength: 3 }) as fc.Arbitrary<unknown>, hostile)),
    }),
    fc.constantFrom<unknown>(CURRENT_VERSION, CURRENT_VERSION, 34, 1, 20, 0, -1, 1.5, '41', Number.NaN, undefined),
  )
  .map(([room, root, version]) => ({ format: 'draft-canvas', version, ...room, ...root }));

describe('files nobody wrote with the app', () => {
  it('open whole or are refused, and what they open as is what a save writes', () => {
    fc.assert(
      fc.property(file, (raw) => {
        const first = parseDocument(raw);
        if (!first.ok) {
          expect(typeof first.error).toBe('string');
          return;
        }
        expect(brokenInvariants(first.document)).toEqual([]);
        const text = serializeDocument(first.document);
        const second = parseDocument(text);
        expect(second.ok).toBe(true);
        if (!second.ok) return;
        expect(realRepairs(second.repairs), 'a repaired file needed repairing again').toEqual([]);
        expect(serializeDocument(second.document)).toBe(text);
      }),
      { seed: 20261209, numRuns: Number(process.env.FUZZ_RUNS ?? 1500) },
    );
  }, 120_000);
});
