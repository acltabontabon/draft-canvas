import { beforeAll, describe, expect, it } from 'vitest';
import { overviewOf } from '../../src/agent/discovered';
import type { Snapshot } from '../../src/discovery';
import { withAspect } from '../../src/document/intent';
import { updateNode } from '../../src/document/operations';
import type { DraftDocument } from '../../src/document/types';
import type { Drift } from '../../src/living/contract';
import { counted, driftOf, exactMoves, type DriftInput } from '../../src/living/drift';
import { byName, drawn, nodesOf, read, READ_TIMEOUT, SHOP, SOURCE, tokensOf } from './support';

/** What a diagram's source reads as now against what was reviewed: only what changed what is drawn, said plainly. */

const ORDER_EMAILS = 'notifications/src/main/java/com/shop/notifications/email/OrderEmails.java';
const PAYMENTS_BUILD = 'payments-service/build.gradle.kts';
const PAYMENTS_SETTINGS = 'payments-service/src/main/resources/application.properties';

/** The shop with Mongo taken out of the payments service: its starter, and the setting that names it. */
const withoutMongo = (files: Record<string, string>): Record<string, string> => ({
  ...files,
  [PAYMENTS_BUILD]: files[PAYMENTS_BUILD]!.replace('    implementation("org.springframework.boot:spring-boot-starter-data-mongodb")\n', ''),
  [PAYMENTS_SETTINGS]: files[PAYMENTS_SETTINGS]!.replace('spring.data.mongodb.uri=mongodb://payments-mongo.internal:27017/payments\n', ''),
});

let files: Record<string, string>;
let baseline: Snapshot;
let diagram: DraftDocument;

beforeAll(async () => {
  files = SHOP();
  baseline = await read(files);
  // The overview of the shop, drawn as a person would first draw it from the Sources panel.
  diagram = drawn(baseline, { facts: overviewOf(baseline), links: baseline.links.map((link) => link.id) });
}, READ_TIMEOUT);

async function against(changed: Record<string, string>, extra: Partial<DriftInput> = {}): Promise<Drift> {
  const current = await read(changed, baseline);
  return driftOf({ file: diagram, source: SOURCE.id, standing: 'same', current, baseline: { snapshot: baseline, files: tokensOf(files) }, currentFiles: tokensOf(changed), ...extra });
}

const kinds = (drift: Drift): string[] => drift.records.map((record) => record.kind);

describe('what does not change what is drawn', () => {
  it('raises nothing for the same reading', async () => {
    const drift = await against(files);
    expect(drift.records).toEqual([]);
    expect(drift.quiet.relocated).toEqual([]);
  });

  it('raises nothing for formatting and comments', async () => {
    const reformatted = { ...files };
    for (const path of Object.keys(files).filter((name) => name.endsWith('.java'))) {
      reformatted[path] = `// Reformatted.\n\n${files[path]!.replace(/\n/g, '\n\n').replace(/ {4}/g, '\t')}\n/* end */\n`;
    }
    const drift = await against(reformatted);
    expect(drift.records).toEqual([]);
  });

  it('raises nothing for a private method changing inside a class', async () => {
    const changed = { ...files, [ORDER_EMAILS]: files[ORDER_EMAILS]!.replace('// an email is put together here', 'String body = render(orderId);\n        send(body);') + '\n' };
    expect((await against(changed)).records).toEqual([]);
  });
});

describe('what the source reads differently', () => {
  it('offers a new topic beside the application that consumes it', async () => {
    const changed = {
      ...files,
      [ORDER_EMAILS]: files[ORDER_EMAILS]!.replace(
        '    @KafkaListener(topics = "payments.settled"',
        '    @KafkaListener(topics = "fraud.flagged.v1", groupId = "notifications")\n    public void flagged(String orderId) {\n    }\n\n    @KafkaListener(topics = "payments.settled"',
      ),
    };
    const drift = await against(changed);
    const added = drift.records.filter((record) => record.kind === 'part-new');
    expect(added.map((record) => record.says)).toEqual(['“fraud.flagged.v1” is new in shop.']);
    expect(added[0]!.certainty).toBe('confirmed');
    expect(added[0]!.anchor).toBeDefined();
    expect(drift.records.every((record) => record.kind !== 'part-gone' && record.kind !== 'link-gone')).toBe(true);
  });

  it('says a store is still there while a setting still names it', async () => {
    const changed = { ...files, [PAYMENTS_BUILD]: files[PAYMENTS_BUILD]!.replace('    implementation("org.springframework.boot:spring-boot-starter-data-mongodb")\n', '') };
    expect((await against(changed)).records.filter(counted)).toEqual([]);
  });

  it('says a store is no longer found when nothing that was read names it', async () => {
    const changed = withoutMongo(files);
    const drift = await against(changed);
    const gone = drift.records.filter((record) => record.kind === 'part-gone');
    expect(gone.map((record) => record.says)).toEqual(['“payments-mongo.internal” is no longer found in shop.']);
    expect(gone[0]!.subjects).toHaveLength(1);
    expect(gone.every(counted)).toBe(true);
  });

  it('never says anything is gone from a reading that stopped short', async () => {
    const changed = withoutMongo(files);
    const current = await read(changed, baseline, { budget: 40 });
    expect(current.listing.complete === false || current.units.some((unit) => unit.state === 'budget')).toBe(true);
    const drift = driftOf({ file: diagram, source: SOURCE.id, standing: 'same', current, baseline: { snapshot: baseline } });
    expect(kinds(drift).filter((kind) => kind === 'part-gone' || kind === 'link-gone')).toEqual([]);
    expect(drift.records.filter((record) => record.kind === 'evidence-unavailable').every((record) => !counted(record))).toBe(true);
  });
});

