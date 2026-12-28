import { useUiStore } from '../store/uiStore';
import { deviceStyle } from '../store/styleStore';
import { isSharedEditing, useCollabStore } from '../store/collabStore';
import { attachHistory, noteExternalChange, rebindHistoryCopy } from '../store/evolution/bridge';
import type { CopyKey } from '../evolution/identity';
import { createDocument } from '../document/factory';
import { DEFAULT_TITLE } from '../document/sanitize';
import type { DraftDocument } from '../document/types';
import { deserializeDocument, fileNameFor, serializeDocument } from '../export/project';
import type { AgentEditorReply, AgentEditorRequest } from '../host/agentBridge';
import type { CommandMessage, LoadMessage, ToHostMessage } from '../host/embeddedHost';
import type { AgentHost } from './agent';
import { agentActivity } from './agentActivity';
import { dispatchCollabLanEvent, lanRelayOf } from './collabLan';
import type { LanRelay } from '../collab/lan';
import { confirmWrite, takeWrite, type AgentWrite } from './agentWrites';
import { DocsPublisher } from './docs';
import type { DocsSettings } from '../export/docs/marker';
import { picturesOf } from '../export/docs/names';
import { logDiagnostic } from '../lib/diagnostics';
import { claimDocument, moveDiagramSources, removeDiagramSources } from '../sources/storage';
import { sourceKeyOf, type OpenSourceDocument } from './sources';
import { isRecord } from '../lib/isRecord';
import { typingInField } from '../lib/recentTyping';
import { exampleCanvas } from '../gallery/example';
import {
  DesktopError,
  type AgentClient,
  type AgentClientSetup,
  type AgentSkillSetup,
  type AgentSkillTarget,
  type AgentPatch,
  type Proposal,
  type ProposalAction,
  type DesktopApi,
  type DocsPublished,
  type DocsStatus,
  type MarkdownFile,
  type MarkdownSaveResult,
  type DocState,
  type Handle,
  type HostEvent,
  type OpenedDoc,
  type ProjectFile,
  type ProjectInfo,
  type ProjectScan,
  type SourceLiving,
  type MovedFile,
  type InstallEvidence,
  type OriginalsSummary,
  type RecoveryEntry,
  type RenamedFile,
  type SavedAs,
  type SourceEditor,
  type StartLocation,
  type UpdateSnapshot,
} from './api';
import type { HostLink } from './channel';
import type { DesktopDoc, DesktopStore, ProjectState } from './store';

/** What the controller needs from the app around it, kept out of here so this stays free of React. */
export interface DesktopUi {
  openAbout(): void;
  openShortcuts(): void;
  openSettings(): void;
  notify(message: string, action?: { label: string; run: () => void }): void;
  /** "Rename file…"/"Rename draft" from the menu: what it offers depends on whether the open document
   * has a file yet, which only the app layer (holding `DesktopState.doc`) can tell. */
  openRename(): void;
  /** "Move to Project…" from the menu, for the open file. */
  openMove(): void;
  /** Undo, Redo and Select All from the native Edit menu: see `dispatchEditCommand`. */
  editCommand(command: 'undo' | 'redo' | 'select-all'): void;
  /** What acts on the open diagram, from the menu bar (it used to sit behind the toolbar's ⋯). */
  canvasCommand(command: CanvasMenuCommand): void;
}

export type CanvasMenuCommand = 'canvas-settings' | 'find-replace' | 'commands' | 'arrange';

interface Clock {
  setTimeout(run: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  now(): number;
}

export interface ControllerDeps {
  api: DesktopApi;
  link: HostLink;
  store: DesktopStore;
  ui: DesktopUi;
  clock?: Clock;
}

/** The working copy a session is, for history (ADR-2): a saved file by path, anything else by its recovery entry. */
function historyKeyOf(session: Session): CopyKey | null {
  if (session.kind === 'file') return { kind: 'file', path: session.displayPath };
  if (session.kind === 'quick' || session.kind === 'pending') return { kind: 'draft', recoveryId: session.id };
  return null;
}

/** A session as connected sources know it: `null` when nothing is open. */
function sourceDocumentOf(session: Session): OpenSourceDocument | null {
  const copy = historyKeyOf(session);
  if (!copy || session.kind === 'none' || session.kind === 'guest') return null;
  return { key: sourceKeyOf(copy), doc: session.kind === 'file' ? { handle: session.handle } : { draft: session.id } };
}

/** The id a diagram's text carries, read from the text; `null` when there is none to read. */
function idInside(text: string): string | null {
  try {
    const id = (JSON.parse(text) as { metadata?: { id?: unknown } } | null)?.metadata?.id;
    return typeof id === 'string' ? id : null;
  } catch {
    return null;
  }
}

type Session =
  | { kind: 'none' }
  /** A Quick Draft has no file: its working copy is a recovery entry, and `id` is that entry's. */
  | { kind: 'quick'; id: string }
  /**
   * A canvas made from a project or folder ("New canvas here"): open at once, with nowhere on disk yet.
   * `project`/`relPath` are the folder it remembers as its destination, offered to the first Save dialog
   * — never written to until the person actually saves. `id` is its recovery entry's, exactly like a
   * Quick Draft's, since until it is saved that is exactly what it is.
   */
  | { kind: 'pending'; id: string; project: Handle; relPath: string }
  | { kind: 'file'; handle: Handle; name: string; displayPath: string; stamp: string; readOnly: boolean; recoveryId: string }
  /**
   * Someone else's diagram, joined live: the owner's file is the one that is saved. It is no file of
   * this app's, so nothing the canvas does reaches the shell — no working copy, no recovery entry, no
   * history, never dirty, never saved — and it is never restored on the next launch. Keeping it is an
   * explicit "Keep a copy", which makes a Quick Draft (`newQuickDraft`).
   */
  | { kind: 'guest' };

/** The app was last heard from this long ago is when a snapshot is taken: quiet for `SNAPSHOT_QUIET_MS`, or `SNAPSHOT_MAX_MS` into a steady stream of edits. */
const SNAPSHOT_QUIET_MS = 1500;
const SNAPSHOT_MAX_MS = 5000;
/** A recovery copy that couldn't be written is tried again this often, edit or no edit, while it is owed. */
const SNAPSHOT_RETRY_MS = 10_000;
/** The app answers a flush as soon as its pending edits are posted; a webview that never answers mustn't hold a save or a quit. */
const FLUSH_TIMEOUT_MS = 1000;
/** How long an agent's question to the editor, or an open it asked for, may take. */
const EDITOR_ANSWER_MS = 10_000;
/** Home looks at closed diagrams' sources no more often than this, unless the shell says a folder changed. */
const CLOSED_LOOK_GAP_MS = 60_000;
const QUICK_DRAFT_TITLE = 'Quick Draft';

const realClock: Clock = {
  setTimeout: (run, ms) => globalThis.setTimeout(run, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as number),
  now: () => Date.now(),
};

const encoder = new TextEncoder();

/** `~/docs/Payments.draftcanvas` → `Payments`, whichever separator the platform shows. */
function fileStem(displayPath: string): string {
  return displayPath.slice(Math.max(displayPath.lastIndexOf('/'), displayPath.lastIndexOf('\\')) + 1).replace(/\.draftcanvas$/i, '');
}

/** A room's text without its camera — the document's own `viewport` and, recursively, each room's. */
function withoutCameras(room: unknown): unknown {
  if (!isRecord(room)) return room;
  const { viewport: _camera, ...content } = room;
  if (Array.isArray(content.nodes)) {
    content.nodes = content.nodes.map((node: unknown) =>
      isRecord(node) && isRecord(node.inside) ? { ...node, inside: withoutCameras(node.inside) } : node,
    );
  }
  return content;
}

const contentCache = new Map<string, string>();

/**
 * What of a file's text counts as its content: everything but where the camera was. Panning and
 * zooming are not edits — the app posts nothing for them — but the camera rides along with the
 * next real edit, so an edit that is then undone would leave the file "changed" by nothing but the
 * scroll position, and ⌘S would rewrite it (and its stamp) for that. The desktop keeps no camera
 * per file: a reopened file shows the camera its last content save happened to carry, and the
 * recovery snapshot, written only while there is a real change, keeps the current one.
 *
 * Cached by text, since `dirty` is read on every publish and the texts are the same two strings
 * until the next edit or save. Least recently used goes first: evicting in insertion order dropped
 * the saved text every few edits, so a whole-document parse of it came back with every third keystroke.
 */
function contentOf(text: string): string {
  const cached = contentCache.get(text);
  if (cached !== undefined) {
    contentCache.delete(text);
    contentCache.set(text, cached);
    return cached;
  }
  let content = text;
  try {
    content = JSON.stringify(withoutCameras(JSON.parse(text)));
  } catch {
    // Not a diagram the app wrote: compared as it is.
  }
  if (contentCache.size >= 4) contentCache.delete(contentCache.keys().next().value!);
  contentCache.set(text, content);
  return content;
}

/** Field by field: a `DesktopDoc` is flat. */
function sameDoc(a: DesktopDoc, b: DesktopDoc): boolean {
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every((key) => left[key] === right[key]);
}

function uuid(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  // `randomUUID` exists only in secure contexts; the shell's id check wants the same shape either way.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * A document's title, from its text, without parsing a whole diagram every few seconds: the
 * serializer writes `metadata` right after the format marker, so the title is always within the
 * first few hundred bytes. A draft is listed on Home under this, so two of them aren't both just
 * "Quick Draft".
 */
export function titleOf(text: string): string | null {
  const match = /"metadata":\s*\{\s*"id":\s*"(?:[^"\\]|\\.)*",\s*"title":\s*("(?:[^"\\]|\\.)*")/.exec(text.slice(0, 4096));
  if (!match) return null;
  try {
    const title = (JSON.parse(match[1]!) as string).trim();
    return title || null;
  } catch {
    return null;
  }
}

/**
 * A project listing as the page can rely on it, whatever the shell actually sent. Everything that
 * browses a project reads these arrays directly, so a field that arrives missing or misnamed was a
 * crash of the whole app rather than one odd folder: Rust once sent `truncated_dirs`, and the first
 * look inside a project's folders threw on `undefined.includes`. Entries that aren't a diagram's
 * listing are dropped rather than trusted.
 */
/** How long a project's listing stands before coming into view lists it again (`visitProject`). */
const VISIT_FRESH_MS = 20_000;

/** Whether two listings name the same files, unchanged: same places, dates and sizes, in order. */
function sameFiles(a: readonly ProjectFile[], b: readonly ProjectFile[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i]!;
    const y = b[i]!;
    if (x.relPath !== y.relPath || x.name !== y.name || x.mtimeMs !== y.mtimeMs || x.size !== y.size || x.living !== y.living) return false;
  }
  return true;
}

function livingOf(raw: unknown): { living?: SourceLiving } {
  if (typeof raw !== 'object' || raw === null) return {};
  const value = raw as Partial<Record<keyof SourceLiving, unknown>>;
  const count = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);
  return { living: { pending: count(value.pending), uncertain: count(value.uncertain), stale: value.stale === true, unreachable: value.unreachable === true } };
}

function scanOf(raw: unknown): ProjectScan {
  const value = (raw ?? {}) as { files?: unknown; truncatedDirs?: unknown };
  const files = Array.isArray(value.files)
    ? value.files.filter(
        (file): file is ProjectFile =>
          typeof file === 'object' &&
          file !== null &&
          typeof (file as ProjectFile).relPath === 'string' &&
          (file as ProjectFile).relPath !== '' &&
          typeof (file as ProjectFile).name === 'string',
      ).map((file) => ({
        relPath: file.relPath,
        name: file.name,
        mtimeMs: Number.isFinite(file.mtimeMs) ? file.mtimeMs : 0,
        size: Number.isFinite(file.size) ? file.size : 0,
        // What the diagram's connected sources last said (`ProjectFile.living`): added to the scan
        // after this check was written, and dropped by it until then, so no project tile said it.
        ...livingOf((file as { living?: unknown }).living),
      }))
    : [];
  const truncatedDirs = Array.isArray(value.truncatedDirs)
    ? value.truncatedDirs.filter((dir): dir is string => typeof dir === 'string')
    : [];
  return { files, truncatedDirs };
}

/** The message a person can act on, for whatever a command rejected with. */
function describe(error: unknown): string {
  if (error instanceof DesktopError) return error.message;
  return error instanceof Error && error.message ? error.message : 'Something unexpected went wrong.';
}

/**
 * The desktop shell's half of the conversation with the app — the host that owns the file. The app owns the canvas and says every change; this owns the file: what is open, whether it
 * has unsaved changes, saving it safely, and keeping a recoverable copy of any work that isn't in a
 * file yet, so that nothing the user drew depends on a save they haven't made.
 *
 * A file the user picked is only ever written by their own Save. Everything else — Quick Drafts and
 * the snapshots of unsaved changes — lives in the app's data folder, where a crash or a restart
 * leaves it for Home to offer back.
 */
/** A new diagram with a copy of the style in use, so it keeps its look whoever opens it later. */
function styled(document: DraftDocument): DraftDocument {
  return document.style ? document : { ...document, style: deviceStyle() };
}

export class DesktopController {
  private readonly api: DesktopApi;
  private readonly docs: DocsPublisher;
  private readonly link: HostLink;
  private readonly store: DesktopStore;
  private readonly ui: DesktopUi;
  private readonly clock: Clock;

