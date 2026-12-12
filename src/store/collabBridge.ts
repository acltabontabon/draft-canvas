/**
 * Where a collaboration session meets the editor: one host or guest session at a time, fed by the
 * editor's commits and writing the session's files back through `applyRemote`.
 *
 * The session engines (`collab/hostSession.ts`, `collab/guestSession.ts`) know nothing about stores;
 * this is the one place that does. It keeps `collabStore` current for the interface, watches the
 * editor for edits to send, and ends the session when the canvas on screen stops being the shared one.
 */
import { HOST_ORIGIN } from '../collab/hostCore';
import { idsUnique, withinLimits } from '../collab/limits';
import { GuestSession, type GuestStatus } from '../collab/guestSession';
import { HostSession } from '../collab/hostSession';
import { withLocalView } from '../collab/localView';
import { changeKeys } from '../collab/selective';
import type { EndReason, FollowState, PeerView, Presence, RejectReason, Role } from '../collab/protocol';
import type { CollabTransport } from '../collab/connect';
import { assertPeerToPeerAllowed, onPolicyChange, peerToPeerAllowed, PolicyRefusal, vetRelay } from '../collab/relayPolicy';
import { keepHeldEverywhere } from '../depth/held';
import type { DraftDocument } from '../document/types';
import { announce } from '../lib/announce';
import { logDiagnostic } from '../lib/diagnostics';
import { PRODUCT } from '../product';
import { captureNow as requestSessionCapture, setHistoryAttribution } from './evolution/bridge';
import type { Attribution } from './evolution/service';
import { COLLAB_AT_REST, useCollabStore, type SessionRelay } from './collabStore';
import { documentLoadCount, fileOf, isInteracting, useEditorStore } from './editorStore';
import { useUiStore } from './uiStore';

/** How often edits made during a held gesture (a slider, a resize) are sent: often enough to watch. */
const GESTURE_SEND_MS = 50;

let host: HostSession | null = null;
let guest: GuestSession | null = null;
let stopWatching: (() => void) | null = null;
let sharedDocumentId: string | null = null;
/**
 * Set once the shared canvas is really the one on screen: at once for the owner, and for a
 * collaborator only after their copy has finished opening. An id alone is not proof — a collaborator
 * can hold their own stored copy of the owner's diagram under the same id (exported, then imported),
 * and until `openCollaborative` has replaced it, writing to "the canvas with that id" would write
 * into their Library.
 */
let sharedCanvasOpen = false;
/**
 * Which load put the shared canvas in the store (`documentLoadCount`): an import or a share link can
 * bring a diagram with the very same id, and that file is not the session's. The owner's counts only
 * openings, so the desktop shell reloading the shared file after an outside edit stays shared; a
 * collaborator's copy only ever arrives once.
 */
let sharedLoad: { kind: 'all' | 'openings'; count: number } | null = null;
let gestureTimer: ReturnType<typeof setTimeout> | null = null;
let applyingRemote = false;
let removePageListener: (() => void) | null = null;

/**
 * Whether the canvas on screen is the shared one. A collaborator's copy opens asynchronously, and
 * until it is on screen the editor holds some other canvas — possibly one of this person's own,
 * autosaved — which the session must never write into.
 */
function onSharedCanvas(): boolean {
  return sharedCanvasOpen && isSharedCanvas(useEditorStore.getState().document.metadata.id);
}

function isSharedCanvas(id: string): boolean {
  return sharedDocumentId !== null && id === sharedDocumentId && sharedLoad !== null && documentLoadCount(sharedLoad.kind) === sharedLoad.count;
}

function markSharedLoad(kind: 'all' | 'openings'): void {
  sharedLoad = { kind, count: documentLoadCount(kind) };
}

function isBusy(): boolean {
  const ui = useUiStore.getState();
  return !onSharedCanvas() || isInteracting() || ui.interactionActive || ui.flowTrace !== null;
}

function readFile(): DraftDocument {
  return fileOf(useEditorStore.getState());
}

function applyRemote(file: DraftDocument): boolean {
  if (!onSharedCanvas()) return false;
  applyingRemote = true;
  try {
    return useEditorStore.getState().applyRemote(file);
  } finally {
    applyingRemote = false;
  }
}

