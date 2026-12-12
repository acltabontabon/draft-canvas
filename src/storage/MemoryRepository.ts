import {
  DocumentConflictError,
  reconcileMetadata,
  sharedMetadataOf,
  summarize,
  type DraftRepository,
  type SaveOptions,
  type SharedMetadata,
} from './DraftRepository';
import { cleanTitle } from '../document/sanitize';
import type { DraftDocument, DraftSummary, Project } from '../document/types';
import type { Receipt } from './transfer/plan';

/**
 * Non-durable fallback. Used when IndexedDB cannot be opened, and by tests.
 * The UI degrades honestly: the save indicator says "In memory only".
 */
export class MemoryRepository implements DraftRepository {
  readonly kind = 'memory' as const;
  readonly durable = false;

  private readonly documents = new Map<string, DraftDocument>();
  private readonly projects = new Map<string, Project>();

  async list(): Promise<DraftSummary[]> {
    return [...this.documents.values()]
      .map(summarize)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async peekBodies(ids: readonly string[]): Promise<Map<string, unknown>> {
    const out = new Map<string, unknown>();
    for (const id of ids) {
      const document = this.documents.get(id);
      if (document) out.set(id, structuredClone(document));
    }
    return out;
  }

  async load(id: string): Promise<DraftDocument | null> {
    const found = this.documents.get(id);
    if (found) this.seen.add(id);
    return found ? structuredClone(found) : null;
  }

  /** Ids this repository has read or written. Nothing else can write here, so the only conflict is a
   *  canvas deleted while an editor still held it — see `IndexedDbRepository.save`. */
  private readonly seen = new Set<string>();

  async has(id: string): Promise<boolean> {
    return this.documents.has(id);
  }

  private readonly receipts = new Map<string, Receipt>();

  async transferReceipts(keys: string[]): Promise<Map<string, Receipt>> {
    return new Map(keys.flatMap((key) => (this.receipts.has(key) ? [[key, structuredClone(this.receipts.get(key)!)] as const] : [])));
  }

  async saveTransferred(document: DraftDocument, receipt: Receipt): Promise<void> {
    const earlier = this.receipts.get(receipt.key);
    this.documents.set(document.metadata.id, structuredClone(document));
    this.receipts.set(receipt.key, { ...receipt, generation: earlier ? earlier.generation + 1 : 1 });
  }

  async recordTransferredHistory(key: string, history: NonNullable<Receipt['history']>): Promise<void> {
    const receipt = this.receipts.get(key);
    if (receipt) this.receipts.set(key, { ...receipt, history });
  }

  async save(document: DraftDocument, base?: SharedMetadata, options?: SaveOptions): Promise<SharedMetadata | void> {
    const stored = this.documents.get(document.metadata.id);
    if (base && !stored && this.seen.has(document.metadata.id) && !options?.overwrite) {
      throw new DocumentConflictError('deleted');
    }
    this.seen.add(document.metadata.id);
    const written = base && stored ? reconcileMetadata(document, base, stored.metadata) : document;
    this.documents.set(document.metadata.id, structuredClone(written));
    if (written !== document) return sharedMetadataOf(written.metadata);
  }

  async remove(id: string): Promise<void> {
    this.documents.delete(id);
  }

  async rename(id: string, title: string): Promise<void> {
    const found = this.documents.get(id);
    if (!found) return;
    found.metadata = { ...found.metadata, title: cleanTitle(title), updatedAt: Date.now() };
  }

  async listProjects(): Promise<Project[]> {
    return [...this.projects.values()];
  }

  async saveProject(project: Project): Promise<void> {
    this.projects.set(project.id, { ...project });
  }

  async deleteProject(id: string): Promise<void> {
    for (const document of this.documents.values()) {
      if (document.metadata.projectId === id) {
        const metadata = { ...document.metadata, updatedAt: Date.now() };
        delete metadata.projectId;
        document.metadata = metadata;
      }
    }
    this.projects.delete(id);
  }

  async moveDocumentToProject(id: string, projectId: string | undefined): Promise<void> {
    const found = this.documents.get(id);
    if (!found) return;
    const metadata = { ...found.metadata, updatedAt: Date.now() };
    if (projectId) metadata.projectId = projectId;
    else delete metadata.projectId;
    found.metadata = metadata;
  }

  async usage(): Promise<{ usage: number; quota: number } | null> {
    return null;
  }
}
