/**
 * Diagram previews for tiles, shared by both hosts: kept in the library cache for the look they
 * were drawn in, drawn on the library worker when there is none, handed to the page as object URLs
 * of the SVG (shown as `<img>`, never inserted as markup).
 *
 * Asked for only by tiles on screen (`ui/Library/DiagramPreview.tsx`). Requests that arrive
 * together are fetched together, a few at a time, and drawn at the worker's preview priority, after
 * any search and before any reading. A diagram that could not be drawn is not asked for again
 * until it changes: its tile keeps its silhouette.
 */

import type { LibraryClient } from '../library/client';
import { PREVIEW_VERSION, type PreviewLook } from '../library/preview';
import type { PreviewImage } from '../library/types';
import { putPreview, readPreview } from './libraryStore';

/** Diagrams fetched for drawing at once. */
const FETCH_BATCH = 8;
/** Object URLs held for tiles; the least recently asked for is revoked first. */
const URLS_HELD = 400;

export type { PreviewImage };

/** Where a host gets diagrams to draw: stored rows in a browser, file text from the desktop shell. */
export type PreviewInputs = (ids: string[]) => Promise<Map<string, unknown>>;

export class Previews {
  private readonly client: LibraryClient;
  private readonly inputs: PreviewInputs;
  private readonly urls = new Map<string, { key: string; image: PreviewImage }>();
  /** Keys that could not be drawn: not asked for again until the diagram or the look changes. */
  private readonly failed = new Set<string>();
  private readonly waiting = new Map<string, { key: string; look: PreviewLook; resolvers: ((image: PreviewImage | null) => void)[] }>();
  /** The key last asked for each id: a drawing that arrives for an older one is not shown. */
  private readonly wanted = new Map<string, string>();
  private flushing = false;

  constructor(client: LibraryClient, inputs: PreviewInputs) {
    this.client = client;
    this.inputs = inputs;
  }

  /** The cache key of one diagram's preview: its revision and how it is drawn here. */
  static keyOf(revision: string, lookKey: string): string {
    return `${PREVIEW_VERSION}|${lookKey}|${revision}`;
  }

  /** The diagram's preview, or `null` when it has none (a silhouette is shown). */
  async get(entryId: string, revision: string, look: PreviewLook, lookKey: string): Promise<PreviewImage | null> {
    // The whole drawing (Quick Look) is kept apart from a tile's framed one.
    const id = look.whole ? `${entryId}#whole` : entryId;
    const key = Previews.keyOf(revision, look.whole ? `${lookKey}.whole` : lookKey);
    this.wanted.set(id, key);
    const held = this.urls.get(id);
    if (held?.key === key) {
      // Most recently asked for last.
      this.urls.delete(id);
      this.urls.set(id, held);
      return held.image;
    }
    if (this.failed.has(key) || !this.client.renders) return null;
    const kept = await readPreview(id, key);
    if (kept !== null) return this.keep(id, key, kept.svg, kept.background);
    return new Promise((resolve) => {
      const wait = this.waiting.get(id);
      if (wait && wait.key === key) wait.resolvers.push(resolve);
      else {
        wait?.resolvers.forEach((other) => other(null));
        this.waiting.set(id, { key, look, resolvers: [resolve] });
      }
      void this.flush();
    });
  }

  /**
   * Holds a drawing that arrived, read from the cache or drawn, unless it came late: one already
   * held for its key is shown as it is, and one for a key no longer wanted is dropped. Holding it
   * would revoke the URL a tile is showing and put an older drawing in its place.
   */
  private keep(id: string, key: string, svg: string, background: string | undefined): PreviewImage | null {
    const held = this.urls.get(id);
    if (held?.key === key) return held.image;
    if (this.wanted.get(id) !== key) return null;
    this.wanted.delete(id);
    return this.hold(id, key, svg, background);
  }

  private hold(id: string, key: string, svg: string, background: string | undefined): PreviewImage {
    const previous = this.urls.get(id);
    if (previous) URL.revokeObjectURL(previous.image.url);
    this.urls.delete(id);
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    const image = { url, background };
    this.urls.set(id, { key, image });
    while (this.urls.size > URLS_HELD) {
      const [oldest, entry] = this.urls.entries().next().value!;
      URL.revokeObjectURL(entry.image.url);
      this.urls.delete(oldest);
    }
    return image;
  }

  private async flush(): Promise<void> {
    if (this.flushing) return;
    this.flushing = true;
    try {
      // Let the tiles of one scroll ask together.
      await new Promise((resolve) => setTimeout(resolve, 0));
      while (this.waiting.size > 0) {
        const batch = [...this.waiting.entries()].slice(0, FETCH_BATCH);
        for (const [id] of batch) this.waiting.delete(id);
        const entryOf = (id: string) => id.replace(/#whole$/, '');
        const inputs = await this.inputs([...new Set(batch.map(([id]) => entryOf(id)))]).catch(() => new Map<string, unknown>());
        await Promise.all(
          batch.map(async ([id, wait]) => {
            const settle = (image: PreviewImage | null) => wait.resolvers.forEach((resolve) => resolve(image));
            if (!inputs.has(entryOf(id))) return settle(null);
            const reply = await this.client.render(id, inputs.get(entryOf(id)), wait.look);
            if ('failed' in reply) {
              if (reply.failed !== 'unsupported') this.failed.add(wait.key);
              return settle(null);
            }
            void putPreview(id, wait.key, reply.svg, reply.background);
            settle(this.keep(id, wait.key, reply.svg, reply.background));
          }),
        );
      }
    } finally {
      this.flushing = false;
    }
  }

  /** Lets every URL go: the library is closing. */
  close(): void {
    for (const { image } of this.urls.values()) URL.revokeObjectURL(image.url);
    this.urls.clear();
    this.wanted.clear();
    for (const wait of this.waiting.values()) wait.resolvers.forEach((resolve) => resolve(null));
    this.waiting.clear();
  }
}
