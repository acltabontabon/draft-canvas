import { openLink } from '../host/openLink';
import { resolveNoteLink } from '../releases/article';
import type { EditionAction } from '../releases/editions';
import { useCollabStore } from '../store/collabStore';
import { useUiStore, viewingIn, type UiStore } from '../store/uiStore';

/*
 * What a chapter of What's New offers to try, wherever About happens to be open: on Home or over a
 * diagram, on the web or the desktop, in the editor or the viewer.
 *
 * Every action is something the app already does, reached the way the app already reaches it: a
 * new canvas and the example go through the shell's own request (`uiStore.newCanvasRequest`), which
 * saves the diagram on screen before leaving it and stays put if that fails; a panel or a dialog is
 * opened by its own store action. Nothing here writes a diagram.
 *
 * Where an action can't be honest it is not offered, and the chapter's guide is linked instead:
 * a blank canvas in a window too small to draw in, connecting a source with no diagram to connect
 * it to, or anything that would leave a live session or a diagram someone was only given to read.
 */

/** Where About is open, as far as an action needs to know. */
export interface EditionSetting {
  /** A diagram is on screen behind About (the editor or the viewer), not Home. */
  diagramOpen: boolean;
  /** The window has room to draw in. */
  canDraw: boolean;
  /** The diagram on screen is being read, not drawn. */
  viewing: boolean;
  /** It was given to be read: a share link, a view-only place in a session, a session that ended. */
  readOnly: boolean;
  /** A live session is under way. */
  inSession: boolean;
}

export type OfferedAction =
  /** Something to try: closes About, then does it. */
  | { kind: 'do'; label: string; run: () => void }
  /** Something to read instead: the guide, in the browser. */
  | { kind: 'read'; label: string; href: string };

type SettingSource = Pick<UiStore, 'readOnly' | 'viewerFor' | 'workspace'>;

/** The setting as the stores have it now. `diagramOpen` is the shell's to say (`App.tsx`). */
export function editionSetting(diagramOpen: boolean, ui: SettingSource = useUiStore.getState(), role: string = useCollabStore.getState().role): EditionSetting {
  return {
    diagramOpen,
    canDraw: ui.workspace === 'adequate',
    viewing: diagramOpen && viewingIn(ui),
    readOnly: diagramOpen && Boolean(ui.readOnly),
    inSession: role !== 'off',
  };
}

/** About steps aside first: what was asked for is never opened underneath it. */
function leavingAbout(act: () => void): () => void {
  return () => {
    useUiStore.getState().setAboutOpen(false);
    act();
  };
}

/** The guide, at the address the site publishes it. Guides are `docs/guides/*.md`, so one always resolves. */
function guideOf(action: EditionAction): OfferedAction {
  return { kind: 'read', label: action.guide.label, href: resolveNoteLink(action.guide.href, 'main') ?? '' };
}

/**
 * "Connect a source…", as the palette runs it. Asked of the editor at the press, not when the
 * chapter was drawn: whether a diagram is being authored is the editor's to say, and its store is
 * loaded only where there is an editor.
 */
async function connectSource(action: EditionAction): Promise<void> {
  const { authoringNow } = await import('../store/authoring');
  if (authoringNow()) useUiStore.getState().setSourcesPanelOpen(true, 'connect');
  else {
    // The editor was busy with something else by the press (presenting, tracing a flow): read instead.
    const guide = guideOf(action);
    if (guide.kind === 'read' && guide.href) openLink(guide.href);
  }
}

/** What `action` is here: the thing itself where it can be done, the guide where it can't. */
export function offeredAction(action: EditionAction, setting: EditionSetting): OfferedAction {
  const ui = () => useUiStore.getState();
  // Opening another canvas leaves the one on screen. That is the app's ordinary path from a diagram
  // of your own; from a live session or a diagram you were given to read it would be a surprise.
  const staysPut = setting.diagramOpen && (setting.readOnly || setting.inSession);
  switch (action.id) {
    case 'quick-draft':
      // A blank diagram in the viewer is nothing to read.
      if (staysPut || !setting.canDraw) return guideOf(action);
      return { kind: 'do', label: action.label, run: leavingAbout(() => ui().requestQuickDraft()) };
    case 'connect-source':
      if (!setting.diagramOpen || setting.viewing || !setting.canDraw) return guideOf(action);
      return { kind: 'do', label: action.label, run: leavingAbout(() => void connectSource(action)) };
    case 'open-example':
      if (staysPut) return guideOf(action);
      return { kind: 'do', label: action.label, run: leavingAbout(() => ui().requestExample()) };
    case 'present-example':
      if (staysPut) return guideOf(action);
      return {
        kind: 'do',
        // Where the window can only read, the example opens in the viewer, which follows a walkthrough.
        label: setting.canDraw ? action.label : (action.readingLabel ?? action.label),
        run: leavingAbout(() => ui().requestExample({ walkthrough: true })),
      };
    case 'collaboration-settings':
      return { kind: 'do', label: action.label, run: leavingAbout(() => ui().setCollabSettingsOpen(true)) };
  }
}
