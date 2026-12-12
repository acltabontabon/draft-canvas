import { useEffect, useId, useRef, useState } from 'react';
import { answerInvite, CollabCodeError, peerConnectionsAvailable, relayUrl, type CollabTransport } from '../../collab/connect';
import type { GuestSession } from '../../collab/guestSession';
import { knock, type KnockStatus, type RelayAccess } from '../../collab/lobby';
import { readName, type Role } from '../../collab/protocol';
import { endpointHost } from '../../collab/relayEndpoint';
import { vetRelay } from '../../collab/relayPolicy';
import { readSessionPayload, rendezvousAvailable, type SessionLink } from '../../collab/rendezvous';
import { relayAccess, relayLabel, TOKEN_PATTERN, useRelayStore } from '../../store/relayStore';
import { logDiagnostic } from '../../lib/diagnostics';
import { collaborativeOpener, confirmReplacingGuest } from './guestCopy';
import { rejoinByRelay } from './relayGuest';
import { keepLanGuestConnected, lanTokenFromPayload, openLanGuest } from '../../collab/lan';
import { guestSession, joinSession, leaveSession, leaveSessionKeepingView, mayResumeVia, reconnectSession, replaceKeeper } from '../../store/collabBridge';
import { useCollabStore } from '../../store/collabStore';
import { useUiStore } from '../../store/uiStore';
import type { DocumentSession } from '../../store/useDocumentSession';
import { Button } from '../common/Button';
import { Modal } from '../common/Modal';
import { copyText } from './clipboard';
import { NameTag } from './NameTag';
import { SessionScene, type SeatState } from './SessionScene';
import { END_MESSAGES, readConnectionPreferences, readDisplayName, RELAY_SEES, relayFailureMessage, writeDisplayName } from './collabCopy';

type Stage =
  | { kind: 'form' }
  | { kind: 'preparing' }
  | { kind: 'waiting'; replyCode: string; copied: boolean }
  | { kind: 'joining' }
  /** At the owner's door, through the relay: what is happening while they decide. */
  | { kind: 'knocking'; status: KnockStatus }
  /** A custom relay asked for an access token, or refused the one it was given. */
  | { kind: 'token'; problem: string }
  | { kind: 'failed'; message: string };

/** Relay answers a token can fix. */
const TOKEN_PROBLEMS = new Set(['needs-token', 'unauthorized', 'token-expired']);

/**
 * Joining someone's session from an invite link: say who you are, send back the reply code, and
 * the owner's canvas opens here as soon as they paste it. Opening a fresh invite while a session
 * is reconnecting picks that session back up, unconfirmed edits and all, instead of starting over.
 */
/** What a person is told on getting in: only someone who may edit is promised shared edits. */
export function joinedMessage(rejoining: boolean, access: Role | 'owner'): string {
  if (rejoining) return 'Back in the session.';
  return access === 'viewer' ? 'Joined. You can view this diagram.' : 'Joined. Edits you make are shared live.';
}

