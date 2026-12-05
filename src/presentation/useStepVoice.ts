import { useMemo } from 'react';
import type { DraftEdge, DraftNode } from '../document/types';
import { useEditorStore } from '../store/editorStore';
import { junctionsElsewhere } from '../store/junctions';
import type { StepVoice } from './flowChrome';
import type { FlowPlaybackStep } from './steps';

const NO_NODES: readonly DraftNode[] = [];
const NO_EDGES: readonly DraftEdge[] = [];

/**
 * What the flow on screen is told against (`flowChrome.ts`'s `StepVoice`): the room, the flow's own
 * steps, and where a Junction's counterparts are in other views. One object per change to any of
 * them, so the words made from it are worked out once a step and not once a render.
 *
 * `active` is whether anything is told at all: with nothing presented it follows no edit.
 */
export function useStepVoice(steps: readonly FlowPlaybackStep[], active = true): StepVoice {
  const nodes = useEditorStore((state) => (active ? state.document.nodes : NO_NODES));
  const edges = useEditorStore((state) => (active ? state.document.edges : NO_EDGES));
  return useMemo(
    () => ({
      nodes,
      edges,
      steps,
      // Read when a Junction is asked about, which is once a step at most: never kept.
      elsewhere: (link: string) => junctionsElsewhere(useEditorStore.getState(), link),
    }),
    [edges, nodes, steps],
  );
}
