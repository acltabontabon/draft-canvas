/**
 * The owner's side of a session, without any transport: the authoritative file, the numbered commits
 * that changed it, and the rules every collaborator's patch is held to.
 *
 * Commits are numbered from the moment the session starts. Each is the diff of the owner's file
 * before and after — whether the change was the owner's own edit or a collaborator's patch — so
 * applying them in order to the snapshot a collaborator joined with reproduces the owner's file
 * exactly. A collaborator's patch is sanitized, applied, repaired, checked against the document's
 * limits and only then committed; whatever happens, the sender hears back, so its pending queue
 * never waits forever on a patch the owner dropped.
 *
 * The list of connected sources is the owner's alone: no patch changes it, shared or not.
 *
 * Source references (the evidence shapes and connectors cite, the file's list of connected
 * sources) are the owner's, and leave only when the owner chose so for this session
 * (`HostOptions.shareSources`). Otherwise they are no part of what is sent or taken: the copy a
 * collaborator joins with has none, no commit names one, and no patch can set or clear one. The
 * owner's file is the same file either way.
 *
 * A collaborator can still delete a shape, and what the shape cited goes with it. So that their
 * undo does not cost the owner the references, the owner's side holds, while the session lasts,
 * what an element cited when a collaborator's change took it out of the file, and gives it back
 * when that element returns from a collaborator: in the same commit, on the owner's file only. It
 * is held in memory, bounded, and gone when the session ends.
 *
 * Where references are shared, a collaborator sends them, and never as read: `source`, `via` and
 * `dirty` stay only on an entry the element already held unchanged (`provenanceAsHeld`). What is held
 * then is what lets their undo of their own deletion hand those entries back as they were.
 */
import { withoutSourceReferences } from '../document/sources';
import type { DraftDocument, DraftEdge, DraftNode, SourceEvidence } from '../document/types';
import type { Change } from './changes';
import { indexOf } from './fileIndex';
import { utf8Bytes } from './bytes';
import { diffFile } from './diff';
import { sameValue } from './equal';
import type { RejectReason, Role } from './protocol';
import { fileBytes, growthOf, idsUnique, MAX_SHARED_FILE_BYTES, withinLimits } from './limits';
import { applyChanges } from './apply';
import { applyPatch } from './replica';
import { repairReferences } from './repair';
import { sanitizeChanges } from './sanitize';

export interface Commit {
  seq: number;
  changes: Change[];
  /** The peer whose patch this was, or `HOST_ORIGIN` for the owner's own edit. */
  origin: string;
  clientSeq?: number;
}

export const HOST_ORIGIN = 'host';

/** Past this share of the cap, the running size is checked against a real measure (`HostCore.size`). */
const REMEASURE_ABOVE = 0.8;
const REMEASURE_MS = 1000;
/**
 * And when it has fallen this far below the last real measure, or below nothing: a count that is
 * too low is the one that lets a file past the cap, so one that drops is not taken on trust
 * however far from the cap it is. A real measure sets the mark again, so this is paid once per
 * genuine halving of the file, never per patch.
 */
const REMEASURE_BELOW = 0.5;

export interface PatchOutcome {
  /** Set when the patch changed the file: the commit to send to everyone, the sender included. */
  commit?: Commit;
  /** Set when it did not: the answer to send the sender alone. */
  ack?: { clientSeq: number; rejected?: RejectReason };
}

export interface HostOptions {
  /**
   * Whether this session's collaborators are sent the diagram's source references. Off unless the
   * owner said otherwise: a path in a repository, a symbol or a commit is not something a person
   * shares by sharing a drawing.
   */
  shareSources?: boolean;
  /** How much is held of what deleted elements cited (`KEPT_REFERENCES`). For a test to reach the bound. */
  keptReferences?: { count: number; bytes: number };
}

/**
 * What is held of the references of elements a collaborator's change removed: this many elements,
 * and this much of what they cited, the oldest let go first. A session's worth of deleting and
 * undoing, and nothing a collaborator can grow without end.
 */
export const KEPT_REFERENCES = { count: 2_000, bytes: 1024 * 1024 } as const;

/** What an element cited when it left, and enough of what it was to know it again. */
interface KeptReferences {
  /** A shape's type, or a connector's two ends: references are about one thing, not about an id. */
  about: string;
  evidence: SourceEvidence[];
  /** A connector's join of two of them, by a person: it comes back with them. */
  confirmed?: true;
  bytes: number;
}

const aboutNode = (node: Pick<DraftNode, 'type'>): string => node.type;
const aboutEdge = (edge: Pick<DraftEdge, 'source' | 'target'>): string => `${edge.source}\u0000${edge.target}`;

export interface PeerLedger {
  role: Role;
  /** The newest patch number from this peer already handled — a resent patch is answered, not reapplied. */
  lastClientSeq: number;
}

