import { useCallback, useMemo } from 'react';
import type { CommandContext } from '../../commands/types';
import { OPEN_POINT_LABELS } from '../../document/openPoints';
import { count } from '../../lib/plural';
import { focusCanvas } from '../../canvas/canvasFocus';
import { OpenPointGlyph } from '../../canvas/OpenPointGlyph';
import { OpenPointReplies } from '../../canvas/OpenPointReplies';
import { usePopoverPresence } from '../../canvas/usePopoverPresence';
import { isImeKeyEvent } from '../../lib/isEditableTarget';
import { openPointsOverview, unresolvedTargetsIn, type OpenPointRow } from '../../openPoints/collect';
import { whereDrawn } from '../../store/drawn';
import { fileOf, useEditorStore } from '../../store/editorStore';
import { useUiStore } from '../../store/uiStore';
import type { ElementTarget } from '../../openPoints/locate';
import { Button } from '../common/Button';
import { Icon } from '../common/Icon';
import { navigateToElement } from '../../commands/depthNavigation';

/**
 * Open points — the return visit.
 *
 * Next week's meeting opens the diagram and needs to know where the last one left off. This is that
 * list: every point still open, what it says, and what it is about — each a way back to the shape or
 * connector, wherever in the file it lives. It grows out of the status bar's count, in the corner
 * above it.
 *
 * Deliberately not a task board. No owners, no due dates, no filters: a small list of what is still
 * unsettled, what was said about each since, a way to reply and to settle each one, and the settled
 * ones folded away underneath with a way back.
 */

const EXIT_MS = 140;

export function OpenPointsPanel({ buildCommandContext }: { buildCommandContext: () => CommandContext }) {
  const open = useUiStore((state) => state.openPointsPanelOpen);
  const presenting = useEditorStore((state) => state.mode === 'present');
  const showPanel = open && !presenting;
  const { mounted, closing } = usePopoverPresence(showPanel, EXIT_MS);
  if (!mounted) return null;
  // Closed from inside, focus goes back to the canvas, as it does from the Outline and Appearance:
  // the panel's own controls going away dropped it to <body>.
  const close = () => {
    useUiStore.getState().setOpenPointsPanelOpen(false);
    focusCanvas();
  };
  return (
    <div
      className="dc-points dc-open-points"
      data-mode="panel"
      data-closing={closing || undefined}
      data-dc-keyboard-region=""
      role="complementary"
      aria-label="Open points"
      // A keyboard region stands the editor's own keys down, Escape included, so the panel answers
      // Escape itself; outside the panel, the editor's Escape closes it first (`EditorScreen`).
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented || isImeKeyEvent(event)) return;
        event.stopPropagation();
        close();
      }}
    >
      <div className="dc-points-header">
        <strong className="dc-points-title">Open points</strong>
        <Button variant="quiet" icon="close" aria-label="Close open points" onClick={close} />
      </div>
      <OpenPointsBody buildCommandContext={buildCommandContext} />
    </div>
  );
}