describe('intent', () => {
  it('keeps a shape the person kept, and still says what else reads differently about it', async () => {
    const store = nodesOf(diagram).find((node) => node.text === 'payments-mongo.internal')!;
    const kept = updateNode(diagram, store.id, withAspect(store, 'node', 'presence', true));
    const changed = withoutMongo(files);
    const current = await read(changed, baseline);
    const drift = driftOf({ file: kept, source: SOURCE.id, standing: 'same', current, baseline: { snapshot: baseline } });
    expect(kinds(drift)).not.toContain('part-gone');
    expect(drift.quiet.kept).toBeGreaterThan(0);
  });

  it('leaves out what the person said is not relevant here', async () => {
    const changed = {
      ...files,
      [ORDER_EMAILS]: files[ORDER_EMAILS]!.replace('    @KafkaListener(topics = "payments.settled"', '    @KafkaListener(topics = "fraud.flagged.v1", groupId = "notifications")\n    public void flagged(String orderId) {\n    }\n\n    @KafkaListener(topics = "payments.settled"'),
    };
    const current = await read(changed, baseline);
    const topic = byName(current, 'channel', 'fraud.flagged.v1');
    const file = { ...diagram, sources: [{ ...SOURCE, leftOut: [topic.id] }] };
    const drift = driftOf({ file, source: SOURCE.id, standing: 'same', current, baseline: { snapshot: baseline } });
    expect(kinds(drift)).not.toContain('part-new');
    expect(drift.quiet.leftOut).toBe(1);
  });

  it('lists what was put off for later without counting it, until it reads differently', async () => {
    const changed = withoutMongo(files);
    const first = await against(changed);
    const record = first.records.find((entry) => entry.kind === 'part-gone')!;
    const again = await against(changed, { later: { [record.id]: record.fingerprint } });
    expect(again.records.find((entry) => entry.id === record.id)?.later).toBe(true);
    expect(again.records.filter(counted).some((entry) => entry.id === record.id)).toBe(false);
    const other = await against(changed, { later: { [record.id]: 'an-older-observation' } });
    expect(other.records.find((entry) => entry.id === record.id)?.later).toBeUndefined();
  });

  it('raises nothing on another branch, or while the repository is busy', async () => {
    const changed = { ...files, [PAYMENTS_BUILD]: '' };
    for (const standing of ['other', 'busy'] as const) {
      const drift = await against(changed, { standing });
      expect(drift.records).toEqual([]);
      expect(drift.notes).toHaveLength(1);
    }
  });

  it('makes what is no longer found potential against a baseline carried from another branch', async () => {
    const changed = withoutMongo(files);
    const drift = await against(changed, { standing: 'carried' });
    expect(drift.records.filter((record) => record.kind === 'part-gone').map((record) => record.certainty)).toEqual(['potential']);
  });
});

describe('moves', () => {
  it('pairs a file that moved with its bytes, one to one', () => {
    const before: [string, string][] = [['a/X.java', 'a'.repeat(32)], ['a/Y.java', 'b'.repeat(32)], ['c/Z.java', 'c'.repeat(32)], ['c/W.java', 'c'.repeat(32)]];
    const now: [string, string][] = [['b/X.java', 'a'.repeat(32)], ['a/Y.java', 'b'.repeat(32)], ['d/Z.java', 'c'.repeat(32)]];
    // X moved; Z and W had the same bytes, so neither is said to have moved.
    expect([...exactMoves(before, now)]).toEqual([['a/X.java', 'b/X.java']]);
  });

  it('resolves a reference quietly when its file moves inside its package, and raises nothing', async () => {
    const from = 'orders-api/src/main/java/com/shop/orders/OrdersApplication.java';
    const to = 'orders-api/src/main/java/com/shop/orders/boot/OrdersApplication.java';
    const changed: Record<string, string> = { ...files, [to]: files[from]! };
    delete changed[from];
    const drift = await against(changed);
    expect(drift.records.filter(counted)).toEqual([]);
    expect(drift.quiet.relocated.some((move) => move.from.path === from && move.to.path === to)).toBe(true);
  });
});

describe('the same inputs', () => {
  it('give the same records in the same order', async () => {
    const changed = withoutMongo(files);
    const one = await against(changed);
    const shuffled = { ...diagram, nodes: [...diagram.nodes].reverse(), edges: [...diagram.edges].reverse() };
    const current = await read(changed, baseline);
    const two = driftOf({ file: shuffled, source: SOURCE.id, standing: 'same', current, baseline: { snapshot: baseline, files: tokensOf(files) }, currentFiles: tokensOf(changed) });
    expect(JSON.stringify(two.records)).toBe(JSON.stringify(one.records));
  });
});

describe('the first reading', () => {
  it('checks references and offers nothing new', async () => {
    const drift = driftOf({ file: diagram, source: SOURCE.id, standing: 'first-read', current: baseline });
    expect(drift.records).toEqual([]);
    expect(drift.notes[0]).toMatch(/first complete reading/);
  });

  it('says where a reference is not found, rather than hiding it under a new baseline', async () => {
    const changed = withoutMongo(files);
    const current = await read(changed);
    const drift = driftOf({ file: diagram, source: SOURCE.id, standing: 'first-read', current, currentFiles: tokensOf(changed) });
    expect(drift.records.filter(counted).map((record) => record.kind)).toContain('reference-unresolved');
  });
});