export function JoinDialog({ session, invite }: { session: DocumentSession; invite: string }) {
  const [stage, setStage] = useState<Stage>({ kind: 'form' });
  const [name, setName] = useState(readDisplayName);
  // Whether to ask a STUN server is the owner's call, read from their offer (`followOwner`); only
  // which one is the collaborator's — their own, if they ever set one when hosting.
  const stunServer = readConnectionPreferences().server;
  const cancelJoin = useRef<(() => void) | null>(null);
  /** Whether this began as picking a dropped session back up — read once it is live again. */
  const rejoining = useRef(false);
  const codeId = useId();
  const notify = useUiStore((state) => state.notify);
  const status = useCollabStore((state) => state.status);
  const endReason = useCollabStore((state) => state.endReason);
  // A desktop owner's local network link: one link, no reply code, no STUN.
  const lanToken = lanTokenFromPayload(invite);
  // A session link: knock, and the owner lets you in.
  const sessionLink = readSessionPayload(invite);
  // A link naming another session joins that one: "Rejoin" is only for the session this copy left.
  const via = lanToken ? `lan:${lanToken}` : sessionLink ? `room:${sessionLink.room}:${sessionLink.owner}` : null;
  const resuming = status === 'reconnecting' && mayResumeVia(via);
  // A session a custom relay carries: the whole session goes through the relay the link names.
  const carried = sessionLink?.relay ?? null;
  const relayHost = carried ? endpointHost(carried) : '';
  const verdict = carried ? vetRelay(carried) : null;
  const knownRelay = useRelayStore((state) => carried === null || state.profiles.some((profile) => profile.endpoint === carried));
  const tokensPersist = useRelayStore((state) => state.tokensPersist);
  const [remember, setRemember] = useState(false);
  const [token, setToken] = useState('');
  const [keepToken, setKeepToken] = useState(true);
  useEffect(() => {
    void useRelayStore.getState().load();
  }, []);

  const close = () => {
    cancelJoin.current?.();
    // Still waiting at a local network door: walking away leaves, so a later "Let in" opens nothing.
    if (lanToken && stage.kind === 'knocking' && useCollabStore.getState().status !== 'live') leaveSession();
    useUiStore.getState().setJoinInvite(null);
  };

  // Joined: the canvas is open behind the dialog, so the dialog's work is done.
  useEffect(() => {
    const joining = stage.kind === 'joining' || (stage.kind === 'knocking' && (lanToken !== null || rejoining.current));
    if (!joining || status !== 'live') return;
    useUiStore.getState().setJoinInvite(null);
    // `access` is set before the session reads live, so it is already what the owner granted.
    notify(joinedMessage(rejoining.current, useCollabStore.getState().access));
  }, [stage.kind, status, lanToken, notify]);
  // Turned away while joining (full, version, removed…): shown as this dialog's failure.
  const shown: Stage =
    (stage.kind === 'joining' || (stage.kind === 'knocking' && lanToken !== null)) && status === 'ended' && endReason
      ? { kind: 'failed', message: END_MESSAGES[endReason] }
      : stage.kind === 'joining' && status === 'idle'
        ? { kind: 'failed', message: 'The live session’s canvas didn’t open.' }
        : stage;

  // Whether this dialog is still the one on screen: a second invite opened over it replaces it, and an
  // attempt still being prepared then (no cancel to call yet) must not join over the newer one.
  const current = useRef(true);
  useEffect(() => {
    // Set on every mount, not only the first: development mode mounts twice, and a dialog left marked
    // gone by the first unmount abandoned every join it started.
    current.current = true;
    return () => {
      current.current = false;
      cancelJoin.current?.();
    };
  }, []);

  const beginLan = (token: string, trimmed: string) => {
    // Like a knock: the owner lets each person on the network in, or not.
    setStage({ kind: 'knocking', status: { kind: 'waiting', owner: 'the owner' } });
    const transport = openLanGuest(token);
    // Only ever this session's: a keeper still retrying after its session ended picked up the next
    // one the person joined, and sent that session's key to this one's owner in clear.
    let mine: GuestSession | null = resuming ? guestSession() : null;
    const keeper = keepLanGuestConnected(token, transport, {
      reconnect: reconnectSession,
      wanted: () => mine !== null && guestSession() === mine,
      gaveUp: (why) =>
        leaveSessionKeepingView({
          message: why === 'stopped' ? 'The owner stopped sharing on this network.' : 'Couldn’t reach the owner’s computer. Check you’re on the same network, then open the link again.',
          tone: 'error',
        }),
    });
    if (resuming) {
      // One keeper per session: this one takes over from the one already retrying.
      replaceKeeper(keeper);
      return reconnectSession(transport);
    }
    // The token is proved to the desktop's server when the socket opens (`openLanGuest`), never sent.
    mine = joinSession(transport, { name: trimmed, via: `lan:${token}`, open: collaborativeOpener(session), keeper });
  };

  const beginKnock = async (link: NonNullable<typeof sessionLink>, trimmed: string) => {
    const relay = relayUrl();
    if (!relay || !rendezvousAvailable()) {
      setStage({ kind: 'failed', message: 'This copy of Draft Canvas can’t knock. Ask the owner for a direct invite: Collaborate → Invite one person directly.' });
      return;
    }
    setStage({ kind: 'knocking', status: { kind: 'connecting' } });
    let pending: Awaited<ReturnType<typeof knock>>;
    try {
      pending = await knock(link, relay, { name: trimmed }, stunServer, (status) => setStage({ kind: 'knocking', status }));
    } catch {
      setStage({ kind: 'knocking', status: { kind: 'unavailable' } });
      return;
    }
    if (!current.current) return pending.cancel();
    cancelJoin.current = pending.cancel;
    const transport = await pending.transport;
    cancelJoin.current = null;
    if (!transport) return;
    if (!current.current) return transport.close('cancelled');
    setStage({ kind: 'joining' });
    if (resuming) return reconnectSession(transport);
    leaveSession();
    joinSession(transport, { name: trimmed, via: `room:${link.room}:${link.owner}`, open: collaborativeOpener(session), lost: rejoinByRelay(link, relay, trimmed, stunServer) });
  };

  /**
   * Knocks on the relay a carried session's link names. The relay is used for this session only unless
   * the person asks to remember it, and a token goes to it only when it asks for one — and only to it.
   */
  const beginCarried = async (link: SessionLink & { relay: string }, trimmed: string, given?: string) => {
    if (!verdict?.ok) {
      setStage({ kind: 'failed', message: verdict?.message ?? 'This relay can’t be used.' });
      return;
    }
    if (!rendezvousAvailable()) {
      setStage({ kind: 'failed', message: 'This page can’t join an encrypted session. Open the link over https:// in a current browser.' });
      return;
    }
    const returning = resuming ? guestSession() : null;
    const relayStore = useRelayStore.getState();
    // Not remembered if storage refuses; joining doesn't depend on it.
    if (remember && !knownRelay) await relayStore.keep(link.relay).catch(() => {});
    // A token is kept only once the relay has accepted it: hearing from the room means it did.
    let tokenKept = given === undefined || !keepToken;
    const keepTokenOnce = () => {
      if (tokenKept || given === undefined) return;
      tokenKept = true;
      // A kept token keeps its relay too, so it is listed in Settings and can be forgotten there.
      void relayStore
        .keep(link.relay)
        .then(() => relayStore.setToken(link.relay, given))
        .catch(() => useUiStore.getState().notify('The access token couldn’t be kept on this device. You’ll be asked for it next time.', 'error'));
    };
    const access: RelayAccess | null = given !== undefined ? { endpoint: verdict.endpoint, token: given } : await relayAccess(link.relay);
    if (!current.current) return;
    if (!access) {
      setStage({ kind: 'failed', message: 'This relay can’t be used.' });
      return;
    }
    setStage({ kind: 'knocking', status: { kind: 'connecting' } });
    let pending: Awaited<ReturnType<typeof knock>>;
    try {
      const proof = returning?.id && returning.resumeKey ? { peer: returning.id, key: returning.resumeKey } : undefined;
      pending = await knock(link, access, { name: trimmed, returning: proof }, '', (status) => {
        if (!current.current) return;
        if (status.kind === 'waiting' || status.kind === 'no-owner' || status.kind === 'joining') keepTokenOnce();
        if (status.kind === 'unavailable' && status.problem && TOKEN_PROBLEMS.has(status.problem)) setStage({ kind: 'token', problem: status.problem });
        else setStage({ kind: 'knocking', status });
      });
    } catch {
      setStage({ kind: 'knocking', status: { kind: 'unavailable' } });
      return;
    }
    if (!current.current) return pending.cancel();
    cancelJoin.current = pending.cancel;
    const transport = await pending.transport;
    cancelJoin.current = null;
    if (!transport) return;
    if (!current.current) return transport.close('cancelled');
    if (returning) {
      if (guestSession() !== returning || !mayResumeVia(via)) {
        transport.close('cancelled');
        if (useCollabStore.getState().status !== 'live') setStage({ kind: 'failed', message: 'The previous session has ended. Open the invite again to join.' });
        return;
      }
      setStage({ kind: 'joining' });
      return reconnectSession(transport);
    }
    if (!(await confirmReplacingGuest())) {
      transport.close('cancelled');
      if (current.current) close();
      return;
    }
    if (!current.current) return transport.close('cancelled');
    if (useCollabStore.getState().role === 'host') {
      transport.close('cancelled');
      setStage({ kind: 'failed', message: 'You’re sharing a canvas of your own. End that session, then open this link again.' });
      return;
    }
    setStage({ kind: 'joining' });
    joinSession(transport, {
      name: trimmed,
      via: `room:${link.room}:${link.owner}`,
      open: collaborativeOpener(session),
      lost: rejoinByRelay(link, access, trimmed, ''),
      relay: { endpoint: link.relay, host: relayHost, name: relayLabel(link.relay) },
    });
  };

  const begin = async () => {
    // As the owner will show it: the same name on both sides.
    const trimmed = readName(name);
    if (!trimmed) return;
    // Checked before any connection is made: joining throws while this tab hosts, and the half-made
    // connection would be left open with the dialog stuck on "joining".
    if (useCollabStore.getState().role === 'host') {
      setStage({ kind: 'failed', message: 'You’re sharing a canvas of your own. End that session, then open this link again.' });
      return;
    }
    writeDisplayName(trimmed);
    rejoining.current = resuming;
    if (lanToken) return beginLan(lanToken, trimmed);
    if (sessionLink?.relay !== undefined) return beginCarried(sessionLink as SessionLink & { relay: string }, trimmed);
    if (sessionLink) return beginKnock(sessionLink, trimmed);
    setStage({ kind: 'preparing' });
    let transport: Promise<CollabTransport>;
    try {
      const answer = await answerInvite(invite, stunServer);
      if (!current.current) return answer.cancel();
      cancelJoin.current = answer.cancel;
      transport = answer.transport;
      // Straight onto the clipboard when the browser allows it (the Join click is still recent):
      // the code's only use is to be sent back.
      setStage({ kind: 'waiting', replyCode: answer.replyCode, copied: await copyText(answer.replyCode) });
    } catch (error) {
      logDiagnostic(error, { operation: 'collab-knock' });
      setStage({ kind: 'failed', message: error instanceof CollabCodeError ? error.message : 'This invite couldn’t be read. Ask for a new one.' });
      return;
    }
    let connected: CollabTransport;
    try {
      connected = await transport;
    } catch (error) {
      logDiagnostic(error, { operation: 'collab-knock' });
      setStage({ kind: 'failed', message: 'The owner didn’t connect in time. Ask them for a new invite.' });
      return;
    }
    cancelJoin.current = null;
    if (!current.current) return connected.close('cancelled');
    setStage({ kind: 'joining' });
    if (mayResumeVia(null)) {
      reconnectSession(connected);
      return;
    }
    leaveSession();
    joinSession(connected, { name: trimmed, open: collaborativeOpener(session) });
  };

  const copy = async (text: string) => {
    if (await copyText(text)) setStage((current) => (current.kind === 'waiting' ? { ...current, copied: true } : current));
    else notify('Couldn’t copy — select the code and copy it yourself.', 'error');
  };

  return (
    <Modal title={resuming ? 'Rejoin the session' : 'Join a live session'} onClose={close} width={500} className="dc-collab-dialog">
      <div className="dc-collab dc-collab-centred">
        <SessionScene
          owner={{ name: shown.kind === 'knocking' && 'owner' in shown.status ? shown.status.owner : '', color: 0 }}
          people={[{ key: 'me', name: name.trim(), color: 1, state: seatOf(shown), you: true }]}
          privacy={
            lanToken ? (
              <span>
                You connect straight to the owner’s computer on this network — nothing goes through the internet. Traffic on the
                network isn’t encrypted, so join on a network you trust.
              </span>
            ) : carried ? (
              <span>
                The whole session goes through the relay at {relayHost}, encrypted end to end between you and the owner. {RELAY_SEES}
              </span>
            ) : (
              // How to connect follows the owner's choice (`followOwner`), so there is nothing to pick — only what is asked.
              <span>
                The diagram comes straight from the owner’s browser, encrypted — never through a server.{' '}
                {sessionLink ? 'A relay passes along your request to join, and a STUN server may help you connect: ' : 'A STUN server may help you connect: '}
                they see IP addresses, never the diagram.
              </span>
            )
          }
        />
        {carried && verdict && !verdict.ok ? (
          <>
            <p className="dc-collab-error" role="alert">
              {verdict.message}
            </p>
            <div className="dc-collab-actions">
              <Button variant="solid" onClick={close}>
                Close
              </Button>
            </div>
          </>
        ) : shown.kind === 'token' ? (
          <form
            className="dc-collab-steps-single"
            onSubmit={(event) => {
              event.preventDefault();
              const trimmed = readName(name);
              if (trimmed && sessionLink?.relay !== undefined && TOKEN_PATTERN.test(token.trim())) void beginCarried(sessionLink as SessionLink & { relay: string }, trimmed, token.trim());
            }}
          >
            <p className={shown.problem === 'needs-token' ? 'dc-collab-lead' : 'dc-collab-error'} role={shown.problem === 'needs-token' ? undefined : 'alert'}>
              {relayFailureMessage(shown.problem, relayHost)}
            </p>
            <label className="dc-collab-step-label" htmlFor={codeId}>
              Access token for {relayHost}
            </label>
            <input
              id={codeId}
              className="dc-collab-code"
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={token}
              onChange={(event) => setToken(event.target.value)}
              aria-describedby={`${codeId}-keep`}
              autoFocus
            />
            <label className="dc-collab-check" id={`${codeId}-keep`}>
              <input type="checkbox" checked={keepToken} onChange={(event) => setKeepToken(event.target.checked)} />
              {tokensPersist ? 'Remember this relay, with its token in this device’s keychain' : 'Remember this relay and its token until this tab closes'}
            </label>
            <div className="dc-collab-actions">
              <Button variant="quiet" onClick={close}>
                Cancel
              </Button>
              <Button type="submit" variant="solid" disabled={!TOKEN_PATTERN.test(token.trim())}>
                Ask to join
              </Button>
            </div>
          </form>
        ) : shown.kind === 'form' || shown.kind === 'preparing' ? (
          <>
            <p className="dc-collab-lead">
              {resuming
                ? 'This invite picks your session back up. Anything you changed while disconnected is sent once you’re back.'
                : lanToken
                  ? 'Someone on this network invited you to edit a Draft Canvas diagram with them, from their computer. Their copy stays the one that’s saved.'
                  : sessionLink
                    ? 'You’re invited to draw together, live. Say who you are and ask to join — the owner lets you in.'
                  : 'You’re invited to draw together, live. Say who you are, then send back the code you get.'}
            </p>
            {carried && !knownRelay ? (
              <div className="dc-collab-relay-note">
                <p>
                  This session runs through a relay at <strong>{relayHost}</strong>, chosen by whoever invited you. Joining connects
                  to it for this session only.
                </p>
                <label className="dc-collab-check">
                  <input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} />
                  Remember this relay
                </label>
              </div>
            ) : null}
            {!lanToken && !carried && !peerConnectionsAvailable() ? (
              <p className="dc-collab-error" role="alert">
                This browser can’t make direct connections. Try a current Chrome, Edge, Firefox or Safari.
              </p>
            ) : (
              <form
                className="dc-collab-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  void begin();
                }}
              >
                <NameTag value={name} onChange={setName} />
                <Button type="submit" variant="solid" icon="people" className="dc-collab-go" disabled={!readName(name) || shown.kind === 'preparing'} aria-busy={shown.kind === 'preparing'}>
                  {shown.kind === 'preparing' ? 'Preparing…' : resuming ? 'Rejoin' : sessionLink ? 'Ask to join' : 'Join'}
                </Button>
              </form>
            )}
          </>
        ) : shown.kind === 'waiting' ? (
          <div className="dc-collab-steps-single">
            <label className="dc-collab-step-label" htmlFor={codeId}>
              Send this reply code back to the person who invited you
            </label>
            <div className="dc-collab-copy-row">
              <input id={codeId} className="dc-collab-code" value={shown.replyCode} readOnly onFocus={(event) => event.currentTarget.select()} />
              <Button icon={shown.copied ? 'check' : 'copy'} variant={shown.copied ? 'ghost' : 'solid'} onClick={() => void copy(shown.replyCode)}>
                {shown.copied ? 'Copied' : 'Copy'}
              </Button>
            </div>
            <p className="dc-collab-hint dc-collab-waiting" aria-live="polite">
              {shown.copied ? 'Copied. ' : ''}Send it back, however you sent the invite. This page connects on its own as soon as
              they paste it.
            </p>
          </div>
        ) : shown.kind === 'knocking' ? (
          <KnockProgress status={shown.status} onCancel={close} relayHost={carried ? relayHost : null} />
        ) : shown.kind === 'joining' ? (
          <>
            <p className="dc-collab-hint dc-collab-waiting" aria-live="polite">
              Connected. Opening their canvas…
            </p>
          </>
        ) : (
          <>
            <p className="dc-collab-error" role="alert">
              {shown.message}
            </p>
            <div className="dc-collab-actions">
              <Button variant="solid" onClick={close}>
                Close
              </Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

/** The wait at the owner's door, in words — and what to do when the door can't be reached. */
function KnockProgress({ status, onCancel, relayHost }: { status: KnockStatus; onCancel: () => void; relayHost: string | null }) {
  const message =
    status.kind === 'connecting'
      ? relayHost !== null
        ? `Connecting to ${relayHost}…`
        : 'Knocking…'
      : status.kind === 'no-owner'
        ? 'The owner isn’t in the session right now. This page knocks again the moment they are.'
        : status.kind === 'waiting'
          ? `Waiting for ${status.owner} to let you in…`
          : status.kind === 'joining'
            ? `${status.owner} let you in. Connecting…`
            : status.kind === 'denied'
              ? 'The owner didn’t let you in.'
              : status.kind === 'ended'
                ? 'That session has ended.'
                : status.kind === 'busy'
                  ? 'Too many people are waiting to join right now. Try again in a minute.'
                  : relayHost !== null
                    ? // Never a direct invite: a session its owner put on their relay stays on it.
                      relayFailureMessage(status.problem ?? 'unreachable', relayHost)
                    : 'Couldn’t reach the owner automatically. Ask them for a direct invite: Collaborate → Invite one person directly.';
  const settled = status.kind === 'denied' || status.kind === 'ended' || status.kind === 'busy' || status.kind === 'unavailable';
  return (
    <div className="dc-collab-steps-single">
      <p className={settled ? 'dc-collab-error' : 'dc-collab-hint dc-collab-waiting'} role={settled ? 'alert' : undefined} aria-live="polite">
        {message}
      </p>
      <div className="dc-collab-actions">
        <Button variant={settled ? 'solid' : 'quiet'} onClick={onCancel}>
          {settled ? 'Close' : 'Cancel'}
        </Button>
      </div>
    </div>
  );
}

/** Where the joiner sits in the scene: walking up, at the door, or on their way in. */
function seatOf(stage: Stage): SeatState {
  if (stage.kind === 'joining') return 'joining';
  if (stage.kind === 'waiting') return 'knocking';
  if (stage.kind === 'knocking') return stage.status.kind === 'waiting' || stage.status.kind === 'no-owner' ? 'knocking' : stage.status.kind === 'joining' ? 'joining' : 'arriving';
  return 'arriving';
}
