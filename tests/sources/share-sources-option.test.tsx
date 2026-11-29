import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DraftDocument } from '../../src/document/types';

/**
 * The one question about source references, asked where something leaves the editor: a live
 * session, a share link, an editable picture, a download for docs and an exported file. Off every
 * time for the first four; on for the file, which is the person's own copy. Asked only of a diagram
 * that cites or lists a source; and what is ticked is what is set.
 */

const prefs = new Map<string, string>();
vi.mock('../../src/lib/preferences', () => ({
  readPreference: (key: string) => prefs.get(key) ?? null,
  writePreference: (key: string, value: string) => void prefs.set(key, value),
  removePreference: (key: string) => void prefs.delete(key),
}));

const sent = vi.hoisted(() => ({
  link: vi.fn(async (..._args: unknown[]) => true),
  png: vi.fn(async (..._args: unknown[]) => {}),
  svg: vi.fn(async (..._args: unknown[]) => {}),
  file: vi.fn(async (..._args: unknown[]) => {}),
  secure: vi.fn(async (..._args: unknown[]) => {}),
  bundle: vi.fn(async (..._args: unknown[]) => {}),
  host: vi.fn((..._args: unknown[]) => ({})),
  toggle: vi.fn((..._args: unknown[]) => {}),
}));
vi.mock('../../src/share', async (original) => ({ ...(await original<typeof import('../../src/share')>()), copyShareLink: sent.link }));
vi.mock('../../src/export', async (original) => ({
  ...(await original<typeof import('../../src/export')>()),
  exportPngFile: sent.png,
  exportSvgFile: sent.svg,
  exportProjectFile: sent.file,
  exportSecureProjectFile: sent.secure,
}));
vi.mock('../../src/export/docs/bundle', async (original) => ({ ...(await original<typeof import('../../src/export/docs/bundle')>()), downloadDocsBundle: sent.bundle }));
vi.mock('../../src/store/collabBridge', async (original) => ({ ...(await original<typeof import('../../src/store/collabBridge')>()), startHosting: sent.host, setSessionSharesSources: sent.toggle }));
vi.mock('../../src/collab/connect', async (original) => ({ ...(await original<typeof import('../../src/collab/connect')>()), peerConnectionsAvailable: () => true }));
vi.mock('../../src/ui/collab/lobbyStore', async (original) => ({ ...(await original<typeof import('../../src/ui/collab/lobbyStore')>()), openLobby: vi.fn() }));

const { hasSourceReferences } = await import('../../src/document/sources');
const { COLLAB_AT_REST, useCollabStore } = await import('../../src/store/collabStore');
const { useEditorStore } = await import('../../src/store/editorStore');
const { useUiStore } = await import('../../src/store/uiStore');
const { CollaborateDialog } = await import('../../src/ui/collab/CollaborateDialog');
const { ExportDialog } = await import('../../src/ui/Editor/ExportDialog');
const { PersonalityProvider } = await import('../../src/ui/personality/PersonalityProvider');
const { ThemeProvider } = await import('../../src/ui/theme/ThemeProvider');
const { shopDocument } = await import('./panel-support');

const SOURCE = { id: 'src_shop', name: 'shop' };
const LABEL = 'Include source references';
const ABOUT = 'File paths and names from your source. Off: they stay on this device.';

function cited(): DraftDocument {
  const file = shopDocument();
  return { ...file, sources: [SOURCE], nodes: file.nodes.map((node) => (node.id === 'orders' ? { ...node, evidence: [{ path: 'docker-compose.yml', symbol: 'orders', basis: 'observed' as const, source: SOURCE.id }] } : node)) };
}

function open(document: DraftDocument) {
  useEditorStore.setState({ document, path: [], outer: null, selection: { nodes: [], edges: [] }, selectedFlowId: null, history: { past: [], future: [] }, revision: 0 });
}

const exportDialog = () =>
  render(
    <ThemeProvider>
      <PersonalityProvider>
        <ExportDialog />
      </PersonalityProvider>
    </ThemeProvider>,
  );
const option = () => screen.queryByRole('checkbox', { name: LABEL });
const mode = (user: ReturnType<typeof userEvent.setup>, name: RegExp) => user.click(screen.getByRole('radio', { name }));

beforeEach(() => {
  prefs.clear();
  for (const call of Object.values(sent)) call.mockClear();
  useCollabStore.setState(COLLAB_AT_REST);
  useUiStore.setState({ exportOpen: true, exportSelectionRequested: false, shareFromHere: false, exportModeRequest: null, collabOpen: false, toasts: [] });
  open(cited());
});

afterEach(cleanup);

describe('a diagram that cites no source', () => {
  it('is never asked, anywhere something is shared', async () => {
    const user = userEvent.setup();
    open(shopDocument());
    const dialog = exportDialog();
    for (const name of [/Share a link/, /Save an editable file/, /Save an image/, /Use in a README/]) {
      await mode(user, name);
      if (/image/.test(String(name))) {
        const editable = screen.getByRole('checkbox', { name: 'Editable' });
        if (!(editable as HTMLInputElement).checked) await user.click(editable);
      }
      expect(option()).toBeNull();
    }
    dialog.unmount();
    render(<CollaborateDialog />);
    expect(option()).toBeNull();
  });
});

describe('a share link', () => {
  it('leaves references out unless asked, and carries them when asked', async () => {
    const user = userEvent.setup();
    exportDialog();
    await mode(user, /Share a link/);
    expect(option()).not.toBeChecked();
    expect(screen.getByText(ABOUT)).toBeVisible();
    await user.click(screen.getByRole('checkbox', { name: /Require a passphrase/ }));
    await user.click(screen.getByRole('button', { name: 'Copy share link' }));
    expect(sent.link.mock.calls.at(-1)![5]).toMatchObject({ sources: false });
    await user.click(option()!);
    await user.click(screen.getByRole('button', { name: /Copy (share )?link/ }));
    expect(sent.link.mock.calls.at(-1)![5]).toMatchObject({ sources: true });
  });
});

