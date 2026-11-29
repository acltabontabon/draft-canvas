import { useCallback, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useCollabStore } from '../../../store/collabStore';
import { DEFAULT_TITLE } from '../../../document/sanitize';
import { useEditorStore } from '../../../store/editorStore';
import { useUiStore } from '../../../store/uiStore';
import { Button } from '../../common/Button';
import { Tooltip } from '../../common/Tooltip';
import { ToolbarMenu, type ToolbarMenuItem } from './ToolbarMenu';
import { toolbarLabel, toolbarTooltip } from './toolbarTooltips';
import { shortcutFor } from '../../../commands/shortcutLookup';

/**
 * Every way the diagram reaches someone else, behind one word everybody already knows. Before, that
 * was two unlabelled icons (people, an arrow down) that said nothing about each other; now the one
 * button that leaves the canvas is the one that is filled in, and what it offers is spelled out:
 * draw together live, export a copy, or send a read-only link.
 */
export function ShareButton({ onExport }: { onExport: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState<{ rect: DOMRect; trigger: HTMLElement } | null>(null);
  const readOnly = useUiStore((state) => Boolean(state.readOnly));
  const title = useEditorStore((state) => state.document.metadata.title);
  const { role, people } = useCollabStore(
    useShallow((state) => ({ role: state.role, people: state.peers.filter((peer) => peer.link !== 'gone').length + 1 })),
  );

  const close = useCallback(() => {
    setMenu(null);
    ref.current?.focus();
  }, []);
  // Focus goes back to the trigger first, so the dialog an item opens returns it there on close.
  const choose = (action: () => void) => () => {
    close();
    action();
  };

  const live = role !== 'off';
  const items: ToolbarMenuItem[] = [
    // A read-only copy (a share link's, or a session left behind) has nobody to draw with: hosting it
    // would let others edit a canvas nobody saves. A view-only collaborator still opens their session.
    ...(!readOnly || live
      ? [
          {
            id: 'live',
            icon: 'people' as const,
            label: live ? `Live session · ${people} ${people === 1 ? 'person' : 'people'}` : 'Collaborate…',
            detail: live ? 'Who’s here, invites, and what each person can do' : 'Draw together, live — invite people to edit with you in real time',
            onSelect: choose(() => useUiStore.getState().setCollabOpen(true)),
          },
        ]
      : []),
    {
      id: 'link',
      icon: 'link' as const,
      label: 'Share read-only link…',
      separated: live || !readOnly,
      detail: 'Create a protected snapshot for Guided reader or Focus view',
      onSelect: choose(() => useUiStore.getState().requestShareFromHere()),
    },
    {
      id: 'export',
      icon: 'export' as const,
      // Named and keyed as the palette names them: a row that opens a dialog says so with its "…".
      label: 'Export…',
      shortcut: shortcutFor('export'),
      detail: 'An image, an editable file, or a picture for a README',
      onSelect: choose(onExport),
    },
  ];

  return (
    <>
      <Tooltip content={toolbarTooltip('share')}>
        {(tip) => (
          <Button
            ref={ref}
            variant="solid"
            className="dc-share-button"
            active={menu !== null}
            aria-haspopup="menu"
            aria-expanded={menu !== null}
            onClick={(event) => {
              const trigger = event.currentTarget;
              setMenu((open) => (open ? null : { rect: trigger.getBoundingClientRect(), trigger }));
            }}
            {...tip}
          >
            {toolbarLabel('share')}
          </Button>
        )}
      </Tooltip>
      {menu && (
        <ToolbarMenu
          label="Share"
          heading={`Share “${title.trim() || DEFAULT_TITLE}”`}
          className="dc-share-menu"
          anchorRect={menu.rect}
          trigger={menu.trigger}
          items={items}
          onDismiss={close}
        />
      )}
    </>
  );
}
