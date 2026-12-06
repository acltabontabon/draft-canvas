import type { PointerEvent, ReactNode } from 'react';
import type { DraftDocument } from '../../../document/types';
import type { LibraryEntry } from '../../../library/types';
import type { MenuEntry } from './Menu';
import type { NewDiagramPlace } from './model';

/**
 * What a host lets the Library do beyond what every library does (open, pin, archive, collect,
 * search): a browser's storage and the desktop's files differ, and each keeps its own dialogs.
 * Everything here acts on one entry at a time, or opens the host's own dialog first; nothing here
 * deletes several at once.
 */
export interface WorkspaceActions {
  /** Just before an entry opens (a browser starts reviewing source changes the card spoke of). */
  beforeOpen?(entry: LibraryEntry): void;
  /**
   * A new diagram: in this project (and folder) when one is being looked at, else wherever this host
   * starts one (a Quick Draft on the desktop, the browser's own storage). The Library's one way to
   * make a diagram; where it goes is `newDiagramPlace`'s to say, never a view that is not a place.
   */
  newDiagram(place?: NewDiagramPlace): void;
  rename?(entry: LibraryEntry): void;
  duplicate?(entry: LibraryEntry): void;
  /** Opens the host's own picker for moving to a project (desktop: a dialog). */
  moveToProject?(entry: LibraryEntry): void;
  /** Or the projects it can move to, as menu choices (browser: a flat list). */
  moveTargets?(entry: LibraryEntry): { label: string; checked?: boolean; run: () => void }[];
  /**
   * Adding a project, beside the sidebar's Projects: a folder connected (desktop) or a new project
   * made (browser). `warm` gets its dialog ready as the pointer nears.
   */
  addProject?: { label: string; run(): void; warm?(): void };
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
  /** A notice above the list (a move between addresses, a welcome), when there is one. */
  notice?: ReactNode;
  /** What sits under the list (where diagrams are kept, the last backup). */
  footer?: ReactNode;
  /**
   * What a project's menu offers on this host beyond pinning it: rename and delete (browser),
   * disconnect (desktop). Anything that removes says in its own dialog what stays.
   */
  projectMenu?(project: string): MenuEntry[];
  /** What the Recent view's menu offers on a host that keeps a list of files opened lately (clear it). */
  recentMenu?: MenuEntry[];
  /** What every view's menu offers on this host (import, back up, restore). */
  libraryMenu?: MenuEntry[];
  /**
   * A project came into view. A host that lists folders looks at it again if it has not lately:
   * what a watcher missed (a network drive, a folder past its budget) is found without being asked for.
   */
  visitProject?(project: string): void;
  /** Looks at a project's folder again now: the way back when it was not connected, and the menu's Refresh. */
  refreshProject?(project: string): void;
  /** Where a project's folder is, as this host writes it for a person. */
  projectPath?(project: string): string | undefined;
  /** A card picked up to be dropped on a project in the rail (desktop moves files this way). */
  drag?: {
    onPointerDown(event: PointerEvent<HTMLElement>, entry: LibraryEntry, element: HTMLElement): void;
    ghost: ReactNode;
    /** What a project in the rail would do with the card in hand: take it, refuse it, or (under the pointer) about to. */
    dropState?(project: string): 'accepts' | 'refuses' | 'armed' | undefined;
  };
}
