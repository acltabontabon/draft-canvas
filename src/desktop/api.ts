/**
 * What the desktop shell (Rust) offers the app, one method per command. Nothing here imports Tauri:
 * the controller and its tests only ever see this interface, and `tauri/api.ts` is the one place
 * that turns each method into an `invoke`.
 *
 * The app never holds a file path it could hand back. Rust gives out opaque handles for the files
 * and folders the user picked, browsed in the explorer, or the OS opened, and only a handle is ever sent back — so a path
 * that didn't come from the user can't be read or written.
 */
import type { Snapshot as UpdateSnapshot, HostEvent as WireHostEvent } from './wire';
export type { UpdateInfo, Phase as UpdatePhase, Snapshot as UpdateSnapshot } from './wire';
/** The agent context is refined by the bridge protocol beyond Rust's JSON value envelope. */
export type HostEvent = Exclude<WireHostEvent, { type: 'agent-request' }> | (Omit<Extract<WireHostEvent, { type: 'agent-request' }>, 'args' | 'context'> & { args: Record<string, unknown>; context: AgentContext });
import type { CollabLanStarted, RelayShellState, DocsPublished, DocsStatus, MarkdownFile, MarkdownSaveResult, ExplorerStart, ExplorerDirectory, ExplorerLocation, ExplorerSaveResult, MovedFile, OpenedDoc, SavedAs, SaveResult, ProjectInfo, Scan as ProjectScan } from './wire';
export type { DocsImage, DocsPublished, DocsStatus, MarkdownFile, MarkdownSaveResult } from './wire';
export type { CollabLanStarted, RelayShellState, ExplorerSaveResult, ExplorerStart, ExplorerDirectory, ExplorerEntry, ExplorerLocation, MovedFile, OpenedDoc, SavedAs, SaveResult, ProjectInfo, ProjectFile, Scan as ProjectScan } from './wire';
import type { LibraryCachePut, LibraryCacheRecord, LibraryCleared, LibraryListing, LibraryMetaUpdated, LibraryPatch, LibraryPolicy, LibraryReadItem, LibraryRootState, ScanDelta as LibraryScanDelta } from './wire';
export type { DeskEntry, LibraryCacheRecord, LibraryCachePut, LibraryCleared, LibraryCollection, LibraryCoverage, LibraryCoverageState, LibraryDerived, LibraryFolio, LibraryListing, LibraryLocation, LibraryMetaUpdated, LibraryPatch, LibraryPolicy, LibraryReadItem, LibraryReadOutcome, LibraryRootState, ScanDelta as LibraryScanDelta, UserMeta as LibraryUserMeta } from './wire';

import type {
  Binding,
  CommitRecord,
  JournalRecord,
  LogQuery,
  Oid,
  RefEntry,
  RefName,
  RefUpdate,
  RefUpdateResult,
  RepoMeta,
  RepoUsage,
  SnapshotWrite,
  TagRecord,
  TagWrite,
} from '../evolution/contracts';
import type { ReadResult, RepoListing } from '../discovery/reader';

export type Handle = string;

/** What history maintenance did; `skipped: 'journal'` while an operation is still open. */
export interface HistoryMaintainOutcome {
  skipped: 'journal' | null;
  pruned: number;
}

export type AppErrorKind =
  | 'NotFound'
  | 'PermissionDenied'
  | 'ReadOnly'
  | 'DiskFull'
  | 'TooLarge'
  | 'NotADocument'
  | 'InvalidHandle'
  | 'InvalidPath'
  | 'AlreadyExists'
  | 'Io'
  // A diagram history's refusals (`historyStore.ts` turns them into `HistoryError` codes).
  | 'Conflict'
  | 'Corrupt'
  | 'Invalid'
  | 'Unsupported';

/** A refusal from the shell, already worded for a person ("…because the file is read-only."). */
export class DesktopError extends Error {
  readonly kind: AppErrorKind;
  readonly path: string | undefined;
  /**
   * Finer than `kind` where the page acts on it: a history remote's Git failure (`auth`,
   * `host-key`, `offline`, `rejected-non-fast-forward`…) or why publishing into a project refused
   * (`partially-staged`, `head-moved`…). See `historyRemote.ts`.
   */
  readonly reason: string | undefined;

  constructor(kind: AppErrorKind, message: string, path?: string, reason?: string) {
    super(message);
    this.name = 'DesktopError';
    this.kind = kind;
    this.path = path;
    this.reason = reason;
  }
}

/** Whether the person's own `git` can be used for remotes and project publishing. */
export interface GitStatus {
  available: boolean;
  version: string | null;
  reason: string | null;
}

/** A local branch against its remote-tracking branch after a fetch (counts stop at 500). */
export interface RemoteBranchState {
  branch: RefName;
  local: Oid | null;
  remote: Oid | null;
  ahead: number;
  behind: number;
}

export interface RemoteFetchOutcome {
  /** Every `refs/remotes/origin/...` after the fetch; each one passed the diagram-history check. */
  refs: RefEntry[];
  branches: RemoteBranchState[];
}

