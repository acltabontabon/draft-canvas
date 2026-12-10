import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PRODUCT } from '../src/product';
import { __setReleaseNotesForTests } from '../src/releases/notes';
import { applicableReleases, PRODUCT_RELEASES } from '../src/releases/productReleases';
import type { ProductRelease, ReleaseNotes } from '../src/releases/types';
import { useUiStore } from '../src/store/uiStore';
import { AboutExperience } from '../src/ui/About';
import { AboutDialog } from '../src/ui/common/AboutDialog';

/*
 * What's New, Release History and a release's own page: three of the places in the one About
 * dialog. One dialog, never a dialog on a dialog; three sections a press apart in its heading; a
 * release's page goes back to whichever section opened it, where that section was left. Driven
 * the way a person would, over a small history with a release of every size in it.
 */

const HISTORY: ProductRelease[] = [
  {
    version: '2.1.0-beta.1',
    date: '2026-12-20',
    summary: 'A preview of what is next.',
    highlights: [{ title: 'Something early', description: 'Tried here first.' }],
    counts: { added: 1 },
  },
  {
    version: '2.0.0',
    date: '2026-12-01',
    summary: 'A viewer for reading. A library that searches.',
    introduction: 'Diagrams open to read where there is no room to draw.',
    illustration: 'history',
    highlights: [
      { title: 'A viewer', description: 'Read a diagram in any window.' },
      { title: 'Search the library', description: 'Find a shape in any diagram.' },
    ],
    counts: { added: 12, changed: 4, fixed: 9 },
    changelogUrl: 'https://github.com/acltabontabon/draft-canvas/blob/main/CHANGELOG.md#200---2026-12-01',
  },
  { version: '1.22.1', date: '2026-11-27', highlights: [{ title: 'Outage follows loops', description: 'What lies beyond a loop is no longer called quiet.' }], counts: { changed: 1, fixed: 17 } },
  {
    version: '1.22.0',
    date: '2026-11-26',
    summary: 'Every version of your diagram, in a style of your own.',
    introduction: 'Each diagram now keeps its history.',
    highlights: [{ title: 'History', description: 'Scrub back, compare and restore.' }, { title: 'A style of your own' }],
    counts: { added: 8, changed: 6, fixed: 4, removed: 1 },
  },
  { version: '1.21.1', date: '2026-11-23', highlights: [], counts: { fixed: 1 } },
  { version: '1.21.0', date: '2026-11-22', summary: 'Take a shape down.', highlights: [{ title: 'Outage', description: 'Read what fails.' }], counts: { added: 3 } },
  { version: '1.20.0', date: '2026-11-16', summary: 'Draw sequences.', highlights: [{ title: 'Sequence diagrams' }], counts: { added: 12 } },
  { version: '1.0.0', date: '2025-09-12', summary: 'The first stable release.', highlights: [{ title: 'Flows' }] },
  { version: '0.1.0', highlights: [{ title: 'The first release meant for real use.' }] },
];

const NOTES: ReleaseNotes = {
  '2.0.0': [
    { platform: 'shared', body: '#### Added\n\n- **A viewer** — read a diagram in any window. See [Where you can edit](docs/guides/viewing.md).\n\n#### Fixed\n\n- A saga keeps its compensation arrow.' },
    { platform: 'web', body: '#### Changed\n\n- The offline app updates sooner.' },
  ],
  '1.22.1': [{ platform: 'shared', body: '#### Fixed\n\n- **Outage follows loops** — what lies beyond a loop is no longer called quiet.' }],
  '1.22.0': [{ platform: 'shared', body: '#### Added\n\n- **History** — scrub back, compare and restore.' }],
  '1.21.1': [{ platform: 'shared', body: '#### Fixed\n\n- One small thing about junction labels.' }],
  '0.1.0': [{ body: '### Added\n\n- The canvas.' }],
};

/** The dialog as a copy running `installed` would show it. */
function open(installed: string, section: 'about' | 'whats-new' | 'history' = 'whats-new', channel: 'stable' | 'preview' = 'stable') {
  useUiStore.setState({ aboutOpen: true, aboutView: section });
  return render(<AboutExperience installed={installed} channel={channel} releases={applicableReleases(installed, HISTORY)} support={null} />);
}

