/**
 * How the editor reaches a connected source, whatever it runs in: the desktop app's shell
 * (`desktop/sources.ts`), or a folder picked in a browser that can pick one (`browserAccess.ts`).
 *
 * Whoever uses this never holds a path. It names a source by the document's key on this device
 * (`reach.ts`'s `sourceDocumentKey`: the diagram's id in a browser, the working copy on the
 * desktop) and the source's id together, the pair everything about a connection is kept under,
 * and gets a reader that is good for one run. The person picks every folder themselves; nothing here finds one for them.
 */

import type { RepoReader } from '../discovery/reader';

/** Whether a folder holds the commit an earlier snapshot was read at. A hint for the person, never a decision. */
export type CommitHint = 'contains' | 'absent' | 'unknown';

/** Why a source cannot be read just now. */
export type Unavailable =
  /** No folder was ever picked for it on this device. */
  | 'not-connected'
  /** A folder was, and it is not where it was. */
  | 'unreachable'
  /** A folder was, and the browser wants the person to allow reading it again. */
  | 'permission';

export interface OpenedSource {
  /** Good for one run: it lists once and reads what it listed. Already kept to the scope. */
  reader: RepoReader;
  /** What is known of the source's revision. `dirty` is absent unless it is really known. */
  revision?: { commit?: string; dirty?: boolean };
}

/** Which line of work a folder is on (`SourceContext` on the desktop): a token, never a name. */
export interface ObservedContext {
  kind: 'branch' | 'detached' | 'none' | 'busy';
  token: string;
}

/**
 * A folder as the shell observed it (`source_observe`): a listing with a token per file, and a
 * reader that lists exactly that and reads what it listed. Good for one run, like `open`'s.
 */
export interface ObservedSource {
  state: 'watching' | 'partial' | 'off';
  /** The folder and scope, as a token for this run of the app: equal roots read the same files. */
  root: string;
  tree: string;
  context: ObservedContext;
  revision?: { commit?: string };
  /** `tree` is the one asked about: nothing was listed, and there is no reader. */
  unchanged: boolean;
  files?: [string, string][];
  reader?: RepoReader;
}

export interface SourceAccess {
  /** The person picks a folder for a source. `null` when they do not. The name is the folder's own, as a suggestion. */
  connect(documentKey: string, sourceId: string): Promise<{ name: string } | null>;
  /**
   * A folder the person dropped on the canvas, as the browser handed it over in that drop (a
   * directory handle), kept as `connect` keeps a picked one. `null` when it is not a folder this
   * access can keep. Absent where a drop hands over no folder (the desktop shell takes file drops
   * itself, and the page holds no path).
   */
  connectDropped?(documentKey: string, sourceId: string, dropped: unknown): Promise<{ name: string } | null>;
  /** The person picks a folder again for a source the diagram already lists. `commit` is the one its last snapshot was read at. */
  reconnect(documentKey: string, sourceId: string, commit?: string): Promise<{ name: string; commit: CommitHint } | null>;
  /**
   * Whether a folder is connected for the source on this device and can be read now, asked
   * cheaply: no folder is listed, no file is opened and no revision is read. For a line that says
   * how a source stands; a run still opens the source and finds out for itself.
   */
  standing?(documentKey: string, sourceId: string): Promise<'connected' | Unavailable>;
  /** A reader over the source, kept to `scope`. */
  open(documentKey: string, sourceId: string, scope: string): Promise<OpenedSource | { unavailable: Unavailable }>;
  /** Keeps a source to one folder of what was picked, `''` for all of it. `false` when that is not a folder in it. */
  setScope(documentKey: string, sourceId: string, scope: string): Promise<boolean>;
  /** Lets the connection go. The folder is untouched. */
  forget(documentKey: string, sourceId: string): Promise<void>;
  /** Asks the browser to allow reading a folder again. Must be called from the person's own click. */
  allowAgain?(documentKey: string, sourceId: string): Promise<boolean>;
  /**
   * Where the shell keeps a table of the folder (the desktop): observes it, cheaply when nothing
   * changed (`known`). `fresh` names files whose token is worked out from their bytes whatever their
   * size and time say. Absent where there is no such table (a browser): a run reads every file.
   */
  observe?(documentKey: string, sourceId: string, scope: string, known?: string, fresh?: readonly string[]): Promise<ObservedSource | { unavailable: Unavailable }>;
  /** Starts or stops the shell watching the folder for this document. */
  watch?(documentKey: string, sourceId: string, on: boolean): Promise<void>;
  /** Keeps what was worked out of an observation beside it, for the library. */
  note?(documentKey: string, sourceId: string, note: { tree: string; pending: number; uncertain: number }): Promise<void>;
}
