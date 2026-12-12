import { describe, expect, it } from 'vitest';
import { createDocument, createNode } from '../src/document/factory';
import { LIMITS } from '../src/document/limits';
import { addOpenPoint, addOpenPointReply, createOpenPoint, createReply, editOpenPointReply, isReplyDate, parseReplies, removeOpenPointReply, replyId, replyIsFrom } from '../src/document/openPoints';
import { addNodes } from '../src/document/operations';
import { parseDocument } from '../src/document/validate';
import { serializeDocument } from '../src/export/project';
import type { DraftDocument, OpenPointReply } from '../src/document/types';

const AT = Date.UTC(2026, 10, 1);
const NOW = Date.UTC(2026, 10, 29);

function withPoint(): DraftDocument {
  const file = addNodes(createDocument('Replies'), [createNode({ id: 'n_a', type: 'service', x: 0, y: 0 })]);
  return addOpenPoint(file, { ...createOpenPoint('tentative', [{ kind: 'node', id: 'n_a' }])!, id: 'op_1' });
}

describe('reading replies', () => {
  it('keeps a reply as written, with its name cleaned to one line', () => {
    expect(parseReplies([{ id: 'rp_1', by: '  Ada\n Lovelace ', text: 'Line one\r\nLine two  ', at: AT }])).toEqual([{ id: 'rp_1', by: 'Ada Lovelace', text: 'Line one\nLine two', at: AT }]);
  });

  it('drops what is not a reply: no id, no words, no real date, a repeated id', () => {
    const replies = parseReplies(
      [
        { text: 'no id', at: AT },
        { id: 'rp_1', text: '   ', at: AT },
        { id: 'rp_2', text: 'too old', at: Date.UTC(2019, 0, 1) },
        { id: 'rp_3', text: 'too far', at: Date.UTC(2200, 0, 1) },
        { id: 'rp_4', text: 'not whole', at: AT + 0.5 },
        { id: 'rp_5', text: 'kept', at: AT },
        { id: 'rp_5', text: 'again', at: AT },
        'text',
        null,
      ],
    );
    expect(replies).toEqual([{ id: 'rp_5', text: 'kept', at: AT }]);
    expect(parseReplies([])).toBeUndefined();
    expect(parseReplies('rp_1')).toBeUndefined();
    // A device whose clock runs days or a year fast still wrote a reply.
    expect(isReplyDate(NOW + 3_600_000)).toBe(true);
    expect(isReplyDate(NOW + 400 * 86_400_000)).toBe(true);
    expect(isReplyDate(Number.NaN)).toBe(false);
  });

  it('caps how many replies a point keeps and how long each one is', () => {
    const many = Array.from({ length: LIMITS.maxOpenPointReplies + 10 }, (_, i) => ({ id: `rp_${i}`, text: 'x'.repeat(LIMITS.maxOpenPointReplyLength + 50), by: 'b'.repeat(200), at: AT + i }));
    const replies = parseReplies(many)!;
    expect(replies).toHaveLength(LIMITS.maxOpenPointReplies);
    expect(replies[0]!.text).toHaveLength(LIMITS.maxOpenPointReplyLength);
    expect(replies[0]!.by).toHaveLength(LIMITS.maxReplyByLength);
  });

  it('keeps them in the order they were written, whatever order the file lists them in', () => {
    const replies = parseReplies([{ id: 'rp_b', text: 'second', at: AT + 1 }, { id: 'rp_a', text: 'first', at: AT }, { id: 'rp_0', text: 'same moment', at: AT + 1 }])!;
    expect(replies.map((reply) => reply.id)).toEqual(['rp_a', 'rp_0', 'rp_b']);
  });

  it('writes a point with replies and reads it back the same', () => {
    const file = addOpenPointReply(withPoint(), 'op_1', { id: 'rp_1', by: 'Ada', text: 'Looks async to me.', at: AT });
    const text = serializeDocument(file);
    expect(Object.keys(JSON.parse(text).openPoints[0].replies[0])).toEqual(['id', 'by', 'text', 'at']);
    const parsed = parseDocument(text);
    if (!parsed.ok) throw new Error(parsed.error);
    expect(parsed.document.openPoints[0]!.replies).toEqual(file.openPoints[0]!.replies);
    expect(serializeDocument(withPoint())).not.toContain('"replies"');
  });
});

