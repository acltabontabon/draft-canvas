/**
 * What the current step means for each shape — who it leaves from, who it arrives at, which
 * boundary it crosses — derived once per (document, playback) pair and shared by every node's
 * selector. A node asks "am I the destination?" on every store update; answering that by resolving
 * the step per node would be (nodes × updates) resolutions, so the answer is memoised on the two
 * objects it depends on and each node does a set lookup.
 */

import { playbackFlowOf } from '../document/sequenceFlow';
import type { DraftDocument } from '../document/types';
import type { FlowPlaybackState } from '../store/editorStore';
import { edgeIndex, nodeIndex } from '../store/selectors';
import { ancestorsOf, crossedBoundaries } from './composition';
import { resolveFlowStep } from './steps';

export interface StepContext {
  /** Changes exactly when a new transition should play: another step, stage, flow or reply phase. */
  transitionKey: string;
  sources: ReadonlySet<string>;
  targets: ReadonlySet<string>;
  /** Boundaries the step's connectors cross. */
  crossed: ReadonlySet<string>;
  /** Enclosing boundaries of every active endpoint and explicitly highlighted shape. */
  containing: ReadonlySet<string>;
  /** The step lights nothing (a view and perhaps a caption): the diagram is shown undimmed. */
  scene: boolean;
}

const NONE: ReadonlySet<string> = new Set();

const cache = new WeakMap<FlowPlaybackState, WeakMap<DraftDocument, StepContext | null>>();

/** The current step's context, or `null` when no step is being shown (no playback, an overview). */
export function stepContextOf(state: { document: DraftDocument; flowPlayback: FlowPlaybackState }): StepContext | null {
  const { flowPlayback, document } = state;
  let byDocument = cache.get(flowPlayback);
  if (!byDocument) cache.set(flowPlayback, (byDocument = new WeakMap()));
  const known = byDocument.get(document);
  if (known !== undefined) return known;
  const context = compute(document, flowPlayback);
  byDocument.set(document, context);
  return context;
}

function compute(document: DraftDocument, playback: FlowPlaybackState): StepContext | null {
  if (!playback.active || !playback.flowId || playback.stage || playback.step < 1) return null;
  const flow = playbackFlowOf(document, playback.flowId, playback.sequenceNodeId, playback.walk);
  if (!flow) return null;
  const edgesById = edgeIndex(document.edges);
  const nodesById = nodeIndex(document.nodes);
  // The same numbering `resolveFlowSteps` gives: dangling steps drop out and the rest count up.
  let position = 0;
  for (const entry of flow.steps) {
    const resolved = resolveFlowStep(entry, 0, position + 1, edgesById, nodesById);
    if (!resolved) continue;
    position += 1;
    if (position !== playback.step) continue;
    const sources = new Set<string>();
    const targets = new Set<string>();
    const crossed = new Set<string>();
    // In the reply half of a request/response step the signal runs back along the connector, so
    // the caller is where it arrives: the two ends swap parts, and the emphasis follows the reply.
    const replying = playback.phase === 'response';
    for (const edge of resolved.edges) {
      sources.add(replying ? edge.target : edge.source);
      targets.add(replying ? edge.source : edge.target);
      for (const boundary of crossedBoundaries(nodesById, edge.source, edge.target)) crossed.add(boundary.id);
    }
    const containing = new Set<string>();
    for (const id of [...sources, ...targets, ...resolved.extraNodes.map((node) => node.id)]) {
      for (const boundary of ancestorsOf(nodesById, id)) {
        if (boundary.type === 'group') containing.add(boundary.id);
      }
    }
    return {
      transitionKey: `${playback.flowId}:${playback.step}:${playback.phase ?? 'request'}`,
      sources,
      targets: targets.size > 0 ? targets : NONE,
      crossed: crossed.size > 0 ? crossed : NONE,
      containing: containing.size > 0 ? containing : NONE,
      scene: resolved.scene,
    };
  }
  return null;
}

/**
 * Whether the presentation is singling something out, and so quieting the rest of the diagram.
 * Not at a scene (a step that lights nothing shows the diagram as it is), and not while a room is
 * shown as a whole from a step that went inside it. Every reader of "is the canvas dimmed for
 * playback" asks this, so a scene is undimmed in the shapes, the connectors and their labels alike.
 */
export function explaining(state: { document: DraftDocument; flowPlayback: FlowPlaybackState }): boolean {
  const { flowPlayback } = state;
  if (!flowPlayback.active) return false;
  if (flowPlayback.flowId === null && (flowPlayback.outer?.length ?? 0) > 0) return false;
  return !stepContextOf(state)?.scene;
}
