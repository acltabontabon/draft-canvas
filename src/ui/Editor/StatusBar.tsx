import { useEffect, useMemo, useRef, useState } from 'react';
import { fileOf, useEditorStore, viewLevel } from '../../store/editorStore';
import { useShallow } from 'zustand/react/shallow';
import { CanvasSettingsButton, HelpMenu } from './HelpMenu';
import { useCollabStore } from '../../store/collabStore';
import { count } from '../../lib/plural';
import { LEVEL_HINTS, LEVEL_LABELS } from '../../depth/level';
import { Button } from '../common/Button';
import { Icon } from '../common/Icon';
import { Tooltip } from '../common/Tooltip';
import { DesktopStatus } from '../../desktop/ui/DesktopStatus';
import { hostKind } from '../../host/hostInfo';
import { useUiStore } from '../../store/uiStore';
import { useLivingStore } from '../../store/livingStore';
import { useEvolutionStore } from '../../store/evolution/evolutionStore';
import { startReview } from '../../store/living/review';
import { pointsOf } from '../../document/openPoints';
import { checksOf } from '../../store/checks';
import { roomMayHaveOutage } from '../../store/outage';
import { toggleOutage } from '../../commands/outage';
import type { SaveFailure } from '../../storage/saveFailure';
import type { ConflictChoice } from '../../store/useDocumentSession';
import { HistoryStatus } from './history/HistoryStatus';
import { UndoButtons } from './ambient/UndoButtons';
import { ZoomControl } from './ambient/ZoomControl';
import { useRecede } from './ambient/useRecede';
import './ambient/ambient.css';

/**
 * The save indicator is the only place the local-first promise is visible while
 * working, so it says where the data went, not just that something happened.
 *
 * Says what is actually true.
 *
 * "Saved locally" while an edit is still queued would be a small lie, and the
 * whole point of the indicator is that the user can stop thinking about saving.
 * Unsaved work is named as such, briefly, until the write lands.
 *
 * And once it is true, it is said quietly (`.dc-save` in app.css): the saved state is the faintest
 * line in the bar, so the reassurance is there to be read without asking to be. Only what needs
 * something from the user — nothing being stored, a save that failed — is given weight.
 */
const FAILURE_LABELS: Record<SaveFailure, string> = {
  full: 'Storage full — not saved',
  closed: 'Storage disconnected — not saved',
  original: 'Couldn’t keep the 1.x copy — not saved',
  other: 'Couldn’t save',
};

function saveLabel(save: { status: string; message?: string; failure?: SaveFailure }, durable: boolean) {
  if (!durable) return 'In memory only';
  switch (save.status) {
    case 'saving':
      return 'Saving…';
    case 'error':
      // The reason leads in the bar; the sentence that says what to do about it follows, and is what
      // a screen reader announces (below).
      return save.failure ? FAILURE_LABELS[save.failure] : (save.message ?? 'Couldn’t save locally');
    case 'dirty':
      return 'Unsaved changes';
    default:
      return 'Saved locally';
  }
}

/**
 * Saved is the resting state, and at rest it shows nothing: the history glyph beside it is the
 * corner's one quiet mark, and its journal says where the diagram is kept. Work on its way to
 * storage is a soft dot; "Saved" is read for a moment once it lands. Only what asks something of
 * the person — nothing stored, a save that failed — keeps its words on screen.
 */
function SaveMark({ save, durable, lock }: { save: { status: string; message?: string; failure?: SaveFailure }; durable: boolean; lock: boolean }) {
  const recede = useRecede(save.status === 'saved');
  const quiet = durable && (save.status === 'saved' || save.status === 'idle' || save.status === 'dirty' || save.status === 'saving');
  if (!quiet) return <>{saveLabel(save, durable)}</>;
  const busy = save.status === 'dirty' || save.status === 'saving';
  return (
    <>
      {/* With history off there is no glyph to open the journal from, so the lock still says where it is kept. */}
      {busy ? <span className="dc-save-dot" data-busy={save.status === 'saving' ? 'true' : undefined} aria-hidden="true" /> : lock ? <Icon name="lock" /> : null}
      <span className="dc-save-word" data-recede={save.status === 'saved' ? recede : 'hidden'}>
        {saveLabel(save, durable)}
      </span>
    </>
  );
}

