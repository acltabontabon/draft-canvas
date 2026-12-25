import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const prefs = new Map<string, string>();
vi.mock('../src/lib/preferences', () => ({
  readPreference: (key: string) => prefs.get(key) ?? null,
  writePreference: (key: string, value: string) => void prefs.set(key, value),
  retirePreferences: () => {},
}));
// This build is a 2.0, whatever package.json says today.
vi.mock('../src/product', async (original) => {
  const actual = await original<typeof import('../src/product')>();
  return { ...actual, PRODUCT: { ...actual.PRODUCT, version: '2.0.0' } };
});
vi.mock('../src/storage/styleProfiles', () => ({ readProfiles: async () => [{ id: 'p_aaaaaa', name: 'Ink' }] }));

const { shouldWelcome, WELCOMED_MAJOR_PREFERENCE } = await import('../src/releases/majorWelcome');
const seen = await import('../src/releases/seen');
const { MajorWelcome, WebMajorWelcome } = await import('../src/ui/Library/MajorWelcome');
const { useUiStore } = await import('../src/store/uiStore');
type Repo = Parameters<typeof WebMajorWelcome>[0]['repository'];

describe('when a new major version welcomes', () => {
  const at = (previous: string | null, current: string, welcomedMajor: number | null = null, earlierWorkspace = false) =>
    shouldWelcome({ previous, current, welcomedMajor, earlierWorkspace });

  it('welcomes an upgrade from 1.x, once', () => {
    expect(at('1.22.1', '2.0.0')).toBe(true);
    expect(at('1.10.0', '2.0.0-beta.1')).toBe(true);
    expect(at('1.22.1', '2.0.0', 2)).toBe(false);
  });

  it('never welcomes a fresh install, a patch or a minor update', () => {
    expect(at(null, '2.0.0', null, false)).toBe(false);
    expect(at('2.0.0', '2.0.1')).toBe(false);
    expect(at('2.0.0', '2.1.0')).toBe(false);
    expect(at('2.0.0-rc.1', '2.0.0')).toBe(false);
    expect(at('1.21.0', '1.22.1')).toBe(false);
  });

  it('welcomes an install that remembered no version only when it has an earlier workspace', () => {
    expect(at(null, '2.0.0', null, true)).toBe(true);
    expect(at(null, '2.0.0', 2, true)).toBe(false);
  });

  it('is ready for the next major too', () => {
    expect(at('2.4.0', '3.0.0', 2)).toBe(true);
    expect(at('2.4.0', '3.0.0', 3)).toBe(false);
  });
});

describe('the welcome', () => {
  beforeEach(() => {
    prefs.clear();
    seen.__resetSeenForTests();
    useUiStore.setState({ aboutOpen: false, aboutView: 'about' });
  });

  const repository = (diagrams: number, originals: number | null): Repo =>
    ({
      durable: true,
      list: async () => Array.from({ length: diagrams }, (_, i) => ({ id: `d${i}` })),
      listProjects: async () => [],
      ...(originals === null ? {} : { originalsSummary: async () => ({ count: originals, bytes: 1, encrypted: 0 }) }),
    }) as unknown as Repo;

  it('shows after an upgrade, says only what it was shown, and is put away for good', async () => {
    prefs.set('last-seen-product-release', '1.22.1');
    const { unmount } = render(<WebMajorWelcome repository={repository(3, 2)} />);
    const region = await screen.findByRole('region', { name: 'A new chapter.' });
    expect(region.textContent).toContain('Draft Canvas 2.0 goes beyond boxes and arrows: draw freely, then hold the drawing to your code when you choose.');
    expect(region.textContent).toContain('Your workspace is ready, and your diagrams are upgraded as you work with them.');
    expect(region.textContent).toContain('3 diagrams in your Library');
    expect(region.textContent).toContain('2 copies from before 2.0 kept as they were');
    expect(region.textContent).toContain('1 style of your own');
    // Marked only when put away, never on show.
    expect(prefs.get(WELCOMED_MAJOR_PREFERENCE)).toBeUndefined();
    fireEvent.click(screen.getByRole('button', { name: 'Explore what’s new' }));
    expect(prefs.get(WELCOMED_MAJOR_PREFERENCE)).toBe('2');
    expect(useUiStore.getState()).toMatchObject({ aboutOpen: true, aboutView: 'whats-new' });
    unmount();
    seen.__resetSeenForTests();
    render(<WebMajorWelcome repository={repository(3, 2)} />);
    await act(async () => {});
    expect(screen.queryByRole('region', { name: 'A new chapter.' })).toBeNull();
  });

  it('leaves out what it could not count', async () => {
    prefs.set('last-seen-product-release', '1.22.1');
    render(<WebMajorWelcome repository={repository(0, null)} />);
    const region = await screen.findByRole('region', { name: 'A new chapter.' });
    expect(region.textContent).not.toMatch(/diagram in your Library|copies from before/);
  });

  it('stays away from a fresh install', async () => {
    render(<WebMajorWelcome repository={repository(0, null)} />);
    await act(async () => {});
    await waitFor(() => expect(screen.queryByRole('region', { name: 'A new chapter.' })).toBeNull());
  });

  it('stays away from someone new who has drawn something since', async () => {
    const drawn: { createdAt: number }[] = [];
    const repo = { durable: true, list: async () => drawn, listProjects: async () => [] } as unknown as Repo;
    const { unmount } = render(<WebMajorWelcome repository={repo} />);
    await act(async () => {});
    unmount();
    drawn.push({ createdAt: Date.now() });
    render(<WebMajorWelcome repository={repo} />).unmount();
    // The same when Home is first seen only after drawing (a link opened the editor).
    seen.__resetSeenForTests();
    render(<WebMajorWelcome repository={repo} />);
    await act(async () => {});
    expect(screen.queryByRole('region', { name: 'A new chapter.' })).toBeNull();
    // And someone who was here before is still welcomed back.
    seen.__resetSeenForTests();
    drawn.push({ createdAt: Date.now() - 90 * 86_400_000 });
    render(<WebMajorWelcome repository={repo} />);
    expect(await screen.findByRole('region', { name: 'A new chapter.' })).toBeTruthy();
  });

  it('says nothing celebratory when storage did not open', () => {
    render(<MajorWelcome evidence={{ storageOpened: false, diagrams: null, originals: null, styles: null }} dismiss={() => {}} />);
    expect(screen.queryByText('A new chapter.')).toBeNull();
    expect(screen.getByRole('region').textContent).toContain('nothing has been changed');
  });
});
