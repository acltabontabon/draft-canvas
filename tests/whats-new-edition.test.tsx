import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rank } from '../src/commands/fuzzy';
import { commandsFor } from '../src/commands/registry';
import { editionSetting, offeredAction, type EditionSetting } from '../src/commands/whatsNew';
import { journal } from '../scripts/changelog.mjs';
import { EDITIONS, editionFor, type EditionActionId } from '../src/releases/editions';
import { applicableReleases } from '../src/releases/productReleases';
import type { ProductRelease } from '../src/releases/types';
import { LIGHT } from '../src/render/theme/tokens';
import { useCollabStore } from '../src/store/collabStore';
import { useUiStore } from '../src/store/uiStore';
import { ThemeContext } from '../src/theme/useTheme';
import { AboutExperience } from '../src/ui/About';
import EditionPicture from '../src/ui/About/EditionPicture';
import { aboutSearchCommands } from '../src/ui/Library/search/aboutCommands';
import { searchGroups } from '../src/ui/Library/search/results';
import { stubContext } from './commandStubs';

vi.mock('../src/lib/preferences', () => ({
  readPreference: () => null,
  writePreference: () => {},
  removePreference: () => {},
}));

const authoring = vi.hoisted(() => ({ now: true }));
vi.mock('../src/store/authoring', async (original) => ({ ...(await original<typeof import('../src/store/authoring')>()), authoringNow: () => authoring.now }));
const openLink = vi.hoisted(() => vi.fn());
vi.mock('../src/host/openLink', () => ({ openLink }));

/*
 * A major release, told as an edition: 2.0's five stories as chapters in What's New, each with a
 * picture drawn by the product, a sentence or two and one thing to try. Held here: what the edition
 * says, when it is shown, how it is moved through, and what each action does wherever About is open.
 */

const root = join(__dirname, '..');
const two = EDITIONS[2]!;

const HISTORY: ProductRelease[] = [
  { version: '3.0.0', date: '2027-06-01', summary: 'A later occasion.', highlights: [{ title: 'Something large', description: 'Told as a list.' }], counts: { added: 2 } },
  { version: '2.1.0', date: '2027-01-20', summary: 'After the edition.', highlights: [{ title: 'A smaller thing', description: 'Listed as ever.' }], counts: { added: 1 } },
  { version: '2.0.1', date: '2026-12-14', highlights: [{ title: 'A connector keeps its caption', description: 'Fixed.' }], counts: { fixed: 3 } },
  {
    version: '2.0.0',
    date: '2026-12-10',
    summary: 'Beyond boxes and arrows.',
    introduction: 'Draw freely.\n\nGo inside any shape.',
    illustration: 'grounded',
    highlights: [{ title: 'Connected sources', description: 'Connect a diagram to a folder of source.' }],
    counts: { added: 40, changed: 20, fixed: 12, removed: 4 },
  },
  { version: '1.22.1', date: '2026-11-27', highlights: [{ title: 'Outage follows loops' }], counts: { fixed: 17 } },
  {
    version: '1.22.0',
    date: '2026-11-26',
    summary: 'Every version of your diagram, in a style of your own.',
    illustration: 'history',
    highlights: [{ title: 'History', description: 'Scrub back, compare and restore.' }, { title: 'A style of your own' }],
    counts: { added: 8 },
  },
];

function open(installed: string, props: { diagramOpen?: boolean } = {}) {
  useUiStore.setState({ aboutOpen: true, aboutView: 'whats-new' });
  return render(<AboutExperience installed={installed} releases={applicableReleases(installed, HISTORY)} support={null} {...props} />);
}

const HOME: EditionSetting = { diagramOpen: false, canDraw: true, viewing: false, readOnly: false, inSession: false };
const EDITOR: EditionSetting = { ...HOME, diagramOpen: true };
const actionOf = (id: EditionActionId) => two.chapters.find((chapter) => chapter.action.id === id)!.action;
const tabs = () => screen.getAllByRole('tab');
const panel = () => screen.getByRole('tabpanel');