interface StatusBarProps {
  durable: boolean;
  /** While presenting, only a conflict (if any) is shown — the rest of the bar stays hidden. */
  presenting?: boolean;
  /** See `DocumentSession.resolveConflict`. */
  onResolveConflict?: (choice: ConflictChoice) => void;
  /** What a failed save offers instead of a dead end — see `DocumentSession.retrySave` and its neighbours. */
  onSaveFailure?: SaveFailureActions;
}

export interface SaveFailureActions {
  retry: () => void;
  exportCopy: () => void;
  leave: () => void;
}

function ConflictChoices({ conflict, onResolveConflict }: { conflict: 'changed' | 'deleted'; onResolveConflict: (choice: ConflictChoice) => void }) {
  return (
    // Saving waits here until one copy is chosen, so the choice stays on screen, not in a toast.
    // Keeping both comes first: it is the one choice that loses nothing on either side.
    <span className="dc-save-conflict" role="group" aria-label="Choose which copy to keep">
      {conflict === 'changed' && (
        <Button variant="quiet" onClick={() => onResolveConflict('both')}>
          Keep both
        </Button>
      )}
      <Button variant="quiet" onClick={() => onResolveConflict('keep')}>
        {conflict === 'deleted' ? 'Keep this diagram' : 'Keep mine'}
      </Button>
      <Button variant="quiet" onClick={() => onResolveConflict('discard')}>
        {conflict === 'deleted' ? 'Close it' : 'Load the other tab’s'}
      </Button>
    </span>
  );
}

/**
 * A failed save is not the end of the road: try again, take a copy out, or give the changes up and
 * leave. The last is asked twice — it is the one that loses work — and, with the connection to
 * storage gone, Retry is left out because nothing here can write again until a reload.
 */
function SaveFailureChoice({ failure, actions }: { failure: SaveFailure | undefined; actions: SaveFailureActions }) {
  const [confirming, setConfirming] = useState(false);
  const keepEditing = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (confirming) keepEditing.current?.focus();
  }, [confirming]);
  return (
    <span className="dc-save-conflict" role="group" aria-label="Save problem">
      {confirming ? (
        <>
          <span className="dc-save-confirm">Changes since the last save will be lost.</span>
          <Button variant="quiet" onClick={actions.leave}>
            Discard and leave
          </Button>
          <Button ref={keepEditing} variant="quiet" onClick={() => setConfirming(false)}>
            Keep editing
          </Button>
        </>
      ) : (
        <>
          {failure !== 'closed' && (
            <Button variant="quiet" onClick={actions.retry}>
              Retry
            </Button>
          )}
          <Button variant="quiet" onClick={actions.exportCopy}>
            Export
          </Button>
          <Button variant="quiet" onClick={() => setConfirming(true)}>
            Leave without saving
          </Button>
        </>
      )}
    </span>
  );
}

/**
 * A live session changes what is true about saving, and the corner is where that promise is kept: a
 * collaborator's copy is saved nowhere (the owner's is), and an owner's canvas reaches the people in
 * the session, and how it is connected: peer to peer, or through the custom relay that carries it.
 *
 * At rest it is a mark and a word or a number; the full sentence is its tooltip, and is read out
 * with it (`aria-describedby` through the tooltip, and in the text beside it for anything that reads
 * the corner), so what is said about encryption is never only on hover.
 */
