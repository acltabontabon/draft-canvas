import { useEffect, useState } from 'react';
import { continuationSets, materialize, previewSignature, type MaterializedContinuation } from '../continuation';
import { lensFlow, spareRoom, useEditorStore, viewLevel } from '../store/editorStore';
import { useUiStore } from '../store/uiStore';

/**
 * How long a selection holds still before the quiet suggestion appears for it. Arrowing or clicking
 * through shapes would otherwise flash a ghost on every one it passes; a person who stops on one has
 * time to look, and one who is only passing through never sees it. Asking (`]`), a ghost that is
 * already showing and an edit that updates it are not waiting on anything and stay immediate.
 */
export const CONTINUATION_DWELL_MS = 250;

/**
 * Keeps `uiStore.continuation` in step with the quiet trigger — a single selected node and
 * nothing else going on. Evaluates only when something that could change the answer changes
 * (the room's nodes or connectors, its level, the selected node, a dismissal, a cycle, the gates
 * below); never on pointer movement.
 *
 * What shows is, in order: the alternative the user cycled to (or asked for with `]`) while the
 * anchor's neighborhood is still the one it was chosen in; otherwise the best placeable
 * high-confidence candidate; otherwise nothing. Alternatives are only the candidates that can actually be placed —
 * one with no clear spot would show nothing when cycled to — so each is materialized to find out,
 * and the showing one reuses its result. The rest are ids the pill counts and `]` steps through.
 *
 * Every subscription is a primitive (or a store-owned object replaced only on change) so this
 * re-runs, and re-renders its host, only when one of them actually flips — the house rule from
 * `DraftNodeView.tsx`. `setContinuation` keeps the previous offer object when the answer is the
 * same, so a ghost's identity survives unrelated edits elsewhere.
 *
 * A drag or resize only hides the offer: the user's cycled choice is kept, and is dropped anyway
 * if the gesture really changed the anchor's neighborhood. The quiet suggestion for a newly selected
 * shape waits `CONTINUATION_DWELL_MS` for the selection to settle; see there for what does not.
 *
 * Offers made by the explicit trigger — a connector dropped on empty canvas — belong to the
 * Quick Connect menu while it is open; this hook leaves those alone.
 */
