/**
 * A room as the audience is seeing it, for the picture a room change flies.
 *
 * The move from one room to another is flown with a picture of each (`commands/depthImage.ts`),
 * drawn by the shared renderer from the file. Drawn plainly, a room being presented flew at full
 * strength: the quiet shapes came up, the lit one stopped standing out, and the room arrived in
 * lit whole and then dimmed to its step. So the picture is told what the canvas is showing: which
 * shapes and connectors a built-up telling has not reached (left out), and the strength each of
 * the rest is drawn at for the step being told. The numbers are the canvas's own tiers
 * (`styles/canvas.css`, "explain"), restated here because a bitmap cannot read a stylesheet;
 * `tests/presentation-shown.test.ts` holds the two together.
 *
 * Pure. Nothing here is stored or exported: an export of a diagram never passes these.
 */
import { edgeTierInPlayback, nodeTierInPlayback } from '../document/flow';
import { tierDrawn } from '../document/folding';
import { playbackFlowOf } from '../document/sequenceFlow';
import type { DraftDocument, DraftEdge, DraftNode } from '../document/types';
import type { FlowPlaybackState } from '../store/editorStore';
import { buildUpOf } from './buildUp';
import { dimming } from './scene';
import { stepContextOf } from './stepContext';

/** How one shape or connector is drawn beyond its own look: the export renderer's `Decoration`. */
export interface Strength {
  opacity?: number;
  filter?: string;
}

export interface RoomShown {
  /** The room less what is not in the picture yet. */
  room: DraftDocument;
  /** Stands for everything below, so a picture is made once per state shown. */
  key: string;
  node: (node: DraftNode) => Strength | undefined;
  edge: (edge: DraftEdge) => Strength | undefined;
}

/** The canvas's explain tiers (`canvas.css`): the step being told, what has been told, the rest. */
export const SHOWN_TIERS = {
  node: { hidden: { opacity: 0.24, filter: 'grayscale(0.7)' }, shown: { opacity: 0.72, filter: 'grayscale(0.15)' }, crossed: { opacity: 0.92 } },
  edge: { hidden: { opacity: 0.18 }, shown: { opacity: 0.62 } },
} as const;

type Told = { document: DraftDocument; flowPlayback: FlowPlaybackState };

/** The room on screen in `state`, as the audience sees it. */
export function roomShown(state: Told): RoomShown {
  const { document, flowPlayback } = state;
  const built = buildUpOf(state);
  const room =
    built && (built.unseenNodes.size > 0 || built.unseenEdges.size > 0)
      ? { ...document, nodes: document.nodes.filter((node) => !built.unseenNodes.has(node.id)), edges: document.edges.filter((edge) => !built.unseenEdges.has(edge.id)) }
      : document;
  const unseen = built ? `${[...built.unseenNodes].join(',')}|${[...built.unseenEdges].join(',')}` : '';
  // Only a step quietens anything: the opening and the closing show the room at full strength,
  // as does a step that is a view of it (`dimming`).
  if (!dimming(state)) return { room, key: `plain:${unseen}`, node: () => undefined, edge: () => undefined };

  const flow = flowPlayback.flowId ? playbackFlowOf(document, flowPlayback.flowId, flowPlayback.sequenceNodeId, flowPlayback.walk) : undefined;
  const context = stepContextOf(state);
  return {
    room,
    key: `told:${flowPlayback.flowId ?? ''}:${flowPlayback.step}:${unseen}`,
    node: (node) => {
      if (context?.containing.has(node.id)) return undefined;
      const tier = tierDrawn(document.nodes, node.id, (id) => nodeTierInPlayback(flow, document.edges, id, flowPlayback));
      if (tier === 'active') return undefined;
      if (tier === 'shown') return SHOWN_TIERS.node.shown;
      return context?.crossed.has(node.id) ? SHOWN_TIERS.node.crossed : SHOWN_TIERS.node.hidden;
    },
    edge: (edge) => {
      const tier = edgeTierInPlayback(flow, edge.id, flowPlayback);
      if (tier === 'active') return undefined;
      return tier === 'shown' ? SHOWN_TIERS.edge.shown : SHOWN_TIERS.edge.hidden;
    },
  };
}