function LiveStatus({ role }: { role: 'host' | 'guest' }) {
  const { unconfirmed, status, owner, people, connected, relay, rendezvous } = useCollabStore(
    useShallow((state) => ({
      unconfirmed: state.unconfirmed,
      status: state.status,
      owner: state.peers.find((peer) => peer.role === 'owner')?.name,
      people: state.peers.filter((peer) => peer.link !== 'gone').length,
      connected: state.peers.some((peer) => peer.link === 'live'),
      relay: state.relay,
      rendezvous: state.rendezvous,
    })),
  );
  // Said only of what is true: a relay-carried connection is "end-to-end encrypted" once its keys are
  // confirmed, which a live link (welcomed through it) means.
  const through = relay ? `through ${relay.name ?? relay.host}` : 'peer to peer';
  if (role === 'guest') {
    const sentence =
      status === 'ended'
        ? 'This copy isn’t saved anywhere.'
        : status === 'reconnecting'
          ? relay
            ? `Reconnecting to ${relay.name ?? relay.host}… Your changes wait here and are sent once you’re back.`
            : 'Reconnecting… Your changes wait here and are sent once you’re back.'
          : status !== 'live'
            ? relay
              ? `Connecting ${through}…`
              : 'Connecting…'
            : `${owner ? `${owner}’s` : 'The owner’s'} copy is the one that’s saved, with its history. ${relay ? `Connected ${through}, end-to-end encrypted.` : 'Direct peer-to-peer connection.'}`;
    const word = status === 'ended' ? 'Not saved' : unconfirmed > 0 ? 'Sending…' : status === 'reconnecting' ? 'Reconnecting…' : status !== 'live' ? 'Connecting…' : 'Live copy';
    return (
      <Tooltip content={{ title: word, description: sentence }}>
        {(tip) => (
          <button type="button" className="dc-save dc-status-live" data-status={unconfirmed > 0 || status !== 'live' ? 'saving' : 'saved'} {...tip}>
            <Icon name="people" /> {word}
            <span className="dc-sr-only dc-status-hint">{sentence}</span>
          </button>
        )}
      </Tooltip>
    );
  }
  const sentence =
    relay && rendezvous === 'connecting' && people === 0
      ? `Saved in this browser · reconnecting to ${relay.name ?? relay.host}.`
      : people === 0
        ? `Saved in this browser · live session${relay ? ` ${through}` : ''}, nobody else here yet.`
        : `Saved in this browser · shared live with ${people} ${people === 1 ? 'person' : 'people'} ${through}${relay && connected ? ', end-to-end encrypted' : ''}.`;
  return (
    <Tooltip content={{ title: 'Live session', description: sentence }}>
      {(tip) => (
        <button type="button" className="dc-status-live" {...tip}>
          <Icon name="people" />
          <span>{people === 0 ? 'Live' : `Live · ${people}`}</span>
          <span className="dc-sr-only dc-status-hint">{sentence}</span>
        </button>
      )}
    </Tooltip>
  );
}

/**
 * The editor's two quiet corners, floating over the foot of the canvas where a full-width status bar
 * used to sit. The canvas runs on underneath to the window's edge, as it already did under the
 * toolbar; only the two small groups take pointer events, so the paper between them stays the
 * canvas's to pan, select and double-click.
 *
 * - **Left, the diagram's state.** At rest one mark, history (and, for a finger, undo and redo). The
 *   rest arrives only while it is true and leaves when it stops being: work on its way to storage, a
 *   save that failed or a copy to choose, a live session, a connected source with something to
 *   review, an agent with access. They share one group, in that order of importance, so several at
 *   once still read as one line.
 * - **Right, the canvas's own controls.** What applies to this drawing (connector options with no
 *   room, Outage, Checks, Sources, Open points, the level), then the zoom, Appearance and Help.
 *
 * While presenting or reading, only what must not be lost is shown: a conflict or a failed save.
 * The class names are the status bar's, kept, so everything that looks for "the status" still finds it.
 */