export function useContinuation(interactive: boolean): void {
  // What an offer is computed from — the room's shapes and connectors, and the level it shows — not
  // the document's revision: every write bumps that (an open point's text per keystroke, metadata,
  // settings), and each one re-ran every rule and placement for an answer that couldn't change.
  const nodes = useEditorStore((state) => state.document.nodes);
  const edges = useEditorStore((state) => state.document.edges);
  const level = useEditorStore(viewLevel);
  const anchorId = useEditorStore((state) =>
    state.selection.nodes.length === 1 && state.selection.edges.length === 0 ? state.selection.nodes[0]! : null,
  );
  const focusActive = useEditorStore((state) => state.focus.active);
  const playbackActive = useEditorStore((state) => state.flowPlayback.active);
  const lensActive = useEditorStore((state) => lensFlow(state) !== undefined);
  // An outage walk, like Focus and the flow lens, is a view the person asked for; a ghost drew over its notes.
  const outageActive = useEditorStore((state) => state.outage.active);
  const enabled = useUiStore((state) => state.continuationsEnabled);
  const dismissals = useUiStore((state) => state.continuationDismissals);
  const cycle = useUiStore((state) => state.continuationCycle);
  const recent = useUiStore((state) => state.continuationRecent);
  const interactionActive = useUiStore((state) => state.interactionActive);
  const quickConnectOpen = useUiStore((state) => state.quickConnect !== null || state.destinationMenu !== null);
  // The Pencil hides the ghost (`canvas.css`), and an offer nobody can see must not take Tab or `]`.
  const pencilActive = useUiStore((state) => state.pencil !== null);

  // Whether the selection has stayed on this anchor for `CONTINUATION_DWELL_MS`. Reset in the render
  // that first sees a new anchor (React's way of adjusting state to a changed prop), so that render
  // already reads "not yet" — an effect would let one frame, and a return to a shape passed a moment
  // ago, count the old wait.
  const [dwell, setDwell] = useState<{ anchor: string | null; settled: boolean }>({ anchor: anchorId, settled: false });
  if (dwell.anchor !== anchorId) setDwell({ anchor: anchorId, settled: false });
  const settled = dwell.anchor === anchorId && dwell.settled;
  useEffect(() => {
    if (anchorId === null) return;
    const timer = setTimeout(() => setDwell((current) => (current.anchor === anchorId ? { anchor: anchorId, settled: true } : current)), CONTINUATION_DWELL_MS);
    return () => clearTimeout(timer);
  }, [anchorId]);

  useEffect(() => {
    const ui = useUiStore.getState();
    if (ui.continuation?.trigger === 'drop') return;
    const quiet =
      enabled && interactive && anchorId && !focusActive && !playbackActive && !lensActive && !outageActive && !interactionActive && !quickConnectOpen && !pencilActive;
    if (!quiet) {
      ui.setContinuation(null);
      if (!interactionActive) ui.setContinuationCycle(null);
      return;
    }
    const doc = useEditorStore.getState().document;
    // What the view is showing, where that is known — a level narrows what gets offered here.
    const { quiet: suggested, explicit } = continuationSets(doc, anchorId, {
      dismissed: dismissals,
      recent,
      level,
    });
    const best = suggested[0];
    const wantsCycle = cycle !== null && cycle.anchorId === anchorId;
    if (!best && !wantsCycle) {
      if (cycle) ui.setContinuationCycle(null);
      ui.setContinuation(null);
      return;
    }
    // A quiet suggestion for a selection that has only just arrived waits for it to settle. One
    // already on screen for this shape keeps being kept up to date, and a chosen alternative is the
    // person asking.
    if (!settled && !wantsCycle && !(ui.continuation?.trigger === 'select' && ui.continuation.anchorId === anchorId)) {
      ui.setContinuation(null);
      return;
    }
    // Only what there is room for: a ghost that accepting would refuse ("Nothing added — that would
    // make this diagram too large.") is not worth showing. `]` says so itself (`stepContinuation`).
    const spare = spareRoom();
    const placed = new Map<string, MaterializedContinuation>();
    for (const candidate of explicit) {
      const materialized = materialize(doc, candidate);
      if (materialized && materialized.nodes.length <= spare.nodes && materialized.edges.length <= spare.edges) {
        placed.set(candidate.id, materialized);
      }
    }
    const chosen =
      wantsCycle && explicit.some((c) => c.id === cycle.candidateId && c.neighborhoodKey === cycle.neighborhoodKey)
        ? placed.get(cycle.candidateId)
        : undefined;
    // A choice made in a neighborhood that has since changed no longer means anything.
    if (cycle && !chosen) ui.setContinuationCycle(null);
    // The best suggestion that has somewhere to go — the one a crowded canvas can't fit is skipped.
    const offer = chosen ?? suggested.map((candidate) => placed.get(candidate.id)).find((m) => m !== undefined);
    ui.setContinuation(offer ? { ...offer, trigger: 'select', alternatives: [...placed.keys()], signature: previewSignature(doc, offer) } : null);
  }, [
    nodes,
    edges,
    level,
    anchorId,
    focusActive,
    playbackActive,
    lensActive,
    outageActive,
    enabled,
    dismissals,
    cycle,
    recent,
    interactionActive,
    quickConnectOpen,
    pencilActive,
    settled,
    interactive,
  ]);
}

/**
 * Whether this node is one an accepted continuation just created, so its view can play the
 * one-shot "settle" (ghost → real). The store expires the marker (`setSettleNodeIds`), not the
 * view — a node undone before its animation ends must not replay it when redone.
 */
export function useSettle(id: string): boolean {
  return useUiStore((state) => state.settleNodeIds.includes(id));
}