describe('an editable picture', () => {
  it('is asked only when the picture carries the diagram, and is off until ticked', async () => {
    const user = userEvent.setup();
    exportDialog();
    await mode(user, /Save an image/);
    const editable = screen.getByRole('checkbox', { name: 'Editable' });
    if ((editable as HTMLInputElement).checked) await user.click(editable);
    expect(option()).toBeNull();
    await user.click(editable);
    expect(option()).not.toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Export PNG' }));
    expect(sent.png.mock.calls.at(-1)![1]).toMatchObject({ editableSources: false });
    expect(hasSourceReferences((sent.png.mock.calls.at(-1)![1] as { editable: DraftDocument }).editable)).toBe(true);
  });

  it('carries them when ticked', async () => {
    const user = userEvent.setup();
    prefs.set('export-image-format', 'svg');
    exportDialog();
    await mode(user, /Save an image/);
    const editable = screen.getByRole('checkbox', { name: 'Editable' });
    if (!(editable as HTMLInputElement).checked) await user.click(editable);
    await user.click(option()!);
    await user.click(screen.getByRole('button', { name: 'Export SVG' }));
    expect(sent.svg.mock.calls.at(-1)![1]).toMatchObject({ editableSources: true });
  });
});

describe('a download for docs', () => {
  it('leaves references out of the copy in the archive unless asked', async () => {
    const user = userEvent.setup();
    exportDialog();
    await mode(user, /Use in a README/);
    expect(await screen.findByRole('checkbox', { name: LABEL })).not.toBeChecked();
    await user.click(await screen.findByRole('button', { name: 'Download for docs' }));
    expect(sent.bundle.mock.calls.at(-1)![2]).toEqual({ sources: false });
    await user.click(option()!);
    await user.click(screen.getByRole('button', { name: 'Download for docs' }));
    expect(sent.bundle.mock.calls.at(-1)![2]).toEqual({ sources: true });
  });
});

describe('an exported file', () => {
  it('keeps everything unless the person unticks it: it is their own copy', async () => {
    const user = userEvent.setup();
    const before = useEditorStore.getState().document;
    exportDialog();
    await mode(user, /Save an editable file/);
    expect(option()).toBeChecked();
    expect(screen.getByText(ABOUT)).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Export file' }));
    const whole = sent.file.mock.calls.at(-1)![0] as DraftDocument;
    expect(hasSourceReferences(whole)).toBe(true);
    expect(whole.sources).toEqual([SOURCE]);
    expect(whole.nodes.map((node) => node.id)).toEqual(before.nodes.map((node) => node.id));
  });

  it('leaves references out of that copy when unticked, never changes the diagram, and is on again the next time', async () => {
    const user = userEvent.setup();
    const dialog = exportDialog();
    await mode(user, /Save an editable file/);
    await user.click(option()!);
    await user.click(screen.getByRole('button', { name: 'Export file' }));
    const plain = sent.file.mock.calls.at(-1)![0] as DraftDocument;
    expect(hasSourceReferences(plain)).toBe(false);
    expect(plain.sources).toBeUndefined();
    expect(hasSourceReferences(useEditorStore.getState().document)).toBe(true);
    // The export closes the dialog; opened again, the file is whole again.
    dialog.unmount();
    useUiStore.setState({ exportOpen: true });
    exportDialog();
    expect(option()).toBeChecked();
  });

  it('is a choice of its own: ticking a link’s option does not decide the file’s, nor the other way', async () => {
    const user = userEvent.setup();
    exportDialog();
    await mode(user, /Save an editable file/);
    await user.click(option()!);
    await mode(user, /Share a link/);
    expect(option()).not.toBeChecked();
    await user.click(option()!);
    await mode(user, /Save an editable file/);
    expect(option()).not.toBeChecked();
  });
});

describe('a live session', () => {
  it('starts without references unless the owner ticked the option', async () => {
    const user = userEvent.setup();
    const first = render(<CollaborateDialog />);
    expect(option()).not.toBeChecked();
    expect(screen.getByText(ABOUT)).toBeVisible();
    await user.type(screen.getByRole('textbox', { name: /name/i }), 'Owner');
    await user.click(screen.getByRole('button', { name: 'Start session' }));
    expect(sent.host).toHaveBeenLastCalledWith({ name: 'Owner', shareSources: false });
    first.unmount();
    render(<CollaborateDialog />);
    // Not remembered from one session to the next.
    expect(option()).not.toBeChecked();
    await user.click(option()!);
    await user.click(screen.getByRole('button', { name: 'Start session' }));
    expect(sent.host).toHaveBeenLastCalledWith({ name: 'Owner', shareSources: true });
  });

  it('lets the owner turn it on later, and says it is from now on', async () => {
    const user = userEvent.setup();
    useCollabStore.setState({ ...COLLAB_AT_REST, role: 'host', status: 'live', selfName: 'Owner', sharesSources: false });
    render(<CollaborateDialog />);
    const section = screen.getByRole('region', { name: 'Source references' });
    expect(within(section).getByRole('checkbox', { name: LABEL })).not.toBeChecked();
    expect(section).toHaveTextContent('From now on. What was already sent stays sent.');
    await user.click(within(section).getByRole('checkbox', { name: LABEL }));
    expect(sent.toggle).toHaveBeenLastCalledWith(true);
  });
});