  private session: Session = { kind: 'none' };
  /** Counts up with every load sent; a change made on an older one is dropped (see `LoadMessage.seq`). */
  private seq = 0;
  /** The app's own serialization of the file as last saved, which is what an edit is compared with. Null until known. */
  private savedText: string | null = null;
  private latestText: string | null = null;
  /** The first `opened` after a load sets the saved baseline — except for recovered work, which is unsaved by definition. */
  private expectBaseline = true;
  /**
   * The load an agent's change to a just-opened file is being applied to (`loadOpened`): shown as it
   * was before the change, then changed on screen. The file on disk already holds the change, so
   * there is nothing to save meanwhile. Counted as unsaved instead, a ⌘S or a quit's Save in that
   * moment wrote the "before" over the agent's change while the screen went on to show it as saved.
   */
  private applyingWrite: number | null = null;
  /** A Quick Draft with anything in it: one left untouched has nothing worth keeping. */
  private edited = false;
  private snapshotTimer: unknown = null;
  private snapshotFirstAt: number | null = null;
  /** The recovery id this run wrote a copy of the open file's unsaved changes under, until it is
   * discarded. Undoing back to what is saved makes that copy wrong to offer after a crash. */
  private snapshotHeld: string | null = null;
  /** The last recovery copy of what is open couldn't be written. Until one is, or nothing is unsaved. */
  private snapshotFailing = false;
  /** The tail of the recovery writes, which `snapshotNow` keeps in order. Never rejects. */
  private snapshotWrites: Promise<void> = Promise.resolve();
  /** When each project was last listed, for `visitProject`. */
  private readonly listedAt = new Map<Handle, number>();
  /** Projects a change arrived for while they were being listed (`scanProjects`). */
  private readonly rescanWanted = new Set<Handle>();
  private saving: Promise<void> | null = null;
  /** A "Rename file…" or "Move to Project…" in flight; saves and snapshots wait for it so a delayed
   * write can't recreate the file at its old path once it has gone. */
  private renaming: Promise<void> | null = null;
  private flushCount = 0;
  private readonly flushes = new Map<number, () => void>();
  private lastReported = '';
  /** The open file changed or vanished outside the app: said once, and again only if that changes. */
  private outside: 'changed' | 'missing' | null = null;
  /** The review panel, told when the shell says agent state (proposals among it) changed. */
  private readonly proposalListeners = new Set<() => void>();
  /** Home skipped a rescan while the window was hidden and does it when the window is shown. */
  private rescanWhenShown = false;
  /** Anything that swaps the open document runs in turn: two requests at once (a menu pick and a tray click) mustn't interleave. */
  private turn: Promise<unknown> = Promise.resolve();

  constructor(deps: ControllerDeps) {
    this.api = deps.api;
    this.link = deps.link;
    this.store = deps.store;
    this.ui = deps.ui;
    this.docs = new DocsPublisher(this.api, (message) => this.ui.notify(message));
    this.clock = deps.clock ?? realClock;
    this.link.onMessage = (message) => this.onAppMessage(message);
    this.link.onOpened = (info) => this.onOpened(info);
  }

  // ─── Start-up and events from the shell ─────────────────────────────────────────────

  /** Which working copy is open, for Canvas Evolution. */
  historyCopyKey(): CopyKey | null {
    return historyKeyOf(this.session);
  }

  /**
   * The document open now, as connected sources know it (`desktop/sources.ts`): the key what this
   * device keeps of its sources is under, and what tells the shell which document it is, the
   * file's own handle or the draft's id. Never the id inside the file.
   */
  sourceDocument(): OpenSourceDocument | null {
    return sourceDocumentOf(this.session);
  }

  /** The saved file open now, for committing it into its project repository. */
  historyFile(): { handle: Handle; name: string } | null {
    return this.session.kind === 'file' ? { handle: this.session.handle, name: this.session.name } : null;
  }

  async start(): Promise<void> {
    const boot = await this.api.hostReady((event) => void this.onHostEvent(event));
    this.store.update({
      ready: true,
      platform: boot.platform,
      tray: boot.tray,
      settings: boot.settings,
      // Known by name only: each is listed when something shows it.
      projects: boot.projects.map((info) => ({ info, status: 'unscanned', files: [], truncatedDirs: [] })),
    });
    const update = this.refreshUpdate();
    // Where agent access stands, from the start: asked only by Settings it stayed unknown after a
    // restart, and whatever read it said to turn on access that was already on.
    const agent = this.refreshAgent();
    // Each refresh reports its own failure, so Home still learns that listing is over.
    await Promise.all([this.refreshRecents(), this.refreshRecovery()]);
    this.store.update({ listed: true });
    await Promise.all([update, agent]);
  }

  /**
   * What connected sources last said for each working copy, for Home's tiles: asked by Home while it
   * is on screen. Loaded with the read: what the device keeps of sources is no part of Home's own code.
   */
  refreshAwareness(): void {
    void import('../sources/storage')
      .then((storage) => storage.listAwareness())
      // Only a change is told: a store update is a render of Home, and nothing to say is no reason for one.
      .then((awareness) => {
        const held = this.store.getSnapshot().awareness;
        const same = held.size === awareness.size && [...awareness].every(([key, value]) => JSON.stringify(held.get(key)) === JSON.stringify(value));
        if (!same) this.store.update({ awareness });
      })
      .catch(() => undefined);
  }

  private closedLook: Promise<void> | null = null;
  private closedLookedAt = 0;

  /**
   * Looks at closed diagrams whose connected sources changed since they were last noted, so their
   * tiles say what is waiting without being opened (`closedSources.ts`). Only while Home is on
   * screen, one look at a time, and no more often than `CLOSED_LOOK_GAP_MS` unless the shell just
   * said a folder changed (`hinted`). It changes no diagram; what it learns is read back by
   * `refreshAwareness` and the next project scan.
   */
  lookAtClosedSources(hinted = false): void {
    if (this.session.kind !== 'none' || this.closedLook) return;
    const now = Date.now();
    if (!hinted && now - this.closedLookedAt < CLOSED_LOOK_GAP_MS) return;
    this.closedLookedAt = now;
    const atHome = (): boolean => this.session.kind === 'none';
    this.closedLook = import('./closedSources')
      .then((closed) => closed.lookAtClosedDiagrams(this.api, atHome))
      .then(async (learned) => {
        if (!learned || !atHome()) return;
        this.refreshAwareness();
        await this.refreshProjects();
      })
      .catch(() => undefined)
      .finally(() => {
        this.closedLook = null;
      });
  }

  private readonly diskListeners = new Set<(projects: readonly string[] | undefined, overflow: boolean | undefined) => void>();

  /** Hears which projects changed on disk (`disk-changed`), as the library does. */
  onDiskChanged(listener: (projects: readonly string[] | undefined, overflow: boolean | undefined) => void): () => void {
    this.diskListeners.add(listener);
    return () => this.diskListeners.delete(listener);
  }

  private async onHostEvent(event: HostEvent): Promise<void> {
    switch (event.type) {
      case 'open':
        return this.openHandle(event.handle);
      case 'new-quick-draft':
        return this.newQuickDraft();
      case 'disk-changed':
        for (const listener of this.diskListeners) listener(event.projects, event.overflow);
        // The shell names the projects something changed under: only those are listed again. When it
        // lost count (`overflow`) or put the change down to none of them, any of them may have changed:
        // every folder watched while Home is up is a project's, so "none" is a path it could not place.
        return this.onFocus(event.overflow || !event.projects || event.projects.length === 0 ? undefined : event.projects);
      case 'window-focused':
        // Connected sources are looked at again too: a cheap observation when nothing changed.
        if (this.session.kind !== 'none') void import('../store/living/runs').then((living) => living.windowFocused());
        return this.onFocus();
      case 'sources-changed':
        // A hint, with no paths: what changed is the page's to work out, and only for the open diagram.
        if (this.session.kind !== 'none' && event.handles.length > 0) void import('../store/living/runs').then((living) => living.sourcesChanged());
        if (event.others && this.session.kind === 'none') {
          void this.refreshProjects();
          this.lookAtClosedSources(true);
        }
        return;
      case 'recents-changed':
        return this.refreshRecents();
      case 'notice':
        return this.ui.notify(event.message);
      case 'quit-requested':
        return this.onQuitRequested('quit');
      case 'update-requested':
        return this.onQuitRequested('update');
      case 'update':
        return void this.store.update({ update: event.snapshot });
      case 'menu':
        return this.onMenu(event.command);
      case 'agent-request':
        return this.onAgentRequest(event);
      case 'agent-file-written':
        return this.onAgentFileWritten(event);
      case 'agent-changed':
        for (const listener of this.proposalListeners) listener();
        return void this.refreshAgent();
      case 'collab-lan-open':
      case 'collab-lan-message':
      case 'collab-lan-close':
      case 'collab-lan-stopped':
        return dispatchCollabLanEvent(event);
    }
  }

  /** The shell's LAN relay, for network sharing (`ui/collab/LanShare.tsx`); its events come back through `collabLan.ts`. */
  lanRelay(): LanRelay {
    return lanRelayOf(this.api);
  }

  // ─── AI agents ──────────────────────────────────────────────────────────────────────

  private agentModule: Promise<typeof import('./agent')> | null = null;
  private agentRequests = 0;
  private readonly agentReplies = new Map<number, (reply: AgentEditorReply) => void>();
  private readonly openedWaiters = new Map<number, () => void>();

  private async onAgentRequest(event: Extract<HostEvent, { type: 'agent-request' }>): Promise<void> {
    // Acknowledged before anything loads, so the shell can tell a page that is here from one that isn't.
    void this.api.agentAck(event.id).catch(() => {});
    this.agentModule ??= import('./agent');
    const { handleAgentRequest } = await this.agentModule;
    await handleAgentRequest(this.api, this.agentHost, event);
  }

  /**
   * The person cancelled an agent's request from the status line. Before its commit gate that means
   * nothing changes (the agent is told it was cancelled); once it is being applied it is too late,
   * and the line says so — Undo is the way back from a change that landed.
   */
  async cancelAgentRequest(id: number): Promise<void> {
    agentActivity.cancelling(id);
    const cancelled = await this.api.agentCancel(id).catch(() => false);
    if (!cancelled) this.ui.notify('That change was already being applied. Use Undo to take it back.');
  }

  /**
   * An agent changed a diagram that isn't open (the shell wrote it). Nothing on screen moves; the
   * notice offers to show it, and opening it — from here or anywhere — has the change as one Undo step.
   */
  private onAgentFileWritten(event: Extract<HostEvent, { type: 'agent-file-written' }>): void {
    const handle = event.handle;
    const show = handle ? { label: event.created ? 'Open' : 'Show', run: () => void this.openHandle(handle) } : undefined;
    if (event.created) {
      const name = fileStem(event.displayPath);
      this.ui.notify(`An AI agent created “${name}”.`, show);
      return;
    }
    const written = confirmWrite(event.id, event.displayPath, event.stamp);
    // The shell has written it, so its picture can follow; drawn from the text the agent's write held.
    if (written && handle) void this.docs.refresh(handle, fileStem(event.displayPath), written.after);
    const updated = () => this.ui.notify(`An AI agent updated “${written?.title || 'a diagram'}”.`, show);
    if (!written?.activate || !handle) return updated();
    // `activate`, carried out now that the change is in the file. Still without a question: when
    // the person has started editing since (or a live session began), the notice offers it instead.
    void this.agentHost
      .inTurn(() => this.openQuietly(handle))
      .then((result) => { if (!result.opened) updated(); })
      .catch((error) => {
        logDiagnostic(error, { operation: 'desktop-agent-activate' });
        updated();
      });
  }

  private readonly agentHost: AgentHost = {
    openFile: () =>
      this.session.kind === 'file' ? { handle: this.session.handle, stamp: this.session.stamp, readOnly: this.session.readOnly } : null,
    hasRecoveryFor: async (displayPath) =>
      (await this.api.recoveryList()).some((entry) => entry.origin.kind === 'file' && entry.origin.displayPath === displayPath),
    // Never over a canvas in a live session: taking the screen from it ends the session for everyone.
    canReveal: (requested) =>
      !isSharedEditing() && (this.session.kind === 'none' || (this.session.kind === 'quick' && !this.edited) || (requested && !this.dirty)),
    isClean: () => this.session.kind === 'file' && !this.dirty,
    inTurn: <T>(work: () => Promise<T>) => {
      const next = this.turn.then(work, work);
      this.turn = next.catch(() => {});
      return next;
    },
    askEditor: (request) => this.askEditor(request),
    // Agents work while the person may be typing. Their flush posts what is pending but leaves the
    // field focused, so the editor's busy check sees the typing and the agent waits, rather than
    // the field closing under the person mid-word. `syncWithDisk` settles (and so blurs) only when
    // the file really changed and might be reloaded.
    flush: () => this.flushApp({ keepFocus: true }),
    syncWithDisk: () => this.syncWithDisk(),
    openQuietly: (handle) => this.openQuietly(handle),
    quietOpenRefusal: () => this.quietOpenRefusal(),
    saveQuietly: (handle) => this.saveQuietly(handle),
    notify: (message) => this.ui.notify(message),
  };

  private askEditor(request: AgentEditorRequest): Promise<AgentEditorReply> {
    const id = ++this.agentRequests;
    return new Promise((resolve, reject) => {
      const timeout = this.clock.setTimeout(() => {
        this.agentReplies.delete(id);
        reject(new Error('The editor did not answer.'));
      }, EDITOR_ANSWER_MS);
      this.agentReplies.set(id, (reply) => {
        this.clock.clearTimeout(timeout);
        this.agentReplies.delete(id);
        resolve(reply);
      });
      const command: CommandMessage = { type: 'draft-canvas:command', command: 'agent', id, request };
      this.link.deliver(command);
    });
  }

  /** Why what is open can't be replaced without asking the person something, or null. */
  private quietOpenRefusal(): string | null {
    // Not waited for: a save can be a Save As dialog left open for minutes, and this holds the
    // controller's turn — every other agent request and the person's own opens would queue behind it.
    if (this.saving) return 'A save is in progress.';
    if (this.dirty) return `${this.displayName} has unsaved changes.`;
    // Replacing a shared canvas ends its session for everyone on it (`collabBridge.ts`). That is the
    // owner's decision to make, never a side effect of an agent's request.
    if (isSharedEditing()) return 'A live session is running on the open canvas, and opening another diagram would end it.';
    return null;
  }

  /**
   * Why opening another diagram over the one open would interrupt the person: they are typing in a
   * field (a label, the title), and replacing the canvas would close it under them,
   * with what they typed into it. Not part of `quietOpenRefusal`: that settles whether an agent's
   * change may be made at all, and someone typing only holds back the open, never the change to the
   * file. Typing, as for an agent's change (`busyReason`), not a field merely holding focus: a
   * composer that took focus and kept it after Send had every open an agent asked for refused.
   */
  private typingRefusal(): string | null {
    if (this.session.kind === 'none' || !typingInField()) return null;
    return 'Someone is typing, and opening another diagram would close the field under them.';
  }

