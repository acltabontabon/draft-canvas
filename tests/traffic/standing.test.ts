import { describe, expect, it } from 'vitest';
import type { DraftEdge, DraftNode } from '../../src/document/types';
import { analyzeTraffic, outageOf, outageReview, type OutageTarget } from '../../src/traffic';
import { isAffected, outageSummary, type Outage } from '../../src/traffic/outage';
import { activeActive, activePassive, consumerTakeover, fallbackToCache, leaderElection, nothingSaid, primaryWithReplicas, reportingReplica, type Scenario } from './scenarios';

function walk({ nodes, edges }: { nodes: readonly DraftNode[]; edges: readonly DraftEdge[] }, target: string | OutageTarget): Outage {
  const outage = outageOf(analyzeTraffic({ nodes, edges }), nodes, edges, typeof target === 'string' ? { id: target } : target);
  if (!outage) throw new Error('cannot be taken down');
  return outage;
}

/** The same line the rest of the outage tests hold (`outage.test.ts`), with what a person wrote and
 *  the walk only quotes left out: a condition or an objective is theirs to word. */
const INVENTED = /\b\d+(\.\d+)?\s*(%|ms|rps|\/min|\/s|per (second|minute))|\bp9\d\b|\blikely\b|\bprobab|\bslow(er|s|ly)?\b|\bfast(er)?\b|\bquick(er|ly)?\b|\b(less|more|no) room\b|\bheadroom\b|\bcapacity\b|\bthroughput\b|\blatenc|\boverload|\bunder load\b|\bbottleneck/i;
const unquoted = (text: string) => text.replace(/“[^”]*”/gu, '“”');

/** What every reading must hold, whatever it says. */
function held(outage: Outage) {
  for (const line of outageSummary(outage)) expect(unquoted(line)).not.toMatch(INVENTED);
  for (const note of outage.notes) {
    expect(note.tone === 'question', note.id).toBe(!!note.ask);
    expect(note.focus.length, note.id).toBeGreaterThan(0);
    // Nothing reads as a recovery that the drawing does not settle.
    expect(note.text).not.toMatch(/\b(recovers|recovered|is now|takes over as|fails over)\b/i);
  }
}

const states = (outage: Outage) => Object.fromEntries(outage.nodes);
const notes = (outage: Outage) => outage.notes.map((note) => [note.tone, note.id.split(':')[0]]);

describe('a primary and its replicas', () => {
  it('reads the replica said to be next in line as drawn to take over, and asks how the writes reach it', () => {
    const outage = walk(primaryWithReplicas(), 'db');
    expect(states(outage)).toMatchObject({ db: 'down', app: 'failing', replica: 'standing-in' });
    // The reporting copy was said never to take over: it is named for nothing.
    expect(outage.nodes.get('reporting')).not.toBe('standing-in');
    expect(notes(outage)).toContainEqual(['shield', 'takeover']);
    const asked = outage.notes.find((note) => note.id.startsWith('no-path'))!;
    expect(asked).toMatchObject({ tone: 'question', fix: { kind: 'failover-path', from: 'app', to: 'replica', like: 'write' } });
    expect(asked.text).toBe('Checkout waits on Orders DB. Orders replica is drawn to take over from Orders DB, but nothing drawn takes the work of Checkout to it.');
    // The generic question about a fallback is not asked as well.
    expect(outage.notes.some((note) => note.id.startsWith('no-fallback'))).toBe(false);
    held(outage);
  });

  it('takes the writes over a path held in reserve once one is drawn', () => {
    const outage = walk(primaryWithReplicas({ path: true }), 'db');
    expect(states(outage)).toMatchObject({ db: 'down', app: 'rerouted', replica: 'standing-in' });
    expect(Object.fromEntries(outage.edges)).toMatchObject({ write: 'rerouted', held: 'recovery' });
    expect(outage.notes.some((note) => note.tone === 'question' && note.id.startsWith('no-path'))).toBe(false);
    // Nothing that carries on is counted as harmed.
    expect([...outage.nodes.values()].filter(isAffected)).not.toContain('rerouted');
    held(outage);
  });

  it('never lets reads that carry on stand for writes that do not', () => {
    // Checkout reads the replica and writes the primary. The replica gone, the primary is only
    // written: nothing drawn reads from it.
    const outage = walk(primaryWithReplicas(), 'replica');
    expect(outage.nodes.get('app')).toBe('failing');
    expect(outage.nodes.get('db')).not.toBe('covering');
    held(outage);
  });

  it('says nothing takes over where the only stand-in was said never to', () => {
    const scenario = primaryWithReplicas();
    const outage = walk({ ...scenario, nodes: scenario.nodes.filter((node) => node.id !== 'replica'), edges: scenario.edges.filter((edge) => edge.source !== 'replica' && edge.target !== 'replica') }, 'db');
    expect(notes(outage)).toContainEqual(['effect', 'never']);
    expect(outage.nodes.get('reporting')).not.toBe('standing-in');
    held(outage);
  });

  it('reads a replica in no set as a copy and nothing more', () => {
    const outage = walk(reportingReplica(), 'db');
    expect(outage.nodes.get('copy')).not.toBe('standing-in');
    expect(outage.nodes.get('copy')).not.toBe('covering');
    expect(outage.notes.some((note) => /take over/.test(note.text))).toBe(false);
    held(outage);
  });
});