/**
 * Sends the editor's edits as they are committed — at once, or every `GESTURE_SEND_MS` while a
 * gesture streams them — and ends the session if a different canvas replaces the shared one.
 */
function watchEdits(send: () => void, onReplaced: () => void): () => void {
  const flush = () => {
    if (gestureTimer !== null) clearTimeout(gestureTimer);
    gestureTimer = null;
    send();
  };
  // Until the shared canvas has been on screen, a different one there is the one being left, not a
  // replacement — and nothing on it is an edit to share.
  let seen = onSharedCanvas();
  const unsubscribe = useEditorStore.subscribe((state, prev) => {
    if (!isSharedCanvas(state.document.metadata.id)) {
      if (seen) onReplaced();
      return;
    }
    if (!seen) {
      seen = true;
      return;
    }
    if (applyingRemote) return;
    if (state.revision === prev.revision && state.document.metadata.title === prev.document.metadata.title) return;
    if (!isBusy()) return flush();
    gestureTimer ??= setTimeout(flush, GESTURE_SEND_MS);
  });
  return () => {
    unsubscribe();
    if (gestureTimer !== null) clearTimeout(gestureTimer);
    gestureTimer = null;
  };
}

function onPageLeave(handler: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener('pagehide', handler);
  return () => window.removeEventListener('pagehide', handler);
}

function cleanUp(): void {
  stopWatching?.();
  stopWatching = null;
  removePageListener?.();
  removePageListener = null;
  sharedDocumentId = null;
  sharedCanvasOpen = false;
  sharedLoad = null;
}

/**
 * Says who came and went, for a screen reader as for anyone not looking at the people column — read
 * off the change in the list, so a reconnect that changes nothing says nothing.
 */
function announcePeers(next: readonly PeerView[]): void {
  const before = new Map(useCollabStore.getState().peers.filter((peer) => peer.link !== 'gone').map((peer) => [peer.id, peer]));
  const after = next.filter((peer) => peer.link !== 'gone');
  for (const peer of after) if (!before.has(peer.id)) announce(`${peer.name} joined the session.`);
  for (const [id, peer] of before) if (!after.some((other) => other.id === id)) announce(`${peer.name} left the session.`);
  for (const peer of after) {
    const was = before.get(peer.id);
    if (was && was.role !== peer.role && peer.role !== 'owner') announce(`${peer.name} ${peer.role === 'editor' ? 'can now edit' : 'can now only view'}.`);
  }
}

/** Ends that point at a fault rather than a choice, for the local diagnostic report (no content, no names). */
const FAULTS: ReadonlySet<EndReason> = new Set(['protocol', 'timeout', 'too-large', 'version']);

function setPresenceOf(peerId: string, presence: Presence | null): void {
  useCollabStore.setState((state) => {
    if (presence === null) {
      if (!(peerId in state.presence)) return state;
      const { [peerId]: _gone, ...rest } = state.presence;
      return { presence: rest };
    }
    return { presence: { ...state.presence, [peerId]: presence } };
  });
}

/* ------------------------------------------------------------------ host -- */

export interface HostOptions {
  /** The owner's name as collaborators see it. */
  name: string;
  /**
   * Whether collaborators are sent the diagram's source references. Off unless the owner chose it
   * for this session; never remembered for the next one.
   */
  shareSources?: boolean;
  /** The custom relay that carries this session, when one does. */
  relay?: SessionRelay | null;
}