export class HostCore {
  private current: DraftDocument;
  private seqNo = 0;
  /**
   * The current file's size as written (`fileBytes`), kept up to date change by change (`growthOf`)
   * so checking a patch against `MAX_SHARED_FILE_BYTES` doesn't cost a whole-file serialisation each
   * time. Not trusted near the cap: there the real size is measured — at most once every
   * `REMEASURE_MS`, so a collaborator can't make the owner pay for one per patch — and whatever the
   * running count drifted by is gone again within that time.
   */
  private size: number;
  private measuredAt: number;
  /** What the last real measure found: the mark a falling count is held against (`REMEASURE_BELOW`). */
  private measured: number;
  private readonly now: () => number;
  /** Whether source references are part of what this session sends and takes. */
  private cited: boolean;
  /** By `node:id` or `edge:id`, oldest first: what elements a collaborator removed had cited. */
  private readonly kept = new Map<string, KeptReferences>();
  private keptBytes = 0;
  private readonly keptLimit: { count: number; bytes: number };

  constructor(file: DraftDocument, now: () => number = Date.now, options: HostOptions = {}) {
    this.current = file;
    this.now = now;
    this.cited = options.shareSources === true;
    this.keptLimit = options.keptReferences ?? KEPT_REFERENCES;
    this.size = this.measured = fileBytes(this.snapshot());
    this.measuredAt = now();
  }

  /** The shared file's size, measured: what is sent to someone joining, as it is written. */
  private measure(): void {
    this.size = this.measured = fileBytes(this.snapshot());
    this.measuredAt = this.now();
  }

  /** Whether a count has dropped far enough below the last real measure to be measured, not believed. */
  private fallen(size: number): boolean {
    return size < 0 || size < this.measured * REMEASURE_BELOW - 64 * 1024;
  }

  /** Whether collaborators are sent the diagram's source references. */
  get sharesSources(): boolean {
    return this.cited;
  }

  /**
   * The owner's choice, changed while the session runs. The owner's file is not touched either way.
   *
   * Turned on, every copy has to be given what it was never sent: the commit to broadcast, or
   * `null` when the diagram cites nothing. Turned off, nothing is sent and nothing is recalled:
   * what collaborators already hold they keep, and it is no longer kept up to date.
   */
  setShareSources(share: boolean): Commit | null {
    if (share === this.cited) return null;
    this.cited = share;
    // From here collaborators hold the references themselves, and bring them back themselves.
    this.forgetKept();
    if (!share) return null;
    const changes = diffFile(withoutSourceReferences(this.current), this.current);
    if (changes.length === 0) return null;
    this.measure();
    return this.record({ seq: this.seqNo + 1, changes, origin: HOST_ORIGIN });
  }

  /**
   * The owner's file. After `commitLocal` this can be a different object from the one handed in:
   * the same edit, as a load keeps it.
   */
  get file(): DraftDocument {
    return this.current;
  }

  get seq(): number {
    return this.seqNo;
  }

  /** How many removed elements' references are being held. */
  get keptReferences(): number {
    return this.kept.size;
  }

  /** Lets go of everything held for removed elements: the session is over, or references are shared now. */
  forgetKept(): void {
    this.kept.clear();
    this.keptBytes = 0;
  }

  /**
   * `after` with the references given back to every element `changes` brings in that a
   * collaborator's change had taken out: the same id, and still the same thing. For a shape that is
   * the same type, for a connector the same two ends: one that comes back renamed, moved or
   * restyled is still what the references were about, and gets them. A shape of another type, or a
   * connector between other ends, is something else under that id and gets nothing. What was held
   * for the id is let go either way.
   */
  private withKeptReferences(after: DraftDocument, changes: readonly Change[]): DraftDocument {
    if (this.kept.size === 0) return after;
    const back: Change[] = [];
    let index: ReturnType<typeof indexOf> | undefined;
    for (const change of changes) {
      if ((change.kind !== 'node' && change.kind !== 'edge') || change.value === null) continue;
      const key = `${change.kind}:${change.id}`;
      const held = this.kept.get(key);
      if (!held) continue;
      this.kept.delete(key);
      this.keptBytes -= held.bytes;
      index ??= indexOf(after);
      const now = change.kind === 'node' ? index.nodes.get(change.id)?.value : index.edges.get(change.id)?.value;
      if (!now || now.evidence !== undefined) continue;
      const about = change.kind === 'node' ? aboutNode(now as DraftNode) : aboutEdge(now as DraftEdge);
      if (about === held.about) back.push({ kind: 'fields', target: change.kind, id: change.id, set: { evidence: held.evidence, ...(held.confirmed ? { confirmed: true } : {}) } });
    }
    return back.length > 0 ? applyChanges(after, back) : after;
  }