describe('two that both hold the work', () => {
  it('carries on at the other, and says the drawing does not hold whether it can take it all', () => {
    const outage = walk(activeActive(), 'a');
    expect(states(outage)).toMatchObject({ a: 'down', b: 'covering', gw: 'unaffected', user: 'unaffected' });
    const cover = outage.notes.find((note) => note.id.startsWith('covers'))!;
    expect(cover.tone).toBe('shield');
    expect(cover.text).toBe('Gateway already reaches Orders B, which stands with Orders A, so that work carries on there. Nothing drawn says whether it can take all the work.');
    // Nothing is harmed, and the headline says what takes the work rather than that nothing needed it.
    expect(outage.headline).toBe('Orders A is down. Orders B stands in, as drawn.');
    held(outage);
  });

  it('stands in for nothing when both are down', () => {
    const outage = walk(activeActive(), { id: 'a', also: ['b'] });
    expect(states(outage)).toMatchObject({ a: 'down', b: 'down', gw: 'failing', user: 'failing' });
    expect(outage.targets).toEqual(['a', 'b']);
    expect(outage.headline.startsWith('Orders A and Orders B are down.')).toBe(true);
    held(outage);
  });

  it('is not covered by a peer that waits on the same thing that is down', () => {
    const outage = walk(activeActive(), 'db');
    // Both wait on the one database: neither can cover for the other.
    expect(states(outage)).toMatchObject({ db: 'down', a: 'failing', b: 'failing', gw: 'failing' });
    held(outage);
  });
});

