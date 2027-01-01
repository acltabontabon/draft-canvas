import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fc from 'fast-check';
import { applyUpdate } from '../../src/agent/patch';
import { AgentError } from '../../src/agent/errors';
import { roomsOf } from '../../src/depth/tree';
import { fileOf, useEditorStore } from '../../src/store/editorStore';
import { boundariesSession, clock, op, reset, run } from './fuzz-ops';
import { brokenDrawing, brokenInvariants, reloadDifferences } from './support';

/**
 * An agent's update, made of random operations over a randomly drawn file, is either refused whole
 * or leaves a file that is structurally sound and that a save and an open do not change.
 */
const pick = fc.nat({ max: 40 });
const agentOp = fc.oneof(
  fc.record({ t: fc.constant('add' as const), type: fc.constantFrom('service', 'worker', 'database', 'queue', 'cache', 'actor'), group: fc.option(pick, { nil: undefined }), to: pick }),
  fc.record({ t: fc.constant('group' as const), group: fc.option(pick, { nil: undefined }) }),
  fc.record({ t: fc.constant('label' as const), n: pick, label: fc.constantFrom('Orders', 'Billing API', 'x') }),
  fc.record({ t: fc.constant('regroup' as const), n: pick, group: fc.option(pick, { nil: undefined }) }),
  fc.record({ t: fc.constant('remove' as const), ids: fc.array(pick, { minLength: 1, maxLength: 3 }), cascade: fc.boolean() }),
  fc.record({ t: fc.constant('moveInside' as const), owner: pick, ids: fc.array(pick, { minLength: 1, maxLength: 3 }) }),
  fc.record({ t: fc.constant('moveOutside' as const), ids: fc.array(pick, { minLength: 1, maxLength: 3 }) }),
  fc.record({ t: fc.constant('collapse' as const), n: pick, collapsed: fc.boolean() }),
  fc.record({ t: fc.constant('classify' as const), n: pick, value: fc.constantFrom('CDE', 'NCDE', null) }),
);

const drawn = fc
  .tuple(
    fc.array(op.filter((step) => step.t === 'add'), { minLength: 4, maxLength: 9, size: 'max' }),
    fc.array(op.filter((step) => step.t === 'connect'), { minLength: 3, maxLength: 8, size: 'max' }),
    fc.array(op.filter((step) => step.t !== 'undo' && step.t !== 'redo'), { minLength: 10, maxLength: 60, size: 'max' }),
  )
  .map(([shapes, connectors, rest]) => [...shapes, ...connectors, ...rest]);

function at<T>(list: readonly T[], index: number): T | undefined {
  return list.length === 0 ? undefined : list[index % list.length];
}

describe('an agent update over any file', () => {
  beforeEach(() => {
    clock.now = 1_800_000_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => clock.now);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ['any drawing', drawn],
    ['boundaries opened and collapsed', boundariesSession],
  ])('is refused whole or leaves a sound file, over %s', async (_name, drawings) => {
    let applied = 0;
    await fc.assert(
      fc.property(drawings, fc.array(agentOp, { minLength: 1, maxLength: 4 }), pick, (steps, agentOps, roomPick) => {
        reset();
        for (const step of steps) {
          clock.now += 1;
          run(step);
        }
        const file = fileOf(useEditorStore.getState());
        const room = at(roomsOf(file), roomPick)!;
        const nodes = room.graph.nodes;
        const everything = [...nodes.map((node) => node.id), ...room.graph.edges.map((edge) => edge.id)];
        const groups = nodes.filter((node) => node.type === 'group');
        let fresh = 0;
        const ops = agentOps.map((step) => {
          switch (step.t) {
            case 'add': {
              const id = `new-${(fresh += 1)}`;
              const target = at(nodes.filter((node) => node.type !== 'group' && node.type !== 'note' && node.type !== 'text' && node.type !== 'code' && node.type !== 'ellipse' && node.type !== 'sequence'), step.to);
              const group = step.group === undefined ? undefined : at(groups, step.group)?.id;
              return {
                op: 'add',
                nodes: [{ id, type: step.type, label: `Part ${fresh}`, ...(group ? { group } : {}) }],
                ...(target ? { relationships: [{ id: `rel-${fresh}`, from: id, to: target.id, label: 'Calls' }] } : {}),
              };
            }
            case 'group': {
              const id = `grp-${(fresh += 1)}`;
              const group = step.group === undefined ? undefined : at(groups, step.group)?.id;
              return { op: 'add', groups: [{ id, label: `Zone ${fresh}`, ...(group ? { group } : {}) }] };
            }
            case 'label':
              return { op: 'update', id: at(nodes, step.n)?.id ?? 'missing', set: { label: step.label } };
            case 'regroup':
              return { op: 'update', id: at(nodes, step.n)?.id ?? 'missing', set: { group: step.group === undefined ? null : (at(groups, step.group)?.id ?? null) } };
            case 'remove':
              return { op: 'remove', ids: [...new Set(step.ids.map((index) => at(everything, index) ?? 'missing'))], cascade: step.cascade };
            case 'moveInside':
              return { op: 'moveInside', owner: at(nodes, step.owner)?.id ?? 'missing', ids: [...new Set(step.ids.map((index) => at(nodes, index)?.id ?? 'missing'))] };
            case 'moveOutside':
              return { op: 'moveOutside', ids: [...new Set(step.ids.map((index) => at(nodes, index)?.id ?? 'missing'))] };
            case 'collapse':
              return { op: 'update', id: at(groups, step.n)?.id ?? 'missing', set: { collapsed: step.collapsed } };
            case 'classify':
              return { op: 'update', id: at(nodes, step.n)?.id ?? 'missing', set: { classifications: { 'Security zone': step.value } } };
          }
        });
        let next;
        try {
          next = applyUpdate(file, room.path, ops, undefined).file;
        } catch (error) {
          // A refusal is an answer; anything else is a crash.
          if (error instanceof AgentError) return;
          throw error;
        }
        applied += 1;
        expect(brokenInvariants(next), JSON.stringify(ops)).toEqual([]);
        expect(brokenDrawing(next), JSON.stringify(ops)).toEqual([]);
        expect(reloadDifferences(next), JSON.stringify(ops)).toEqual([]);
      }),
      { seed: Number(process.env.FUZZ_SEED ?? 20261209), numRuns: Number(process.env.FUZZ_RUNS ?? 300) },
    );
    expect(applied).toBeGreaterThan(20);
  }, 120_000);
});
