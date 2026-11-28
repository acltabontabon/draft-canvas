import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { canonicalSnapshot, DISCOVERY_LIMITS, factId, linkId, memoryReader, parseSnapshot, sameFindings, snapshotText, type Snapshot } from '../../src/discovery';
import { lineProvider, run, SHOP } from './support';

const good = async (): Promise<Snapshot> => run(memoryReader(SHOP), [lineProvider()], { revision: { commit: 'a1b2c3d4', dirty: true } });
const raw = async (): Promise<Record<string, unknown>> => JSON.parse(snapshotText(await good()));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;

describe('a snapshot from a file is untrusted input', () => {
  it('takes back what a run wrote, unchanged', async () => {
    const snapshot = await good();
    const parsed = parseSnapshot(JSON.parse(snapshotText(snapshot)));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.snapshot).toEqual(snapshot);
  });

  it('drops a field it does not know, at every level, and keeps the rest', async () => {
    const value: Loose = await raw();
    value.extra = { absolute: '/Users/someone/repo' };
    value.source.path = '/Users/someone/repo';
    value.source.remote = 'git@example.com:shop/shop.git';
    value.revision.branch = 'main';
    value.facts[0].contents = 'the whole file';
    value.facts[0].refs[0].text = 'export class Orders {}';
    value.units[0].absolutePath = '/Users/someone/repo/orders.svc';
    value.links[0].env = { DB_PASSWORD: 'hunter2' };
    const parsed = parseSnapshot(value);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const text = snapshotText(parsed.snapshot);
    expect(text).not.toMatch(/Users|git@|main|whole file|export class|hunter2/);
    expect(sameFindings(parsed.snapshot, await good())).toBe(true);
  });

  it.each([
    ['not an object', () => 'snapshot'],
    ['an array', () => []],
    ['null', () => null],
    ['another schema', (value: Loose) => ({ ...value, schema: 'draftcanvas.check/1' })],
    ['a newer version', (value: Loose) => ({ ...value, schema: 'draftcanvas.discovery/2' })],
    ['a source without an id', (value: Loose) => ({ ...value, source: { name: 'Shop' } })],
    ['a source id with a control character', (value: Loose) => ({ ...value, source: { id: 'src\u0000x', name: 'Shop' } })],
    ['a source name over two lines', (value: Loose) => ({ ...value, source: { id: 'src_shop', name: 'Shop\nrm -rf' } })],
    ['an absolute scope', (value: Loose) => ({ ...value, scope: '/Users/someone' })],
    ['a scope that leads out', (value: Loose) => ({ ...value, scope: '../..' })],
    ['a scope spelled two ways', (value: Loose) => ({ ...value, scope: './services/' })],
    ['a provider with no version', (value: Loose) => ({ ...value, providers: [{ id: 'lines' }] })],
    ['the same provider twice', (value: Loose) => ({ ...value, providers: [...value.providers, ...value.providers] })],
    ['a content hash that is not one', (value: Loose) => ({ ...value, revision: { content: 'abc' } })],
    ['a commit that is a ref name', (value: Loose) => ({ ...value, revision: { ...value.revision, commit: 'refs/heads/main' } })],
    ['a listing with no count', (value: Loose) => ({ ...value, listing: { complete: true } })],
    ['a unit with an absolute path', (value: Loose) => ({ ...value, units: [{ path: '/etc/passwd', provider: 'lines', state: 'scanned' }] })],
    ['a unit that leads out', (value: Loose) => ({ ...value, units: [{ path: '../../.ssh/id_rsa', provider: 'lines', state: 'scanned' }] })],
    ['a unit with a drive letter', (value: Loose) => ({ ...value, units: [{ path: 'C:\\Users\\x', provider: 'lines', state: 'scanned' }] })],
    ['a unit outside the scope it says was read', (value: Loose) => ({ ...value, scope: 'services', facts: [], links: [], units: [{ path: 'tools/a.svc', provider: 'lines', state: 'scanned' }] })],
    ['a unit whose path reads backwards', (value: Loose) => ({ ...value, units: [{ path: 'evil\u202egnp.svc', provider: 'lines', state: 'scanned' }] })],
    ['a unit whose path hides a character', (value: Loose) => ({ ...value, units: [{ path: 'a\u200bb.svc', provider: 'lines', state: 'scanned' }] })],
    ['a unit whose path is longer than a path is', (value: Loose) => ({ ...value, units: [{ path: `${'d/'.repeat(260)}a.svc`, provider: 'lines', state: 'scanned' }] })],
    ['a unit whose path is not normalized', (value: Loose) => ({ ...value, units: [{ path: './a//b.svc', provider: 'lines', state: 'scanned' }] })],
    ['a reference outside the scope', (value: Loose) => ({ ...value, scope: 'services', units: [], links: [], facts: [{ ...value.facts[0], refs: [{ path: 'orders.svc' }] }] })],
    ['a listing that counts refused paths and says it is complete', (value: Loose) => ({ ...value, listing: { complete: true, files: 3, refused: 2 } })],
    ['a module named as some other source is', (value: Loose) => ({ ...value, links: [], facts: [{ ...value.facts[0], kind: 'module', name: 'Another source' }] })],
    ['a unit in a state there is none of', (value: Loose) => ({ ...value, units: [{ path: 'a.svc', provider: 'lines', state: 'verified' }] })],
    ['a unit of a provider that did not run', (value: Loose) => ({ ...value, units: [{ path: 'a.svc', provider: 'ghost', state: 'scanned' }] })],
    ['the same unit twice', (value: Loose) => ({ ...value, units: [value.units[0], value.units[0]] })],
    ['a file said to be absent under a listing that did not finish', (value: Loose) => ({ ...value, listing: { complete: false, files: 3 }, units: [{ path: 'a.svc', provider: 'lines', state: 'absent' }] })],
    ['a fact with an id that is a position', (value: Loose) => ({ ...value, links: [], facts: [{ ...value.facts[0], id: '0' }] })],
    ['a fact of no kind there is', (value: Loose) => ({ ...value, links: [], facts: [{ ...value.facts[0], kind: 'secret' }] })],
    ['a fact named with a control character', (value: Loose) => ({ ...value, links: [], facts: [{ ...value.facts[0], name: 'orders\u0007' }] })],
    ['a fact named with a secret', (value: Loose) => ({ ...value, links: [], facts: [{ ...value.facts[0], name: 'AKIAIOSFODNN7EXAMPLE' }] })],
    ['a fact named with an assignment', (value: Loose) => ({ ...value, links: [], facts: [{ ...value.facts[0], name: 'DB_PASSWORD=hunter2' }] })],
    ['a fact named with a URL that signs in', (value: Loose) => ({ ...value, links: [], facts: [{ ...value.facts[0], kind: 'external', name: 'https://admin:hunter2@db.internal' }] })],
    ['a fact with no reference', (value: Loose) => ({ ...value, links: [], facts: [{ ...value.facts[0], refs: [] }] })],
    ['a fact with too many references', (value: Loose) => ({ ...value, links: [], facts: [{ ...value.facts[0], refs: Array.from({ length: DISCOVERY_LIMITS.refs + 1 }, (_unused, line) => ({ path: 'orders.svc', line: line + 1 })) }] })],
    ['a reference with an absolute path', (value: Loose) => ({ ...value, links: [], facts: [{ ...value.facts[0], refs: [{ path: '/Users/someone/orders.svc' }] }] })],
    ['a reference on line zero', (value: Loose) => ({ ...value, links: [], facts: [{ ...value.facts[0], refs: [{ path: 'orders.svc', line: 0 }] }] })],
    ['a reference whose symbol is a statement', (value: Loose) => ({ ...value, links: [], facts: [{ ...value.facts[0], refs: [{ path: 'orders.svc', symbol: 'password = "hunter2"' }] }] })],
    ['an attribute that is an object', (value: Loose) => ({ ...value, links: [], facts: [{ ...value.facts[0], attrs: { nested: { deep: true } } }] })],
    ['an attribute that is a configuration value', (value: Loose) => ({ ...value, links: [], facts: [{ ...value.facts[0], attrs: { url: 'jdbc:postgresql://db:5432/orders?user=admin&password=hunter2' } }] })],
    ['an attribute called constructor', (value: Loose) => ({ ...value, links: [], facts: [{ ...value.facts[0], attrs: { constructor: 'x' } }] })],
    ['too many attributes', (value: Loose) => ({ ...value, links: [], facts: [{ ...value.facts[0], attrs: Object.fromEntries(Array.from({ length: DISCOVERY_LIMITS.attrs + 1 }, (_unused, index) => [`a${index}`, index])) }] })],
    ['an inference that does not say why', (value: Loose) => ({ ...value, links: [], facts: [{ ...value.facts[0], origin: 'inferred' }] })],
    ['a why that holds a value', (value: Loose) => ({ ...value, links: [], facts: [{ ...value.facts[0], why: 'It uses sk_' + 'live_4eC39HqLyjWDarjtT1zdp7dc.' }] })],
    ['a fact within itself', (value: Loose) => ({ ...value, links: [], facts: [{ ...value.facts[0], within: value.facts[0].id }] })],
    ['a fact within one that is not there', (value: Loose) => ({ ...value, links: [], facts: [{ ...value.facts[0], within: 'f_0000000000000000' }] })],
    ['the same fact twice', (value: Loose) => ({ ...value, facts: [...value.facts, value.facts[0]] })],
    ['a link from a fact that is not there', (value: Loose) => ({ ...value, links: [{ ...value.links[0], from: 'f_0000000000000000' }] })],
    ['a link to a fact that is not there', (value: Loose) => ({ ...value, links: [{ ...value.links[0], to: 'f_0000000000000000', resolution: 'resolved' }] })],
    ['a link said to be resolved with an end that is not', (value: Loose) => ({ ...value, links: [{ ...value.links[0], to: { unresolved: 'warehouse' }, resolution: 'resolved' }] })],
    ['an unresolved end that is a value', (value: Loose) => ({ ...value, links: [{ ...value.links[0], to: { unresolved: 'orders topic = orders-placed' }, resolution: 'unresolved' }] })],
    ['a time that is not one', (value: Loose) => ({ ...value, taken: { at: 'yesterday', ms: 3 } })],
    ['a negative duration', (value: Loose) => ({ ...value, taken: { ...value.taken, ms: -1 } })],
  ] as [string, (value: Loose) => unknown][])('refuses %s', async (_name, spoil) => {
    const result = parseSnapshot(spoil(await raw()));
    expect(result.ok).toBe(false);
    // The reason names where, and never repeats what was there.
    if (!result.ok) expect(result.error).not.toMatch(/hunter2|AKIA|sk_live|passwd|id_rsa|Users/);
  });

  it('takes a path with a space in it, a module named as the source is, a broker, and a count of refused paths', async () => {
    const value: Loose = await raw();
    const fine = { ...value, source: { ...value.source, name: 'Shop platform' }, listing: { complete: false, files: 3, refused: 1 }, links: [], units: [...value.units, { path: 'my services/a b.svc', provider: 'lines', state: 'skipped', reason: 'It is not text.' }], facts: [{ ...value.facts[0], kind: 'module', name: 'Shop platform' }, { ...value.facts[1], kind: 'broker' }] };
    const parsed = parseSnapshot(fine);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.snapshot.listing).toEqual({ complete: false, files: 3, refused: 1 });
  });

  it('bounds what it walks: a huge list is refused by its length, not read to its end', async () => {
    const value: Loose = await raw();
    let touched = 0;
    const huge = new Proxy(new Array(5_000_000), {
      get(target, key) {
        if (typeof key === 'string' && /^\d+$/.test(key)) touched += 1;
        return Reflect.get(target, key);
      },
    });
    for (const field of ['facts', 'links', 'units', 'providers']) {
      expect(parseSnapshot({ ...value, [field]: huge }).ok, field).toBe(false);
    }
    expect(touched).toBe(0);
    expect(parseSnapshot({ ...value, facts: [{ ...value.facts[0], refs: new Array(1_000_000).fill({ path: 'a' }) }] }).ok).toBe(false);
  });

  it('does not follow a prototype, a getter or a deep nest', async () => {
    const value: Loose = await raw();
    // Fields that are only inherited are not the snapshot's.
    const inherited = Object.create(value);
    expect(parseSnapshot(inherited).ok).toBe(false);
    // `__proto__` in JSON is a key like any other, and one this format does not have.
    const polluted = JSON.parse(JSON.stringify(value).replace('"schema"', '"__proto__": { "polluted": true }, "schema"'));
    const parsed = parseSnapshot(polluted);
    expect(parsed.ok).toBe(true);
    expect(({} as Loose).polluted).toBeUndefined();
    if (parsed.ok) expect(Object.getPrototypeOf(parsed.snapshot)).toBe(Object.prototype);
    // A value that throws when it is read is refused, not thrown through.
    const hostile = { ...value, get facts(): never { throw new Error('boom'); } };
    expect(parseSnapshot(hostile)).toEqual({ ok: false, error: 'The snapshot could not be read.' });
    // Nested as deep as a parser allows: nothing recurses into it.
    let deep: unknown = 'x';
    for (let depth = 0; depth < 5_000; depth += 1) deep = { deep };
    expect(parseSnapshot({ ...value, facts: [{ ...value.facts[0], attrs: { deep } }] }).ok).toBe(false);
    expect(parseSnapshot({ ...value, revision: deep }).ok).toBe(false);
  });

  it('never throws, whatever it is given', () => {
    fc.assert(
      fc.property(fc.anything({ withBigInt: true, withDate: true, withMap: true, withSet: true, withTypedArray: true, withNullPrototype: true }), (value) => {
        const result = parseSnapshot(value);
        expect(result.ok).toBe(false);
      }),
      { numRuns: 400, seed: 3 },
    );
  });

  it('never throws on a real snapshot with one part replaced by anything', async () => {
    const value: Loose = await raw();
    const fields = ['schema', 'source', 'scope', 'providers', 'revision', 'listing', 'units', 'facts', 'links', 'taken'];
    fc.assert(
      fc.property(fc.constantFrom(...fields), fc.anything(), (field, replacement) => {
        const result = parseSnapshot({ ...value, [field]: replacement });
        if (result.ok) expect(() => snapshotText(result.snapshot)).not.toThrow();
      }),
      { numRuns: 400, seed: 5 },
    );
  });
});