  /**
   * An agent's `activate`/`open`: makes `handle` the open document without a single question — so it
   * refuses whenever a question would have been needed (unsaved changes, a recovery copy to decide
   * about, a live session it would end), and while someone is typing. Never brings the window forward;
   * says so in a notice instead.
   */
  private async openQuietly(handle: Handle): Promise<{ opened: true } | { opened: false; reason: string }> {
    if (this.session.kind === 'file' && this.session.handle === handle) return { opened: true };
    // An agent's flush, as `agentHost.flush` is. The settling one took the field from under the person
    // mid-word, committing the half-typed text, and the open was then refused for the very change that
    // made. Someone typing is a reason not to open (`typingRefusal`), never something to interrupt.
    await this.flushApp({ keepFocus: true });
    const refusal = this.quietOpenRefusal() ?? this.typingRefusal();
    if (refusal) return { opened: false, reason: refusal };
    const opened = await this.api.openHandle(handle);
    const parsed = deserializeDocument(opened.text);
    if (!parsed.ok) return { opened: false, reason: `${opened.name}.draftcanvas can’t be opened: ${parsed.error}` };
    const pending = (await this.api.recoveryList()).some((entry) => entry.origin.kind === 'file' && entry.origin.displayPath === opened.displayPath);
    if (pending) {
      return { opened: false, reason: `Draft Canvas kept unsaved changes to ${opened.name}.draftcanvas from an earlier session; the person should open it and decide what to keep.` };
    }
    const leaving = this.session;
    if (leaving.kind === 'quick' || leaving.kind === 'pending') await this.discard(leaving.id);
    // The person can edit, type or start sharing while the shell reads the target and its recovery list.
    await this.flushApp({ keepFocus: true });
    const latestRefusal = this.quietOpenRefusal() ?? this.typingRefusal();
    if (latestRefusal) return { opened: false, reason: latestRefusal };
    this.session = {
      kind: 'file',
      handle: opened.handle,
      name: opened.name,
      displayPath: opened.displayPath,
      stamp: opened.stamp,
      readOnly: opened.readOnly,
      recoveryId: `f_${uuid()}`,
    };
    this.edited = false;
    await this.loadOpened(opened, opened.text, true);
    this.ui.notify(`An AI agent opened ${opened.name}.draftcanvas.`);
    void this.refreshRecents();
    return { opened: true };
  }

  /**
   * Save for an agent's change to the file `handle`: the same stamp-guarded write as ⌘S, with no
   * dialog either way. Refused when, by the time its turn comes, that file is no longer what is open:
   * the save it waited behind could be a Save As that moved the document to another file, and saving
   * that one instead had the agent's receipt name a write that never happened to its file.
   */
  private saveQuietly(handle: Handle): Promise<{ saved: true } | { saved: false; reason: string }> {
    // Captured now, for the reason `saveNow` gives.
    const waitForRename = this.renaming;
    const run = async (): Promise<{ saved: true } | { saved: false; reason: string }> => {
      await this.flushApp();
      if (waitForRename) await waitForRename;
      const session = this.session;
      if (session.kind !== 'file') return { saved: false, reason: 'The document has no file yet.' };
      if (session.handle !== handle) return { saved: false, reason: 'The open document moved to another file while this waited to save.' };
      if (!this.dirty) return { saved: true };
      const text = this.latestText;
      if (text === null) return { saved: false, reason: 'Nothing to save yet.' };
      let result;
      try {
        result = await this.api.saveDocument(session.handle, encoder.encode(text), session.stamp);
      } catch (error) {
        return { saved: false, reason: describe(error) };
      }
      if (result.outcome !== 'saved') return { saved: false, reason: 'The file changed on disk since it was opened.' };
      await this.finishSave(session, result.stamp, text);
      return { saved: true };
    };
    const waitFor = this.saving;
    const next = (waitFor ? waitFor.then(run, run) : run()).finally(() => {
      if (this.saving === settled) this.saving = null;
    });
    const settled = next.then(() => {});
    this.saving = settled;
    return next;
  }

  private async onMenu(command: Extract<HostEvent, { type: 'menu' }>['command']): Promise<void> {
    switch (command) {
      case 'save':
        return this.save();
      case 'save-as':
        return this.saveAs();
      case 'open':
        return this.openFile();
      case 'open-project':
        return this.addProject();
      case 'new-canvas':
        return this.newCanvas();
      case 'reveal':
        return this.reveal();
      case 'revert':
        return this.revert();
      case 'rename':
        return this.ui.openRename();
      case 'move':
        return this.ui.openMove();
      case 'settings':
        return this.ui.openSettings();
      case 'about':
        return this.ui.openAbout();
      case 'shortcuts':
        return this.ui.openShortcuts();
      case 'undo':
      case 'redo':
      case 'select-all':
        return this.ui.editCommand(command);
      case 'canvas-settings':
      case 'find-replace':
      case 'commands':
      case 'arrange':
        // Only with a diagram open: Home has nothing for them to act on. (A live session's copy is a
        // canvas too, though no file of this shell's is open.)
        if (this.session.kind === 'none') return;
        return this.ui.canvasCommand(command);
    }
  }

  // ─── What the app says ──────────────────────────────────────────────────────────────

  private onAppMessage(message: ToHostMessage): void {
    switch (message.type) {
      case 'draft-canvas:change':
        return this.onChange(message.text, message.baseSeq);
      case 'draft-canvas:save':
        // ⌘S pressed in the canvas. The menu's own accelerator can land here too, and a save already
        // running answers both.
        void (message.saveAs ? this.saveAs() : this.save());
        return;
      case 'draft-canvas:open-external':
        void this.api.openExternal(message.url).catch((error: unknown) => logDiagnostic(error, { operation: 'desktop-open-external' }));
        return;
      case 'draft-canvas:flushed':
        this.flushes.get(message.id)?.();
        return;
      case 'draft-canvas:agent':
        this.agentReplies.get(message.id)?.(message.reply);
        return;
      case 'draft-canvas:closed':
        // A joined copy leaving the screen is the end of it, whatever load it followed: it came from
        // no load of this shell's.
        if (this.session.kind === 'guest') return this.onClosed();
        // A close of a load this has since replaced is not about what is open now. Heard anyway, the
        // close Back made, drawn slowly, emptied the session under the Quick Draft ⌘N had opened since:
        // its edits were dropped, ⌘S and Back did nothing, and quitting lost it without a word.
        if (message.seq !== undefined && message.seq !== this.seq) return;
        this.onClosed();
        return;
      default:
        // The clipboard, chords and the like are the webview's own; nothing here to relay.
        return;
    }
  }

  private onChange(text: string, baseSeq: number | undefined): void {
    if (this.holdsNothing) return;
    if (baseSeq !== undefined && baseSeq < this.seq) return;
    this.latestText = text;
    if (this.session.kind === 'quick' || this.session.kind === 'pending') this.edited = true;
    this.publish();
    this.scheduleSnapshot();
  }

  private onOpened(info: { text: string; seq?: number }): void {
    if (info.seq !== undefined) this.openedWaiters.get(info.seq)?.();
    if (info.seq !== undefined && info.seq !== this.seq) return;
    this.latestText = info.text;
    if (this.expectBaseline) this.savedText = info.text;
    this.publish();
    // A draft that is somebody's before it is touched (a copy kept of a live session's diagram) has
    // no edit to wait for: it is the only copy of what they chose to keep, and a crash before the
    // next edit or an orderly leave took it with it.
    if (this.edited && (this.session.kind === 'quick' || this.session.kind === 'pending')) this.scheduleSnapshot();
  }

  // ─── Document state ─────────────────────────────────────────────────────────────────

  private get dirty(): boolean {
    if (this.session.kind === 'quick' || this.session.kind === 'pending') return this.edited;
    if (this.session.kind !== 'file') return false;
    if (this.savedText === null || this.latestText === null) return true;
    return this.latestText !== this.savedText && contentOf(this.latestText) !== contentOf(this.savedText);
  }

  /**
   * A file loaded as it is saved and not on screen yet (the app hasn't said `opened`). `dirty` has
   * nothing to compare it with and answers yes, so nothing writes it on a guess, but nothing in it has
   * been edited. Told as unsaved, every open of a large diagram flashed "Unsaved changes" and told the
   * shell the window was edited, and a quit asked to save a file nobody had touched, then cancelled.
   */
  private get loading(): boolean {
    return (this.session.kind === 'file' && this.expectBaseline && this.savedText === null) || this.applyingWrite === this.seq;
  }

  private get displayName(): string {
    return this.session.kind === 'file' ? this.session.name : QUICK_DRAFT_TITLE;
  }

  /** Pushes what changed to Home, the status bar and the window title. */
  private publish(): void {
    const session = this.session;
    // Nothing unsaved is nothing unprotected: the next edit starts from a copy not yet tried.
    if (!this.dirty) this.snapshotFailing = false;
    let doc: DesktopDoc;
    let state: DocState;
    if (session.kind === 'file') {
      const dirty = this.dirty && !this.loading;
      doc = {
        kind: 'file',
        name: session.name,
        displayPath: session.displayPath,
        dirty,
        readOnly: session.readOnly,
        ...(this.outside ? { outside: this.outside } : {}),
        ...(dirty && this.snapshotFailing ? { recovery: 'failing' as const } : {}),
      };
      state = { kind: 'file', dirty, name: session.name, handle: session.handle };
    } else if (session.kind === 'quick' || session.kind === 'pending') {
      // A pending canvas has no file yet either, so it shows and is reported exactly like a Quick
      // Draft: the folder it remembers is an implementation detail of the next Save, not shell state.
      doc = { kind: 'quick', dirty: this.dirty, ...(this.dirty && this.snapshotFailing ? { recovery: 'failing' as const } : {}) };
      state = { kind: 'quick', dirty: this.dirty };
    } else {
      doc = { kind: 'none' };
      state = { kind: 'none', dirty: false };
    }
    // Every edit publishes; Home, the status bar and the title re-render only when what they show moved.
    if (!sameDoc(this.store.getSnapshot().doc, doc)) this.store.update({ doc });
    const key = JSON.stringify(state);
    if (key === this.lastReported) return;
    this.lastReported = key;
    void this.api.reportState(state).catch((error: unknown) => logDiagnostic(error, { operation: 'desktop-report-state' }));
  }

  // ─── Sending a file to the app ──────────────────────────────────────────────────────

  private load(text: string, title: string, options: { baseline: boolean }): void {
    this.seq += 1;
    this.expectBaseline = options.baseline;
    this.savedText = null;
    this.latestText = null;
    this.outside = null;
    this.snapshotFailing = false;
    this.snapshotFirstAt = null;
    this.clearSnapshotTimer();
    this.claimSources(text);
    const message: LoadMessage = { type: 'draft-canvas:load', text, title, seq: this.seq };
    this.link.deliver(message);
  }

  /**
   * Says whose this working copy's place on the device is, before the editor is given the diagram:
   * the one whose text this is. A file can be deleted outside the app and another diagram saved
   * where it was, and that diagram must find nothing the first one kept (`claimDocument`). The
   * shell holds its own half of this to the id in the file on disk.
   */
  private claimSources(text: string): void {
    const open = sourceDocumentOf(this.session);
    const id = idInside(text);
    if (open && id !== null) claimDocument(open.key, id);
  }

  /**
   * Asks the app to let go of a field still being typed in and post what is pending, so what happens
   * next (a save, a switch, a quit) acts on exactly what is on screen. `keepFocus` posts what is
   * pending without letting go of the field.
   */
  private flushApp({ keepFocus = false }: { keepFocus?: boolean } = {}): Promise<void> {
    if (this.holdsNothing) return Promise.resolve();
    const id = ++this.flushCount;
    return new Promise((resolve) => {
      const done = () => {
        this.clock.clearTimeout(timeout);
        this.flushes.delete(id);
        resolve();
      };
      const timeout = this.clock.setTimeout(done, FLUSH_TIMEOUT_MS);
      this.flushes.set(id, done);
      const command: CommandMessage = { type: 'draft-canvas:command', command: 'flush', id, ...(keepFocus ? { keepFocus: true } : {}) };
      this.link.deliver(command);
    });
  }

  // ─── Opening ────────────────────────────────────────────────────────────────────────

  async openFile(): Promise<void> {
    this.store.getSnapshot().explorerSave?.cancel();
    this.store.update({ explorerMode: 'file' });
  }

  async openHandle(handle: Handle): Promise<void> {
    this.store.getSnapshot().explorerSave?.cancel();
    await this.swap('Couldn’t open the file', async () => this.switchTo(await this.api.openHandle(handle)));
  }

  /**
   * Opens what was open last, for "When Draft Canvas opens: the last diagram": the newest of the
   * files opened lately and the Quick Drafts. Nothing when something is open already; a file that
   * isn't where it was is said, not an error dialog.
   */
  async restoreLast(): Promise<void> {
    if (this.session.kind !== 'none') return;
    const state = this.store.getSnapshot();
    const recent = state.recents.filter((item) => item.kind === 'file').sort((a, b) => b.lastOpenedMs - a.lastOpenedMs)[0];
    const draft = state.recovery.filter((entry) => entry.id.startsWith('q_')).sort((a, b) => b.updatedAt - a.updatedAt)[0];
    if (draft && (!recent || draft.updatedAt > recent.lastOpenedMs)) {
      await this.recover(draft.id);
      return;
    }
    if (!recent) return;
    await this.swap('Couldn’t open the file', async () => {
      if (this.session.kind !== 'none') return;
      let opened: OpenedDoc;
      try {
        opened = await this.api.openHandle(recent.handle);
      } catch {
        this.ui.notify(`${recent.name} isn’t where it was, so Draft Canvas opened on Home.`);
        return;
      }
      await this.switchTo(opened);
    });
  }

  async openProjectFile(project: Handle, relPath: string): Promise<void> {
    await this.swap('Couldn’t open the file', async () => this.switchTo(await this.api.projectOpenFile(project, relPath)));
  }

