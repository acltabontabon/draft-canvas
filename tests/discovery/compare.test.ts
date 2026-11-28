import { describe, expect, it } from 'vitest';
import { compareSnapshots, comparisonText, memoryReader, STANDING_WORDS, type Comparison, type Snapshot } from '../../src/discovery';
import { lineProvider, run, SHOP, SOURCE } from './support';

const standing = (comparison: Comparison, name: string): string | undefined =>
  comparison.facts.find((item) => (item.after ?? item.before)!.name === name)?.standing;
const standings = (comparison: Comparison): Record<string, string> => Object.fromEntries(comparison.facts.map((item) => [(item.after ?? item.before)!.name, item.standing]));
const { 'billing.svc': _billing, ...WITHOUT_BILLING } = SHOP;

describe('two snapshots held against each other', () => {
  it('finds nothing to say between two runs over the same source', async () => {
    const comparison = compareSnapshots(await run(memoryReader(SHOP), [lineProvider()]), await run(memoryReader(SHOP), [lineProvider()]));
    expect(comparison).toMatchObject({ schema: 'draftcanvas.discovery-compare/1', source: 'same', scope: 'same', providers: 'same', reader: 'same', conclusive: true, notes: [] });
    expect(comparison.counts.facts).toEqual({ new: 0, gone: 0, changed: 0, same: 3, inconclusive: 0 });
    expect(comparison.counts.links).toEqual({ new: 0, gone: 0, changed: 0, same: 3, inconclusive: 0 });
  });

  it('says new, no longer found and changed when both runs read everything', async () => {
    const before = await run(memoryReader(SHOP), [lineProvider()]);
    const edited = { ...WITHOUT_BILLING, 'orders.svc': 'orders\n-> stock\n', 'refunds.svc': 'refunds\n' };
    const after = await run(memoryReader(edited), [lineProvider()], { previous: before });
    const comparison = compareSnapshots(before, after);
    expect(standings(comparison)).toEqual({ billing: 'gone', orders: 'same', refunds: 'new', stock: 'same' });
    // The call to billing is no longer in the file it was read from, which was read to its end.
    expect(comparison.counts.links).toEqual({ new: 0, gone: 1, changed: 0, same: 2, inconclusive: 0 });
    expect(comparison.conclusive).toBe(true);
  });

  it('says a deleted file is no longer found with or without the earlier snapshot handed to the later run', async () => {
    const before = await run(memoryReader(SHOP), [lineProvider()]);
    const told = await run(memoryReader(WITHOUT_BILLING), [lineProvider()], { previous: before });
    const untold = await run(memoryReader(WITHOUT_BILLING), [lineProvider()]);
    expect(told.units.find((unit) => unit.path === 'billing.svc')?.state).toBe('absent');
    expect(untold.units.find((unit) => unit.path === 'billing.svc')).toBeUndefined();
    expect(standing(compareSnapshots(before, told), 'billing')).toBe('gone');
    // Not handed the earlier snapshot, the later run has no record of the file at all: it cannot
    // say the file is gone, so nothing says what was in it is.
    const open = compareSnapshots(before, untold);
    expect(open.facts.find((item) => item.before?.name === 'billing')).toMatchObject({
      standing: 'inconclusive',
      why: 'The later read has no record of a file it was read from. Hand it the earlier snapshot, and it can say whether the file is still there.',
    });
    expect(open.counts.facts).toEqual({ new: 0, gone: 0, changed: 0, same: 2, inconclusive: 1 });
  });

  it('says no longer found for a file that changed, and for one that is gone, and for nothing else', async () => {
    const before = await run(memoryReader(SHOP), [lineProvider()]);
    // Changed: the file is read to its end and the call is not in it.
    const changed = await run(memoryReader({ ...SHOP, 'orders.svc': 'orders\n-> stock\n' }), [lineProvider()]);
    const afterChange = compareSnapshots(before, changed);
    expect(afterChange.counts.links).toEqual({ new: 0, gone: 1, changed: 0, same: 2, inconclusive: 0 });
    expect(afterChange.conclusive).toBe(true);
    // Gone: `absent`, which only a complete listing held against an earlier snapshot says.
    const gone = await run(memoryReader(WITHOUT_BILLING), [lineProvider()], { previous: before });
    expect(standings(compareSnapshots(before, gone))).toEqual({ billing: 'gone', orders: 'same', stock: 'same' });
    // Every other state of the file leaves it open.
    for (const state of ['not-scanned', 'skipped', 'unsupported', 'unresolved', 'budget', 'cancelled', 'failed'] as const) {
      const later: Snapshot = { ...gone, units: gone.units.map((unit) => (unit.path === 'billing.svc' ? { ...unit, state } : unit)) };
      expect(standing(compareSnapshots(before, later), 'billing'), state).toBe('inconclusive');
    }
  });

  it('leaves the same missing file open under a listing that did not finish', async () => {
    const before = await run(memoryReader(SHOP), [lineProvider()]);
    const after = await run(memoryReader(WITHOUT_BILLING, { truncated: true }), [lineProvider()], { previous: before });
    const comparison = compareSnapshots(before, after);
    expect(comparison.conclusive).toBe(false);
    // What both runs read to its end is compared; the file the listing may have missed is not.
    expect(standings(comparison)).toEqual({ billing: 'inconclusive', orders: 'same', stock: 'same' });
    expect(comparison.counts.facts.gone).toBe(0);
    expect(comparison.notes).toContain('The later read did not list every file.');
    // And the other way round: nothing is "new" against an earlier run that did not list everything.
    const partialFirst = await run(memoryReader(WITHOUT_BILLING, { truncated: true }), [lineProvider()]);
    const reverse = compareSnapshots(partialFirst, await run(memoryReader(SHOP), [lineProvider()]));
    expect(reverse.counts.facts.new).toBe(0);
    expect(reverse.facts.find((item) => item.after?.name === 'billing')).toMatchObject({ standing: 'inconclusive', why: 'The earlier read did not list every file, and has no record of a file it was read from.' });
    // Against an earlier run that did list everything, the same fact in a file that was not there is new.
    expect(standing(compareSnapshots(await run(memoryReader(WITHOUT_BILLING), [lineProvider()]), await run(memoryReader(SHOP), [lineProvider()])), 'billing')).toBe('new');
  });

  it('leaves it open when the later run was cancelled or ran out of budget before the file', async () => {
    const before = await run(memoryReader(SHOP), [lineProvider()]);
    const controller = new AbortController();
    const stopping = { list: memoryReader(SHOP).list, read: async (path: string) => (path === 'orders.svc' && controller.abort(), memoryReader(SHOP).read(path)) };
    const cancelled = await run(stopping, [lineProvider()], { signal: controller.signal });
    const afterCancel = compareSnapshots(before, cancelled);
    expect(standings(afterCancel)).toEqual({ billing: 'same', orders: 'inconclusive', stock: 'inconclusive' });
    expect(afterCancel.counts.facts.gone).toBe(0);

    const short = await run(memoryReader(SHOP), [lineProvider()], { budget: 2 });
    const afterBudget = compareSnapshots(before, short);
    expect(standings(afterBudget)).toEqual({ billing: 'same', orders: 'inconclusive', stock: 'inconclusive' });
    expect(afterBudget.facts.find((item) => item.standing === 'inconclusive')!.why).toBe('A file it was read from was not read to its end in one of the reads.');
  });

  it('never compares two partial runs as if they were complete', async () => {
    const one = await run(memoryReader(SHOP), [lineProvider()], { budget: 2 });
    const two = await run(memoryReader({ ...SHOP, 'refunds.svc': 'refunds\n' }), [lineProvider()], { budget: 4 });
    const comparison = compareSnapshots(one, two);
    const said = standings(comparison);
    // What both read to the end is the same; nothing either did not reach is new or gone.
    expect(said.billing).toBe('same');
    for (const name of Object.keys(said).filter((key) => key !== 'billing')) expect(said[name], name).toBe('inconclusive');
    expect(comparison.counts.facts.new + comparison.counts.facts.gone + comparison.counts.facts.changed).toBe(0);
  });

  it('compares what is inside both scopes, and leaves the rest open', async () => {
    const files = { 'services/orders.svc': 'orders\n-> billing\n', 'services/billing.svc': 'billing\n', 'tools/tool.svc': 'tool\n' };
    const whole = await run(memoryReader(files), [lineProvider()]);
    const part = await run(memoryReader(files), [lineProvider()], { scope: 'services' });
    for (const comparison of [compareSnapshots(whole, part), compareSnapshots(part, whole)]) {
      expect(comparison.scope).toBe('changed');
      expect(comparison.conclusive).toBe(false);
      // Identical facts under the narrower scope are the same inside the overlap; outside it, nothing is said.
      expect(standings(comparison)).toEqual({ billing: 'same', orders: 'same', tool: 'inconclusive' });
      expect(comparison.counts.links).toEqual({ new: 0, gone: 0, changed: 0, same: 1, inconclusive: 0 });
      expect(comparison.facts.find((item) => (item.after ?? item.before)!.name === 'tool')!.why).toBe('It was read from outside what one of the reads covered.');
      expect(comparison.notes).toContain('The two reads covered different parts of the source. Only what is inside both is compared.');
    }
    // A difference inside the overlap is still a difference.
    const edited = await run(memoryReader({ ...files, 'services/orders.svc': 'orders\n' }), [lineProvider()], { scope: 'services' });
    expect(compareSnapshots(whole, edited).counts.links).toEqual({ new: 0, gone: 1, changed: 0, same: 0, inconclusive: 0 });
  });

  it('compares what a reader that ran both times found, and leaves a reader that ran once open', async () => {
    const docs = lineProvider({
      id: 'docs',
      select: (paths) => paths.filter((path) => path.endsWith('.md')),
      async discover(context) {
        for (const path of context.files) await context.read(path);
        const name = context.sanitize.name('readme')!;
        return { facts: [{ kind: 'component', key: 'readme', name, origin: 'found', refs: [{ path: 'README.md' }] }], links: [], units: context.files.map((path) => ({ path, state: 'scanned' })) };
      },
    });
    const before = await run(memoryReader(SHOP), [lineProvider()]);
    const after = await run(memoryReader({ ...SHOP, 'refunds.svc': 'refunds\n' }), [lineProvider(), docs], { previous: before });
    for (const [comparison, added] of [[compareSnapshots(before, after), 'new'], [compareSnapshots(after, before), 'gone']] as const) {
      expect(comparison.providers).toBe('changed');
      // The reader added in one run says nothing about the others' findings: they compare as they would.
      expect(standings(comparison)).toMatchObject({ billing: 'same', orders: 'same', stock: 'same', readme: 'inconclusive' });
      expect(comparison.facts.find((item) => (item.after ?? item.before)!.name === 'readme')!.why).toBe('Its reader was not used in one of the reads.');
      // `refunds` is new going forward. Going back, the later run (here the earlier one) has no unit for its file.
      expect(standing(comparison, 'refunds')).toBe(added === 'new' ? 'new' : 'inconclusive');
      expect(comparison.notes).toContain('The two reads did not use the same readers. Only what a reader used both times found is compared.');
    }
  });

  it('says so when the reader changed, and marks what may be its doing', async () => {
    const before = await run(memoryReader(SHOP), [lineProvider()]);
    // A newer reader that reads the same files and no longer finds billing in its own: the source did not change.
    const base = lineProvider();
    const newer = lineProvider({
      version: 2,
      async discover(context) {
        const found = await base.discover(context);
        return { ...found, facts: found.facts.filter((fact) => fact.name !== 'billing'), links: found.links.filter((link) => link.to !== context.factId('application', 'billing.svc')) };
      },
    });
    const comparison = compareSnapshots(before, await run(memoryReader(SHOP), [newer]));
    expect(comparison).toMatchObject({ providers: 'same', reader: 'changed', readers: ['lines'], conclusive: true });
    expect(comparison.counts.facts).toEqual({ new: 0, gone: 1, changed: 0, same: 2, inconclusive: 0 });
    const billing = comparison.facts.find((item) => item.before?.name === 'billing')!;
    expect(billing).toMatchObject({ standing: 'gone', reader: true });
    expect(comparison.facts.find((item) => item.before?.name === 'orders')).not.toHaveProperty('reader');
    const text = comparisonText(comparison).join('\n');
    expect(text).toContain('The reader changed between the two reads (lines). A difference in what it found may come from the reader, not from the source.');
    expect(text).toMatch(/no longer found\s+application "billing".*\(the reader changed: this may not be a change in the source\)/);
  });

  it('never equates two sources, whatever they are called and whatever they hold', async () => {
    const one = await run(memoryReader(SHOP), [lineProvider()]);
    const two = await run(memoryReader(SHOP), [lineProvider()], { source: { id: 'src_copy', name: SOURCE.name } });
    const comparison = compareSnapshots(one, two);
    expect(comparison.source).toBe('different');
    expect(comparison.counts.facts).toEqual({ new: 0, gone: 0, changed: 0, same: 0, inconclusive: 3 });
    expect(comparison.notes[0]).toBe('These are snapshots of two different sources. Nothing in one says anything about the other.');
  });

  it('reads a fact that only moved down the file as the same fact', async () => {
    const before = await run(memoryReader(SHOP), [lineProvider()]);
    const after = await run(memoryReader({ ...SHOP, 'orders.svc': 'orders\n\n\n-> billing\n-> stock\n' }), [lineProvider()]);
    const comparison = compareSnapshots(before, after);
    expect(comparison.counts.links).toEqual({ new: 0, gone: 0, changed: 0, same: 3, inconclusive: 0 });
    expect(comparison.links.filter((item) => item.moved)).toHaveLength(2);
    // The content hash still says the file is not the one it was.
    expect(comparison.before.content).not.toBe(comparison.after.content);
  });

  it('uses neutral words, and only those', async () => {
    const before = await run(memoryReader(SHOP), [lineProvider()]);
    const after = await run(memoryReader({ ...WITHOUT_BILLING, 'refunds.svc': 'refunds\n' }, { truncated: false }), [lineProvider()], { previous: before });
    const partial = await run(memoryReader(SHOP), [lineProvider()], { budget: 2 });
    const text = [...comparisonText(compareSnapshots(before, after)), ...comparisonText(compareSnapshots(before, partial))].join('\n');
    expect(text).toContain('Facts: 1 new, 1 no longer found, 0 changed, 2 the same, 0 not read this time.');
    expect(text).toMatch(/^new\s+application "refunds" {2}refunds\.svc:1$/m);
    expect(text).toMatch(/^no longer found\s+application "billing" {2}billing\.svc:1$/m);
    expect(text).toMatch(/^not read this time\s+application "orders"/m);
    // And why, once for all that share the reason.
    expect(text).toContain('5 not read this time: A file it was read from was not read to its end in one of the reads.');
    expect(text).toMatch(/"stock" calls "warehouse" \(not resolved\)/);
    expect(text).not.toMatch(/\b(removed|deleted|violation|regression|broken|missing|error|drift|fail)/i);
    expect(Object.values(STANDING_WORDS)).toEqual(['new', 'no longer found', 'changed', 'same', 'not read this time']);
  });

  it('is the same comparison whatever order the snapshots list things in', async () => {
    const before = await run(memoryReader(SHOP), [lineProvider()]);
    const after = await run(memoryReader({ ...WITHOUT_BILLING, 'refunds.svc': 'refunds\n' }), [lineProvider()]);
    const reversed = (snapshot: Snapshot): Snapshot => ({ ...snapshot, facts: [...snapshot.facts].reverse(), links: [...snapshot.links].reverse(), units: [...snapshot.units].reverse() });
    expect(compareSnapshots(reversed(before), reversed(after))).toEqual(compareSnapshots(before, after));
  });
});
