import { useCallback, useEffect, useRef, useState } from 'react';
import { cloneDocumentAsNew, createDocument, isUntouched } from '../document/factory';
import { DEFAULT_TITLE, titleWithSuffix } from '../document/sanitize';
import { createId } from '../document/ids';
import { realRepairs } from '../document/validate';
import { totals } from '../depth/tree';
import { LIMITS } from '../document/limits';
import type { DraftDocument, DraftSummary, Project } from '../document/types';
import { hostKind } from '../host/hostInfo';
import { clearDocUrl, docIdFromLocation, pushDocUrl, replaceDocUrl, takeOwnStepBack } from '../lib/documentUrl';
import { clearShareFragment, decodeShareLink, sharePayloadFromHash, shareLinkIsProtected } from '../share';
import { discardReloadStash, stashForReload, takeReloadStash } from '../storage/reloadStash';
import { logDiagnostic } from '../lib/diagnostics';
import { loadFailureNotice } from '../lib/staleChunk';
import { exampleCanvas } from '../gallery/example';
import { Autosave } from '../storage/autosave';
import { storageFailureNotice } from '../storage/saveFailure';
import { getRepository, reconcileMetadata, type DraftRepository } from '../storage';
import { IndexedDbRepository, onStorageSuperseded } from '../storage/IndexedDbRepository';
import { onLibraryChanged, patchLibrary, readDeletedIds } from '../storage/libraryStore';
import { forgetOpened, lastOpened, launchChoice, rememberOpened } from '../lib/launch';
import { useCollabStore } from './collabStore';
import { useUiStore } from './uiStore';
import { veilCovers } from './openingCover';
import { putInHand } from './settle';
import { deviceStyle } from './styleStore';
import { onWordsHeld, saveWordsNow, withWordsInHand } from './wordsInHand';

type EditorStoreModule = typeof import('./editorStore');

/** What stays on screen when a failed save keeps the diagram open: the status bar has the way out. */
const UNSAVED_STAYS_OPEN =
  'Your latest changes couldn’t be saved to this browser. Use the status bar to retry, export a copy, or leave without saving.';

/**
 * The editor store — with the node renderer, routing, and starter builder it pulls in — is most of
 * the editor's code, and the Library never touches it. Loaded the first time a canvas opens (the
 * editor chunk warms it in the background anyway), then kept.
 */
let editorStoreModule: EditorStoreModule | null = null;
async function loadEditorStore(): Promise<EditorStoreModule> {
  editorStoreModule ??= await import('./editorStore');
  return editorStoreModule;
}

/** How often, at most, a save measures the file it wrote. Serializing a large diagram costs a few
 *  tens of milliseconds, which is fine now and then, not after every burst of typing. */
const SIZE_CHECK_INTERVAL_MS = 15_000;
/** How much longer than that a canvas far below the limit waits before it is measured again. */
const MAX_SIZE_CHECK_BACKOFF = 20;
let lastSizeCheck = 0;
let sizeWarnedFor: string | null = null;
/**
 * What the last measurement of a canvas found. Measuring every interval cost a compact
 * `JSON.stringify` of the whole file every 15 seconds of editing, and a canvas between the two
 * thresholds paid for the full indented serialization each time too, for as long as it stayed open.
 */
let lastMeasured: {
  id: string;
  at: number;
  /** Compact JSON length. */
  compact: number;
  /** Elements across every room when measured — growth there is what moves the size most. */
  elements: number;
  /** Indented over compact length, once a canvas has been near enough to need the real thing. */
  ratio: number | null;
} | null = null;

/**
 * Warns once per canvas when the file is nearing what an import accepts (`LIMITS.maxFileBytes`). The
 * browser stores more than that without complaint, so without this a big canvas could grow into an
 * export that Draft Canvas itself refuses to open again.
 */
const IN_RECENTLY_DELETED = 'That diagram is in Recently deleted. Restore it from the Library to open it.';

/** What is in Recently deleted now: a browser's own list, and nothing where it cannot be read. */
function deletedNow(): Promise<ReadonlySet<string>> {
  return hostKind() ? Promise.resolve(new Set<string>()) : readDeletedIds().catch(() => new Set<string>());
}

function warnIfNearFileLimit(module: EditorStoreModule, notify: (message: string, tone?: 'info' | 'error') => void): void {
  const now = Date.now();
  if (now - lastSizeCheck < SIZE_CHECK_INTERVAL_MS) return;
  lastSizeCheck = now;
  const file = module.fileOf(module.useEditorStore.getState());
  const id = file.metadata.id;
  if (sizeWarnedFor === id) return;
  const counts = totals(file);
  const elements = counts.nodes + counts.edges + counts.flows;
  const previous = lastMeasured?.id === id ? lastMeasured : null;
  const compactThreshold = LIMITS.maxFileBytes * 0.4;
  if (previous) {
    // A canvas far below the threshold is measured less often the further below it is, unless its
    // element count has moved enough to matter; text typed into existing shapes grows it slowly.
    const headroom = compactThreshold / Math.max(1, previous.compact);
    const backoff = Math.min(MAX_SIZE_CHECK_BACKOFF, Math.max(1, Math.floor(headroom)));
    const grew = Math.abs(elements - previous.elements) > Math.max(10, previous.elements * 0.1);
    if (!grew && now - previous.at < SIZE_CHECK_INTERVAL_MS * backoff) return;
  }
  // The file is written indented (about 1.7x the compact size), and it is the written file that has to
  // open again: measuring the compact text let a canvas past the limit save with no warning at all.
  // So only a canvas that could be near it pays for the real serialization.
  const compact = JSON.stringify(file).length;
  const ratio = previous?.ratio ?? null;
  lastMeasured = { id, at: now, compact, elements, ratio };
  if (compact < compactThreshold) return;
  // Once the real ratio is known, a canvas whose estimate stays clearly below the warning skips the
  // indented serialization; the margin covers the ratio drifting as the canvas changes.
  if (ratio !== null && compact * ratio < LIMITS.maxFileBytes * 0.7) return;
  void import('../export/project').then(({ serializeDocument }) => {
    // UTF-16 length is a lower bound on the UTF-8 bytes, which is the right side to err on for a warning.
    const bytes = serializeDocument(file).length;
    if (lastMeasured?.id === id) lastMeasured.ratio = bytes / Math.max(1, compact);
    if (bytes < LIMITS.maxFileBytes * 0.8 || sizeWarnedFor === id) return;
    sizeWarnedFor = id;
    warnSize(bytes, notify);
  });
}

function warnSize(bytes: number, notify: (message: string, tone?: 'info' | 'error') => void): void {
  const mb = (bytes / 1024 / 1024).toFixed(1);
  notify(
    bytes >= LIMITS.maxFileBytes
      ? `This diagram is ${mb} MB — more than a file can hold (${LIMITS.maxFileBytes / 1024 / 1024} MB), so its export won’t open again. Move parts into their own diagrams.`
      : `This diagram is ${mb} MB, close to the ${LIMITS.maxFileBytes / 1024 / 1024} MB a file can hold. Consider moving parts into their own diagrams.`,
    bytes >= LIMITS.maxFileBytes ? 'error' : 'info',
  );
}

/**
 * Fit a canvas as it arrives, when that is what arriving means.
 *
 * Shared by every path that puts a stored document into the editor — opening from the Library,
 * adopting an import, and the desktop host — so the rule lives in one place rather than being
 * re-derived at each door. Must be called *after* `setDocument`, which clears the request it sets
 * along with the rest of the outgoing canvas's UI state.
 */
export function arriveWith(document: DraftDocument, context: { reopening: boolean; fresh?: boolean }): void {
  const ui = useUiStore.getState();
  // A canvas just created (blank, or seeded by a Starter) already opens at the right viewport —
  // a blank one at the ordinary default, a seeded one computed before the editor ever mounted (see
  // `openingViewportFor`) — so only a genuinely *opened* diagram needs `Canvas.tsx` to fit it.
  if (!context.reopening && !context.fresh) ui.requestOpenFit(document.metadata.id);
  // Reopening (or recreating) the same id a still-unresolved fit request was waiting on — the pane
  // never got measured before this arrival superseded it — must not let that stale request fit the
  // canvas out from under whatever camera this arrival means to show instead.
  else ui.clearOpenFit(document.metadata.id);
  // The veil a diagram arrives behind (`ui/common/OpeningVeil.tsx`): up before the editor is put
  // together, lifted by the canvas once it is drawn. Every door raises it a beat earlier, to fade
  // over the screen being left (`coverFor` below); this is what holds it for a door that does not.
  // Not for the canvas already on screen taking a newer copy of itself, which changes in place.
  if (!context.reopening) ui.beginOpening(document.metadata.id, document.metadata.title);
}

