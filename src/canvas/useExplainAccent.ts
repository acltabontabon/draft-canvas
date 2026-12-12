import { playbackFlowOf } from '../document/sequenceFlow';
import { accentOf } from '../render/theme/tokens';
import { useEditorStore } from '../store/editorStore';
import { useTheme } from '../theme/useTheme';
import { useDiagramStyle } from './useDiagramStyle';

/**
 * The presentation's one accent, as a colour: the flow's own when it has one, else the selection
 * colour, in the colours the open diagram is drawn in. `undefined` while nothing is presented.
 *
 * Handed on as `--dc-explain-accent` by whoever draws part of a presentation. The canvas set it on
 * itself alone, and the bar and the words beside it are not inside the canvas: they asked for the
 * flow's colour and were given the selection's, every time.
 */
export function useExplainAccent(): string | undefined {
  const active = useEditorStore((state) => state.flowPlayback.active);
  const accent = useEditorStore((state) => {
    if (!state.flowPlayback.active || !state.flowPlayback.flowId) return undefined;
    return playbackFlowOf(state.document, state.flowPlayback.flowId, state.flowPlayback.sequenceNodeId, state.flowPlayback.walk)?.accent;
  });
  const app = useTheme();
  const theme = useDiagramStyle().theme(app.name);
  if (!active) return undefined;
  return accent ? accentOf(theme, accent).chip : theme.selection;
}
