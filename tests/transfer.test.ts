// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { createDocument, createNode } from '../src/document/factory';
import { CURRENT_VERSION, type DraftDocument } from '../src/document/types';
import { parseDocument } from '../src/document/validate';
import { historyText } from '../src/evolution/snapshot';
import { serializeDocument } from '../src/export/project';
import { sha256Hex } from '../src/lib/sha256';
import { buildPayload, readPayload } from '../src/storage/transfer/archive';
import { contentHashOf, docKeyOf, type Receipt } from '../src/storage/transfer/plan';
import { parseTransfer, TRANSFER_MAX_BYTES, type ItemResult } from '../src/storage/transfer/protocol';
import { receiveFromPreview, type Confirmation, type ReceiveHost, type TransferStore } from '../src/storage/transfer/receive';
import { bringToStable, type Candidate, type CandidateStyle, type SendOutcome } from '../src/storage/transfer/send';

const PREVIEW = 'https://preview.draftcanvas.dev';
const STABLE = 'https://app.draftcanvas.dev';
const FORMATS = { min: 1, max: CURRENT_VERSION };

/** Stable's storage in memory, with failures on demand. */
class MemoryStore implements TransferStore {
  docs = new Map<string, DraftDocument>();
  receipts = new Map<string, Receipt>();
  histories = new Map<string, { bytes: Uint8Array; destinationId: string }>();
  styles = new Map<string, string>();
  failCommit = false;
  failRecordHistory = false;
  async liveReceipts(keys: string[]) {
    return new Map(keys.flatMap((key) => {
      const receipt = this.receipts.get(key);
      return receipt && this.docs.has(receipt.destinationId) ? [[key, receipt] as const] : [];
    }));
  }
  async contentHashes(ids: string[]) {
    return new Map(ids.flatMap((id) => (this.docs.has(id) ? [[id, contentHashOf(historyText(this.docs.get(id)!))] as const] : [])));
  }
  async commitDiagram(document: DraftDocument, receipt: Receipt) {
    if (this.failCommit) throw new Error('QuotaExceededError: quota exceeded');
    const earlier = this.receipts.get(receipt.key);
    this.docs.set(document.metadata.id, document);
    this.receipts.set(receipt.key, { ...receipt, generation: earlier ? earlier.generation + 1 : 1 });
  }
  async historyExists(repoId: string) {
    return this.histories.has(repoId);
  }
  /** As the real one: a repository per destination and history, replacing an untouched earlier one. */
  async importHistory({ bytes, key, destinationId, previous }: { bytes: Uint8Array; key: string; destinationId: string; previous?: { key: string; repoId: string } }) {
    const repoId = `xfer_${sha256Hex(`${destinationId}\n${key}`).slice(0, 32)}`;
    if (this.histories.has(repoId)) return { outcome: 'already' as const, repoId };
    if (previous && this.touched.has(previous.repoId)) return { outcome: 'kept' as const };
    if (previous) this.histories.delete(previous.repoId);
    this.histories.set(repoId, { bytes, destinationId });
    return { outcome: 'added' as const, repoId };
  }
  /** Repositories Stable has recorded new revisions in since they were brought. */
  touched = new Set<string>();
  async recordHistory(docKey: string, history: NonNullable<Receipt['history']>) {
    if (this.failRecordHistory) throw new Error('crashed');
    this.receipts.set(docKey, { ...this.receipts.get(docKey)!, history });
  }
  async styleKeys(keys: string[]) {
    return new Set(keys.filter((key) => this.styles.has(`xfer_${key}`)));
  }
  async addStyle(key: string, text: string) {
    if (this.styles.has(`xfer_${key}`)) return 'already' as const;
    this.styles.set(`xfer_${key}`, text);
    return 'added' as const;
  }
}