export interface RemotePushPreview {
  ref: RefName;
  destination: RefName;
  local: Oid;
  /** What this device last fetched for that ref; always `null` for a milestone. */
  remote: Oid | null;
  /** Commits the remote-tracking branches don't have, at most 500. */
  outgoing: number;
  /** First lines of those commits, newest first, at most 20. */
  subjects: string[];
  fastForward: boolean;
  upToDate: boolean;
}

export interface RemotePushedRef {
  ref: RefName;
  oid: Oid;
  upToDate: boolean;
}

/** The person's own repository holding a saved diagram (`history_project_repo`). */
export interface ProjectRepoInfo {
  rootName: string;
  /** `null` when HEAD is detached. */
  branch: string | null;
  /** The diagram's path in the repository, forward slashes. */
  relPath: string;
  headOid: Oid | null;
  merging: boolean;
  rebasing: boolean;
  cherryPicking: boolean;
  reverting: boolean;
  bisecting: boolean;
  pathStaged: boolean;
  pathPartiallyStaged: boolean;
  pathUntracked: boolean;
  pathIgnored: boolean;
  filtered: boolean;
  sparseExcluded: boolean;
  signingRequired: boolean;
  hasOrigin: boolean;
  /** The branch of its own the diagram is published to (`draft-canvas/<path>`). */
  publishBranch: string;
  /** Why Draft Canvas won't run Git in this repository at all, if it won't. */
  configRefused: string | null;
  /** Repository settings Draft Canvas overrides on every run (hooks, fsmonitor). */
  configOverridden: string[];
}

export interface ProjectPublished {
  branch: string;
  oid: Oid;
  /** False when the branch already held exactly this file. */
  changed: boolean;
}

export interface ProjectPushPreview {
  branch: string;
  local: Oid;
  remote: Oid | null;
  /** Every commit no `origin/*` branch has yet (the person's own source commits included), at most 10,000. */
  outgoing: number;
  subjects: string[];
  fastForward: boolean;
}

/** Where a canvas created inside a project (but never written to disk) remembers it should be saved. */
export interface StartLocation {
  projectHandle: Handle;
  relPath: string;
}

export interface RenamedFile {
  handle: Handle;
  name: string;
  displayPath: string;
}

export type StampCheck = 'unchanged' | 'changed' | 'missing';

export interface RecentItem {
  handle: Handle;
  kind: 'file' | 'project';
  name: string;
  displayPath: string;
  lastOpenedMs: number;
}

export type RecoveryOrigin =
  | { kind: 'quick' }
  /** `baseStamp`: the file's stamp when the snapshot's edits began — see `DesktopController.switchTo`. */
  | { kind: 'file'; name: string; displayPath: string; handle: Handle; baseStamp: string };

export interface RecoveryEntry {
  id: string;
  origin: RecoveryOrigin;
  title: string;
  updatedAt: number;
  bytes: number;
}

/** A Quick Draft in Recently deleted (`recovery/deleted/`): kept until `expiresAtMs`, 30 days after it went. */
export interface DeletedDraft {
  id: string;
  title: string;
  deletedAtMs: number;
  expiresAtMs: number;
}

/**
 * What `install_evidence` found of a workspace an earlier build left (`src-tauri/src/evidence.rs`).
 * Looked at only: nothing is opened, pruned or rewritten to answer.
 */
export interface InstallEvidence {
  /** `recents.json` lists at least one file or project. */
  recents: boolean;
  /** At least one recovery copy is waiting. */
  recovery: boolean;
  /** At least one diagram history exists. */
  history: boolean;
  /** `settings.json` was written by an earlier build. */
  earlierSettings: boolean;
}

/** The copies of 1.x documents kept before 2.x replaced them (`src-tauri/src/originals.rs`). */
export interface OriginalsSummary {
  /** Distinct documents kept. */
  count: number;
  /** Their size on disk. */
  bytes: number;
}

export type CloseBehavior = 'ask' | 'tray' | 'quit';

/**
 * The editors a connected source's file can be opened in: a fixed list the shell keeps
 * (`src-tauri/src/sources/editor.rs`), which also builds the address. `none` until one is chosen.
 */
export type SourceEditor = 'none' | 'vscode' | 'cursor' | 'idea' | 'zed';

export interface DesktopSettings {
  closeBehavior: CloseBehavior;
  /** Look for a newer version shortly after launch and once a day. Only ever looks. */
  autoCheckUpdates: boolean;
  /**
   * Read-only as far as the page goes: `settingsSet({ sourceEditor })` is a request. The shell asks
   * the person, in a dialog of its own, before a program is named, and what comes back says what
   * the setting is now: the editor asked for, or the one it was.
   */
  sourceEditor: SourceEditor;
}

/**
 * Which document a connected source belongs to, said with what the page already holds for that
 * document and nothing it could make up: the handle the shell gave it for the diagram's file, or,
 * for a diagram with no file yet, its recovery entry's id. Never a `metadata.id`: a copy of a file
 * carries the same one, and is another document.
 */
export type SourceDocument = { handle: Handle } | { draft: string };

