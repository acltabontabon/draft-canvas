// Generated from Rust by npm run desktop:bindings. Do not edit.
export type OpenedDoc = { handle: string, name: string, displayPath: string, text: string, stamp: string, readOnly: boolean, };
export type SavedAs = { handle: string, name: string, displayPath: string, stamp: string, };
export type SaveResult = { "outcome": "saved", stamp: string, } | { "outcome": "conflict",
/**
 * The stamp of what is there now, or `None` when there is no file. An Overwrite the person
 * agrees to is sent with this, so it replaces that version and nothing that changes later.
 */
current: string | null, };
export type DocsImage = {
/**
 * `payments.svg`, `payments.ledger.svg`.
 */
name: string,
/**
 * `ours`: a picture Draft Canvas made (its note says of which diagram and level). `foreign`:
 * another file has the name.
 */
state: "ours" | "foreign",
/**
 * The note's JSON, when it is ours: which diagram, level and look it was drawn with.
 */
marker: string | null,
/**
 * The picture's SVG, when it is ours and was asked for, so the page can tell whether it is current.
 */
svg: string | null, modifiedMs: number | null, };
export type DocsStatus = { images: Array<DocsImage>, };
export type DocsPublished = {
/**
 * `written`, or `unchanged` when the picture was already exactly this.
 */
outcome: "written" | "unchanged", imageName: string, };
export type MarkdownFile = { handle: string, name: string, displayPath: string, text: string, stamp: string,
/**
 * The diagram's folder from the Markdown file's folder, `/`-separated: `docs/diagrams`, `..`,
 * or empty when they share a folder. A picture's path is this and its name.
 */
imageDir: string, };
export type MarkdownSaveResult = { "outcome": "saved", stamp: string, } | { "outcome": "conflict" };
export type ProjectInfo = { handle: string, name: string, displayPath: string, };
export type MovedFile = { handle: string, name: string, displayPath: string, };
export type ProjectFile = {
/**
 * Relative to the project, `/`-separated on every OS.
 */
relPath: string,
/**
 * The file name without `.draftcanvas`.
 */
name: string, mtimeMs: number, size: number,
/**
 * What the page last worked out of the diagram's connected sources (`sources::living_of`);
 * absent for a diagram with none.
 */
living?: SourceLiving, };
export type SourceLiving = { pending: number, uncertain: number,
/**
 * Something under a folder changed since the page last noted it, or it never did.
 */
stale: boolean,
/**
 * A folder is not where it was.
 */
unreachable: boolean, };
export type Scan = { files: Array<ProjectFile>,
/**
 * The `rel_path` (project-relative, `/`-separated) of every folder whose contents weren't fully
 * listed because a limit was hit — the root itself is `""`. Empty when nothing was cut off.
 */
truncatedDirs: Array<string>, };
export type ExplorerKind = "folder" | "file";
export type ExplorerLocation = { handle: string, name: string, displayPath: string, };
export type ExplorerPlace = { location: ExplorerLocation, project: boolean, };
export type ExplorerEntry = { handle: string, name: string, kind: ExplorerKind, displayPath: string, size: number | null, modifiedMs: number, };
export type ExplorerDirectory = { location: ExplorerLocation, breadcrumbs: Array<ExplorerLocation>, entries: Array<ExplorerEntry>, total: number, nextOffset: number | null, truncated: boolean, };
export type ExplorerStart = { session: string, places: Array<ExplorerPlace>, directory: ExplorerDirectory, };
export type ExplorerSaveResult = { "outcome": "saved", saved: SavedAs, } | { "outcome": "exists", name: string, stamp: string, };
export type UpdateInfo = { version: string,
/**
 * The release's section of the changelog.
 */
notes: string | null, };
export type Phase = { "phase": "idle" } | { "phase": "checking" } | { "phase": "up-to-date", checkedMs: number, } | { "phase": "channel-unavailable", checkedMs: number, } | { "phase": "available", info: UpdateInfo, } | { "phase": "downloading", info: UpdateInfo, received: number,
/**
 * `None` when the server didn't say: the page shows movement, not a percentage that lies.
 */
total: number | null, } | { "phase": "ready", info: UpdateInfo, } | { "phase": "installing", info: UpdateInfo, } | { "phase": "unavailable", reason: string, };
export type Stage = "check" | "download" | "install";
export type FailureKind = "verification" | "other";
export type Failure = { stage: Stage, kind: FailureKind, message: string,
/**
 * A person asked for this. A background check that fails isn't worth interrupting anyone for.
 */
manual: boolean, };
export type Snapshot = { currentVersion: string, state: Phase,
/**
 * The person said "Later" to the version in `state` during this run.
 */
dismissed: boolean,
/**
 * Why the last install didn't go ahead (they chose to keep working), if it just happened.
 */
held: string | null, error: Failure | null, };
export type MenuCommand = "save" | "save-as" | "open" | "open-project" | "new-canvas" | "reveal" | "revert" | "rename" | "move" | "settings" | "about" | "shortcuts" | "undo" | "redo" | "select-all" | "canvas-settings" | "find-replace" | "commands" | "arrange";
export type HostEvent = { "type": "open", handle: string, name: string, displayPath: string, } | { "type": "new-quick-draft" } | { "type": "menu", command: MenuCommand, } | { "type": "quit-requested" } | { "type": "update-requested" } | { "type": "update", snapshot: Snapshot, } | { "type": "window-focused" } | { "type": "disk-changed" } | { "type": "recents-changed" } | { "type": "notice", message: string, } | { "type": "agent-request", id: number, tool: string, args: unknown, context: unknown, } | { "type": "agent-file-written", id: number, handle: string | null, displayPath: string, stamp: string,
/**
 * A new diagram (nothing to undo); otherwise a change to an existing one.
 */
created: boolean, } | { "type": "agent-changed" } | { "type": "collab-lan-open", connId: string, } | { "type": "collab-lan-message", connId: string, text: string, } | { "type": "collab-lan-close", connId: string, reason: string, } | { "type": "collab-lan-stopped", reason: string, token: string, } | { "type": "sources-changed", handles: Array<string>, others: boolean, };
export type CollabLanStarted = { port: number, addresses: Array<string>, };
export type RelayPolicyRead = { "state": "none" } | { "state": "present", text: string, location: string, } | { "state": "unprotected", location: string, } | { "state": "unreadable", location: string, problem: string, };
export type RelayShellState = { policy: RelayPolicyRead,
/**
 * Whether this platform has a keychain tokens can be kept in.
 */
secrets: boolean, };