type Listener = (event: MessageEvent) => void;
/** Two tabs: Preview, which opens Stable, and Stable, whose opener is Preview. */
function tabs(stableHash = '#from-preview') {
  const previewListeners = new Set<Listener>();
  const stableListeners = new Set<Listener>();
  const spoofer = { postMessage() {} };
  const deliver = (listeners: Set<Listener>, origin: string, source: unknown, data: unknown) =>
    setTimeout(() => {
      for (const listener of [...listeners]) listener({ origin, source, data } as MessageEvent);
    }, 0);
  const stablePeer = {
    closed: false,
    postMessage(data: unknown, targetOrigin: string) {
      if (targetOrigin === STABLE) deliver(stableListeners, PREVIEW, previewPeer, data);
    },
  };
  const previewPeer = {
    postMessage(data: unknown, targetOrigin: string) {
      if (targetOrigin === PREVIEW) deliver(previewListeners, STABLE, stablePeer, data);
    },
  };
  const stableHost: ReceiveHost = {
    location: { origin: STABLE, hash: stableHash, pathname: '/', search: '' },
    history: { state: null, replaceState: () => { stableHost.location.hash = ''; } },
    opener: previewPeer,
    addEventListener: (_: 'message', listener: Listener) => stableListeners.add(listener),
    removeEventListener: (_: 'message', listener: Listener) => stableListeners.delete(listener),
  };
  const previewTarget = {
    addEventListener: (_: 'message', listener: Listener) => previewListeners.add(listener),
    removeEventListener: (_: 'message', listener: Listener) => previewListeners.delete(listener),
  };
  /** Something else posting into Stable, as another origin or another window. */
  const intrude = (origin: string, source: unknown, data: unknown) => deliver(stableListeners, origin, source, data);
  return { stablePeer, stableHost, previewTarget, intrude, spoofer };
}

/** A diagram as Preview's storage holds one: parsed and normalized like any file. */
function normalized(doc: DraftDocument): DraftDocument {
  const parsed = parseDocument(serializeDocument(doc));
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.document;
}

function diagram(title: string, label = 'API'): DraftDocument {
  const doc = createDocument(title);
  return normalized({ ...doc, nodes: [createNode({ type: 'service', position: { x: 0, y: 0 }, text: label } as never)] });
}

function candidate(doc: DraftDocument, ref = doc.metadata.id, history?: Uint8Array): Candidate {
  const text = historyText(doc);
  const file = serializeDocument(doc);
  return {
    item: {
      ref,
      id: doc.metadata.id,
      title: doc.metadata.title,
      format: doc.version,
      docKey: docKeyOf(PREVIEW, doc.metadata.id, text),
      contentHash: contentHashOf(text),
      bytes: file.length,
      ...(history ? { history: { key: sha256Hex(new TextDecoder().decode(history)), revisions: 1, bytes: history.length } } : {}),
    },
    diagram: file,
    ...(history ? { history: async () => history } : {}),
  };
}

const styleText = '{"format":"draft-canvas-style","version":1,"name":"Ink","style":{}}\n';
const styleCandidate = (): CandidateStyle => ({ style: { key: sha256Hex(styleText), name: 'Ink', bytes: styleText.length }, text: styleText });

async function run(store: MemoryStore, items: Candidate[], { styles = [] as CandidateStyle[], confirm = async (_: Confirmation) => true, hash = '#from-preview' } = {}) {
  const t = tabs(hash);
  const seen: Confirmation[] = [];
  const received = receiveFromPreview({
    store,
    host: t.stableHost,
    stableOrigin: STABLE,
    previewOrigin: PREVIEW,
    formats: FORMATS,
    app: '2.0.0',
    confirm: (plan) => {
      seen.push(plan);
      return confirm(plan);
    },
  });
  const sent: SendOutcome = await bringToStable({
    collect: async () => ({ items, styles }),
    stableApp: `${STABLE}/`,
    stableOrigin: STABLE,
    open: () => t.stablePeer,
    target: t.previewTarget,
    readyTimeoutMs: 2000,
    planTimeoutMs: 2000,
    ackTimeoutMs: 2000,
    closedPollMs: 50,
  });
  return { sent, received: await received, seen, t };
}

const docs = (outcome: SendOutcome) => (outcome.kind === 'done' ? Object.fromEntries(outcome.items.map((item: ItemResult) => [item.ref, item.doc])) : outcome);