  /**
   * Makes `opened` the open document, once whatever is open now has been settled. Returns whether it
   * did. `settled` says the caller already settled it in this same switch — New File asks before its
   * Save dialog — so the question is not put a second time (#171).
   */
  private async switchTo(opened: OpenedDoc, recovered?: RecoveryEntry, settled = false): Promise<boolean> {
    const parsed = deserializeDocument(opened.text);
    if (!parsed.ok) {
      if (recovered) return this.recoverAsDraft(recovered);
      await this.api.showError(`Draft Canvas couldn’t open ${opened.name}.draftcanvas`, parsed.error);
      return false;
    }
    // Recovered changes are checked as the file's own text is, and a draft picked on Home before
    // anything is settled. Loaded unchecked, a copy this version can't read (written by a newer one
    // before a downgrade, or damaged) left the previous diagram on screen under a banner blaming the
    // file, while this one was taken for open with unsaved changes, and the next open waited 10 s.
    const recoveredText = recovered ? await this.api.recoveryRead(recovered.id) : null;
    if (recoveredText !== null) {
      const readable = deserializeDocument(recoveredText);
      if (!readable.ok) {
        await this.api.showError('Couldn’t recover the draft', readable.error);
        return false;
      }
    }
    // Not for a caller that settled already: New File may have written over the file that is open.
    const again = !recovered && !settled && this.session.kind === 'file' && this.session.handle === opened.handle;
    if (!settled && !(await this.settleBeforeLeaving())) return false;
    // The file already open, with nothing left unsaved: Save in the question above wrote the new
    // version, and `opened`, read before it, went back on screen: the old diagram, clean to look at,
    // and a conflict on the next save. It stays as it is, with what changed on disk taken in. Still
    // unsaved here is Don't Save, which goes back to the file as it was last saved.
    if (again && !this.dirty) {
      await this.syncWithDisk();
      return true;
    }

    let text = opened.text;
    let baseline = true;
    let recoveryId = `f_${uuid()}`;
    // The stamp the recovered edits were made against, when that isn't what's on disk now.
    let staleBase: string | null = null;
    const movedSince = (entry: RecoveryEntry) =>
      entry.origin.kind === 'file' && entry.origin.baseStamp !== opened.stamp ? entry.origin.baseStamp : null;
    if (recovered && recoveredText !== null) {
      text = recoveredText;
      baseline = false;
      recoveryId = recovered.id;
      staleBase = movedSince(recovered);
    } else {
      const found = (await this.api.recoveryList()).filter(
        (entry) => entry.origin.kind === 'file' && entry.origin.displayPath === opened.displayPath,
      );
      if (found.length > 0) {
        const newest = found.reduce((a, b) => (b.updatedAt > a.updatedAt ? b : a));
        const moved = movedSince(newest) !== null;
        const choice = await this.api.ask(
          'Recover unsaved changes?',
          `Draft Canvas kept unsaved changes to ${opened.name}.draftcanvas from ${new Date(newest.updatedAt).toLocaleString()}, and the app closed before they were saved.` +
            (moved ? ' The file has also changed on disk since then — saving will ask which copy to keep.' : ''),
          ['Recover', 'Discard', 'Cancel'],
        );
        if (choice === 2) {
          // Leaving was settled before this was asked, and "Don't Save" there discarded the open
          // diagram's recovery copy. Staying after all, its unsaved changes are kept again, as
          // `newCanvas` keeps them when its own switch stops here.
          if (this.dirty) this.scheduleSnapshot();
          return false;
        }
        const copy = choice === 0 ? await this.api.recoveryRead(newest.id) : null;
        const readable = copy === null ? null : deserializeDocument(copy);
        if (readable && !readable.ok) {
          // Kept, with the others, for a version that can read it; the file opens as it is on disk.
          await this.api.showError(
            `Couldn’t recover the unsaved changes to ${opened.name}.draftcanvas`,
            `${readable.error} They are kept, and ${opened.name}.draftcanvas opens as it is on disk.`,
          );
        } else {
          for (const entry of found) if (choice === 1 || entry.id !== newest.id) await this.discard(entry.id);
          if (copy !== null) {
            text = copy;
            baseline = false;
            recoveryId = newest.id;
            staleBase = movedSince(newest);
          }
        }
      }
    }

    this.session = {
      kind: 'file',
      handle: opened.handle,
      name: opened.name,
      displayPath: opened.displayPath,
      // Recovered edits belong to the file as it was when they were made. Held to that stamp, the next
      // save meets the conflict prompt if the file moved on meanwhile (a pull, a sync, an agent's
      // write) instead of quietly writing the recovered copy over it.
      stamp: staleBase ?? opened.stamp,
      readOnly: opened.readOnly,
      recoveryId,
    };
    this.edited = false;
    await this.loadOpened(opened, text, baseline);
    // After the load, which starts every document with nothing outside to report.
    if (staleBase && this.session.kind === 'file' && this.session.handle === opened.handle) {
      this.outside = 'changed';
      this.publish();
    }
    void this.refreshRecents();
    void this.refreshRecovery();
    return true;
  }

  /** Resolves once the app has shown load `seq`, or has taken too long to say so. */
  private whenShown(seq: number): Promise<void> {
    return new Promise<void>((resolve) => {
      const timeout = this.clock.setTimeout(() => {
        this.openedWaiters.delete(seq);
        resolve();
      }, EDITOR_ANSWER_MS);
      this.openedWaiters.set(seq, () => {
        this.clock.clearTimeout(timeout);
        this.openedWaiters.delete(seq);
        resolve();
      });
    });
  }

  /**
   * Loads a file just opened, and waits until it is on screen. When an AI agent changed it while it
   * was closed and nothing has touched it since (`agentWrites.ts`), it is loaded as it was before and
   * the agent's change applied on top as one undo step — so the person sees the change, and can take
   * it back, as if the file had been open all along. What is on screen is what is on disk either way.
   */
  private async loadOpened(opened: OpenedDoc, text: string, baseline: boolean): Promise<void> {
    const write: AgentWrite | undefined = baseline ? takeWrite(opened.displayPath, opened.stamp) : undefined;
    const after = write ? deserializeDocument(write.after) : undefined;
    const seq = this.seq + 1;
    const shown = this.whenShown(seq);
    if (!write || !after?.ok || !deserializeDocument(write.before).ok) {
      this.load(text, opened.name, { baseline });
      this.publish();
      await shown;
      return;
    }
    this.applyingWrite = seq;
    this.load(write.before, opened.name, { baseline: false });
    this.publish();
    let committed: AgentEditorReply | null = null;
    try {
      await shown;
      const snapshot = this.seq === seq ? await this.askEditor({ kind: 'snapshot' }).catch(() => null) : null;
      committed =
        snapshot?.kind === 'snapshot' && this.seq === seq
          ? await this.askEditor({ kind: 'commit', expectedRevision: snapshot.revision, file: after.document, label: 'Agent edit' }).catch(() => null)
          : null;
    } finally {
      if (this.applyingWrite === seq) this.applyingWrite = null;
    }
    if (this.seq !== seq) return;
    if (committed?.kind === 'committed') {
      // The editor now shows the file exactly as on disk; only its undo history holds the "before".
      this.savedText = this.latestText;
      this.publish();
      return;
    }
    const retry = this.whenShown(this.seq + 1);
    this.load(text, opened.name, { baseline: true });
    this.publish();
    await retry;
  }

  /**
   * A blank canvas at once — or one already holding the bundled example or a gallery starter's
   * diagram. Either way nothing is kept until it is drawn on: an untouched starter is one click from
   * coming back.
   */
  async newQuickDraft(starter?: 'example' | DraftDocument, options: { kept?: boolean } = {}): Promise<void> {
    this.store.getSnapshot().explorerSave?.cancel();
    await this.swap('Couldn’t start a Quick Draft', async () => {
      if (options.kept) {
        // The new draft already contains the guest’s local edits, including anything still unsent.
        if (this.session.kind !== 'guest') return;
      } else if (!(await this.settleBeforeLeaving())) return;
      const document = styled(starter === 'example' ? exampleCanvas() : starter ?? createDocument(QUICK_DRAFT_TITLE));
      if (starter === 'example') useUiStore.getState().setExampleDocumentId(document.metadata.id);
      this.session = { kind: 'quick', id: `q_${uuid()}` };
      // A copy someone chose to keep (of a live session's diagram) is theirs from the start, edited or
      // not: an untouched starter goes when it is left, and this must not.
      this.edited = options.kept === true;
      this.load(serializeDocument(document), document.metadata.title, { baseline: true });
      this.publish();
    });
  }

  /** A canvas whose place is chosen first: the Save dialog opens before anything is drawn. */
  async newCanvas(): Promise<void> {
    this.store.getSnapshot().explorerSave?.cancel();
    await this.swap('Couldn’t create the canvas', async () => {
      if (!(await this.settleBeforeLeaving())) return;
      const blank = encoder.encode(serializeDocument(styled(createDocument())));
      const saved = await this.api.saveAs(DEFAULT_TITLE, blank);
      if (!saved) {
        // Whatever was open stays open; its snapshot was settled above and is only rewritten on the next edit.
        if (this.dirty) this.scheduleSnapshot();
        return;
      }
      // Settled above, before the file was written: asking again here offered a Cancel that left the
      // new blank file on disk and the old diagram's recovery copy already discarded (#171).
      const switched = await this.switchTo(await this.api.openHandle(saved.handle), undefined, true);
      // The switch can still stop (a recovery copy kept for a file being replaced, and Cancel).
      if (!switched && this.dirty) this.scheduleSnapshot();
    });
  }

  /**
   * A blank canvas that opens at once, with the given folder remembered as where it belongs — nothing is
   * written until the person actually saves. `relPath` is empty for the project's root.
   */
  async newCanvasIn(project: Handle, relPath = ''): Promise<void> {
    await this.swap('Couldn’t create the canvas', async () => {
      if (!(await this.settleBeforeLeaving())) return;
      const document = styled(createDocument());
      this.session = { kind: 'pending', id: `q_${uuid()}`, project, relPath };
      this.edited = false;
      this.load(serializeDocument(document), document.metadata.title, { baseline: true });
      this.publish();
    });
  }

  async recover(id: string): Promise<void> {
    const entry = this.store.getSnapshot().recovery.find((candidate) => candidate.id === id);
    if (!entry) return;
    await this.swap('Couldn’t recover the draft', async () => {
      if (entry.origin.kind === 'file') {
        let opened: OpenedDoc | null = null;
        try {
          opened = await this.api.openHandle(entry.origin.handle);
        } catch (error) {
          if (!(error instanceof DesktopError)) throw error;
        }
        if (opened) {
          await this.switchTo(opened, entry);
          return;
        }
      }
      await this.recoverAsDraft(entry);
    });
  }

  /** The saved file may be gone, unreadable or invalid. The recovery copy can still stand on its own. */
  private async recoverAsDraft(entry: RecoveryEntry): Promise<boolean> {
    const text = await this.api.recoveryRead(entry.id);
    const parsed = deserializeDocument(text);
    if (!parsed.ok) {
      await this.api.showError('Couldn’t recover the draft', parsed.error);
      return false;
    }
    if (!(await this.settleBeforeLeaving())) return false;
    this.session = { kind: 'quick', id: entry.id };
    this.edited = true;
    this.load(text, QUICK_DRAFT_TITLE, { baseline: true });
    this.publish();
    void this.refreshRecovery();
    return true;
  }

  async discardRecovery(id: string): Promise<void> {
    const entry = this.store.getSnapshot().recovery.find((candidate) => candidate.id === id);
    if (!entry) return;
    await this.guard('Couldn’t discard the draft', async () => {
      const choice = await this.api.ask('Discard this draft?', `“${entry.title}” will be deleted from this computer. This can’t be undone.`, ['Discard', 'Cancel']);
      if (choice !== 0) return;
      // Not `discard`, which keeps quiet for the clean-ups made on the way: this one the person asked
      // for, and the tile staying put with no word was all a failure told them. Never the open
      // document's copy, which Home doesn't list.
      await this.api.recoveryDiscard(id);
      if (id.startsWith('q_')) await this.forgetDraftSources(id);
    });
    await this.refreshRecovery();
  }

  /**
   * A Quick Draft to Recently deleted (`recovery/deleted/`), kept 30 days, with Undo. Unsaved changes
   * to a file are no draft of their own: those are asked about and discarded as before.
   */
  async trashDraft(id: string): Promise<void> {
    const entry = this.store.getSnapshot().recovery.find((candidate) => candidate.id === id);
    if (!entry) return;
    if (!id.startsWith('q_')) return this.discardRecovery(id);
    await this.guard('Couldn’t delete the draft', async () => {
      await this.api.recoveryTrash(id);
      this.ui.notify(`Moved ${entry.title} to Recently deleted`, { label: 'Undo', run: () => void this.restoreDraft(id) });
    });
    await this.refreshRecovery();
  }

  /** A Quick Draft back from Recently deleted, onto Home. */
  async restoreDraft(id: string): Promise<void> {
    await this.guard('Couldn’t restore the draft', () => this.api.recoveryRestore(id));
    await this.refreshRecovery();
  }

  /** Home's drafts listed again: after Recently deleted took or gave one back. */
  refreshDrafts(): Promise<void> {
    return this.refreshRecovery();
  }

  /**
   * A project's diagram to the system's Trash, after asking with its path. The file is the person's:
   * moved back out of the Trash into its folder, the project shows it again.
   */
  async trashProjectFile(project: Handle, relPath: string): Promise<boolean> {
    const source = this.projects.find((candidate) => candidate.info.handle === project);
    const name = relPath.slice(relPath.lastIndexOf('/') + 1).replace(/\.draftcanvas$/, '');
    const where = source ? `${source.info.displayPath}/${relPath}` : relPath;
    const bin = this.store.getSnapshot().platform === 'windows' ? 'Recycle Bin' : 'Trash';
    let moved = false;
    await this.guard(`Couldn’t move the file to the ${bin}`, async () => {
      const choice = await this.api.ask(`Move “${name}” to the ${bin}?`, `${where} will be moved to the ${bin}. To get it back, move it out of the ${bin} into this folder again; it shows here once it is.`, [`Move to ${bin}`, 'Cancel']);
      if (choice !== 0) return;
      await this.api.projectTrashFile(project, relPath);
      moved = true;
      this.ui.notify(`Moved ${name} to the ${bin}`);
    });
    if (moved) await this.scanProjects([project], { again: true });
    return moved;
  }

