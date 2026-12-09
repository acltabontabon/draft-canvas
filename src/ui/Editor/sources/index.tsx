import type { CommandContext } from '../../../commands/types';
import { SourcePreviewBar } from './SourcePreviewBar';
import { SourcesPanel } from './SourcesPanel';

export { takeDrop } from './drop';

/**
 * Everything of connected sources that is drawn in the editor, as the one chunk it is loaded as
 * (`EditorScreen`): the panel, and the bar for what it previews. Mounted the first time the panel
 * is opened and kept, so a preview outlives the panel being closed.
 */
export function SourcesSurface({ buildCommandContext }: { buildCommandContext: () => CommandContext }) {
  return (
    <>
      <SourcesPanel buildCommandContext={buildCommandContext} />
      <SourcePreviewBar />
    </>
  );
}
