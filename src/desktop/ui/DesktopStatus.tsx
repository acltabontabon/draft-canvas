import { useState, useSyncExternalStore } from 'react';
import { Icon } from '../../ui/common/Icon';
import { Tooltip } from '../../ui/common/Tooltip';
import { HistoryStatus } from '../../ui/Editor/history/HistoryStatus';
import { useRecede } from '../../ui/Editor/ambient/useRecede';
import { agentActivity } from '../agentActivity';
import { desktopStore } from '../store';
import { useDesktopController, useDesktopState } from '../useDesktop';
import { UpdateChip } from './Updates';

/**
 * The desktop's part of the canvas's left corner (`StatusBar.tsx`). The file is the document here,
 * so what it says is about the file: nothing at rest, a way to save while there is something to
 * save, "Saving…" while it is written and "Saved" for a moment after. Where the file is (or, for a
 * Quick Draft, that it is kept on this computer until it is saved) is in History's journal, and is
 * the corner's text for a screen reader; what asks something of the person — a file changed or gone
 * on disk, unsaved work whose recovery copy can't be written — stays on screen. Agent access, while
 * it is on, and an update wait at the end.
 */
export function DesktopStatus() {
  const { doc, saving } = useDesktopState();
  const controller = useDesktopController();
  const state = doc.kind === 'file' ? (saving ? 'saving' : doc.dirty ? 'dirty' : 'saved') : doc.kind === 'quick' ? (doc.dirty ? 'dirty' : 'saved') : 'saved';
  // "Saved" is said for a moment once a file write lands, never for a Quick Draft: that has not
  // been saved to a file, only kept for recovery. Only a write landing: a file that has just opened
  // is saved too, and said "Saved" on every open until this asked what came before.
  const [before, setBefore] = useState(state);
  const [landed, setLanded] = useState(false);
  if (before !== state) {
    setBefore(state);
    setLanded(before === 'saving' && state === 'saved');
  }
  const recede = useRecede(doc.kind === 'file' && state === 'saved' && landed);

  if (doc.kind === 'quick') {
    // Not said to be kept while it isn't: the recovery copy is the only place a Quick Draft is.
    const failing = doc.recovery === 'failing';
    const kept = failing ? 'Draft Canvas can’t keep this draft on this computer right now. Save it to a file to keep your work.' : 'Kept on this computer until you save it.';
    return (
      <>
        <HistoryStatus kept={kept} />
        {/* Read as one line, as the bar used to show it: which document this is and where it is. */}
        <span className="dc-sr-only">Quick Draft. {kept}</span>
        <span className="dc-sr-only" role="status">
          {failing ? 'This draft couldn’t be kept on this computer.' : ''}
        </span>
        {failing && <span className="dc-muted dc-status-hint dc-status-caution">This draft couldn’t be kept on this computer. Save… keeps your work.</span>}
        {doc.dirty && (
          <Tooltip content={{ title: 'Save to a file', description: kept }}>
            {(tip) => (
              <button type="button" className="dc-save dc-save-action" data-status="dirty" onClick={() => void controller.save()} {...tip}>
                <span className="dc-save-dot" aria-hidden="true" />
                Save…
              </button>
            )}
          </Tooltip>
        )}
        <AgentAccess />
        <UpdateChip placement="status" />
      </>
    );
  }

  if (doc.kind !== 'file') {
    return (
      <>
        <AgentAccess />
        <UpdateChip placement="status" />
      </>
    );
  }

  const where = doc.readOnly ? `${doc.displayPath} · read-only` : doc.displayPath;
  const outside =
    doc.outside === 'changed'
      ? 'Changed on disk since you opened it. Saving will ask before replacing it.'
      : doc.outside === 'missing'
        ? 'This file was moved or deleted. Save As… keeps your work.'
        : null;
  // The copy a crash would be recovered from. The file itself is as it was last saved.
  const unprotected = doc.recovery === 'failing' ? 'No recovery copy could be kept of your unsaved changes. Save keeps them.' : null;
  return (
    <>
      <HistoryStatus kept={`Saved to ${doc.displayPath}.`} />
      <span className="dc-save" data-status={state} data-explicit="" title={doc.displayPath}>
        {state === 'saving' ? (
          <>
            <span className="dc-save-dot" data-busy="true" aria-hidden="true" />
            Saving…
          </>
        ) : state === 'dirty' ? (
          <>
            <span className="dc-save-dot" aria-hidden="true" />
            Unsaved changes
          </>
        ) : (
          <span className="dc-save-word" data-recede={recede}>
            Saved
          </span>
        )}
      </span>
      {state === 'dirty' && !doc.readOnly && (
        <button type="button" className="dc-save-action" onClick={() => void controller.save()}>
          Save
        </button>
      )}
      {doc.readOnly && <span className="dc-muted dc-status-hint">Read-only</span>}
      {/* Said apart from the label, which changes with every edit. Only news is announced. */}
      <span className="dc-sr-only" role="status">
        {doc.outside === 'changed' ? `${doc.name} was changed on disk.` : doc.outside === 'missing' ? `${doc.name} was moved or deleted.` : ''}
      </span>
      <span className="dc-sr-only" role="status">
        {unprotected ? `No recovery copy could be kept of the unsaved changes to ${doc.name}.` : ''}
      </span>
      {unprotected && <span className="dc-muted dc-status-hint dc-status-caution">{unprotected}</span>}
      {outside ? (
        <span className="dc-muted dc-status-hint dc-status-caution" title={doc.displayPath}>
          {outside}
        </span>
      ) : (
        <span className="dc-sr-only">{where}</span>
      )}
      <AgentAccess />
      <UpdateChip placement="status" />
    </>
  );
}

/**
 * Agent access, while it is on: a door left open is worth a mark, however quiet. Off, nothing — a
 * corner that mentioned agents to someone who never turned them on would make the setup look like a
 * prerequisite. Connected agents are counted; while one is changing a diagram the mark takes the
 * accent, without pulsing, and says so. It opens Settings → AI agents.
 */
function AgentAccess() {
  const { agent } = useDesktopState();
  const working = useSyncExternalStore(agentActivity.subscribe, () => agentActivity.snapshot().some((op) => op.shown));
  if (!agent?.enabled) return null;
  const connected = agent.connections;
  const title = working ? 'An agent is working' : connected > 0 ? `${connected === 1 ? '1 agent' : `${connected} agents`} connected` : 'Agent access is on';
  return (
    <Tooltip content={{ title, description: 'AI agents you connect can reach Draft Canvas while this is on. Settings → AI agents.' }}>
      {(tip) => (
        <button
          type="button"
          className="dc-status-agents"
          data-working={working ? 'true' : undefined}
          aria-label={title}
          onClick={() => desktopStore.update({ settingsOpen: true, settingsCategory: 'agents' })}
          {...tip}
        >
          <Icon name="agent" size={14} />
          {connected > 0 && <span className="dc-status-agents-count">{connected}</span>}
        </button>
      )}
    </Tooltip>
  );
}