/** A folder the person just picked for a source: a handle, and the folder's own name as a suggestion. Never where it is. */
export interface SourceConnected {
  handle: Handle;
  name: string;
}

export interface SourceReconnected extends SourceConnected {
  /** Whether the folder holds the commit the last snapshot was read at. A hint only. */
  commit: 'contains' | 'absent' | 'unknown';
}

/** A connection this device already has for a diagram's source. */
export interface SourceResolved {
  handle: Handle;
  /** The folder of the source it is kept to; `''` for all of it. */
  scope: string;
  /** False when the folder is not where it was: nothing can be read until it is connected again. */
  reachable: boolean;
}

/** What the shell knows of a source's revision. Whether the tree is clean is never said: nothing runs Git. */
export interface SourceRevision {
  commit?: string;
}

/**
 * Whether the shell is watching a source's folder. `partial`: only part of it (a platform whose
 * watches are per folder ran out of them), so changes elsewhere are found only when the folder is
 * looked at again. `off`: not watched; `unreachable`: the folder is not where it was.
 */
export type SourceWatchState = 'watching' | 'partial' | 'off' | 'unreachable';

/**
 * Which line of work a source's folder is on, as far as its `.git` says, and never its name: a
 * token of the ref `HEAD` names (`branch`), of the commit it is detached at (`detached`), of no
 * repository (`none`), or `busy` while a checkout, merge, rebase or similar is part way through.
 * The same branch gives the same token for as long as the folder is connected.
 */
export interface SourceContext {
  kind: 'branch' | 'detached' | 'none' | 'busy';
  /** 32 lowercase hex characters; `''` when `busy`. */
  token: string;
}

/**
 * What the shell observed of a source: the same listing `sourceList` gives, with a token per file
 * that is the same while the file's bytes are, worked out only for files whose size or time
 * changed. An observation is a listing in the sense of `sourceList`: reads are counted from it.
 */
export interface SourceObservation {
  state: SourceWatchState;
  /**
   * The folder and scope, as a token salted for this run of the app: two connections with the same
   * `root` read the same files. Means nothing to anyone else, and nothing after a restart.
   */
  root: string;
  /** A token of every listed path and its file token: equal trees are equal files with equal bytes. */
  tree: string;
  context: SourceContext;
  commit?: string;
  /** `tree` is the one the page said it knew: no listing follows. */
  unchanged: boolean;
  /** Absent when `unchanged`. `tokens` is parallel to `paths`, `''` for a file over the size cap. */
  listing?: { paths: string[]; tokens: string[]; truncated: boolean };
}

/** What the page worked out for a source, kept by the shell beside its observation for the library. */
export interface SourceNote {
  /** The observation it was worked out from. */
  tree: string;
  pending: number;
  uncertain: number;
}

/**
 * What a library tile says of a diagram's connected sources together, from what the page last
 * noted (`sourceNote`): `stale` when something under a folder changed since.
 */
export interface SourceLiving {
  pending: number;
  uncertain: number;
  stale: boolean;
  unreachable: boolean;
}

/** A closed diagram whose sources changed since the page last noted them: the next to look at. */
export interface PendingSourceDocument {
  /** A handle for the diagram's file, as `projectGrantFile` gives. */
  doc: Handle;
  displayPath: string;
  sources: { id: string; handle: Handle; scope: string; tree: string }[];
}

export interface HostBoot {
  /** The app's version, which is also the installer's. */
  version: string;
  platform: 'macos' | 'windows' | 'linux';
  settings: DesktopSettings;
  /** The project folders the person has added that are still there, most recently opened first. */
  projects: ProjectInfo[];
  /** The menu-bar or tray icon is up; some Linux desktops have nowhere to put one. */
  tray: boolean;
}

export type DocState =
  | { kind: 'none'; dirty: false }
  | { kind: 'quick'; dirty: boolean }
  | { kind: 'file'; dirty: boolean; name: string; handle: Handle };

/** What the shell tells the page about the diagram an agent's request names. */
export interface AgentContext {
  session?: string;
  diagramId?: string;
  project?: string;
  path?: string;
  open?: boolean;
  handle?: Handle;
  /** The file's text and stamp, when it isn't the open document. */
  text?: string;
  stamp?: string;
  /** For `open_created`: the new file's name and where it is. */
  name?: string;
  displayPath?: string;
  revision?: string;
}

/** Agent access as Settings shows it. Never the token. */
export interface AgentSettings {
  enabled: boolean;
  listening: boolean;
  connections: number;
  sidecarPath: string | null;
  sidecarWarning: string | null;
  /** `ready`: a hidden window keeps answering. `restart-needed`: after a restart it will (macOS 14+).
   *  `unverified`: this system offers no supported way to keep a hidden window running. */
  background: 'ready' | 'restart-needed' | 'unverified';
  projects: AgentProject[];
}

/** A listed folder, as Settings → AI agents shows it. */
export interface AgentProject {
  handle: Handle;
  name: string;
  displayPath: string;
  agent: boolean;
  /** The nearest other listed folder this one sits inside. A ticked one already reaches this one,
   *  since access is granted by path prefix. Absent from a shell older than the field. */
  within?: Handle | null;
}

