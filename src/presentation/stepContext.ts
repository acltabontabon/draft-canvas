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
import { junctionEnd, messagingOf, signalFor, waitsOf, type Messaging, type Signal } from './interaction';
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
  /**
   * What the step takes down, by id, in the order it names them: empty for a step that takes
   * nothing down. With any, the canvas shows that outage (`store/outage.ts`) and the flow lights,
   * dims and signals nothing: two ways of picking parts out are never on the canvas at once.
   */
  down: readonly string[];
  /**
   * By connector: the signal each of the step's connectors is told with (`interaction.ts`), read
   * from the connector and its two ends, in this half of the step. Whether one is drawn as proposed
   * is not known here; `stepSignal.ts` asks that of the room.
   */
  signals: ReadonlyMap<string, Signal>;
  /** By connector: which of its ends is a Junction, for the ones that have one. */
  via: ReadonlyMap<string, 'source' | 'target' | 'both'>;
  /** By shape: the signal on its way there, and the connector it travels. */
  landing: ReadonlyMap<string, { signal: Signal; edgeId: string }>;
  /** By connector: the messaging shape an event is let go of into or taken from, where there is one. */
  messaging: ReadonlyMap<string, Messaging>;
  /** By connector: how many of the step's other connectors it waits for (`waitsOf`). Only those that wait. */
  waits: ReadonlyMap<string, number>;
}

const NONE: ReadonlySet<string> = new Set();
const NO_VIA: ReadonlyMap<string, 'source' | 'target' | 'both'> = new Map();
const NO_MESSAGING: ReadonlyMap<string, Messaging> = new Map();
const NO_WAITS: ReadonlyMap<string, number> = new Map();
const NO_IDS: readonly string[] = Object.freeze([]);
const NO_SIGNALS: ReadonlyMap<string, Signal> = new Map();
const NO_LANDING: ReadonlyMap<string, { signal: Signal; edgeId: string }> = new Map();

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
    const down = resolved.down?.map((node) => node.id) ?? NO_IDS;
    // An outage is the whole room's picture: the step's own parts are not picked out over it.
    if (down.length > 0) {
      return {
        transitionKey: `${playback.flowId}:${playback.step}:${playback.phase ?? 'request'}${playback.again ? `:${playback.again}` : ''}`,
        sources: NONE,
        targets: NONE,
        crossed: NONE,
        containing: NONE,
        scene: resolved.scene,
        down,
        signals: NO_SIGNALS,
        via: NO_VIA,
        landing: NO_LANDING,
        messaging: NO_MESSAGING,
        waits: NO_WAITS,
      };
    }
    const signals = new Map<string, Signal>();
    const landing = new Map<string, { signal: Signal; edgeId: string }>();
    let via: Map<string, 'source' | 'target' | 'both'> | null = null;
    let messaging: Map<string, Messaging> | null = null;
    // Nothing waits in the reply half: an answer comes back along one connector.
    const waits = replying ? null : waitsOf(resolved.edges, nodesById);
    for (const edge of resolved.edges) {
      sources.add(replying ? edge.target : edge.source);
      targets.add(replying ? edge.source : edge.target);
      const from = nodesById.get(edge.source);
      const to = nodesById.get(edge.target);
      const signal = signalFor(edge, from, to, { replying });
      signals.set(edge.id, signal);
      if (signal === 'event') {
        const through = messagingOf(edge, from, to);
        if (through) (messaging ??= new Map()).set(edge.id, through);
      }
      // The first connector to reach a shape says how the step lands on it.
      const lands = replying ? edge.source : edge.target;
      if (!landing.has(lands)) landing.set(lands, { signal, edgeId: edge.id });
      const end = junctionEnd(from, to);
      if (end) (via ??= new Map()).set(edge.id, end);
      for (const boundary of crossedBoundaries(nodesById, edge.source, edge.target)) crossed.add(boundary.id);
    }
    const containing = new Set<string>();
    for (const id of [...sources, ...targets, ...resolved.extraNodes.map((node) => node.id)]) {
      for (const boundary of ancestorsOf(nodesById, id)) {
        if (boundary.type === 'group') containing.add(boundary.id);
      }
    }
    return {
      // `again` is the presenter asking for the same step's motion once more: a new key, the same step.
      transitionKey: `${playback.flowId}:${playback.step}:${playback.phase ?? 'request'}${playback.again ? `:${playback.again}` : ''}`,
      sources,
      targets: targets.size > 0 ? targets : NONE,
      crossed: crossed.size > 0 ? crossed : NONE,
      containing: containing.size > 0 ? containing : NONE,
      scene: resolved.scene,
      down,
      signals,
      via: via ?? NO_VIA,
      landing,
      messaging: messaging ?? NO_MESSAGING,
      waits: waits ?? NO_WAITS,
    };
  }
  return null;
}

/**
 * Whether a flow is being told: something in the diagram is the story, and reads as told, being
 * told or not reached. Not at a scene (a step that lights nothing shows the diagram as it is), and
 * not with no flow chosen: a room shown as a whole from a step that went inside it, or the picker,
 * which is asked over the diagram as it stands. The picker used to count, and every shape faded
 * the moment Present was pressed, before there was a story for any of them to be outside of.
 *
 * Whether the rest of the diagram is quietened for it is `dimming` (`scene.ts`), which is this
 * and a step: the opening and the closing tell the whole path and dim nothing.
 */
export function explaining(state: { document: DraftDocument; flowPlayback: FlowPlaybackState }): boolean {
  const { flowPlayback } = state;
  if (!flowPlayback.active || flowPlayback.flowId === null) return false;
  const context = stepContextOf(state);
  // Nor at a step that takes something down: the outage is what is shown, of the whole room.
  return !context?.scene && !(context && context.down.length > 0);
}