/** What a cross-tab conflict can be settled with — see `DocumentSession.resolveConflict`. */
export type ConflictChoice = 'both' | 'keep' | 'discard';

export interface DocumentSession {
  /** A protected link lives in memory only; locking discards its decrypted document. */
  sharedLink?: {
    locked: boolean;
    unlock: (passphrase: string) => Promise<string | null>;
    lock: () => void;
    dismiss: () => void;
  };
  ready: boolean;
  repository: DraftRepository | null;
  /** False when the browser refused persistent storage; the UI says so plainly. */
  durable: boolean;
  library: DraftSummary[];
  refreshLibrary: () => Promise<void>;
  openDocument: (id: string) => Promise<void>;
  /** A blank canvas, or — given a `starterId` — one already holding that
   *  Architecture Starter, titled after it unless `title` says otherwise. */
  /** `projectId`: made from a project's view, the canvas belongs to that project. */
  newDocument: (title?: string, starter?: 'example' | DraftDocument, projectId?: string) => Promise<void>;
  adoptDocument: (document: DraftDocument, options?: { fresh?: boolean }) => Promise<void>;
  /** Puts diagrams from outside in the Library and opens none: several files brought in at once.
   *  Resolves how many it now holds, and why the others could not be stored. */
  keepDocuments: (documents: readonly DraftDocument[]) => Promise<{ kept: number; error?: unknown }>;
  /**
   * Shows a diagram that arrived by share link (`src/share/`): read-only (`uiStore.readOnly`), never
   * saved, never autosaved — it is not in the library until `makeEditableCopy` puts a copy there.
   */
  openShared: (document: DraftDocument) => Promise<void>;
  /**
   * Shows the owner's file in a collaboration session this person joined: never stored or autosaved,
   * like a shared diagram — it is the owner's file, kept equal by the session — but editable unless
   * the owner made them view-only (`collabBridge` sets that). Leaving the canvas leaves the session.
   */
  openCollaborative: (document: DraftDocument) => Promise<boolean>;
  /** Copies the shared diagram on screen into the library, under a fresh id, and opens that copy editable. */
  makeEditableCopy: () => Promise<void>;
  /**
   * Resolves `true` once the canvas is closed, `false` when unsaved work kept it open. Also `true`
   * when a newer navigation took over while this one was saving: the canvas was left, by that one.
   */
  closeDocument: () => Promise<boolean>;
  /** Leaves the canvas on screen for a new one (blank, the example, or a starter), as one navigation:
   *  nothing is made if unsaved work keeps the canvas open, or if something newer was asked for meanwhile. */
  replaceWithNew: (starter?: 'example' | DraftDocument) => Promise<void>;
  /**
   * After another tab deleted or changed the open canvas: `both` saves this tab's copy as a new
   * diagram, opens it, and leaves the stored one as it is; `keep` saves this tab's copy over it;
   * `discard` reloads the stored copy, or closes the canvas when it was deleted.
   */
  resolveConflict: (choice: ConflictChoice) => Promise<void>;
  /** Writes what is waiting now: after a failed save, or asked for (`⌘S`). Resolves whether it reached storage. */
  retrySave: () => Promise<boolean>;
  /**
   * After a failed save: downloads the diagram on screen as a `.draftcanvas` file — the live copy,
   * whatever did or did not reach storage — so leaving costs nothing.
   */
  exportUnsaved: () => Promise<void>;
  /** After a failed save: gives up the changes that could not be stored and returns to the Library. */
  leaveWithoutSaving: () => Promise<void>;
  renameDocument: (id: string, title: string) => Promise<void>;
  duplicateDocument: (id: string) => Promise<void>;
  deleteDocument: (id: string) => Promise<void>;
  openId: string | null;
  /** Optional, flat canvas grouping — see `document/types.ts`'s `Project`. */
  projects: Project[];
  refreshProjects: () => Promise<void>;
  createProject: (name: string) => Promise<Project | undefined>;
  renameProject: (id: string, name: string) => Promise<void>;
  /** Removes the project; its canvases move to Unorganized, never deleted. */
  deleteProject: (id: string) => Promise<void>;
  moveDocumentToProject: (id: string, projectId: string | undefined) => Promise<void>;
}

/**
 * Owns the lifecycle of the locally stored document library and keeps the open
 * document saved.
 *
 * Every path here is local. There is no fetch, no sync, and no id that means
 * anything to anyone but this browser.
 */
