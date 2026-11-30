/**
 * Bring to Stable against this device's real storage: the Library, histories and styles.
 *
 * `storage/transfer/` decides and talks; this reads what Preview offers and stores what Stable
 * takes, through the same paths everything else uses: the repository (a diagram and its receipt
 * together), the history backend (`evolution/bridge.ts`) and the style profiles.
 */
import { readStyleFile, serializeStyleFile } from '../document/styleFile';
import { historyText } from '../evolution/snapshot';
import { serializeDocument } from '../export/project';
import { MAX_PROFILES, readProfiles, writeProfile } from '../storage/styleProfiles';
import type { DraftRepository } from '../storage';
import { contentHashOf, docKeyOf, styleKeyOf } from '../storage/transfer/plan';
import type { TransferStore } from '../storage/transfer/receive';
import type { Candidate, CandidateStyle } from '../storage/transfer/send';
import { historyExists, historyForTransfer, importTransferredHistory } from './evolution/bridge';
import { useStyleStore } from './styleStore';

/** A style brought from Preview is kept under an id made from its content, so it is added once. */
const styleIdOf = (key: string) => `p_x${key.slice(0, 36)}`;

export function stableTransferStore(repository: DraftRepository): TransferStore {
  const unsupported = () => new Error('This browser’s storage can’t take diagrams from Preview.');
  return {
    async liveReceipts(keys) {
      const stored = (await repository.transferReceipts?.(keys)) ?? new Map();
      const live = new Map();
      for (const [key, receipt] of stored) if (await repository.has(receipt.destinationId)) live.set(key, receipt);
      return live;
    },
    async contentHashes(ids) {
      const hashes = new Map<string, string>();
      for (const id of new Set(ids)) {
        if (!(await repository.has(id))) continue;
        const document = await repository.load(id).catch(() => null);
        // A diagram here that cannot be read still holds the id: anything arriving under it is kept beside it.
        hashes.set(id, document ? contentHashOf(historyText(document)) : '');
      }
      return hashes;
    },
    async commitDiagram(document, receipt) {
      if (!repository.saveTransferred) throw unsupported();
      await repository.saveTransferred(document, receipt);
    },
    historyExists,
    importHistory: importTransferredHistory,
    async recordHistory(key, history) {
      if (!repository.recordTransferredHistory) throw unsupported();
      await repository.recordTransferredHistory(key, history);
    },
    async styleKeys(keys) {
      const ids = new Set((await readProfiles()).map((profile) => profile.id));
      return new Set(keys.filter((key) => ids.has(styleIdOf(key))));
    },
    async addStyle(key, text) {
      const read = readStyleFile(text);
      if (!read.ok) throw new Error(read.error);
      const profiles = await readProfiles();
      const id = styleIdOf(key);
      if (profiles.some((profile) => profile.id === id)) return 'already';
      if (profiles.length >= MAX_PROFILES) throw new Error('Your styles are full.');
      // Never under a name already in use here: the person's own style keeps its name.
      const name = profiles.some((profile) => profile.name === read.name) ? `${read.name} (from Preview)` : read.name;
      const profile = { id, name, style: read.style, updatedAt: Date.now() };
      await writeProfile(profile);
      useStyleStore.setState((state) => (state.loaded && !state.profiles.some((p) => p.id === id) ? { profiles: [...state.profiles, profile] } : {}));
      return 'added';
    },
  };
}

/**
 * Preview's side: the person's chosen diagrams as candidates, with their histories when asked for
 * (read as bundles only once Stable confirms) and their own styles when asked for.
 */
export async function previewCandidates(
  repository: DraftRepository,
  ids: string[],
  options: { origin: string; history: boolean; styles: boolean },
): Promise<{ items: Candidate[]; styles: CandidateStyle[]; unreadable: number }> {
  const items: Candidate[] = [];
  let unreadable = 0;
  for (const id of ids) {
    const document = await repository.load(id).catch(() => null);
    if (!document) {
      unreadable += 1;
      continue;
    }
    const text = historyText(document);
    const diagram = serializeDocument(document);
    const history = options.history ? await historyForTransfer(id).catch(() => null) : null;
    items.push({
      item: {
        ref: id,
        id,
        title: document.metadata.title.slice(0, 200),
        format: document.version,
        docKey: docKeyOf(options.origin, id, text),
        contentHash: contentHashOf(text),
        bytes: diagram.length,
        ...(history ? { history: { key: history.key, revisions: 0, bytes: 0 } } : {}),
      },
      diagram,
      ...(history ? { history: history.bytes } : {}),
    });
  }
  const styles: CandidateStyle[] = options.styles
    ? (await readProfiles()).map((profile) => {
        const text = serializeStyleFile(profile.name, profile.style);
        return { style: { key: styleKeyOf(text), name: profile.name.slice(0, 100), bytes: text.length }, text };
      })
    : [];
  return { items, styles, unreadable };
}