beforeEach(() => {
  authoring.now = true;
  openLink.mockClear();
  useCollabStore.setState({ role: 'off' });
  useUiStore.setState({
    aboutOpen: true,
    aboutView: 'whats-new',
    lastSeenProductRelease: '0.1.0',
    readOnly: null,
    viewerFor: null,
    workspace: 'adequate',
    newCanvasRequest: null,
    exampleWalkthrough: null,
    collabSettingsOpen: false,
    sourcesPanelOpen: false,
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('the 2.0 edition, as written', () => {
  it('is the five stories, by the same names and in the same order as everywhere else', () => {
    expect(two.chapters.map((chapter) => chapter.name)).toEqual([
      'Start with a thought.',
      'Ground it in your code.',
      'See the whole system.',
      'Tell its story.',
      'Yours, all the way down.',
    ]);
    expect(two.chapters.map((chapter) => chapter.theme)).toEqual(['Freeform', 'Grounded', 'Aware', 'Present', 'Ownership']);
  });

  it('gives every chapter a few words, a picture and one action of its own', () => {
    for (const chapter of two.chapters) {
      // Two sentences at most, and a few lines beside them.
      expect(chapter.body.split(/(?<=[.!?])\s+/).length, chapter.name).toBeLessThanOrEqual(2);
      expect(chapter.also.length, chapter.name).toBeGreaterThanOrEqual(2);
      expect(chapter.also.length, chapter.name).toBeLessThanOrEqual(4);
      expect(chapter.picture.alt.length, chapter.name).toBeGreaterThan(20);
      expect(chapter.action.label, chapter.name).not.toBe('');
    }
    expect(new Set(two.chapters.map((chapter) => chapter.action.id)).size).toBe(5);
    expect(new Set(two.chapters.map((chapter) => chapter.picture.id)).size).toBe(5);
  });

  it('keeps to the house voice', () => {
    const words = JSON.stringify(two);
    expect(words).not.toMatch(/\b(powerful|seamless|revolutionary|effortless|supercharge|unlock|robust|next-generation|game-changing|simply|just)\b/i);
    expect(words).not.toContain('!');
    // What an agent does is said as it is: shown as it is made, undone in a step, or proposed first.
    expect(words).not.toMatch(/before it lands|every (one|change) (is )?reviewed/i);
  });

  it('points every chapter at a guide that exists, at an anchor it has', () => {
    for (const { action } of two.chapters) {
      const [path, anchor] = action.guide.href.split('#');
      expect(existsSync(join(root, path!)), action.guide.href).toBe(true);
      if (anchor) {
        const headings = readFileSync(join(root, path!), 'utf8')
          .split('\n')
          .filter((line) => /^#+ /.test(line))
          .map((line) => line.replace(/^#+ /, '').trim().toLowerCase().replace(/[^\w\s-]/g, '').replace(/\s+/g, '-'));
        expect(headings, action.guide.href).toContain(anchor);
      }
    }
  });

  it('resolves every action in every place About can be open: something to do, or its guide to read', () => {
    const flags = [false, true];
    for (const { action } of two.chapters) {
      for (const diagramOpen of flags) for (const canDraw of flags) for (const viewing of flags) for (const readOnly of flags) for (const inSession of flags) {
        const offered = offeredAction(action, { diagramOpen, canDraw, viewing, readOnly, inSession });
        expect(offered.label, action.id).not.toBe('');
        if (offered.kind === 'read') expect(offered.href, action.id).toMatch(/^https:\/\/draftcanvas\.dev\/docs\/[\w-]+\/(#[\w-]+)?$/);
        else expect(typeof offered.run).toBe('function');
      }
    }
  });

  it('belongs to the release that opens a major version, and to no other', () => {
    expect(editionFor('2.0.0')).toBe(two);
    expect(editionFor('2.0.0-beta.2')).toBe(two);
    for (const version of ['2.0.1', '2.1.0', '1.22.0', '1.0.0', '3.0.0', 'not a version']) expect(editionFor(version), version).toBeNull();
  });

  it('is introduced by the release’s own words in the changelog, with a drawing the app has', () => {
    const written = readFileSync(join(root, 'CHANGELOG.md'), 'utf8');
    // Before the release was cut, 2.0 was told under [Unreleased].
    const changelog = written.includes('## [2.0.0] - ') ? written : written.replace('## [Unreleased]', '## [2.0.0] - 2026-12-10');
    const release = journal(changelog, 'web').releases.find((one: ProductRelease) => one.version === '2.0.0')!;
    expect(release.summary).toBe('Beyond boxes and arrows.');
    expect(release.introduction!.split('\n\n')).toHaveLength(2);
    expect(release.illustration).toBe('grounded');
    // A few highlights that carry the stories, not a list of everything.
    expect(release.highlights.length).toBeGreaterThanOrEqual(6);
    expect(release.highlights.length).toBeLessThanOrEqual(8);
  });
});

describe('What’s New, leading with 2.0', () => {
  it('opens with the number, the line, the introduction and its drawing, then the chapters in place of a list', () => {
    const { baseElement } = open('2.0.0');
    expect(screen.getByRole('heading', { name: 'What’s new in version 2.0.0' })).toHaveTextContent('2.0');
    expect(screen.getByText('Beyond boxes and arrows.')).toBeInTheDocument();
    expect(screen.getByText('Draw freely.')).toBeInTheDocument();
    expect(baseElement.querySelector('.dc-release-opening[data-edition] svg[data-sketch="grounded"]')).not.toBeNull();
    expect(tabs().map((tab) => tab.textContent)).toEqual(['01Start with a thought', '02Ground it in your code', '03See the whole system', '04Tell its story', '05Yours, all the way down']);
    expect(baseElement.querySelector('.dc-release-highlights')).toBeNull();
    // What was there stays: the full notes, the counts, and what came before.
    expect(screen.getByRole('button', { name: /Read the full release notes/ })).toBeInTheDocument();
    expect(screen.getByText('40 additions, 20 changes, 12 fixes, 4 removals')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Before this' })).toBeInTheDocument();
  });

  it('shows one chapter at a time, as a region named for it, with a heading', () => {
    open('2.0.0');
    expect(screen.getAllByRole('tabpanel')).toHaveLength(1);
    expect(panel()).toHaveAccessibleName('Start with a thought');
    expect(within(panel()).getByRole('heading', { name: 'Start with a thought.' })).toBeInTheDocument();
    expect(within(panel()).getByRole('list', { name: 'Also' }).children).toHaveLength(two.chapters[0]!.also.length);
    expect(within(panel()).getByRole('button', { name: /Start a Quick Draft/ })).toBeInTheDocument();
    // The chapters not on the page are out of the reading order and the tab order.
    expect(document.querySelectorAll('.dc-edition-chapter[inert]')).toHaveLength(4);
  });

  it('a fix release since is still a few lines above it', () => {
    open('2.0.1');
    expect(screen.getByRole('heading', { name: 'Version 2.0.1' })).toBeInTheDocument();
    expect(screen.getByText('A connector keeps its caption')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Part of version 2.0.0' })).toBeInTheDocument();
    expect(tabs()).toHaveLength(5);
  });

  it('any other release is told exactly as before: its highlights, and no chapters', () => {
    for (const installed of ['1.22.0', '1.22.1', '2.1.0', '3.0.0']) {
      const { baseElement, unmount } = open(installed);
      expect(screen.queryByRole('tablist'), installed).toBeNull();
      expect(baseElement.querySelector('.dc-edition'), installed).toBeNull();
      expect(baseElement.querySelector('.dc-release-opening[data-edition]'), installed).toBeNull();
      expect(baseElement.querySelector('.dc-whats-new-lead .dc-release-highlights'), installed).not.toBeNull();
      unmount();
    }
  });

  it('1.22 reads as it always has', () => {
    const { baseElement } = open('1.22.1');
    expect(screen.getByRole('heading', { name: 'Part of version 1.22.0' })).toHaveTextContent('1.22');
    expect(screen.getByText('Every version of your diagram, in a style of your own.')).toBeInTheDocument();
    expect(screen.getByText('Scrub back, compare and restore.')).toBeInTheDocument();
    expect(baseElement.querySelector('svg[data-sketch="history"]')).not.toBeNull();
    expect(baseElement.querySelector('[data-settled]')).toBeNull();
  });
});

describe('moving through the chapters', () => {
  it('a press on a chapter’s name turns to it', async () => {
    const user = userEvent.setup();
    open('2.0.0');
    await user.click(screen.getByRole('tab', { name: 'Tell its story' }));
    expect(screen.getByRole('tab', { name: 'Tell its story' })).toHaveAttribute('aria-selected', 'true');
    expect(panel()).toHaveAccessibleName('Tell its story');
    expect(document.querySelector('.dc-edition-stage')).toHaveAttribute('data-direction', 'forward');
    await user.click(screen.getByRole('tab', { name: 'Ground it in your code' }));
    expect(document.querySelector('.dc-edition-stage')).toHaveAttribute('data-direction', 'back');
  });

  it('the arrow keys walk the index and take focus along; Home and End go to its ends', async () => {
    const user = userEvent.setup();
    open('2.0.0');
    tabs()[0]!.focus();
    for (const name of ['Ground it in your code', 'See the whole system', 'Tell its story', 'Yours, all the way down']) {
      await user.keyboard('{ArrowRight}');
      expect(screen.getByRole('tab', { name })).toHaveFocus();
      expect(panel()).toHaveAccessibleName(name);
    }
    // The last chapter is the end: nothing wraps round.
    await user.keyboard('{ArrowRight}');
    expect(panel()).toHaveAccessibleName('Yours, all the way down');
    await user.keyboard('{ArrowLeft}');
    expect(panel()).toHaveAccessibleName('Tell its story');
    await user.keyboard('{Home}');
    expect(screen.getByRole('tab', { name: 'Start with a thought' })).toHaveFocus();
    await user.keyboard('{End}');
    expect(screen.getByRole('tab', { name: 'Yours, all the way down' })).toHaveFocus();
    // One stop in the tab order, wherever the index is.
    expect(tabs().filter((tab) => tab.tabIndex === 0)).toHaveLength(1);
  });

  it('Previous and Next say the same in words, keep focus, and say which chapter arrived', async () => {
    const user = userEvent.setup();
    open('2.0.0');
    const next = screen.getByRole('button', { name: 'Next chapter' });
    const previous = screen.getByRole('button', { name: 'Previous chapter' });
    expect(previous).toHaveAttribute('aria-disabled', 'true');
    await user.click(next);
    expect(next).toHaveFocus();
    expect(panel()).toHaveAccessibleName('Ground it in your code');
    expect(screen.getByRole('status')).toHaveTextContent('Chapter 2 of 5: Ground it in your code.');
    // The arrow keys work from here too, without taking focus off the button.
    await user.keyboard('{ArrowRight}');
    expect(panel()).toHaveAccessibleName('See the whole system');
    expect(next).toHaveFocus();
    await user.click(previous);
    await user.click(previous);
    await user.click(previous);
    expect(panel()).toHaveAccessibleName('Start with a thought');
    for (let i = 0; i < 6; i += 1) await user.click(next);
    expect(panel()).toHaveAccessibleName('Yours, all the way down');
    expect(next).toHaveAttribute('aria-disabled', 'true');
  });

  it('every chapter and its action can be reached from the keyboard alone', async () => {
    const user = userEvent.setup();
    open('2.0.0');
    tabs()[0]!.focus();
    for (const chapter of two.chapters) {
      await user.tab();
      const offered = offeredAction(chapter.action, HOME);
      expect(document.activeElement).toHaveTextContent(offered.label);
      expect(panel().contains(document.activeElement)).toBe(true);
      await user.tab({ shift: true });
      await user.keyboard('{ArrowRight}');
    }
  });

  it('nothing advances by itself', () => {
    vi.useFakeTimers();
    open('2.0.0');
    act(() => void vi.advanceTimersByTime(120_000));
    expect(panel()).toHaveAccessibleName('Start with a thought');
  });

  it('a held modifier is not a chapter turn, so Alt+Left stays the dialog’s way back', () => {
    open('2.0.0');
    tabs()[1]!.focus();
    fireEvent.click(tabs()[1]!);
    fireEvent.keyDown(tabs()[1]!, { key: 'ArrowLeft', altKey: true });
    expect(panel()).toHaveAccessibleName('Ground it in your code');
  });

  it('coming back to What’s New finds the chapter left, and the opening already drawn', async () => {
    const user = userEvent.setup();
    const { baseElement } = open('2.0.0');
    expect(baseElement.querySelector('.dc-release-opening')).not.toHaveAttribute('data-settled');
    await user.click(screen.getByRole('tab', { name: 'See the whole system' }));
    const sections = screen.getByRole('navigation', { name: 'About' });
    await user.click(within(sections).getByRole('button', { name: /History/ }));
    expect(screen.queryByRole('tablist')).toBeNull();
    await user.click(within(sections).getByRole('button', { name: /What’s New/ }));
    expect(panel()).toHaveAccessibleName('See the whole system');
    expect(baseElement.querySelector('.dc-release-opening')).toHaveAttribute('data-settled');
    // Arriving somewhere is not a turn: nothing slides, and nothing is announced.
    expect(document.querySelector('.dc-edition-stage')).not.toHaveAttribute('data-direction');
  });

  it('moves only where motion is welcome', () => {
    // Every animation the edition has is inside the no-preference query: with motion reduced, a
    // chapter and a drawing are simply there.
    const css = readFileSync(join(root, 'src/ui/About/about.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const outside = css.replace(/@media \(prefers-reduced-motion: no-preference\) \{[\s\S]*?\n\}\n/g, '');
    const animated = [...outside.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, selector, body]) => /dc-edition|data-settled/.test(selector!) && /animation(-name)?:/.test(body!));
    expect(animated.map(([, selector, body]) => `${selector!.trim()} { ${body!.trim()} }`)).toEqual(['.dc-release-opening[data-settled] .dc-about-sketch-stroke { opacity: 1;\n  stroke-dashoffset: 0;\n  animation: none; }']);
    expect(css).toMatch(/@media \(prefers-reduced-motion: no-preference\) \{\s*\.dc-edition-stage\[data-direction\] \.dc-edition-chapter\[data-active\] \{\s*animation: dc-about-arrive/);
  });
});

describe('a chapter’s picture', () => {
  it('is the bundled example drawn by the product’s own renderer, in the app’s theme', async () => {
    open('2.0.0');
    const picture = await within(panel()).findByRole('img');
    expect(picture).toHaveAccessibleName(two.chapters[0]!.picture.alt);
    // One frame for every chapter, so the diagram is the same size from one to the next.
    expect(picture).toHaveAttribute('viewBox', '0 0 880 336');
    expect(picture).toHaveAttribute('data-drawn-in', 'dark');
    // The renderer's own SVG, nested: the example's shapes by their own names.
    expect(picture.querySelector('svg')).not.toBeNull();
    for (const name of ['Shopper', 'Storefront', 'Orders', 'order-events']) expect(picture.textContent).toContain(name);
    // A chapter not yet shown has drawn nothing.
    expect(screen.getAllByRole('img')).toHaveLength(1);
  });

  it('each chapter shows a different true view, with marks that only say what the diagram says', () => {
    const texts = two.chapters.map((chapter) => {
      const { container, unmount } = render(<EditionPicture id={chapter.picture.id} alt={chapter.picture.alt} />);
      const text = container.textContent ?? '';
      const marks = container.querySelector('.dc-edition-marks')!;
      expect(marks).toHaveAttribute('aria-hidden', 'true');
      unmount();
      return text;
    });
    const [thought, grounded, levels, story, yours] = texts as [string, string, string, string, string];
    expect(thought).toContain('calls over HTTP');
    // The files are the ones those two shapes cite in the example itself.
    expect(grounded).toContain('apps/storefront/src/pages/checkout.tsx');
    expect(grounded).toContain('services/orders/src/checkout.ts');
    // Three levels: the top view, inside Orders, inside Checkout.
    for (const name of ['Storefront', 'Checkout', 'Payments client', 'Basket check', 'Order writer']) expect(levels).toContain(name);
    expect(levels.split('Payment provider')).toHaveLength(3);
    // The walkthrough's own words for the step it rings.
    expect(story).toContain('“The shopper presses Buy.”');
    expect(yours).toContain('Shipping');
    expect(new Set(texts).size).toBe(5);
  });

  it('follows the theme the app is in', () => {
    const { container } = render(
      <ThemeContext.Provider value={{ name: 'light', theme: LIGHT }}>
        <EditionPicture id="thought" alt="The example" />
      </ThemeContext.Provider>,
    );
    const light = container.querySelector('[data-drawn-in="light"]')!;
    const { container: dark } = render(<EditionPicture id="thought" alt="The example" />);
    expect(light).not.toBeNull();
    expect(light.querySelector('g')!.innerHTML).not.toBe(dark.querySelector('[data-drawn-in="dark"] g')!.innerHTML);
  });
});

describe('what each action does, from Home', () => {
  const run = (id: EditionActionId, setting: EditionSetting = HOME) => {
    const offered = offeredAction(actionOf(id), setting);
    if (offered.kind !== 'do') throw new Error(`${id} is not offered here`);
    offered.run();
  };

  it('Start a Quick Draft closes About and asks the shell for a blank canvas', () => {
    run('quick-draft');
    expect(useUiStore.getState()).toMatchObject({ aboutOpen: false, newCanvasRequest: { kind: 'blank' } });
  });

  it('Connect a source… has no diagram to connect to, so its guide is linked instead', () => {
    expect(offeredAction(actionOf('connect-source'), HOME)).toEqual({
      kind: 'read',
      label: 'Read about connected sources',
      href: 'https://draftcanvas.dev/docs/connected-sources/#connect-a-source',
    });
  });

  it('Open the example asks for the example, as Try an example does', () => {
    run('open-example');
    expect(useUiStore.getState()).toMatchObject({ aboutOpen: false, newCanvasRequest: { kind: 'example' } });
    expect(useUiStore.getState().newCanvasRequest).not.toHaveProperty('walkthrough');
  });

  it('Present the example asks for the example and its walkthrough', () => {
    run('present-example');
    expect(useUiStore.getState()).toMatchObject({ aboutOpen: false, newCanvasRequest: { kind: 'example', walkthrough: true } });
    // Nothing is owed until the example has actually opened: the shell says so, not the press.
    expect(useUiStore.getState().exampleWalkthrough).toBeNull();
  });

  it('Collaboration settings… opens the settings', () => {
    run('collaboration-settings');
    expect(useUiStore.getState()).toMatchObject({ aboutOpen: false, collabSettingsOpen: true });
  });

  it('in a window too small to draw in, a blank canvas is not offered and the walkthrough is followed, not presented', () => {
    const small = { ...HOME, canDraw: false };
    expect(offeredAction(actionOf('quick-draft'), small).kind).toBe('read');
    expect(offeredAction(actionOf('present-example'), small)).toMatchObject({ kind: 'do', label: 'Follow the walkthrough' });
    expect(offeredAction(actionOf('open-example'), small)).toMatchObject({ kind: 'do', label: 'Open the example' });
  });

  it('the dialog offers them as buttons and a link, and a press runs the one shown', async () => {
    const user = userEvent.setup();
    open('2.0.0');
    await user.click(screen.getByRole('tab', { name: 'Ground it in your code' }));
    const link = within(panel()).getByRole('link', { name: /Read about connected sources/ });
    expect(link).toHaveAttribute('href', 'https://draftcanvas.dev/docs/connected-sources/#connect-a-source');
    expect(link).toHaveAttribute('target', '_blank');
    await user.click(screen.getByRole('tab', { name: 'Tell its story' }));
    await user.click(within(panel()).getByRole('button', { name: /Present the example/ }));
    expect(useUiStore.getState()).toMatchObject({ aboutOpen: false, newCanvasRequest: { kind: 'example', walkthrough: true } });
  });
});

describe('what each action does, over a diagram', () => {
  const run = async (id: EditionActionId, setting: EditionSetting = EDITOR) => {
    const offered = offeredAction(actionOf(id), setting);
    if (offered.kind !== 'do') throw new Error(`${id} is not offered here`);
    offered.run();
    await act(async () => {});
  };

  it('Connect a source… opens the Sources panel on connecting, as the palette does', async () => {
    await run('connect-source');
    await waitFor(() => expect(useUiStore.getState().sourcesPanelOpen).toBe(true));
    expect(useUiStore.getState().aboutOpen).toBe(false);
    expect(openLink).not.toHaveBeenCalled();
  });

  it('…and reads the guide instead if the editor is busy with something else by the press', async () => {
    authoring.now = false;
    await run('connect-source');
    await waitFor(() => expect(openLink).toHaveBeenCalledWith('https://draftcanvas.dev/docs/connected-sources/#connect-a-source'));
    expect(useUiStore.getState().sourcesPanelOpen).toBe(false);
  });

  it('a new canvas and the example go through the shell’s own request, which saves the diagram on screen first', async () => {
    await run('quick-draft');
    expect(useUiStore.getState().newCanvasRequest).toEqual({ kind: 'blank' });
    await run('open-example');
    expect(useUiStore.getState().newCanvasRequest).toEqual({ kind: 'example' });
    await run('present-example');
    expect(useUiStore.getState().newCanvasRequest).toEqual({ kind: 'example', walkthrough: true });
  });

  it('in the viewer, a source can’t be connected: the guide is linked', () => {
    expect(offeredAction(actionOf('connect-source'), { ...EDITOR, viewing: true }).kind).toBe('read');
    expect(offeredAction(actionOf('connect-source'), { ...EDITOR, canDraw: false, viewing: true }).kind).toBe('read');
  });

  it('nothing offers to leave a live session or a diagram given to be read', () => {
    for (const setting of [{ ...EDITOR, inSession: true }, { ...EDITOR, viewing: true, readOnly: true }]) {
      for (const id of ['quick-draft', 'open-example', 'present-example'] as const) expect(offeredAction(actionOf(id), setting).kind, id).toBe('read');
      expect(offeredAction(actionOf('collaboration-settings'), setting).kind).toBe('do');
    }
    // On Home there is no diagram to leave, whatever a store still says.
    expect(offeredAction(actionOf('open-example'), { ...HOME, inSession: true }).kind).toBe('do');
  });

  it('reads the setting from the stores as they stand', () => {
    expect(editionSetting(false)).toEqual(HOME);
    expect(editionSetting(true)).toEqual(EDITOR);
    useUiStore.setState({ readOnly: { sharedTitle: 'Shared' }, workspace: 'viewer' as never });
    useCollabStore.setState({ role: 'guest' as never });
    expect(editionSetting(true)).toEqual({ diagramOpen: true, canDraw: false, viewing: true, readOnly: true, inSession: true });
    // With no diagram on screen, nothing is being viewed or read.
    expect(editionSetting(false)).toMatchObject({ viewing: false, readOnly: false });
  });

  it('the dialog shows the editor’s own action when a diagram is open', async () => {
    const user = userEvent.setup();
    open('2.0.0', { diagramOpen: true });
    await user.click(screen.getByRole('tab', { name: 'Ground it in your code' }));
    await user.click(within(panel()).getByRole('button', { name: /Connect a source…/ }));
    await waitFor(() => expect(useUiStore.getState().sourcesPanelOpen).toBe(true));
  });
});

describe('asking for the example and a blank canvas', () => {
  it('each is one request for the shell, and a walkthrough is asked for only by name', () => {
    useUiStore.getState().requestExample();
    expect(useUiStore.getState().newCanvasRequest).toEqual({ kind: 'example' });
    useUiStore.getState().requestExample({ walkthrough: true });
    expect(useUiStore.getState().newCanvasRequest).toEqual({ kind: 'example', walkthrough: true });
    useUiStore.getState().requestQuickDraft();
    expect(useUiStore.getState().newCanvasRequest).toEqual({ kind: 'blank' });
  });
});

describe('reaching What’s New from ⌘K', () => {
  const QUERIES = ['whats new', 'what\'s new', 'what’s new', 'release', 'changelog'];
  const EMPTY = { entries: [], projects: [], collections: [], coverage: [], readOnly: true };

  it('Home’s search finds it however it is typed, and opens About on it', () => {
    for (const query of QUERIES) {
      const found = searchGroups(query, null, EMPTY, aboutSearchCommands()).flatMap((group) => group.rows);
      expect(found.map((row) => row.title), query).toContain('What’s new in Draft Canvas');
    }
    const history = searchGroups('release history', null, EMPTY, aboutSearchCommands()).flatMap((group) => group.rows);
    expect(history.map((row) => row.title)).toContain('Release history');
    useUiStore.setState({ aboutOpen: false, aboutView: 'about' });
    aboutSearchCommands().find((command) => command.id === 'whats-new')!.run();
    expect(useUiStore.getState()).toMatchObject({ aboutOpen: true, aboutView: 'whats-new' });
    aboutSearchCommands().find((command) => command.id === 'release-history')!.run();
    expect(useUiStore.getState()).toMatchObject({ aboutOpen: true, aboutView: 'history' });
  });

  it('both Homes list it: the web Library and the desktop', () => {
    for (const file of ['src/ui/Library/LibraryScreen.tsx', 'src/desktop/ui/DesktopHome.tsx']) {
      expect(readFileSync(join(root, file), 'utf8'), file).toContain('...aboutSearchCommands(),');
    }
  });

  it('the editor’s palette finds it the same ways', () => {
    const commands = commandsFor(stubContext());
    for (const query of QUERIES) {
      const found = rank(query, commands).map((row) => row.entry.id);
      expect(found, query).toContain('whats-new');
    }
    for (const query of ['whats new', 'what\'s new', 'what’s new']) expect(rank(query, commands)[0]!.entry.id, query).toBe('whats-new');
  });
});