export function StatusBar({ durable, presenting = false, onResolveConflict, onSaveFailure }: StatusBarProps) {
  const collab = useCollabStore((state) => state.role);
  // A collaborator's copy left on screen after the session: still nobody's file, whatever this tab
  // last saved before it.
  const leftCopy = useUiStore((state) => state.readOnly?.collaborative === true);
  const save = useEditorStore((state) => state.save);
  // History off altogether leaves no glyph to open the journal from; the save mark keeps its lock then.
  const historyShown = useEvolutionStore((state) => !(state.capture.kind === 'off' && state.capture.reason !== 'diagram'));

  // A cross-tab conflict (another tab changed or deleted this canvas) can arrive while presenting;
  // the rest of the corners stay out of the way, but the conflict itself must still be resolvable —
  // otherwise it sits invisible until the presenter happens to exit.
  // The same goes for a save that failed: work that cannot be stored is not something to find out
  // about after the talk, and the way to export it must not be behind a mode the person is in.
  const failed = durable && save.status === 'error' && !save.conflict && onSaveFailure !== undefined;
  if (presenting) {
    const conflict = save.conflict && onResolveConflict ? save.conflict : null;
    if (!conflict && !failed) return null;
    return (
      <footer className="dc-status" data-presenting="">
        <div className="dc-status-left" role="group" aria-label="Diagram status">
          {conflict ? (
            <ConflictChoices conflict={conflict} onResolveConflict={onResolveConflict!} />
          ) : (
            <>
              <span className="dc-save" data-status="error" role="status">
                {saveLabel(save, durable)}
              </span>
              <SaveFailureChoice failure={save.failure} actions={onSaveFailure!} />
            </>
          )}
        </div>
      </footer>
    );
  }

  return (
    <footer className="dc-status">
      <div className="dc-status-left" role="group" aria-label="Diagram status">
        <UndoButtons />
        {collab === 'guest' ? (
          <LiveStatus role="guest" />
        ) : leftCopy ? (
          <Tooltip content={{ title: 'Not saved', description: 'This copy isn’t saved anywhere — keep a copy from the banner above the canvas.' }}>
            {(tip) => (
              <button type="button" className="dc-save dc-status-live" data-status="saved" {...tip}>
                <Icon name="people" /> Not saved
                <span className="dc-sr-only dc-status-hint">This copy isn’t saved anywhere — keep a copy from the banner above the canvas.</span>
              </button>
            )}
          </Tooltip>
        ) : __DESKTOP__ && hostKind() === 'desktop' ? (
          <DesktopStatus />
        ) : (
          <>
            {durable && <HistoryStatus kept="Saved in this browser. Nothing is uploaded." />}
            <span
              className="dc-save"
              data-status={save.status}
              data-durable={durable ? undefined : 'false'}
              title={durable && !historyShown && (save.status === 'saved' || save.status === 'idle') ? 'Saved in this browser. Nothing is uploaded.' : undefined}
            >
              <SaveMark save={save} durable={durable} lock={!historyShown} />
            </span>
            {save.conflict && onResolveConflict && <ConflictChoices conflict={save.conflict} onResolveConflict={onResolveConflict} />}
            {failed && <SaveFailureChoice failure={save.failure} actions={onSaveFailure!} />}
            {failed && save.message && <span className="dc-muted dc-status-hint">{save.message}</span>}
            {/* Announced separately from the label, which cycles Unsaved → Saving… → Saved on every
                commit and would speak three times per drag. Only a failure is news. */}
            <span className="dc-sr-only" role="status">
              {!durable ? 'Storage unavailable. Changes are kept in memory only.' : save.status === 'error' ? (save.message ?? saveLabel(save, durable)) : ''}
            </span>
            {collab === 'host' && durable && !save.conflict ? (
              <LiveStatus role="host" />
            ) : !durable && !save.conflict ? (
              <span className="dc-muted dc-status-hint">This browser is blocking storage — export to keep your work.</span>
            ) : null}
          </>
        )}
        <SourcesChip />
      </div>

      <div className="dc-status-right" role="group" aria-label="Canvas">
        <ConnectorOptionsChip />
        <OutageChip />
        <ChecksChip />
        <OpenPointsChip />
        <LevelChip />
        <ZoomControl />
        <CanvasSettingsButton />
        <HelpMenu />
      </div>
    </footer>
  );
}

/**
 * The selected connector's editor, when the canvas has no room for it clear of the connector's own
 * ends, bends and words (`overlayPlacement.ts`): it waits here instead of covering them. Opening it
 * from here puts it over the canvas anyway — the person's choice — until their next drag or Escape.
 */