function OpenPointsBody({ buildCommandContext }: { buildCommandContext: () => CommandContext }) {
  const revision = useEditorStore((state) => state.revision);
  const overview = useMemo(() => {
    void revision;
    return openPointsOverview(fileOf(useEditorStore.getState()));
  }, [revision]);
  const focusActive = useEditorStore((state) => state.focus.active);
  // The room by identity, counted once per change of it: counting inside the selector scanned the
  // room and allocated two arrays on every store update, a drag frame or a hover included.
  const room = useEditorStore((state) => state.document);
  const inRoom = useMemo(() => {
    const { nodeIds, edgeIds } = unresolvedTargetsIn(room);
    return nodeIds.length + edgeIds.length;
  }, [room]);
  const resolvedOpen = useUiStore((state) => state.openPointsResolvedOpen);

  const goTo = useCallback(
    async (row: OpenPointRow, target: ElementTarget) => {
      await navigateToElement(target, buildCommandContext);
      // Arrived: the point's own popover opens beside the element, so what was said is one glance
      // away and settling it is one click — without the list having to grow controls of its own.
      const about = { kind: target.kind, id: target.id } as const;
      // Beside the card, for one about something inside a collapsed boundary: that is where it is marked.
      const anchor = whereDrawn(useEditorStore.getState(), about);
      useUiStore.getState().setOpenPointPopover({ anchor, targets: [about], creating: false, pointId: row.point.id });
    },
    [buildCommandContext],
  );

  const focusAll = () => {
    const editor = useEditorStore.getState();
    if (editor.focus.active) {
      editor.exitFocus();
      return;
    }
    const { nodeIds, edgeIds } = unresolvedTargetsIn(editor.document);
    if (nodeIds.length + edgeIds.length > 0) editor.enterFocus(nodeIds, edgeIds);
  };

  return (
    <>
      <div className="dc-points-scroll">
        {overview.open.length === 0 ? (
          <p className="dc-points-empty">
            Nothing is open. Select a shape or connector and choose <strong>Add open point</strong> to mark what the
            discussion has not settled yet.
          </p>
        ) : (
          <ul className="dc-points-list">
            {overview.open.map((row) => (
              <OpenRow key={row.point.id} row={row} goTo={goTo} />
            ))}
          </ul>
        )}
        {overview.resolved.length > 0 && (
          <div className="dc-points-done">
            <button
              type="button"
              className="dc-points-done-toggle"
              aria-expanded={resolvedOpen}
              onClick={() => useUiStore.getState().setOpenPointsResolvedOpen(!resolvedOpen)}
            >
              <Icon name={resolvedOpen ? 'down' : 'forward'} />
              {`${overview.resolved.length} resolved`}
            </button>
            {resolvedOpen && (
              <ul className="dc-points-list">
                {overview.resolved.map((row) => (
                  <ResolvedRowItem key={row.point.id} row={row} goTo={goTo} />
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
      {(inRoom > 0 || focusActive) && (
        <div className="dc-points-foot">
          <span className="dc-muted dc-points-hint">{focusActive ? 'Spotlight on what is still open' : count(inRoom, 'element')} in this view</span>
          <Button variant="quiet" onClick={focusAll} title={focusActive ? 'Show everything again' : 'Dim everything that has no open point'}>
            {focusActive ? 'Exit spotlight' : 'Spotlight open points'}
          </Button>
        </div>
      )}
    </>
  );
}

function TargetLinks({ row, goTo }: { row: OpenPointRow; goTo: (row: OpenPointRow, target: ElementTarget) => void }) {
  return (
    <div className="dc-open-points-targets">
      {row.targets.map((target) => (
        <button
          key={`${target.kind}:${target.id}`}
          type="button"
          className="dc-points-context"
          aria-label={`Go to ${target.label}`}
          title={`Go to ${target.label}`}
          onClick={() => goTo(row, target)}
        >
          <span className="dc-points-chip-arrow" aria-hidden="true">
            ↳
          </span>
          <span className="dc-points-context-label">{target.label}</span>
          {target.room && <span className="dc-points-room">{target.room}</span>}
        </button>
      ))}
    </div>
  );
}

function OpenRow({ row, goTo }: { row: OpenPointRow; goTo: (row: OpenPointRow, target: ElementTarget) => void }) {
  const readOnly = useUiStore((state) => Boolean(state.readOnly));
  const { point } = row;
  const first = row.targets[0];
  return (
    <li className="dc-points-row dc-open-points-row" data-kind={point.kind}>
      <div className="dc-points-line">
        <button
          type="button"
          className="dc-open-points-main"
          title={first ? `Go to ${first.label}` : undefined}
          disabled={!first}
          onClick={() => first && goTo(row, first)}
        >
          <OpenPointGlyph kind={point.kind} className="dc-open-points-glyph" />
          <span className="dc-open-points-words">
            <span className="dc-open-points-kind">{OPEN_POINT_LABELS[point.kind]}</span>
            {point.context && <span className="dc-open-points-text">{point.context}</span>}
          </span>
        </button>
        <Button
          variant="quiet"
          className="dc-points-remove dc-open-points-resolve"
          title="Resolve — settled, the marker goes"
          disabled={readOnly}
          onClick={() => useEditorStore.getState().resolveOpenPoint(point.id)}
        >
          Resolve
        </Button>
      </div>
      <TargetLinks row={row} goTo={goTo} />
      <OpenPointReplies point={point} readOnly={readOnly} field="asked" />
    </li>
  );
}

function ResolvedRowItem({ row, goTo }: { row: OpenPointRow; goTo: (row: OpenPointRow, target: ElementTarget) => void }) {
  const readOnly = useUiStore((state) => Boolean(state.readOnly));
  const { point } = row;
  return (
    <li className="dc-points-row dc-open-points-row" data-kind={point.kind} data-done="">
      <div className="dc-points-line">
        <span className="dc-open-points-main" data-static="">
          <span className="dc-open-points-check" aria-hidden="true">
            <Icon name="check" size={11} />
          </span>
          <span className="dc-open-points-words">
            <span className="dc-open-points-kind">{OPEN_POINT_LABELS[point.kind]}</span>
            {point.context && <span className="dc-open-points-text">{point.context}</span>}
            {point.resolution && <span className="dc-open-points-resolution">{point.resolution}</span>}
          </span>
        </span>
        <Button variant="quiet" className="dc-points-remove" title="Reopen" disabled={readOnly} onClick={() => useEditorStore.getState().reopenOpenPoint(point.id)}>
          Reopen
        </Button>
        <Button
          variant="quiet"
          icon="trash"
          className="dc-points-remove"
          aria-label="Delete resolved point"
          title="Delete"
          disabled={readOnly}
          onClick={() => useEditorStore.getState().removeOpenPoint(point.id)}
        />
      </div>
      {row.targets.length > 0 && <TargetLinks row={row} goTo={goTo} />}
      {point.replies && <OpenPointReplies point={point} readOnly field="asked" />}
    </li>
  );
}