  // ─── Saving ─────────────────────────────────────────────────────────────────────────

  /**
   * Saves the open document. Called from the menu, the app's own ⌘S and the status bar alike, so a
   * save already running is the answer to a second request rather than a second dialog.
   */
  save(): Promise<void> {
    return this.saving ?? this.startSaving(this.saveNow());
  }

  /**
   * Records `work` as the save in flight until it ends. Cleared only if it still is: an agent's
   * `saveQuietly` chains on top of it and becomes the save in flight, and clearing that let the
   * next save or open run alongside the agent's write.
   */
  private startSaving(work: Promise<void>): Promise<void> {
    const saving: Promise<void> = work.finally(() => {
      if (this.saving === saving) this.saving = null;
      this.store.update({ saving: false });
    });
    this.saving = saving;
    return saving;
  }

  private async saveNow(): Promise<void> {
    // Captured before anything here awaits: only a rename already running when this save *started*
    // is waited for. Re-checking `this.renaming` after an await could see a rename that began later
    // and is itself waiting on this very save — a cycle neither would ever wake up from.
    const waitForRename = this.renaming;
    await this.flushApp();
    if (waitForRename) await waitForRename;
    const session = this.session;
    if (session.kind === 'none' || session.kind === 'guest') return;
    if (session.kind === 'quick' || session.kind === 'pending') {
      // Every Cmd/Ctrl+S before the first save opens the dialog — a pending canvas's folder is only
      // ever a suggestion for it, never a reason to skip it.
      await this.guard('Couldn’t save', () => this.saveAsFlow());
      return;
    }
    // An agent's change is still being put on screen; the file already holds it (`applyingWrite`).
    if (!this.dirty || this.applyingWrite === this.seq) return;
    await this.guard(`Couldn’t save ${session.name}.draftcanvas`, async () => {
      const text = this.latestText;
      if (text === null) return;
      this.store.update({ saving: true });
      const bytes = encoder.encode(text);
      let result = await this.api.saveDocument(session.handle, bytes, session.stamp);
      // Overwrite replaces the version the person was asked about and nothing newer: a file that
      // changes again while the question is up (a sync client, a pull) is asked about again. Written
      // unconditionally, that second change was replaced without anyone ever seeing it.
      for (let again = false; result.outcome === 'conflict'; again = true) {
        const choice = await this.api.ask(
          `${session.name}.draftcanvas changed on disk`,
          again
            ? 'It changed again while you were deciding. Overwriting it replaces that change too with what is on your screen.'
            : 'It was changed by something else since you opened it. Overwriting it replaces those changes with what is on your screen.',
          ['Overwrite', 'Save As…', 'Cancel'],
        );
        if (choice === 2) return;
        if (choice === 1) {
          await this.saveAsFlow();
          return;
        }
        result = await this.api.saveDocument(session.handle, bytes, result.current);
      }
      await this.finishSave(session, result.stamp, text);
    });
  }

  private async finishSave(session: Extract<Session, { kind: 'file' }>, stamp: string, text: string): Promise<void> {
    session.stamp = stamp;
    void this.docs.refresh(session.handle, session.name, text);
    if (this.session !== session) return;
    this.savedText = text;
    if (!this.dirty) {
      this.clearSnapshotTimer();
      this.snapshotFirstAt = null;
      await this.discard(session.recoveryId);
      if (this.session !== session) return;
      // A new edit's timer may have already fired while the discard was pending.
      if (this.dirty && this.snapshotTimer === null) this.scheduleSnapshot();
    }
    this.outside = null;
    this.publish();
  }

  // ─── Use in docs ────────────────────────────────────────────────────────────────────
  // The picture beside the open file. Only a file has a "beside"; a draft uses the web's download.

  /** The open file Use in docs would publish beside, or null when the canvas has no file yet. */
  docsFile(): { handle: Handle; name: string; dirty: boolean } | null {
    const session = this.session;
    return session.kind === 'file' ? { handle: session.handle, name: session.name, dirty: this.dirty } : null;
  }

  /** The open file's pictures, each with its whole SVG, for the Docs tab. */
  async docsStatus(): Promise<DocsStatus | null> {
    const file = this.docsFile();
    return file ? this.api.docsStatus(file.handle, true) : null;
  }

  /** Calls `listener` after any write to a file's pictures — a Publish, or a save's redraw. */
  onDocsWritten(listener: (handle: Handle) => void): () => void {
    return this.docs.onWritten(listener);
  }

  /**
   * Writes the picture beside the open file. Unsaved changes are saved first — the picture must show
   * what the file beside it holds — and it is drawn from exactly the text that was saved.
   */
  async publishDocs(settings: DocsSettings, imageName: string, fresh = false): Promise<DocsPublished> {
    if (this.docsFile()?.dirty) await this.save();
    const session = this.session;
    const text = this.savedText;
    if (session.kind !== 'file' || text === null) throw new Error('Save the diagram to a file first.');
    if (this.dirty) throw new Error(`Save ${session.name}.draftcanvas first, so the picture matches it.`);
    // Through the publisher's queue, so the redraw that save just asked for (with the settings
    // already on disk) lands first and this one, with the person's choices, lands last.
    return this.docs.publish(session.handle, session.name, text, settings, imageName, fresh);
  }

  async pickDocsMarkdown(): Promise<MarkdownFile | null> {
    const file = this.docsFile();
    return file ? this.api.docsPickMarkdown(file.handle) : null;
  }

  addToMarkdown(markdown: Handle, text: string, expectedStamp: string): Promise<MarkdownSaveResult> {
    return this.api.docsAddToMarkdown(markdown, text, expectedStamp);
  }

  async revealDocsImage(name: string): Promise<void> {
    const file = this.docsFile();
    if (file) await this.api.docsReveal(file.handle, name);
  }

  saveAs(): Promise<void> {
    return this.saving ?? this.startSaving(this.saveAsNow());
  }

  private async saveAsNow(): Promise<void> {
    // See `saveNow`'s comment on why this is captured before anything here awaits.
    const waitForRename = this.renaming;
    await this.flushApp();
    if (waitForRename) await waitForRename;
    if (this.holdsNothing) return;
    await this.guard('Couldn’t save', () => this.saveAsFlow());
  }

  /** Save As for a file, and the first Save of a Quick Draft or a pending canvas. */
  private async saveAsFlow(): Promise<void> {
    const session = this.session;
    const text = this.latestText ?? this.savedText;
    if (session.kind === 'none' || session.kind === 'guest' || text === null) return;
    const saved = await this.api.saveAs(
      this.suggestedName(text),
      encoder.encode(text),
      session.kind === 'pending' ? { projectHandle: session.project, relPath: session.relPath } : undefined,
      // A draft's connected sources go to the file this save makes, in the shell, with the save.
      session.kind === 'file' ? undefined : session.id,
    );
    if (saved && this.session === session) await this.becomeFile(saved, text);
    else if (saved) this.ui.notify(`Saved ${saved.name}.draftcanvas.`);
  }

  /**
   * "Move into Project…": a Quick Draft becomes a file in a project folder, without a dialog — the one
   * named, or the most recent, or one picked now.
   */
  async moveIntoProject(handle?: Handle): Promise<void> {
    await this.flushApp();
    if (this.session.kind !== 'quick') return;
    await this.swap('Couldn’t move the draft', async () => {
      // Checked again in turn: something queued ahead of this (an open, a Save As) may have replaced the draft.
      if (this.session.kind !== 'quick') return;
      const project = this.projects.find((candidate) => candidate.info.handle === handle)?.info ?? this.projects[0]?.info ?? (await this.pickProject());
      const text = this.latestText ?? this.savedText;
      // The folder dialog above can stay open while a Save As, which runs outside the turn, makes it a file.
      if (!project || text === null || this.session.kind !== 'quick') return;
      const saved = await this.api.projectSaveNew(project.handle, this.suggestedName(text), encoder.encode(text), this.session.id);
      await this.becomeFile(saved, text);
      await this.scanProjects([project.handle], { again: true });
    });
  }

  private async becomeFile(saved: SavedAs, text: string): Promise<void> {
    const before = this.session;
    const historyBefore = historyKeyOf(before);
    this.session = {
      kind: 'file',
      handle: saved.handle,
      name: saved.name,
      displayPath: saved.displayPath,
      stamp: saved.stamp,
      readOnly: false,
      recoveryId: `f_${uuid()}`,
    };
    this.savedText = text;
    void this.docs.refresh(saved.handle, saved.name, text);
    // A draft saved to a file is the same working copy: its history goes with it. Save As of a file is
    // a new copy: history asks whether it continues the original's (ADR-2).
    const historyAfter = historyKeyOf(this.session);
    if (historyBefore && historyAfter) {
      if (before.kind === 'file') void attachHistory(historyAfter);
      else void rebindHistoryCopy(historyBefore, historyAfter);
    }
    // The same goes for what the draft was connected to: it is the file's now, in the shell and in
    // what this device keeps. Before the draft's recovery entry goes, which ends a draft's
    // connections. A file saved as another file is a new copy, connected to nothing.
    if (before.kind === 'quick' || before.kind === 'pending') await this.carrySources(before);
    // A file saved as another file: whatever this device kept for a file that was at that path is not its.
    // Saved over itself it is the same file still, and keeps what it had.
    else if (before.kind === 'file' && before.displayPath !== saved.displayPath) {
      await removeDiagramSources(sourceKeyOf({ kind: 'file', path: saved.displayPath })).catch(() => undefined);
      this.claimSources(text);
    }
    // A chooser can stay open while an agent or another app event updates the diagram. Only the
    // captured snapshot was written; newer edits must stay dirty and gain recovery under the new file.
    this.latestText ??= text;
    this.edited = this.latestText !== text;
    this.clearSnapshotTimer();
    this.outside = null;
    if (before.kind === 'quick' || before.kind === 'pending') await this.discardForGood(before.id);
    else if (before.kind === 'file') await this.discardForGood(before.recoveryId);
    if (this.edited) this.scheduleSnapshot();
    this.publish();
    void this.refreshRecents();
    void this.refreshRecovery();
  }

  /**
   * A draft became a file. The shell carried what it was connected to with the save itself; what
   * this device keeps of those sources follows here. Never stops a save.
   */
  private async carrySources(draft: Extract<Session, { kind: 'quick' | 'pending' }>): Promise<void> {
    const from = sourceDocumentOf(draft);
    const to = sourceDocumentOf(this.session);
    try {
      if (from && to) await moveDiagramSources(from.key, to.key);
    } catch (error) {
      logDiagnostic(error, { operation: 'desktop-sources-follow' });
    }
  }

  /**
   * For connecting a source to a draft: the shell keeps a draft's connections with its recovery
   * copy and takes no draft it has no copy of, so there has to be one. A draft nobody has typed
   * in has none yet.
   */
  async keepDraftForSources(): Promise<void> {
    const session = this.session;
    if (session.kind !== 'quick' && session.kind !== 'pending') return;
    const text = this.latestText ?? this.savedText;
    if (text === null) return;
    await this.api.recoveryWrite(session.id, { kind: 'quick' }, titleOf(text) ?? QUICK_DRAFT_TITLE, encoder.encode(text));
  }

  private suggestedName(text: string): string {
    try {
      const title = (JSON.parse(text) as { metadata?: { title?: unknown } }).metadata?.title;
      if (typeof title === 'string' && title.trim()) return fileNameFor(title, '');
    } catch {
      // A document that won't parse has no title to offer.
    }
    return QUICK_DRAFT_TITLE;
  }

  /** "Revert to Saved…": the file's own contents replace what is on screen. */
  async revert(): Promise<void> {
    const session = this.session;
    if (session.kind !== 'file') return;
    await this.swap('Couldn’t revert', async () => {
      // The page posts its edits on a short timer; one still pending would read as clean here and
      // be reverted without asking.
      await this.flushApp();
      if (this.dirty) {
        const choice = await this.api.ask(
          `Revert to the saved ${session.name}?`,
          'Changes you made since you last saved it will be lost.',
          ['Revert', 'Cancel'],
        );
        if (choice !== 0) return;
      }
      await this.reload(session);
    });
  }

  /**
   * Replaces what is on screen with the file's contents. With `onlyIfCurrent` (a change noticed on
   * disk, not Revert) a file whose content is still what is on screen is not reloaded: `'same'`.
   */
  private async reload(session: Extract<Session, { kind: 'file' }>, onlyIfCurrent?: () => boolean): Promise<boolean | 'same'> {
    const opened = await this.api.openHandle(session.handle);
    if (onlyIfCurrent) {
      await this.flushApp();
      if (!onlyIfCurrent()) return false;
      // Only the timestamp moved (a sync client, a checkout of the same content, `touch`): the stamp
      // check can't tell that from an edit, but the content can. Reloading would announce an outside
      // change that never happened and drop the person's undo history.
      if (this.savedText !== null && contentOf(opened.text) === contentOf(this.savedText)) {
        session.stamp = opened.stamp;
        session.readOnly = opened.readOnly;
        return 'same';
      }
    }
    if (!deserializeDocument(opened.text).ok) {
      await this.api.showError(`Draft Canvas couldn’t read ${opened.name}.draftcanvas`, 'What is on disk is not a valid diagram, so what is on screen was left as it is.');
      return false;
    }
    await this.discard(session.recoveryId);
    if (onlyIfCurrent) {
      await this.flushApp();
      if (!onlyIfCurrent()) {
        // An edit arriving during recovery cleanup still needs its own recoverable copy.
        if (this.session === session && this.dirty) this.scheduleSnapshot();
        return false;
      }
    }
    session.stamp = opened.stamp;
    session.readOnly = opened.readOnly;
    this.edited = false;
    this.load(opened.text, opened.name, { baseline: true });
    this.publish();
    // A change noticed on disk (a pull, another editor) is recorded as one revision from outside.
    if (onlyIfCurrent) noteExternalChange();
    return true;
  }

