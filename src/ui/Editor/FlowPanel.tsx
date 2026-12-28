import { mayTakeDown } from '../../traffic';
import { listOf, outageNameOf } from '../../traffic/outage';
import { useShallow } from 'zustand/react/shallow';
import { Fragment, useEffect, useId, useRef, useState, type FocusEvent, type FormEvent, type KeyboardEvent, type RefObject } from 'react';
import { useReactFlow, useReactFlowStoreApi } from '@xyflow/react';
import { canCreateInside, hasInside } from '../../depth/tree';
import { categoryOf } from '../../document/connectorSemantics';
import { effectiveConnectorText } from '../../document/edgeSemantics';
import { displayNameFor } from '../../document/factory';
import { latestStep, noticeWithUndo } from '../../commands/undoNotice';
import { flowIsPlayable, stepIsOnlyWords, updateFlowStepCaption, updateFlowStepNote } from '../../document/flow';
import { LIMITS } from '../../document/limits';
import type { DraftDocument, DraftFlow, DraftFlowStep, DraftStepFrame } from '../../document/types';
import { coveredBy, shownRect } from '../../presentation/framing';
import { isEditableTarget, isImeKeyEvent } from '../../lib/isEditableTarget';
import { count } from '../../lib/plural';
import { drawnProposedIn } from '../../presentation/proposedShown';
import { proposedSetOf } from '../../store/proposed';
import { useEditorStore } from '../../store/editorStore';
import { presentable } from '../../presentation/presentable';
import { focusCanvas } from '../../canvas/canvasFocus';
import { edgeIndex, nodeIndex } from '../../store/selectors';
import { useUiStore } from '../../store/uiStore';
import { useWordsInHand } from '../../store/useWordsInHand';
import { Button } from '../common/Button';
import { useFocusStays } from '../common/useFocusStays';
import { Icon } from '../common/Icon';

/**
 * The one surface for flows — a small story navigator, not a management dialog. Every row is a
 * flow; clicking one makes it the *active* flow (`selectedFlowId`: lens, step badges, and what a
 * connector's "Add to …" chip appends to). "Whole diagram" is a real first row, not an absence:
 * choosing it is how you leave a flow's lens (so are Escape on the canvas and the canvas's own
 * `FlowLensIndicator`). Tracing lives once, in the footer. Names are edited in place (double-click, the
 * pencil, or F2), and a brand-new flow opens straight into its name field — naming is part of
 * creating, never a separate errand. Present, rename and delete stay out of the way until a row
 * is hovered or focused; the active row keeps its Present button showing, so the primary action
 * for "the flow I'm working on" is always one click. Expanding a row reveals its ordered steps.
 *
 * A step's caption is written where it is read, in its row. Under the steps sit the three things
 * that are about the flow as a walkthrough rather than about one step: a step that is a view of
 * the diagram, a step that lights what is selected, and whether the picture is built up as it is
 * told. A step's own tools (its note, its view, the shape it goes inside) open under it from More.
 *
 * Semantics: a tree, as the Outline is — each flow is a treeitem that opens onto its steps (a group
 * beside its row, the row's through `aria-owns`), with `aria-expanded`. It used to be a listbox of options, whose children are
 * presentational: the Rename / Present / Delete buttons and the step list inside every row were
 * flattened out of what a screen reader could reach. One row at a time is in the Tab order (roving
 * tabindex); the buttons inside a row stay tabbable, since Present has no key of its own.
 *
 * Keyboard: rows are focusable. Enter/Space selects, F2 renames, Delete/Backspace deletes,
 * ↑/↓ move between rows, →/← open and close one, Escape closes the panel. Handled here in React (not on `window`) and
 * stopped, so `EditorScreen`'s canvas shortcuts never see a key this panel consumed — but
 * unhandled keys fall through exactly as they would from any focused toolbar button.
 */
