import { describe, expect, it } from 'vitest';
import { compose } from '../../src/agent/compile';
import { validateToolInput } from '../../src/agent/contract';
import { AgentError } from '../../src/agent/errors';
import { runJob } from '../../src/agent/jobs';
import { applyUpdate } from '../../src/agent/patch';
import { prepareProposal } from '../../src/agent/proposal';
import { CAPTION_BACKSTOP_MS, charge, pastDeadline, withBudget, withDeadline } from '../../src/agent/route';
import { denseCrossings, newProblems, settleCosmetic, type QualityIssue } from '../../src/agent/quality';
import { embed, viewOf } from '../../src/depth/tree';
import { deserializeDocument } from '../../src/export/project';
import type { DraftDocument, DraftNode } from '../../src/document/types';

// A view that already reads badly — saved by a person's own hand, an import or an older version —
// must still take an agent's edits that leave it no worse: a real agent's nine fixes to a diagram
// were each refused over one overlap the create had left (2026-12-12).

function build(raw: Record<string, unknown>): DraftDocument {
  const parsed = deserializeDocument(compose({ title: 'T', ...raw }, 'd_recovery0000').text);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.document;
}

const services = (...ids: string[]) => ids.map((id) => ({ id, type: 'service', label: `Service ${id.toUpperCase()}` }));

/** `nodes` with each named shape moved to `at`, relative to where `of` stands. */
function placed(nodes: readonly DraftNode[], moves: Record<string, { of: string; dx: number; dy: number }>): DraftNode[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return nodes.map((n) => {
    const move = moves[n.id];
    if (!move) return n;
    const of = byId.get(move.of)!;
    return { ...n, x: of.x + move.dx, y: of.y + move.dy };
  });
}

/** Four services, two connected pairs, then `b` half over `a` and `d` half over `c`: two overlaps. */
function overlapping(): DraftDocument {
  const file = build({
    nodes: services('a', 'b', 'c', 'd'),
    relationships: [
      { id: 'ab', from: 'a', to: 'b', label: 'calls' },
      { id: 'cd', from: 'c', to: 'd', label: 'calls' },
    ],
  });
  const a = file.nodes.find((n) => n.id === 'a')!;
  const c = file.nodes.find((n) => n.id === 'c')!;
  return { ...file, nodes: placed(file.nodes, { b: { of: 'a', dx: a.width / 2, dy: 0 }, d: { of: 'c', dx: c.width / 2, dy: 0 } }) };
}

const node = (file: DraftDocument, id: string) => file.nodes.find((n) => n.id === id)!;
const kinds = (issues: readonly QualityIssue[]) => issues.map((i) => `${i.kind}:${[...i.ids].sort().join('+')}`);
const refusal = (run: () => unknown): AgentError => {
  try {
    run();
  } catch (error) {
    if (error instanceof AgentError) return error;
    throw error;
  }
  throw new Error('expected a refusal');
};