  async reveal(): Promise<void> {
    if (this.session.kind !== 'file') return;
    const handle = this.session.handle;
    await this.guard('Couldn’t show the file', () => this.api.reveal(handle));
  }

  /** "Rename file…" from the menu, for the file that's open right now. */
  async renameOpenFile(newStem: string): Promise<RenamedFile> {
    if (this.session.kind !== 'file') throw new DesktopError('InvalidHandle', 'Nothing is open to rename.');
    return this.renameFile(this.session.handle, newStem);
  }

  /** "Show in folder" from the Library, for a project's file that's only ever been listed, not opened. */
  async revealProjectFile(project: Handle, relPath: string): Promise<void> {
    await this.guard('Couldn’t show the file', async () => this.api.reveal(await this.api.projectGrantFile(project, relPath)));
  }

  /** "Rename file…" from Find a Diagram, for a file that's only ever been scanned, not opened. */
  async renameProjectFile(project: Handle, relPath: string, newStem: string): Promise<RenamedFile> {
    const handle = await this.api.projectGrantFile(project, relPath);
    const source = this.projects.find((candidate) => candidate.info.handle === project);
    const renamed = await this.renameFile(handle, newStem, source ? `${source.info.displayPath}/${relPath}` : relPath);
    // The project's listing still names the old file — and opening that tile would look for a path
    // that's gone. Listed again before the dialog closes, so the tile it returns to is the new one.
    await this.scanProjects([project], { again: true });
    return renamed;
  }

  /** "Rename file…": changes a file's name in place. `handle` need not be the open document's — Find a
   * Diagram can rename any file it has a handle for, open or not. */
  async renameFile(handle: Handle, newStem: string, fromPath?: string): Promise<RenamedFile> {
    return this.relocate(handle, () => this.api.renameFile(handle, newStem), fromPath);
  }

  /** "Move to Project…" from the menu, for the file that's open right now. */
  async moveOpenFile(project: Handle, options?: { keepBoth?: boolean }): Promise<MovedFile> {
    if (this.session.kind !== 'file') throw new DesktopError('InvalidHandle', 'Nothing is open to move.');
    return this.moveFile(this.session.handle, this.session.displayPath, project, options);
  }

  /** "Move to Project…" from Find a Diagram, for a file that's only ever been scanned, not opened. */
  async moveProjectFile(from: Handle, relPath: string, project: Handle, options?: { keepBoth?: boolean }): Promise<MovedFile> {
    const handle = await this.api.projectGrantFile(from, relPath);
    const source = this.projects.find((candidate) => candidate.info.handle === from);
    return this.moveFile(handle, source ? `${source.info.displayPath}/${relPath}` : relPath, project, options);
  }

  /**
   * "Move to Project…": moves a file into a project's top folder. `fromPath` is where it was, so the
   * project it left is listed again along with the one it went to — every other listing stays as it is.
   * A name already taken there rejects with `AlreadyExists` for the caller to ask about; `keepBoth` is
   * the answer that takes the next free name.
   */
  async moveFile(handle: Handle, fromPath: string, project: Handle, { keepBoth = false }: { keepBoth?: boolean } = {}): Promise<MovedFile> {
    const moved = await this.relocate(handle, () => this.api.projectMoveFile(handle, project, keepBoth), fromPath);
    const left = this.projects.filter(
      (candidate) => candidate.status === 'ready' && [`${candidate.info.displayPath}/`, `${candidate.info.displayPath}\\`].some((root) => fromPath.startsWith(root)),
    );
    // Listed again before this resolves, so the tile a dialog or drop returns to is already the new one.
    await this.scanProjects([...new Set([project, ...left.map((candidate) => candidate.info.handle)])], { again: true });
    const destination = this.projects.find((candidate) => candidate.info.handle === project)?.info.name ?? 'the project';
    this.ui.notify(`“${moved.name}” is now in ${destination}.`, {
      label: 'Show',
      run: () => void this.guard('Couldn’t show the file', () => this.api.reveal(moved.handle)),
    });
    return moved;
  }

  /**
   * Renames and moves alike: the file's path changes under a new handle. Waits for a save already in
   * flight first, so the change never lands mid-write; a save or autosave that starts while this is
   * running waits for it in turn (`renaming`, checked at the top of `saveNow`/`saveAsNow`/`snapshotNow`),
   * so a delayed write can never recreate the file at its old path. Application state — the open
   * session's handle, name and path — is only ever touched after the filesystem change has succeeded.
   */
  private async relocate<T extends { handle: Handle; name: string; displayPath: string }>(handle: Handle, change: () => Promise<T>, fromPath?: string): Promise<T> {
    // `this.renaming` must be set before anything here awaits, in the same tick this is called on —
    // otherwise a `save()` issued right after this returns could run its own "wait for a rename"
    // check before this has had a chance to record that one is starting.
    const waitFor = this.saving;
    const task = (async (): Promise<T> => {
      if (waitFor) await waitFor;
      // Docs pictures keep their place: the Markdown points at them there. Looked at before the move
      // so the person can be told the link ended, rather than finding out from a stale README.
      const before = this.session.kind === 'file' && this.session.handle === handle ? this.session : null;
      const location = before?.displayPath ?? fromPath;
      const name = before?.name ?? (location ? fileStem(location) : null);
      const status = name ? await this.api.docsStatus(handle).catch(() => null) : null;
      const changed = await change();
      const pictures = status && name ? picturesOf(status.images, name) : [];
      const sameFile = changed.displayPath === location || (changed.handle === handle && changed.name === name);
      if (pictures.length > 0 && !sameFile) {
        const first = pictures[0]!.name;
        const what = pictures.length === 1 ? `${first} stayed` : `${first} and ${pictures.length - 1} more ${pictures.length === 2 ? 'picture' : 'pictures'} stayed`;
        this.ui.notify(`${what} where your Markdown points and no longer follow${pictures.length === 1 ? 's' : ''} this diagram. Publish again in Use in docs to give it ${pictures.length === 1 ? 'a picture' : 'pictures'} of its own.`);
      }
      if (this.session.kind === 'file' && this.session.handle === handle) {
        const historyBefore = historyKeyOf(this.session);
        const sourcesBefore = sourceDocumentOf(this.session);
        this.session = { ...this.session, handle: changed.handle, name: changed.name, displayPath: changed.displayPath };
        // Renamed or moved from here: the same diagram, so its history follows it.
        const historyAfter = historyKeyOf(this.session);
        if (historyBefore && historyAfter) void rebindHistoryCopy(historyBefore, historyAfter);
        // The shell carried the file's connections itself when it moved it; what this device keeps
        // of them follows here.
        const sourcesAfter = sourceDocumentOf(this.session);
        if (sourcesBefore && sourcesAfter) void moveDiagramSources(sourcesBefore.key, sourcesAfter.key);
        this.publish();
        // The recovery copy names the file by its old handle and path, and a crash now would offer it
        // back for a file that is no longer there. Rewritten once this change is over (it waits for it).
        if (this.dirty) void this.snapshotNow();
      }
      void this.refreshRecents();
      return changed;
    })();
    this.renaming = task.then(
      () => undefined,
      () => undefined,
    );
    try {
      return await task;
    } finally {
      this.renaming = null;
    }
  }

  // ─── Leaving the open document ──────────────────────────────────────────────────────

  /**
   * Settles the open document before another takes its place: a Quick Draft is kept (it stays on
   * Home), a file with unsaved changes asks. Returns false if the user changed their mind.
   */
  private async settleBeforeLeaving(): Promise<boolean> {
    await this.flushApp();
    const session = this.session;
    if (session.kind === 'none') return true;
    // A joined copy is the owner's: nothing of it is this app's to keep — but changes that haven't
    // reached the owner yet would be lost by leaving, and that is said first.
    if (session.kind === 'guest') return this.mayLeaveGuest();
    if (session.kind === 'quick' || session.kind === 'pending') {
      if (this.edited) await this.snapshotNow(true);
      else await this.discard(session.id);
      return true;
    }
    // Still loading what is saved (a revert, a reload): nothing in it to ask about.
    if (!this.dirty || this.loading) {
      await this.discardCleanSnapshot();
      return true;
    }
    const choice = await this.api.ask(
      `Save the changes to ${session.name}.draftcanvas?`,
      'Your changes will be lost if you don’t save them.',
      ['Save', 'Don’t Save', 'Cancel'],
    );
    if (choice === 2) return false;
    if (choice === 0) {
      await this.save();
      // A save that was cancelled or failed leaves the file dirty: the user is not done with it.
      return !this.dirty;
    }
    await this.discardForGood(session.recoveryId);
    return true;
  }

  /**
   * Makes way for a live session's copy, joined from someone else: whatever is open is settled first
   * (a file with unsaved changes asks, as leaving it always does), then the shell holds nothing, so no
   * edit of the joined copy can reach any file, recovery entry or history here. False when the person
   * chose to stay with what they had (Cancel), and then nothing is opened over it.
   *
   * Called only when the owner's copy has arrived, not while knocking: until then the canvas on screen
   * is still the person's own, and its edits must still be kept.
   */
  async enterGuest(): Promise<boolean> {
    this.store.getSnapshot().explorerSave?.cancel();
    let entered = false;
    await this.swap('Couldn’t open the live session', async () => {
      if (!(await this.settleBeforeLeaving())) return;
      // A new number, so anything still on its way from what was open is recognised as stale.
      this.seq += 1;
      this.session = { kind: 'guest' };
      this.savedText = null;
      this.latestText = null;
      this.edited = false;
      this.outside = null;
      this.clearSnapshotTimer();
      this.snapshotFirstAt = null;
      this.publish();
      entered = true;
    });
    return entered;
  }

  /**
   * Leaving a joined copy: asked only when changes made here haven't reached the owner — in a session
   * still running, or one that ended with them unsent. Keep a copy keeps them.
   */
  async mayLeaveGuest(): Promise<boolean> {
    const waiting = useCollabStore.getState().unconfirmed;
    if (this.session.kind !== 'guest' || waiting <= 0) return true;
    const choice = await this.api.ask(
      'Leave the live session’s copy?',
      `${waiting === 1 ? 'One change hasn’t' : `${waiting} changes haven’t`} reached the owner and will be lost. Keep a copy first to keep them.`,
      ['Leave', 'Cancel'],
    );
    return choice === 0;
  }

  /**
   * A joined copy that never made it onto the screen (the editor couldn't load, or something newer
   * took its place) after the open file was settled: back to Home, so the canvas never shows a
   * diagram the shell holds nothing of.
   */
  abandonGuest(): void {
    if (this.session.kind !== 'guest') return;
    const command: CommandMessage = { type: 'draft-canvas:command', command: 'close' };
    this.link.deliver(command);
    this.seq += 1;
    this.onClosed();
  }

  /** Whether the canvas holds nothing of this shell's: Home, or a joined live session's copy. */
  private get holdsNothing(): boolean {
    return this.session.kind === 'none' || this.session.kind === 'guest';
  }

  /** Back to Home from the open document. */
  async returnHome(): Promise<void> {
    if (this.session.kind === 'none') return;
    await this.swap('Couldn’t close the document', async () => {
      if (!(await this.settleBeforeLeaving())) return;
      const command: CommandMessage = { type: 'draft-canvas:command', command: 'close' };
      this.link.deliver(command);
    });
  }

  private onClosed(): void {
    this.session = { kind: 'none' };
    this.savedText = null;
    this.latestText = null;
    this.edited = false;
    this.clearSnapshotTimer();
    this.publish();
    void this.refreshRecents();
    void this.refreshRecovery();
    void this.refreshProjects();
  }

  // ─── Recovery snapshots ─────────────────────────────────────────────────────────────

  private get recoveryId(): string | null {
    if (this.session.kind === 'quick' || this.session.kind === 'pending') return this.session.id;
    return this.session.kind === 'file' ? this.session.recoveryId : null;
  }

  private scheduleSnapshot(): void {
    if (!this.dirty) {
      // Back to what is saved (an undo, or an edit and its reverse): nothing is left to recover.
      this.clearSnapshotTimer();
      this.snapshotFirstAt = null;
      void this.discardCleanSnapshot();
      return;
    }
    const now = this.clock.now();
    this.snapshotFirstAt ??= now;
    this.clearSnapshotTimer();
    const wait = Math.min(SNAPSHOT_QUIET_MS, Math.max(0, SNAPSHOT_MAX_MS - (now - this.snapshotFirstAt)));
    this.snapshotTimer = this.clock.setTimeout(() => void this.snapshotNow(), wait);
  }

  private clearSnapshotTimer(): void {
    if (this.snapshotTimer !== null) this.clock.clearTimeout(this.snapshotTimer);
    this.snapshotTimer = null;
  }

  /** Writes the working copy into the app's data folder. The user's file is never touched here. */
  private snapshotNow(required = false): Promise<void> {
    this.clearSnapshotTimer();
    this.snapshotFirstAt = null;
    // One write at a time, each reading the text when its turn comes. Two could finish in either
    // order on the app's blocking threads: a timer's write still in flight at quit landed after
    // quit's newer one, and the recovery copy lost the last edits.
    const write = this.snapshotWrites.then(() => this.writeSnapshot(required));
    this.snapshotWrites = write.catch(() => undefined);
    return write;
  }