/** Starts sharing the canvas on screen. Idempotent while a session is running. */
export function startHosting(options: HostOptions): HostSession {
  if (host && !host.isEnded) return host;
  if (guest) throw new Error('Leave the session you joined before sharing a canvas of your own.');
  // Nobody's file: everyone could edit it, and nothing would be saved.
  if (useUiStore.getState().readOnly) throw new Error('A read-only copy can’t be shared live. Make an editable copy first.');
  // Asked when the session starts, not when its dialog was drawn: the policy may have changed since.
  if (options.relay) {
    const verdict = vetRelay(options.relay.endpoint);
    if (!verdict.ok) throw new PolicyRefusal(verdict.message);
  } else {
    assertPeerToPeerAllowed();
  }
  const editor = useEditorStore.getState();
  sharedDocumentId = editor.document.metadata.id;
  sharedCanvasOpen = true;
  markSharedLoad('openings');
  host = new HostSession(
    {
      readFile,
      applyRemote,
      isBusy,
      appVersion: PRODUCT.version,
    },
    {
      peers: (peers: PeerView[]) => {
        const others = peers.filter((peer) => peer.id !== HOST_ORIGIN);
        announcePeers(others);
        useCollabStore.setState({ peers: others });
      },
      presence: setPresenceOf,
      authored: (peerId: string, name: string) => useCollabStore.setState((state) => {
        // The recovery ledger evicts old authors in long sessions; their names and UI rows must
        // leave too, rather than growing for every newly admitted identity.
        const remembered = new Set(host?.authorship.authors() ?? [peerId]);
        return { authors: Object.fromEntries(Object.entries({ ...state.authors, [peerId]: name }).filter(([id]) => remembered.has(id))) };
      }),
    },
    { name: options.name },
    undefined,
    { shareSources: options.shareSources === true },
  );
  useCollabStore.setState({
    ...COLLAB_AT_REST,
    role: 'host',
    status: 'live',
    access: 'owner',
    selfId: HOST_ORIGIN,
    selfName: options.name,
    sharesSources: options.shareSources === true,
    relay: options.relay ?? null,
  });
  const session = host;
  // History is the owner's alone, captured from this canvas; it learns who contributed what. A new
  // session on a canvas starts its credit afresh; what another canvas is still owed is kept.
  if (frozen?.documentId === sharedDocumentId) frozen = null;
  setHistoryAttribution(historyAttribution);
  stopWatching = watchEdits(
    () => session.commitLocal(),
    () => stopHosting('document-changed'),
  );
  removePageListener = onPageLeave(() => stopHosting('owner-left'));
  return session;
}

export function stopHosting(reason: EndReason = 'ended'): void {
  if (!host) return;
  const session = host;
  // A session ending is a safe boundary: record what it changed, with who contributed, before the
  // record of who touched what goes with it. Read from the session, not from what is on screen:
  // ended by another canvas opening, that one is already there, nothing can be recorded now, and
  // the shared canvas's last edits were recorded with nobody's name when it next opened. Unless
  // what took its place carries its very id (an import, a share link): then no later revision
  // can be told to be this file's, and the credit is dropped rather than given to the other.
  const twin = !onSharedCanvas() && useEditorStore.getState().document.metadata.id === sharedDocumentId;
  frozen = sharedDocumentId !== null && !twin ? { documentId: sharedDocumentId, touches: touchesOf(session), seq: session.seq } : null;
  requestSessionCapture();
  host = null;
  session.end(reason);
  cleanUp();
  useCollabStore.setState(COLLAB_AT_REST);
}

/**
 * The owner's: whether collaborators are sent the diagram's source references, from now on. What
 * was already sent stays sent; the owner's file is not changed either way.
 */
export function setSessionSharesSources(share: boolean): void {
  if (!host || host.isEnded) return;
  host.setShareSources(share);
  useCollabStore.setState({ sharesSources: share });
}

export function hostSession(): HostSession | null {
  return host && !host.isEnded ? host : null;
}

/**
 * What the last session knew of who touched what, kept for the one revision of the canvas it shared
 * that is still to be recorded, and for no other canvas's.
 */
let frozen: { documentId: string; touches: { key: string; by: string }[]; seq: number } | null = null;

/**
 * Who a revision credits: the people whose changes to the elements it records are still in the
 * snapshot — not everyone who was connected, and not someone whose changes were all undone. Names
 * are as the session gave them, unverified, and labelled so in the revision.
 *
 * History records the diagram on screen (`HistoryService.capture` records nothing of one that has
 * been left), so that is the diagram asked about: a session's credit is never given to another's.
 */
export function historyAttribution(changedKeys: string[]): Attribution {
  const live = hostSession();
  const left = !live && frozen?.documentId === useEditorStore.getState().document.metadata.id ? frozen : null;
  const touches = live ? collaboratorTouches() : (left?.touches ?? []);
  const changed = new Set(changedKeys);
  const contributors = [...new Set(touches.filter((touch) => changed.has(touch.key)).map((touch) => touch.by))].sort();
  const seq = live ? live.seq : left?.seq;
  // Said once: the revisions after it are the owner's own work.
  if (left) frozen = null;
  return { contributors, agents: [], ...(seq !== undefined ? { collabSeq: seq } : {}) };
}

