import type { ExplorerSaveRequest } from './saveExplorer';
import type { Awareness } from '../living/contract';
import type { AgentSettings, DesktopSettings, Handle, ProjectFile, ProjectInfo, RecentItem, RecoveryEntry, UpdateSnapshot } from './api';

/**
 * The file "Rename file…" or "Move to Project…" was asked for: the file open right now (its name comes
 * from `doc`, not carried here), a Recent entry, or a file Find a Diagram has only ever scanned. One
 * dialog of each, rendered once, reads whichever of these is set.
 */
export type FileTarget =
  | { kind: 'open' }
  | { kind: 'recent'; handle: Handle; name: string; displayPath: string }
  | { kind: 'project'; project: Handle; relPath: string; name: string };

/** "Move to Project…": the file, and — when a drop onto a project couldn't finish — why, so the dialog
 * opens on that project's question (its name is taken there) or its error rather than the bare list. */
export interface MoveTarget {
  file: FileTarget;
  clash?: Handle;
  failed?: { project: Handle; message: string };
}

/** The pages of Settings, in rail order (see `settings/SettingsDialog.tsx`). */
export type SettingsCategory = 'general' | 'appearance' | 'canvas' | 'history' | 'collaboration' | 'agents' | 'updates' | 'support';

/** What the open document is, for the status bar, the window title and Home. */
export type DesktopDoc =
  | { kind: 'none' }
  | { kind: 'quick'; dirty: boolean; recovery?: RecoveryState }
  | {
      kind: 'file';
      name: string;
      displayPath: string;
      dirty: boolean;
      readOnly: boolean;
      /** The file was changed or removed outside the app while it was open. */
      outside?: 'changed' | 'missing';
      recovery?: RecoveryState;
    };

/**
 * The recovery copy of unsaved work couldn't be written (a full disk, a folder that can't be written
 * to), and is being tried again. Absent while copies are landing or nothing is unsaved. For a Quick
 * Draft this is the only place the work is kept.
 */
export type RecoveryState = 'failing';

/**
 * One project folder: its name and place, and — once something has shown it — the diagrams in it, by
 * name and date. `unscanned` until then, so a list of fifty projects costs nothing until it's looked at.
 */
export interface ProjectState {
  info: ProjectInfo;
  status: 'unscanned' | 'scanning' | 'ready' | 'missing';
  files: ProjectFile[];
  /** The relative path of every folder whose contents weren't fully listed because a limit was hit — the
   * project root itself is `''`. Empty when nothing was cut off. */
  truncatedDirs: string[];
}

export interface DesktopState {
  /** The shell has answered `host_ready`; Home has what it needs to draw. */
  ready: boolean;
  /**
   * Recents and drafts have been listed once. Until then Home can't tell a first run from a return
   * visit, so it draws neither hero rather than the wrong one.
   */
  listed: boolean;
  platform: 'macos' | 'windows' | 'linux' | null;
  /** The shell has an icon in the menu bar or system tray. */
  tray: boolean;
  doc: DesktopDoc;
  saving: boolean;
  /** Every project on the list, most recently opened first. Each is scanned only when something shows it. */
  projects: ProjectState[];
  recents: RecentItem[];
  recovery: RecoveryEntry[];
  settings: DesktopSettings;
  settingsOpen: boolean;
  explorerMode: 'project' | 'file' | 'save' | null;
  explorerSave: ExplorerSaveRequest | null;
  /** The Settings page showing; kept across openings so Settings reopens where it was left. */
  settingsCategory: SettingsCategory;
  renameTarget: FileTarget | null;
  moveTarget: MoveTarget | null;
  /** Where an update stands, as the shell last said. Null until it has. */
  update: UpdateSnapshot | null;
  /** The update panel is open. */
  updateOpen: boolean;
  /** Agent access as the shell last described it; null until Settings has asked. */
  agent: AgentSettings | null;
  /**
   * What each working copy's connected sources said when last read on this device, by the key its
   * sources are kept under (`sourceKeyOf`): the line a draft's or a recent file's tile says. Project
   * files carry theirs from the shell (`ProjectFile.living`).
   */
  awareness: ReadonlyMap<string, Awareness>;
}

const INITIAL: DesktopState = {
  ready: false,
  listed: false,
  platform: null,
  tray: false,
  doc: { kind: 'none' },
  saving: false,
  projects: [],
  recents: [],
  recovery: [],
  settings: { closeBehavior: 'ask', autoCheckUpdates: true, sourceEditor: 'none' },
  settingsOpen: false,
  explorerMode: null,
  explorerSave: null,
  settingsCategory: 'general',
  renameTarget: null,
  moveTarget: null,
  update: null,
  updateOpen: false,
  agent: null,
  awareness: new Map(),
};

/**
 * A small external store, read with `useSyncExternalStore` (see `useDesktopState`). Home and the
 * status bar only ever read it; the controller is the one thing that writes.
 */
export class DesktopStore {
  private state: DesktopState = INITIAL;
  private readonly listeners = new Set<() => void>();

  getSnapshot = (): DesktopState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  update(patch: Partial<DesktopState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of [...this.listeners]) listener();
  }
}

/**
 * The one the app reads. Tests build their own `DesktopStore` and hand it to the controller. Marked
 * pure so a build that never reads it leaves it out: the web editor imports the desktop status bar,
 * which its build drops, and this came along with it.
 */
export const desktopStore = /* @__PURE__ */ new DesktopStore();

