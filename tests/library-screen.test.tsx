import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDocument, createEdge, createNode } from '../src/document/factory';
import { libraryShapeOf } from '../src/document/shape';
import { setLibraryHost } from '../src/host/library';
import type { LibraryHost } from '../src/library/host';
import type { DraftDocument, DraftSummary } from '../src/document/types';
import { serializeDocument } from '../src/export/project';
import { useUiStore } from '../src/store/uiStore';
import type { DocumentSession } from '../src/store/useDocumentSession';
import { LibraryScreen } from '../src/ui/Library/LibraryScreen';
import { restoreLibrary } from '../src/ui/Library/backupActions';

vi.mock('../src/ui/Library/backupActions', async (original) => ({
  ...(await original<typeof import('../src/ui/Library/backupActions')>()),
  restoreLibrary: vi.fn(async () => ({ restored: 1, skipped: [] })),
}));

/**
 * The home screen has to work in every shape a workspace can be in — brand
 * new, a few canvases, many, searched to nothing — and it has to keep the
 * handful of names the e2e suite (and any screen reader) finds it by.
 */

function stubSession(overrides: Partial<DocumentSession> = {}): DocumentSession {
  return {
    ready: true,
    repository: null,
    durable: true,
    library: [],
    refreshLibrary: async () => {},
    openDocument: vi.fn(async () => {}),
    newDocument: vi.fn(async () => {}),
    adoptDocument: async () => {},
    keepDocuments: async (documents) => ({ kept: documents.length }),
    openShared: async () => {},
    openCollaborative: async () => false,
    makeEditableCopy: async () => {},
    closeDocument: async () => true,
    replaceWithNew: async () => {},
    resolveConflict: async () => {},
    retrySave: async () => true,
    exportUnsaved: async () => {},
    leaveWithoutSaving: async () => {},
    renameDocument: async () => {},
    duplicateDocument: async () => {},
    deleteDocument: async () => {},
    openId: null,
    projects: [],
    refreshProjects: async () => {},
    createProject: vi.fn(async () => undefined),
    renameProject: async () => {},
    deleteProject: async () => {},
    moveDocumentToProject: async () => {},
    ...overrides,
  };
}

function summary(title: string, extra: Partial<DraftSummary> = {}): DraftSummary {
  return { id: `d-${title}`, title, createdAt: 1, updatedAt: 1, nodeCount: 0, edgeCount: 0, ...extra };
}

const shaped = (): DraftSummary => {
  const a = createNode({ type: 'service', id: 'a', x: 0, y: 0 });
  const b = createNode({ type: 'database', id: 'b', x: 300, y: 0 });
  return summary('Checkout', {
    nodeCount: 2,
    edgeCount: 1,
    shape: libraryShapeOf([a, b], [createEdge({ source: 'a', target: 'b' })]),
  });
};


beforeEach(() => {
  useUiStore.setState({
    libraryBrowsing: true,
  });
});