  /**
   * What the element under this id cited when a collaborator's change removed it, while it is still
   * the same thing (`withKeptReferences`): where references are shared, the entries of theirs that
   * keep how they were read (`SanitizeOptions.held`).
   */
  private heldFor(kind: 'node' | 'edge', value: Pick<DraftNode, 'type'> | Pick<DraftEdge, 'source' | 'target'>): readonly SourceEvidence[] | undefined {
    const held = this.kept.get(`${kind}:${(value as { id?: string }).id}`);
    if (!held) return undefined;
    return held.about === (kind === 'node' ? aboutNode(value as DraftNode) : aboutEdge(value as DraftEdge)) ? held.evidence : undefined;
  }

  /** Lets go of what was held for every element `changes` brings back: it is in the file again. */
  private letGoReturned(changes: readonly Change[]): void {
    if (this.kept.size === 0) return;
    for (const change of changes) {
      if ((change.kind !== 'node' && change.kind !== 'edge') || change.value === null) continue;
      const key = `${change.kind}:${change.id}`;
      const held = this.kept.get(key);
      if (!held) continue;
      this.kept.delete(key);
      this.keptBytes -= held.bytes;
    }
  }

  /** Holds what every element cited that is in `before` and no longer in `after`, when `changes` removed anything. */
  private keepReferencesOf(before: DraftDocument, after: DraftDocument, changes: readonly Change[]): void {
    if (!changes.some((change) => (change.kind === 'node' || change.kind === 'edge') && change.value === null)) return;
    const was = indexOf(before);
    const now = indexOf(after);
    // Everything that left, with what was inside it: a removed shape takes its rooms along.
    for (const [id, { value }] of was.nodes) if (value.evidence?.length && !now.nodes.has(id)) this.hold(`node:${id}`, aboutNode(value), value.evidence);
    for (const [id, { value }] of was.edges) if (value.evidence?.length && !now.edges.has(id)) this.hold(`edge:${id}`, aboutEdge(value), value.evidence, value.confirmed);
  }

  private hold(key: string, about: string, evidence: SourceEvidence[], confirmed?: true): void {
    const earlier = this.kept.get(key);
    if (earlier) {
      this.kept.delete(key);
      this.keptBytes -= earlier.bytes;
    }
    const bytes = utf8Bytes(JSON.stringify(evidence));
    // Too much for one element to hold is not held at all, and costs nothing else its place.
    if (bytes > this.keptLimit.bytes || this.keptLimit.count < 1) return;
    this.kept.set(key, { about, evidence, ...(confirmed ? { confirmed } : {}), bytes });
    this.keptBytes += bytes;
    for (const [oldest, entry] of this.kept) {
      if (this.kept.size <= this.keptLimit.count && this.keptBytes <= this.keptLimit.bytes) break;
      this.kept.delete(oldest);
      this.keptBytes -= entry.bytes;
    }
  }

  /** The file as it is sent to someone joining: without its source references, unless they are shared. */
  snapshot(): DraftDocument {
    return this.cited ? this.current : withoutSourceReferences(this.current);
  }

  /**
   * The owner's file changed by the owner's own hand (or anything else on the owner's side: undo,
   * an agent, a reload of the same file). Returns the commit to broadcast, or `null` if nothing
   * shared changed — a camera move, a timestamp.
   */
  commitLocal(next: DraftDocument): Commit | null {
    const kept = this.asLoadKeeps(next);
    const changes = diffFile(this.current, kept, { sources: this.cited });
    this.size += growthOf(this.current, kept, changes, { sources: this.cited }).bytes;
    this.current = kept;
    if (this.fallen(this.size)) this.measure();
    // What the owner brings back, the owner brings back as it is: nothing held for it is laid over that.
    if (this.kept.size > 0) {
      for (const change of changes) {
        if ((change.kind !== 'node' && change.kind !== 'edge') || change.value === null) continue;
        const held = this.kept.get(`${change.kind}:${change.id}`);
        if (!held) continue;
        this.kept.delete(`${change.kind}:${change.id}`);
        this.keptBytes -= held.bytes;
      }
    }
    if (changes.length === 0) return null;
    return this.record({ seq: this.seqNo + 1, changes, origin: HOST_ORIGIN });
  }