export function FlowPanel({ onPresent }: { onPresent: (flowId?: string) => void }) {
  const open = useUiStore((state) => state.flowPanelOpen);
  const readOnly = useUiStore((state) => Boolean(state.readOnly));
  const setOpen = useUiStore((state) => state.setFlowPanelOpen);
  const renameRequestId = useUiStore((state) => state.flowRenameRequestId);
  // Only while open: a closed panel has no reason to re-render on every drag frame.
  const document = useEditorStore((state) => (open ? state.document : null));
  const selectedFlowId = useEditorStore((state) => state.selectedFlowId);
  const setSelectedFlowId = useEditorStore((state) => state.setSelectedFlowId);
  const selection = useEditorStore((state) => (open ? state.selection : null));
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [toolsStepId, setToolsStepId] = useState<string | null>(null);
  // The one row in the Tab order: wherever focus last was on a row, else the chosen flow. '' is the
  // "Whole diagram" row.
  const [activeRow, setActiveRow] = useState<string | null>(null);
  const rootRef = useRef<HTMLElement>(null);
  // Whether the name being written was asked for from the canvas or ⌘K, and not from a row here.
  const askedFromOutside = useRef(false);
  const stepsIdBase = useId();
  const viewNow = useViewNow(rootRef);

  // A "new flow" made elsewhere (palette, a connector's chip) asks to be named here. One-shot:
  // consumed and cleared at once, so it can't re-fire on a remount — see `flowRenameRequestId`.
  useEffect(() => {
    if (!renameRequestId) return;
    useUiStore.getState().requestFlowRename(null);
    if (readOnly) return;
    askedFromOutside.current = true;
    // oxlint-disable-next-line react/set-state-in-effect -- one-shot external command, see comment above.
    setRenamingId(renameRequestId);
    setExpandedId(renameRequestId);
  }, [renameRequestId, readOnly]);

  // A keyboard user who opened the panel via the bare `F` shortcut otherwise has no idea how many
  // Tabs away it is — give it real focus the moment it appears. Skipped when this open is for a
  // fresh rename (a flow just created elsewhere): the rename `<input>`'s own `autoFocus` owns that
  // case instead, and stealing focus back to a row here would fight it.
  //
  // Once per open, whatever the reason it was skipped. Keyed on `renamingId` it would run again when
  // a rename ends — including by clicking the canvas — and pull focus onto a flow row, where Delete
  // and Backspace mean "delete this flow" rather than "delete what I just selected".
  const focusedThisOpen = useRef(false);
  useEffect(() => {
    if (!open) {
      focusedThisOpen.current = false;
      return;
    }
    if (focusedThisOpen.current || !rootRef.current) return;
    focusedThisOpen.current = true;
    // `renameRequestId` is a one-shot signal, cleared by the effect above on the render right after
    // this one fires; `renamingId` (the persistent local state it becomes) covers the renders after.
    if (renameRequestId || renamingId) return;
    const rows = Array.from(rootRef.current?.querySelectorAll<HTMLElement>('.dc-flow-row') ?? []);
    // No flows yet: the panel shows its own empty state (prose + a "New flow" button) instead of
    // any `.dc-flow-row` at all — focus that button instead, so opening the panel this way is
    // never a dead end for a keyboard user with nothing to navigate to yet.
    const target = rows.length > 0 ? (rows.find((row) => row.dataset.selected === 'true') ?? rows[0]) : rootRef.current?.querySelector<HTMLElement>('.dc-flow-panel-empty button');
    (target ?? rootRef.current)?.focus();
  }, [open, renameRequestId, renamingId]);

  // The outline of a step's view on the canvas (`uiStore.framePreview`) is that step's, not the
  // pointer's. It goes when there is no longer a row showing that view: the view unpinned, the step
  // or its flow removed (an undo and someone else's edit included), the flow folded away, the panel
  // closed. And it follows the view when that changes under it. A row let go of it only on
  // mouse-leave, by asking whether the frame outlined was still its step's; a row that had just
  // lost its view, or was gone, never answered yes, and the outline stayed on the canvas. One just
  // taken (`flash`) is left to its moment while its view is there.
  //
  // Here and not in each row's own effect clean-up: in development a row that has just mounted is
  // taken down and put back once, which would let go of the outline `Add this view` had just drawn
  // for it.
  useEffect(() => {
    const shown = useUiStore.getState().framePreview;
    if (!shown) return;
    const step = expandedId === shown.flowId ? document?.flows.find((flow) => flow.id === shown.flowId)?.steps.find((candidate) => candidate.id === shown.stepId) : undefined;
    if (!step?.frame) useUiStore.getState().setFramePreview(null);
    else if (!shown.flash && shown.frame !== step.frame) useUiStore.getState().setFramePreview({ ...shown, frame: step.frame });
  }, [document, expandedId]);
  // With the panel itself: presenting and tracing take it off the screen without closing it.
  useEffect(() => () => useUiStore.getState().setFramePreview(null), []);

  if (!open || !document || !selection) return null;

  const nodes = nodeIndex(document.nodes);
  const edges = edgeIndex(document.edges);
  // A rename in progress on a flow that has since gone (undo) simply ends.
  const renaming = !readOnly && renamingId && document.flows.some((flow) => flow.id === renamingId) ? renamingId : null;

  const beginRename = (flowId: string) => {
    if (readOnly) return;
    askedFromOutside.current = false;
    setSelectedFlowId(flowId);
    setExpandedId(flowId);
    setRenamingId(flowId);
  };

  // Deleted from the keyboard, a flow took the focus with its row, and the next key was the canvas's:
  // a second Delete removed the shapes selected there. The row that takes its place has it instead.
  const deleteFlow = (flow: DraftFlow) => {
    const at = rowElements().findIndex((row) => row.dataset.flowId === flow.id);
    deleteFlowWithUndo(flow);
    keepFocus(() => {
      const rows = rowElements();
      return rows[at] ?? rows.at(-1) ?? rootRef.current?.querySelector<HTMLElement>('.dc-flow-panel-empty button') ?? rootRef.current;
    });
  };

  const createNewFlow = () => {
    const id = useEditorStore.getState().createFlow();
    if (!id) return;
    beginRename(id);
  };

  // `EditorScreen`'s one door into a presentation, not a second copy of it: framing, and the
  // camera and selection to come back to, are decided in exactly one place.
  const present = (flow: DraftFlow) => onPresent(flow.id);

  // Closing from inside the panel hands focus back to the toggle that opens it, rather than
  // dropping it to <body> when the panel unmounts.
  // With nothing to present the toggle recedes (inert) as the panel closes, and focus would fall to
  // <body> after all: the canvas takes it then.
  const closePanel = () => {
    const hadFocus = rootRef.current?.contains(window.document.activeElement) ?? false;
    setOpen(false);
    if (!hadFocus) return;
    if (presentable(useEditorStore.getState().document)) window.document.querySelector<HTMLElement>('.dc-flow-toggle')?.focus();
    else focusCanvas();
  };

  const rowElements = () =>
    Array.from(rootRef.current?.querySelectorAll<HTMLElement>('.dc-flow-row') ?? []);

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const target = event.target as HTMLElement;
    if (isEditableTarget(target)) return; // the rename field owns its own keys
    // A menu of a step's own (which flow to tell inside a shape) keeps its keys.
    if (target instanceof HTMLSelectElement) return;
    // A flow's steps sit beside its row, not inside it: a key pressed among them is still that flow's.
    const holder = target.closest<HTMLElement>('.dc-flow-steps-holder');
    const row = target.closest<HTMLElement>('.dc-flow-row') ?? (holder?.previousElementSibling as HTMLElement | null) ?? null;
    const flowId = row?.dataset.flowId || null;
    const flow = flowId ? document.flows.find((f) => f.id === flowId) : undefined;
    const consume = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    switch (event.key) {
      case 'Escape':
        consume();
        closePanel();
        return;
      case 'ArrowDown':
      case 'ArrowUp': {
        // Consumed even with nowhere to go: an arrow that escaped the panel would nudge the canvas
        // selection behind it.
        consume();
        if (!row) return;
        const rows = rowElements();
        const next = rows[rows.indexOf(row) + (event.key === 'ArrowDown' ? 1 : -1)];
        next?.focus();
        return;
      }
      case 'Enter':
      case ' ':
        // Only for the row itself — a focused button inside it activates on its own.
        if (!row || target !== row) return;
        consume();
        setSelectedFlowId(flowId);
        return;
      // The expand chevron is deliberately out of the Tab order, so its row answers for it — the
      // same Right-opens / Left-closes a disclosure tree uses.
      case 'ArrowRight':
      case 'ArrowLeft':
        consume();
        if (!flow || target !== row) return;
        setExpandedId(event.key === 'ArrowRight' ? flow.id : null);
        return;
      // Row keys, for the focused row itself: a step's own "Remove step" button sits inside the row's
      // `<li>`, and Delete there must not take the whole flow with it.
      case 'F2':
        consume();
        if (flow && target === row) beginRename(flow.id);
        return;
      case 'Delete':
      case 'Backspace':
        // Consumed wherever focus is in the panel (like F2), so it never reaches the canvas selection.
        consume();
        if (!readOnly && flow && target === row) deleteFlow(flow);
        return;
      default:
        return;
    }
  };

  const selectedFlow = selectedFlowId ? document.flows.find((flow) => flow.id === selectedFlowId) : undefined;
  // A remembered row that has since gone (deleted, undone) falls back to the chosen flow.
  const tabbable = activeRow !== null && (activeRow === '' || document.flows.some((flow) => flow.id === activeRow)) ? activeRow : (selectedFlowId ?? '');
  const rememberRow = (key: string) => (event: FocusEvent<HTMLElement>) => {
    if (event.target === event.currentTarget) setActiveRow(key);
  };

  return (
    // A named `<section>`, not a `div role="region"`: only a sectioning element keeps the header and
    // footer inside it from becoming banner and contentinfo landmarks of the whole page.
    <section className="dc-flow-panel" aria-label="Flows" tabIndex={-1} ref={rootRef} onKeyDown={onKeyDown}>
      <header className="dc-flow-panel-header">
        <strong>Flows</strong>
        {!readOnly && document.flows.length > 0 && (
          <Button variant="quiet" icon="plus" aria-label="New flow" title="New flow" onClick={createNewFlow} />
        )}
        <Button variant="quiet" icon="close" aria-label="Close" title="Close (Esc)" onClick={closePanel} />
      </header>

      {document.flows.length === 0 ? (
        <div className="dc-flow-panel-empty">
          <p>
            <strong>Tell a story through your diagram.</strong>
          </p>
          <p>
            A flow is an ordered path across connectors you’ve already drawn — a request, a payment, an
            event. Present it and each step lights up while the rest of the canvas quiets down.
          </p>
          {!readOnly && <Button variant="solid" icon="plus" onClick={createNewFlow}>
            New flow
          </Button>}
        </div>
      ) : (
        <ul className="dc-flow-list" role="tree" aria-label="Flows">
          <li
            className="dc-flow-row dc-flow-diagram"
            data-flow-id=""
            data-selected={selectedFlowId === null ? 'true' : undefined}
            aria-current={selectedFlowId === null ? 'true' : undefined}
            role="treeitem"
            aria-level={1}
            aria-selected={selectedFlowId === null}
            aria-label="Whole diagram, everything, nothing dimmed"
            tabIndex={tabbable === '' ? 0 : -1}
            onFocus={rememberRow('')}
          >
            <div className="dc-flow-item-head" onClick={() => setSelectedFlowId(null)}>
              <span className="dc-flow-expand-spacer" aria-hidden="true">
                {selectedFlowId === null && <Icon name="check" size={12} />}
              </span>
              <span className="dc-flow-item-text">
                <button type="button" className="dc-flow-title" tabIndex={-1}>
                  Whole diagram
                </button>{' '}
                <span className="dc-muted dc-flow-item-meta">Everything, nothing dimmed</span>
              </span>
            </div>
          </li>
          {document.flows.map((flow) => {
            const expanded = expandedId === flow.id;
            const selected = selectedFlowId === flow.id;
            const playable = flowIsPlayable(document, flow);
            const steps = flow.steps.length;
            const stepsId = `${stepsIdBase}-${flow.id}`;
            return (
              <Fragment key={flow.id}>
              <li
                className="dc-flow-row dc-flow-item"
                data-flow-id={flow.id}
                data-selected={selected ? 'true' : undefined}
                aria-current={selected ? 'true' : undefined}
                role="treeitem"
                aria-level={1}
                aria-selected={selected}
                aria-expanded={expanded}
                aria-owns={expanded ? stepsId : undefined}
                aria-label={`${flow.title}, ${steps === 0 ? 'no steps' : count(steps, 'step')}`}
                tabIndex={tabbable === flow.id ? 0 : -1}
                onFocus={rememberRow(flow.id)}
              >
                <div className="dc-flow-item-head" onClick={() => setSelectedFlowId(flow.id)}>
                  <button
                    type="button"
                    className="dc-flow-expand"
                    tabIndex={-1}
                    aria-label={expanded ? 'Collapse' : 'Expand'}
                    aria-expanded={expanded}
                    onClick={(event) => {
                      event.stopPropagation();
                      setExpandedId(expanded ? null : flow.id);
                    }}
                  >
                    <Icon name={expanded ? 'down' : 'forward'} size={12} />
                  </button>
                  {/* Name over step count: every row is the same two lines, a long name ends in an
                      ellipsis (the whole of it is the tooltip) rather than making its row taller. */}
                  <span className="dc-flow-item-text">
                    {renaming === flow.id ? (
                      <FlowTitleInput
                        flow={flow}
                        onDone={(title, from) => {
                          if (title !== null) useEditorStore.getState().renameFlow(flow.id, title);
                          setRenamingId(null);
                          // A flow started from a connector goes back to it: on the row, the next
                          // Escape closed this panel and not the connector's options.
                          keepFocus(() => {
                            if (askedFromOutside.current) return from?.isConnected ? from : null;
                            return rowElements().find((row) => row.dataset.flowId === flow.id) ?? null;
                          });
                        }}
                      />
                    ) : (
                      <button
                        type="button"
                        className="dc-flow-title"
                        tabIndex={-1}
                        title={readOnly ? flow.title : `${flow.title} — double-click to rename`}
                        onClick={(event) => {
                          event.stopPropagation();
                          setSelectedFlowId(flow.id);
                        }}
                        onDoubleClick={(event) => {
                          event.stopPropagation();
                          beginRename(flow.id);
                        }}
                      >
                        {flow.title}
                      </button>
                    )}{' '}
                    <span className="dc-muted dc-flow-item-meta dc-flow-step-count">
                      {steps === 0 ? 'no steps' : count(steps, 'step')}
                    </span>
                  </span>
                  <span className="dc-flow-item-actions">
                    <Button
                      variant="quiet"
                      icon="pencil"
                      aria-label={`Rename ${flow.title}`}
                      title="Rename (F2)"
                      disabled={readOnly}
                      onClick={(event) => {
                        event.stopPropagation();
                        beginRename(flow.id);
                      }}
                    />
                    <Button
                      variant="quiet"
                      icon="play"
                      className="dc-flow-present"
                      aria-label={`Present ${flow.title}`}
                      title={playable ? `Present ${flow.title}` : 'Add a step first'}
                      disabled={!playable}
                      onClick={(event) => {
                        event.stopPropagation();
                        present(flow);
                      }}
                    />
                    <Button
                      variant="quiet"
                      icon="trash"
                      aria-label={`Delete ${flow.title}`}
                      title="Delete"
                      disabled={readOnly}
                      onClick={(event) => {
                        event.stopPropagation();
                        deleteFlow(flow);
                      }}
                    />
                  </span>
                </div>
              </li>

                {/*
                  Beside the flow's row, not inside it, and the row's by `aria-owns`: a row that held
                  its steps had their text inside it, and its own name ("Checkout, 3 steps") left
                  most of that out. The name a row is given has to contain the words on it.
                */}
                {expanded && (
                  <li className="dc-flow-steps-holder" role="none" data-selected={selected ? 'true' : undefined}>
                  <ol className="dc-flow-steps" role="group" id={stepsId}>
                    {flow.steps.map((step, index) => (
                      <StepRow
                        key={step.id}
                        flow={flow}
                        step={step}
                        readOnly={readOnly}
                        index={index}
                        nodes={nodes}
                        edges={edges}
                        toolsOpen={toolsStepId === step.id}
                        onToggleTools={() => setToolsStepId(toolsStepId === step.id ? null : step.id)}
                        canAddSelection={selection.nodes.length > 0 || selection.edges.length > 0}
                        viewNow={viewNow}
                        addSelection={() => {
                          // One undo step for the whole selection, not one per element.
                          const state = useEditorStore.getState();
                          state.beginInteraction('Add to step');
                          try {
                            for (const nodeId of selection.nodes) state.addFlowStepExtraNode(flow.id, step.id, nodeId);
                            for (const edgeId of selection.edges) state.addFlowStepExtraEdge(flow.id, step.id, edgeId);
                          } finally {
                            state.endInteraction();
                          }
                        }}
                      />
                    ))}
                    {flow.steps.length === 0 && (
                      <li className="dc-flow-steps-empty" role="treeitem" aria-level={2}>
                        No steps yet — select a connector on the canvas, then click{' '}
                        <strong>Add to {flow.title}</strong> in its popover.
                      </li>
                    )}
                    {/* A row of the flow's own group, like its steps: a tree owns only treeitems and groups of
                        them, and these controls sat under the tree as bare buttons, which is not a tree
                        any more to whoever reads it by role. Named by the words on it, as every row here
                        is: a name of its own would leave out what it shows. */}
                  {/* About the flow as a walkthrough, not about one step: steps that have no
                      connector of their own, and how the picture arrives. Where "+ Selection" sits
                      for a step, in the same quiet row. */}
                  {!readOnly && (
                    <li className="dc-flow-tools-row" role="none">
                    <div className="dc-flow-step-tools dc-flow-tools" role="treeitem" aria-level={2}>
                      <Button
                        variant="quiet"
                        title="Add a step that shows what is on screen now, with nothing singled out"
                        disabled={flow.steps.length >= LIMITS.maxStepsPerFlow}
                        onClick={() => {
                          const frame = viewNow();
                          if (!frame) return;
                          useEditorStore.getState().addFlowSceneStep(flow.id, { frame });
                          // The step it became: the last one, when there is a new one.
                          const added = useEditorStore.getState().document.flows.find((f) => f.id === flow.id)?.steps.at(-1);
                          if (!added || flow.steps.some((step) => step.id === added.id)) return;
                          // Shown what it took: the part of the canvas the panel leaves, outlined for a moment.
                          flashFrame(frame, flow, added.id);
                        }}
                      >
                        Add this view
                      </Button>
                      <Button
                        variant="quiet"
                        title={
                          selection.nodes.length > 0 || selection.edges.length > 0
                            ? 'Add a step that lights what is selected'
                            : 'Select shapes or connectors on the canvas first, then add them as a step'
                        }
                        disabled={(selection.nodes.length === 0 && selection.edges.length === 0) || flow.steps.length >= LIMITS.maxStepsPerFlow}
                        onClick={() => useEditorStore.getState().addFlowSceneStep(flow.id, { extraNodeIds: selection.nodes, extraEdgeIds: selection.edges })}
                      >
                        Add selection
                      </Button>
                      <Button
                        variant="quiet"
                        icon={flow.buildUp ? 'check' : undefined}
                        active={flow.buildUp === true}
                        title="While presenting, each step’s shapes and connectors appear when the telling reaches them"
                        onClick={() => useEditorStore.getState().setFlowBuildUp(flow.id, flow.buildUp !== true)}
                      >
                        Build up
                      </Button>
                    </div>
                    </li>
                  )}
                  </ol>
                  </li>
                )}
              </Fragment>
            );
          })}
        </ul>
      )}

      {/* Tracing, in one place: clicking connectors in order, either into a new flow or onto the
          end of the chosen one. It used to sit under every row and beside the title, so the list
          read as a column of the same link. */}
      {!readOnly && (
        <footer className="dc-flow-panel-footer">
          <Button variant="quiet" icon="flow" onClick={() => useEditorStore.getState().beginFlowTrace()}>
            Trace a flow
          </Button>
          {selectedFlow && (
            <Button
              variant="quiet"
              icon="plus"
              aria-label={`Trace more steps: ${selectedFlow.title}`}
              title={`Click more connectors to add to ${selectedFlow.title}`}
              onClick={() => useEditorStore.getState().beginFlowTrace(selectedFlow.id)}
            >
              Trace more steps
            </Button>
          )}
        </footer>
      )}
    </section>
  );
}