describe('one that holds the work and one that stands by', () => {
  it('asks for the path when none is drawn, and draws it as one edit', () => {
    const outage = walk(activePassive(), 'active');
    expect(states(outage)).toMatchObject({ active: 'down', gw: 'failing', standby: 'standing-in' });
    expect(outage.notes.find((note) => note.id.startsWith('no-path'))?.fix).toEqual({ kind: 'failover-path', from: 'gw', to: 'standby', like: 'use' });
    held(outage);
  });

  it('goes to the standby over the path, and a flow over that step carries on', () => {
    const scenario = activePassive({ path: true });
    const flows = [{ id: 'f', title: 'Place an order', steps: [{ id: 's1', edgeId: 'in' }, { id: 's2', edgeId: 'use' }] }];
    const outage = outageOf(analyzeTraffic(scenario), scenario.nodes, scenario.edges, { id: 'active' }, flows)!;
    expect(states(outage)).toMatchObject({ active: 'down', gw: 'rerouted', standby: 'standing-in', user: 'unaffected' });
    expect(outage.flows[0]).toMatchObject({ state: 'recovery', note: 'goes by its stand-in' });
    held(outage);
  });

  it('leaves a path with a condition unsettled: neither a recovery nor a failure', () => {
    const outage = walk(activePassive({ path: true, condition: 'health check fails 3 times in 30 s' }), 'active');
    expect(outage.nodes.get('gw')).toBe('unsettled');
    expect(outage.edges.get('held')).toBeUndefined();
    const open = outage.notes.find((note) => note.id.startsWith('unsettled'))!;
    expect(open.tone).toBe('question');
    expect(open.text).toBe('Gateway has a path held in reserve to Orders standby. The path is drawn for when “health check fails 3 times in 30 s”, and nothing drawn says that is met.');
    // What the person wrote is quoted, and is the only place a number with a unit may appear.
    held(outage);
  });

  it('loses the stand-in, not the work, when the standby goes down', () => {
    const outage = walk(activePassive({ path: true }), 'standby');
    expect(states(outage)).toMatchObject({ standby: 'down', gw: 'unaffected', active: 'unaffected' });
    const exposed = outage.notes.find((note) => note.id.startsWith('exposed'))!;
    expect(exposed).toMatchObject({ tone: 'effect', focus: ['active'] });
    held(outage);
  });

  it('says so when both sit in the failure domain that would take them together', () => {
    const together = walk(activePassive({ path: true, zones: 'same' }), 'active');
    expect(together.notes.find((note) => note.id.startsWith('takeover'))!.text).toBe('Orders standby is drawn to take over from Orders. Both sit in Zone A.');
    const apart = walk(activePassive({ path: true, zones: 'apart' }), 'active');
    expect(apart.notes.find((note) => note.id.startsWith('takeover'))!.text).toBe('Orders standby is drawn to take over from Orders.');
    // The whole zone lost takes both: the stand-in is down with what it stood in for.
    const zone = walk(activePassive({ path: true, zones: 'same' }), 'za');
    expect(states(zone)).toMatchObject({ active: 'down', standby: 'down', gw: 'failing' });
    expect(zone.headline.startsWith('Zone A, the whole zone, is down.')).toBe(true);
    expect(notes(zone)).toContainEqual(['effect', 'takeover-down']);
    const other = walk(activePassive({ path: true, zones: 'apart' }), 'za');
    expect(states(other)).toMatchObject({ active: 'down', standby: 'standing-in', gw: 'rerouted' });
    held(together);
    held(zone);
    held(other);
  });
});

describe('several in line, and nothing said', () => {
  it('names the candidates and asks which, where they share a place', () => {
    const outage = walk(leaderElection(), 'leader');
    const which = outage.notes.find((note) => note.id.startsWith('takeover-which'))!;
    expect(which.text).toBe('Node 2 and Node 3 are drawn as able to take over from Node 1, and nothing drawn says which does.');
    expect(outage.nodes.get('f1')).not.toBe('standing-in');
    held(outage);
  });

  it('asks one question of a set nobody said anything about, and guesses nothing', () => {
    const outage = walk(nothingSaid(), 'one');
    expect(outage.nodes.get('two')).not.toBe('standing-in');
    expect(outage.nodes.get('two')).not.toBe('covering');
    const asked = outage.notes.filter((note) => note.id.startsWith('set-unsaid'));
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ tone: 'question', fix: { kind: 'takeover', node: 'two', holder: 'one' } });
    held(outage);
  });

  it('does not ask about a single instance of something that stands with others', () => {
    const outage = walk(activePassive(), 'active');
    expect(outage.notes.some((note) => note.id.startsWith('single'))).toBe(false);
  });
});

describe('what was already drawn', () => {
  it('no longer falls back to something that is down too', () => {
    const scenario: Scenario = fallbackToCache();
    const alone = walk(scenario, 'pricing');
    expect(states(alone)).toMatchObject({ pricing: 'down', app: 'degraded', defaults: 'catching' });
    const both = walk(scenario, { id: 'pricing', also: ['defaults'] });
    expect(states(both)).toMatchObject({ pricing: 'down', defaults: 'down', app: 'failing' });
    expect(both.notes.some((note) => note.id.startsWith('fallback'))).toBe(false);
    held(both);
  });

  it('reads a drawing with none of this exactly as it did', () => {
    const scenario = fallbackToCache();
    const outage = walk(scenario, 'pricing');
    expect(outage.targets).toEqual(['pricing']);
    expect(notes(outage)).toEqual([['shield', 'fallback'], ['question', 'single']]);
    expect([...outage.nodes.values()].some((state) => state === 'covering' || state === 'standing-in' || state === 'rerouted' || state === 'unsettled')).toBe(false);
  });
});

