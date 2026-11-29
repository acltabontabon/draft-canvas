import { useCallback, useRef, useState } from 'react';
import { folderOfPath } from '../../../desktop/ui/fileTargets';
import { desktopStore, type DesktopDoc } from '../../../desktop/store';
import { getDesktopController, useDesktopState } from '../../../desktop/useDesktop';
import { hostKind } from '../../../host/hostInfo';
import { useCollabStore } from '../../../store/collabStore';
import { useUiStore } from '../../../store/uiStore';
import { Button } from '../../common/Button';
import { Icon } from '../../common/Icon';
import { Tooltip } from '../../common/Tooltip';
import { HistoryStatus } from '../history/HistoryStatus';
import { persistenceDescription, usePersistence, useSlowSaving, type Persistence } from '../persistence';
import { DiagramTitleField } from './DiagramTitleField';
import { ToolbarMenu, type ToolbarMenuItem } from './ToolbarMenu';

/**
 * The diagram's name and the few facts that belong with it: whether the work is kept, history,
 * and — on a file — where that file is. Healthy saving says nothing. The slot for an unsaved dot
 * is always there, so the name does not jump when the dot appears.
 */

const DESCRIBED_BY = 'dc-persistence-desc';

function parentAndName(doc: Extract<DesktopDoc, { kind: 'file' }>): string {
  const folder = folderOfPath(doc.displayPath);
  const parent = folder.split(/[/\\]/).filter(Boolean).pop();
  return parent ? `${parent}/${doc.name}` : doc.name;
}

function SaveSlot({ persistence, slow }: { persistence: Persistence; slow: boolean }) {
  const saving = slow && (persistence.slot === 'saving' || persistence.slot === 'sending');
  const word = persistence.slot === 'sending' ? 'Sending…' : 'Saving…';
  return (
    <span className="dc-save-slot" data-busy={saving ? 'true' : undefined} data-dirty={persistence.slot === 'dirty' ? 'true' : undefined}>
      {persistence.slot === 'dirty' && (
        <Tooltip content={{ title: 'Unsaved changes' }}>
          {(tip) => <span className="dc-save-dot" {...tip} />}
        </Tooltip>
      )}
      {saving && word}
    </span>
  );
}

function Aside({ persistence, liveNote }: { persistence: Persistence; liveNote: string | null }) {
  if (persistence.aside === 'read-only') return <span className="dc-title-aside">Read-only</span>;
  if (persistence.aside === 'live') {
    return (
      <Tooltip content={{ title: 'Live copy', description: liveNote ?? undefined }}>
        {(tip) => (
          <span className="dc-title-aside" {...tip}>
            Live copy
          </span>
        )}
      </Tooltip>
    );
  }
  if (persistence.aside === 'not-saved') {
    return (
      <Tooltip content={{ title: 'Not saved', description: 'This copy isn’t saved anywhere — keep a copy from the banner above the canvas.' }}>
        {(tip) => (
          <span className="dc-title-aside" {...tip}>
            Not saved
          </span>
        )}
      </Tooltip>
    );
  }
  if (persistence.aside === 'save') {
    return (
      <Button variant="quiet" className="dc-title-save" onClick={() => void getDesktopController().save()}>
        Save…
      </Button>
    );
  }
  return null;
}

function AgentMark() {
  const agent = useDesktopState().agent;
  if (!(__DESKTOP__ && hostKind() === 'desktop' && agent?.enabled)) return null;
  const warning = agent.sidecarWarning;
  const title = warning
    ? warning
    : agent.connections > 0
      ? `${agent.connections === 1 ? '1 agent' : `${agent.connections} agents`} connected`
      : 'Agents on';
  return (
    <button
      type="button"
      className="dc-agent-mark"
      data-tone={warning ? 'danger' : undefined}
      title={title}
      aria-label={title}
      onClick={() => desktopStore.update({ settingsOpen: true, settingsCategory: 'agents' })}
    >
      <Icon name="agent" size={14} />
    </button>
  );
}

function DocumentMenu({ doc }: { doc: DesktopDoc }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState<{ rect: DOMRect; trigger: HTMLElement } | null>(null);
  const close = useCallback(() => {
    setMenu(null);
    ref.current?.focus();
  }, []);
  const choose = (action: () => void) => () => {
    close();
    action();
  };
  const file = __DESKTOP__ && hostKind() === 'desktop' && doc.kind === 'file' ? doc : null;
  const items: ToolbarMenuItem[] = [
    {
      id: 'appearance',
      icon: 'palette',
      label: 'Appearance',
      onSelect: choose(() => useUiStore.getState().setStylePanelOpen(true)),
    },
    ...(file
      ? [
          {
            id: 'copy-path',
            label: 'Copy path',
            separated: true,
            onSelect: choose(() => {
              void navigator.clipboard.writeText(file.displayPath).catch(() => {
                useUiStore.getState().notify('Couldn’t copy the path.', 'error');
              });
            }),
          },
          {
            id: 'reveal',
            label: 'Reveal',
            onSelect: choose(() => void getDesktopController().reveal()),
          },
        ]
      : []),
  ];
  return (
    <>
      <Button
        ref={ref}
        icon="down"
        variant="quiet"
        className="dc-doc-menu"
        active={menu !== null}
        aria-haspopup="menu"
        aria-expanded={menu !== null}
        aria-label="Document menu"
        onClick={(event) => {
          const trigger = event.currentTarget;
          setMenu((open) => (open ? null : { rect: trigger.getBoundingClientRect(), trigger }));
        }}
      />
      {menu && (
        <ToolbarMenu
          label="Document menu"
          heading={file ? file.displayPath : undefined}
          anchorRect={menu.rect}
          trigger={menu.trigger}
          items={items}
          onDismiss={close}
        />
      )}
    </>
  );
}

export function TitleCluster({
  title,
  onTitleChange,
  readOnly = false,
  durable,
}: {
  title: string;
  onTitleChange: (title: string) => void;
  readOnly?: boolean;
  durable: boolean;
}) {
  const persistence = usePersistence(durable);
  const doc = useDesktopState().doc;
  const slow = useSlowSaving(persistence.slot === 'saving' || persistence.slot === 'sending');
  const liveNote = useCollabStore((state) => {
    if (state.role !== 'guest') return null;
    if (state.status === 'ended') return 'This copy isn’t saved anywhere.';
    const owner = state.peers.find((peer) => peer.role === 'owner')?.name;
    return `${owner ? `${owner}’s` : 'The owner’s'} copy is the one that’s saved, with its history. Nothing goes through a server.`;
  });
  const description = persistenceDescription(persistence, slow, liveNote);
  const pathTip = __DESKTOP__ && hostKind() === 'desktop' && doc.kind === 'file' ? parentAndName(doc) : undefined;
  return (
    <div className="dc-title-cluster">
      <DiagramTitleField
        title={title}
        onTitleChange={onTitleChange}
        readOnly={readOnly}
        pathTip={pathTip}
        describedBy={description ? DESCRIBED_BY : undefined}
      />
      <SaveSlot persistence={persistence} slow={slow} />
      <Aside persistence={persistence} liveNote={liveNote} />
      {description && (
        <span id={DESCRIBED_BY} className="dc-sr-only">
          {description}
        </span>
      )}
      <span className="dc-title-tools">
        <HistoryStatus />
        <DocumentMenu doc={doc} />
      </span>
      <AgentMark />
    </div>
  );
}