/** A coding agent Settings can set up with one click (`src-tauri/src/agent/clients.rs`). */
export type AgentClient = 'codex' | 'claude-code' | 'gemini' | 'junie' | 'opencode';

/** Where one agent's MCP configuration stands. */
export interface AgentClientSetup {
  client: AgentClient;
  /** What the agent's configuration says, never whether it has connected. `outdated`: it launches another
   *  copy of the connector (a moved or older app), is turned off, or (OpenCode) is one Draft Canvas can't update. */
  state: 'not-set-up' | 'ready' | 'outdated';
  /** Whether the shell can do the setup itself; false for Claude Code or Gemini CLI when its command can't be found. */
  automatic: boolean;
  /** The configuration file, written for a person. */
  location: string | null;
  /** What an outdated entry launches instead. */
  configuredCommand: string | null;
}

/** Where an agent skill is installed for every project (`src-tauri/src/agent/skill.rs`):
 *  `claude-code` is `~/.claude/skills`; `agents` is `~/.agents/skills`, which Codex, Cursor, Gemini CLI,
 *  Junie and OpenCode read. */
export type AgentSkillTarget = 'claude-code' | 'agents';

/** Where the Draft Canvas agent skill stands in one target. */
export interface AgentSkillSetup {
  target: AgentSkillTarget;
  /** `outdated`: an older copy this app wrote, untouched (replaced at launch). `modified`: changed
   *  since, or put there by someone else (left alone). `newer`: written by a newer Draft Canvas. */
  state: 'not-installed' | 'ready' | 'outdated' | 'modified' | 'newer';
  /** The skill's folder, written for a person. */
  location: string | null;
  installedVersion: string | null;
  bundledVersion: string;
  /** Where an edited copy was kept by the last install or removal. */
  backup: string | null;
}

export interface AgentPatch {
  enabled?: boolean;
  project?: { handle: Handle; agent: boolean };
  rotate?: boolean;
}

/** A batch of changes a coding agent submitted for a person to explicitly accept or reject — never
 *  applied by `submit_proposal` itself. See `src-tauri/src/agent/proposals.rs`. */
export interface Proposal {
  proposalId: string;
  /** Bumped on every revise-in-place; the review panel must re-check this hasn't moved on since it
   *  loaded the proposal, immediately before accepting. */
  version: number;
  diagramId: string;
  path: string[];
  status: 'pending' | 'accepting' | 'accepted' | 'rejected' | 'dismissed' | 'informational' | 'accept-failed';
  baseRevision: string;
  ops: unknown[];
  layout: unknown;
  preconditions: import('../agent/proposal').PreconditionSnapshot;
  scope?: unknown;
  counts: { added: number; updated: number; removed: number; arranged?: number };
  summary: string;
  rationale: string;
  assumptions: string[];
  openQuestions: string[];
  sourceRef: { url?: string; title?: string; baseCommit?: string; headCommit?: string } | null;
  /** What it said before each revise-in-place, oldest first. */
  history?: { version: number; summary: string; updatedAt: number }[];
  createdAt: number;
  updatedAt: number;
  resolvedAt: number | null;
  /** `baseRevision` no longer matches the diagram's current revision — informational only; the
   *  review panel always re-diffs against the live document rather than trusting this. */
  stale: boolean;
}

/** What `agentProposalBeginAccept`/`agentProposalResolve` answer — a business outcome, not a thrown
 *  error, since "already resolved" or "wrong stage" are expected, not exceptional. */
export type ProposalAction =
  | { ok: true; proposal: Proposal }
  | { ok: false; code: 'NOT_FOUND' }
  | { ok: false; code: 'WRONG_STAGE'; status: Proposal['status'] }
  | { ok: false; code: 'PROPOSAL_CHANGED'; proposal: Proposal }
  | { ok: false; code: 'ALREADY_RESOLVED'; status: Proposal['status'] };

export type QuitDecision = 'working' | 'ready' | 'prompting' | 'cancel';

export interface FileFilter {
  name: string;
  extensions: string[];
}

export interface DesktopApi {
  // Lifecycle
  hostReady(onEvent: (event: HostEvent) => void): Promise<HostBoot>;
  reportState(state: DocState): Promise<void>;
  quitAck(decision: QuitDecision): Promise<void>;
  /**
   * The window made the whole screen (`true`) or given back (`false`); with nothing, only asked
   * how it is. Answers with how the window is afterwards. A presentation's Full screen goes
   * through here (`lib/fullscreen.ts`), because the page's own Fullscreen API is not the window's.
   */
  windowFullscreen(on?: boolean): Promise<boolean>;