  private async writeSnapshot(required: boolean): Promise<void> {
    if (this.renaming) await this.renaming;
    const session = this.session;
    const id = this.recoveryId;
    const text = this.latestText;
    if (session.kind === 'none' || session.kind === 'guest' || !id || text === null || !this.dirty) return;
    try {
      const fileless = session.kind === 'quick' || session.kind === 'pending';
      await this.api.recoveryWrite(
        id,
        fileless ? { kind: 'quick' } : { kind: 'file', handle: session.handle, baseStamp: session.stamp },
        fileless ? (titleOf(text) ?? QUICK_DRAFT_TITLE) : this.displayName,
        encoder.encode(text),
      );
      if (this.session === session) this.setSnapshotFailing(false);
      if (!fileless) {
        this.snapshotHeld = id;
        // Undone back to what is saved while the copy was being written.
        if (this.session === session && !this.dirty) await this.discardCleanSnapshot();
      }
    } catch (error) {
      // Said in the canvas's corner, never in a dialog, and tried again whether or not anyone edits:
      // only logged, a full disk left a Quick Draft (which has no other copy) and a file's unsaved
      // changes with nothing behind them, and nobody knew until a crash showed it.
      if (this.session === session) {
        this.setSnapshotFailing(true);
        if (this.snapshotTimer === null) this.snapshotTimer = this.clock.setTimeout(() => void this.snapshotNow(), SNAPSHOT_RETRY_MS);
      }
      // Background snapshots must not interrupt drawing. Before leaving a draft, the copy is required.
      if (required) throw error;
      logDiagnostic(error, { operation: 'desktop-snapshot' });
    }
  }

  private setSnapshotFailing(failing: boolean): void {
    if (this.snapshotFailing === failing) return;
    this.snapshotFailing = failing;
    this.publish();
  }

  /** Drops the open file's recovery copy once it holds nothing the file doesn't. Quick Drafts keep
   * theirs: a draft that was drawn on stays on Home even when undone back to blank. */
  private async discardCleanSnapshot(): Promise<void> {
    const session = this.session;
    if (session.kind !== 'file' || this.dirty || this.snapshotHeld !== session.recoveryId) return;
    await this.discard(session.recoveryId);
  }

  /**
   * Drops a recovery copy nobody will write again: changes turned down, or a draft that is a file now.
   * A write still under way landed after the discard and kept what had just been let go of, to be
   * offered back on the next open. Never from inside a write (`discardCleanSnapshot`), which would
   * wait for itself.
   */
  private async discardForGood(id: string): Promise<void> {
    this.clearSnapshotTimer();
    await this.snapshotWrites;
    // A write that failed asks for another try.
    this.clearSnapshotTimer();
    await this.discard(id);
  }

  private async discard(id: string): Promise<void> {
    const held = this.snapshotHeld === id;
    if (held) this.snapshotHeld = null;
    try {
      await this.api.recoveryDiscard(id);
    } catch (error) {
      logDiagnostic(error, { operation: 'desktop-recovery-discard' });
      // Still there, so still to be dropped the next time the file holds everything it does
      // (`discardCleanSnapshot`). Forgotten here, a copy that outlived a save was offered as
      // "unsaved changes" on the file's next open, older than the file. Keeping more than was
      // asked is the safe way for this to fail, so it is not said on screen.
      if (held && this.snapshotHeld === null && this.recoveryId === id) this.snapshotHeld = id;
    }
    // Asked only for a draft: a file's recovery copy keeps nothing of its own, and waits for nothing.
    if (id.startsWith('q_')) await this.forgetDraftSources(id);
  }

  /**
   * A draft that is gone takes with it what this device kept of its connected sources: their
   * snapshots, decisions and keys. (The shell lets go of the folders itself, with the recovery
   * copy.) A draft saved to a file had all of it moved to the file first.
   */
  private async forgetDraftSources(id: string): Promise<void> {
    if (!id.startsWith('q_')) return;
    await removeDiagramSources(sourceKeyOf({ kind: 'draft', recoveryId: id })).catch(() => undefined);
  }

  // ─── Quit, focus ────────────────────────────────────────────────────────────────────

  /**
   * The user asked to quit, or to restart into an update. Anything unsaved is snapshotted first, so
   * this only ever waits on a question about a named file — a Quick Draft never asks. On macOS the
   * Dock's Quit, logging out and shutting down arrive here as well (the shell's `terminate.rs`). A
   * Windows shutdown never does: the shell doesn't get to wait then, and the snapshot is what
   * covers it.
   */
  private async onQuitRequested(reason: 'quit' | 'update'): Promise<void> {
    try {
      // At once, before the flush and the recovery copy: those can outlast the shell's first timeout,
      // and a page it hears nothing from is taken for a hung one and quit without its Save prompt.
      await this.api.quitAck('working');
      await this.flushApp();
      const session = this.session;
      if (session.kind === 'none') return void (await this.api.quitAck('ready'));
      if (session.kind === 'guest') {
        // Nothing of the owner's diagram is this app's to keep — but changes not yet sent to the owner
        // would be lost by quitting, and that is said before it happens.
        if (useCollabStore.getState().unconfirmed > 0) await this.api.quitAck('prompting');
        return void (await this.api.quitAck((await this.mayLeaveGuest()) ? 'ready' : 'cancel'));
      }
      if (session.kind === 'quick' || session.kind === 'pending') {
        try {
          if (this.edited) await this.snapshotNow(true);
        } catch (error) {
          await this.api.quitAck('cancel');
          await this.api.showError('Couldn’t keep the draft', describe(error)).catch(() => {});
          return;
        }
        return void (await this.api.quitAck('ready'));
      }
      // Still loading what is saved: nothing has been edited, so nothing to keep or ask about.
      if (this.loading) return void (await this.api.quitAck('ready'));
      if (this.dirty) await this.snapshotNow();
      if (!this.dirty) {
        await this.discardCleanSnapshot();
        return void (await this.api.quitAck('ready'));
      }
      await this.api.quitAck('prompting');
      const choice = await this.api.ask(
        reason === 'update'
          ? `Save the changes to ${session.name}.draftcanvas before updating?`
          : `Save the changes to ${session.name}.draftcanvas?`,
        reason === 'update'
          ? 'Draft Canvas restarts to finish the update. Your changes will be lost if you don’t save them.'
          : 'Your changes will be lost if you don’t save them.',
        ['Save', 'Don’t Save', 'Cancel'],
      );
      if (choice === 2) return void (await this.api.quitAck('cancel'));
      if (choice === 0) {
        await this.save();
        return void (await this.api.quitAck(this.dirty ? 'cancel' : 'ready'));
      }
      await this.discardForGood(session.recoveryId);
      await this.api.quitAck('ready');
    } catch (error) {
      logDiagnostic(error, { operation: 'desktop-quit' });
      await this.api.quitAck('ready').catch(() => {});
    }
  }