/** Session provenance stays with the owner's live canvas, never a saved file or a guest's copy. */
export function collaboratorTouches(): { key: string; by: string }[] {
  const session = hostSession();
  if (!session || !onSharedCanvas()) return [];
  return touchesOf(session);
}

function touchesOf(session: HostSession): { key: string; by: string }[] {
  const { authors } = useCollabStore.getState();
  return session.authorship.touches().map(({ key, person }) => ({ key, by: authors[person] ?? person }));
}

/** A collaborator's connection, from an accepted invite or the LAN server. */
export function attachCollaborator(transport: CollabTransport, role: Role, reuse?: string, requireKey?: boolean): void {
  if (!host || host.isEnded) return transport.close('ended');
  host.attach(transport, { role, ...(reuse === undefined ? {} : { reuse }), ...(requireKey ? { requireKey } : {}) });
}

export function setCollaboratorRole(peerId: string, role: Role): void {
  host?.setRole(peerId, role);
}

export function removeCollaborator(peerId: string): void {
  host?.remove(peerId);
}

/** What taking back one person's changes came to, for the owner to be told. */
export type UndoChangesOutcome = 'done' | 'partial' | 'nothing' | 'blocked' | 'too-large' | 'busy' | 'ended';

/**
 * Takes back everything `peerId` changed this session, where nobody has changed it since and nobody
 * built on it — the owner's way back from one collaborator's edits going wrong, since those never
 * enter the owner's own undo history. One undoable edit, reaching everyone like any other.
 */
export function undoChangesOf(peerId: string, name: string): UndoChangesOutcome {
  // Said as it is: "nothing left of theirs" was the answer to a session already over, and to an
  // owner mid-drag, alike.
  if (!host || host.isEnded || !onSharedCanvas()) return 'ended';
  if (isBusy()) return 'busy';
  // Anything typed here and not yet shared goes into the session first, so it counts as the owner's.
  host.commitLocal();
  const current = readFile();
  const result = host.authorship.revert(peerId, current);
  if (result.file === current) return result.blocked ? 'blocked' : 'nothing';
  // A shape locked since they moved it stays where it is (`keepHeld`): taking their move back is
  // still a move. With nothing else of theirs to take back, there is nothing to do.
  const reverted = keepHeldEverywhere(current, result.file);
  const lockKept = reverted !== result.file;
  if (lockKept && changeKeys(current, reverted).length === 0) return 'nothing';
  // Bringing back what they deleted, after others have added their own, could pass the limits —
  // the same check every collaborator's patch gets.
  if (!withinLimits(reverted) || !idsUnique(reverted)) return 'too-large';
  if (!useEditorStore.getState().applyToFile(`Undo ${name}’s changes`, (file) => withLocalView(reverted, file), undefined, { asGiven: true })) return 'nothing';
  return result.partial || result.kept || lockKept ? 'partial' : 'done';
}

/**
 * Whether some of `peerId`'s earliest changes are no longer remembered (a long session of theirs), so
 * taking their changes back leaves those as they are — said beside whatever `undoChangesOf` answers.
 */
export function changesForgottenOf(peerId: string): boolean {
  return host !== null && !host.isEnded && host.authorship.forgotten(peerId);
}

/**
 * Answers a knock: lets that person in as `role`, or (`null`) turns them away. The waiting room lives
 * in the collaboration chunk (`ui/collab/lobbyStore.ts`), which registers itself here, so the dock
 * on the canvas can answer without loading any of it.
 */
let knockHandler: ((id: string, role: Role | null) => void) | null = null;
/** The same, for people at the door who came by the desktop's local network link (`lan:` ids). */
let lanKnockHandler: ((id: string, role: Role | null) => void) | null = null;

export function setKnockHandler(handler: ((id: string, role: Role | null) => void) | null): void {
  knockHandler = handler;
}

export function setLanKnockHandler(handler: ((id: string, role: Role | null) => void) | null): void {
  lanKnockHandler = handler;
}