  // Documents. `null` is the user cancelling a dialog, never an error.
  openHandle(handle: Handle): Promise<OpenedDoc>;
  /**
   * Writes the file only if it is still the version `expectedStamp` names, else answers `conflict`
   * with the version there now. `null` writes it only if there is still no file (a conflict found it
   * gone); `undefined` writes whatever is there.
   */
  saveDocument(handle: Handle, bytes: Uint8Array, expectedStamp: string | null | undefined): Promise<SaveResult>;
  /**
   * `draft`: the id of the draft this save is of, when it is one. The shell then gives the new
   * file what the draft was connected to (`sources::draft_saved`): the one way a draft's connected
   * sources reach a file, and only ever the file this very save makes.
   */
  saveAs(suggestedName: string, bytes: Uint8Array, startIn?: StartLocation, draft?: string): Promise<SavedAs | null>;
  /** "Rename file…": changes the file's name in place. Never touches the document's own title. */
  renameFile(handle: Handle, newStem: string): Promise<RenamedFile>;
  checkStamp(handle: Handle, stamp: string): Promise<StampCheck>;
  reveal(handle: Handle): Promise<void>;
  exportFile(name: string, filters: FileFilter[], bytes: Uint8Array): Promise<boolean>;
  openExternal(url: string): Promise<void>;
  /**
   * A file's text for Home to draw its thumbnail from — looking, not opening: nothing goes into
   * Recent. `null` when it can't be looked at (gone, unreadable, too large for a thumbnail).
   */
  peekDocument(handle: Handle): Promise<string | null>;

  // Use in docs (`src-tauri/src/docs.rs`): the pictures beside a diagram file, named for it
  // (`payments.svg`, `payments.ledger.svg`), and one image reference added to a Markdown file the
  // person picks.
  /**
   * The files beside the diagram `handle` named like its pictures, and which Draft Canvas made, with
   * each one's note. `withSvg` sends each picture's whole text too (the Docs tab compares it with
   * its preview); a save's redraw needs only the notes.
   */
  docsStatus(handle: Handle, withSvg?: boolean): Promise<DocsStatus>;
  /**
   * Writes the picture `name` (`payments.svg` or `payments.<level>.svg`) beside the diagram. Refuses
   * any other name, a file Draft Canvas didn't make and another diagram's picture; skips identical
   * bytes. `fresh`: the name was found free, so it is only ever created, never replaced.
   */
  docsPublish(handle: Handle, name: string, svg: string, fresh?: boolean): Promise<DocsPublished>;
  /** A Markdown file picked in the system's dialog, with the way from it to the diagram's folder. Null when cancelled. */
  docsPickMarkdown(handle: Handle): Promise<MarkdownFile | null>;
  /** Writes `text` over the picked Markdown file — only if it adds to the file as read at `expectedStamp`. */
  docsAddToMarkdown(markdown: Handle, text: string, expectedStamp: string): Promise<MarkdownSaveResult>;
  /** Shows the published picture `name` in the file manager. */
  docsReveal(handle: Handle, name: string): Promise<void>;

  // Projects: folders the user picked, kept on a list until they let one go
  /** Picks a folder and adds it to the front of the project list. */
  pickProject(): Promise<ProjectInfo | null>;
  /** Moves a project to the front of the list. */
  openProject(handle: Handle): Promise<ProjectInfo>;
  /** Takes a project off the list; the folder and its files are left as they are. */
  projectForget(handle: Handle): Promise<void>;
  projectScan(handle: Handle): Promise<ProjectScan>;
  projectOpenFile(projectHandle: Handle, relPath: string): Promise<OpenedDoc>;
  /** `peekDocument`, for a file in the open project. */
  projectPeek(projectHandle: Handle, relPath: string): Promise<string | null>;
  /** A handle for a file in a project's scan, without opening it — what renaming a file Find a Diagram
   * has only ever listed (never opened) needs. */
  projectGrantFile(projectHandle: Handle, relPath: string): Promise<Handle>;
  /** `draft`: as for `saveAs`. */
  projectSaveNew(projectHandle: Handle, name: string, bytes: Uint8Array, draft?: string): Promise<SavedAs>;
  /** "Move to Project…": moves a file into a project's top folder under its own name. A name already
   * taken there is `AlreadyExists`; `keepBoth` takes the next free one ("Checkout 2") instead. */
  projectMoveFile(handle: Handle, projectHandle: Handle, keepBoth: boolean): Promise<MovedFile>;
  /** Moves a project's diagram file to the system's Trash. */
  projectTrashFile(project: Handle, relPath: string): Promise<void>;

  // Temporary explorer sessions. Browsing never adds a project or recent file.
  explorerOpen(startIn?: StartLocation): Promise<ExplorerStart>;
  explorerList(session: string, handle: Handle, showHidden: boolean, query: string, offset: number): Promise<ExplorerDirectory>;
  /** `draft`: as for `saveAs`. */
  explorerSaveFile(session: string, handle: Handle, name: string, bytes: Uint8Array, expectedStamp?: string, draft?: string): Promise<ExplorerSaveResult>;
  explorerCreateFolder(session: string, handle: Handle, name: string): Promise<ExplorerLocation>;
  explorerPeek(session: string, handle: Handle): Promise<string | null>;
  explorerAddProject(session: string, handle: Handle): Promise<ProjectInfo>;
  explorerOpenFile(session: string, handle: Handle): Promise<OpenedDoc>;
  explorerClose(session: string): Promise<void>;