const sections = () => screen.getByRole('navigation', { name: 'About' });
const goTo = (user: ReturnType<typeof userEvent.setup>, name: RegExp) => user.click(within(sections()).getByRole('button', { name }));
const scroller = () => document.querySelector<HTMLElement>('.dc-about-view')!;
const row = (version: string) => document.querySelector<HTMLElement>(`[data-release="${version}"]`)!;

beforeEach(() => {
  __setReleaseNotesForTests(NOTES);
  useUiStore.setState({ aboutOpen: true, aboutView: 'about', updateReady: false, lastSeenProductRelease: '0.1.0' });
});

afterEach(() => {
  __setReleaseNotesForTests(null);
});

describe('What’s New', () => {
  it('a major release leads as an occasion: its number, headline, introduction, drawing and its chapters', () => {
    const { baseElement } = open('2.0.0');
    const title = screen.getByRole('heading', { name: 'What’s new in version 2.0.0' });
    expect(title).toHaveTextContent('2.0');
    expect(title.closest('[data-kind]')).toHaveAttribute('data-kind', 'major');
    expect(screen.getByText('A viewer for reading. A library that searches.')).toBeInTheDocument();
    expect(screen.getByText('Diagrams open to read where there is no room to draw.')).toBeInTheDocument();
    expect(baseElement.querySelector('.dc-release-opening svg')).not.toBeNull();
    // 2.0 is told as an edition (`tests/whats-new-edition.test.tsx`): its stories as chapters, in
    // place of the list of highlights, which stay in its own notes.
    expect(screen.getAllByRole('tab')).toHaveLength(5);
    expect(screen.queryByText('Read a diagram in any window.')).toBeNull();
    expect(screen.getByText('12 additions, 4 changes, 9 fixes')).toBeInTheDocument();
    expect(screen.getByText(/December 1, 2026/)).toHaveTextContent('Installed');
  });

  it('a minor release leads the same way, set smaller, and with no drawing where it named none', () => {
    const { baseElement } = open('1.22.0');
    expect(screen.getByRole('heading', { name: 'What’s new in version 1.22.0' }).closest('[data-kind]')).toHaveAttribute('data-kind', 'minor');
    expect(screen.getByText('Every version of your diagram, in a style of your own.')).toBeInTheDocument();
    expect(baseElement.querySelector('.dc-release-opening svg')).toBeNull();
    // A highlight with only a name is its name: no empty sentence under it.
    expect(screen.getByText('A style of your own').closest('li')!.querySelector('p')).toBeNull();
  });

  it('a patch says what it added, then the release it is part of', () => {
    open('1.22.1');
    const patch = screen.getByRole('heading', { name: 'Version 1.22.1' });
    expect(patch.closest('section')).toHaveTextContent('Outage follows loops');
    expect(patch.closest('section')).toHaveTextContent('Installed');
    expect(screen.getByRole('heading', { name: 'Part of version 1.22.0' })).toBeInTheDocument();
    // The patch comes first on the page: it is what is new.
    expect(patch.compareDocumentPosition(screen.getByRole('heading', { name: 'Part of version 1.22.0' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('a patch with nothing to tell still shows the release it is part of, and invents nothing', () => {
    const { baseElement } = open('1.21.1');
    expect(screen.getByRole('heading', { name: 'What’s new in version 1.21.0' })).toBeInTheDocument();
    expect(baseElement.querySelector('.dc-whats-new-since')).toBeNull();
  });

  it('a preview leads with itself and says it is one', () => {
    open('2.1.0-beta.1', 'whats-new', 'preview');
    const title = screen.getByRole('heading', { name: 'What’s new in version 2.1.0-beta.1' });
    expect(title).toHaveTextContent('2.1');
    expect(title).toHaveTextContent('beta 1');
    expect(screen.getByText(/December 20, 2026/)).toHaveTextContent('Preview');
  });

  it('never shows a release newer than the one installed', async () => {
    const { baseElement } = open('1.22.0');
    expect(baseElement.textContent).not.toContain('A viewer');
    await goTo(userEvent.setup(), /History/);
    expect(row('1.22.0')).not.toBeNull();
    expect(row('2.0.0')).toBeNull();
    expect(row('2.1.0-beta.1')).toBeNull();
  });

  it('this build leads with a release of its own, and never one ahead of it', async () => {
    __setReleaseNotesForTests(null);
    useUiStore.setState({ aboutOpen: true, aboutView: 'whats-new' });
    const { baseElement } = render(<AboutDialog />);
    const shown = applicableReleases(PRODUCT.version);
    const leading = screen.getAllByRole('heading', { level: 3 })[0]!.getAttribute('aria-label') ?? '';
    expect(leading.toLowerCase().endsWith(`version ${shown[0]!.version}`.toLowerCase())).toBe(true);
    for (const release of PRODUCT_RELEASES) {
      if (!shown.includes(release)) expect(baseElement.querySelector(`[data-release="${release.version}"]`)).toBeNull();
    }
  });

  it('reading it is what marks the release seen, however it was reached', async () => {
    const user = userEvent.setup();
    open('2.0.0', 'about');
    expect(within(sections()).getByRole('button', { name: /What’s New, new/ })).toBeInTheDocument();
    expect(useUiStore.getState().lastSeenProductRelease).toBe('0.1.0');
    await goTo(user, /What’s New/);
    expect(useUiStore.getState().lastSeenProductRelease).toBe(PRODUCT.version);
  });

  it('lists a few earlier releases and the way to all of them', async () => {
    const user = userEvent.setup();
    open('2.0.0');
    const earlier = screen.getByRole('region', { name: 'Before this' });
    expect(Array.from(earlier.querySelectorAll('[data-release]')).map((one) => one.getAttribute('data-release'))).toEqual(['1.22.1', '1.22.0', '1.21.1']);
    await user.click(within(earlier).getByRole('button', { name: /All releases/ }));
    expect(screen.getByRole('dialog', { name: 'Release History' })).toBeInTheDocument();
  });

  it('with no releases to tell of, says so plainly', () => {
    useUiStore.setState({ aboutOpen: true, aboutView: 'whats-new' });
    render(<AboutExperience installed="0.0.1" channel="stable" releases={[]} support={null} />);
    expect(screen.getByRole('heading', { name: 'Nothing to tell yet' })).toBeInTheDocument();
    expect(screen.getByText('Version 0.0.1 has no release notes of its own.')).toBeInTheDocument();
  });
});

describe('a release’s own page', () => {
  it('reads as an article: opening, what changed by kind, who it is for, and where it came from', async () => {
    const user = userEvent.setup();
    open('2.0.0');
    await user.click(screen.getByRole('button', { name: /Read the full release notes/ }));
    const dialog = screen.getByRole('dialog', { name: 'Version 2.0.0 release notes' });
    expect(within(dialog).getByRole('heading', { name: 'version 2.0.0' })).toHaveFocus();
    expect(within(dialog).getByText('12 new')).toBeInTheDocument();
    expect(within(dialog).getByRole('region', { name: 'In short' })).toHaveTextContent('A viewer');
    // The notes, by kind, with each change's name apart from what it does.
    expect(within(dialog).getByRole('heading', { name: /^New/ })).toBeInTheDocument();
    expect(within(dialog).getByRole('heading', { name: /^Fixed/ })).toBeInTheDocument();
    expect(within(dialog).getByText('A saga keeps its compensation arrow.')).toBeInTheDocument();
    expect(within(dialog).getByText('Web and desktop')).toBeInTheDocument();
    expect(within(dialog).getByText('Web')).toBeInTheDocument();
    // A guide linked from the changelog is the published guide, opened outside the app.
    const guide = within(dialog).getByRole('link', { name: /Where you can edit/ });
    expect(guide).toHaveAttribute('href', 'https://draftcanvas.dev/docs/viewing/');
    expect(guide).toHaveAttribute('target', '_blank');
    expect(guide).toHaveAttribute('rel', 'noreferrer');
    expect(within(dialog).getByRole('link', { name: /Version 2\.0\.0 in the changelog on GitHub/ })).toHaveAttribute('href', HISTORY[1]!.changelogUrl);
    // Still one dialog, and no accordion in it.
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(dialog.querySelectorAll('details')).toHaveLength(0);
  });

  it('a short release reads as complete', async () => {
    const user = userEvent.setup();
    open('2.0.0', 'history');
    await user.click(row('1.21.1'));
    const dialog = screen.getByRole('dialog', { name: 'Version 1.21.1 release notes' });
    expect(within(dialog).getByText('1 fixed')).toBeInTheDocument();
    expect(within(dialog).getByText('One small thing about junction labels.')).toBeInTheDocument();
    expect(within(dialog).queryByRole('region', { name: 'In short' })).not.toBeInTheDocument();
  });

  it('an old release, written before notes were sorted by platform, still reads well', async () => {
    const user = userEvent.setup();
    open('2.0.0', 'history');
    await user.click(row('0.1.0'));
    const dialog = screen.getByRole('dialog', { name: 'Version 0.1.0 release notes' });
    expect(within(dialog).getByText('The canvas.')).toBeInTheDocument();
    expect(within(dialog).queryByText('Web and desktop')).not.toBeInTheDocument();
    // No date was recorded, so none is shown.
    expect(dialog.querySelector('.dc-release-when')).toBeNull();
  });

  it('a release with highlights and no notes behind it shows what it has', async () => {
    const user = userEvent.setup();
    open('2.0.0', 'history');
    await user.click(row('1.0.0'));
    const dialog = screen.getByRole('dialog', { name: 'Version 1.0.0 release notes' });
    expect(within(dialog).getByText('The first stable release.')).toBeInTheDocument();
    expect(within(dialog).getByRole('region', { name: 'In short' })).toHaveTextContent('Flows');
  });

  it('opens with the bundled notes of this build, with no network', async () => {
    __setReleaseNotesForTests(null);
    const user = userEvent.setup();
    useUiStore.setState({ aboutOpen: true, aboutView: 'history' });
    render(<AboutDialog />);
    await user.click(row('1.0.0'));
    await waitFor(() => expect(document.querySelector('.dc-article')).not.toBeNull());
  });

  it('turns to the next and the previous release without leaving the page', async () => {
    const user = userEvent.setup();
    open('2.0.0', 'history');
    await user.click(row('1.22.0'));
    const turn = screen.getByRole('navigation', { name: 'Neighbouring releases' });
    await user.click(within(turn).getByRole('button', { name: /Older 1\.21\.1/ }));
    expect(screen.getByRole('dialog', { name: 'Version 1.21.1 release notes' })).toBeInTheDocument();
    await user.click(within(screen.getByRole('navigation', { name: 'Neighbouring releases' })).getByRole('button', { name: /Newer 1\.22/ }));
    expect(screen.getByRole('dialog', { name: 'Version 1.22.0 release notes' })).toBeInTheDocument();
    // The newest has nothing newer; the oldest nothing older.
    await user.click(screen.getByRole('button', { name: 'Back to Release History' }));
    await user.click(row('2.0.0'));
    expect(screen.queryByRole('button', { name: /Newer/ })).not.toBeInTheDocument();
  });
});

describe('Release History', () => {
  it('is every release in order, by month, with the installed one marked', () => {
    open('2.0.0', 'history');
    expect(screen.getByRole('heading', { name: 'Release History' })).toBeInTheDocument();
    expect(screen.getByText('8 releases since September 2025.')).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 4 }).map((heading) => heading.textContent)).toEqual(['December 2026', 'November 2026', 'September 2025', 'Not dated']);
    expect(Array.from(document.querySelectorAll('[data-release]')).map((one) => one.getAttribute('data-release'))).toEqual(['2.0.0', '1.22.1', '1.22.0', '1.21.1', '1.21.0', '1.20.0', '1.0.0', '0.1.0']);
    expect(row('2.0.0')).toHaveTextContent('Installed');
    expect(row('2.0.0')).toHaveAttribute('data-kind', 'major');
    expect(row('1.22.0')).toHaveAttribute('data-kind', 'minor');
    expect(row('1.22.1')).toHaveAttribute('data-kind', 'patch');
    expect(document.querySelectorAll('[data-installed]')).toHaveLength(1);
    // A release with no words of its own is called by what it counts.
    expect(row('1.21.1')).toHaveTextContent('1 fix');
  });

  it('marks a preview as one, and says nothing is the latest', () => {
    const { baseElement } = open('2.1.0-beta.1', 'history', 'preview');
    expect(row('2.1.0-beta.1')).toHaveTextContent('Preview');
    expect(row('2.1.0-beta.1')).toHaveTextContent('Installed');
    expect(screen.getByText('Version 2.1.0-beta.1, Preview channel')).toBeInTheDocument();
    expect(baseElement.textContent).not.toMatch(/latest|up to date/i);
  });

  it('searches titles, dates and the notes themselves, and explains a match the row does not show', async () => {
    const user = userEvent.setup();
    open('2.0.0', 'history');
    const search = screen.getByRole('searchbox', { name: 'Search releases' });
    await user.type(search, 'compensation');
    expect(Array.from(document.querySelectorAll('[data-release]')).map((one) => one.getAttribute('data-release'))).toEqual(['2.0.0']);
    expect(row('2.0.0')).toHaveTextContent('A saga keeps its compensation arrow.');
    expect(screen.getByRole('status')).toHaveTextContent('1 of 8');

    await user.clear(search);
    await user.type(search, 'november 1.22');
    expect(Array.from(document.querySelectorAll('[data-release]')).map((one) => one.getAttribute('data-release'))).toEqual(['1.22.1', '1.22.0']);
  });

  it('a search with no match says so and offers the way out', async () => {
    const user = userEvent.setup();
    open('2.0.0', 'history');
    await user.type(screen.getByRole('searchbox'), 'zzzz');
    expect(screen.getByText('No release mentions “zzzz”.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear the search' }));
    expect(screen.getByRole('searchbox')).toHaveValue('');
    expect(document.querySelectorAll('[data-release]')).toHaveLength(8);
  });

  it('walks the releases with the arrow keys, from the search and back', async () => {
    const user = userEvent.setup();
    open('2.0.0', 'history');
    const search = screen.getByRole('searchbox');
    search.focus();
    await user.keyboard('{ArrowDown}');
    expect(row('2.0.0')).toHaveFocus();
    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(row('1.22.0')).toHaveFocus();
    await user.keyboard('{End}');
    expect(row('0.1.0')).toHaveFocus();
    await user.keyboard('{Home}{ArrowUp}');
    expect(search).toHaveFocus();
    await user.keyboard('{ArrowDown}{Enter}');
    expect(screen.getByRole('dialog', { name: 'Version 2.0.0 release notes' })).toBeInTheDocument();
  });

  it('stays a plain list at a long history', () => {
    const many: ProductRelease[] = Array.from({ length: 400 }, (_, index) => ({
      version: `3.${400 - index}.0`,
      date: `20${40 - Math.floor(index / 12)}-${String(12 - (index % 12)).padStart(2, '0')}-01`,
      summary: `Release ${index}`,
      highlights: [],
    }));
    useUiStore.setState({ aboutOpen: true, aboutView: 'history' });
    const { baseElement } = render(<AboutExperience installed="3.400.0" channel="stable" releases={many} support={null} />);
    expect(baseElement.querySelectorAll('[data-release]')).toHaveLength(400);
    expect(baseElement.querySelectorAll('.dc-chronicle-month')).toHaveLength(400);
    // A row is its mark, number, title and date: nothing per row that grows with the notes.
    expect(row('3.1.0').querySelectorAll('*').length).toBeLessThan(10);
  });
});

describe('moving about', () => {
  it('the three sections are a press apart, and the dialog is named for the one on screen', async () => {
    const user = userEvent.setup();
    open('2.0.0', 'about');
    for (const [name, title] of [
      [/What’s New/, 'What’s New'],
      [/History/, 'Release History'],
      [/^About$/, 'About Draft Canvas'],
    ] as const) {
      await goTo(user, name);
      expect(screen.getByRole('dialog', { name: title })).toBeInTheDocument();
      expect(within(sections()).getByRole('button', { name })).toHaveAttribute('aria-current', 'page');
      expect(within(sections()).getAllByRole('button').filter((button) => button.hasAttribute('aria-current'))).toHaveLength(1);
    }
  });

  it('focus lands on the heading of the place arrived at', async () => {
    const user = userEvent.setup();
    open('2.0.0', 'about');
    await goTo(user, /What’s New/);
    expect(screen.getByRole('heading', { name: 'What’s new in version 2.0.0' })).toHaveFocus();
    await goTo(user, /History/);
    expect(screen.getByRole('heading', { name: 'Release History' })).toHaveFocus();
    await goTo(user, /^About$/);
    expect(screen.getByRole('heading', { name: 'Draft Canvas' })).toHaveFocus();
  });

  it('a release opened from the history goes back to the history: same line, same search, focus on its row', async () => {
    const user = userEvent.setup();
    open('2.0.0', 'history');
    await user.type(screen.getByRole('searchbox'), '1.2');
    act(() => {
      scroller().scrollTop = 420;
    });
    await user.click(row('1.21.0'));
    expect(scroller().scrollTop).toBe(0);
    // Its section is still the one named in the heading.
    expect(within(sections()).getByRole('button', { name: /History/ })).toHaveAttribute('aria-current', 'page');

    await user.click(screen.getByRole('button', { name: 'Back to Release History' }));
    expect(screen.getByRole('dialog', { name: 'Release History' })).toBeInTheDocument();
    expect(screen.getByRole('searchbox')).toHaveValue('1.2');
    expect(Array.from(document.querySelectorAll('[data-release]')).map((one) => one.getAttribute('data-release'))).toEqual(['1.22.1', '1.22.0', '1.21.1', '1.21.0', '1.20.0']);
    expect(scroller().scrollTop).toBe(420);
    expect(row('1.21.0')).toHaveFocus();
  });

  it('a release opened from What’s New goes back to What’s New, not the history', async () => {
    const user = userEvent.setup();
    open('2.0.0');
    act(() => {
      scroller().scrollTop = 260;
    });
    await user.click(row('1.22.0'));
    expect(within(sections()).getByRole('button', { name: /What’s New/ })).toHaveAttribute('aria-current', 'page');
    await user.click(screen.getByRole('button', { name: 'Back to What’s New' }));
    expect(screen.getByRole('dialog', { name: 'What’s New' })).toBeInTheDocument();
    expect(scroller().scrollTop).toBe(260);
    expect(row('1.22.0')).toHaveFocus();
  });

  it('Alt+Left goes back from a release, the way a browser does', async () => {
    const user = userEvent.setup();
    open('2.0.0', 'history');
    await user.click(row('1.20.0'));
    await user.keyboard('{Alt>}{ArrowLeft}{/Alt}');
    expect(screen.getByRole('dialog', { name: 'Release History' })).toBeInTheDocument();
    expect(row('1.20.0')).toHaveFocus();
  });

  it('a section keeps its place while another is read', async () => {
    const user = userEvent.setup();
    open('2.0.0', 'history');
    act(() => {
      scroller().scrollTop = 333;
    });
    await goTo(user, /^About$/);
    expect(scroller().scrollTop).toBe(0);
    await goTo(user, /History/);
    expect(scroller().scrollTop).toBe(333);
  });

  it('Escape empties a search first, then closes the whole dialog from wherever it is', async () => {
    const user = userEvent.setup();
    open('2.0.0', 'history');
    await user.type(screen.getByRole('searchbox'), 'viewer');
    await user.keyboard('{Escape}');
    expect(screen.getByRole('searchbox')).toHaveValue('');
    expect(useUiStore.getState().aboutOpen).toBe(true);

    await user.click(row('1.22.0'));
    await user.keyboard('{Escape}');
    expect(useUiStore.getState().aboutOpen).toBe(false);
  });

  it('Escape empties a search with focus outside the history too, on Close', async () => {
    const user = userEvent.setup();
    open('2.0.0', 'history');
    await user.type(screen.getByRole('searchbox'), 'viewer');
    // `Modal` stands aside while the search is marked, so whatever has focus, Escape must still do
    // something: it used to do nothing at all from here.
    screen.getByRole('button', { name: 'Close' }).focus();
    await user.keyboard('{Escape}');
    expect(screen.getByRole('searchbox')).toHaveValue('');
    expect(screen.getByRole('searchbox')).toHaveFocus();
    expect(useUiStore.getState().aboutOpen).toBe(true);
    await user.keyboard('{Escape}');
    expect(useUiStore.getState().aboutOpen).toBe(false);
  });

  it('opens where it is asked to, and starts over each time it is opened', async () => {
    const user = userEvent.setup();
    useUiStore.getState().setAboutOpen(true, 'history');
    const { unmount } = render(<AboutDialog />);
    expect(screen.getByRole('dialog', { name: 'Release History' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    act(() => useUiStore.getState().setAboutOpen(true));
    expect(screen.getByRole('dialog', { name: 'About Draft Canvas' })).toBeInTheDocument();
    unmount();
  });
});
