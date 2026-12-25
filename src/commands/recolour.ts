import { ACCENTS, type Accent } from '../document/types';
import { useEditorStore } from '../store/editorStore';
import type { CommandOption, CommandStage } from './types';

/** A colour as it is called where one is picked: "Teal". */
export const accentName = (accent: Accent): string => accent[0]!.toUpperCase() + accent.slice(1);

/**
 * Gives everything selected one colour: one undo step for the whole selection, not one per element.
 * Neutral on a shape is no colour of its own, as its palette has it (a note is its kind's again).
 * With none, its connectors go back to the colour of the shape they leave.
 */
export function recolourSelected(accent: Accent | undefined): void {
  const state = useEditorStore.getState();
  const { nodes, edges } = state.selection;
  const label = accent ? 'Recolour' : 'Reset colour';
  state.beginInteraction(label);
  try {
    if (accent) for (const id of nodes) state.updateNodeById(id, { accent: accent === 'neutral' ? undefined : accent }, label);
    for (const id of edges) state.updateEdgeById(id, { accent }, label);
  } finally {
    state.endInteraction();
  }
}

/** The colours, to pick one by name. */
export function colourStage(): CommandStage {
  const { selection, document } = useEditorStore.getState();
  const shapes = selection.nodes.length > 0;
  const options: CommandOption[] = ACCENTS.map((accent) => ({
    id: `colour-${accent}`,
    title: accent === 'neutral' && shapes ? 'Default' : accentName(accent),
    swatch: accent,
    ...(accent === 'neutral' ? { keywords: ['neutral', 'grey', 'gray', 'none', 'reset'] } : {}),
    run: () => recolourSelected(accent),
  }));
  if (!shapes && document.edges.some((edge) => edge.accent && selection.edges.includes(edge.id))) {
    options.unshift({ id: 'colour-automatic', title: 'Automatic', hint: 'The colour of the shape it leaves', keywords: ['default', 'reset', 'none'], run: () => recolourSelected(undefined) });
  }
  return { prompt: 'Change colour', options };
}