  // Recents
  recentsList(): Promise<RecentItem[]>;
  recentsRemove(handle: Handle): Promise<void>;
  recentsClear(): Promise<void>;

  // Recovery: working copies kept in the app's own data folder, never in the user's files
  recoveryWrite(
    id: string,
    origin: { kind: 'quick' } | { kind: 'file'; handle: Handle; baseStamp: string },
    title: string,
    bytes: Uint8Array,
  ): Promise<void>;
  recoveryList(): Promise<RecoveryEntry[]>;
  recoveryRead(id: string): Promise<string>;
  recoveryDiscard(id: string): Promise<void>;
  /** Moves a Quick Draft to Recently deleted (`recovery/deleted/`), kept 30 days. */
  recoveryTrash(id: string): Promise<void>;
  /** Quick Drafts in Recently deleted, newest first; those past 30 days are deleted on the way. */
  recoveryDeleted(): Promise<DeletedDraft[]>;
  /** Puts a deleted Quick Draft back on Home; the id it has now (a new one if its old id was taken). */
  recoveryRestore(id: string): Promise<{ id: string }>;
  /** Deletes a draft in Recently deleted for good; false when it was no longer there (restored meanwhile). */
  recoveryPurge(id: string): Promise<boolean>;

  /** Whether this install already holds a workspace from an earlier build (the 2.0 welcome). */
  installEvidence(): Promise<InstallEvidence>;
  // Copies from before 2.0: every 1.x document the app replaced, kept as it was in the app's data
  // folder. Never removed except by `originalsRemove`, after the person confirms it in Settings.
  originalsSummary(): Promise<OriginalsSummary>;
  /** Shows the folder in the file manager. */
  originalsReveal(): Promise<void>;
  /** Removes every kept copy; resolves to what is left (nothing, unless something failed). */
  originalsRemove(): Promise<OriginalsSummary>;

  // Canvas Evolution's diagram histories (`src-tauri/src/history/`): bare Git repositories in the
  // app's own data folder, named by id only. `historyStore.ts` wraps these as a `VersionStore`.
  /** Every history's `repo.json`, by id. Imports still being checked are not listed. */
  historyList(): Promise<RepoMeta[]>;
  /** A new bare repository on `main` with this `repo.json`; `Conflict` when the id is taken. */
  historyCreate(meta: RepoMeta): Promise<void>;
  historyRemove(repo: string): Promise<void>;
  /** `repo` is a history id or, for the read methods, an import's `.staging-<id>`. */
  historyMeta(repo: string): Promise<RepoMeta>;
  historyWriteMeta(repo: string, meta: RepoMeta): Promise<void>;
  historyWriteSnapshot(repo: string, write: SnapshotWrite): Promise<Oid>;
  historyUpdateRef(repo: string, update: RefUpdate): Promise<RefUpdateResult>;
  historyReadRef(repo: string, name: RefName): Promise<Oid | null>;
  historyListRefs(repo: string, prefix: string): Promise<RefEntry[]>;
  /** At most 1000 at once, in the order asked. */
  historyReadCommits(repo: string, oids: Oid[]): Promise<CommitRecord[]>;
  historyReadSnapshot(repo: string, oid: Oid): Promise<string>;
  historyLog(repo: string, query: LogQuery): Promise<CommitRecord[]>;
  historyMergeBases(repo: string, a: Oid, b: Oid): Promise<Oid[]>;
  historyIsAncestor(repo: string, ancestor: Oid, descendant: Oid): Promise<boolean>;
  historyWriteTag(repo: string, tag: TagWrite): Promise<Oid>;
  historyListTags(repo: string, prefix: string): Promise<TagRecord[]>;
  historyJournalPut(repo: string, record: JournalRecord): Promise<void>;
  historyJournalList(repo: string): Promise<JournalRecord[]>;
  historyJournalDelete(repo: string, opId: string): Promise<void>;
  historyUsage(repo: string): Promise<RepoUsage>;
  /** Prunes old unreachable loose objects, judged by the shell's clock. */
  historyMaintain(repo: string): Promise<HistoryMaintainOutcome>;
  /** A version 2 pack of every object `tips` reach, for a bundle. */
  historyPackReachable(repo: string, tips: Oid[]): Promise<Uint8Array>;
  /** Indexes a pack into a hidden staging repository and returns its name (`.staging-<id>`). */
  historyImportBegin(meta: RepoMeta, pack: Uint8Array): Promise<string>;
  /** Creates `refs` in a checked import and moves it into place; returns its history id. */
  historyImportCommit(staging: string, refs: RefEntry[]): Promise<string>;
  historyImportAbort(staging: string): Promise<void>;
  historyBindingGet(copyId: string): Promise<Binding | null>;
  historyBindingPut(binding: Binding): Promise<void>;
  historyBindingDelete(copyId: string): Promise<void>;
  historyBindingList(): Promise<Binding[]>;
  // Remotes and project repositories, through the person's own `git` (`historyRemote.ts`).
  historyGitStatus(): Promise<GitStatus>;
  /** Validates `url` (https:// or ssh, no credentials) and makes it the history's `origin`; returns it as stored. */
  historyRemoteSet(repo: string, url: string): Promise<string>;
  historyRemoteRemove(repo: string): Promise<void>;
  historyFetch(repo: string): Promise<RemoteFetchOutcome>;
  /** `refs`: `refs/heads/main`, `refs/heads/alt/<id>` or `refs/tags/milestone/<id>`. No network. */
  historyPushPreview(repo: string, refs: RefName[]): Promise<RemotePushPreview[]>;
  historyPush(repo: string, refs: RefName[]): Promise<RemotePushedRef[]>;
  /** `null` when the file a handle names is in no Git working tree. */
  historyProjectRepo(handle: Handle): Promise<ProjectRepoInfo | null>;
  historyProjectPublishBranch(handle: Handle, message: string): Promise<ProjectPublished>;
  historyProjectCommitCurrent(handle: Handle, message: string, expectedHead: Oid): Promise<ProjectPublished>;
  historyProjectPushPreview(handle: Handle, branch: string): Promise<ProjectPushPreview>;
  historyProjectPush(handle: Handle, branch: string): Promise<void>;