  /**
   * Focus or a native notification: reconcile the file, or refresh the project list on Home. `only`
   * is the projects a notification named; coming back to the window names none and looks at all.
   */
  private async onFocus(only?: readonly Handle[]): Promise<void> {
    if (this.session.kind === 'none') {
      // Every listed project is scanned again, so not for a window in the tray or minimized, which
      // can't show the result: its watched folders kept it rescanning for every file touched there.
      // Once, when it is shown again, instead.
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        if (!this.rescanWhenShown) {
          this.rescanWhenShown = true;
          const shown = () => {
            if (document.visibilityState === 'hidden') return;
            document.removeEventListener('visibilitychange', shown);
            this.rescanWhenShown = false;
            if (this.session.kind === 'none') void this.refreshProjects();
          };
          document.addEventListener('visibilitychange', shown);
        }
        return;
      }
      await this.refreshProjects(only);
      return;
    }
    try {
      await this.syncWithDisk();
    } catch (error) {
      logDiagnostic(error, { operation: 'desktop-check-stamp' });
    }
  }

  /**
   * Has the open file changed on disk since it was read? A clean document is reloaded; one with unsaved
   * edits is marked as changed outside (the status bar says so, and ⌘S asks). Asked on focus, and by
   * every agent request that reads or changes the open document — agents usually work while this window
   * is in the background, so waiting for focus handed them the copy from before a `git pull`, and
   * their edits then landed on it.
   */
  private async syncWithDisk(): Promise<'unchanged' | 'reloaded' | 'changed' | 'missing'> {
    const session = this.session;
    if (session.kind !== 'file' || this.saving) return 'unchanged';
    const stamp = session.stamp;
    const seq = this.seq;
    const current = () => this.session === session && this.seq === seq && session.stamp === stamp && !this.saving;
    const check = await this.api.checkStamp(session.handle, stamp);
    if (!current()) return 'unchanged';
    if (check === 'unchanged') {
      // Back where it was opened from (moved away and back, a branch switched and switched back).
      if (this.outside) {
        this.outside = null;
        this.publish();
      }
      return 'unchanged';
    }
    // What the page has typed but not yet posted counts: judged without it, `dirty` could still read
    // false and a reload would replace an edit that was on screen. Settled only now, though: disk
    // events, window focus and every agent request ask, for the echo of our own save and for any file
    // touched in a watched folder, and settling blurs the field the person is typing in — mid-word,
    // with the next key a canvas shortcut. Only a file that really changed needs it.
    await this.flushApp();
    if (!current()) return 'unchanged';
    if (check === 'changed' && !this.dirty) {
      // A notification can arrive while the person is typing or switching files. Re-check after
      // each async read/cleanup, including edits still waiting in the renderer's fields.
      const reloaded = await this.reload(session, () => current() && !this.dirty);
      if (reloaded === 'same') {
        this.outside = null;
        this.publish();
        return 'unchanged';
      }
      if (reloaded) {
        this.ui.notify(`${session.name}.draftcanvas was changed outside Draft Canvas, so it was reloaded.`);
        return 'reloaded';
      }
      if (!current()) return 'unchanged';
    }
    if (check === 'changed' && this.dirty && (await this.adoptUnchangedContent(session, current))) return 'unchanged';
    if (!current()) return 'unchanged';
    if (this.outside !== check) {
      this.outside = check;
      this.publish();
      if (check === 'missing') this.ui.notify(`${session.name}.draftcanvas was moved or deleted. Save As… keeps your work.`);
    }
    return check;
  }

  /**
   * Unsaved edits over a file whose timestamp moved but whose content is still what they were made
   * on (a sync client, a checkout of the same commit, `touch`): nothing changed outside, so the new
   * stamp is adopted, as `reload` does for a clean file. Without this every agent change was refused
   * as `DOCUMENT_BUSY` and ⌘S asked about a conflict that wasn't there. Returns whether it adopted.
   */
  private async adoptUnchangedContent(session: Extract<Session, { kind: 'file' }>, current: () => boolean): Promise<boolean> {
    const saved = this.savedText;
    if (saved === null) return false;
    let opened: OpenedDoc;
    try {
      opened = await this.api.openHandle(session.handle);
    } catch {
      // Unreadable now: judged by its stamp alone, as before.
      return false;
    }
    if (!current() || this.savedText !== saved || contentOf(opened.text) !== contentOf(saved)) return false;
    session.stamp = opened.stamp;
    session.readOnly = opened.readOnly;
    this.outside = null;
    this.publish();
    // The recovery copy records the stamp its edits were made on; a crash now would offer it as made
    // on an older file and ask which copy to keep.
    if (this.dirty) this.scheduleSnapshot();
    return true;
  }

  // ─── Projects, recents, settings ────────────────────────────────────────────────────

  explorerOpen(startIn?: StartLocation) { return this.api.explorerOpen(startIn); }
  explorerList(session: string, handle: Handle, showHidden: boolean, query: string, offset = 0) {
    return this.api.explorerList(session, handle, showHidden, query, offset);
  }
  explorerCreateFolder(session: string, handle: Handle, name: string) { return this.api.explorerCreateFolder(session, handle, name); }
  explorerPeek(session: string, handle: Handle) { return this.api.explorerPeek(session, handle); }
  explorerClose(session: string) { return this.api.explorerClose(session); }
  /** The same project picker from Home and the menu. */
  addProject(): void {
    this.store.getSnapshot().explorerSave?.cancel();
    this.store.update({ explorerMode: 'project' });
  }
  async explorerAddProject(session: string, handle: Handle) {
    const info = await this.api.explorerAddProject(session, handle);
    await this.bringForward(info);
    await this.refreshAgent();
    return info;
  }
  explorerOpenFile(session: string, handle: Handle): Promise<boolean> {
    // Keep document switches serialized, but let the explorer show errors inline and remain open
    // when the person cancels an unsaved-document prompt.
    const next = this.turn.then(async () => this.switchTo(await this.api.explorerOpenFile(session, handle)));
    this.turn = next.then(() => {}, () => {});
    return next;
  }

  /** Picks a folder and puts it first on the project list, scanned. */
  async pickProject(): Promise<ProjectInfo | null> {
    let info: ProjectInfo | null = null;
    await this.guard('Couldn’t add the project', async () => {
      info = await this.api.pickProject();
      if (info) await this.bringForward(info);
    });
    return info;
  }

  /** A project chosen from somewhere (an old Recent entry, Home): first on the list, scanned. */
  async openProject(handle: Handle): Promise<void> {
    await this.guard('Couldn’t open the project', async () => this.bringForward(await this.api.openProject(handle)));
  }

  /**
   * Takes a project off the list after asking, saying what stays: disconnecting is not deleting, and
   * the question is where a person reads that. What the library kept about its diagrams (pins,
   * collections) goes with the link, which is why it asks at all.
   */
  async disconnectProject(handle: Handle): Promise<void> {
    const project = this.projects.find((candidate) => candidate.info.handle === handle);
    if (!project) return;
    const choice = await this.api
      .ask(
        `Disconnect “${project.info.name}”?`,
        `Draft Canvas stops listing ${project.info.displayPath}. The folder and every diagram in it stay exactly where they are, and Add project brings it back.`,
        ['Disconnect', 'Cancel'],
      )
      .catch(() => 1);
    if (choice === 0) await this.forgetProject(handle);
  }

  /** Takes a project off the list. The folder and its files are left exactly as they are. */
  async forgetProject(handle: Handle): Promise<void> {
    await this.guard('Couldn’t remove the project', async () => {
      await this.api.projectForget(handle);
      this.setProjects(this.projects.filter((project) => project.info.handle !== handle));
    });
  }

  private get projects() {
    return this.store.getSnapshot().projects;
  }

  private setProjects(projects: ProjectState[]): void {
    this.store.update({ projects });
  }

  private async bringForward(info: ProjectInfo): Promise<void> {
    const known = this.projects.find((project) => project.info.handle === info.handle);
    this.setProjects([
      known ? { ...known, info } : { info, status: 'unscanned', files: [], truncatedDirs: [] },
      ...this.projects.filter((project) => project.info.handle !== info.handle),
    ]);
    await this.scanProjects([info.handle], { again: true });
  }

  /**
   * Lists the diagrams in these projects: names and dates only, never the diagrams themselves. A
   * project already listed isn't listed again unless `again`, so whatever shows a project can ask
   * for it freely. Two folders at a time: a slow drive holds up one lane, not the window.
   */
  async scanProjects(handles: Handle[], { again = false }: { again?: boolean } = {}): Promise<void> {
    const wanted = handles.filter((handle) => {
      const project = this.projects.find((candidate) => candidate.info.handle === handle);
      // A change that lands while its project is being listed may be one that listing missed (a
      // checkout spread over seconds): it is listed once more when that listing ends.
      if (project?.status === 'scanning' && again) this.rescanWanted.add(handle);
      return project && project.status !== 'scanning' && (again || project.status === 'unscanned');
    });
    if (wanted.length === 0) return;
    this.setProjects(this.projects.map((project) => (wanted.includes(project.info.handle) ? { ...project, status: 'scanning' } : project)));
    const queue = [...wanted];
    const lane = async () => {
      for (let handle = queue.shift(); handle !== undefined; handle = queue.shift()) {
        let next: Pick<ProjectState, 'status' | 'files' | 'truncatedDirs'>;
        try {
          const scan = scanOf(await this.api.projectScan(handle));
          next = { status: 'ready', files: scan.files, truncatedDirs: scan.truncatedDirs };
        } catch (error) {
          logDiagnostic(error, { operation: 'desktop-project-scan' });
          // Gone for now (an unplugged drive, a deleted checkout): still on the list, shown as missing.
          next = { status: 'missing', files: [], truncatedDirs: [] };
        }
        const done = handle;
        if (this.rescanWanted.delete(done)) {
          queue.push(done);
          continue;
        }
        this.listedAt.set(done, Date.now());
        // A listing that found what was already known keeps the list it had, by identity: whatever
        // follows a project's files (Home's tiles, the library's own scan) has nothing to do again.
        this.setProjects(
          this.projects.map((project) => (project.info.handle === done ? { ...project, ...next, files: sameFiles(project.files, next.files) ? project.files : next.files } : project)),
        );
      }
    };
    await Promise.all([lane(), lane()]);
  }

  /**
   * Every project that has been listed, listed again: after a save, or coming back to the window.
   * With `only` (the projects a disk change named), just those of them.
   */
  async refreshProjects(only?: readonly Handle[]): Promise<void> {
    const shown = this.projects.filter((project) => project.status !== 'unscanned' && (!only || only.includes(project.info.handle))).map((project) => project.info.handle);
    await this.scanProjects(shown, { again: true });
  }

  /**
   * A project came into view in the Library: listed again if it has not been lately. Watching covers
   * most changes, but not every folder (a project's share of watches is bounded) nor every drive
   * (network and cloud folders may tell nothing), so looking is what finds the rest, quietly and at
   * most once in `VISIT_FRESH_MS`. A listing reads names and dates, never a diagram.
   */
  visitProject(handle: Handle): void {
    const project = this.projects.find((candidate) => candidate.info.handle === handle);
    if (!project || project.status === 'scanning') return;
    if (Date.now() - (this.listedAt.get(handle) ?? 0) < VISIT_FRESH_MS) return;
    this.listedAt.set(handle, Date.now());
    void this.scanProjects([handle], { again: true });
  }

  /**
   * The text Home draws a tile's thumbnail from. Looking, never opening: nothing goes into Recent,
   * and anything that can't be looked at is `null` rather than an error — the tile shows a blank
   * sheet, and opening the file for real is what reports the problem.
   */
  async peek(
    target: { kind: 'recent'; handle: Handle } | { kind: 'project'; project: Handle; relPath: string } | { kind: 'draft'; id: string },
  ): Promise<string | null> {
    try {
      if (target.kind === 'draft') return await this.api.recoveryRead(target.id);
      if (target.kind === 'recent') return await this.api.peekDocument(target.handle);
      return await this.api.projectPeek(target.project, target.relPath);
    } catch {
      return null;
    }
  }

  // Like the rest of what Home and Settings ask for, these say why when the shell refuses: the callers
  // don't wait, and a refusal was an unhandled rejection, the radio or tile going back without a word.

  async forgetRecent(handle: Handle): Promise<void> {
    await this.guard('Couldn’t remove it from Recent', () => this.api.recentsRemove(handle));
    await this.refreshRecents();
  }

  async clearRecents(): Promise<void> {
    await this.guard('Couldn’t clear Recent', () => this.api.recentsClear());
    await this.refreshRecents();
  }

  async setCloseBehavior(closeBehavior: 'ask' | 'tray' | 'quit'): Promise<void> {
    await this.guard('Couldn’t change what closing the window does', async () => {
      this.store.update({ settings: await this.api.settingsSet({ closeBehavior }) });
    });
  }

  async setAutoCheckUpdates(autoCheckUpdates: boolean): Promise<void> {
    await this.guard('Couldn’t change checking for updates', async () => {
      this.store.update({ settings: await this.api.settingsSet({ autoCheckUpdates }) });
    });
  }

  /**
   * Which editor a connected source's file opens in: one of the shell's fixed list, `none` for off.
   * This asks; the shell decides. Naming a program, or another one, waits for the person to agree
   * in a dialog the shell raises, and resolves once they have answered: `confirmed` when the
   * setting is now what was asked for (turning it off always is), `declined` when it is as it was.
   */
  async setSourceEditor(sourceEditor: SourceEditor): Promise<'confirmed' | 'declined'> {
    let now: SourceEditor | undefined;
    await this.guard('Couldn’t change the editor source files open in', async () => {
      const settings = await this.api.settingsSet({ sourceEditor });
      this.store.update({ settings });
      now = settings.sourceEditor;
    });
    return now === sourceEditor ? 'confirmed' : 'declined';
  }

  /** What an earlier build left on this computer, or `null` when the shell couldn't say. */
  async installEvidence(): Promise<InstallEvidence | null> {
    try {
      return await this.api.installEvidence();
    } catch (error) {
      logDiagnostic(error, { operation: 'desktop-install-evidence' });
      return null;
    }
  }

  /** Copies from before 2.0, for Settings; `null` when they couldn't be counted. */
  async originalsSummary(): Promise<OriginalsSummary | null> {
    try {
      return await this.api.originalsSummary();
    } catch (error) {
      logDiagnostic(error, { operation: 'desktop-originals-summary' });
      return null;
    }
  }

  async revealOriginals(): Promise<void> {
    await this.guard('Couldn’t show the copies from before 2.0', () => this.api.originalsReveal());
  }

  /** Only from Settings, after the person confirmed it. Resolves to what is left. */
  async removeOriginals(): Promise<OriginalsSummary | null> {
    let left: OriginalsSummary | null = null;
    await this.guard('Couldn’t remove the copies from before 2.0', async () => {
      left = await this.api.originalsRemove();
    });
    return left ?? (await this.originalsSummary());
  }

  /** Where agent access stands: asked at start, by Settings → AI agents, and on the shell's
   *  `agent-changed`. */
  async refreshAgent(): Promise<void> {
    try {
      this.store.update({ agent: await this.api.agentStatus() });
    } catch (error) {
      logDiagnostic(error, { operation: 'desktop-agent-status' });
    }
  }

  /** Switch agent access, one folder's permission, or the connection secret; the shell answers
   *  with where things now stand. False when it couldn't (and the person has been told). */
  async configureAgent(patch: AgentPatch): Promise<boolean> {
    try {
      this.store.update({ agent: await this.api.agentConfigure(patch) });
      return true;
    } catch (error) {
      logDiagnostic(error, { operation: 'desktop-agent-configure' });
      this.ui.notify(`Couldn’t change agent access: ${describe(error)}`);
      return false;
    }
  }

  /** Where each one-click agent's setup stands. Asked when Settings shows it, not store-backed:
   *  finding Claude Code's or Gemini CLI's command can start a shell, so it isn't part of every status refresh. */
  async agentClients(): Promise<AgentClientSetup[]> {
    try {
      return await this.api.agentClients();
    } catch (error) {
      logDiagnostic(error, { operation: 'desktop-agent-clients' });
      return [];
    }
  }

  /** Adds Draft Canvas to an agent's MCP configuration. Null when it couldn't (and the person has
   *  been told why). */
  async connectAgentClient(client: AgentClient): Promise<AgentClientSetup | null> {
    try {
      return await this.api.agentConnectClient(client);
    } catch (error) {
      logDiagnostic(error, { operation: 'desktop-agent-connect-client' });
      this.ui.notify(describe(error));
      return null;
    }
  }

  /** Where the agent skill stands for Claude Code and for the agents sharing `~/.agents/skills`. Asked when Settings shows it. */
  async agentSkills(): Promise<AgentSkillSetup[]> {
    try {
      return await this.api.agentSkills();
    } catch (error) {
      logDiagnostic(error, { operation: 'desktop-agent-skills' });
      return [];
    }
  }

  /** Installs, updates or replaces the agent skill. Null when it couldn't (and the person has been told why). */
  async installAgentSkill(target: AgentSkillTarget): Promise<AgentSkillSetup | null> {
    try {
      return await this.api.agentInstallSkill(target);
    } catch (error) {
      logDiagnostic(error, { operation: 'desktop-agent-install-skill' });
      this.ui.notify(describe(error));
      return null;
    }
  }

  async removeAgentSkill(target: AgentSkillTarget): Promise<AgentSkillSetup | null> {
    try {
      return await this.api.agentRemoveSkill(target);
    } catch (error) {
      logDiagnostic(error, { operation: 'desktop-agent-remove-skill' });
      this.ui.notify(describe(error));
      return null;
    }
  }

  // ─── Proposal review (`src/ui/Editor/ProposalPanel.tsx`) ───────────────────────────────────────
  // Thin pass-throughs, not store-backed: a proposal's own lifecycle lives in `proposals.rs`, read
  // fresh by the panel each time rather than mirrored into desktop store state.

  /** Calls `listener` whenever proposals may have changed in the shell; returns how to stop. */
  onProposalsChanged(listener: () => void): () => void {
    this.proposalListeners.add(listener);
    return () => void this.proposalListeners.delete(listener);
  }

  async listProposals(diagramId?: string): Promise<Proposal[]> {
    return (await this.lookUpProposals(diagramId)) ?? [];
  }

  /** The proposals, or null when the shell couldn't say. */
  private async lookUpProposals(diagramId?: string): Promise<Proposal[] | null> {
    try {
      return await this.api.agentProposalList(diagramId);
    } catch (error) {
      logDiagnostic(error, { operation: 'desktop-agent-proposal-list' });
      return null;
    }
  }

  async getProposal(id: string): Promise<Proposal | null> {
    try {
      return await this.api.agentProposalGet(id);
    } catch (error) {
      logDiagnostic(error, { operation: 'desktop-agent-proposal-get' });
      return null;
    }
  }

  /** Durably records `pending → accepting` before any document commit is attempted. The caller
   *  (`ProposalPanel`) is the one place that goes on to actually commit — never this method. */
  beginAcceptProposal(id: string, version: number, diagramId: string, path: string[]): Promise<ProposalAction> {
    return this.api.agentProposalBeginAccept(id, version, diagramId, path);
  }

  /** Every surface that lists proposals hears of a resolution, wherever it was made: the shell doesn't
   *  announce one, and a list resolved elsewhere would otherwise keep showing it as waiting. */
  async resolveProposal(id: string, status: 'accepted' | 'rejected' | 'dismissed'): Promise<ProposalAction> {
    const action = await this.api.agentProposalResolve(id, status);
    for (const listener of this.proposalListeners) listener();
    return action;
  }

  /** Settings, at its AI agents page. */
  openAgentSettings(): void {
    this.store.update({ settingsOpen: true, settingsCategory: 'agents' });
  }

  // ─── Updates ────────────────────────────────────────────────────────────────────────
  // The shell decides everything; these only ask, and take the snapshot it answers with. A failure is
  // in the snapshot, worded for a person, so none of these throws at the interface.

  checkForUpdate(): Promise<void> {
    return this.updateStep(() => this.api.updateCheck(true));
  }

  downloadUpdate(): Promise<void> {
    return this.updateStep(() => this.api.updateDownload());
  }

  /** Asks the quit question first; when the answer is to go ahead, this process ends. */
  installUpdate(): Promise<void> {
    return this.updateStep(() => this.api.updateInstall());
  }

  dismissUpdate(): Promise<void> {
    this.store.update({ updateOpen: false });
    return this.updateStep(() => this.api.updateDismiss());
  }

  private async refreshUpdate(): Promise<void> {
    await this.updateStep(() => this.api.updateStatus());
  }

  private async updateStep(run: () => Promise<UpdateSnapshot>): Promise<void> {
    try {
      this.store.update({ update: await run() });
    } catch (error) {
      logDiagnostic(error, { operation: 'desktop-update' });
    }
  }

  private async refreshRecents(): Promise<void> {
    try {
      this.store.update({ recents: await this.api.recentsList() });
    } catch (error) {
      logDiagnostic(error, { operation: 'desktop-recents' });
    }
  }

  private async refreshRecovery(): Promise<void> {
    try {
      const open = this.recoveryId;
      // What is open on screen is not something to offer back.
      this.store.update({ recovery: (await this.api.recoveryList()).filter((entry) => entry.id !== open) });
    } catch (error) {
      logDiagnostic(error, { operation: 'desktop-recovery' });
    }
  }

  // ─── Errors ─────────────────────────────────────────────────────────────────────────

  /** `guard`, after every earlier swap of the open document has finished. */
  private swap(title: string, run: () => Promise<unknown>): Promise<void> {
    const next = this.turn.then(() => this.guard(title, run));
    this.turn = next;
    return next;
  }

  /** Runs one action, turning a refusal from the shell into a message a person can act on. */
  private async guard(title: string, run: () => Promise<unknown>): Promise<void> {
    try {
      await run();
    } catch (error) {
      logDiagnostic(error, { operation: 'desktop-action' });
      await this.api.showError(title, describe(error)).catch(() => {});
    }
  }
}
