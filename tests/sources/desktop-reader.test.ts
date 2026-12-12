import { describe, expect, it, vi } from 'vitest';
import { DesktopError, type DesktopApi, type SourceDocument } from '../../src/desktop/api';
import { desktopRepoReader, desktopSourceAccess, sourceKeyOf, type OpenSourceDocument } from '../../src/desktop/sources';
import { __resetSourcesDbForTests } from '../../src/sources/storage';

/**
 * The page's reader over a source the shell holds. The shell's own limits and refusals are tested
 * where they are enforced, in Rust; what is held here is that every answer is passed on as the
 * status it is, that nothing else the shell might say travels with it, and that no failure of
 * the shell becomes a thrown error or a path.
 */

/** The document every call here is for: a saved file, by the handle the page holds for it. */
const DOC: SourceDocument = { handle: 'h_shop' };

type ReaderApi = Pick<DesktopApi, 'sourceList' | 'sourceRead'>;
const shell = (over: Partial<ReaderApi> = {}): ReaderApi & { sourceList: ReturnType<typeof vi.fn>; sourceRead: ReturnType<typeof vi.fn> } => ({
  sourceList: vi.fn(async () => ({ paths: ['a.txt', 'orders/pom.xml'], truncated: false })),
  sourceRead: vi.fn(async () => ({ status: 'ok' as const, text: 'x' })),
  ...over,
}) as never;

describe('a source the desktop shell reads', () => {
  it('passes each status on as it is', async () => {
    for (const answer of [
      { status: 'ok', text: 'hello' },
      { status: 'missing' },
      { status: 'too-large' },
      { status: 'binary' },
      { status: 'outside' },
      { status: 'unreadable' },
      { status: 'unreadable', detail: 'refused' },
      { status: 'unreadable', detail: 'revoked' },
      { status: 'unreadable', detail: 'limit' },
      { status: 'unreadable', detail: 'offline' },
    ] as const) {
      const api = shell({ sourceRead: vi.fn(async () => answer) as never });
      expect(await desktopRepoReader(api, DOC, 's_1').read('a.txt')).toEqual(answer);
      expect(api.sourceRead).toHaveBeenCalledWith(DOC, 's_1', 'a.txt');
    }
  });

  it('passes on nothing else the shell might say', async () => {
    const said = async (answer: unknown) => desktopRepoReader(shell({ sourceRead: vi.fn(async () => answer) as never }), DOC, 's_1').read('a.txt');
    expect(await said({ status: 'unreadable', detail: '/Users/me/work/shop/a.txt: Permission denied (os error 13)' })).toEqual({ status: 'unreadable' });
    expect(await said({ status: 'missing', path: '/Users/me/work/shop/a.txt' })).toEqual({ status: 'missing' });
    expect(await said({ status: 'ok', text: 'x', path: '/Users/me', extra: 1 })).toEqual({ status: 'ok', text: 'x' });
    for (const odd of [null, undefined, 'ok', 7, {}, { status: 'ok' }, { status: 'ok', text: 7 }, { status: 'whatever' }, { status: 7 }, []]) expect(await said(odd), JSON.stringify(odd)).toEqual({ status: 'unreadable' });
  });

  it('answers with a status when the shell fails, and never with what it said', async () => {
    const failing = shell({
      sourceRead: vi.fn(async () => {
        throw new DesktopError('Io', 'Could not read /Users/me/work/shop/a.txt', '/Users/me/work/shop/a.txt');
      }) as never,
      sourceList: vi.fn(async () => {
        throw new DesktopError('InvalidHandle', 'Draft Canvas no longer has access to that source.');
      }) as never,
    });
    const reader = desktopRepoReader(failing, DOC, 's_1');
    expect(await reader.read('a.txt')).toEqual({ status: 'unreadable' });
    // A listing that failed is an incomplete one: nothing may be said to be absent.
    expect(await reader.list()).toEqual({ paths: [], truncated: true });
  });

  it('never sends a path that leads out, or one that is not written the one way a path is', async () => {
    const api = shell();
    const reader = desktopRepoReader(api, DOC, 's_1');
    for (const path of ['/etc/passwd', '../x', 'a/../../x', 'C:/x', '', 'file:///etc/passwd', 'vscode://file/x']) expect(await reader.read(path), path).toEqual({ status: 'outside' });
    // Nothing is tidied into a path on the way: what the shell would refuse is not sent to be
    // refused, and no two spellings name one file.
    for (const path of ['./orders//pom.xml', 'orders//pom.xml', ' orders/pom.xml ', 'orders\\pom.xml', './orders/./pom.xml', 'orders/pom.xml/']) expect(await reader.read(path), path).toEqual({ status: 'outside' });
    expect(api.sourceRead).not.toHaveBeenCalled();
    await reader.read('orders/pom.xml');
    expect(api.sourceRead).toHaveBeenCalledWith(DOC, 's_1', 'orders/pom.xml');
  });

  it('keeps to its scope on the page as well as in the shell', async () => {
    const api = shell();
    const reader = desktopRepoReader(api, DOC, 's_1', 'orders');
    expect(await reader.list()).toEqual({ paths: ['orders/pom.xml'], truncated: false });
    expect(api.sourceList).toHaveBeenCalledWith(DOC, 's_1', 'orders');
    expect(await reader.read('a.txt')).toEqual({ status: 'outside' });
    expect(api.sourceRead).not.toHaveBeenCalled();
  });

  it('takes a listing only as paths and a flag', async () => {
    const listed = async (answer: unknown) => desktopRepoReader(shell({ sourceList: vi.fn(async () => answer) as never }), DOC, 's_1').list();
    expect(await listed({ paths: ['a', 7, null, 'b'], truncated: false, root: '/Users/me' })).toEqual({ paths: ['a', 'b'], truncated: false });
    // Anything but a plain "not truncated" is a listing that may be missing files.
    expect(await listed({ paths: ['a'] })).toEqual({ paths: ['a'], truncated: true });
    for (const odd of [null, 'x', {}, { paths: 'a' }]) expect(await listed(odd)).toEqual({ paths: [], truncated: true });
  });
});