function ConnectorOptionsChip() {
  const away = useUiStore((state) => (state.connectorOptions?.state === 'away' ? state.connectorOptions.edgeId : null));
  if (!away) return null;
  return (
    <>
      <button
        type="button"
        className="dc-status-connector-options"
        onClick={() => useUiStore.getState().setConnectorOptions({ edgeId: away, state: 'expanded' })}
      >
        Connector options
      </button>
      <span className="dc-sr-only" role="status">No room beside the connector. Its options are in the status bar.</span>
      <span className="dc-inspector-divider" />
    </>
  );
}

/**
 * "What if this goes down?" — one click, nothing to configure.
 *
 * Same bargain as the chips beside it: absent until the room has something an outage can be read
 * from (a runtime connector between services, queues or data stores), so a plain drawing never
 * grows a control it can't use. With one such shape selected it takes that shape down; otherwise
 * the next shape chosen is. Pressed while the walk is open; pressing again ends it.
 */
function OutageChip() {
  const available = useEditorStore(roomMayHaveOutage);
  const active = useEditorStore((state) => state.outage.active);
  if (!available && !active) return null;
  return (
    <>
      <Tooltip
        content={
          active
            ? { title: 'Bring it back up', shortcut: 'Esc' }
            : { title: 'Take something down', description: 'See what fails, what holds and what the drawing leaves open.' }
        }
      >
        {(tip) => (
          <button type="button" className="dc-status-outage" aria-pressed={active} onClick={toggleOutage} {...tip}>
            <span className="dc-status-outage-glyph" aria-hidden="true" />
            {/* Something to do, never a bare noun: "Outage" alone in the corner of an app reads as news. */}
            Try an outage
          </button>
        )}
      </Tooltip>
      <span className="dc-inspector-divider" />
    </>
  );
}

/**
 * What the drawing itself says is unfinished or loops back, counted, and the way to the list
 * (`ChecksPanel.tsx`). Absent while there is nothing to say: a diagram with no findings never
 * grows a chip that reads "0". Counted once per edit, and `checksOf` keeps its answer across a
 * move or a restyle, so a drag costs nothing here.
 */
function ChecksChip() {
  const revision = useEditorStore((state) => state.revision);
  const checks = useMemo(() => {
    void revision;
    return checksOf(fileOf(useEditorStore.getState()));
  }, [revision]);
  const panelOpen = useUiStore((state) => state.checksPanelOpen);
  const total = checks.findings.length;
  if (total === 0 && !panelOpen) return null;
  // Always a count, never a call to act: what the drawing says is a fact to look at, and the list's
  // own words tell a loop from a loose end. "Findings", as the list calls them: it said "2 notes" on
  // a diagram with no Note in it, and a Note is a shape here.
  const label = count(total, 'finding');
  return (
    <>
      <Tooltip content={{ title: 'Checks', description: total === 0 ? 'Nothing found in the drawing.' : `${label} in the drawing. Open the list to go to each one.` }}>
        {(tip) => (
          <button
            type="button"
            className="dc-status-checks"
            // The name a screen reader or a voice command uses holds the words on the chip itself.
            aria-label={total === 0 ? 'Checks, nothing found' : `Checks: ${label}`}
            aria-expanded={panelOpen}
            onClick={() => useUiStore.getState().setChecksPanelOpen(!panelOpen)}
            {...tip}
          >
            <span className="dc-status-checks-glyph" aria-hidden="true" />
            {total === 0 ? 'checks' : label}
          </button>
        )}
      </Tooltip>
      <span className="dc-inspector-divider" />
    </>
  );
}

/**
 * The sources this diagram is connected to, counted, and the way to the panel
 * (`sources/SourcesPanel.tsx`). Absent for a diagram that lists none: connecting one is never asked
 * for, and a drawing with no source grows no chip. The count is of the diagram's own list, read by
 * identity; nothing about a source is loaded until the panel is opened.
 */