describe('LibraryScreen — Home', () => {
  beforeEach(() => useUiStore.setState({ libraryBrowsing: false }));

  it('keeps the web sketchbook, separator and project invitation without empty navigation or search', () => {
    const { container } = render(<LibraryScreen session={stubSession()} />);
    expect(screen.getByRole('heading', { name: /A little space.*A clearer picture/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try an example' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New project' })).toBeInTheDocument();
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Search the library' })).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Starters' })).not.toBeInTheDocument();
    expect(container.querySelector('.dc-home-shelf-head')).not.toBeNull();
    expect(container.querySelectorAll('input[type="file"]')).toHaveLength(1);
  });

  it('starts a blank canvas from Quick Draft by keyboard, and a stray Enter with nothing focused starts nothing', async () => {
    const session = stubSession();
    render(<LibraryScreen session={session} />);
    // Nothing focused: a key left over from another window must not add an "Untitled diagram".
    await userEvent.keyboard('{Enter}');
    fireEvent.keyDown(document.body, { key: 'Enter', metaKey: true });
    expect(session.newDocument).not.toHaveBeenCalled();
    // Named by everything it shows, the hint included: a name that left out words on the button is
    // one a person speaking what they see cannot use.
    const start = screen.getByRole('button', { name: /^Quick Draft\b/ });
    expect(start).toHaveAccessibleName('Quick Draft No title needed. Just begin.');
    start.focus();
    await userEvent.keyboard('{Enter}');
    expect(session.newDocument).toHaveBeenCalledTimes(1);
    expect(session.newDocument).toHaveBeenCalledWith();
  });

  it('starts the retained example directly', async () => {
    const session = stubSession();
    render(<LibraryScreen session={session} />);
    await userEvent.click(screen.getByRole('button', { name: 'Try an example' }));
    expect(session.newDocument).toHaveBeenCalledWith(undefined, 'example');
  });

  it('shows Continue working and search with the first draft, hides them with the last, and walks the rows', async () => {
    const { rerender } = render(<LibraryScreen session={stubSession()} />);
    rerender(<LibraryScreen session={stubSession({ library: [shaped()] })} />);
    expect(screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent)).toEqual(expect.arrayContaining(['Continue working', 'Projects']));
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    screen.getByRole('button', { name: /^Quick Draft\b/ }).focus();
    await userEvent.keyboard('{ArrowDown}');
    expect(screen.getByRole('button', { name: /^Checkout\b/ })).toHaveFocus();
    await userEvent.keyboard('{ArrowDown}');
    expect(screen.getByRole('button', { name: 'New project' })).toHaveFocus();
    await userEvent.keyboard('{ArrowUp}{ArrowUp}');
    expect(screen.getByRole('button', { name: /^Quick Draft\b/ })).toHaveFocus();
    rerender(<LibraryScreen session={stubSession()} />);
    expect(screen.queryByRole('heading', { name: 'Continue working' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Search the library' })).not.toBeInTheDocument();
  });

  // Was: a tile said "Checkout and Billing", worked out from the drawing, and its Rename asked about
  // an "Untitled diagram", which looked like some other one.
  it('renames a diagram by the name on its tile, ready to be typed over, and leaves it alone when nothing was typed', async () => {
    const untitled = summary('Untitled diagram', { nodeCount: 2 });
    const entry = { id: untitled.id, root: 'browser', origin: 'browser' as const, name: untitled.title, updatedAt: 1, available: true, revision: 'r', derivedState: 'fresh' as const, meta: {}, facts: { suggestion: 'Checkout and Billing' } };
    const snapshot = { entries: [entry], projects: [], collections: [], coverage: [], readOnly: false };
    setLibraryHost({ snapshot: () => snapshot, subscribe: () => () => {}, entry: () => entry, preview: async () => null, close: () => {} } as unknown as LibraryHost);
    const renameDocument = vi.fn(async () => {});
    try {
      render(<LibraryScreen session={stubSession({ library: [untitled], renameDocument })} />);
      const rename = async () => {
        await userEvent.click(screen.getByRole('button', { name: 'Rename Checkout and Billing' }));
        return within(await screen.findByRole('dialog', { name: 'Rename' })).getByRole<HTMLInputElement>('textbox');
      };
      const field = await rename();
      expect(field).toHaveFocus();
      expect(field.value.slice(field.selectionStart!, field.selectionEnd!)).toBe('Checkout and Billing');
      await userEvent.keyboard('{Enter}');
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(renameDocument).not.toHaveBeenCalled();

      await rename();
      await userEvent.keyboard('Storefront{Enter}');
      expect(renameDocument).toHaveBeenCalledWith(untitled.id, 'Storefront');
    } finally {
      setLibraryHost(null);
    }
  });

  it('creates a browser project from the empty invitation', async () => {
    const session = stubSession();
    render(<LibraryScreen session={session} />);
    screen.getByRole('button', { name: /^Quick Draft\b/ }).focus();
    await userEvent.keyboard('{ArrowDown}');
    expect(screen.getByRole('button', { name: 'New project' })).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    const dialog = await screen.findByRole('dialog', { name: 'New project' });
    await userEvent.type(within(dialog).getByRole('textbox'), 'Payments');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create' }));
    expect(session.createProject).toHaveBeenCalledWith('Payments');
  });
});