describe('the written form of a snapshot', () => {
  it('is the same bytes however its lists and fields were ordered', async () => {
    const snapshot = await good();
    const shuffled: Snapshot = {
      taken: snapshot.taken,
      links: [...snapshot.links].reverse(),
      facts: [...snapshot.facts].reverse().map((fact) => ({ refs: [...fact.refs].reverse(), by: fact.by, resolution: fact.resolution, origin: fact.origin, name: fact.name, kind: fact.kind, id: fact.id })),
      units: [...snapshot.units].reverse(),
      listing: snapshot.listing,
      revision: { content: snapshot.revision.content, dirty: snapshot.revision.dirty, commit: snapshot.revision.commit },
      providers: [...snapshot.providers].reverse(),
      scope: snapshot.scope,
      source: { name: snapshot.source.name, id: snapshot.source.id },
      schema: snapshot.schema,
    };
    expect(snapshotText(shuffled)).toBe(snapshotText(snapshot));
    expect(Object.keys(canonicalSnapshot(shuffled))).toEqual(['schema', 'source', 'scope', 'providers', 'revision', 'listing', 'units', 'facts', 'links', 'taken']);
    expect(snapshotText(snapshot).endsWith('}\n')).toBe(true);
  });

  it('gives an id that is a hash of what a thing is, never of where it sits in a list', () => {
    expect(factId('compose', 'application', 'docker-compose.yml#orders')).toMatch(/^f_[0-9a-f]{16}$/);
    expect(factId('compose', 'application', 'docker-compose.yml#orders')).toBe(factId('compose', 'application', 'docker-compose.yml#orders'));
    // Another provider, kind or key is another fact.
    const ids = new Set([factId('compose', 'application', 'a'), factId('spring', 'application', 'a'), factId('compose', 'store', 'a'), factId('compose', 'application', 'b')]);
    expect(ids.size).toBe(4);
    const from = factId('compose', 'application', 'a');
    const to = factId('compose', 'application', 'b');
    expect(linkId('compose', 'depends', from, to)).toMatch(/^l_[0-9a-f]{16}$/);
    expect(new Set([linkId('compose', 'depends', from, to), linkId('compose', 'depends', to, from), linkId('compose', 'calls', from, to), linkId('compose', 'depends', from, { unresolved: 'b' }), linkId('compose', 'depends', from, to, 'second')]).size).toBe(5);
  });
});
