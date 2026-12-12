import { beforeAll, describe, expect, it } from 'vitest';
import { overviewOf } from '../../src/agent/discovered';
import type { Snapshot } from '../../src/discovery';
import { withAspect } from '../../src/document/intent';
import { updateNode } from '../../src/document/operations';
import type { DraftDocument } from '../../src/document/types';
import { driftOf } from '../../src/living/drift';
import { LENS_READINGS, lensKey, lensOf, lensSummary, PLACE_WORDS, READING_WORDS, withoutIntent, type Lens, type LensSource } from '../../src/living/lens';
import { byName, drawn, edgesOf, nodesOf, read, READ_TIMEOUT, SHOP, SOURCE } from './support';

/**
 * The Evidence lens: what every drawing cites and how it stands in the reading in hand. It says
 * only what the records say, and shows what the person's intent holds back without offering it.
 */

const ORDER_EMAILS = 'notifications/src/main/java/com/shop/notifications/email/OrderEmails.java';
const PAYMENTS_BUILD = 'payments-service/build.gradle.kts';
const PAYMENTS_SETTINGS = 'payments-service/src/main/resources/application.properties';
const BANNED = /\b(removed|deleted|delete|broken|drift|stale|outdated|out of date|wrong|should|violation|likely|probabl\w*|confidence|score|incorrect|invalid|fail\w*)\b|%/i;

const withoutMongo = (files: Record<string, string>): Record<string, string> => ({
  ...files,
  [PAYMENTS_BUILD]: files[PAYMENTS_BUILD]!.replace('    implementation("org.springframework.boot:spring-boot-starter-data-mongodb")\n', ''),
  [PAYMENTS_SETTINGS]: files[PAYMENTS_SETTINGS]!.replace('spring.data.mongodb.uri=mongodb://payments-mongo.internal:27017/payments\n', ''),
});

const withTopic = (files: Record<string, string>): Record<string, string> => ({
  ...files,
  [ORDER_EMAILS]: files[ORDER_EMAILS]!.replace('    @KafkaListener(topics = "payments.settled"', '    @KafkaListener(topics = "fraud.flagged.v1", groupId = "notifications")\n    public void flagged(String orderId) {\n    }\n\n    @KafkaListener(topics = "payments.settled"'),
});

let files: Record<string, string>;
let baseline: Snapshot;
let diagram: DraftDocument;

beforeAll(async () => {
  files = SHOP();
  baseline = await read(files);
  diagram = drawn(baseline, { facts: overviewOf(baseline), links: baseline.links.map((link) => link.id) });
}, READ_TIMEOUT);

/** The lens as the editor works it out: the file's records, and those of the file without its intent. */
function lensOn(file: DraftDocument, current: Snapshot, lift = true): Lens {
  const compare = (of: DraftDocument) => driftOf({ file: of, source: SOURCE.id, standing: 'same', current, baseline: { snapshot: baseline } });
  const source: LensSource = { ...SOURCE, drift: compare(file), current, ...(lift ? { lifted: compare(withoutIntent(file)) } : {}) };
  return lensOf({ file, sources: [source] });
}

describe('what a drawing cites', () => {
  it('reads as matched where the reading has what it cites', () => {
    const lens = lensOn(diagram, baseline);
    expect(lens.marks.length).toBeGreaterThan(0);
    expect(lens.marks.every((mark) => mark.reading === 'matched')).toBe(true);
    expect(lens.marks.every((mark) => mark.places.length > 0 && mark.places.every((place) => place.state === 'found' && place.by === 'reader'))).toBe(true);
    expect(lens.tally.matched).toBe(lens.marks.length);
    expect(lens.kept).toBe(0);
    expect(lens.leftOut).toEqual([]);
  });

  it('marks every drawing that cites the source and counts the rest', () => {
    const lens = lensOn(diagram, baseline);
    const citing = nodesOf(diagram).filter((node) => (node.evidence ?? []).some((entry) => entry.source === SOURCE.id));
    expect(lens.marks.filter((mark) => mark.subject.kind === 'node').map((mark) => mark.subject.id).sort()).toEqual(citing.map((node) => node.id).sort());
    expect(lens.uncited).toBe(nodesOf(diagram).length + edgesOf(diagram).length - lens.marks.length);
  });

  it('says what the record says of a drawing its source no longer has', async () => {
    const lens = lensOn(diagram, await read(withoutMongo(files), baseline));
    const store = nodesOf(diagram).find((node) => node.text === 'payments-mongo.internal')!;
    const mark = lens.marks.find((entry) => entry.subject.id === store.id)!;
    expect(mark.reading).toBe('not-found');
    expect(mark.says).toEqual(['“payments-mongo.internal” is no longer found in shop.']);
    expect(mark.held).toEqual([]);
    expect(lens.tally['not-found']).toBeGreaterThan(0);
  });

  it('says not read yet, never anything else, of a source with no reading', () => {
    const lens = lensOf({ file: diagram, sources: [{ ...SOURCE }] });
    expect(lens.marks.every((mark) => mark.reading === 'unread' && mark.says.length === 0 && mark.places.every((place) => place.state === 'unread'))).toBe(true);
    const other = driftOf({ file: diagram, source: SOURCE.id, standing: 'other', current: baseline });
    expect(lensOf({ file: diagram, sources: [{ ...SOURCE, drift: other, current: baseline }] }).marks.every((mark) => mark.reading === 'unread')).toBe(true);
  });

  it('gives the same lens for the same inputs', async () => {
    const current = await read(withoutMongo(files), baseline);
    expect(JSON.stringify(lensOn(diagram, current))).toBe(JSON.stringify(lensOn(diagram, current)));
  });

  it('keys a drawing by its kind, its room and its id', () => {
    expect(lensKey({ kind: 'node', id: 'n1', path: [] })).toBe('node:n1');
    expect(lensKey({ kind: 'edge', id: 'e1', path: ['a', 'b'] })).toBe('edge:a/b/e1');
  });
});

