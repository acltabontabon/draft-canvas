import { describe, expect, it } from 'vitest';
import { compose } from '../../src/agent/compile';
import { AgentError } from '../../src/agent/errors';
import { walkGraphs } from '../../src/depth/tree';
import { wordsPlan } from '../../src/edges/wordsPlan';
import { deserializeDocument } from '../../src/export/project';
import type { DraftDocument } from '../../src/document/types';
import { TRIAL_REQUESTS } from '../fixtures/agent/trial-online-store';

// What three real agents sent for one prompt (2026-12-12). Before: Codex's view was refused over one
// pair of touching captions — twelve times, until it forced it through — while Claude's, with 92
// crossings over 40 connectors, was accepted with no error at all. Each composes a whole 40-shape
// diagram: seconds of work, longer under CI coverage, so each test has room (as the gallery does).
const SLOW = 180_000;

type Request = Record<string, unknown>;
interface RequestedNode { id: string; label?: string; description?: string; technology?: string; group?: string; inside?: RequestedRoom }
interface RequestedRoom { nodes?: RequestedNode[]; relationships?: { id: string; from: string; to: string; label?: string }[]; groups?: { id: string; label?: string }[] }

function create(request: Request): { doc: DraftDocument; receipt: Record<string, unknown> } {
  const composed = compose({ requestId: 'r', ...request }, 'd_trial0000001');
  const parsed = deserializeDocument(composed.text);
  if (!parsed.ok) throw new Error(parsed.error);
  return { doc: parsed.document, receipt: composed.receipt };
}

const refusal = (run: () => unknown): AgentError => {
  try {
    run();
  } catch (error) {
    if (error instanceof AgentError) return error;
    throw error;
  }
  throw new Error('expected a refusal');
};

/** Everything the request asked for is in the document, as asked: no shape, line, word or boundary dropped. */
function expectEverythingKept(request: RequestedRoom, doc: DraftDocument): void {
  const nodes = new Map<string, DraftDocument['nodes'][number]>();
  const edges = new Map<string, DraftDocument['edges'][number]>();
  walkGraphs(doc, (graph) => {
    for (const n of graph.nodes) nodes.set(n.id, n);
    for (const e of graph.edges) edges.set(e.id, e);
  });
  const visit = (room: RequestedRoom) => {
    for (const group of room.groups ?? []) expect(nodes.get(group.id)?.type, `boundary ${group.id}`).toBe('group');
    for (const asked of room.nodes ?? []) {
      const drawn = nodes.get(asked.id);
      expect(drawn, `element ${asked.id}`).toBeDefined();
      if (asked.label) expect(drawn!.text).toBe(asked.label);
      if (asked.description) expect(drawn!.description).toBe(asked.description);
      if (asked.technology) expect(drawn!.technology).toBeTruthy();
      if (asked.group) expect(drawn!.parentId, `${asked.id} in ${asked.group}`).toBe(asked.group);
      if (asked.inside) visit(asked.inside);
    }
    for (const asked of room.relationships ?? []) {
      const drawn = edges.get(asked.id);
      expect(drawn, `relationship ${asked.id}`).toBeDefined();
      expect([drawn!.source, drawn!.target]).toEqual([asked.from, asked.to]);
      if (asked.label) expect(drawn!.label).toBeTruthy();
    }
  };
  visit(request as RequestedRoom);
}

