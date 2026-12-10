import { useUiStore } from '../../../store/uiStore';
import type { SearchCommand } from './results';

/*
 * About's three sections, for Home's search on the web and the desktop alike. The editor's palette
 * has had them by name (`commands/registry.ts`); Home's listed only what Home itself does, so
 * "what's new" typed there found nothing.
 *
 * Home's search matches whole words by how they start, so the ways people type it are spelled out:
 * "whats" for the apostrophe left off (a straight or a curly one already reads as "what" and "s").
 */
export function aboutSearchCommands(): SearchCommand[] {
  const open = (view: 'about' | 'whats-new' | 'history') => () => useUiStore.getState().setAboutOpen(true, view);
  return [
    { id: 'whats-new', title: 'What’s new in Draft Canvas', keywords: 'whats new release notes changelog changes version edition', run: open('whats-new') },
    { id: 'release-history', title: 'Release history', keywords: 'releases changelog versions previous older notes', run: open('history') },
    { id: 'about', title: 'About Draft Canvas', keywords: 'version update info licence license support', run: open('about') },
  ];
}
