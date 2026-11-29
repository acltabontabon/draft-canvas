import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { fileOf, useEditorStore, viewLevel } from '../../store/editorStore';
import { checksOf } from '../../store/checks';
import { count } from '../../lib/plural';
import { LEVEL_HINTS, LEVEL_LABELS } from '../../depth/level';
import { Button } from '../common/Button';
import { Tooltip } from '../common/Tooltip';
import { useUiStore } from '../../store/uiStore';
import { useLivingStore } from '../../store/livingStore';
import { startReview } from '../../store/living/review';
import { pointsOf } from '../../document/openPoints';
import { roomMayHaveOutage } from '../../store/outage';
import { toggleOutage } from '../../commands/outage';
import { reportOutcome as report } from '../../commands/evolution';
import { getDesktopController } from '../../desktop/useDesktop';
import type { SaveFailure } from '../../storage/saveFailure';
import { useEvolutionStore } from '../../store/evolution/evolutionStore';
import { resolveUnfinished } from '../../store/evolution/operations';
import { unfinishedVerb } from './history/HistoryStatus';
import { usePersistence, type SaveException } from './persistence';

/**
 * The exception strip. It is mounted only while a decision is on screen: a save that failed, a
 * cross-tab conflict, a file changed or missing on disk, storage the browser is blocking, or a
 * history operation still to finish. Healthy facts live beside the title and in the floating
 * corners, not here. While presenting, the same strip stays and nothing else does.
 */

interface StatusBarProps {
  durable: boolean;
  /** While presenting, only an exception (if any) is shown. */
  presenting?: boolean;
  /** See `DocumentSession.resolveConflict`. */
  onResolveConflict?: (choice: 'keep' | 'discard') => void;
  /** What a failed save offers instead of a dead end — see `DocumentSession.retrySave` and its neighbours. */
  onSaveFailure?: SaveFailureActions;
}

export interface SaveFailureActions {
  retry: () => void;
  exportCopy: () => void;
  leave: () => void;
}

/** The strip's real height, so the timeline and the toasts clear it. `0` when it is absent.
 *  Measured from the footer ref in layout, not from state: a setState in the ref callback
 *  rendered the strip twice and warned in tests. */
function useStatusHeight(stripRef: RefObject<HTMLElement | null>, show: boolean) {
  useLayoutEffect(() => {
    const publish = (px: number) => {
      const value = `${px}px`;
      document.documentElement.style.setProperty('--dc-status-height', value);
      document.querySelector<HTMLElement>('.dc-editor')?.style.setProperty('--dc-status-height', value);
    };
    const clear = () => {
      document.documentElement.style.removeProperty('--dc-status-height');
      document.querySelector<HTMLElement>('.dc-editor')?.style.removeProperty('--dc-status-height');
    };
    const node = show ? stripRef.current : null;
    if (!node) {
      publish(0);
      return clear;
    }
    publish(node.offsetHeight);
    if (typeof ResizeObserver === 'undefined') return clear;
    const observer = new ResizeObserver(() => publish(node.offsetHeight));
    observer.observe(node);
    return () => {
      observer.disconnect();
      clear();
    };
  }, [stripRef, show]);
}

function announcedOf(exception: SaveException | null): string {
  if (!exception) return '';
  switch (exception.kind) {
    case 'conflict':
      return exception.conflict === 'deleted' ? 'This diagram was deleted in another tab.' : 'This diagram was changed in another tab.';
    case 'error':
      return exception.message ?? exception.label;
    case 'memory':
      return 'Storage unavailable. Changes are kept in memory only.';
    case 'disk':
      return exception.outside === 'changed' ? `${exception.name} was changed on disk.` : `${exception.name} was moved or deleted.`;
  }
}