describe('what intent holds back', () => {
  it('still reads and compares a shape the person kept, and offers nothing', async () => {
    const store = nodesOf(diagram).find((node) => node.text === 'payments-mongo.internal')!;
    const kept = updateNode(diagram, store.id, withAspect(store, 'node', 'presence', true));
    const current = await read(withoutMongo(files), baseline);
    const lens = lensOn(kept, current);
    const mark = lens.marks.find((entry) => entry.subject.id === store.id)!;
    expect(mark.kept).toEqual(['presence']);
    expect(mark.says).toEqual([]);
    expect(mark.held).toEqual(['“payments-mongo.internal” is no longer found in shop.']);
    expect(mark.reading).toBe('not-found');
    expect(lens.kept).toBe(1);
    expect(lens.heldBack).toBe(1);
  });

  it('says only that a shape is kept while what is kept was not worked out', async () => {
    const store = nodesOf(diagram).find((node) => node.text === 'payments-mongo.internal')!;
    const kept = updateNode(diagram, store.id, withAspect(store, 'node', 'presence', true));
    const mark = lensOn(kept, await read(withoutMongo(files), baseline), false).marks.find((entry) => entry.subject.id === store.id)!;
    expect(mark.kept).toEqual(['presence']);
    expect(mark.held).toEqual([]);
    // A place is not one fact's alone: without the comparison it is not compared, never matched or "not found".
    expect(mark.reading).toBe('uncompared');
  });

  it('lists what is new and was left out, beside the lens', async () => {
    const current = await read(withTopic(files), baseline);
    const topic = byName(current, 'channel', 'fraud.flagged.v1');
    const file: DraftDocument = { ...diagram, sources: [{ ...SOURCE, leftOut: [topic.id] }] };
    const lens = lensOn(file, current);
    expect(lens.leftOut.map((entry) => entry.says)).toContain('“fraud.flagged.v1” is new in shop.');
    expect(lens.leftOut.every((entry) => entry.source === SOURCE.id && entry.sourceName === SOURCE.name)).toBe(true);
    // Nothing left out without the person's word: the same reading on the file as drawn lists nothing.
    expect(lensOn(diagram, current).leftOut).toEqual([]);
  });

  it('takes intent off a copy and leaves a file without any as it is', () => {
    expect(withoutIntent(diagram)).toBe(diagram);
    const store = nodesOf(diagram).find((node) => node.text === 'payments-mongo.internal')!;
    const kept: DraftDocument = { ...updateNode(diagram, store.id, withAspect(store, 'node', 'presence', true)), sources: [{ ...SOURCE, leftOut: ['f_0123456789abcdef'] }] };
    const lifted = withoutIntent(kept);
    expect(nodesOf(lifted).some((node) => node.kept)).toBe(false);
    expect(lifted.sources).toEqual([SOURCE]);
    expect(nodesOf(kept).find((node) => node.id === store.id)!.kept).toEqual(['presence']);
    expect(nodesOf(lifted).map((node) => node.id)).toEqual(nodesOf(kept).map((node) => node.id));
  });
});

describe('what the lens says', () => {
  it('uses none of the words that judge a drawing', async () => {
    const lens = lensOn(diagram, await read(withoutMongo(files), baseline));
    const sentences = [...Object.values(READING_WORDS), ...Object.values(PLACE_WORDS), lensSummary(lens), lensSummary(lensOn(diagram, baseline)), lensSummary(lensOf({ file: diagram, sources: [] }))];
    for (const sentence of sentences) expect(sentence, sentence).not.toMatch(BANNED);
  });

  it('has words for every reading', () => {
    for (const reading of LENS_READINGS) expect(READING_WORDS[reading]).toBeTruthy();
  });

  it('sums the diagram up in one line, with only what there is', async () => {
    expect(lensSummary(lensOn(diagram, baseline))).toMatch(/^\d+ matched\.$/);
    expect(lensSummary(lensOn(diagram, await read(withoutMongo(files), baseline)))).toMatch(/matched · .*not found/);
    expect(lensSummary(lensOf({ file: diagram, sources: [] }))).toBe('Nothing here cites a connected source.');
  });
});