describe('LibraryScreen — dropped files', () => {
  it('says nothing of bringing an older file up to date: an upgrade is no repair', async () => {
    // Every valid older export said "Imported with repairs: Upgraded document format from v25 to
    // v34." and looked damaged, while the same diagram opened from the Library said nothing.
    const notify = vi.fn();
    const original = useUiStore.getState().notify;
    useUiStore.setState({ notify });
    try {
      const adoptDocument = vi.fn(async () => {});
      const { container } = render(<LibraryScreen session={stubSession({ adoptDocument })} />);
      const older = {
        format: 'draft-canvas',
        version: 1,
        metadata: { id: 'older', title: 'Older', createdAt: 1, updatedAt: 2 },
        nodes: [{ id: 'a', type: 'service', x: 100, y: 100, width: 160, height: 70, z: 0, text: 'A' }],
        edges: [],
        viewport: { x: 0, y: 0, zoom: 1 },
      };
      const file = new File([JSON.stringify(older)], 'older.draftcanvas', { type: 'application/json' });
      fireEvent.drop(container.firstElementChild!, { dataTransfer: { types: ['Files'], files: [file] } });
      await vi.waitFor(() => expect(adoptDocument).toHaveBeenCalledTimes(1));
      expect(notify.mock.calls.map(([message]) => message).join('\n')).not.toMatch(/repairs|Upgraded document format/);
    } finally {
      useUiStore.setState({ notify: original });
    }
  });

  it('takes in every file of a drop, opens none of them, and says which it could not', async () => {
    const notify = vi.fn();
    const original = useUiStore.getState().notify;
    useUiStore.setState({ notify });
    try {
      const adoptDocument = vi.fn(async () => {});
      const keepDocuments = vi.fn(async (documents: readonly DraftDocument[]) => ({ kept: documents.length }));
      const { container } = render(<LibraryScreen session={stubSession({ adoptDocument, keepDocuments })} />);
      const diagram = (title: string) => new File([serializeDocument(createDocument(title))], `${title}.draftcanvas`);
      fireEvent.drop(container.firstElementChild!, { dataTransfer: { types: ['Files'], files: [diagram('Orders'), new File(['Buy milk'], 'notes.txt'), diagram('Billing')] } });
      await vi.waitFor(() => expect(notify).toHaveBeenCalled());
      expect(keepDocuments.mock.calls[0]![0].map((document) => document.metadata.title)).toEqual(['Orders', 'Billing']);
      expect(adoptDocument).not.toHaveBeenCalled();
      expect(notify).toHaveBeenCalledWith(expect.stringMatching(/^Imported 2 diagrams into the Library\. “notes\.txt” isn’t a diagram\./), 'error');
      expect(container.querySelector<HTMLInputElement>('input[type="file"]')!.multiple).toBe(true);

      // Two charts that left out the same thing: said once, as it is for one.
      const chart = (name: string) => new File(['flowchart LR\nA --> B\nstyle A fill:#f9f'], name);
      fireEvent.drop(container.firstElementChild!, { dataTransfer: { types: ['Files'], files: [chart('one.mmd'), chart('two.mmd')] } });
      await vi.waitFor(() => expect(notify).toHaveBeenCalledWith('Imported — 1 thing Mermaid said that Draft Canvas doesn’t draw: style.'));
      expect(notify.mock.calls.filter(([message]) => String(message).includes('Mermaid said'))).toHaveLength(1);
    } finally {
      useUiStore.setState({ notify: original });
    }
  });

  // #172: an empty browser has no Restore button, and a backup read as a diagram was "not valid JSON".
  it('restores a backup ZIP dropped on a first-run Home instead of importing it as a diagram', async () => {
    const adoptDocument = vi.fn(async () => {});
    const refreshLibrary = vi.fn(async () => {});
    const repository = {} as NonNullable<DocumentSession['repository']>;
    const { container } = render(<LibraryScreen session={stubSession({ repository, adoptDocument, refreshLibrary })} />);
    const backup = new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04])], 'draft-canvas-backup.zip', { type: 'application/zip' });

    fireEvent.drop(container.firstElementChild!, { dataTransfer: { types: ['Files'], files: [backup] } });
    await vi.waitFor(() => expect(refreshLibrary).toHaveBeenCalled());
    expect(vi.mocked(restoreLibrary).mock.calls[0]!.slice(0, 2)).toEqual([repository, backup]);
    expect(adoptDocument).not.toHaveBeenCalled();
    expect(container.querySelector<HTMLInputElement>('input[type="file"]')!.accept).toContain('.zip');
  });
});

describe('LibraryScreen — the local-first line', () => {
  it('is one line until asked, then says the honest part', async () => {
    render(<LibraryScreen session={stubSession({ library: [shaped()] })} />);

    const toggle = screen.getByRole('button', { name: /Stored on this device/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText(/Clearing this browser/)).not.toBeInTheDocument();

    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(/Clearing this browser/)).toBeInTheDocument();
    expect(screen.getByText(/works offline/)).toBeInTheDocument();
  });

  it('becomes the warning, already open, when storage is not durable', () => {
    render(<LibraryScreen session={stubSession({ durable: false })} />);
    const toggle = screen.getByRole('button', { name: /blocking local storage/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(/lost when this tab closes/)).toBeInTheDocument();
  });

  it('says nothing about storage before storage is known', () => {
    render(<LibraryScreen session={stubSession({ ready: false })} />);
    expect(screen.getByText('Opening local storage…')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Stored on this device/ })).not.toBeInTheDocument();
  });
});