describe('the online-store creates real agents sent', () => {
  it('refuses a view whose lines cross past reading, and says which boundary to draw a level down', { timeout: SLOW }, () => {
    const error = refusal(() => create(TRIAL_REQUESTS.claude));
    expect(error.code).toBe('LAYOUT_FAILED');
    // Among whatever else is wrong with a view this tangled: two of its lines also run side by side.
    const problems = error.details?.problems as { kind: string; class: string; extent?: number }[];
    const dense = problems.find((p) => p.kind === 'dense-crossings');
    expect(dense).toMatchObject({ class: 'structural' });
    expect(dense!.extent).toBeGreaterThan(40);
    const recovery = error.details?.recovery as { action: string; boundary?: string; targets: string[]; note: string }[];
    expect(recovery[0]).toMatchObject({ action: 'move-inside', boundary: 'services' });
    expect(recovery[0]!.targets).toHaveLength(11);
    expect(recovery[0]!.note).toMatch(/kept, not removed/);
    expect(error.hint).toMatch(/same request gives the same layout/);
  });

  it('takes a view whose words crowd, says the words it could not clear, and keeps everything it was asked for', { timeout: SLOW }, () => {
    const { doc, receipt } = create(TRIAL_REQUESTS.codex);
    const quality = receipt.quality as { errors: number; warningProblems?: { kind: string; ids: string[] }[] };
    expect(quality.errors).toBe(0);
    expect(receipt.degraded).toBeUndefined();
    // Words moved along their own lines are the only words placed: nothing else sets them on a create.
    const placedWords = doc.edges.filter((e) => e.captionAt !== undefined).length;
    expect(placedWords).toBeLessThanOrEqual((receipt.captionsMoved as number | undefined) ?? 0);
    // Words still crowded are a warning the agent is told about, never a refusal. Since connectors keep
    // out of their own shape's words (#403), this view is laid out with two lines along one corridor
    // whose words no spot on either line clears: it is said, not moved. Moving words is held below.
    const crowded = (quality.warningProblems ?? []).filter((p) => p.kind.startsWith('label-'));
    const advice = (receipt.advisories as string[] | undefined) ?? [];
    for (const problem of crowded) expect(advice.some((a) => a.includes('could not be moved clear') && a.includes(`"${problem.ids[0]}"`)), problem.ids[0]).toBe(true);
    expectEverythingKept(TRIAL_REQUESTS.codex as RequestedRoom, doc);
  });

  // Not an agent's request: the smallest online-store view whose words needed moving on a create. A
  // quote asked for and sent back runs as a pair of lines whose words land side by side; one of them is
  // drawn further along its own line, so there is nothing left to repair and no place saved for it.
  it('draws crowded words clear when a view is created', { timeout: SLOW }, () => {
    const request = {
      title: 'Online store',
      nodes: [
        { id: 'gateway', type: 'gateway', label: 'API Gateway' },
        { id: 'pricing', type: 'service', label: 'Pricing' },
        { id: 'payments', type: 'service', label: 'Payments' },
        { id: 'catalog', type: 'service', label: 'Catalog' },
        { id: 'stock-events', type: 'queue', label: 'Stock Events' },
        { id: 'orders-db', type: 'database', label: 'Orders DB' },
      ],
      relationships: [
        { id: 'gateway-pricing', from: 'gateway', to: 'pricing', label: 'Asks for a quote' },
        { id: 'pricing-gateway', from: 'pricing', to: 'gateway', label: 'Sends the quote back' },
        { id: 'gateway-payments', from: 'gateway', to: 'payments', label: 'Charges card' },
        { id: 'catalog-stock-events', from: 'catalog', to: 'stock-events', label: 'Publishes stock levels' },
      ],
    };
    const { doc, receipt } = create(request);
    const quality = receipt.quality as { errors: number; warnings: number };
    expect(quality).toMatchObject({ errors: 0, warnings: 0 });
    expect(receipt.degraded).toBeUndefined();
    expect(receipt.captionsMoved).toBeUndefined();
    expect(doc.edges.filter((e) => e.captionAt !== undefined)).toEqual([]);
    const words = wordsPlan(doc.nodes, doc.edges, 'transient');
    expect(doc.edges.filter((e) => words.spotFor(e.id)).map((e) => e.id)).toEqual(['pricing-gateway']);
    expectEverythingKept(request as RequestedRoom, doc);
  });

  it('lays the same request out the same way every time', { timeout: SLOW }, () => {
    const geometry = (doc: DraftDocument) => {
      const out: unknown[] = [];
      walkGraphs(doc, (graph) => out.push(graph.nodes.map((n) => [n.id, n.x, n.y, n.width, n.height]), graph.edges.map((e) => [e.id, e.sourceAnchor, e.targetAnchor, e.captionAt])));
      return JSON.stringify(out);
    };
    const first = create(TRIAL_REQUESTS.opencode);
    expect(geometry(create(TRIAL_REQUESTS.opencode).doc)).toBe(geometry(first.doc));
    expectEverythingKept(TRIAL_REQUESTS.opencode as RequestedRoom, first.doc);
  });
});