describe('what service standing in does not give back', () => {
  const lasting = (outage: Outage) => outage.notes.filter((note) => note.lasts).map((note) => [note.tone, note.id.split(':')[0]]);

  it('says what an asynchronous copy leaves open, and that a take-over does not close it', () => {
    const outage = walk(primaryWithReplicas({ path: true, mode: 'async' }), 'db');
    expect(states(outage)).toMatchObject({ app: 'rerouted', replica: 'standing-in' });
    const note = outage.notes.find((entry) => entry.id.startsWith('copied-async'))!;
    expect(note).toMatchObject({ tone: 'effect', lasts: true, focus: ['replica'] });
    expect(note.text).toBe('Orders DB copies to Orders replica asynchronously, as drawn, so nothing drawn says the last writes reached Orders replica.');
    // The service carries on, and the headline does not let that stand for the data.
    expect(outage.headline).toMatch(/stay open about the data and the work, whatever stands in\.$/);
    held(outage);
  });

  it('says of a synchronous copy only what synchronous says', () => {
    const outage = walk(primaryWithReplicas({ path: true, mode: 'sync' }), 'db');
    const note = outage.notes.find((entry) => entry.id.startsWith('copied-sync'))!;
    expect(note).toMatchObject({ tone: 'shield', lasts: true });
    expect(note.text).toBe('Orders DB copies to Orders replica synchronously, as drawn: a write waits for its copy. Nothing drawn says what becomes of a write that was in flight.');
    held(outage);
  });

  it('asks, where nobody said whether a write waits for its copy', () => {
    const outage = walk(primaryWithReplicas({ path: true }), 'db');
    const note = outage.notes.find((entry) => entry.id.startsWith('copied:'))!;
    expect(note).toMatchObject({ tone: 'question', lasts: true, ask: 'Does a write to Orders DB wait until Orders replica has it?' });
    expect(note.fix).toBeUndefined();
    held(outage);
  });

  it('asks how a stand-in gets the data, where nothing is drawn to copy it', () => {
    const scenario = primaryWithReplicas({ path: true });
    const outage = walk({ ...scenario, edges: scenario.edges.filter((edge) => edge.id !== 'copy1') }, 'db');
    expect(lasting(outage)).toContainEqual(['question', 'no-copy']);
    held(outage);
  });

  it('reads a copy fed only by what is down as holding what it had', () => {
    const outage = walk(primaryWithReplicas(), 'db');
    // The reporting copy was said never to take over: it is not a stand-in, so it simply falls behind.
    expect(outage.nodes.get('reporting')).toBe('stale');
    expect(outage.notes.find((entry) => entry.id.startsWith('behind:reporting'))).toMatchObject({ tone: 'effect', lasts: true });
    held(outage);
  });

  it('says what a hand-off drawn at-least-once, at-most-once or exactly-once leaves for the consumer that takes over', () => {
    const again = walk(consumerTakeover('at-least-once'), 'one');
    expect(states(again)).toMatchObject({ one: 'down', two: 'standing-in' });
    expect(again.notes.find((entry) => entry.id.startsWith('again'))).toMatchObject({ tone: 'question', lasts: true, ask: 'Is Billing standby safe to do again what Billing had started?' });
    const dropped = walk(consumerTakeover('at-most-once'), 'one');
    expect(dropped.notes.find((entry) => entry.id.startsWith('dropped'))).toMatchObject({ tone: 'effect', lasts: true });
    const once = walk(consumerTakeover('exactly-once'), 'one');
    const scoped = once.notes.find((entry) => entry.id.startsWith('once'))!;
    // Exactly-once is quoted for the hand-off it was said of, and for nothing done after it.
    expect(scoped.text).toBe('Order events hands messages on exactly-once, as drawn for that hand-off. What Billing standby does with one afterwards is not covered by that.');
    const unsaid = walk(consumerTakeover(), 'one');
    expect(unsaid.notes.find((entry) => entry.id.startsWith('handed-again'))).toMatchObject({ tone: 'question', lasts: true });
    for (const outage of [again, dropped, once, unsaid]) held(outage);
  });

  it('says what durable and ephemeral say, and nothing of what was in flight', () => {
    const scenario = primaryWithReplicas({ path: true, mode: 'sync' });
    const durable = walk({ ...scenario, nodes: scenario.nodes.map((node) => (node.id === 'db' ? { ...node, durability: 'durable' as const } : node)) }, 'db');
    expect(durable.notes.find((entry) => entry.id.startsWith('kept'))!.text).toBe('Orders DB is drawn as durable: it keeps what it had accepted. Nothing drawn says what was in flight is kept.');
    const ephemeral = walk({ ...scenario, nodes: scenario.nodes.map((node) => (node.id === 'db' ? { ...node, durability: 'ephemeral' as const } : node)) }, 'db');
    expect(ephemeral.notes.find((entry) => entry.id.startsWith('gone'))).toMatchObject({ tone: 'effect', lasts: true });
    held(durable);
    held(ephemeral);
  });

  it('quotes a documented objective as written, and reads nothing in it', () => {
    const scenario = primaryWithReplicas({ path: true });
    // Hostile on purpose: a number with a unit, a banned word, markup. It is the person's, in quotes.
    const recovery = 'RPO 500 ms · likely faster <b>than</b> capacity';
    const outage = walk({ ...scenario, nodes: scenario.nodes.map((node) => (node.id === 'db' ? { ...node, recovery } : node)) }, 'db');
    const note = outage.notes.find((entry) => entry.id.startsWith('documented'))!;
    expect(note.text).toBe(`Documented for Orders DB: “${recovery}”.`);
    expect(note).toMatchObject({ tone: 'shield', lasts: true });
    held(outage);
  });

  it('marks what the walk has always said of unfinished work as lasting, and changes no headline for it', () => {
    const scenario = fallbackToCache();
    const outage = walk(scenario, 'pricing');
    // Nothing stands in here, so the headline is the one it always was: no second clause.
    expect(outage.headline).toBe('Pricing is down. Nothing drawn carries on without it.');
  });
});

