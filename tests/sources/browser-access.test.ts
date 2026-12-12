import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * A folder picked in a browser is read only while the browser says the person allows it. Where a
 * browser cannot say, that is not taken for a yes.
 */

const kept = new Map<string, unknown>();
vi.mock('../../src/sources/storage', () => ({
  readFolder: vi.fn(async (diagram: string, source: string) => (kept.has(`${diagram}/${source}`) ? { handle: kept.get(`${diagram}/${source}`), name: 'shop' } : null)),
  writeFolder: vi.fn(async (diagram: string, source: string, handle: unknown) => void kept.set(`${diagram}/${source}`, handle)),
  writeScope: vi.fn(async () => true),
  removeSource: vi.fn(async (diagram: string, source: string) => void kept.delete(`${diagram}/${source}`)),
}));

import { browserSourceAccess } from '../../src/sources/browserAccess';

type Permission = 'granted' | 'denied' | 'prompt';

function picked(over: { query?: () => Promise<Permission>; request?: () => Promise<Permission> } = {}) {
  return {
    kind: 'directory',
    name: 'shop',
    entries: async function* () {},
    ...(over.query ? { queryPermission: over.query } : {}),
    ...(over.request ? { requestPermission: over.request } : {}),
  };
}

const pickWith = (folder: unknown) => void ((globalThis as { showDirectoryPicker?: unknown }).showDirectoryPicker = async () => folder);

beforeEach(() => kept.clear());
afterEach(() => void delete (globalThis as { showDirectoryPicker?: unknown }).showDirectoryPicker);

describe('whether a picked folder may be read', () => {
  it('reads a folder picked in this session: the pick was the person allowing it', async () => {
    pickWith(picked());
    const access = browserSourceAccess()!;
    await access.connect('d_one', 'src_shop');
    expect(await access.open('d_one', 'src_shop', '')).toHaveProperty('reader');
  });

  it('keeps a folder handed over by a drop as it keeps a picked one, without the picker', async () => {
    const picker = vi.fn(async () => picked());
    (globalThis as { showDirectoryPicker?: unknown }).showDirectoryPicker = picker;
    const access = browserSourceAccess()!;
    expect(await access.connectDropped!('d_one', 'src_shop', picked())).toEqual({ name: 'shop' });
    expect(picker).not.toHaveBeenCalled();
    expect(await access.open('d_one', 'src_shop', '')).toHaveProperty('reader');
    // A file, or anything else a drop hands over, is not a folder to keep.
    expect(await access.connectDropped!('d_one', 'src_note', { kind: 'file', name: 'notes.json' })).toBeNull();
    expect(kept.has('d_one/src_note')).toBe(false);
  });

  it('does not take a browser that cannot say for one that said yes', async () => {
    pickWith(picked());
    await browserSourceAccess()!.connect('d_one', 'src_shop');
    // A later session: the handle was kept, and this browser has no way to say whether it may
    // still be read, or to be asked. It is picked again.
    const later = browserSourceAccess()!;
    expect(await later.open('d_one', 'src_shop', '')).toEqual({ unavailable: 'unreachable' });
    expect(await later.allowAgain!('d_one', 'src_shop')).toBe(false);

    // One that can be asked, but cannot say: the person is asked.
    kept.set('d_one/src_shop', picked({ request: async () => 'granted' }));
    expect(await later.open('d_one', 'src_shop', '')).toEqual({ unavailable: 'permission' });
  });

  it('says how a source stands by asking the browser, without touching the folder', async () => {
    const entries = vi.fn(async function* () {});
    const folderWith = (query: () => Promise<Permission>) => ({ ...picked({ query }), entries, getFileHandle: vi.fn(), getDirectoryHandle: vi.fn() });
    pickWith(picked());
    const access = browserSourceAccess()!;
    expect(await access.standing!('d_one', 'src_shop')).toBe('not-connected');
    for (const [said, standing] of [['granted', 'connected'], ['prompt', 'permission'], ['denied', 'unreachable']] as const) {
      const folder = folderWith(async () => said);
      kept.set('d_one/src_shop', folder);
      expect(await access.standing!('d_one', 'src_shop'), said).toBe(standing);
      expect(folder.getFileHandle).not.toHaveBeenCalled();
      expect(folder.getDirectoryHandle).not.toHaveBeenCalled();
    }
    expect(entries).not.toHaveBeenCalled();
  });

  it('goes by what the browser says, and by nothing it does not say', async () => {
    const later = browserSourceAccess.bind(null);
    pickWith(picked());
    for (const [said, expected] of [
      ['granted', 'reader'],
      ['prompt', { unavailable: 'permission' }],
      ['denied', { unavailable: 'unreachable' }],
      // Not one of the three answers there are.
      ['yes', { unavailable: 'permission' }],
      [undefined, { unavailable: 'permission' }],
    ] as const) {
      kept.set('d_one/src_shop', picked({ query: async () => said as Permission }));
      const opened = await later()!.open('d_one', 'src_shop', '');
      if (expected === 'reader') expect(opened, String(said)).toHaveProperty('reader');
      else expect(opened, String(said)).toEqual(expected);
    }
    kept.set('d_one/src_shop', picked({ query: () => Promise.reject(new Error('gone')) }));
    expect(await later()!.open('d_one', 'src_shop', '')).toEqual({ unavailable: 'unreachable' });
  });
});