  /**
   * `next` with what the owner's edit changed held to what a load keeps, or `next` itself when it
   * already is, which is nearly always.
   *
   * Every collaborator reads a commit through `sanitizeChanges`. An editor that writes something a
   * load would not keep (a flag turned off as `false`, a condition with a space after it) made
   * each of them read the owner's commit differently from the file the owner held: silently for a
   * dropped flag, and for a trimmed string by refusing the commit and asking for a fresh copy, edit
   * after edit. So the owner's own changes go through the same reading, and what comes out is both
   * what is sent and what `file` is, for the session to put on the owner's canvas (`HostSession`).
   */
  private asLoadKeeps(next: DraftDocument): DraftDocument {
    const raw = diffFile(this.current, next);
    if (raw.length === 0) return next;
    const read = sanitizeChanges(raw, this.current, { own: true });
    // Unreadable as a whole (it never should be): sent as it is, as it always was.
    if (!read.ok || sameValue(read.changes, raw)) return next;
    // Onto `next`, so its cameras and bookkeeping, which are not shared, stay the owner's.
    const fix = diffFile(next, applyChanges(this.current, read.changes));
    return fix.length === 0 ? next : applyChanges(next, fix);
  }

  /** `refused`: the session turned this patch down already (`HostSession`'s limits); it is answered so. */
  receivePatch(origin: string, ledger: PeerLedger, clientSeq: number, rawChanges: unknown, refused?: RejectReason): PatchOutcome {
    if (clientSeq <= ledger.lastClientSeq) return { ack: { clientSeq } };
    ledger.lastClientSeq = clientSeq;
    if (ledger.role !== 'editor') return { ack: { clientSeq, rejected: 'view-only' } };
    if (refused) return { ack: { clientSeq, rejected: refused } };

    // How a reference was read is kept only where the element held it so, here or when it left.
    const sanitized = sanitizeChanges(rawChanges, this.current, this.cited ? { held: (kind, value) => this.heldFor(kind, value) } : {});
    if (!sanitized.ok) return { ack: { clientSeq, rejected: 'malformed' } };
    // Which sources the diagram is connected to is the owner's to say, whether or not references are
    // shared: a collaborator may see the list, and may not rename, add to or shorten it.
    const theirs = sanitized.changes.some((change) => change.kind === 'sources') ? sanitized.changes.filter((change) => change.kind !== 'sources') : sanitized.changes;

    // Without the references shared, nothing a collaborator sends is about them (`ApplyOptions.sources`).
    const candidate = applyPatch(this.current, theirs, { sources: this.cited });
    if (candidate === this.current) return { ack: { clientSeq } };
    if (!withinLimits(candidate)) return { ack: { clientSeq, rejected: 'limits' } };
    // The last line of defence for the invariant everything else rests on: one id, one element.
    if (!idsUnique(candidate)) return { ack: { clientSeq, rejected: 'malformed' } };

    const changes = diffFile(this.current, candidate, { sources: this.cited });
    if (changes.length === 0) {
      this.current = candidate;
      return { ack: { clientSeq } };
    }
    // Every collaborator rebuilds this commit by applying `changes` to the same file (and holds the
    // result to repair). A patch whose result that doesn't reproduce — a flow left in a room another
    // of its moves emptied, sent on as a move from a room that is gone — would leave their copies
    // quietly unlike the owner's: refused instead. Compared in full, source references included,
    // whether or not they are shared: replayed from the owner's file, so a patch that had changed
    // one where they are not shared would differ here, and be refused.
    const replayed = applyChanges(this.current, changes, { sources: this.cited });
    if (repairReferences(replayed) !== replayed || diffFile(replayed, candidate).length > 0) return { ack: { clientSeq, rejected: 'malformed' } };
    // Weighed as it is shared: where references are not, what an element cites is no part of it.
    const growth = growthOf(this.current, candidate, changes, { sources: this.cited }).bytes;
    if (this.fallen(this.size + growth) || (this.size + growth > MAX_SHARED_FILE_BYTES * REMEASURE_ABOVE && this.now() - this.measuredAt >= REMEASURE_MS)) this.measure();
    if (growth > 0 && this.size + growth > MAX_SHARED_FILE_BYTES) return { ack: { clientSeq, rejected: 'limits' } };
    this.size += growth;
    if (this.cited) {
      // Held only to know a collaborator's entries again when what they removed comes back.
      const before = this.current;
      this.current = candidate;
      this.letGoReturned(changes);
      this.keepReferencesOf(before, this.current, changes);
    } else {
      // On the owner's file only, after the commit was worked out and checked: what comes back from a
      // collaborator gets back what it cited, and what a collaborator took out has what it cited held.
      // Neither is any part of `changes`, which is what every copy is sent.
      const before = this.current;
      this.current = this.withKeptReferences(candidate, changes);
      this.keepReferencesOf(before, this.current, changes);
    }
    return { commit: this.record({ seq: this.seqNo + 1, changes, origin, clientSeq }) };
  }

  /**
   * Nothing is kept for replaying: a collaborator coming back is always sent a fresh copy (`Resend`),
   * and the hundreds of commits a replay buffer held — a pasted diagram each, as like as not — were
   * memory no one read.
   */
  private record(commit: Commit): Commit {
    this.seqNo = commit.seq;
    return commit;
  }
}

export { idsUnique, withinLimits };