/**
 * The in-place name field. Enter or leaving the field commits; Escape keeps the old name. The
 * cancel is tracked in a ref rather than state because `blur()` fires synchronously from the
 * Escape handler, before any re-render could carry a flag across.
 */
/**
 * Deleting a flow takes every step with it in one click, so the toast that confirms it offers the
 * way back right there — not only through ⌘Z, which nothing on screen suggests. The Undo only
 * reverts that delete while it's still the latest change; after anything else it does nothing.
 */
function deleteFlowWithUndo(flow: DraftFlow) {
  const before = latestStep();
  useEditorStore.getState().deleteFlow(flow.id);
  const step = latestStep();
  // Nothing was recorded (the flow was already gone): nothing to confirm or undo.
  if (step && step !== before) noticeWithUndo(`Deleted the “${flow.title}” flow.`, step);
}

/**
 * Gives the focus to `next` once what had it has gone from the page, so a key pressed next is still
 * this panel's and never the canvas's. Only then: a field left by a click elsewhere leaves the focus
 * where it went.
 */
function keepFocus(next: () => HTMLElement | null) {
  requestAnimationFrame(() => {
    if (!document.activeElement || document.activeElement === document.body) next()?.focus({ preventScroll: true });
  });
}

function FlowTitleInput({ flow, onDone }: { flow: DraftFlow; onDone: (title: string | null, from: HTMLElement | null) => void }) {
  const cancelled = useRef(false);
  const from = useRef<HTMLElement | null>(null);
  return (
    <input
      autoFocus
      className="dc-flow-title-input"
      aria-label="Flow name"
      defaultValue={flow.title}
      spellCheck={false}
      onFocus={(event) => {
        from.current ??= event.relatedTarget instanceof HTMLElement ? event.relatedTarget : null;
        event.currentTarget.select();
      }}
      onBlur={(event) => onDone(cancelled.current ? null : event.currentTarget.value, from.current)}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (isImeKeyEvent(event)) return;
        if (event.key === 'Enter') event.currentTarget.blur();
        if (event.key === 'Escape') {
          cancelled.current = true;
          event.currentTarget.blur();
        }
      }}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
    />
  );
}

