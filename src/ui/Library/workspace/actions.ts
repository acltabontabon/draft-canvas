import type { PointerEvent, ReactNode } from 'react';
import type { DraftDocument } from '../../../document/types';
import type { LibraryEntry } from '../../../library/types';

/**
 * What a host lets the Library do beyond what every library does (open, pin, archive, collect,
 * search): a browser's storage and the desktop's files differ, and each keeps its own dialogs.
 * Everything here acts on one entry at a time, or opens the host's own dialog first; nothing here
 * deletes several at once.
 */
export interface WorkspaceActions {
  /** Just before an entry opens (a browser starts reviewing source changes the card spoke of). */
  beforeOpen?(entry: LibraryEntry): void;
  /** A new diagram, in this project when one is being looked at. */
  newDiagram(project?: string): void;
  rename?(entry: LibraryEntry): void;
  duplicate?(entry: LibraryEntry): void;
  /** Opens the host's own picker for moving to a project (desktop: a dialog). */
  moveToProject?(entry: LibraryEntry): void;
  /** Or the projects it can move to, as menu choices (browser: a flat list). */
  moveTargets?(entry: LibraryEntry): { label: string; checked?: boolean; run: () => void }[];
  /** A new project, from the rail. */
  newProject?(): void;
  /**
   * A file on disk to the system's Trash, after the host's own confirmation naming its path. Only
   * for what can't go to Recently deleted (`LibraryHost.removable`).
   */
  trash?(entry: LibraryEntry): void;
  /** Shows the file in the system's file manager (desktop). */
  reveal?(entry: LibraryEntry): void;
  /** What a tile's meta line adds for an entry, as a fact ("3 changes to review"), if anything. */
  noteOf?(entry: LibraryEntry): string | null;
  /** A saved version (Quick Look's Versions) opened as a new diagram, beside the one it came from. */
  openVersionCopy?(entry: LibraryEntry, document: DraftDocument, title: string): void;
  /** Whether changes read from its sources wait to be reviewed: what Needs attention lists. */
  needsAttention?(entry: LibraryEntry): boolean;
  /** Controls the header carries for this host (back up, restore, import; add a project). */
  header?: ReactNode;
  /** A notice above the list (a move between addresses, a welcome), when there is one. */
  notice?: ReactNode;
  /** What sits under the list (where diagrams are kept, the last backup). */
  footer?: ReactNode;
  /** Controls a project's view carries (scan again, forget, new canvas in this folder). */
  projectTools?(project: string, folder: string | undefined): ReactNode;
  /** Controls the Recent view carries on a host that keeps a list of files opened lately (clear it). */
  recentTools?: ReactNode;
  /** A card picked up to be dropped on a project in the rail (desktop moves files this way). */
  drag?: {
    onPointerDown(event: PointerEvent<HTMLElement>, entry: LibraryEntry, element: HTMLElement): void;
    ghost: ReactNode;
    /** What a project in the rail would do with the card in hand: take it, refuse it, or (under the pointer) about to. */
    dropState?(project: string): 'accepts' | 'refuses' | 'armed' | undefined;
  };
}