export function answerKnock(id: string, role: Role | null): void {
  if (id.startsWith('lan:')) lanKnockHandler?.(id, role);
  else knockHandler?.(id, role);
}

/** What the owner is showing while presenting, for collaborators who follow. */
export function publishPresenter(state: FollowState | null): void {
  host?.setFollow(state);
}

/* ----------------------------------------------------------------- guest -- */

export interface JoinOptions {
  name: string;
  /**
   * The session the link names, where it names one (`room:` and owner for a session link, `lan:` and
   * token for the local network): a later link may pick this session back up only if it names the same.
   */
  via?: string;
  /**
   * Opens the owner's file in the editor as a collaborator's copy — never stored, never autosaved.
   * Resolves `false` when the canvas on screen could not be left (unsaved work kept it open).
   */
  open(file: DraftDocument): Promise<boolean>;
  /** The connection dropped: the caller reconnects (LAN) or offers to ask for a new invite (WebRTC). */
  lost?(): void;
  /**
   * What keeps reconnecting this session (the local network link's): told when the connection drops,
   * and stopped when the session ends or is left, so it can never pick up a later one.
   */
  keeper?: SessionKeeper;
  /** The custom relay that carries this session, when one does: shown, never a reason to trust it. */
  relay?: SessionRelay | null;
}

export interface SessionKeeper {
  lost(): void;
  stop(): void;
}

/** The current guest session's keeper, if it has one: see `JoinOptions.keeper`. */
let keeper: SessionKeeper | null = null;

/**
 * Hands the session a new keeper, stopping the one it had: "Rejoin" on the local network link makes
 * its own, and two at once closed each other's connections for good.
 */
export function replaceKeeper(next: SessionKeeper | null): void {
  const previous = keeper;
  keeper = next;
  if (previous && previous !== next) previous.stop();
}

const REJECTIONS: Record<RejectReason, string> = {
  'view-only': 'Your change was not applied — the owner has made you view-only.',
  malformed: 'Your change could not be applied and was undone.',
  limits: 'Your change was not applied — the diagram is at its size limit.',
  'too-much': 'Your change was not applied — it moved too much at once. Try it in smaller steps.',
};

