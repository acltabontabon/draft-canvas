import { describe, expect, it } from 'vitest';
import { LINK_KINDS } from '../../src/discovery';
import { say } from '../../src/living/words';

/**
 * Every sentence a change record can say, held to what AGENTS.md allows: what a source reads as,
 * never a verdict on the drawing, a likelihood or a score.
 */
const BANNED = /\b(removed|deleted|delete|broken|drift|stale|outdated|out of date|wrong|should|violation|likely|probabl\w*|confidence|score|incorrect|invalid|fail\w*)\b|%/i;

function everySentence(): string[] {
  const out: string[] = [];
  const name = 'Orders API';
  for (const kind of LINK_KINDS) {
    out.push(say.linkNew(name, kind, 'orders.created', 'shop'), say.linkGone(name, kind, 'orders.created', 'shop'));
    for (const other of LINK_KINDS) out.push(say.linkMeaning(name, kind, other, 'Orders DB', 'shop'));
  }
  out.push(
    say.partNew(name, 'shop'),
    say.partGone(name, 'shop'),
    say.renamed(name, 'Orders', 'shop'),
    say.named(name, 'Orders', 'shop'),
    say.technology(name, 'Kafka', 'RabbitMQ', 'shop'),
    say.technology(name, undefined, 'RabbitMQ', 'shop'),
    say.mayNowBe(name, 'orders/OrdersApplication.java'),
    say.mayNowBeOneOf(name, 3),
    say.notWhereCited(name, 'orders/OrdersApplication.java', 'shop'),
    say.uncompared(name, 'A file it was read from was not read to its end in one of the reads.'),
    say.otherBranch(),
    say.busy(),
    say.carried(),
    say.firstRead(),
    say.unchecked(1),
    say.unchecked(4),
  );
  return out;
}

describe('what a change record says', () => {
  it('uses none of the words that judge a drawing', () => {
    for (const sentence of everySentence()) expect(sentence, sentence).not.toMatch(BANNED);
  });

  it('is a sentence', () => {
    for (const sentence of everySentence()) expect(sentence, sentence).toMatch(/[.]$/);
  });

  it('keeps a long name short', () => {
    expect(say.partNew('x'.repeat(200), 'shop').length).toBeLessThan(110);
  });
});