  // Settings and dialogs
  settingsSet(patch: Partial<DesktopSettings>): Promise<DesktopSettings>;
  /**
   * A native message box with one to three buttons; resolves to the index of the one pressed. Closing
   * the box any other way is the last button, so that is always the one that changes nothing.
   */
  ask(title: string, message: string, buttons: string[]): Promise<number>;
  showError(title: string, message: string): Promise<void>;

  // Updates. Each returns the whole snapshot; the same arrives as an `update` event on every change.
  updateStatus(): Promise<UpdateSnapshot>;
  /** `manual` when a person asked: only then is a failure worth showing. */
  updateCheck(manual: boolean): Promise<UpdateSnapshot>;
  updateDownload(): Promise<UpdateSnapshot>;
  /** Asks the quit question first; when it works the app is replaced and relaunched. */
  updateInstall(): Promise<UpdateSnapshot>;
  updateDismiss(): Promise<UpdateSnapshot>;

  // AI agents (see `agent-request`)
  agentAck(id: number): Promise<void>;
  /** True: go ahead and change the document. False: the request expired or was cancelled — change nothing. */
  agentGate(id: number): Promise<boolean>;
  /** The person cancelled it. True if it was still before its gate (it will now change nothing). */
  agentCancel(id: number): Promise<boolean>;
  /** A short stage phrase for the agent that sent request `id` (MCP progress, if its client asked). */
  agentProgress(id: number, message: string): Promise<void>;
  agentRespond(id: number, outcome: unknown): Promise<void>;
  agentStatus(): Promise<AgentSettings>;
  agentConfigure(patch: AgentPatch): Promise<AgentSettings>;
  /** Whether each agent Settings can set up launches this app's connector. Empty without a connector. */
  agentClients(): Promise<AgentClientSetup[]>;
  /** Adds Draft Canvas to an agent's MCP configuration, or repoints the entry already there. */
  agentConnectClient(client: AgentClient): Promise<AgentClientSetup>;
  /** Where the agent skill stands in each place agents read skills from. */
  agentSkills(): Promise<AgentSkillSetup[]>;
  /** Installs (or updates, or replaces) the agent skill; an edited copy is kept as a backup. */
  agentInstallSkill(target: AgentSkillTarget): Promise<AgentSkillSetup>;
  agentRemoveSkill(target: AgentSkillTarget): Promise<AgentSkillSetup>;

  // Proposal review (native UI only — see `agent/proposals.rs`; never reachable from the MCP bridge)
  agentProposalList(diagramId?: string): Promise<Proposal[]>;
  agentProposalGet(id: string): Promise<Proposal | null>;
  /** Durably records `pending → accepting` before the document commit is attempted. */
  agentProposalBeginAccept(id: string, version: number, diagramId: string, path: string[]): Promise<ProposalAction>;
  agentProposalResolve(id: string, status: 'accepted' | 'rejected' | 'dismissed'): Promise<ProposalAction>;

  // Collaboration on the local network (`src-tauri/src/collab/`). The shell serves this app at
  // http://<address>:<port>/ and relays text on `/collab` between guests and the page; guests are
  // heard as `collab-lan-*` events. It listens only between start and stop, and stops by itself
  // when the window closes or the page reloads (`collab-lan-stopped`).
  /**
   * Starts listening, or answers the server already running. `token` is 32 lowercase hex characters,
   * a guest offers as its second subprotocol, after `draft-canvas.collab.v1`; a different token
   * sends the last session's guests away (`token-changed`). `addresses` are this machine's network
   * addresses, best first; an IPv6 one is bare and goes in brackets in a URL.
   */
  collabLanStart(options: { token: string }): Promise<CollabLanStarted>;
  /** With `token`, stops only that session's server — a late stop never ends a newer session. */
  collabLanStop(options?: { token: string }): Promise<void>;
  /** Queues text for one guest, in order. A guest that has left is quietly nothing; one too slow
   *  to keep up is closed as `congested`. At most 16 MiB of UTF-8. */
  collabLanSend(connId: string, text: string, options?: { presence?: boolean }): Promise<void>;
  /** Closes one guest once everything already sent to it has gone. */
  collabLanClose(connId: string, reason: string): Promise<void>;
  /** The access token kept in the platform keychain for exactly this canonical relay endpoint, if any. */
  relaySecretGet(endpoint: string): Promise<string | null>;
  relaySecretSet(endpoint: string, token: string): Promise<void>;
  relaySecretDelete(endpoint: string): Promise<void>;
  /** The organization's collaboration policy as configured on this machine, and whether tokens can be kept. */
  relayPolicyRead(): Promise<RelayShellState>;