/** How long a frame just taken shows itself on the canvas (`.dc-frame-preview[data-flash]`). */
const FRAME_FLASH_MS = 900;

/**
 * Outlines `frame`, the view of the step `stepId`, on the canvas for a moment, then lets go of it
 * unless something else took its place.
 */
function flashFrame(frame: DraftStepFrame, flow: DraftFlow, stepId: string): void {
  const preview = { flowId: flow.id, stepId, frame, flash: true, ...(flow.accent ? { accent: flow.accent } : {}) };
  useUiStore.getState().setFramePreview(preview);
  window.setTimeout(() => {
    if (useUiStore.getState().framePreview === preview) useUiStore.getState().setFramePreview(null);
  }, FRAME_FLASH_MS);
}

/**
 * What is on screen now, as a step's frame: the part of the room the canvas shows, less what this
 * panel lies over. Read when asked, from the canvas itself: the store's live viewport follows only
 * the person's own pans, so after Fit, a zoom shortcut or a jump it would frame somewhere else.
 */
function useViewNow(panel: RefObject<HTMLElement | null>): () => DraftStepFrame | null {
  const { getViewport } = useReactFlow();
  const store = useReactFlowStoreApi().optionsStore;
  return () => {
    const pane = store.getState().domNode?.getBoundingClientRect();
    if (!pane || pane.width <= 0 || pane.height <= 0) return null;
    const cover = panel.current?.getBoundingClientRect() ?? null;
    const view = { x: pane.left, y: pane.top, width: pane.width, height: pane.height };
    const insets = coveredBy(view, cover ? { x: cover.left, y: cover.top, width: cover.width, height: cover.height } : null);
    const rect = shownRect(getViewport(), view, insets);
    // Whole numbers: a frame is a picture of the room, not a measurement of this window.
    return { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) };
  };
}

