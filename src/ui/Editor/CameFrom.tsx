import { openDocumentEntry } from '../../host/library';
import { fileOf, useEditorStore } from '../../store/editorStore';
import { useUiStore } from '../../store/uiStore';
import { Icon } from '../common/Icon';
import { Tooltip } from '../common/Tooltip';

/**
 * The way back to the diagram a search jumped away from (`uiStore.cameFrom`), while the diagram it
 * jumped to is on screen. Opening it again lands where that diagram was last left. One step only:
 * it is not a history, and it goes once used, closed, or another diagram is opened
 * (`usePendingFocus`). Back is to the library entry left, never another copy of it.
 */
export function CameFrom() {
  const documentId = useEditorStore((state) => fileOf(state).metadata.id);
  const cameFrom = useUiStore((state) => state.cameFrom);
  if (!cameFrom || cameFrom.toDocumentId !== documentId) return null;
  const back = () => {
    useUiStore.getState().setCameFrom(null);
    void openDocumentEntry(cameFrom.documentId, cameFrom.entryId).then((opened) => {
      if (!opened) useUiStore.getState().notify(`${cameFrom.title} isn’t in the library any more.`);
    });
  };
  return (
    <nav className="dc-junction-trail dc-came-from" aria-label="Back to the diagram you came from">
      <button type="button" className="dc-junction-trail-step" aria-label={`Back to ${cameFrom.title}`} onClick={back}>
        <Icon name="arrowLeft" size={14} />
        <span className="dc-junction-trail-label">{cameFrom.title}</span>
      </button>
      <Tooltip content={{ title: 'Stay here' }}>
        {(tip) => (
          <button type="button" className="dc-junction-trail-close" {...tip} aria-label="Stay here" onClick={() => useUiStore.getState().setCameFrom(null)}>
            <Icon name="close" size={12} />
          </button>
        )}
      </Tooltip>
    </nav>
  );
}