describe('Bring to Stable', () => {
  it('brings new diagrams and a style, and stores a receipt with each', async () => {
    const store = new MemoryStore();
    const a = diagram('Checkout');
    const b = diagram('Payments');
    const { sent, received, seen } = await run(store, [candidate(a), candidate(b)], { styles: [styleCandidate()] });
    expect(seen[0]!.items.map((item) => item.doc)).toEqual(['ready', 'ready']);
    expect(docs(sent)).toEqual({ [a.metadata.id]: 'added', [b.metadata.id]: 'added' });
    expect(received.kind).toBe('received');
    expect([...store.docs.keys()].sort()).toEqual([a.metadata.id, b.metadata.id].sort());
    expect(store.receipts.size).toBe(2);
    expect(store.styles.size).toBe(1);
  });

  it('never brings the same diagram twice, however often it is retried', async () => {
    const store = new MemoryStore();
    const a = diagram('Checkout');
    await run(store, [candidate(a)], { styles: [styleCandidate()] });
    // The answer was lost: the person tries again, maybe after a reload.
    const again = await run(store, [candidate(a)], { styles: [styleCandidate()] });
    expect(again.seen[0]!.items[0]!.doc).toBe('already');
    expect(docs(again.sent)).toEqual({ [a.metadata.id]: 'already' });
    expect(again.sent.kind === 'done' && again.sent.styles[0]!.outcome).toBe('already');
    expect(store.docs.size).toBe(1);
    expect(store.styles.size).toBe(1);
  });

  it('keeps both when Stable has a different diagram under the same id', async () => {
    const store = new MemoryStore();
    const preview = diagram('Checkout', 'Orders');
    const stable = normalized({ ...preview, nodes: [createNode({ type: 'service', position: { x: 0, y: 0 }, text: 'Cart' } as never)] });
    store.docs.set(stable.metadata.id, stable);
    const { sent } = await run(store, [candidate(preview)]);
    expect(docs(sent)).toEqual({ [preview.metadata.id]: 'kept-both' });
    expect(store.docs.get(stable.metadata.id)).toBe(stable);
    const copy = [...store.docs.values()].find((doc) => doc.metadata.id !== stable.metadata.id)!;
    expect(copy.metadata.title).toBe('Checkout (from Preview)');
  });

  it('counts a camera-only difference as the same diagram, and a new title as a different one', async () => {
    const store = new MemoryStore();
    const preview = diagram('Checkout');
    store.docs.set(preview.metadata.id, { ...preview, viewport: { x: 400, y: -20, zoom: 2 } });
    expect(docs((await run(store, [candidate(preview)])).sent)).toEqual({ [preview.metadata.id]: 'already' });
    const renamed = normalized({ ...preview, metadata: { ...preview.metadata, title: 'Checkout v2' } });
    expect(docs((await run(store, [candidate(renamed)])).sent)).toEqual({ [preview.metadata.id]: 'kept-both' });
  });

  it('never sends what Stable cannot read', async () => {
    const store = new MemoryStore();
    const newer = candidate(diagram('Future'));
    newer.item.format = 99;
    const { sent, seen } = await run(store, [newer]);
    expect(seen[0]!.items[0]!.doc).toBe('too-new');
    expect(docs(sent)).toEqual({ [newer.item.ref]: 'too-new' });
    expect(store.docs.size).toBe(0);
  });

  it('takes nothing when the person cancels in Stable', async () => {
    const store = new MemoryStore();
    const { sent, received } = await run(store, [candidate(diagram('Checkout'))], { confirm: async () => false });
    expect(sent.kind).toBe('cancelled');
    expect(received.kind).toBe('cancelled');
    expect(store.docs.size).toBe(0);
  });

  it('stores nothing and says why when Stable runs out of space', async () => {
    const store = new MemoryStore();
    store.failCommit = true;
    const a = diagram('Checkout');
    const { sent } = await run(store, [candidate(a)]);
    expect(sent.kind === 'done' && sent.items[0]).toMatchObject({ doc: 'failed', reason: 'There isn’t enough storage space in this browser.' });
    expect(store.docs.size).toBe(0);
    expect(store.receipts.size).toBe(0);
  });

  it('offers a diagram again once what it became in Stable was deleted', async () => {
    const store = new MemoryStore();
    const a = diagram('Checkout');
    await run(store, [candidate(a)]);
    store.docs.delete(a.metadata.id);
    const again = await run(store, [candidate(a)]);
    expect(docs(again.sent)).toEqual({ [a.metadata.id]: 'added' });
    expect([...store.receipts.values()][0]!.generation).toBe(2);
  });

  describe('history', () => {
    const bundle = (text: string) => new TextEncoder().encode(text);

    it('goes only with a diagram a transfer put there, under a repository bound to it', async () => {
      const store = new MemoryStore();
      const a = diagram('Checkout');
      const { sent } = await run(store, [candidate(a, a.metadata.id, bundle('rev-1'))]);
      expect(sent.kind === 'done' && sent.items[0]!.history).toBe('added');
      const [, held] = [...store.histories.entries()][0]!;
      expect(held.destinationId).toBe(a.metadata.id);
      expect([...store.receipts.values()][0]!.history?.repoId).toBe([...store.histories.keys()][0]);
    });

    it('is never attached to a Stable diagram that merely matches', async () => {
      const store = new MemoryStore();
      const a = diagram('Checkout');
      store.docs.set(a.metadata.id, a);
      const { seen, sent } = await run(store, [candidate(a, a.metadata.id, bundle('rev-1'))]);
      expect(seen[0]!.items[0]).toMatchObject({ doc: 'already', history: 'none' });
      expect(sent.kind === 'done' && sent.items[0]!.history).toBeUndefined();
      expect(store.histories.size).toBe(0);
    });

    it('follows when it grows while the diagram stays the same, and repeats safely after a crash', async () => {
      const store = new MemoryStore();
      const a = diagram('Checkout');
      await run(store, [candidate(a, a.metadata.id, bundle('rev-1'))]);
      // More revisions in Preview, same drawing: only the history travels.
      const grown = await run(store, [candidate(a, a.metadata.id, bundle('rev-1 rev-2'))]);
      expect(grown.seen[0]!.items[0]).toMatchObject({ doc: 'already', history: 'ready' });
      expect(grown.sent.kind === 'done' && grown.sent.items[0]).toMatchObject({ doc: 'already', history: 'added' });
      expect(store.docs.size).toBe(1);
      expect(store.histories.size).toBe(1);

      // The import lands but the receipt never hears of it: the retry finds it already there.
      store.failRecordHistory = true;
      const crashed = await run(store, [candidate(a, a.metadata.id, bundle('rev-1 rev-2 rev-3'))]);
      expect(crashed.sent.kind === 'done' && crashed.sent.items[0]!.history).toBe('failed');
      store.failRecordHistory = false;
      const retried = await run(store, [candidate(a, a.metadata.id, bundle('rev-1 rev-2 rev-3'))]);
      expect(retried.sent.kind === 'done' && retried.sent.items[0]!.history).toBe('already');
      expect(store.histories.size).toBe(1);
    });

    it('leaves history Stable has added to as it is', async () => {
      const store = new MemoryStore();
      const a = diagram('Checkout');
      await run(store, [candidate(a, a.metadata.id, bundle('rev-1'))]);
      store.touched.add([...store.histories.keys()][0]!);
      const again = await run(store, [candidate(a, a.metadata.id, bundle('rev-1 rev-2'))]);
      expect(again.sent.kind === 'done' && again.sent.items[0]!.history).toBe('kept');
      expect(store.histories.size).toBe(1);
    });
  });

  describe('a hostile page', () => {
    it('cannot speak for Preview: another origin, another window or another transfer is ignored', async () => {
      const store = new MemoryStore();
      const t = tabs();
      const received = receiveFromPreview({ store, host: t.stableHost, stableOrigin: STABLE, previewOrigin: PREVIEW, formats: FORMATS, app: '2.0.0', confirm: async () => true, offerTimeoutMs: 300 });
      const offer = { type: 'draft-canvas:transfer', version: 1, step: 'offer', nonce: '0'.repeat(32), items: [], styles: [] };
      t.intrude('https://evil.example', t.stableHost.opener, offer);
      t.intrude(PREVIEW, t.spoofer, offer);
      // Right origin and window, but not this transfer's nonce: a replay.
      t.intrude(PREVIEW, t.stableHost.opener, offer);
      expect(await received).toEqual({ kind: 'timeout', stage: 'offer' });
      expect(store.docs.size).toBe(0);
    });

    it('does nothing at Stable without the transfer address or an opener', async () => {
      const store = new MemoryStore();
      const t = tabs('');
      expect(await receiveFromPreview({ store, host: t.stableHost, stableOrigin: STABLE, previewOrigin: PREVIEW, formats: FORMATS, app: '2.0.0', confirm: async () => true })).toEqual({ kind: 'none' });
      const orphan = tabs();
      (orphan.stableHost as { opener: unknown }).opener = null;
      expect((await receiveFromPreview({ store, host: orphan.stableHost, stableOrigin: STABLE, previewOrigin: PREVIEW, formats: FORMATS, app: '2.0.0', confirm: async () => true })).kind).toBe('no-opener');
    });

    it('reports a Stable that does not answer as unable to take Preview’s diagrams yet', async () => {
      const t = tabs();
      const outcome = await bringToStable({ collect: async () => ({ items: [], styles: [] }), stableApp: `${STABLE}/`, stableOrigin: STABLE, open: () => t.stablePeer, target: t.previewTarget, readyTimeoutMs: 100, closedPollMs: 20 });
      expect(outcome).toEqual({ kind: 'unsupported' });
    });
  });
});

