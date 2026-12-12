/**
 * What Stable will do with each thing Preview offers: decided before anything is sent, shown to
 * the person, and decided again on what actually arrives.
 *
 * Three questions are kept apart:
 *   - identity: the same diagram is the same `metadata.id`;
 *   - content: the same drawing is the same `historyText` (cameras and `updatedAt` aside, since
 *     those say where someone looked and when, not what is drawn);
 *   - provenance: what an earlier transfer brought, from its receipt.
 * Only a receipt that still points at something in Stable counts. A diagram deleted there since is
 * offered again, as is history whose repository is gone.
 *
 * Pure: everything it reads comes in as arguments (`tests/transfer-plan.test.ts`).
 */
import { sha256Hex } from '../../lib/sha256';
import type { Formats, OfferItem, OfferStyle } from './protocol';

export type DocPlan = 'ready' | 'already' | 'keep-both' | 'too-new';
export type HistoryPlan = 'ready' | 'already' | 'none';
export type StylePlan = 'ready' | 'already';

export interface ItemPlan {
  ref: string;
  title: string;
  doc: DocPlan;
  /** Only when the person chose to bring history and this diagram has one. */
  history: HistoryPlan;
}

/** What a receipt in Stable says an earlier transfer brought, and whether it is still there. */
export interface Receipt {
  /** `docKey` of what was brought. */
  key: string;
  /** Raised each time the item is brought again after what it brought was deleted. */
  generation: number;
  /** The Stable diagram it became. */
  destinationId: string;
  at: number;
  history?: { key: string; repoId: string; at: number };
}

export interface PlanInput {
  items: OfferItem[];
  styles: OfferStyle[];
  formats: Formats;
  withHistory: boolean;
  /** Receipts for these items' keys, already checked for liveness. */
  receipts: Map<string, Receipt>;
  /** For each offered id that Stable also holds: the content hash of Stable's copy. */
  existing: Map<string, string>;
  /** Style keys already brought and still present. */
  styleKeys: Set<string>;
  /** Whether a receipt's history repository still exists. */
  historyExists: (repoId: string) => boolean;
}

export function planTransfer(input: PlanInput): { items: ItemPlan[]; styles: { key: string; name: string; plan: StylePlan }[] } {
  const items = input.items.map((item): ItemPlan => {
    const receipt = input.receipts.get(item.docKey);
    let doc: DocPlan;
    if (item.format < input.formats.min || item.format > input.formats.max) doc = 'too-new';
    else if (receipt) doc = 'already';
    else if (input.existing.has(item.id)) doc = input.existing.get(item.id) === item.contentHash ? 'already' : 'keep-both';
    else doc = 'ready';

    let history: HistoryPlan = 'none';
    if (input.withHistory && item.history && doc !== 'too-new') {
      // History goes only where a transfer put the diagram: never onto a Stable diagram that merely
      // shares the id (so not with an identical one found by content alone).
      const brought = receipt?.history;
      if (brought && brought.key === item.history.key && input.historyExists(brought.repoId)) history = 'already';
      else if (doc === 'already' && !receipt) history = 'none';
      else history = 'ready';
    }
    return { ref: item.ref, title: item.title, doc, history };
  });
  const styles = input.styles.map((style) => ({ key: style.key, name: style.name, plan: input.styleKeys.has(style.key) ? ('already' as const) : ('ready' as const) }));
  return { items, styles };
}

/** What goes over the wire: every diagram not already there and within Stable's formats, and history where planned. */
export function accepted(plan: ReturnType<typeof planTransfer>) {
  return {
    accept: plan.items.filter((item) => item.doc === 'ready' || item.doc === 'keep-both' || (item.doc === 'already' && item.history === 'ready')).map((item) => item.ref),
    history: plan.items.filter((item) => item.history === 'ready').map((item) => item.ref),
    styles: plan.styles.filter((style) => style.plan === 'ready').map((style) => style.key),
  };
}

/** `sha256(content)`: a diagram's drawing, cameras and `updatedAt` aside (`historyText`). */
export const contentHashOf = (historyText: string): string => sha256Hex(historyText);

/** `sha256(origin, id, content)`: one diagram as it is in one Preview, for receipts. */
export const docKeyOf = (origin: string, id: string, historyText: string): string => sha256Hex(`${origin}\n${id}\n${historyText}`);

/** A history's identity: its branches and where each points, in a fixed order. */
export const historyKeyOf = (refs: { ref: string; oid: string }[]): string =>
  sha256Hex(
    [...refs]
      .sort((a, b) => (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0))
      .map((entry) => `${entry.ref} ${entry.oid}`)
      .join('\n'),
  );

/** A style's identity: its file's text. */
export const styleKeyOf = (text: string): string => sha256Hex(text);