function ConflictChoice({ conflict, onResolveConflict }: { conflict: 'changed' | 'deleted'; onResolveConflict: (choice: 'keep' | 'discard') => void }) {
  return (
    // Saving waits here until one copy is chosen, so the choice stays on screen, not in a toast.
    <span className="dc-save-conflict" role="group" aria-label="Choose which copy to keep">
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
  useLayoutEffect(() => {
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

function ExceptionBody({
  exception,
  onResolveConflict,
  onSaveFailure,
}: {
  exception: SaveException;
  onResolveConflict?: (choice: 'keep' | 'discard') => void;
  onSaveFailure?: SaveFailureActions;
}) {
  if (exception.kind === 'conflict') {
    return onResolveConflict ? <ConflictChoice conflict={exception.conflict} onResolveConflict={onResolveConflict} /> : null;
  }
  if (exception.kind === 'error') {
    return (
      <>
        <span className="dc-save" data-status="error">
          {exception.label}
        </span>
        {onSaveFailure && <SaveFailureChoice failure={exception.failure} actions={onSaveFailure} />}
        {exception.message && <span className="dc-muted dc-status-hint">{exception.message}</span>}
      </>
    );
  }
  if (exception.kind === 'memory') {
    return (
      <>
        <span className="dc-save" data-status="error" data-durable="false">
          In memory only
        </span>
        <span className="dc-muted dc-status-hint">This browser is blocking storage — export to keep your work.</span>
        {onSaveFailure && (
          <Button variant="quiet" onClick={onSaveFailure.exportCopy}>
            Export
          </Button>
        )}
      </>
    );
  }
  return (
    <>
      <span className="dc-save" data-status="error">
        {exception.outside === 'changed' ? 'Changed on disk' : 'Moved or deleted'}
      </span>
      <span className="dc-muted dc-status-hint">
        {exception.outside === 'changed'
          ? 'Changed on disk since you opened it. Saving will ask before replacing it.'
          : 'This file was moved or deleted. Save As… keeps your work.'}
      </span>
      {exception.outside === 'missing' && (
        <Button variant="quiet" onClick={() => void getDesktopController().saveAs()}>
          Save As…
        </Button>
      )}
    </>
  );
}

export function StatusBar({ durable, presenting = false, onResolveConflict, onSaveFailure }: StatusBarProps) {
  const persistence = usePersistence(durable);
  const unfinished = useEvolutionStore((state) => state.unfinished);
  const exception = persistence.exception;
  // A guest's live copy and a left-behind copy are said beside the title. The strip is for a
  // decision. Presenting hides everything that is not one.
  const show = exception !== null || unfinished !== null;
  const stripRef = useRef<HTMLElement>(null);
  useStatusHeight(stripRef, show);
  if (!show) return null;
  const announced = announcedOf(exception);
  return (
    <footer ref={stripRef} className="dc-status" data-presenting={presenting ? 'true' : undefined}>
      <div className="dc-status-left">
        {exception && <ExceptionBody exception={exception} onResolveConflict={onResolveConflict} onSaveFailure={onSaveFailure} />}
        {unfinished && (
          <span className="dc-save-conflict" role="group" aria-label="Unfinished">
            <span className="dc-status-hint">{unfinished.reason}</span>
            <Button variant="quiet" onClick={() => void resolveUnfinished(true).then(report)}>
              {unfinishedVerb(unfinished.kind)}
            </Button>
            <Button variant="quiet" onClick={() => void resolveUnfinished(false).then(report)}>
              Keep the diagram as it is
            </Button>
          </span>
        )}
        {announced && (
          <span className="dc-sr-only" role="status">
            {announced}
          </span>
        )}
      </div>
    </footer>
  );
}

/** The contextual chips, floating over the canvas's bottom-left. Absent until each has something to say. */
export function CanvasDock() {
  return (
    <div className="dc-canvas-dock dc-canvas-dock-start">
      <OutageChip />
      <ChecksChip />
      <SourcesChip />
      <OpenPointsChip />
      <LevelChip />
    </div>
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
            Outage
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
  const label = count(total, 'note');
  return (
    <>
      <Tooltip content={{ title: 'Checks', description: total === 0 ? 'Nothing found in the drawing.' : `${count(total, 'finding')} in the drawing. Open the list to go to each one.` }}>
        {(tip) => (
          <button
            type="button"
            className="dc-status-checks"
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
  const total = useEditorStore((state) => state.document.sources?.length ?? 0);
  const panelOpen = useUiStore((state) => total > 0 && state.sourcesPanelOpen);
  const pending = useLivingStore((state) => (total > 0 ? state.pending : 0));
  const checking = useLivingStore((state) => total > 0 && Object.values(state.bySource).some((source) => source.freshness === 'checking'));
  if (total === 0) return null;
  const label = count(total, 'source');
  const waiting = pending > 0 ? `${pending} to review` : null;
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
