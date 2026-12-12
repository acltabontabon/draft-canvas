import { useEffect } from 'react';
import { hostKind } from '../../host/hostInfo';
import { useUiStore } from '../../store/uiStore';
import { CollaborationSettings } from '../settings/CollaborationSettings';
import { SettingsDialog, type SettingsCategory } from '../settings/SettingsDialog';

const CATEGORIES: readonly [SettingsCategory<'collaboration'>] = [{ id: 'collaboration', label: 'Collaboration', icon: 'people', Page: CollaborationSettings }];

/**
 * Settings → Collaboration, where it is opened from Collaborate or ⌘K. The web has no Settings window
 * of its own, so it shows this page alone; the desktop app opens its own Settings there instead.
 */
export function CollaborationSettingsDialog() {
  const open = useUiStore((state) => state.collabSettingsOpen);
  const desktop = __DESKTOP__ && hostKind() === 'desktop';

  useEffect(() => {
    if (!open || !desktop) return;
    useUiStore.getState().setCollabSettingsOpen(false);
    void import('../../desktop/store').then(({ desktopStore }) => desktopStore.update({ settingsOpen: true, settingsCategory: 'collaboration' }));
  }, [open, desktop]);

  if (!open || desktop) return null;
  return <SettingsDialog categories={CATEGORIES} current="collaboration" onSelect={() => {}} onClose={() => useUiStore.getState().setCollabSettingsOpen(false)} />;
}