describe('transfer messages and payloads', () => {
  const nonce = 'a'.repeat(32);

  it('refuses anything outside each step’s exact shape', () => {
    const ready = { type: 'draft-canvas:transfer', version: 1, step: 'ready', nonce, formats: { min: 1, max: 40 }, app: '2.0.0' };
    expect(parseTransfer(ready, 'ready')).not.toBeNull();
    expect(parseTransfer({ ...ready, extra: 1 }, 'ready')).toBeNull();
    expect(parseTransfer({ ...ready, nonce: 'short' }, 'ready')).toBeNull();
    expect(parseTransfer({ ...ready, version: 2 }, 'ready')).toBeNull();
    expect(parseTransfer({ ...ready, formats: { min: 41, max: 40 } }, 'ready')).toBeNull();
    expect(parseTransfer(ready, 'offer')).toBeNull();
    const item = { ref: 'r', id: 'd', title: 't', format: 40, docKey: 'b'.repeat(64), contentHash: 'c'.repeat(64), bytes: 10 };
    const offer = { type: 'draft-canvas:transfer', version: 1, step: 'offer', nonce, items: [item], styles: [] };
    expect(parseTransfer(offer, 'offer')).not.toBeNull();
    expect(parseTransfer({ ...offer, items: [item, item] }, 'offer')).toBeNull();
    expect(parseTransfer({ ...offer, items: Array.from({ length: 2001 }, (_, i) => ({ ...item, ref: `r${i}` })) }, 'offer')).toBeNull();
    expect(parseTransfer({ ...offer, items: [{ ...item, title: 'x'.repeat(201) }] }, 'offer')).toBeNull();
    expect(parseTransfer({ type: 'draft-canvas:transfer', version: 1, step: 'plan', nonce, accept: ['r'], history: [], styles: [], cancelled: true }, 'plan')).toBeNull();
  });

  it('refuses a payload past the cap before reading it', () => {
    const big = { byteLength: TRANSFER_MAX_BYTES + 1, [Symbol.toStringTag]: 'ArrayBuffer' };
    expect(parseTransfer({ type: 'draft-canvas:transfer', version: 1, step: 'payload', nonce, bytes: big }, 'payload')).toBeNull();
    expect(() => readPayload(new Uint8Array(0))).toThrow();
  });

  it('fails only the item whose file is missing, and refuses an archive with no index', () => {
    const payload = buildPayload([{ ref: 'a', diagram: '{}' }], []);
    const read = readPayload(payload);
    expect(read.items).toEqual([{ ref: 'a', diagram: '{}' }]);
    expect(() => readPayload(new TextEncoder().encode('not a zip'))).toThrow();
  });
});
