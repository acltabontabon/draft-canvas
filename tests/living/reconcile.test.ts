import { beforeAll, describe, expect, it } from 'vitest';
import { overviewOf, projectChanges } from '../../src/agent/discovered';
import type { Snapshot } from '../../src/discovery';
import { withAspect } from '../../src/document/intent';
import { updateNode } from '../../src/document/operations';
import type { DraftDocument } from '../../src/document/types';
import type { Drift } from '../../src/living/contract';
import { counted, driftOf } from '../../src/living/drift';
import { inBulk } from '../../src/living/review';
import { drawn, edgesOf, nodesOf, read, READ_TIMEOUT, send, SHOP, SOURCE, tokensOf } from './support';

/** Accepting a change read from a source: exactly what was accepted, one way, and nothing else. */

const ORDER_EMAILS = 'notifications/src/main/java/com/shop/notifications/email/OrderEmails.java';
const PAYMENTS_SETTINGS = 'payments-service/src/main/resources/application.properties';
const PAYMENTS_BUILD = 'payments-service/build.gradle.kts';

let files: Record<string, string>;
let baseline: Snapshot;
let diagram: DraftDocument;

beforeAll(async () => {
  files = SHOP();
  baseline = await read(files);
  diagram = drawn(baseline, { facts: overviewOf(baseline), links: baseline.links.map((link) => link.id) });
}, READ_TIMEOUT);

async function reading(changed: Record<string, string>): Promise<{ current: Snapshot; drift: (file: DraftDocument) => Drift }> {
  const current = await read(changed, baseline);
  return {
    current,
    drift: (file) => driftOf({ file, source: SOURCE.id, standing: 'same', current, baseline: { snapshot: baseline, files: tokensOf(files) }, currentFiles: tokensOf(changed) }),
  };
}

const newTopic = (): Record<string, string> => ({
  ...files,
  [ORDER_EMAILS]: files[ORDER_EMAILS]!.replace('    @KafkaListener(topics = "payments.settled"', '    @KafkaListener(topics = "fraud.flagged.v1", groupId = "notifications")\n    public void flagged(String orderId) {\n    }\n\n    @KafkaListener(topics = "payments.settled"'),
});

describe('applying a change read from a source', () => {
  it('draws something new beside what it joins, and it is no longer offered', async () => {
    const { current, drift } = await reading(newTopic());
    const record = drift(diagram).records.find((entry) => entry.kind === 'part-new')!;
    expect(inBulk(record)).toBe(true);
    const projection = projectChanges(diagram, current, drift(diagram), [record.id]);
    expect(projection.skipped).toEqual([]);
    const after = send(diagram, projection);
    const topic = nodesOf(after).find((node) => node.text === 'fraud.flagged.v1');
    expect(topic?.type).toBe('queue');
    // Joined to what consumes it, which was already drawn.
    expect(edgesOf(after).some((edge) => edge.source === topic!.id || edge.target === topic!.id)).toBe(true);
    expect(drift(after).records.filter(counted).map((entry) => entry.id)).not.toContain(record.id);
    // Nothing else moved, renamed or went.
    for (const node of nodesOf(diagram)) expect(nodesOf(after).find((entry) => entry.id === node.id)).toMatchObject({ x: node.x, y: node.y, text: node.text });
  });

  it('brings the record back when the change is undone, the same one', async () => {
    const { current, drift } = await reading(newTopic());
    const before = drift(diagram).records.find((entry) => entry.kind === 'part-new')!;
    send(diagram, projectChanges(diagram, current, drift(diagram), [before.id]));
    // Undo is the file as it was: what is derived from it is what it was.
    const again = drift(diagram).records.find((entry) => entry.kind === 'part-new')!;
    expect(again).toEqual(before);
  });

  it('removes only what is no longer found, one at a time', async () => {
    const changed = {
      ...files,
      [PAYMENTS_BUILD]: files[PAYMENTS_BUILD]!.replace('    implementation("org.springframework.boot:spring-boot-starter-data-mongodb")\n', ''),
      [PAYMENTS_SETTINGS]: files[PAYMENTS_SETTINGS]!.replace('spring.data.mongodb.uri=mongodb://payments-mongo.internal:27017/payments\n', ''),
    };
    const { current, drift } = await reading(changed);
    const gone = drift(diagram).records.find((entry) => entry.kind === 'part-gone')!;
    expect(inBulk(gone)).toBe(false);
    const after = send(diagram, projectChanges(diagram, current, drift(diagram), [gone.id]));
    expect(nodesOf(after).some((node) => node.text === 'payments-mongo.internal')).toBe(false);
    expect(nodesOf(after)).toHaveLength(nodesOf(diagram).length - 1);
  });

  it('renames a label that followed the source, and never one the person wrote', async () => {
    const changed = { ...files, [PAYMENTS_SETTINGS]: files[PAYMENTS_SETTINGS]!.replace('spring.application.name=payments-service', 'spring.application.name=payments') };
    const { current, drift } = await reading(changed);
    const record = drift(diagram).records.find((entry) => entry.kind === 'part-changed' && entry.fields?.some((field) => field.field === 'name'));
    expect(record?.says).toBe('“payments-service” reads as “payments” in shop.');
    const after = send(diagram, projectChanges(diagram, current, drift(diagram), [record!.id]));
    expect(nodesOf(after).some((node) => node.text === 'payments')).toBe(true);

    // The person's own words: nothing is proposed.
    const app = nodesOf(diagram).find((node) => node.text === 'payments-service')!;
    const named = updateNode(diagram, app.id, { text: 'Payments' });
    expect(drift(named).records.some((entry) => entry.kind === 'part-changed' && entry.subjects.some((subject) => subject.id === app.id))).toBe(false);
    // Kept as drawn: nothing is proposed either, and it is counted as kept.
    const kept = updateNode(diagram, app.id, withAspect(app, 'node', 'name', true));
    expect(drift(kept).records.some((entry) => entry.subjects.some((subject) => subject.id === app.id))).toBe(false);
    expect(drift(kept).quiet.kept).toBeGreaterThan(0);
  });

  it('rewrites a reference that moved only when asked, and says which', async () => {
    const from = 'orders-api/src/main/java/com/shop/orders/OrdersApplication.java';
    const to = 'orders-api/src/main/java/com/shop/orders/boot/OrdersApplication.java';
    const changed: Record<string, string> = { ...files, [to]: files[from]! };
    delete changed[from];
    const { current, drift } = await reading(changed);
    expect(projectChanges(diagram, current, drift(diagram), []).requests).toEqual([]);
    const projection = projectChanges(diagram, current, drift(diagram), [], 'all');
    expect(projection.repaired.length).toBeGreaterThan(0);
    expect(projection.repaired.every((entry) => entry.from.path === from && entry.to.path === to)).toBe(true);
    const after = send(diagram, projection);
    const cited = nodesOf(after).flatMap((node) => node.evidence ?? []).map((entry) => entry.path);
    expect(cited).toContain(to);
    expect(cited).not.toContain(from);
    // Nothing but references changed.
    expect(nodesOf(after).map((node) => [node.id, node.text, node.x, node.y])).toEqual(nodesOf(diagram).map((node) => [node.id, node.text, node.x, node.y]));
  });

  it('refuses a record it does not know, and a question about a reference', async () => {
    const { current, drift } = await reading(files);
    expect(projectChanges(diagram, current, drift(diagram), ['c_0000000000000000']).skipped[0]!.reason).toMatch(/no longer read so/);
  });
});