export function useDocumentSession(): DocumentSession {
  const [repository, setRepository] = useState<DraftRepository | null>(null);
  const [library, setLibrary] = useState<DraftSummary[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [openId, setOpenIdState] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  const autosave = useRef<Autosave | null>(null);
  /** Bumped by every open/create: an earlier one still loading when a later one started must not
   *  land on top of it (a slow decrypt resolving after the user already opened something else). */
  const navigation = useRef(0);
  /** A New canvas already on its way — a double-click must not make two. */
  const creating = useRef(false);
  /**
   * `openId` for `openDocument` to read without depending on it.
   *
   * It answers a question the editor store cannot: *is this canvas already the one on screen?*
   * Closing a canvas clears `openId` but deliberately leaves the store holding the document, so
   * "the store still has this file" means only that it was open at some point.
   *
   * A ref and not a dependency, because `openDocument` must keep one identity for the life of the
   * session: `useHostDocument`'s effect depends on it, and rebuilding it on every open would tear
   * down the host's message subscription each time a canvas was opened.
   */
  const openIdRef = useRef<string | null>(null);
  // The ref moves with the state, not an effect later: code that runs as an open finishes — the
  // arrival effect deciding what the address should say — read it while it still said "nothing
  // open", cleared the address, and (a reload keeps `history.state`) stepped Back to the Library.
  // Firefox users landed on the Library on every refresh.
  /**
   * True while the open canvas came from a share link. A ref, like `openIdRef`: the autosave effect
   * below reads it to stay away from a diagram that is nobody's file, and every path that puts a
   * real, stored document on screen clears it through `leaveShared`.
   */
  const sharedRef = useRef(false);

  /** What is being typed (or nudged) is part of the canvas being left, whichever way it is left: put in it first. */
  const settleEditor = useCallback(() => {
    if (openIdRef.current !== null) editorStoreModule?.settling(putInHand);
  }, []);

  /**
   * Raises the opening veil for `document` and waits until it covers what is on screen, so the
   * screen being left fades out under it and is never cut away (`openingCover.ts`). Called last
   * before the block that puts a document into the editor, with nothing awaited after it.
   *
   * False when a newer open or a return home was asked for meanwhile: the veil comes down again and
   * the caller stops, exactly as it does for any other superseded request. The canvas on screen
   * taking a newer copy of itself has nothing to leave and is not covered.
   */
  const coverFor = useCallback(async (document: DraftDocument, request: number): Promise<boolean> => {
    const id = document.metadata.id;
    if (openIdRef.current === id) return true;
    const ui = useUiStore.getState();
    ui.beginOpening(id, document.metadata.title);
    await veilCovers();
    if (request === navigation.current) return true;
    ui.endOpening(id);
    return false;
  }, []);

  const setOpenId = useCallback((id: string | null) => {
    const left = openIdRef.current;
    // Only now that something else is on screen. Let go as it was asked for, a diagram that then would
    // not open left this one taking edits into Recently deleted, and calling them saved.
    if (left !== null && (left !== id || sharedRef.current)) autosave.current?.leave(left);
    openIdRef.current = id;
    setOpenIdState(id);
    // Closing the canvas you are sharing (Home, Back, deleting it) ends the session. Left running, it
    // took collaborators' edits into a file that no longer saved, and reopening the canvas then sent
    // the stored copy back out over them. Already loaded while hosting, so this pulls in nothing.
    if (id === null && useCollabStore.getState().role === 'host') {
      void import('./collabBridge').then((bridge) => bridge.stopHosting('owner-left'));
    }
  }, []);
  const notify = useUiStore((state) => state.notify);
  const [protectedShareHash, setProtectedShareHash] = useState<string | null>(() =>
    !hostKind() && shareLinkIsProtected(window.location.hash) ? window.location.hash : null,
  );
  const [shareLocked, setShareLocked] = useState(protectedShareHash !== null);
  const shareAttempt = useRef(0);
  const openedShareHash = useRef<string | null>(null);
  const leaveShared = useCallback(() => {
    shareAttempt.current += 1;
    openedShareHash.current = null;
    setProtectedShareHash(null);
    setShareLocked(false);
    if (!sharedRef.current) return;
    sharedRef.current = false;
    useUiStore.getState().setReadOnly(null);
    clearShareFragment();
    // A collaborator's copy leaving the screen is leaving the session. Loaded with the editor, which
    // a collaborator's copy always is by now, so this never pulls the editor into the Library.
    void import('./collabBridge').then((bridge) => bridge.leaveSession());
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const repo = await getRepository();
      if (cancelled) return;
      setRepository(repo);
      try {
        setLibrary(await listShown(repo));
        setProjects(await repo.listProjects());
      } catch (error) {
        // Without this, a thrown `list()`/`listProjects()` left `ready`
        // false forever — the Library screen shows "Opening local
        // storage…" indefinitely, with no error and no way to retry.
        logDiagnostic(error, { operation: 'library-startup' });
        notify('Couldn’t read the diagrams stored in this browser. Try reloading the page.', 'error');
      }
      if (cancelled) return;
      setReady(true);
      if (!repo.durable && !hostKind()) {
        notify(
          'This browser is not allowing local storage, so diagrams are kept in memory only. Export before closing the tab.',
          'error',
        );
      }
      // Gives rows written before fingerprints existed their shape. Kicked off once, fire-and-forget:
      // it never blocks opening or editing anything. The library re-reads only when a row actually
      // changed — the common case, every launch after the first, changes nothing.
      if (repo instanceof IndexedDbRepository) {
        void repo
          .backfillSummaries()
          .then(async ({ updated }) => {
            if (updated > 0 && !cancelled) setLibrary(await listShown(repo));
          })
          .catch((error: unknown) => logDiagnostic(error, { operation: 'library-backfill' }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [notify]);

  // This tab's database connection is gone — let go so a newer build in another tab can upgrade the
  // database, or closed by the browser — and nothing here saves any more until a reload.
  useEffect(
    () =>
      onStorageSuperseded((reason) =>
        notify(
          reason === 'lost'
            ? 'Lost the connection to this browser’s storage, so this tab can’t save any more. Export recent changes, then reload.'
            : 'Draft Canvas was updated in another tab, so this tab can’t save any more. Export recent changes, then reload.',
          'error',
        ),
      ),
    [notify],
  );

  // One autosave controller per repository, torn down with it.
  useEffect(() => {
    if (!repository) return;
    // While a save has failed (or met a change it cannot resolve), what is on screen is the only
    // copy of the edits since the last good one. The stash below carries them across a reload of
    // this tab and nothing else, so closing the tab dropped them without a word. The browser asks
    // first, for exactly as long as that is true: `beforeunload` costs the back/forward cache, which
    // is why a page whose saves are landing never registers it. The desktop shell has its own
    // conversation on the way out.
    const askBeforeLeaving = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    const guardLeaving = (on: boolean) => {
      if (hostKind()) return;
      if (on) window.addEventListener('beforeunload', askBeforeLeaving);
      else window.removeEventListener('beforeunload', askBeforeLeaving);
    };
    const controller = new Autosave({
      repository,
      // Saves only ever run for an open canvas, so the store is loaded by the time one reports.
      onStateChange: (state) => {
        editorStoreModule?.useEditorStore.getState().setSaveState(state);
        guardLeaving(state.status === 'error');
        if (state.status === 'saved' && editorStoreModule) warnIfNearFileLimit(editorStoreModule, notify);
      },
      onMetadataAdopted: (id, metadata) => editorStoreModule?.useEditorStore.getState().adoptStoredMetadata(id, metadata),
      // A stash outliving its edits' save (a write that failed on reopen and was retried, a page back
      // from the back/forward cache) would otherwise come back over newer work on the next open here.
      onSaved: discardReloadStash,
      // The status bar keeps the choice on screen; this makes sure it's noticed.
      onConflict: (_id, kind) =>
        notify(
          kind === 'deleted'
            ? 'This diagram was deleted in another tab. Nothing you change here is saved unless you choose “Keep this diagram” in the status bar.'
            : 'This diagram was changed in another tab. Choose which copy to keep from the status bar.',
          'error',
        ),
    });
    autosave.current = controller;
    return () => {
      controller.dispose();
      autosave.current = null;
      guardLeaving(false);
    };
  }, [notify, repository]);

  /**
   * Watches the document revision rather than the document itself, so a save is
   * scheduled by an actual edit and never by a re-render.
   */
  useEffect(() => {
    // A shared diagram is read-only and has no row to save into: nothing to track, nothing to schedule.
    if (!openId || sharedRef.current) return;
    let unsubscribe: (() => void) | undefined;
    let stopWords: (() => void) | undefined;
    let cancelled = false;
    // Already loaded — `openId` is only ever set after the document went into the store — so this
    // subscribes a microtask later, before any edit can happen.
    void loadEditorStore().then((module) => {
      const { useEditorStore, fileWithLiveViewport } = module;
      if (cancelled) return;
      // A host owns the file (`useHostDocument.ts` posts every edit to it), and the in-memory
      // repository it opens from is written by that hook before each open and otherwise read only
      // for the open itself: an autosave there cloned and summarized the whole file after every
      // edit for no one. The size warning is the one thing a save did that still matters; it gates
      // its own cost.
      if (hostKind()) {
        unsubscribe = useEditorStore.subscribe((state, previous) => {
          if (sharedRef.current) return;
          if (state.revision !== previous.revision && state.document.metadata.id === openId) warnIfNearFileLimit(module, notify);
        });
        // History follows the host's working copy (the desktop's file or draft), not this id.
        void import('./evolution/bridge').then((history) => {
          const key = history.hostCopyKey();
          if (!cancelled && !sharedRef.current && key) {
            void history.attachHistory(key);
          }
        });
        return;
      }
      // What's on disk right now, so a later save can tell a rename made here from one made in
      // another tab's Library.
      autosave.current?.track(fileWithLiveViewport(useEditorStore.getState()));
      unsubscribe = useEditorStore.subscribe((state, previous) => {
        // A shared or collaborative copy opened under this same id (a stored copy of the owner's
        // diagram keeps its id) doesn't re-run this effect: without the check, every commit in the
        // session was written over this person's own stored canvas.
        if (sharedRef.current) return;
        if (state.revision === previous.revision && state.liveViewport === previous.liveViewport) return;
        // Stepping into or out of a shape is navigation, not an edit: it clears `liveViewport`
        // (folding the camera into the room being left) without bumping `revision`, and saving
        // there would rewrite the file's stamp and tell every other tab it had changed. It is the
        // move itself that must stay quiet, not every change of room: an undo of an edit made
        // somewhere else both writes and moves you, and skipping that one left the undo on screen
        // and absent from disk until some later edit happened to flush it.
        if (state.navigation !== previous.navigation) return;
        if (state.document.metadata.id !== openId) return;
        // No new revision means the camera is all that moved: remembered, but not a content change.
        autosave.current?.schedule(fileWithLiveViewport(withWordsInHand(state)), { cameraOnly: state.revision === previous.revision });
      });
      // Words still being typed are saved as they go: they reach the diagram only when their field is left.
      stopWords = onWordsHeld(() => {
        const state = useEditorStore.getState();
        if (sharedRef.current || state.document.metadata.id !== openId) return;
        autosave.current?.schedule(fileWithLiveViewport(withWordsInHand(state)));
      });
      // Canvas Evolution records this copy's history in the background (`store/evolution/`).
      void import('./evolution/bridge').then((history) => {
        if (!cancelled && !sharedRef.current) void history.attachHistory({ kind: 'library', documentId: openId });
      });
    });
    return () => {
      cancelled = true;
      unsubscribe?.();
      stopWords?.();
      autosave.current?.untrack(openId);
      void import('./evolution/bridge').then((history) => history.detachHistoryFor(openId));
    };
  }, [notify, openId]);

  // A closed tab must not cost the user their last few seconds of work.
  // `beforeunload` is avoided deliberately: it disables the back/forward cache.
  useEffect(() => {
    const flush = () => {
      if (document.visibilityState !== 'hidden') return;
      saveWordsNow();
      void autosave.current?.flush();
    };
    const flushNow = () => {
      settleEditor();
      const controller = autosave.current;
      // The flush is a hope, not a promise: the unload aborts any IndexedDB transaction still open,
      // queued requests included — or doesn't, and the write lands. The stash is what a refresh
      // actually gets its edits back from (`reloadStash.ts`); the desktop shell keeps its own recovery
      // snapshot instead. Flushed first: the write it starts takes its stamp synchronously, and the
      // stash has to know that stamp to recognise the write as its own if it did land.
      void controller?.flush();
      if (!controller || hostKind()) return;
      for (const { document: unsaved, conflict } of controller.unsavedForStash()) {
        const id = unsaved.metadata.id;
        stashForReload(unsaved, {
          base: controller.baselineOf(id),
          stamp: repository?.knownContentStamp?.(id),
          writing: repository?.writingContentStamp?.(id),
          ...(conflict ? { conflict: true as const } : {}),
        });
      }
    };
    window.addEventListener('visibilitychange', flush);
    window.addEventListener('pagehide', flushNow);
    return () => {
      window.removeEventListener('visibilitychange', flush);
      window.removeEventListener('pagehide', flushNow);
    };
  }, [repository, settleEditor]);

  const refreshLibrary = useCallback(async () => {
    if (!repository) return;
    setLibrary(await listShown(repository));
  }, [repository]);

  // A diagram moved to or out of Recently deleted (here or in another tab) leaves or rejoins the
  // list. Other library changes (a pin, a collection) leave it as it is. The one on screen went on
  // taking edits and saying "Saved locally", into a diagram that is deleted for good in a month.
  useEffect(() => {
    if (!repository || hostKind()) return;
    let shown: string | null = null;
    const look = async () => {
      const ids = await readDeletedIds();
      const open = sharedRef.current ? null : openIdRef.current;
      if (open !== null) {
        // Out of Recently deleted because it was deleted for good is not taken out of it.
        if (ids.has(open) || (await repository.has(open).catch(() => true))) autosave.current?.setDeletedElsewhere(open, ids.has(open));
        else if (openIdRef.current === open) autosave.current?.setGoneElsewhere(open);
      }
      const now = [...ids].sort().join('|');
      const changed = shown !== null && now !== shown;
      shown = now;
      if (changed) await refreshLibrary().catch((error: unknown) => logDiagnostic(error, { operation: 'refresh-library' }));
    };
    void look();
    // A tab in the background, or kept by the back/forward cache, may have been told nothing.
    const onVisible = () => {
      if (document.visibilityState === 'visible') void look();
    };
    document.addEventListener('visibilitychange', onVisible);
    const stop = onLibraryChanged(() => void look());
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      stop();
    };
  }, [repository, refreshLibrary]);

  /**
   * Whether the canvas on screen may be replaced by another. `closeDocument` has always asked; the
   * paths that swap one canvas for another directly (a file dropped on the open canvas, a link to
   * another diagram) did not, and the one autosave controller carries its pending edits, failed save
   * and unresolved cross-tab conflict across the swap: the new canvas inherited the old one's
   * conflict (so none of its edits were saved) or took its place in the queue of unsaved work.
   */
  const mayLeaveCurrent = useCallback(
    async (nextId: string | null): Promise<boolean> => {
      if (openIdRef.current === null || openIdRef.current === nextId) return true;
      settleEditor();
      if (sharedRef.current) return true;
      if ((await autosave.current?.flushToLeave()) ?? true) return true;
      const conflict = editorStoreModule?.useEditorStore.getState().save.conflict;
      notify(
        conflict
          ? 'Choose which copy to keep in the status bar before opening another diagram.'
          : UNSAVED_STAYS_OPEN,
        'error',
      );
      return false;
    },
    [notify, settleEditor],
  );

  const openDocument = useCallback(
    async (id: string) => {
      if (!repository) return;
      const request = (navigation.current += 1);
      if (!(await mayLeaveCurrent(id)) || request !== navigation.current) return;
      let loaded: DraftDocument | null;
      try {
        loaded = await repository.load(id);
      } catch (error) {
        logDiagnostic(error, { operation: 'open-document', documentId: id });
        loaded = null;
      }
      // Edits the page was leaving with as it last unloaded (`reloadStash.ts`): written to the store
      // first, so everything after this is the ordinary open — unless another tab has saved other
      // content since, in which case the stash is the stale one.
      // The stash is what is stored once it's read (the entry is gone), and the stored copy is what is
      // on disk until the stash lands — tracked as such, so a failed write below leaves it pending.
      let stashedUnsaved: DraftDocument | null = null;
      let stashedConflict: DraftDocument | null = null;
      const stash = loaded ? takeReloadStash(id) : null;
      if (loaded && stash) {
        // The content stamp, when both are known: a rename or move in another tab bumps `updatedAt`
        // but keeps the stamp, and comparing times alone dropped a stash of real edits over a rename.
        // The stash is this tab's own when the row still holds the content its edits were made over, or
        // what the write the unload interrupted stored if it landed after all. Any other stamp is
        // another tab's content: newer by the clock or not, it's the user's to choose, exactly as when
        // a save finds it — times alone overwrote another tab's work with an older stash.
        const storedStamp = repository.knownContentStamp?.(id);
        const stamped = stash.stamp !== undefined && storedStamp !== undefined;
        const ours = stamped && (storedStamp === stash.stamp || storedStamp === stash.writing);
        if (stash.conflict || (stamped && !ours)) {
          stashedConflict = stash.document;
          // For a refresh before the choice is made; gone once it is.
          stashForReload(stash.document, { ...stash, conflict: true });
        } else if (ours || stash.document.metadata.updatedAt >= loaded.metadata.updatedAt) {
          try {
            // With the stash's own baseline, a rename made elsewhere meanwhile is kept, not reverted.
            const adopted = await repository.save(stash.document, stash.base);
            loaded = adopted && stash.base ? reconcileMetadata(stash.document, stash.base, adopted) : stash.document;
          } catch (error) {
            // A failed write must not cost the stash or the canvas: open the stashed copy in memory,
            // unsaved, so autosave retries it — and keep the stash for a refresh in the meantime.
            logDiagnostic(error, { operation: 'open-document-stash', documentId: id });
            stashForReload(stash.document, stash);
            stashedUnsaved = stash.document;
          }
        }
      }
      if (request !== navigation.current) return;
      if (!loaded) {
        // Said once per attempt: `notify` already folds the same message shown twice into one.
        notify(
          repository.takeLoadFailure?.(id) === 'newer'
            ? 'A newer version of Draft Canvas saved this diagram, so this version can’t open it. It is kept untouched; update Draft Canvas to open it.'
            : 'Couldn’t read that diagram from this browser’s storage.',
          'error',
        );
        await refreshLibrary().catch((error: unknown) => {
          logDiagnostic(error, { operation: 'open-document-refresh', documentId: id });
        });
        return;
      }
      let editorStore: EditorStoreModule;
      try {
        editorStore = await loadEditorStore();
      } catch (error) {
        // The editor's chunk didn't arrive (offline, or a deploy replaced it): say so rather than
        // leaving the click to do nothing.
        logDiagnostic(error, { operation: 'load-editor', documentId: id });
        const notice = loadFailureNotice(error, 'The editor couldn’t be loaded. Check your connection and try again.');
        notify(notice.message, 'error', notice.action);
        return;
      }
      if (request !== navigation.current || !(await coverFor(loaded, request))) return;
      // Reopening the canvas already open (taking another tab's copy) keeps `openId`, so the effect
      // that tracks a newly opened document doesn't run again. Tracked before `setDocument`: the
      // still-live autosave subscription sees that revision bump, and must recognise the copy it
      // hands over as the stored one rather than write it again.
      leaveShared();
      autosave.current?.track(loaded);
      if (stashedUnsaved) {
        // Scheduled against the stored copy just tracked, so it is written as an edit of it; the
        // status reads "unsaved" until it lands.
        autosave.current?.schedule(stashedUnsaved);
        loaded = stashedUnsaved;
      } else if (stashedConflict) {
        // On screen and held back, as when a save finds another tab's content: the status bar offers
        // the choice, and the other tab's copy is a click away.
        autosave.current?.holdConflict(stashedConflict);
        loaded = stashedConflict;
      }
      // Reopening the same canvas — the desktop shell reloading the file after an outside edit, or taking
      // another tab's copy — should leave you standing in the room you were in, as long as the
      // shape you were inside is still there. Opening a *different* canvas always starts at the
      // top, the same way it never opens into a flow.
      const reopening = editorStore.useEditorStore.getState().document.metadata.id === loaded.metadata.id;
      editorStore.useEditorStore.getState().setDocument(loaded, { keepPath: reopening });
      // After `setDocument`, which clears both of these along with the rest of the previous
      // canvas's UI state — raising them before it would be undone a line later.
      // Deliberately not `reopening`: that one asks whether the *store* still holds this file (so a
      // reload keeps the room you were standing in), and it stays true after you have gone back to
      // the Library — closing a canvas clears `openId` but leaves the store holding it. Arriving is
      // a question about the screen, not about the store.
      arriveWith(loaded, { reopening: openIdRef.current === loaded.metadata.id });
      // What the load had to repair is kept in memory only until the next real edit saves it — say so
      // now, rather than let the diagram quietly differ from what was stored.
      const repairs = repository.takeRepairs?.(id);
      if (repairs && repairs.length > 0) {
        notify(`Opened with repairs, kept on your next edit: ${repairs.join(' ')}`);
      }
      setOpenId(loaded.metadata.id);
    },
    [coverFor, leaveShared, mayLeaveCurrent, notify, refreshLibrary, repository, setOpenId],
  );

  const openShared = useCallback(
    async (document: DraftDocument) => {
      const request = (navigation.current += 1);
      // A share link replaces the canvas on screen like any other open: without asking first, a
      // canvas with a failed save or an unresolved conflict was swapped out with nothing saved.
      if (!(await mayLeaveCurrent(null)) || request !== navigation.current) return;
      let editorStore: EditorStoreModule;
      try {
        editorStore = await loadEditorStore();
      } catch (error) {
        logDiagnostic(error, { operation: 'load-editor', documentId: document.metadata.id });
        const notice = loadFailureNotice(error, 'The editor couldn’t be loaded. Check your connection and try again.');
        notify(notice.message, 'error', notice.action);
        return;
      }
      if (request !== navigation.current || !(await coverFor(document, request))) return;
      // Marked before `setOpenId`, so the autosave effect that runs for the new id sees it and stays
      // out. Deliberately no `autosave.track`, no repository write, no address entry: the diagram
      // exists only on screen until `makeEditableCopy` is asked for.
      sharedRef.current = true;
      // A dialog left open over the diagram being replaced (the link was made and followed in the
      // same tab) belonged to that diagram. The viewer shares the editor's screen now, so it would
      // stay up over the shared one and hold it inert.
      useUiStore.getState().setExportOpen(false);
      useUiStore.getState().setCollabOpen(false);
      useUiStore.getState().setReadOnly({ sharedTitle: document.metadata.title });
      // Read in the viewer (`setReadOnly` above put it on screen). It is not a presentation, and is
      // no longer made to pass for one.
      editorStore.useEditorStore.getState().setDocument(document);
      arriveWith(document, { reopening: false });
      setOpenId(document.metadata.id);
    },
    [coverFor, mayLeaveCurrent, notify, setOpenId],
  );

  const openCollaborative = useCallback(
    async (document: DraftDocument) => {
      const request = (navigation.current += 1);
      if (!(await mayLeaveCurrent(null)) || request !== navigation.current) return false;
      let editorStore: EditorStoreModule;
      try {
        editorStore = await loadEditorStore();
      } catch (error) {
        logDiagnostic(error, { operation: 'load-editor', documentId: document.metadata.id });
        const notice = loadFailureNotice(error, 'The editor couldn’t be loaded. Check your connection and try again.');
        notify(notice.message, 'error', notice.action);
        return false;
      }
      if (request !== navigation.current || !(await coverFor(document, request))) return false;
      // As `openShared`: marked first, so autosave never touches the owner's file from here.
      sharedRef.current = true;
      editorStore.useEditorStore.getState().setDocument(document);
      arriveWith(document, { reopening: false });
      setOpenId(document.metadata.id);
      return true;
    },
    [coverFor, mayLeaveCurrent, notify, setOpenId],
  );

  /** The address carries a share payload: decode it as an import, then show it read-only. */
  const openFromShareHash = useCallback(async (passphrase?: string): Promise<string | null> => {
    const hash = window.location.hash;
    openedShareHash.current = hash;
    const attempt = ++shareAttempt.current;
    let result: Awaited<ReturnType<typeof decodeShareLink>>;
    try {
      result = await decodeShareLink(hash, passphrase);
    } catch (error) {
      logDiagnostic(error, { operation: 'open-share-link' });
      result = { ok: false, error: 'This share link couldn’t be read in this browser.' };
    }
    if (attempt !== shareAttempt.current || window.location.hash !== hash) return null;
    if (!result) return null;
    if (!result.ok) {
      if ('needsPassphrase' in result) {
        setProtectedShareHash(hash);
        setShareLocked(true);
        return passphrase === undefined ? null : result.error;
      }
      setProtectedShareHash(null);
      setShareLocked(false);
      clearShareFragment();
      notify(`This share link couldn’t be opened. ${result.error}`, 'error');
      return result.error;
    }
    await openShared(result.document);
    const { useEditorStore } = await loadEditorStore();
    if (useEditorStore.getState().document.metadata.id !== result.document.metadata.id) return 'The diagram couldn’t be opened.';
    setProtectedShareHash(result.protected ? hash : null);
    setShareLocked(false);
    if (result.start) {
      for (const id of result.start.path) useEditorStore.getState().enterInside(id);
      if (result.start.flowId) {
        useUiStore.getState().clearOpenFit(result.document.metadata.id);
        useUiStore.setState({ sharedFlowIntroduction: { documentId: result.document.metadata.id, flowId: result.start.flowId } });
      }
    }
    if (result.startWarning) notify(result.startWarning);
    const repaired = realRepairs(result.repairs);
    if (repaired.length > 0) notify(`Opened with repairs: ${repaired.join(' ')}`);
    return null;
  }, [notify, openShared]);

  const lockShared = useCallback(() => {
    shareAttempt.current += 1;
    setShareLocked(true);
    // Clear the file, selection and undo history before showing the unlock screen. Neither the
    // passphrase nor the decrypted diagram is cached for the next unlock.
    editorStoreModule?.useEditorStore.getState().setDocument(createDocument());
    sharedRef.current = false;
    useUiStore.getState().setReadOnly(null);
    setOpenId(null);
  }, [setOpenId]);

  const dismissSharedLock = useCallback(() => {
    shareAttempt.current += 1;
    setProtectedShareHash(null);
    setShareLocked(false);
    openedShareHash.current = null;
    clearShareFragment();
    if (openIdRef.current && !sharedRef.current) replaceDocUrl(openIdRef.current);
  }, []);

  /** Stores a diagram that came from outside, as what it is here: the stored copy. */
  const storeIncoming = useCallback(
    async (store: DraftRepository, incoming: DraftDocument): Promise<DraftDocument> => {
      // A `projectId` from a document authored in a different browser
      // profile (or whose project was deleted here) would make the canvas
      // invisible in the Library — excluded from Unorganized, with no
      // reachable project view to move it out of. Repair, don't reject: the
      // same discipline `document/validate.ts` already applies to every
      // other unresolvable reference, just one layer up (a pure function has
      // no repository to check the real project list against).
      let document = incoming;
      if (incoming.metadata.projectId && !projects.some((p) => p.id === incoming.metadata.projectId)) {
        const metadata = { ...incoming.metadata };
        delete metadata.projectId;
        document = { ...incoming, metadata };
      }
      // An imported file keeps the id it was exported with, so re-importing an
      // older export of a canvas that still lives here would `put` straight
      // over the newer local copy. Keep both instead: the import becomes a new
      // canvas. An unreadable existing row counts as taken, never as free — so this asks whether
      // anything is stored under the id, not whether it can be read.
      const taken = await store.has(document.metadata.id).catch(() => true);
      // Taken by one in Recently deleted, it is still a new canvas, but nothing in sight shares its
      // name, so it keeps its own.
      const outOfSight = taken && !hostKind() && (await readDeletedIds()).has(document.metadata.id);
      if (taken) document = cloneDocumentAsNew(document, outOfSight ? document.metadata.title : titleWithSuffix(document.metadata.title, ' copy'));
      await store.save(document);
      return document;
    },
    [projects],
  );

  const keepDocuments = useCallback(
    async (documents: readonly DraftDocument[]) => {
      if (!repository) return { kept: 0 };
      let kept = 0;
      let failed: { error: unknown } | null = null;
      for (const document of documents) {
        try {
          await storeIncoming(repository, document);
          kept += 1;
        } catch (error) {
          logDiagnostic(error, { operation: 'keep-document', documentId: document.metadata.id });
          failed = { error };
        }
      }
      await refreshLibrary().catch((error: unknown) => logDiagnostic(error, { operation: 'refresh-library' }));
      return { kept, ...failed };
    },
    [refreshLibrary, repository, storeIncoming],
  );

  const adoptDocument = useCallback(
    async (incoming: DraftDocument, options?: { fresh?: boolean }) => {
      if (!repository) return;
      const request = (navigation.current += 1);
      if (!(await mayLeaveCurrent(null)) || request !== navigation.current) return;
      try {
        const document = await storeIncoming(repository, incoming);
        const { useEditorStore } = await loadEditorStore();
        // Saved either way — it's in the Library — but only the latest open/create takes the editor.
        if (request === navigation.current && (await coverFor(document, request))) {
          leaveShared();
          useEditorStore.getState().setDocument(document);
          arriveWith(document, { reopening: false, fresh: options?.fresh });
          setOpenId(document.metadata.id);
        }
      } catch (error) {
        logDiagnostic(error, { operation: 'adopt-document', documentId: incoming.metadata.id });
        notify(storageFailureNotice('save that diagram', error), 'error');
        return;
      }
      // Saved and open; a list that can't be re-read just stays as it was. Inside the try above, a
      // failed re-read said "Could not save" about a diagram that was saved.
      await refreshLibrary().catch((error: unknown) => logDiagnostic(error, { operation: 'refresh-library' }));
    },
    [coverFor, leaveShared, mayLeaveCurrent, notify, refreshLibrary, repository, setOpenId, storeIncoming],
  );

  const makeEditableCopy = useCallback(async () => {
    if (!sharedRef.current) return;
    const { useEditorStore, fileOf } = await loadEditorStore();
    const file = fileOf(useEditorStore.getState());
    // A fresh id, not the one on screen: `setOpenId` with the same id would not re-run the autosave
    // effect, and the shared copy was never tracked — the copy has to arrive the way any new canvas does.
    await adoptDocument(cloneDocumentAsNew(file, file.metadata.title));
  }, [adoptDocument]);

  /** Blank canvases made in this run and not left yet, and the ones that were left just as blank. */
  const blanks = useRef(new Set<string>());
  const swept = useRef(new Set<string>());

  /**
   * A blank canvas left with nothing put on it leaves nothing behind, as in the desktop app: someone
   * looking around came home to a row of empty "Untitled draft" tiles. Only ones made here a moment
   * ago, filed nowhere, and only while the stored copy is still exactly as it was made: never named,
   * drawn on or changed, in this tab or another. One a search leads back to (`uiStore.cameFrom`) is
   * kept while that way back is offered, and goes on the way home with the offer.
   */
  const sweepBlanks = useCallback(
    async (open: string | null) => {
      if (!repository || hostKind()) return;
      const waiting = open === null ? undefined : useUiStore.getState().cameFrom?.documentId;
      for (const id of [...blanks.current].filter((blank) => blank !== open && blank !== waiting)) {
        blanks.current.delete(id);
        const stored = await repository.load(id).catch(() => null);
        if (!stored || !isUntouched(stored)) continue;
        await repository.remove(id).catch((error: unknown) => logDiagnostic(error, { operation: 'delete-document', documentId: id }));
        swept.current.add(id);
        forgetOpened(id);
        const ui = useUiStore.getState();
        if (ui.cameFrom?.documentId === id) ui.setCameFrom(null);
      }
    },
    [repository],
  );

  // Left for another diagram; leaving for Home does it on the way (`closeDocument`), before Home lists.
  useEffect(() => {
    if (openId) void sweepBlanks(openId);
  }, [openId, sweepBlanks]);

  const newDocument = useCallback(
    /** A blank canvas, or one already holding the bundled example or a gallery starter's diagram. */
    async (title?: string, starter?: 'example' | DraftDocument, projectId?: string) => {
      if (creating.current) return;
      creating.current = true;
      // A newer navigation: anything still opening gives way to this canvas.
      navigation.current += 1;
      try {
        const started = starter === 'example' ? exampleCanvas() : starter ?? createDocument(title ?? DEFAULT_TITLE);
        // Its own look from the first moment, so it never changes with whoever opens it later.
        const created = started.style ? started : { ...started, style: deviceStyle() };
        const document = projectId ? { ...created, metadata: { ...created.metadata, projectId } } : created;
        blanks.current.add(document.metadata.id);
        await adoptDocument(document, { fresh: true });
        if (starter === 'example') {
          const { useEditorStore } = await loadEditorStore();
          if (useEditorStore.getState().document.metadata.id !== document.metadata.id) return;
          // No flow selected: the example opens on the plain diagram like every document, as on desktop.
          useUiStore.getState().setExampleDocumentId(document.metadata.id);
        }
      } finally {
        creating.current = false;
      }
    },
    [adoptDocument],
  );

  const closeDocument = useCallback(async () => {
    settleEditor();
    // A shared diagram has nothing to flush and nothing stored to prune: it simply leaves the screen.
    if (sharedRef.current) {
      navigation.current += 1;
      leaveShared();
      editorStoreModule?.useEditorStore.getState().setDocument(createDocument());
      setOpenId(null);
      await refreshLibrary().catch((error: unknown) => logDiagnostic(error, { operation: 'refresh-library' }));
      return true;
    }
    // Going home is a navigation too, numbered when it is asked for like every open: a diagram still
    // being read (Back pressed twice quickly) gives way to it and must not put its canvas back up
    // afterwards, and an open asked for while this is still saving is the newer of the two and wins.
    // Numbered only after the awaits, as it first was, this close cancelled that newer open.
    const request = (navigation.current += 1);
    const saved = (await autosave.current?.flushToLeave()) ?? true;
    // Superseded: the newer navigation owns the screen now, and says so itself if it cannot leave.
    if (request !== navigation.current) return true;
    if (!saved) {
      // Leaving now would drop the only copy of the unsaved edits — the editor
      // still holds them, so stay there where Export can rescue them. A pending
      // cross-tab conflict isn't a storage failure: it's a choice still to make.
      const conflict = editorStoreModule?.useEditorStore.getState().save.conflict;
      notify(
        conflict
          ? 'Choose which copy to keep in the status bar before leaving this diagram.'
          : UNSAVED_STAYS_OPEN,
        'error',
      );
      return false;
    }
    setOpenId(null);
    await sweepBlanks(null);
    // Home is already showing; a list that can't be re-read just stays as it was.
    await refreshLibrary().catch((error: unknown) => logDiagnostic(error, { operation: 'refresh-library' }));
    return true;
  }, [leaveShared, notify, refreshLibrary, setOpenId, settleEditor, sweepBlanks]);

  const replaceWithNew = useCallback(
    async (starter?: 'example' | DraftDocument) => {
      // One intent under one number: the close takes the next one as it starts, and only if that is
      // still the newest when it has finished is the new canvas made. Done as two steps by the
      // caller, a close that a newer open had superseded still answered "closed", and the canvas
      // made after it took a fresh number and cancelled that open.
      const request = navigation.current + 1;
      if (!(await closeDocument()) || request !== navigation.current) return;
      await newDocument(undefined, starter);
    },
    [closeDocument, newDocument],
  );

  // The open canvas in the address (`lib/documentUrl.ts`), so a refresh, Back/Forward and a bookmark
  // all come back to it. The web app only: the desktop shell opens files and owns its own navigation.
  const urlRouting = typeof window !== 'undefined' && !hostKind();
  // Until the address the page arrived at has been dealt with, "no canvas open" is only the state
  // before anything loaded — clearing the address then would lose the canvas a refresh came back for.
  const arrivalSettled = useRef(false);
  useEffect(() => {
    if (!urlRouting || !arrivalSettled.current) return;
    // A shared diagram's address is the `#d=` link it came by — not a `#doc=` id this browser has.
    if (openId) {
      if (!sharedRef.current) pushDocUrl(openId);
    } else clearDocUrl();
  }, [openId, urlRouting]);

  // The diagram open last, for "When Draft Canvas opens: the last diagram" (`lib/launch.ts`).
  useEffect(() => {
    if (openId && !sharedRef.current && !hostKind()) rememberOpened(openId);
  }, [openId]);

  // Arriving at an address that names a canvas: open it once the Library is readable.
  const arrived = useRef(false);
  useEffect(() => {
    if (!urlRouting || !ready || !repository || arrived.current) return;
    arrived.current = true;
    // A share link first: it carries the diagram itself, so there is no library row to look for.
    if (sharePayloadFromHash(window.location.hash) !== null) {
      // oxlint-disable-next-line react/set-state-in-effect -- the address is an external source; a protected link must open its unlock screen.
      void openFromShareHash().finally(() => {
        arrivalSettled.current = true;
      });
      return;
    }
    const id = docIdFromLocation();
    if (!id) {
      // Nothing asked for: Home, or the diagram open last when the person chose that. A link to
      // join, a transfer or anything else in the address is a request of its own and is left to it.
      const last = launchChoice() === 'last' && !window.location.hash ? lastOpened() : null;
      if (!last) {
        arrivalSettled.current = true;
        return;
      }
      void Promise.all([repository.has(last), readDeletedIds()])
        .then(async ([found, deleted]) => {
          if (found && !deleted.has(last)) return openDocument(last);
          notify('The diagram you had open last isn’t in this browser any more, so Draft Canvas opened on Home.');
        })
        .catch(() => undefined)
        .finally(() => {
          arrivalSettled.current = true;
        });
      return;
    }
    void Promise.all([repository.has(id), deletedNow()])
      .then(async ([found, deleted]) => {
        // One in Recently deleted is not opened by its address: edits there went into a diagram
        // nobody could see in the Library, still due to be deleted for good on its first clock.
        if (found && deleted.has(id)) {
          replaceDocUrl(null);
          notify(IN_RECENTLY_DELETED);
          return;
        }
        if (found) return openDocument(id);
        replaceDocUrl(null);
        notify('That diagram isn’t in this browser. Diagrams are kept per browser — export one to open it elsewhere.');
      })
      .finally(() => {
        arrivalSettled.current = true;
        // The canvas the address named opened while the address was still being dealt with: the
        // effect above skipped that change, so the address follows what is on screen once, here.
        const open = openIdRef.current;
        if (open) pushDocUrl(open);
        else clearDocUrl();
      });
  }, [notify, openDocument, openFromShareHash, ready, repository, urlRouting]);

  // Back and Forward: the address changed under the app, so the screen follows it.
  useEffect(() => {
    if (!urlRouting) return;
    const onPopState = () => {
      // The app's own step back after a close (`clearDocUrl`), heard a task later: bookkeeping, not
      // somebody pressing Back. It is never followed. If something was opened in the meantime, the
      // address has just moved off it, so it is put back to naming what is on screen. Followed as a
      // navigation, this closed a diagram opened straight after going home, or reopened the one
      // just closed, and it could cancel a navigation that was still under way.
      if (takeOwnStepBack()) {
        const showing = openIdRef.current;
        if (showing && !sharedRef.current) pushDocUrl(showing);
        // The step back landed on another diagram's entry (one opened before the one just closed).
        // Home is showing, so the address must not go on naming it: a reload would reopen it.
        else if (!showing && docIdFromLocation() !== null) replaceDocUrl(null);
        return;
      }
      // A share link pasted into the address bar of a tab already on the app is a same-document
      // navigation: no reload, so the arrival effect above never sees it — this does.
      if (sharePayloadFromHash(window.location.hash) !== null) {
        if (openedShareHash.current !== window.location.hash) void openFromShareHash();
        return;
      }
      const id = docIdFromLocation();
      const open = openIdRef.current;
      if (id === open) {
        // The address names the canvas on screen again, and that is the newest thing asked for.
        // Without a number of its own, Back then Forward while the last save was still being written
        // left the close from Back running, and the canvas the address had just returned to was closed.
        //
        // Only for a canvas: "Home, and Home is showing" asks for nothing, and counting it would
        // cancel whatever is on its way (an example `replaceWithNew` is about to make, a diagram
        // being opened).
        if (id !== null) navigation.current += 1;
        return;
      }
      // Forward onto a blank canvas that was left blank: there is nothing there to go back to.
      if (id && swept.current.has(id)) {
        replaceDocUrl(open);
        return;
      }
      if (id) {
        // Back or Forward onto a diagram since moved to Recently deleted: stay where this is.
        void deletedNow().then((deleted) => {
          if (!deleted.has(id)) return openDocument(id);
          replaceDocUrl(open);
          notify(IN_RECENTLY_DELETED);
        });
        return;
      }
      if (!open) return;
      void closeDocument().then((closed) => {
        // Kept open (unsaved work): the address goes back to naming what is on screen.
        if (!closed) pushDocUrl(open);
      });
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [closeDocument, notify, openDocument, openFromShareHash, urlRouting]);

  const resolveConflict = useCallback(
    async (choice: ConflictChoice) => {
      const controller = autosave.current;
      if (!controller || !openId) return;
      const { useEditorStore, fileWithLiveViewport } = await loadEditorStore();
      if (choice === 'both' && repository) {
        // Nothing is replaced on either side: this tab's work becomes a diagram of its own, written
        // before the conflict is let go, so a copy that can't be written leaves the choice on screen.
        // The stored copy — another tab's work, or a 1.x tab's reloaded edits — stays as it is.
        const mine = fileWithLiveViewport(useEditorStore.getState());
        const copy = cloneDocumentAsNew(mine, titleWithSuffix(mine.metadata.title, ' copy'));
        try {
          await repository.save(copy);
        } catch (error) {
          logDiagnostic(error, { operation: 'keep-both', documentId: openId });
          notify(storageFailureNotice('keep your copy', error), 'error');
          return;
        }
        if (useCollabStore.getState().role === 'host') {
          const bridge = await import('./collabBridge');
          bridge.stopHosting('ended');
        }
        await controller.resolveConflict('discard');
        discardReloadStash(openId);
        await openDocument(copy.metadata.id);
        notify(`Kept both. Your changes are in “${copy.metadata.title}”; the other copy is unchanged.`);
        await refreshLibrary().catch((error: unknown) => logDiagnostic(error, { operation: 'refresh-library' }));
        return;
      }
      const deleted = useEditorStore.getState().save.conflict === 'deleted';
      if (choice === 'keep') {
        if (deleted) {
          // Kept, it comes out of Recently deleted. One that has left there for good is written again,
          // though this tab may not have been told yet: it said "Saved locally" and wrote nothing.
          const back = await patchLibrary([{ op: 'undelete', ids: [openId] }]);
          if (!back?.has(openId) && !(await repository?.has(openId).catch(() => true))) controller.setGoneElsewhere(openId);
        }
        const saved = await controller.resolveConflict('keep', fileWithLiveViewport(useEditorStore.getState()));
        if (!saved) notify('Your changes still couldn’t be saved to this browser. Export the diagram to keep a copy.', 'error');
        return;
      }
      // Sharing this canvas: the other tab's copy is a different file to everyone in the session, and
      // loading it reloads the same canvas, which a session takes for an outside edit to share — it
      // went out over every collaborator's work, with no undo. The session ends first.
      if (useCollabStore.getState().role === 'host') {
        const bridge = await import('./collabBridge');
        bridge.stopHosting('ended');
        notify('The live session ended: loading the other tab’s copy replaces what everyone in it did since.');
      }
      await controller.resolveConflict('discard');
      // Turned down: a stash of the same edits must not bring them back on the reopen below.
      discardReloadStash(openId);
      const stillStored = !deleted && (await repository?.has(openId).catch(() => false));
      if (stillStored) {
        await openDocument(openId);
        return;
      }
      setOpenId(null);
      await refreshLibrary().catch((error: unknown) => logDiagnostic(error, { operation: 'refresh-library' }));
    },
    [notify, openDocument, openId, refreshLibrary, repository, setOpenId],
  );

  const retrySave = useCallback(async () => {
    saveWordsNow();
    const saved = (await autosave.current?.flush()) ?? true;
    if (!saved) notify('Still couldn’t save to this browser. Export the diagram to keep a copy.', 'error');
    return saved;
  }, [notify]);

  const exportUnsaved = useCallback(async () => {
    try {
      const { useEditorStore, fileWithLiveViewport } = await loadEditorStore();
      const [{ serializeDocument, fileNameFor, FILE_MIME }, { downloadText }] = await Promise.all([
        import('../export/project'),
        import('../export/download'),
      ]);
      const file = fileWithLiveViewport(useEditorStore.getState());
      await downloadText(serializeDocument(file), fileNameFor(file.metadata.title), FILE_MIME);
      notify('Exported a copy of this diagram.');
    } catch (error) {
      // Choosing not to save (a Save dialog dismissed) is not a failure.
      if (error instanceof DOMException && error.name === 'AbortError') return;
      logDiagnostic(error, { operation: 'export-unsaved' });
      notify('Couldn’t export a copy of this diagram. Try Export from the toolbar.', 'error');
    }
  }, [notify]);

  const leaveWithoutSaving = useCallback(async () => {
    const id = openIdRef.current;
    if (id === null) return;
    // What could not be stored is what the person is giving up: dropped from the queue, and from the
    // reload stash, which would otherwise offer it back over the stored copy on the next open.
    autosave.current?.discardPending(id);
    discardReloadStash(id);
    await closeDocument();
  }, [closeDocument]);

  const renameDocument = useCallback(
    async (id: string, title: string) => {
      if (!repository) return;
      try {
        await repository.rename(id, title);
        await refreshLibrary();
      } catch (error) {
        logDiagnostic(error, { operation: 'rename-document', documentId: id });
        notify(storageFailureNotice('rename that diagram', error), 'error');
      }
    },
    [notify, refreshLibrary, repository],
  );

  const duplicateDocument = useCallback(
    async (id: string) => {
      if (!repository) return;
      try {
        const source = await repository.load(id);
        if (!source) {
          notify('Couldn’t duplicate that diagram: it can’t be read.', 'error');
          return;
        }
        const clone = cloneDocumentAsNew(source, titleWithSuffix(source.metadata.title, ' copy'));
        await repository.save(clone);
        // A duplicate starts without history; when the original has one, it can be copied too.
        void import('./evolution/bridge').then(async (history) => {
          const from = { kind: 'library' as const, documentId: id };
          if (!(await history.hasHistory(from).catch(() => false))) return;
          notify(`“${clone.metadata.title}” starts with no history.`, 'info', {
            label: 'Copy its history too',
            run: () =>
              void history
                .duplicateHistory(from, { kind: 'library', documentId: clone.metadata.id }, { documentId: clone.metadata.id, title: clone.metadata.title })
                .then((copied) => notify(copied ? 'History copied. The two diagrams now record separately.' : 'There was no history to copy.'))
                .catch(() => notify('The history could not be copied.', 'error')),
          });
        });
      } catch (error) {
        logDiagnostic(error, { operation: 'duplicate-document', documentId: id });
        notify(storageFailureNotice('duplicate that diagram', error), 'error');
        return;
      }
      // The copy is stored; a list that can't be re-read just stays as it was until the next refresh.
      // Inside the try above, a failed re-read reported a duplicate that had worked as failed.
      await refreshLibrary().catch((error: unknown) => logDiagnostic(error, { operation: 'refresh-library' }));
    },
    [notify, refreshLibrary, repository],
  );

  const deleteDocument = useCallback(
    async (id: string) => {
      if (!repository) return;
      try {
        await repository.remove(id);
        if (openId === id) setOpenId(null);
        // What this device kept of its connected sources goes with it: the folders picked for
        // them, their snapshots and the decisions made about them (`sources/storage.ts`). A copy
        // made earlier has an id of its own and never had any of it.
        void import('../sources/storage').then((sources) => sources.removeDiagramSources(id)).catch((error: unknown) => logDiagnostic(error, { operation: 'delete-document-sources', documentId: id }));
      } catch (error) {
        logDiagnostic(error, { operation: 'delete-document', documentId: id });
        notify(storageFailureNotice('delete that diagram', error), 'error');
        return;
      }
      // Deleted; as with duplicating, a list that can't be re-read isn't a delete that failed.
      await refreshLibrary().catch((error: unknown) => logDiagnostic(error, { operation: 'refresh-library' }));
    },
    [notify, openId, refreshLibrary, repository, setOpenId],
  );

  const refreshProjects = useCallback(async () => {
    if (!repository) return;
    setProjects(await repository.listProjects());
  }, [repository]);

  const createProject = useCallback(
    async (name: string) => {
      if (!repository) return undefined;
      const now = Date.now();
      const project: Project = { id: createId('p'), name, createdAt: now, updatedAt: now };
      try {
        await repository.saveProject(project);
        await refreshProjects();
        return project;
      } catch (error) {
        logDiagnostic(error, { operation: 'create-project' });
        notify(storageFailureNotice('create that project', error), 'error');
        return undefined;
      }
    },
    [notify, refreshProjects, repository],
  );

  const renameProject = useCallback(
    async (id: string, name: string) => {
      if (!repository) return;
      const existing = projects.find((project) => project.id === id);
      if (!existing) return;
      try {
        await repository.saveProject({ ...existing, name, updatedAt: Date.now() });
        await refreshProjects();
      } catch (error) {
        logDiagnostic(error, { operation: 'rename-project' });
        notify(storageFailureNotice('rename that project', error), 'error');
      }
    },
    [notify, projects, refreshProjects, repository],
  );

  const deleteProject = useCallback(
    async (id: string) => {
      if (!repository) return;
      try {
        await repository.deleteProject(id);
      } catch (error) {
        logDiagnostic(error, { operation: 'delete-project' });
        notify('Some diagrams couldn’t be moved out, so the project was kept.', 'error');
      }
      await Promise.all([refreshProjects(), refreshLibrary()]).catch((error: unknown) => {
        logDiagnostic(error, { operation: 'delete-project-refresh' });
      });
    },
    [notify, refreshLibrary, refreshProjects, repository],
  );

  const moveDocumentToProject = useCallback(
    async (id: string, projectId: string | undefined) => {
      if (!repository) return;
      try {
        await repository.moveDocumentToProject(id, projectId);
        await refreshLibrary();
      } catch (error) {
        logDiagnostic(error, { operation: 'move-document-to-project', documentId: id });
        notify(storageFailureNotice('move that diagram', error), 'error');
      }
    },
    [notify, refreshLibrary, repository],
  );

  // The library can change under this tab — a canvas created, renamed, or
  // deleted in another one. One read on return is cheap, and it only runs
  // while the list is what is on screen.
  useEffect(() => {
    if (!repository || openId) return;
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      void Promise.all([refreshLibrary(), refreshProjects()]).catch((error: unknown) => {
        logDiagnostic(error, { operation: 'library-visibility-refresh' });
      });
    };
    window.addEventListener('visibilitychange', onVisible);
    return () => window.removeEventListener('visibilitychange', onVisible);
  }, [openId, refreshLibrary, refreshProjects, repository]);

  const session: DocumentSession = {
    sharedLink: protectedShareHash ? { locked: shareLocked, unlock: openFromShareHash, lock: lockShared, dismiss: dismissSharedLock } : undefined,
    ready,
    repository,
    durable: repository?.durable ?? true,
    library,
    refreshLibrary,
    openDocument,
    newDocument,
    adoptDocument,
    keepDocuments,
    openShared,
    openCollaborative,
    makeEditableCopy,
    closeDocument,
    replaceWithNew,
    resolveConflict,
    retrySave,
    exportUnsaved,
    leaveWithoutSaving,
    renameDocument,
    duplicateDocument,
    deleteDocument,
    openId,
    projects,
    refreshProjects,
    createProject,
    renameProject,
    deleteProject,
    moveDocumentToProject,
  };
  return session;
}

/**
 * The diagrams Home lists: everything stored, less what is in Recently deleted (kept in the
 * library's own store, `libraryStore.ts`). Without that store nothing is left out.
 */
async function listShown(repository: DraftRepository): Promise<DraftSummary[]> {
  const [all, deleted] = await Promise.all([repository.list(), hostKind() ? Promise.resolve(new Set<string>()) : readDeletedIds()]);
  return deleted.size === 0 ? all : all.filter((summary) => !deleted.has(summary.id));
}
