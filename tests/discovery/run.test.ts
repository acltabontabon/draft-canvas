import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { compareSnapshots, discover, DiscoveryError, memoryReader, sameFindings, scopedReader, snapshotText, type Provider, type Snapshot } from '../../src/discovery';
import { sha256Hex } from '../../src/lib/sha256';
import { lineProvider, parse, run, SHOP, SOURCE, stateOf, ticking, watched } from './support';

const withoutTaken = (snapshot: Snapshot): string => snapshotText({ ...snapshot, taken: { at: '2026-01-01T00:00:00.000Z', ms: 0 } });

describe('a discovery run', () => {
  it('reads what the providers chose, and accounts for every file of theirs', async () => {
    const reader = watched(SHOP);
    const snapshot = await run(reader, [lineProvider()]);
    expect(reader.lists).toBe(1);
    expect(reader.reads.sort()).toEqual(['billing.svc', 'orders.svc', 'stock.svc']);
    expect(snapshot.schema).toBe('draftcanvas.discovery/1');
    expect(snapshot.source).toEqual(SOURCE);
    expect(snapshot.scope).toBe('');
    expect(snapshot.providers).toEqual([{ id: 'lines', version: 1 }]);
    expect(snapshot.listing).toEqual({ complete: true, files: 5 });
    expect(snapshot.units).toEqual([
      { path: 'billing.svc', provider: 'lines', state: 'scanned' },
      { path: 'orders.svc', provider: 'lines', state: 'scanned' },
      { path: 'stock.svc', provider: 'lines', state: 'scanned' },
    ]);
    expect(snapshot.facts.map((fact) => [fact.kind, fact.name, fact.origin, fact.resolution, fact.by])).toEqual(expect.arrayContaining([['application', 'orders', 'found', 'resolved', 'lines']]));
    expect(snapshot.facts).toHaveLength(3);
    const byName = new Map(snapshot.facts.map((fact) => [fact.name, fact.id]));
    expect(snapshot.links.map((link) => [link.from, link.to, link.resolution]).sort()).toEqual(
      [
        [byName.get('orders'), byName.get('billing'), 'resolved'],
        [byName.get('orders'), byName.get('stock'), 'resolved'],
        // Named in the file and not found: kept as the key it asks for, never as a guess.
        [byName.get('stock'), { unresolved: 'warehouse' }, 'unresolved'],
      ].sort(),
    );
  });

  it('writes the same bytes whatever order the file system lists in, apart from when it ran', async () => {
    const straight = await run(watched(SHOP), [lineProvider()]);
    await fc.assert(
      fc.asyncProperty(fc.shuffledSubarray(Object.keys(SHOP), { minLength: Object.keys(SHOP).length }), async (order) => {
        const shuffled = await run(watched(SHOP, { order: () => order }), [lineProvider()]);
        expect(withoutTaken(shuffled)).toBe(withoutTaken(straight));
        expect(sameFindings(shuffled, straight)).toBe(true);
      }),
      { numRuns: 25, seed: 11 },
    );
    // The providers too: the order they are handed in is not the order they run in.
    const other: Provider = { id: 'aaa', version: 1, select: () => [], discover: async () => ({ facts: [], links: [], units: [] }) };
    expect(withoutTaken(await run(watched(SHOP), [lineProvider(), other]))).toBe(withoutTaken(await run(watched(SHOP), [other, lineProvider()])));
  });

  it('differs between two runs only in `taken`', async () => {
    const first = await discover(memoryReader(SHOP), { source: SOURCE, providers: [lineProvider()], now: ticking(Date.UTC(2026, 0, 1)) });
    const second = await discover(memoryReader(SHOP), { source: SOURCE, providers: [lineProvider()], now: ticking(Date.UTC(2026, 5, 1)) });
    expect(first.taken.at).not.toBe(second.taken.at);
    expect(sameFindings(first, second)).toBe(true);
    expect(snapshotText(first)).not.toBe(snapshotText(second));
    expect(withoutTaken(first)).toBe(withoutTaken(second));
    // And what the person calls the source is theirs to change: it is no part of what was found.
    expect(sameFindings(first, { ...second, source: { ...second.source, name: 'Renamed' } })).toBe(true);
    expect(sameFindings(first, { ...second, source: { ...second.source, id: 'src_other' } })).toBe(false);
  });

  it('gives a fact the same id when unrelated things are added around it', async () => {
    const before = await run(memoryReader(SHOP), [lineProvider()]);
    const after = await run(memoryReader({ ...SHOP, 'a-first.svc': 'a-first\n', 'zz/last.svc': 'last\n-> other\n', 'unrelated.md': 'x' }), [lineProvider()]);
    const ids = (snapshot: Snapshot) => new Map(snapshot.facts.map((fact) => [fact.name, fact.id]));
    for (const [name, id] of ids(before)) expect(ids(after).get(name), name).toBe(id);
    const linkIds = new Set(after.links.map((link) => link.id));
    for (const link of before.links) expect(linkIds.has(link.id)).toBe(true);
    expect(new Set(after.facts.map((fact) => fact.id)).size).toBe(after.facts.length);
    for (const fact of after.facts) expect(fact.id).toMatch(/^f_[0-9a-f]{16}$/);
  });

  it('hashes exactly the files that were read, and nothing else in the source', async () => {
    const base = await run(memoryReader(SHOP), [lineProvider()]);
    const expected = sha256Hex(['billing.svc', 'orders.svc', 'stock.svc'].map((path) => `${path}\u0000${sha256Hex(SHOP[path]!)}\n`).join(''));
    expect(base.revision).toEqual({ content: expected });
    // A file no provider reads can change, appear or go: the revision is the same.
    const unrelated = await run(memoryReader({ ...SHOP, 'README.md': 'rewritten', 'new.md': 'x' }), [lineProvider()]);
    expect(unrelated.revision.content).toBe(expected);
    // A file that was read changes it, by a byte.
    const edited = await run(memoryReader({ ...SHOP, 'billing.svc': 'billing \n' }), [lineProvider()]);
    expect(edited.revision.content).not.toBe(expected);
    // What the caller knows of the commit is carried, never worked out.
    const clean = await run(memoryReader(SHOP), [lineProvider()], { revision: { commit: 'a1b2c3d4e5f6' } });
    expect(clean.revision).toEqual({ commit: 'a1b2c3d4e5f6', content: expected });
    const dirty = await run(memoryReader(SHOP), [lineProvider()], { revision: { commit: 'a1b2c3d4e5f6', dirty: true } });
    expect(dirty.revision).toEqual({ commit: 'a1b2c3d4e5f6', dirty: true, content: expected });
  });

  it('stops at the budget, says which files it did not reach, and reads no further', async () => {
    const reader = watched(SHOP);
    const snapshot = await run(reader, [lineProvider()], { budget: 2 });
    expect(reader.reads).toEqual(['billing.svc']);
    expect(stateOf(snapshot, 'billing.svc')).toBe('scanned');
    expect(stateOf(snapshot, 'orders.svc')).toBe('budget');
    expect(stateOf(snapshot, 'stock.svc')).toBe('budget');
    expect(snapshot.facts.map((fact) => fact.name)).toEqual(['billing']);
    // The same budget stops at the same place, every time.
    expect(withoutTaken(await run(watched(SHOP), [lineProvider()], { budget: 2 }))).toBe(withoutTaken(snapshot));
    // And a provider that never got to start has every file of its own marked the same way.
    const later = lineProvider({ id: 'zlater', select: (paths) => paths.filter((path) => path.endsWith('.md')) });
    const both = await run(watched(SHOP), [lineProvider(), later], { budget: 2 });
    expect(stateOf(both, 'README.md', 'zlater')).toBe('budget');
  });

  it('stops when it is cancelled, promptly, and says what it had not read', async () => {
    const controller = new AbortController();
    const reader = watched(SHOP, { onRead: (path) => path === 'orders.svc' && controller.abort() });
    const snapshot = await run(reader, [lineProvider()], { signal: controller.signal });
    // Cancelled while the second file was being read: that read is not used, and there is no third.
    expect(reader.reads).toEqual(['billing.svc', 'orders.svc']);
    expect(stateOf(snapshot, 'billing.svc')).toBe('scanned');
    expect(stateOf(snapshot, 'orders.svc')).toBe('cancelled');
    expect(stateOf(snapshot, 'stock.svc')).toBe('cancelled');
    expect(snapshot.facts.map((fact) => fact.name)).toEqual(['billing']);
    // What the cancelled read returned is no part of the revision.
    expect(snapshot.revision.content).toBe(sha256Hex(`billing.svc\u0000${sha256Hex(SHOP['billing.svc']!)}\n`));
    expect(parse(JSON.parse(snapshotText(snapshot))).ok).toBe(true);
  });

  it('reads nothing at all when it is cancelled before it starts', async () => {
    const controller = new AbortController();
    controller.abort();
    const reader = watched(SHOP);
    const snapshot = await run(reader, [lineProvider()], { signal: controller.signal });
    expect(reader.lists).toBe(0);
    expect(reader.reads).toEqual([]);
    expect(snapshot.listing).toEqual({ complete: false, files: 0 });
    expect(snapshot.facts).toEqual([]);
  });

  it('marks the files of a provider that fails as failed, keeps nothing of its findings, and carries on', async () => {
    const broken = lineProvider({
      id: 'broken',
      async discover(context) {
        await context.read(context.files[0]!);
        throw new Error('/Users/someone/secret-path leaked in a message');
      },
    });
    const snapshot = await run(watched(SHOP), [broken, lineProvider()]);
    expect(snapshot.units.filter((unit) => unit.provider === 'broken').map((unit) => [unit.path, unit.state])).toEqual([
      ['billing.svc', 'failed'],
      ['orders.svc', 'failed'],
      ['stock.svc', 'failed'],
    ]);
    expect(snapshot.facts.every((fact) => fact.by === 'lines')).toBe(true);
    expect(snapshot.facts).toHaveLength(3);
    expect(stateOf(snapshot, 'orders.svc')).toBe('scanned');
    // What the provider threw is never written down.
    expect(snapshotText(snapshot)).not.toContain('secret-path');
  });

  it('never lets a provider say a file was read that was not', async () => {
    const boastful = lineProvider({
      async discover(context) {
        await context.read('orders.svc');
        return {
          facts: [
            { kind: 'application', key: 'a', name: 'orders', origin: 'found', refs: [{ path: 'orders.svc' }] },
            // Cites a file it never read: not kept.
            { kind: 'application', key: 'b', name: 'billing', origin: 'found', refs: [{ path: 'billing.svc' }] },
            // Cites a file outside what it was given: not kept.
            { kind: 'application', key: 'c', name: 'readme', origin: 'found', refs: [{ path: 'README.md' }] },
          ] as never,
          links: [],
          units: context.files.map((path) => ({ path, state: 'scanned' as const })),
        };
      },
    });
    const reader = watched(SHOP);
    const snapshot = await run(reader, [boastful]);
    expect(reader.reads).toEqual(['orders.svc']);
    expect(snapshot.facts.map((fact) => fact.name)).toEqual(['orders']);
    // It reported things that could not be kept and cannot be pinned on a file it read, so the one
    // file it did read is not said to be fully accounted for either.
    expect(stateOf(snapshot, 'orders.svc')).toBe('unresolved');
    // Said to be scanned, and never read: the run's own account stands, not the claim.
    expect(snapshot.units.find((unit) => unit.path === 'billing.svc')).toEqual({ path: 'billing.svc', provider: 'lines', state: 'not-scanned', reason: 'Its reader was handed it and did not read it.' });
    expect(stateOf(snapshot, 'stock.svc')).toBe('not-scanned');
  });

  it('refuses a read outside what the provider chose, without reaching the reader', async () => {
    const answers: string[] = [];
    const nosy = lineProvider({
      async discover(context) {
        for (const path of ['README.md', '../outside.svc', '/etc/passwd', 'C:\\Windows\\win.ini', 'docs/notes.txt']) answers.push((await context.read(path)).status);
        return { facts: [], links: [], units: [] };
      },
    });
    const reader = watched(SHOP);
    await run(reader, [nosy]);
    expect(answers).toEqual(['outside', 'outside', 'outside', 'outside', 'outside']);
    expect(reader.reads).toEqual([]);
  });

  it('keeps nothing a sanitizer would not', async () => {
    const careless = lineProvider({
      async discover(context) {
        for (const path of context.files) await context.read(path);
        const ref = [{ path: 'orders.svc' }];
        return {
          facts: [
            { kind: 'application', key: '1', name: 'orders', origin: 'found', refs: ref },
            { kind: 'application', key: '2', name: 'DB_PASSWORD=hunter2', origin: 'found', refs: ref },
            { kind: 'application', key: '3', name: 'orders', origin: 'found', refs: ref, attrs: { url: 'postgres://admin:hunter2@db/orders' } },
            { kind: 'channel', key: '4', name: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9', origin: 'found', refs: ref },
            { kind: 'application', key: '5', name: 'guessed', origin: 'inferred', refs: ref },
            { kind: 'application', key: '6', name: 'orders', origin: 'found', refs: [{ path: 'orders.svc', symbol: 'password = "hunter2"' }] },
            { kind: 'application', key: '7', name: 'orders', origin: 'found', refs: ref, why: 'because sk_' + 'live_4eC39HqLyjWDarjtT1zdp7dc' },
          ] as never,
          links: [],
          units: context.files.map((path) => ({ path, state: 'scanned' as const })),
        };
      },
    });
    const snapshot = await run(watched(SHOP), [careless]);
    expect(snapshot.facts.map((fact) => fact.name)).toEqual(['orders']);
    expect(snapshotText(snapshot)).not.toMatch(/hunter2|eyJ|sk_live|guessed/);
    // The file those came from is not said to be fully accounted for.
    expect(stateOf(snapshot, 'orders.svc')).toBe('unresolved');
    expect(stateOf(snapshot, 'billing.svc')).toBe('scanned');
  });

  it('holds what a provider says of a file to what a unit may say', async () => {
    const loose = lineProvider({
      async discover(context) {
        for (const path of context.files.slice(0, 2)) await context.read(path);
        return {
          facts: [],
          links: [],
          units: [
            // A reason that is not one it made with `because`, a state that is the run's to give, and a file it never read.
            { path: 'billing.svc', state: 'unsupported', reason: 'DB_PASSWORD=hunter2 at /Users/someone/shop' },
            { path: 'orders.svc', state: 'absent', reason: 'gone' },
            { path: 'stock.svc', state: 'skipped', reason: 'A plain sentence, and still not one made here.' },
          ] as never,
        };
      },
    });
    const snapshot = await run(watched(SHOP), [loose]);
    expect(snapshot.units).toEqual([
      { path: 'billing.svc', provider: 'lines', state: 'unresolved', reason: 'Something read from it was not kept.' },
      { path: 'orders.svc', provider: 'lines', state: 'not-scanned', reason: 'Its reader read it and did not say what it made of it.' },
      { path: 'stock.svc', provider: 'lines', state: 'not-scanned', reason: 'Its reader was handed it and did not read it.' },
    ]);
    expect(snapshotText(snapshot)).not.toMatch(/hunter2|Users|sk_live/);
    expect(parse(JSON.parse(snapshotText(snapshot))).ok).toBe(true);
  });

  it('takes a sentence from a provider only when it is one its reader declared, made with the run\u2019s own `because`', async () => {
    const made: string[] = [];
    const speaker = lineProvider({
      async discover(context) {
        for (const path of context.files) await context.read(path);
        const { because } = context;
        const name = context.sanitize.name('orders')!;
        const ref = [{ path: 'orders.svc' }];
        const fromFile = 'password = "hunter2"';
        made.push(
          because('named', name, 3),
          // A sentence that was not declared, text from a file in a place, a phrase in a place, too few for the places.
          because('Read from the file: {name}', name),
          because('named', fromFile as never, 3),
          because('named', 'a plain phrase with spaces' as never, 3),
          because('named', name),
          // What used to pass for a template: a frozen list of words with their raw text.
          (because as unknown as (words: unknown, ...rest: unknown[]) => string)(Object.freeze(Object.assign(['Read from the file: ', ''], { raw: ['Read from the file: ', ''] })), name),
        );
        return {
          facts: [
            { kind: 'application', key: '1', name, origin: 'inferred', refs: ref, why: made[0] },
            // The same words, typed out and not made here: not taken.
            { kind: 'application', key: '2', name, origin: 'inferred', refs: ref, why: 'Named in billing, on line 3.' },
            // Text from a file in the place of a sentence.
            { kind: 'application', key: '3', name, origin: 'inferred', refs: ref, why: fromFile },
            { kind: 'application', key: '4', name, origin: 'inferred', refs: ref, why: made[2] },
          ] as never,
          links: [],
          units: context.files.map((path) => ({ path, state: 'scanned' as const })),
        };
      },
    });
    const snapshot = await run(watched(SHOP), [speaker]);
    expect(made).toEqual(['Named in orders, on line 3.', '', '', '', '', '']);
    expect(snapshot.facts.map((fact) => fact.why)).toEqual(['Named in orders, on line 3.']);
    expect(snapshotText(snapshot)).not.toMatch(/hunter2|billing, on line/);
    expect(stateOf(snapshot, 'orders.svc')).toBe('unresolved');
    expect(parse(JSON.parse(snapshotText(snapshot))).ok).toBe(true);
  });

  it('gives every file a provider chose a unit, whatever the provider forgets', async () => {
    // Reads everything, finds everything, and reports on nothing.
    const forgetful = lineProvider({
      async discover(context) {
        const facts = [];
        for (const path of context.files) {
          const read = await context.read(path);
          if (read.status !== 'ok') continue;
          const name = context.sanitize.name(path.slice(0, -4))!;
          facts.push({ kind: 'application' as const, key: path, name, origin: 'found' as const, refs: [{ path }] });
        }
        return { facts, links: [], units: [] };
      },
    });
    const careful = await run(memoryReader(SHOP), [lineProvider()]);
    const snapshot = await run(memoryReader(SHOP), [forgetful], { previous: careful });
    expect(snapshot.units).toEqual(['billing.svc', 'orders.svc', 'stock.svc'].map((path) => ({ path, provider: 'lines', state: 'not-scanned', reason: 'Its reader read it and did not say what it made of it.' })));
    // And one that reads only some of what it chose, and says so of none.
    const lazy = lineProvider({
      async discover(context) {
        const path = context.files[0]!;
        await context.read(path);
        const name = context.sanitize.name(path.slice(0, -4))!;
        return { facts: [{ kind: 'application', key: path, name, origin: 'found', refs: [{ path, line: 1, symbol: name }] }], links: [], units: [{ path, state: 'scanned' }] };
      },
    });
    const partial = await run(memoryReader(SHOP), [lazy], { previous: careful });
    expect(partial.units.map((unit) => [unit.path, unit.state])).toEqual([['billing.svc', 'scanned'], ['orders.svc', 'not-scanned'], ['stock.svc', 'not-scanned']]);
    // Neither lets a comparison say something is no longer found: there is nothing conclusive to say it from.
    for (const later of [snapshot, partial]) {
      const comparison = compareSnapshots(careful, later);
      expect(comparison.counts.facts.gone + comparison.counts.links.gone).toBe(0);
    }
    expect(compareSnapshots(careful, snapshot).counts.facts).toEqual({ new: 0, gone: 0, changed: 0, same: 0, inconclusive: 3 });
    expect(compareSnapshots(careful, partial).counts.facts).toEqual({ new: 0, gone: 0, changed: 0, same: 1, inconclusive: 2 });
  });

  it('reads no more files than a provider\u2019s limit, and says which were left', async () => {
    const reader = watched(SHOP);
    const limited = lineProvider({ limit: 2 });
    const snapshot = await run(reader, [limited]);
    expect(reader.reads).toEqual(['billing.svc', 'orders.svc']);
    expect(snapshot.units).toEqual([
      { path: 'billing.svc', provider: 'lines', state: 'scanned' },
      { path: 'orders.svc', provider: 'lines', state: 'scanned' },
      { path: 'stock.svc', provider: 'lines', state: 'skipped', reason: 'Past the limit of 2 files this reader reads in one run.' },
    ]);
  });

  it('keeps a path as a location, and only when it is one', async () => {
    const hidden = `evil\u202egnp.svc`;
    const files = { ...SHOP, [hidden]: 'evil\n', [`${'d/'.repeat(260)}deep.svc`]: 'deep\n', 'ctl\u0007.svc': 'ctl\n', 'with space/ok.svc': 'ok\n' };
    const listing = { list: async () => ({ paths: Object.keys(files), truncated: false }), read: async (path: string) => ({ status: 'ok' as const, text: files[path as keyof typeof files] ?? '' }) };
    const reader = watched({});
    const snapshot = await run({ list: listing.list, read: async (path) => (reader.reads.push(path), listing.read(path)) }, [lineProvider()]);
    // Three paths could not be kept as locations: not read, counted, and the listing is not complete.
    expect(snapshot.listing).toEqual({ complete: false, files: 6, refused: 3 });
    expect(reader.reads.sort()).toEqual(['billing.svc', 'orders.svc', 'stock.svc', 'with space/ok.svc']);
    expect(snapshot.units.map((unit) => unit.path)).toEqual(['billing.svc', 'orders.svc', 'stock.svc', 'with space/ok.svc']);
    expect(snapshotText(snapshot)).not.toMatch(/evil|deep\.svc|ctl/);
    expect(parse(JSON.parse(snapshotText(snapshot))).ok).toBe(true);
    // And nothing a provider reports about a path outside the scope, or not a path, is kept.
    const astray = lineProvider({
      async discover(context) {
        await context.read('orders.svc');
        const name = context.sanitize.name('orders')!;
        return { facts: [{ kind: 'application', key: 'x', name, origin: 'found', refs: [{ path: 'orders.svc' }, { path: '../outside.svc' }] }], links: [], units: [{ path: 'orders.svc', state: 'scanned' }] };
      },
    });
    expect((await run(memoryReader(SHOP), [astray])).facts).toEqual([]);
    await expect(run(memoryReader(SHOP), [lineProvider()], { scope: 'ser\u202evices' })).rejects.toBeInstanceOf(DiscoveryError);
  });

  it('tells a provider what the person calls the source, when that can be kept', async () => {
    const names: (string | null)[] = [];
    const asking = lineProvider({ async discover(context) { names.push(context.source.name); return { facts: [], links: [], units: [] }; } });
    await run(memoryReader(SHOP), [asking], { source: { id: 'src_shop', name: '  Shop platform  ' } });
    // What cannot be seen in a name is taken out of it before anything is called by it.
    await run(memoryReader(SHOP), [asking], { source: { id: 'src_shop', name: 'Shop\u202emrof\u200b\u0085' } });
    expect(names).toEqual(['Shop platform', 'Shopmrof']);
  });

  it('keeps to the scope it was given, and names paths the same way whatever the scope', async () => {
    const files = { 'services/orders/orders.svc': 'orders\n', 'services/billing/billing.svc': 'billing\n', 'tools/tool.svc': 'tool\n' };
    const reader = watched(files);
    const snapshot = await run(reader, [lineProvider()], { scope: './services/' });
    expect(snapshot.scope).toBe('services');
    expect(snapshot.listing.files).toBe(2);
    expect(reader.reads.sort()).toEqual(['services/billing/billing.svc', 'services/orders/orders.svc']);
    expect(snapshot.units.map((unit) => unit.path)).toEqual(['services/billing/billing.svc', 'services/orders/orders.svc']);
    const whole = await run(watched(files), [lineProvider()]);
    const named = (from: Snapshot, name: string) => from.facts.find((fact) => fact.name === name)!;
    expect(named(snapshot, 'orders')).toEqual(named(whole, 'orders'));
    await expect(run(reader, [lineProvider()], { scope: '../elsewhere' })).rejects.toBeInstanceOf(DiscoveryError);
    await expect(run(reader, [lineProvider()], { scope: '/abs' })).rejects.toBeInstanceOf(DiscoveryError);
  });

  it('narrows a reader and never widens it', async () => {
    const inner = watched({ 'a/x.txt': 'x', 'b/y.txt': 'y', 'a-b/z.txt': 'z' });
    const scoped = scopedReader(inner, 'a');
    expect((await scoped.list()).paths).toEqual(['a/x.txt']);
    expect((await scoped.read('a/x.txt')).status).toBe('ok');
    for (const path of ['b/y.txt', 'a-b/z.txt', 'a/../b/y.txt', '/a/x.txt', '']) expect((await scoped.read(path)).status, path).toBe('outside');
    expect(inner.reads).toEqual(['a/x.txt']);
  });

  it('says a file is absent only by comparison, and only when the listing ran to its end', async () => {
    const first = await run(memoryReader(SHOP), [lineProvider()]);
    const { 'billing.svc': _gone, ...rest } = SHOP;

    const complete = await run(memoryReader(rest), [lineProvider()], { previous: first });
    expect(stateOf(complete, 'billing.svc')).toBe('absent');
    expect(complete.facts.map((fact) => fact.name).sort()).toEqual(['orders', 'stock']);

    const truncated = await run(memoryReader(rest, { truncated: true }), [lineProvider()], { previous: first });
    expect(truncated.listing.complete).toBe(false);
    expect(truncated.units.find((unit) => unit.path === 'billing.svc')).toEqual({ path: 'billing.svc', provider: 'lines', state: 'not-scanned', reason: 'The listing was not complete.' });

    const failing = { list: async () => Promise.reject(new Error('disk')), read: async () => ({ status: 'missing' as const }) };
    const failed = await run(failing, [lineProvider()], { previous: first });
    expect(failed.listing).toEqual({ complete: false, files: 0 });
    expect(failed.units.map((unit) => unit.state)).toEqual(['not-scanned', 'not-scanned', 'not-scanned']);

    const controller = new AbortController();
    controller.abort();
    const cancelled = await run(memoryReader(rest), [lineProvider()], { previous: first, signal: controller.signal });
    expect(cancelled.units.every((unit) => unit.state === 'not-scanned')).toBe(true);
    expect(cancelled.units.some((unit) => unit.state === 'absent')).toBe(false);

    // Without an earlier snapshot there is nothing to be absent from.
    expect((await run(memoryReader(rest), [lineProvider()])).units.map((unit) => unit.path)).toEqual(['orders.svc', 'stock.svc']);
    // Said once: a file that was already absent is not carried from run to run.
    const again = await run(memoryReader(rest), [lineProvider()], { previous: complete });
    expect(stateOf(again, 'billing.svc')).toBeUndefined();
  });

  it('never takes an earlier snapshot of another source for this one', async () => {
    const first = await run(memoryReader(SHOP), [lineProvider()]);
    await expect(discover(memoryReader(SHOP), { source: { id: 'src_other', name: 'Shop' }, providers: [lineProvider()], previous: first })).rejects.toThrow('The earlier snapshot is of another source.');
  });

  it('accounts for a file that could not be read, by why', async () => {
    const reader = {
      list: async () => ({ paths: ['big.svc', 'bin.svc', 'gone.svc', 'link.svc', 'locked.svc', 'ok.svc'], truncated: false }),
      read: async (path: string) =>
        path === 'big.svc' ? ({ status: 'too-large' } as const)
        : path === 'bin.svc' ? ({ status: 'binary' } as const)
        : path === 'gone.svc' ? ({ status: 'missing' } as const)
        : path === 'link.svc' ? ({ status: 'outside' } as const)
        : path === 'locked.svc' ? ({ status: 'unreadable', detail: 'EACCES /Users/someone/locked.svc' } as const)
        : ({ status: 'ok', text: 'ok\n' } as const),
    };
    const snapshot = await run(reader, [lineProvider()]);
    expect(snapshot.units.map((unit) => [unit.path, unit.state])).toEqual([
      ['big.svc', 'skipped'],
      ['bin.svc', 'skipped'],
      ['gone.svc', 'not-scanned'],
      ['link.svc', 'failed'],
      ['locked.svc', 'failed'],
      ['ok.svc', 'scanned'],
    ]);
    // A reader's own detail (it may hold a path) is never copied.
    expect(snapshotText(snapshot)).not.toContain('EACCES');
    expect(snapshotText(snapshot)).not.toContain('/Users/');
  });

  it('writes a snapshot its own reader takes back unchanged', async () => {
    const snapshot = await run(memoryReader(SHOP), [lineProvider()], { revision: { commit: 'a1b2c3d', dirty: true } });
    const parsed = parse(JSON.parse(snapshotText(snapshot)));
    expect(parsed.ok && snapshotText(parsed.snapshot)).toBe(snapshotText(snapshot));
  });

  it('refuses a request that is wrong rather than writing a snapshot of it', async () => {
    const reader = memoryReader(SHOP);
    await expect(discover(reader, { source: { id: '', name: 'x' }, providers: [] })).rejects.toBeInstanceOf(DiscoveryError);
    await expect(discover(reader, { source: SOURCE, providers: [lineProvider(), lineProvider()] })).rejects.toThrow('Two providers are called "lines".');
    await expect(discover(reader, { source: SOURCE, providers: [lineProvider({ id: 'Bad Id' })] })).rejects.toBeInstanceOf(DiscoveryError);
    await expect(discover(reader, { source: SOURCE, providers: [lineProvider()], revision: { commit: 'HEAD' } })).rejects.toBeInstanceOf(DiscoveryError);
  });
});