function SourcesChip() {
  // Root-only and carried into every view, so the view on screen already holds the whole list.
  const total = useEditorStore((state) => state.document.sources?.length ?? 0);
  const panelOpen = useUiStore((state) => total > 0 && state.sourcesPanelOpen);
  // Two numbers from Living Architecture's small store: what connected sources read differently.
  const pending = useLivingStore((state) => (total > 0 ? state.pending : 0));
  const checking = useLivingStore((state) => total > 0 && Object.values(state.bySource).some((source) => source.freshness === 'checking'));
  if (total === 0) return null;
  const label = count(total, 'source');
  const waiting = pending > 0 ? `${pending} to review` : null;
  // With something waiting, the chip is the way into reviewing it; otherwise it opens the panel.
  const onClick = (): void => {
    if (waiting && startReview()) return;
    useUiStore.getState().setSourcesPanelOpen(!panelOpen);
  };
  const description = waiting
    ? `${count(pending, 'change')} read differently in source since it was last reviewed. Review them on the canvas.`
    : checking
      ? 'Checking sources.'
      : 'What this diagram is connected to, and what was read from it.';
  return (
    <>
      <Tooltip content={{ title: waiting ? 'Changes to review' : 'Sources', description }}>
        {(tip) => (
          <button type="button" className="dc-status-sources" data-waiting={waiting ? 'true' : undefined} aria-label={waiting ? `Sources: ${label}, ${waiting}` : `Sources: ${label}`} aria-expanded={waiting ? undefined : panelOpen} onClick={onClick} {...tip}>
            <span className="dc-status-sources-glyph" aria-hidden="true" />
            {label}
            {waiting && <span className="dc-status-sources-waiting"> · {waiting}</span>}
          </button>
        )}
      </Tooltip>
      <span className="dc-inspector-divider" />
    </>
  );
}

/**
 * What the discussion has not settled yet — the count of points still open, and the way to the list.
 *
 * Same bargain as the chips beside it: absent until there is something to count, so an ordinary
 * diagram never grows a permanent empty panel; a count you can open once there is. Points are
 * counted, not the markers they put on the canvas — one point about three connectors is one thing to
 * settle. Once everything is resolved the chip stays, quietly, as the way back to what was settled.
 */
function OpenPointsChip() {
  // Root-only and carried into every room, so the room's own view already holds the whole list.
  // The list by identity, filtered once per change of it — not on every store update.
  const points = useEditorStore((state) => pointsOf(state.document));
  const total = points.length;
  const open = useMemo(() => points.filter((point) => !point.resolved).length, [points]);
  const panelOpen = useUiStore((state) => state.openPointsPanelOpen);
  if (total === 0) return null;
  const label = count(open, 'open point');
  return (
    <>
      <Tooltip content={{ title: open > 0 ? 'Review open points' : 'Every open point is resolved', description: open > 0 ? `${label} still to settle.` : 'Open the list to see what was settled.' }}>
        {(tip) => (
          <button
            type="button"
            className="dc-status-open-points"
            data-none={open === 0 || undefined}
            aria-label={open > 0 ? `${label}, review` : 'Open points, all resolved'}
            aria-expanded={panelOpen}
            onClick={() => useUiStore.getState().setOpenPointsPanelOpen(!panelOpen)}
            {...tip}
          >
            <span className="dc-status-open-points-glyph" aria-hidden="true" />
            {open > 0 ? `${open} open` : 'resolved'}
          </button>
        )}
      </Tooltip>
      <span className="dc-inspector-divider" />
    </>
  );
}

/**
 * What this view is showing, when anything is known about that — "Containers", "Components".
 *
 * It earns its place by being the answer to a question the suggestions would otherwise raise
 * silently: a known level narrows what Draft Canvas offers here, so it is never narrowed without
 * the reason being on screen. Absent entirely for a canvas nobody has said anything about, which
 * is most of them.
 */
function LevelChip() {
  const level = useEditorStore((state) => viewLevel(state));
  if (!level || level === 'none') return null;
  return (
    <>
      {/* The thing that says what this view shows is also the way to say something else — a label
          you cannot act on is the kind of chrome that makes people go looking for a setting. */}
      <Tooltip content={{ title: LEVEL_LABELS[level], description: `${LEVEL_HINTS[level]} Choose another level to change what this view shows.` }}>
        {(tip) => (
          <button type="button" className="dc-status-level" onClick={() => useUiStore.getState().openCommandPaletteAt('View level')} {...tip}>
            {LEVEL_LABELS[level]}
          </button>
        )}
      </Tooltip>
      <span className="dc-inspector-divider" />
    </>
  );
}
