import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { totals } from '../../src/depth/tree';
import { parseDocument, realRepairs } from '../../src/document/validate';
import { serializeDocument } from '../../src/export/project';
import { brokenInvariants } from './support';

/**
 * Every file a 1.x build wrote opens in 2.x with nothing dropped and nothing repaired, and what it
 * opens as is what a save writes: a second open is the same file, byte for byte.
 */
const folder = join(__dirname, '../fixtures/v1-files');
const files = readdirSync(folder).filter((name) => name.endsWith('.draftcanvas'));

interface RawGraph {
  nodes?: { inside?: RawGraph; attachments?: unknown[] }[];
  edges?: unknown[];
  flows?: { steps?: unknown[] }[];
}

function rawTotals(graph: RawGraph): { nodes: number; edges: number; flows: number; steps: number } {
  const total = { nodes: graph.nodes?.length ?? 0, edges: graph.edges?.length ?? 0, flows: graph.flows?.length ?? 0, steps: 0 };
  for (const flow of graph.flows ?? []) total.steps += flow.steps?.length ?? 0;
  for (const node of graph.nodes ?? []) {
    if (!node.inside) continue;
    const inner = rawTotals(node.inside);
    total.nodes += inner.nodes;
    total.edges += inner.edges;
    total.flows += inner.flows;
    total.steps += inner.steps;
  }
  return total;
}

describe('files written by 1.x', () => {
  it.each(files)('%s opens whole, unrepaired, and saves to a file that opens the same', (name) => {
    const text = readFileSync(join(folder, name), 'utf8');
    const raw = JSON.parse(text) as RawGraph & { actions?: unknown[] };
    const opened = parseDocument(text);
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    expect(realRepairs(opened.repairs)).toEqual([]);
    expect(brokenInvariants(opened.document)).toEqual([]);
    const before = rawTotals(raw);
    const after = totals(opened.document);
    // Old canvas-level actions become notes (v17), so shapes may only ever be added by the upgrade.
    expect(after.nodes).toBeGreaterThanOrEqual(before.nodes);
    if (!raw.actions?.length) expect(after.nodes).toBe(before.nodes);
    expect(after.edges).toBe(before.edges);
    expect(after.flows).toBe(before.flows);
    const saved = serializeDocument(opened.document);
    const again = parseDocument(saved);
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(again.repairs).toEqual([]);
    expect(serializeDocument(again.document)).toBe(saved);
  });
});