describe('the review, before anything is taken down', () => {
  const review = ({ nodes, edges }: Scenario) => outageReview(analyzeTraffic({ nodes, edges }), nodes, edges);

  it('names a Boundary said to fail together as that, and reads it as any other Boundary', () => {
    const zoned = review(activePassive({ path: true, zones: 'same' }));
    const zone = zoned.entries.find((entry) => entry.id === 'za')!;
    expect(zone).toMatchObject({ kind: 'boundary', domain: 'zone', name: 'Zone A', reaches: ['user'] });
    expect(zone.text).toBe('Without Zone A, the whole zone: Shopper sees the failure. The drawing leaves 1 question open.');
    // A Boundary nobody called a failure domain keeps its own words.
    const plain = activePassive({ path: true, zones: 'same' });
    const unmarked = review({ ...plain, nodes: plain.nodes.map((node) => (node.id === 'za' ? { ...node, failureDomain: undefined } : node)) });
    const boundary = unmarked.entries.find((entry) => entry.id === 'za')!;
    expect(boundary.domain).toBeUndefined();
    expect(boundary.name).toBe('everything in Zone A');
    expect({ ...boundary, name: '', text: '' }).toEqual({ ...zone, domain: undefined, name: '', text: '' });
  });

  it('lists a zone whose work something in another zone is drawn to take as stood in for, never as spared', () => {
    const apart = review(activePassive({ path: true, zones: 'apart' }));
    expect(apart.entries.map((entry) => entry.id)).not.toContain('za');
    expect(apart.covered).toContainEqual({ id: 'za', name: 'Zone A', by: ['Orders standby'] });
    expect(apart.spared.map((item) => item.id)).not.toContain('za');
  });

  it('names a primary and the standby copied from it apart, as the walk does', () => {
    // "Add standby" copies the name: the review read "Orders: Orders stands in" for the zone.
    const base = activePassive({ path: true, zones: 'apart' });
    const same = { ...base, nodes: base.nodes.map((node) => (node.id === 'standby' ? { ...node, text: 'Orders' } : node)) };
    const named = review(same);
    expect(named.covered).toContainEqual({ id: 'za', name: 'Zone A', by: ['Orders (standby)'] });
    expect(named.covered.find((item) => item.id === 'active')).toMatchObject({ name: 'Orders (active)', by: ['Orders (standby)'] });
  });
});