export function joinSession(transport: CollabTransport, options: JoinOptions): GuestSession {
  if (host && !host.isEnded) throw new Error('Stop sharing your canvas before joining someone else’s.');
  leaveSession();
  const ui = useUiStore.getState();
  let title = '';
  let connectionStatus: GuestStatus = 'joining';
  const setAccess = (access: Role) => {
    const before = useCollabStore.getState().access;
    if (before !== access && useCollabStore.getState().status === 'live') announce(access === 'editor' ? 'The owner let you edit.' : 'The owner made you view-only.');
    useCollabStore.setState({ access });
    // Only the shared copy: while it is still opening, the canvas on screen is this person's own.
    if (onSharedCanvas()) useUiStore.getState().setReadOnly(access === 'viewer' ? { sharedTitle: title, collaborative: true } : null);
  };
  const session: GuestSession = new GuestSession(
    {
      readFile,
      applyRemote,
      isBusy,
      onCopy: onSharedCanvas,
      appVersion: PRODUCT.version,
      name: options.name,
      open(file) {
        title = file.metadata.title;
        sharedDocumentId = file.metadata.id;
        sharedCanvasOpen = false;
        sharedLoad = null;
        stopWatching?.();
        stopWatching = null;
        void (async () => {
          let opened: boolean;
          try {
            opened = await options.open(file);
          } catch (error) {
            // Opening can fail after the welcome, while the session is already live. Never leave
            // it holding remote commits forever, or let an older opening close a newer session.
            if (guest !== session) return;
            logDiagnostic(error, { operation: 'collab-open' });
            useUiStore.getState().notify('Couldn’t open the shared canvas. Open the invite again to retry.', 'error');
            leaveSession();
            return;
          }
          if (guest !== session) {
            // The session ended (or another replaced it) while the copy was opening. It is on screen
            // now, and nobody's file: read-only with the way to keep a copy, never left to look editable.
            if (opened && !onSharedCanvas() && useEditorStore.getState().document.metadata.id === file.metadata.id) {
              useUiStore.getState().setReadOnly({ sharedTitle: title, collaborative: true });
            }
            return;
          }
          if (!opened) {
            useUiStore.getState().notify('Left the session — the canvas you were on has unsaved changes. Save or export it, then open the invite again.', 'error');
            return leaveSession();
          }
          // Only now is the canvas on screen the collaborator's copy, never saved anywhere.
          sharedCanvasOpen = true;
          markSharedLoad('all');
          stopWatching = watchEdits(
            () => session.localChanged(),
            () => leaveSession(),
          );
          // Read now: the owner may have changed it while the copy was opening (an unsaved-changes
          // prompt can hold that open for as long as it likes).
          setAccess(session.role);
          // Commits that arrived while the canvas was opening waited for it.
          session.drainHeld();
          if (guest === session && connectionStatus === 'live') useCollabStore.setState({ status: 'live' });
        })();
      },
      setAccess,
    },
    {
      status(status: GuestStatus, reason?: EndReason) {
        const before = useCollabStore.getState();
        const was = connectionStatus;
        connectionStatus = status;
        // Read before `peers` is cleared below; a second "ended" keeps the name the first one read.
        const owner = before.peers.find((peer) => peer.role === 'owner');
        useCollabStore.setState({
          // The welcome can arrive while the desktop is still asking whether to save the open file.
          status: status === 'live' && !sharedCanvasOpen ? before.status : status,
          endReason: reason ?? null,
          ...(status === 'ended' ? { peers: [], presence: {}, presenter: null, following: false, endedOwner: owner ? { name: owner.name, color: owner.color } : before.endedOwner } : {}),
        });
        if (status === 'ended') {
          if (reason) announce(`The live session ended.`, { assertive: true });
          if (reason && FAULTS.has(reason)) logDiagnostic(new Error('collab ended'), { operation: 'collab-session' });
          // What is on screen stays — every unconfirmed edit included — but it is nobody's file now.
          if (onSharedCanvas()) useUiStore.getState().setReadOnly({ sharedTitle: title, collaborative: true });
          cleanUp();
          guest = null;
          replaceKeeper(null);
        } else if (status === 'reconnecting' && was !== 'reconnecting') {
          // Only on going from live to dropped: a reconnect under way says "reconnecting" again, and
          // answering that with another knock raced the rejoin it was part of.
          options.lost?.();
          keeper?.lost();
        }
      },
      joined: (selfId: string, access: Role, color?: number) => useCollabStore.setState({ selfId, access, ...(color === undefined ? {} : { selfColor: color }) }),
      peers: (peers: PeerView[]) => {
        announcePeers(peers);
        useCollabStore.setState({ peers });
      },
      presence: setPresenceOf,
      presenter: (state: FollowState | null) => useCollabStore.setState({ presenter: state }),
      rejected: (reason: RejectReason) => ui.notify(REJECTIONS[reason], 'error'),
      unconfirmed: (count: number) => useCollabStore.setState({ unconfirmed: count }),
      // Told on joining and whenever the owner changes it.
      sources: (shared: boolean) => useCollabStore.setState({ sharesSources: shared }),
      // An edit of theirs to a reference, in a session that does not carry them: not taken, and said.
      // In a session that does carry them, the same event means the list of sources, which is the owner's alone.
      referencesNotShared: () =>
        ui.notify(useCollabStore.getState().sharesSources ? 'The list of connected sources is the owner’s. That change was not kept.' : 'The owner is not sharing source references. That change was not kept.'),
      tooLarge: () => ui.notify('That change is too large to share live, so it was undone. Smaller edits still go through.', 'error'),
      backlogFull: () => ui.notify('Too many edits are waiting to be shared, so that change was undone. Wait for the connection to catch up before editing more.', 'error'),
      refusedLink: () => {
        // The link opened was for some other session; this one carries on reconnecting.
        useUiStore.getState().setJoinInvite(null);
        ui.notify('That invite is for a different session. Yours is still reconnecting — ask its owner for a new invite if it doesn’t come back.', 'error');
      },
    },
  );
  guest = session;
  joinedVia = options.via ?? null;
  replaceKeeper(options.keeper ?? null);
  useCollabStore.setState({ ...COLLAB_AT_REST, role: 'guest', status: 'joining', access: 'viewer', selfName: options.name, relay: options.relay ?? null });
  removePageListener = onPageLeave(() => leaveSession());
  session.connect(transport);
  return session;
}