describe('writing replies', () => {
  const reply = (id: string, at = AT): OpenPointReply => ({ id, text: id, at });

  it('adds, rewords and takes away one reply, and nothing else', () => {
    let file = addOpenPointReply(withPoint(), 'op_1', reply('rp_1'));
    file = addOpenPointReply(file, 'op_1', reply('rp_2', AT + 1));
    expect(file.openPoints[0]!.replies!.map((entry) => entry.id)).toEqual(['rp_1', 'rp_2']);
    expect(addOpenPointReply(file, 'op_1', reply('rp_1'))).toBe(file);
    expect(addOpenPointReply(file, 'op_none', reply('rp_3'))).toBe(file);

    const edited = editOpenPointReply(file, 'op_1', 'rp_1', '  Reworded  ');
    expect(edited.openPoints[0]!.replies![0]).toEqual({ id: 'rp_1', text: 'Reworded', at: AT });
    expect(editOpenPointReply(edited, 'op_1', 'rp_1', 'Reworded')).toBe(edited);
    // Reworded down to nothing, a reply is taken away.
    expect(editOpenPointReply(edited, 'op_1', 'rp_1', ' ').openPoints[0]!.replies!.map((entry) => entry.id)).toEqual(['rp_2']);

    const emptied = removeOpenPointReply(removeOpenPointReply(file, 'op_1', 'rp_1'), 'op_1', 'rp_2');
    expect('replies' in emptied.openPoints[0]!).toBe(false);
    expect(removeOpenPointReply(emptied, 'op_1', 'rp_1')).toBe(emptied);
  });

  it('puts a reply whose clock is behind among the others by when it was written', () => {
    const file = addOpenPointReply(addOpenPointReply(withPoint(), 'op_1', reply('rp_late', AT + 10)), 'op_1', reply('rp_early', AT));
    expect(file.openPoints[0]!.replies!.map((entry) => entry.id)).toEqual(['rp_early', 'rp_late']);
  });

  it('takes no more than the cap', () => {
    let file = withPoint();
    for (let i = 0; i < LIMITS.maxOpenPointReplies; i += 1) file = addOpenPointReply(file, 'op_1', reply(`rp_${i}`, AT + i));
    expect(addOpenPointReply(file, 'op_1', reply('rp_more', AT + 999))).toBe(file);
  });

  it('makes a reply only from words that say something, signed when there is a name', () => {
    expect(createReply('  ', { tag: 'abcd1234' })).toBeNull();
    const made = createReply(' Agreed. ', { tag: 'abcd1234', by: ' Ada ', at: AT })!;
    expect(made).toMatchObject({ by: 'Ada', text: 'Agreed.', at: AT });
    expect(createReply('Agreed.', { tag: 'abcd1234', by: '   ' })!.by).toBeUndefined();
  });

  it('knows a reply this device wrote by its tag, and nothing more', () => {
    const mine = createReply('Mine', { tag: 'abcd1234' })!;
    expect(mine.id.startsWith('rp_abcd1234_')).toBe(true);
    expect(replyIsFrom(mine, 'abcd1234')).toBe(true);
    expect(replyIsFrom(mine, 'abcd123')).toBe(false);
    expect(replyIsFrom(mine, 'ffff0000')).toBe(false);
    expect(replyIsFrom(mine, null)).toBe(false);
    expect(replyIsFrom({ id: 'rp_x', text: 'x', at: AT }, 'abcd1234')).toBe(false);
    expect(replyId('abcd1234')).not.toBe(replyId('abcd1234'));
  });
});