  // --- Connected sources (`src-tauri/src/sources/`) ---
  // A source is a folder the person picked, held by the shell under the document (`SourceDocument`)
  // and the source's id together. The page gets a handle, good until the app is closed or the
  // source is forgotten, and names files by their path inside the source: it never sees or sends
  // where the folder is. Every call says which document it is for, and a handle shown with another
  // document stands for nothing. Every limit and refusal is the shell's.
  /** The person picks the folder, in the system's dialog. `null` when they close it. */
  sourceConnect(doc: SourceDocument, sourceId: string): Promise<SourceConnected | null>;
  /** The person picks a folder again for a source the diagram lists. `commit`: the one its last snapshot was read at. */
  sourceReconnect(doc: SourceDocument, sourceId: string, commit?: string): Promise<SourceReconnected | null>;
  /** A handle for a connection this device already has. No dialog; `null` when there is none. */
  sourceResolve(doc: SourceDocument, sourceId: string): Promise<SourceResolved | null>;
  /** Keeps the source to one folder of what was picked, `''` for all of it. */
  sourceSetScope(doc: SourceDocument, handle: Handle, scope: string): Promise<void>;
  /** `RepoListing`. A listing begins a run: reads are counted from it. */
  sourceList(doc: SourceDocument, handle: Handle, scope: string): Promise<RepoListing>;
  /** `ReadResult`. Always a status; never a path, and never the shell's own error. */
  sourceRead(doc: SourceDocument, handle: Handle, path: string): Promise<ReadResult>;
  sourceRevision(doc: SourceDocument, handle: Handle): Promise<SourceRevision>;
  /** Forgets the connection. The folder is untouched; every handle for it stops working. */
  sourceForget(doc: SourceDocument, handle: Handle): Promise<void>;
  /** Opens a file of the source in the editor chosen in Settings (`DesktopSettings.sourceEditor`). */
  sourceOpenInEditor(doc: SourceDocument, handle: Handle, path: string, line?: number): Promise<void>;

  // Living Architecture: the shell watches connected folders and says when one may read
  // differently (`sources-changed`, a hint with no paths). What changed is the page's to work out.
  /** Starts or stops watching a source's folder for this document. Watches are shared by folder. */
  sourceWatch(doc: SourceDocument, handle: Handle, on: boolean): Promise<SourceWatchState>;
  /**
   * Observes the folder. `known`: the tree the page holds, answered with `unchanged` when it still
   * is. `fresh`: paths whose token is worked out from their bytes whatever their size and time say.
   */
  sourceObserve(doc: SourceDocument, handle: Handle, known?: string, fresh?: string[]): Promise<SourceObservation>;
  /** Keeps what the page worked out of an observation, for the library. */
  sourceNote(doc: SourceDocument, handle: Handle, note: SourceNote): Promise<void>;
  /** Closed diagrams whose sources changed since they were last noted, most recently used first. */
  sourcePending(limit: number): Promise<PendingSourceDocument[]>;

  // The library (`src-tauri/src/library/`): which diagrams there are in the linked projects and among
  // the drafts, and what the person decided about each. A root is a project's handle or `'drafts'`;
  // entries are `e_…` ids the shell mints. Nothing here takes a path.
  /** Everything the shell keeps, from its own files: nothing is walked or read. */
  libraryList(): Promise<LibraryListing>;
  /** Lists a root and says what was added, changed or proven gone since the last scan. */
  libraryScan(root: Handle): Promise<LibraryScanDelta>;
  /** The text of up to 64 entries (8 MiB in all); ids past that are left out of the answer. */
  libraryReadBatch(root: Handle, generation: number, ids: string[]): Promise<LibraryReadItem[]>;
  /** Keeps derived records, unless the root's generation or the cache's epoch moved on (`stale`). */
  libraryCachePut(root: Handle, generation: number, epoch: number, records: LibraryCacheRecord[]): Promise<LibraryCachePut>;
  /** Applies the person's changes together, in one write, or none of them. */
  libraryMetaUpdate(patches: LibraryPatch[]): Promise<LibraryMetaUpdated>;
  /** Reads a project in full or by names only; either way what was derived from it is dropped. */
  librarySetPolicy(root: Handle, policy: LibraryPolicy): Promise<LibraryRootState>;
  /** Drops every derived record; what the person decided stays. */
  libraryClearCache(): Promise<LibraryCleared>;
}