describe('reaching a source through the shell', () => {
  const KEY = sourceKeyOf({ kind: 'file', path: '~/Work/shop.draftcanvas' });
  const OPEN: OpenSourceDocument = { key: KEY, doc: DOC };
  const api = () => ({
    sourceConnect: vi.fn(async () => ({ handle: 's_1', name: 'shop' })),
    sourceReconnect: vi.fn(async () => ({ handle: 's_2', name: 'shop', commit: 'contains' as const })),
    sourceResolve: vi.fn(async () => ({ handle: 's_1', scope: '', reachable: true }) as { handle: string; scope: string; reachable: boolean } | null),
    sourceSetScope: vi.fn(async () => {}),
    sourceList: vi.fn(async () => ({ paths: ['a.txt'], truncated: false })),
    sourceRead: vi.fn(async () => ({ status: 'ok' as const, text: 'x' })),
    sourceRevision: vi.fn(async () => ({ commit: '1'.repeat(40) }) as { commit?: string }),
    sourceForget: vi.fn(async () => {}),
  });

  it('hands back a name and a hint, and never a handle or a path', async () => {
    __resetSourcesDbForTests();
    const shellApi = api();
    const access = desktopSourceAccess(shellApi, () => OPEN);
    expect(await access.connect(KEY, 'src_a')).toEqual({ name: 'shop' });
    // The shell is told which document with what the page holds for it, never with an id of a diagram.
    expect(shellApi.sourceConnect).toHaveBeenCalledWith(DOC, 'src_a');
    expect(await access.reconnect(KEY, 'src_a', '1'.repeat(40))).toEqual({ name: 'shop', commit: 'contains' });
    expect(shellApi.sourceReconnect).toHaveBeenCalledWith(DOC, 'src_a', '1'.repeat(40));
    shellApi.sourceConnect.mockResolvedValueOnce(null as never);
    expect(await access.connect(KEY, 'src_b')).toBeNull();
    shellApi.sourceReconnect.mockResolvedValueOnce({ handle: 's_3', name: 'shop', commit: 'definitely' } as never);
    expect((await access.reconnect(KEY, 'src_a'))!.commit).toBe('unknown');
  });

  it('lets go of a folder it asked to have watched, after another diagram has opened', async () => {
    const shellApi = { ...api(), sourceWatch: vi.fn(async () => 'watching' as const) };
    let open: OpenSourceDocument | null = OPEN;
    const access = desktopSourceAccess(shellApi as never, () => open);
    await access.watch!(KEY, 'src_a', true);
    expect(shellApi.sourceWatch).toHaveBeenLastCalledWith(DOC, 's_1', true);
    // The page lets the last diagram's folders go once the next one is open: by then nothing it
    // asks is for the open document, and the shell watches until it is told to stop.
    open = { key: sourceKeyOf({ kind: 'file', path: '~/Work/other.draftcanvas' }), doc: { handle: 'h_other' } };
    await access.watch!(KEY, 'src_a', false);
    expect(shellApi.sourceWatch).toHaveBeenLastCalledWith(DOC, 's_1', false);
    // Once: it holds nothing for that diagram any more, and asks nothing more about it.
    shellApi.sourceWatch.mockClear();
    await access.watch!(KEY, 'src_a', false);
    await access.watch!(KEY, 'src_a', true);
    expect(shellApi.sourceWatch).not.toHaveBeenCalled();
    // Back Home, with no document open at all.
    open = OPEN;
    await access.watch!(KEY, 'src_a', true);
    open = null;
    await access.watch!(KEY, 'src_a', false);
    expect(shellApi.sourceWatch).toHaveBeenLastCalledWith(DOC, 's_1', false);
  });

  it('opens a reader with the commit the shell read, and never says the tree is clean', async () => {
    const shellApi = api();
    const opened = await desktopSourceAccess(shellApi, () => OPEN).open(KEY, 'src_a', '');
    if ('unavailable' in opened) throw new Error('not opened');
    expect(opened.revision).toEqual({ commit: '1'.repeat(40) });
    expect(await opened.reader.list()).toEqual({ paths: ['a.txt'], truncated: false });
    expect(shellApi.sourceList).toHaveBeenCalledWith(DOC, 's_1', '');
    // Something that is not a whole commit name is not passed on as one.
    for (const commit of ['abc', 'x'.repeat(40), '/Users/me', undefined]) {
      shellApi.sourceRevision.mockResolvedValueOnce({ commit } as never);
      const again = await desktopSourceAccess(shellApi, () => OPEN).open(KEY, 'src_a', '');
      expect('revision' in again).toBe(false);
    }
    shellApi.sourceRevision.mockRejectedValueOnce(new Error('no'));
    expect('reader' in (await desktopSourceAccess(shellApi, () => OPEN).open(KEY, 'src_a', ''))).toBe(true);
  });

  it('says why a source cannot be read', async () => {
    const shellApi = api();
    const access = desktopSourceAccess(shellApi, () => OPEN);
    shellApi.sourceResolve.mockResolvedValueOnce(null);
    expect(await access.open(KEY, 'src_a', '')).toEqual({ unavailable: 'not-connected' });
    shellApi.sourceResolve.mockResolvedValueOnce({ handle: 's_1', scope: '', reachable: false });
    expect(await access.open(KEY, 'src_a', '')).toEqual({ unavailable: 'unreachable' });
    shellApi.sourceResolve.mockRejectedValueOnce(new Error('/Users/me'));
    expect(await access.open(KEY, 'src_a', '')).toEqual({ unavailable: 'not-connected' });
    expect(await access.open(KEY, 'src_a', '../..')).toEqual({ unavailable: 'unreachable' });
    expect(await access.setScope(KEY, 'src_a', '../..')).toBe(false);
    expect(shellApi.sourceSetScope).not.toHaveBeenCalled();
    expect(await access.setScope(KEY, 'src_a', './orders/')).toBe(true);
    expect(shellApi.sourceSetScope).toHaveBeenCalledWith(DOC, 's_1', 'orders');
  });

  it('says how a source stands with one question to the shell, listing nothing and reading no revision', async () => {
    const shellApi = api();
    const access = desktopSourceAccess(shellApi, () => OPEN);
    expect(await access.standing!(KEY, 'src_a')).toBe('connected');
    shellApi.sourceResolve.mockResolvedValueOnce(null);
    expect(await access.standing!(KEY, 'src_a')).toBe('not-connected');
    shellApi.sourceResolve.mockResolvedValueOnce({ handle: 's_1', scope: '', reachable: false });
    expect(await access.standing!(KEY, 'src_a')).toBe('unreachable');
    shellApi.sourceResolve.mockRejectedValueOnce(new Error('/Users/me'));
    expect(await access.standing!(KEY, 'src_a')).toBe('not-connected');
    // For a document that is not the one open, nothing is asked at all.
    const asked = shellApi.sourceResolve.mock.calls.length;
    expect(await access.standing!('copy_other', 'src_a')).toBe('not-connected');
    expect(shellApi.sourceResolve).toHaveBeenCalledTimes(asked);
    expect(shellApi.sourceList).not.toHaveBeenCalled();
    expect(shellApi.sourceRead).not.toHaveBeenCalled();
    expect(shellApi.sourceRevision).not.toHaveBeenCalled();
  });

  it('forgets through the handle the shell gives for exactly that document and source', async () => {
    const shellApi = api();
    await desktopSourceAccess(shellApi, () => OPEN).forget(KEY, 'src_a');
    expect(shellApi.sourceResolve).toHaveBeenCalledWith(DOC, 'src_a');
    expect(shellApi.sourceForget).toHaveBeenCalledWith(DOC, 's_1');
    // Nothing connected: nothing to tell the shell.
    shellApi.sourceResolve.mockResolvedValueOnce(null);
    await desktopSourceAccess(shellApi, () => OPEN).forget(KEY, 'src_a');
    expect(shellApi.sourceForget).toHaveBeenCalledTimes(1);
  });

  it('reaches nothing for a document that is not the one open', async () => {
    const shellApi = api();
    // Another file is open now: a copy, with the same id inside, under another path.
    const copy: OpenSourceDocument = { key: sourceKeyOf({ kind: 'file', path: '~/Work/shop copy.draftcanvas' }), doc: { handle: 'h_copy' } };
    const access = desktopSourceAccess(shellApi, () => copy);
    expect(copy.key).not.toBe(KEY);
    expect(await access.connect(KEY, 'src_a')).toBeNull();
    expect(await access.reconnect(KEY, 'src_a')).toBeNull();
    expect(await access.open(KEY, 'src_a', '')).toEqual({ unavailable: 'not-connected' });
    expect(await access.setScope(KEY, 'src_a', 'orders')).toBe(false);
    await access.forget(KEY, 'src_a');
    for (const call of Object.values(shellApi)) expect(call).not.toHaveBeenCalled();
    // And nothing open at all.
    expect(await desktopSourceAccess(shellApi, () => null).open(KEY, 'src_a', '')).toEqual({ unavailable: 'not-connected' });
  });

  it('keys a working copy by the copy, never by the id inside the file', () => {
    const file = sourceKeyOf({ kind: 'file', path: '~/Work/shop.draftcanvas' });
    expect(file).toMatch(/^copy_[0-9a-f]{40}$/);
    expect(file).not.toContain('Work');
    expect(sourceKeyOf({ kind: 'file', path: '~/Work/shop.draftcanvas' })).toBe(file);
    expect(sourceKeyOf({ kind: 'file', path: '~/Work/shop copy.draftcanvas' })).not.toBe(file);
    expect(sourceKeyOf({ kind: 'draft', recoveryId: 'q_1' })).not.toBe(sourceKeyOf({ kind: 'draft', recoveryId: 'q_2' }));
  });
});
