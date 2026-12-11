/**
 * Runs a plain request (`requests.ts`) the way the app does for an agent and says what a person
 * would see wrong with the result, and whether the agent was told.
 *
 * One module for both checks: `tests/agent/plain-requests.test.ts` calls it under jsdom, with the
 * approximate text measurer every unit test uses, and `e2e/agent-proportion.spec.ts` loads it in the
 * page, where words are measured as they are drawn. A diagram's proportions come from its words'
 * real widths, so the second is the one that sees what people see.
 */

import { readingDirectionOf } from '../../../src/agent/arrange';
import { runJob } from '../../../src/agent/jobs';
import { legibilityOf } from '../../../src/agent/legibility';
import { disturbedBy, failingOf, updateMetrics, viewMetrics, type UpdateMetrics, type ViewMetrics } from '../../../src/agent/metrics';
import { measureContext } from '../../../src/agent/place';
import type { DraftDocument } from '../../../src/document/types';
import { deserializeDocument } from '../../../src/export/project';
import { REQUESTS, type PlainCase, type PlainCreate } from './requests';

export interface Judged {
  id: string;
  /** The measures that say something is wrong, by name; `refused` when the request was turned down. */
  failing: string[];
  /** Those of `failing` the receipt does not name: what the agent could not know to fix. */
  untold: string[];
  /** The measures themselves, and each shape's box, for a failure's message. */
  detail: Partial<ViewMetrics & UpdateMetrics> & { disturbed?: string[]; refused?: string; boxes?: string[] };
}

/** How a receipt names each measure: a proportion finding's kind, or an edit's warning. */
const FINDING_OF: Record<string, string> = {
  hiddenCaptions: 'hidden-caption',
  stackedNames: 'stacked-name',
  largeGlyphs: 'large-glyph',
  columnCards: 'column-card',
  deepFans: 'deep-fan',
  unlevel: 'unlevel',
  farAdded: 'far-added',
  longConnectors: 'long-connector',
  backward: 'backward',
  offPath: 'off-path',
  disturbed: 'disturbed',
};

const boxesOf = (doc: DraftDocument) => doc.nodes.map((node) => `${node.id} ${Math.round(node.width)}×${Math.round(node.height)} at ${Math.round(node.x)},${Math.round(node.y)}`);

function created(entry: PlainCreate): { doc: DraftDocument; receipt: Record<string, unknown> } {
  const result = runJob({ kind: 'compose', raw: { requestId: 'plain', ...entry.request }, diagramId: `d_${entry.id.slice(0, 3)}plain000` }, Number.POSITIVE_INFINITY);
  if (result.kind !== 'compose') throw new Error('expected a composed diagram');
  const parsed = deserializeDocument(result.composed.text);
  if (!parsed.ok) throw new Error(parsed.error);
  return { doc: parsed.document, receipt: result.composed.receipt };
}

export function judge(entry: PlainCase): Judged {
  try {
    if (entry.kind === 'create') {
      const { doc, receipt } = created(entry);
      const direction = (receipt.layout as { direction: 'right' | 'down' }).direction;
      const metrics = viewMetrics(doc, measureContext(), direction);
      const failing = failingOf(metrics);
      const legibility = (receipt.legibility ?? {}) as Record<string, unknown>;
      const untold = failing.filter((name) => !(Array.isArray(legibility[name]) && (legibility[name] as unknown[]).length));
      return { id: entry.id, failing, untold, detail: { ...metrics, boxes: boxesOf(doc) } };
    }
    const base = REQUESTS.find((other): other is PlainCreate => other.kind === 'create' && other.id === entry.base);
    if (!base) throw new Error(`no create case "${entry.base}"`);
    const before = created(base).doc;
    const result = runJob({ kind: 'update', file: before, path: [], ops: entry.ops, layout: undefined }, Number.POSITIVE_INFINITY);
    if (result.kind !== 'update') throw new Error('expected an update');
    const direction = readingDirectionOf(before);
    const change = updateMetrics(before, result.file, direction);
    // Of the view as a whole, only what the edit brought: what was wrong before it is the base's own.
    const ctx = measureContext();
    const was = viewMetrics(before, ctx, direction);
    const now = viewMetrics(result.file, ctx, direction);
    const brought = Object.fromEntries(
      (['largeGlyphs', 'columnCards', 'hiddenCaptions', 'stackedNames', 'deepFans'] as const).map((name) => [name, now[name].filter((id) => !was[name].includes(id))]),
    );
    const disturbed = disturbedBy(legibilityOf(before.nodes, before.edges), legibilityOf(result.file.nodes, result.file.edges), new Set(before.edges.map((edge) => edge.id)));
    const metrics = { ...brought, ...change, disturbed };
    const failing = failingOf(metrics);
    const said = new Set<string>([
      ...result.quality.warnings.map((issue) => String(issue.kind)),
      ...(result.proportion ?? []).map((finding) => String(finding.kind)),
    ]);
    const untold = failing.filter((name) => !said.has(FINDING_OF[name]!));
    return { id: entry.id, failing, untold, detail: { ...metrics, boxes: boxesOf(result.file) } };
  } catch (error) {
    const message = String((error as { message?: string }).message ?? error);
    return { id: entry.id, failing: ['refused'], untold: [], detail: { refused: message } };
  }
}