let joinedVia: string | null = null;

/**
 * Whether a link may pick the dropped session back up. A session link or local network link must name
 * this session. A direct invite names none: it is how the owner's Re-invite brings anyone back, so it
 * may pick up any session but a local network one (whose own reconnecting it would fight) — and the
 * resume proof keeps one from anyone else from taking the place, or passing for this session. Any
 * other link joins its own session, and leaves this one be.
 */
export function mayResumeVia(via: string | null): boolean {
  if (guest === null || guest.isEnded || useCollabStore.getState().status !== 'reconnecting') return false;
  return via === joinedVia || (via === null && !joinedVia?.startsWith('lan:'));
}

/** A new connection to the same owner after a drop (a LAN reconnect, or a re-invite). */
export function reconnectSession(transport: CollabTransport): void {
  if (!guest || guest.isEnded) return transport.close('ended');
  guest.connect(transport);
}

/**
 * Leaves on purpose, keeping what's on screen: read-only, with the banner's way to keep a copy —
 * left editable, it would look like a canvas that saves, and it saves nowhere.
 */
export function leaveSessionKeepingView(
  notice: { message: string; tone?: 'error' } = {
    // As the banner offers it: over the local network link's plain-http page, an export.
    message: typeof window !== 'undefined' && !window.isSecureContext ? 'You left the session. Export a copy to keep what you see.' : 'You left the session. Make an editable copy to keep what you see.',
  },
): void {
  leaveSession();
  useUiStore.getState().notify(notice.message, notice.tone);
}

/**
 * Leaves on purpose — or, after the owner ended it, puts the session's leftovers away. A copy still
 * on screen stays, read-only: whichever way the session goes (joining another that then fails, a
 * dialog closed mid-rejoin), it must never be left looking like a canvas that saves.
 */
export function leaveSession(): void {
  const session = guest;
  const keep = onSharedCanvas() ? useEditorStore.getState().document.metadata.title : null;
  guest = null;
  replaceKeeper(null);
  // First, so the goodbye's own "ended" can't mark whatever canvas comes next read-only.
  cleanUp();
  session?.leave();
  if (useCollabStore.getState().role === 'guest') useCollabStore.setState(COLLAB_AT_REST);
  if (keep !== null) useUiStore.getState().setReadOnly({ sharedTitle: keep, collaborative: true });
}

export function guestSession(): GuestSession | null {
  return guest && !guest.isEnded ? guest : null;
}

/** This person's own pointer and selection, for everyone else in the session. */
export function publishPresence(presence: Presence): void {
  if (host && !host.isEnded) host.setPresence(presence);
  else if (guest && !guest.isEnded) guest.setPresence(presence);
}

/** Test seam: drops whatever session a test left running. */
export function __resetCollabBridge(): void {
  host?.end('ended');
  guest?.leave();
  host = guest = null;
  frozen = null;
  cleanUp();
  useCollabStore.setState(COLLAB_AT_REST);
}

/* ---------------------------------------------------------------- policy -- */

/**
 * A session the organization's policy no longer allows ends at once, whichever side this is: its
 * connections stop, nothing goes to the relay any more, and the diagram stays on screen — the owner's
 * file is theirs as always, and a collaborator can keep a copy. Nothing is tried anywhere else instead.
 */
function enforcePolicy(): void {
  const { role, status, relay } = useCollabStore.getState();
  if (role === 'off' || status === 'ended') return;
  const allowed = relay ? vetRelay(relay.endpoint).ok : peerToPeerAllowed();
  if (allowed) return;
  const message = relay ? 'Your organization no longer allows this session’s relay, so the session ended.' : 'Your organization no longer allows peer-to-peer sessions, so the session ended.';
  if (role === 'host') {
    stopHosting('ended');
    useUiStore.getState().notify(`${message} Your diagram is unchanged.`, 'error');
  } else {
    leaveSessionKeepingView({ message: `${message} Keep a copy to carry on with what you see.`, tone: 'error' });
  }
}

onPolicyChange(enforcePolicy);