describe('an update judged against the view as it was', () => {
  it('takes an edit that leaves a problem the view already had as it was, and says it was there', () => {
    const file = overlapping();
    const result = applyUpdate(file, [], [{ op: 'update', id: 'b', set: { color: 'teal' } }], undefined);
    expect(result.quality.errors).toEqual([]);
    const kept = result.quality.warnings.find((w) => w.kind === 'overlap' && w.ids.includes('b'));
    expect(kept?.message).toMatch(/already there before this change/);
  });

  it('takes the linked-junction swap a real agent was refused, on a view with an overlap elsewhere', () => {
    const file = overlapping();
    const result = applyUpdate(file, [], [
      { op: 'remove', ids: ['ab'] },
      {
        op: 'add',
        nodes: [
          { id: 'j-out', type: 'junction', label: 'A', link: 'a-to-b' },
          { id: 'j-in', type: 'junction', label: 'A', link: 'a-to-b' },
        ],
        relationships: [
          { id: 'a-j', from: 'a', to: 'j-out', label: 'calls' },
          { id: 'j-b', from: 'j-in', to: 'b' },
        ],
      },
    ], undefined);
    expect(result.quality.errors).toEqual([]);
  });

  it('refuses an overlap the view had, made materially larger', () => {
    const file = overlapping();
    const a = node(file, 'a');
    const result = applyUpdate(file, [], [{ op: 'update', id: 'b', set: { place: { x: a.x + a.width / 8, y: a.y } } }], undefined);
    expect(kinds(result.quality.errors)).toContain('overlap:a+b');
  });

  it('takes the same overlap moved a little, within what counts as the same', () => {
    const file = overlapping();
    const b = node(file, 'b');
    const result = applyUpdate(file, [], [{ op: 'update', id: 'b', set: { place: { x: b.x + 2, y: b.y } } }], undefined);
    expect(kinds(result.quality.errors)).not.toContain('overlap:a+b');
  });

  it('never lets a change that clears more than it leaves bring in a new overlap', () => {
    const file = overlapping();
    const a = node(file, 'a');
    const c = node(file, 'c');
    // Both overlaps cleared (b and d moved well away), and d put half over a instead: less is
    // wrong than before by weight, but a new overlap is a new overlap.
    const result = applyUpdate(file, [], [
      { op: 'update', id: 'b', set: { place: { x: a.x, y: a.y + 600 } } },
      { op: 'update', id: 'd', set: { place: { x: a.x + a.width / 2, y: a.y } } },
    ], undefined);
    expect(c).toBeDefined();
    expect(kinds(result.quality.errors)).toContain('overlap:a+d');
    expect(kinds(result.quality.errors)).not.toContain('overlap:c+d');
  });

  it('judges an inside view against itself as it was', () => {
    const file = build({
      nodes: [
        {
          id: 'orders',
          type: 'service',
          label: 'Orders',
          inside: {
            nodes: services('x', 'y', 'z'),
            relationships: [{ id: 'xy', from: 'x', to: 'y', label: 'reads' }, { id: 'yz', from: 'y', to: 'z', label: 'writes' }],
          },
        },
        { id: 'shop', type: 'person', label: 'Shopper' },
      ],
      relationships: [{ id: 'buys', from: 'shop', to: 'orders', label: 'places orders' }],
    });
    const room = viewOf(file, ['orders'])!;
    const x = room.nodes.find((n) => n.id === 'x')!;
    const broken = embed(file, ['orders'], { ...room, nodes: placed(room.nodes, { y: { of: 'x', dx: x.width / 2, dy: 0 } }) });
    // An edit inside that leaves the overlap as it was goes through, and says it was there.
    const calm = applyUpdate(broken, ['orders'], [{ op: 'update', id: 'y', set: { color: 'violet' } }], undefined);
    expect(calm.quality.errors).toEqual([]);
    expect(calm.quality.warnings.some((w) => w.kind === 'overlap' && /already there/.test(w.message))).toBe(true);
    // One that makes it worse there is refused.
    const worse = applyUpdate(broken, ['orders'], [{ op: 'update', id: 'y', set: { place: { x: x.x + 4, y: x.y } } }], undefined);
    expect(kinds(worse.quality.errors)).toContain('overlap:x+y');
  });

  it('refuses the same way through a proposal and the preview, with what to change', () => {
    const file = overlapping();
    const a = node(file, 'a');
    const worse = [{ op: 'update', id: 'b', set: { place: { x: a.x + a.width / 8, y: a.y } } }];
    expect(() => prepareProposal(file, [], [{ op: 'update', id: 'b', set: { color: 'teal' } }], undefined, undefined)).not.toThrow();
    const error = refusal(() => prepareProposal(file, [], worse, undefined, undefined));
    expect(error.code).toBe('LAYOUT_CONSTRAINED');
    const problems = error.details?.problems as { kind: string; class: string; extent?: number }[];
    expect(problems[0]).toMatchObject({ kind: 'overlap', class: 'structural' });
    expect(problems[0]!.extent).toBeGreaterThan(0);
    const job = runJob({ kind: 'update', file, path: [], ops: worse, layout: undefined }, Number.POSITIVE_INFINITY);
    if (job.kind !== 'update') throw new Error('expected an update');
    expect(job.problems.length).toBeGreaterThan(0);
    expect(job.refusal?.recovery.map((r) => r.action)).toContain('arrange');
    // Never a recovery that drops what the diagram means.
    expect(JSON.stringify(job.refusal)).not.toMatch(/"op":"remove"|group":null/);
  });
});

describe('the caption repair of an edit', () => {
  it('leaves words a person placed where they are, and moves no shape', () => {
    const file = overlapping();
    const pinned = { ...file, edges: file.edges.map((e) => (e.id === 'cd' ? { ...e, captionAt: 0.3 } : e)) };
    const result = applyUpdate(pinned, [], [{ op: 'update', id: 'cd', set: { label: 'publishes every order event it accepted' } }], undefined);
    expect(result.file.edges.find((e) => e.id === 'cd')?.captionAt).toBe(0.3);
    for (const id of ['a', 'b', 'c', 'd']) expect({ x: node(result.file, id).x, y: node(result.file, id).y }).toEqual({ x: node(pinned, id).x, y: node(pinned, id).y });
  });

  it('is bounded by its work budget, not by the request clock it runs under', () => {
    // A request past its 6 s deadline skipped the repair whole on a slow machine: `withBudget` kept the
    // outer deadline, so the "budget, not a clock" repair was decided by the clock.
    const spent = performance.now() - 1;
    const inside = withDeadline(spent, () => withBudget({ work: 10, backstopMs: CAPTION_BACKSTOP_MS }, () => pastDeadline()));
    expect(inside.value).toBe(false);
    expect(withDeadline(spent, () => withBudget({ work: 10 }, () => pastDeadline())).value).toBe(true);
    // The budget still binds, and the request's own deadline is back once the repair is done.
    expect(withBudget({ work: 10, backstopMs: CAPTION_BACKSTOP_MS }, () => {
      charge(11);
      return pastDeadline();
    }).value).toBe(true);
    expect(withDeadline(spent, () => {
      withBudget({ work: 10, backstopMs: CAPTION_BACKSTOP_MS }, () => undefined);
      return pastDeadline();
    })).toBe(true);
  });
});

describe('newProblems', () => {
  const overlap = (extent: number): QualityIssue => ({ kind: 'overlap', ids: ['a', 'b'], message: 'a and b overlap.', extent });

  it('counts a problem twice where there was one once', () => {
    const { added, kept } = newProblems([overlap(10)], [overlap(10), overlap(10)]);
    expect(kept).toHaveLength(1);
    expect(added).toHaveLength(1);
  });

  it('tells a materially worse problem from one about as it was', () => {
    expect(newProblems([overlap(100)], [overlap(129)]).kept).toHaveLength(1);
    expect(newProblems([overlap(100)], [overlap(130)]).worse).toHaveLength(1);
    // Without a measure on both sides, the same problem is the same problem.
    expect(newProblems([{ ...overlap(1), extent: undefined }], [overlap(500)]).kept).toHaveLength(1);
  });

  it('matches by ids whatever their order', () => {
    expect(newProblems([{ ...overlap(10), ids: ['b', 'a'] }], [overlap(10)]).kept).toHaveLength(1);
  });

  it('matches by ids whatever order the words name them in', () => {
    expect(newProblems([{ ...overlap(10), message: 'b and a overlap.' }], [overlap(10)]).kept).toHaveLength(1);
  });

  it('keeps a view its own tangle when an edit takes a crossed connector away', () => {
    // A tangle's words carry counts and its ids are the most-crossed connectors: both change with any
    // edit. Removing one tangled connector (40 → 39, 30 crossings → 25) was refused as a new problem.
    const pairs = (n: number, prefix: string) => Array.from({ length: n }, (_, i) => [`${prefix}${i % 7}`, `${prefix}x${i}`] as const);
    const before = denseCrossings({ crossings: 30, crossed: pairs(30, 'a') }, 40)!;
    const after = denseCrossings({ crossings: 25, crossed: pairs(25, 'b') }, 39)!;
    expect(before && after).toBeTruthy();
    expect(newProblems([before], [after])).toMatchObject({ added: [], worse: [], kept: [after] });
    const tangled = denseCrossings({ crossings: 60, crossed: pairs(60, 'a') }, 41)!;
    expect(newProblems([before], [tangled]).worse).toEqual([tangled]);
  });
});

describe('settleCosmetic', () => {
  it('turns words-only problems into warnings and keeps problems with what is drawn', () => {
    const settled = settleCosmetic({
      errors: [
        { kind: 'label-collision', ids: ['p', 'q'], message: 'the captions of p and q overlap.' },
        { kind: 'label-over-node', ids: ['p', 'g'], message: 'the caption of p sits in the header of g.' },
        { kind: 'shared-run', ids: ['p', 'q'], message: 'connectors p and q run on top of each other.' },
      ],
      warnings: [],
    });
    expect(settled.errors.map((i) => i.kind)).toEqual(['shared-run']);
    expect(settled.warnings.map((i) => i.kind)).toEqual(['label-collision', 'label-over-node']);
  });
});

describe('allowDegraded', () => {
  it('is refused on a create, with what to do instead', () => {
    const error = refusal(() => validateToolInput('create_diagram', { requestId: 'r', title: 'T', nodes: services('a'), layout: { allowDegraded: true } }));
    expect(error.code).toBe('INVALID_INPUT');
    expect(error.message).toMatch(/allowDegraded: unknown field; it was removed/);
    expect(error.message).toMatch(/details\.recovery/);
  });
});
