/**
 * Opening a file of a connected source in the person's own editor: something only the desktop app
 * can do, and only through its shell, which builds the address itself for one of a fixed list of
 * editors (`src-tauri/src/sources/editor.rs`). The page never names a program or a path.
 *
 * This is the one place the editor's interface asks. The desktop app says how as it starts
 * (`setSourceEditorReach`); in a browser nothing does, and a reference is shown as plain text.
 */

export interface SourceEditorReach {
  /** Whether an editor is chosen in Settings. */
  chosen(): boolean;
  /** Tells `listener` when that changes. Returns the way to stop. */
  subscribe(listener: () => void): () => void;
  /** Opens `path` of the open diagram's source `sourceId`, at `line` when given. `false` when it could not be asked for. */
  open(sourceId: string, path: string, line?: number): Promise<boolean>;
  /** Shows the setting where an editor is chosen. */
  choose(): void;
}

let reach: SourceEditorReach | null = null;
const listeners = new Set<() => void>();

/** Set by the desktop app as it starts, and by tests. `null` goes back to there being no way. */
export function setSourceEditorReach(next: SourceEditorReach | null): void {
  reach = next;
  for (const listener of listeners) listener();
}

export function sourceEditorReach(): SourceEditorReach | null {
  return reach;
}

/** For `useSyncExternalStore`: told when the way itself is set or let go, and when the choice of editor changes. */
export function subscribeSourceEditor(listener: () => void): () => void {
  listeners.add(listener);
  const stop = reach?.subscribe(listener);
  return () => {
    listeners.delete(listener);
    stop?.();
  };
}

/** `none`: nothing here opens a file. `choose`: the desktop app, with no editor chosen yet. `open`: one is. */
export function sourceEditorState(): 'none' | 'choose' | 'open' {
  return reach ? (reach.chosen() ? 'open' : 'choose') : 'none';
}