/**
 * A field written in place, in a step's row: its caption (one line) or its note (several). Enter
 * commits a caption and ⌘Enter a note, leaving the field commits either, Escape keeps what was
 * there. The cancel is a ref for the reason `FlowTitleInput`'s is: `blur()` fires synchronously
 * from the Escape handler, before a render could carry a flag across.
 *
 * Only what was changed is written. A field left holding what it opened with (looked at, or typed
 * in and put back) used to commit that on blur, over whatever someone else in a shared session
 * had written in the step meanwhile.
 */
function StepField({
  kind,
  label,
  value,
  placeholder,
  put,
  onDone,
}: {
  kind: 'caption' | 'note';
  label: string;
  value: string;
  placeholder: string;
  /** What leaving the field with these words would do, for them to be saved while they are typed. */
  put: (room: DraftDocument, value: string) => DraftDocument;
  onDone: (value: string | null) => void;
}) {
  const cancelled = useRef(false);
  const words = useWordsInHand();
  // What the field opened with: `value` goes on following the step while the field is open.
  const [opened] = useState(value);
  const shared = {
    autoFocus: true,
    'aria-label': label,
    defaultValue: opened,
    placeholder,
    onInput: (event: FormEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      const typed = event.currentTarget.value;
      words((room) => put(room, typed));
    },
    onBlur: (event: FocusEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      onDone(cancelled.current || event.currentTarget.value === opened ? null : event.currentTarget.value),
    onKeyDown: (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      event.stopPropagation();
      if (isImeKeyEvent(event)) return;
      if (event.key === 'Enter' && (kind === 'caption' || event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        event.currentTarget.blur();
      }
      if (event.key === 'Escape') {
        cancelled.current = true;
        event.currentTarget.blur();
      }
    },
    onClick: (event: { stopPropagation: () => void }) => event.stopPropagation(),
  };
  return kind === 'caption' ? (
    <input {...shared} className="dc-flow-step-input" maxLength={LIMITS.maxLabelLength} onFocus={(event) => event.currentTarget.select()} />
  ) : (
    <textarea {...shared} className="dc-flow-step-input dc-flow-step-note-input" rows={3} maxLength={LIMITS.maxStepNoteLength} />
  );
}

function StepRow({
  flow,
  step,
  index,
  nodes,
  edges,
  toolsOpen,
  onToggleTools,
  canAddSelection,
  addSelection,
  viewNow,
  readOnly,
}: {
  flow: DraftFlow;
  step: DraftFlowStep;
  index: number;
  nodes: ReturnType<typeof nodeIndex>;
  edges: ReturnType<typeof edgeIndex>;
  toolsOpen: boolean;
  onToggleTools: () => void;
  canAddSelection: boolean;
  addSelection: () => void;
  viewNow: () => DraftStepFrame | null;
  readOnly: boolean;
}) {
  const [editing, setEditing] = useState<'caption' | 'note' | null>(null);
  const [noteShown, setNoteShown] = useState(false);
  const captionRef = useRef<HTMLButtonElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const noteRef = useRef<HTMLButtonElement>(null);
  const { ref: chipsRef, onClickCapture: chipsClick } = useFocusStays<HTMLDivElement>(rowRef);
  const { ref: toolsRef, onClickCapture: toolsClick } = useFocusStays<HTMLDivElement>(rowRef);
  // Only in a view with something drawn as proposed: a plain flow's steps offer nothing new.
  const proposedHere = useEditorStore((state) => {
    const drawn = drawnProposedIn(state.document.nodes, state.document.edges, proposedSetOf(state));
    return drawn.nodes.size + drawn.edges.size > 0;
  });
  // A step about a connector that is itself drawn as proposed cannot show the design as it is:
  // what it is about would not be in that picture.
  const ownProposed = useEditorStore((state) => step.edgeId !== undefined && proposedSetOf(state).edges.has(step.edgeId));
  const flowId = flow.id;
  const stepId = step.id;
  const edge = step.edgeId ? edges.get(step.edgeId) : undefined;
  if (step.edgeId && !edge) return null; // dangling — pruned on next edit, not shown meanwhile
  const source = edge ? nodes.get(edge.source) : undefined;
  const target = edge ? nodes.get(edge.target) : undefined;
  const extraNodes = (step.extraNodeIds ?? [])
    .map((id) => nodes.get(id))
    .filter((n): n is NonNullable<typeof n> => Boolean(n));
  const extraEdges = (step.extraEdgeIds ?? [])
    .map((id) => edges.get(id))
    .filter((e): e is NonNullable<typeof e> => Boolean(e));
  // What the step takes down while it is told, of what is still drawn here.
  const down = (step.down ?? []).map((id) => nodes.get(id)).filter((n): n is NonNullable<typeof n> => Boolean(n));
  // The shape this step goes inside, and the flows of that shape's own room it could tell there.
  const entered = step.enter ? nodes.get(step.enter.nodeId) : undefined;
  const innerFlows = entered?.inside?.flows ?? [];
  // The flow the step names is not in that room: when presented, the room is shown instead.
  const goneFlowId = entered !== undefined && step.enter?.flowId !== undefined && !innerFlows.some((inner) => inner.id === step.enter?.flowId) ? step.enter.flowId : undefined;
  const flowGone = goneFlowId !== undefined;
  // Nothing is drawn inside it yet: when presented, the step is told as any other, with nowhere to
  // go (`commands/presentation.ts`). A walkthrough may be written before the inside is drawn, so
  // the step keeps what it was asked for and says what will happen as things stand.
  const emptyInside = entered !== undefined && !hasInside(entered);
  // "Go inside here" is about one shape: the only one the step lights, when it can hold an inside.
  const lit = [...new Set([...(edge ? [edge.source, edge.target] : []), ...extraNodes.map((node) => node.id)])];
  const only = !edge && lit.length === 1 ? nodes.get(lit[0]!) : undefined;
  const canGoInside = !entered && only !== undefined && (hasInside(only) || canCreateInside(only));
  const pinned = step.frame !== undefined || step.viewport !== undefined;
  // The connector's own words: what the canvas says where the step has no caption of its own. Reading
  // `edge.label` alone left every step of a flow built from plain connectors with a blank line here
  // while the canvas said "writes to".
  const connectorWords = edge
    ? effectiveConnectorText(edge, {
        source: source ? categoryOf(source) : undefined,
        target: target ? categoryOf(target) : undefined,
      })
    : undefined;
  const caption = step.caption?.trim() || undefined;
  const detail = caption || connectorWords || undefined;
  /** The words on the step's row, which its name repeats. */
  const shown = edge
    ? `${source ? displayNameFor(source) : 'Untitled'} → ${target ? displayNameFor(target) : 'Untitled'}`
    : extraNodes.length > 0
      ? extraNodes.map((n) => displayNameFor(n)).join(', ')
      : entered
        ? displayNameFor(entered)
        : pinned
          ? 'This view'
          : down.length > 0
            ? down.map((n) => displayNameFor(n)).join(', ')
            : stepIsOnlyWords(step)
              ? 'The whole view'
              : 'Empty step';
  // A scene that is only its view keeps it: taking it away would leave a step that shows nothing.
  const viewIsAll = !edge && extraNodes.length === 0 && extraEdges.length === 0 && !entered;
  const hasExtras = extraNodes.length > 0 || extraEdges.length > 0 || (pinned && !viewIsAll) || entered !== undefined || step.show !== undefined || down.length > 0;
  const store = () => useEditorStore.getState();
  // The part of the canvas this step shows, outlined there while its row is being looked at.
  const showFrame = () => {
    if (step.frame) useUiStore.getState().setFramePreview({ flowId, stepId, frame: step.frame, ...(flow.accent ? { accent: flow.accent } : {}) });
  };
  const hideFrame = () => {
    // Its own, and not one just taken, which has its moment whether or not the pointer stays.
    const shown = useUiStore.getState().framePreview;
    if (shown && shown.flowId === flowId && shown.stepId === stepId && !shown.flash) useUiStore.getState().setFramePreview(null);
  };
  // One chip, not two: a step that goes inside the only shape it lights says so once.
  const chipNodes = entered && !edge && extraNodes.length === 1 && extraNodes[0]!.id === entered.id ? [] : extraNodes;
  const editCaption = () => {
    if (!readOnly) setEditing('caption');
  };

  return (
    // The step is its row alone, not the chips and tools under it: a step's name ("Step 1: Shopper →
    // Orders API, places order") says the words on its row, in their order, and nothing else is in it.
    <li
      className="dc-flow-step-row-group"
      role="none"
      onMouseEnter={showFrame}
      onMouseLeave={hideFrame}
      onFocus={showFrame}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) hideFrame();
      }}
    >
      <div
        ref={rowRef}
        className="dc-flow-step-row"
        role="treeitem"
        aria-level={2}
        aria-label={`Step ${index + 1}: ${shown}${detail ? `, ${detail}` : ''}`}
        tabIndex={-1}
        onKeyDown={(event) => {
          // Enter on the row itself writes its caption; a focused button inside it activates on its own.
          if (event.key !== 'Enter' || event.target !== event.currentTarget) return;
          event.preventDefault();
          event.stopPropagation();
          editCaption();
        }}
      >
        <span className="dc-flow-step-index">{index + 1}</span>{' '}
        <span className="dc-flow-step-words">
          <button
            type="button"
            className="dc-flow-step-label"
            title={
              edge
                ? `${source ? displayNameFor(source) : 'Untitled'} → ${target ? displayNameFor(target) : 'Untitled'}${detail ? ` · ${detail}` : ''} — select this connector`
                : detail
            }
            onClick={() => (edge ? store().setSelection({ nodes: [], edges: [edge.id] }) : undefined)}
          >
            {edge ? (
              <>
                {source ? displayNameFor(source) : 'Untitled'}
                {' '}
                <span className="dc-flow-step-arrow">→</span>
                {' '}
                {target ? displayNameFor(target) : 'Untitled'}
              </>
            ) : (
              shown
            )}
          </button>
          {editing === 'caption' ? (
            <StepField
              kind="caption"
              label={`Caption for step ${index + 1}`}
              value={caption ?? ''}
              placeholder={connectorWords ?? 'What this step says'}
              put={(room, value) => updateFlowStepCaption(room, flow.id, step.id, value)}
              onDone={(value) => {
                if (value !== null) store().updateFlowStepCaption(flow.id, step.id, value);
                setEditing(null);
                // The caption is drawn again in the field's place only after this.
                keepFocus(() => captionRef.current ?? rowRef.current);
              }}
            />
          ) : (
            (detail || !readOnly) && (
              <>
                {' '}
                {/* The caption is written where it is read. With none (and no words from the
                    connector to stand in), the invitation shows only while the row is being looked at. */}
                <button
                  ref={captionRef}
                  type="button"
                  className="dc-flow-step-caption"
                  data-empty={detail ? undefined : 'true'}
                  // Named by its words when it has some: what the row says is what it is called.
                  aria-label={detail ? undefined : `Add a caption to step ${index + 1}`}
                  title={readOnly ? detail : caption ? 'Edit caption' : 'Add a caption'}
                  disabled={readOnly}
                  onClick={editCaption}
                >
                  {detail ?? 'Add a caption'}
                </button>
              </>
            )
          )}
        </span>
        {step.note && (
          // A quiet mark, not the words, so the row stays one line. The words are not kept from
          // anyone: a note is in the diagram, and whoever has the file or a link to it can read it.
          // Its tooltip for a pointer, which is also what a screen reader is told about the mark;
          // and in a Tab's reach, showing the words under the row while it has focus, for a keyboard
          // or a finger, which never open a tooltip. Read-only included, where More (the way to the
          // note's field) is off.
          <span
            className="dc-flow-step-note-mark"
            role="img"
            tabIndex={0}
            aria-label="Has a note"
            title={`Note: ${step.note}`}
            onFocus={() => setNoteShown(true)}
            onBlur={() => setNoteShown(false)}
          >
            <Icon name="quote" size={11} />
          </span>
        )}
        <span className="dc-flow-step-actions">
          {/* Steps run down the list, so up and down — and each label names its step, since every row
              repeats the same buttons. */}
          <Button
            icon="up"
            variant="quiet"
            aria-label={`Move step ${index + 1} earlier`}
            title="Move earlier"
            disabled={readOnly || index === 0}
            onClick={() => store().moveFlowStep(flow.id, step.id, -1)}
          />
          <Button
            icon="down"
            variant="quiet"
            aria-label={`Move step ${index + 1} later`}
            title="Move later"
            disabled={readOnly || index === flow.steps.length - 1}
            onClick={() => store().moveFlowStep(flow.id, step.id, 1)}
          />
          <Button
            icon="more"
            variant="quiet"
            active={toolsOpen}
            aria-expanded={toolsOpen}
            aria-label={`More for step ${index + 1}`}
            title="A note, more to light, this step’s view, or going inside a shape"
            disabled={readOnly}
            onClick={onToggleTools}
          />
          <Button
            icon="close"
            variant="quiet"
            aria-label={`Remove step ${index + 1}`}
            title="Remove step"
            disabled={readOnly}
            onClick={() => {
              // The step goes with its button: the keyboard goes on to the step after it, or the one before.
              const group = rowRef.current?.closest('li');
              const next = (group?.nextElementSibling ?? group?.previousElementSibling)?.querySelector<HTMLElement>('.dc-flow-step-row, button');
              store().removeFlowStep(flow.id, step.id);
              requestAnimationFrame(() => {
                if (next?.isConnected && document.activeElement === document.body) next.focus({ preventScroll: true });
              });
            }}
          />
        </span>
      </div>

      {/* The note's words, while its mark has focus. */}
      {/* What sits under a step's row is in the tree as rows of that step, a level in, as the
          flow's own tools row is one of the flow's: a tree owns only items and groups of them, and
          a group's contents are its items too, so bare buttons there were no tree to whoever reads
          it by role. The step's own item stays its line alone. Named by the words on them. */}
      {step.note && noteShown && (
        <p className="dc-flow-step-note-words" role="treeitem" aria-level={3}>
          {step.note}
        </p>
      )}

      {hasExtras && (
        <div ref={chipsRef} className="dc-flow-step-extras" role="treeitem" aria-level={3} onClickCapture={chipsClick}>
          {chipNodes.map((node) => (
            <span key={node.id} className="dc-flow-step-chip">
              <span className="dc-flow-step-chip-label" title={displayNameFor(node)}>
                {displayNameFor(node)}
              </span>
              <Button
                icon="close"
                variant="quiet"
                aria-label={`Remove ${displayNameFor(node)} from step`}
                disabled={readOnly}
                onClick={() => store().removeFlowStepExtraNode(flow.id, step.id, node.id)}
              />
            </span>
          ))}
          {extraEdges.map((extraEdge) => {
            const extraSource = nodes.get(extraEdge.source);
            const extraTarget = nodes.get(extraEdge.target);
            return (
              <span key={extraEdge.id} className="dc-flow-step-chip">
                <span className="dc-flow-step-chip-label">
                  {extraSource ? displayNameFor(extraSource) : 'Untitled'} →{' '}
                  {extraTarget ? displayNameFor(extraTarget) : 'Untitled'}
                </span>
                <Button
                  icon="close"
                  variant="quiet"
                  aria-label="Remove connector from step"
                  disabled={readOnly}
                  onClick={() => store().removeFlowStepExtraEdge(flow.id, step.id, extraEdge.id)}
                />
              </span>
            );
          })}
          {pinned && !viewIsAll && (
            <span className="dc-flow-step-chip">
              <span className="dc-flow-step-chip-label">Pinned view</span>
              <Button
                icon="close"
                variant="quiet"
                aria-label="Clear this step’s pinned view"
                disabled={readOnly}
                onClick={() => store().setFlowStepFrame(flow.id, step.id, null)}
              />
            </span>
          )}
          {down.length > 0 && (
            <span className="dc-flow-step-chip" data-down="true">
              <span className="dc-flow-step-chip-label">If {listOf(down.map((node) => outageNameOf(node)), 2)} {down.length === 1 ? 'is' : 'are'} down</span>
              <Button
                icon="close"
                variant="quiet"
                aria-label="Take nothing down at this step"
                title="Take nothing down"
                disabled={readOnly}
                onClick={() => store().setFlowStepDown(flow.id, step.id, undefined)}
              />
            </span>
          )}
          {step.show && (
            <span className="dc-flow-step-chip" data-show={step.show}>
              <span className="dc-flow-step-chip-label">{step.show === 'existing' ? 'Shows the design as it is' : 'Shows the design as proposed'}</span>
              <Button
                icon="close"
                variant="quiet"
                aria-label="Show everything at this step"
                title="Show everything"
                disabled={readOnly}
                onClick={() => store().setFlowStepShow(flow.id, step.id, undefined)}
              />
            </span>
          )}
          {entered && (
            <span className="dc-flow-step-chip" data-warn={emptyInside || flowGone ? 'true' : undefined}>
              <span className="dc-flow-step-chip-label">
                {emptyInside
                  ? `Would go inside ${displayNameFor(entered)}: nothing is drawn there yet`
                  : flowGone
                    ? `Goes inside ${displayNameFor(entered)}. The flow it plays is no longer there: it shows the whole view`
                    : `Goes inside ${displayNameFor(entered)}`}
              </span>
              <Button
                icon="close"
                variant="quiet"
                aria-label={`Stay outside ${displayNameFor(entered)}`}
                title="Stay outside"
                disabled={readOnly}
                onClick={() => store().setFlowStepEnter(flow.id, step.id, null)}
              />
            </span>
          )}
        </div>
      )}

      {!readOnly && editing === 'note' && (
        <div className="dc-flow-step-note" role="treeitem" aria-level={3}>
          <StepField
            kind="note"
            label={`Note for step ${index + 1}`}
            value={step.note ?? ''}
            placeholder="What you want to remember to say here. It is saved with the diagram, so anyone who opens it can read it."
            put={(room, value) => updateFlowStepNote(room, flow.id, step.id, value)}
            onDone={(value) => {
              if (value !== null) store().updateFlowStepNote(flow.id, step.id, value);
              setEditing(null);
              // Back to what opened it, as the caption's field goes back to the caption; left by a
              // click elsewhere, the focus stays where it went.
              keepFocus(() => noteRef.current ?? rowRef.current);
            }}
          />
        </div>
      )}

      {!readOnly && toolsOpen && (
        <div ref={toolsRef} className="dc-flow-step-tools" role="treeitem" aria-level={3} onClickCapture={toolsClick}>
          {/* No aria-label: the visible words are the name, so speech control users can say them. */}
          <Button ref={noteRef} variant="quiet" title="What you want to remember to say at this step" onClick={() => setEditing('note')}>
            Note…
          </Button>
          <Button
            variant="quiet"
            title={canAddSelection ? 'Spotlight whatever is selected on the canvas during this step' : 'Select shapes or connectors on the canvas first, then add them to this step'}
            disabled={!canAddSelection}
            onClick={addSelection}
          >
            + Selection
          </Button>
          <Button
            variant="quiet"
            title="Present this step showing what is on screen now, fitted to whatever window it is presented in"
            onClick={() => {
              const frame = viewNow();
              if (!frame) return;
              store().setFlowStepFrame(flow.id, step.id, frame);
              flashFrame(frame, flow, step.id);
            }}
          >
            {pinned ? 'Update pinned view' : 'Pin this view'}
          </Button>
          {/* An outage at this step: offered only while something that can be taken down is selected. */}
          <StepDownTool flowId={flow.id} stepId={step.id} />
          {/* What of a proposed change this step shows: the two it does not show now, and back to everything. */}
          {(proposedHere || step.show) && (
            <>
              {step.show !== 'existing' && !ownProposed && (
                <Button variant="quiet" title="Present this step without what is drawn as proposed" disabled={readOnly} onClick={() => store().setFlowStepShow(flow.id, step.id, 'existing')}>
                  Show as it is
                </Button>
              )}
              {step.show !== 'proposed' && (
                <Button variant="quiet" title="Present this step with what is drawn as proposed, as it is drawn" disabled={readOnly} onClick={() => store().setFlowStepShow(flow.id, step.id, 'proposed')}>
                  Show as proposed
                </Button>
              )}
              {step.show && (
                <Button variant="quiet" title="Present this step with everything as it is drawn" disabled={readOnly} onClick={() => store().setFlowStepShow(flow.id, step.id, undefined)}>
                  Show everything
                </Button>
              )}
            </>
          )}
          {canGoInside && only && (
            <Button
              variant="quiet"
              title={
                hasInside(only)
                  ? `Stepping on from here goes inside ${displayNameFor(only)}, and comes back out to the next step`
                  : `Once something is drawn inside ${displayNameFor(only)}, stepping on from here goes inside it and comes back out to the next step`
              }
              onClick={() => store().setFlowStepEnter(flow.id, step.id, { nodeId: only.id })}
            >
              Go inside here
            </Button>
          )}
          {entered && (
            <>
              <Button variant="quiet" title={`Present this step without going inside ${displayNameFor(entered)}`} onClick={() => store().setFlowStepEnter(flow.id, step.id, null)}>
                Stay outside
              </Button>
              {/* Which of the room's flows to tell in there; the whole view unless one is chosen. */}
              {(innerFlows.length > 0 || flowGone) && (
                <select
                  className="dc-flow-step-select"
                  aria-label={`What to show inside ${displayNameFor(entered)}`}
                  value={step.enter?.flowId ?? ''}
                  onChange={(event) => store().setFlowStepEnter(flow.id, step.id, { nodeId: entered.id, ...(event.target.value ? { flowId: event.target.value } : {}) })}
                >
                  {/* A flow that has gone is still what the step names, so it is what the menu
                      shows: its own entry, the current one, never one to pick. Shown as "Show the
                      whole view" instead, choosing that changed nothing and the step kept the
                      flow that is not there. */}
                  {goneFlowId !== undefined && (
                    <option value={goneFlowId} disabled>
                      A flow that is no longer there
                    </option>
                  )}
                  <option value="">Show the whole view</option>
                  {innerFlows.map((inner) => (
                    <option key={inner.id} value={inner.id}>
                      Play “{inner.title}”
                    </option>
                  ))}
                </select>
              )}
            </>
          )}
        </div>
      )}
    </li>
  );
}

/**
 * "Selection down here": makes a step an outage, with what is selected on the canvas down while it
 * is told. Shown only while the selection holds something an outage can be read from (a shape that
 * runs, a Boundary), so a flow about anything else never sees it. Mounted with a step's tools, so
 * nothing reads the selection for the steps nobody has open.
 */
function StepDownTool({ flowId, stepId }: { flowId: string; stepId: string }) {
  const ids = useEditorStore(useShallow((state) => state.selection.nodes.filter((id) => mayTakeDown(state.document.nodes, id))));
  if (ids.length === 0) return null;
  return (
    <Button
      variant="quiet"
      title="Present this step as an outage: what is selected on the canvas is down while it is told, and the step shows what the drawing says follows"
      onClick={() => useEditorStore.getState().setFlowStepDown(flowId, stepId, ids)}
    >
      Selection down here
    </Button>
  );
}
