/**
 * Replies on an open point travel one by one, by their own ids: two people replying to one point at
 * once both keep theirs, an edit or a delete of one reply reaches everyone, and nobody's change to
 * the point itself can take away a reply somebody else wrote.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyChanges } from '../../src/collab/apply';
import { keyOf } from '../../src/collab/changes';
import { diffFile } from '../../src/collab/diff';
import { GuestSession } from '../../src/collab/guestSession';
import { sanitizeChanges } from '../../src/collab/sanitize';
import { changeKeys, revertKeys } from '../../src/collab/selective';
import { createDocument, createEdge, createNode } from '../../src/document/factory';
import { addOpenPoint, addOpenPointReply, createOpenPoint, editOpenPointReply, removeOpenPointReply, setOpenPointContext } from '../../src/document/openPoints';
import { addEdges, addNodes, updateEdge, updateNode } from '../../src/document/operations';
import type { DraftDocument, OpenPointReply } from '../../src/document/types';
import { PRODUCT } from '../../src/product';
import { __resetCollabBridge, attachCollaborator, startHosting } from '../../src/store/collabBridge';
import { __resetClipboardSync, __resetInteraction, fileOf, useEditorStore } from '../../src/store/editorStore';
import { useUiStore } from '../../src/store/uiStore';
import { loopbackPair, sharedContent } from './support';

const AT = Date.UTC(2026, 10, 1, 9, 0, 0);

function reply(id: string, text: string, at = AT, by?: string): OpenPointReply {
  return { id, ...(by ? { by } : {}), text, at };
}

function withPoint(): DraftDocument {
  const a = createNode({ id: 'n_a', type: 'service', text: 'A', x: 0, y: 0 });
  const b = createNode({ id: 'n_b', type: 'service', text: 'B', x: 300, y: 0 });
  const file = addEdges(addNodes(createDocument('Shared'), [a, b]), [createEdge({ id: 'e_ab', source: 'n_a', target: 'n_b' })]);
  const point = { ...createOpenPoint('awaiting', [{ kind: 'node', id: 'n_a' }], 'Sync or async?')!, id: 'op_1' };
  return addOpenPoint(file, point);
}

const repliesOf = (file: DraftDocument) => file.openPoints[0]?.replies?.map((entry) => entry.text) ?? [];

describe('replies as changes', () => {
  it('tells a reply as a change of its own, never inside the point', () => {
    const base = withPoint();
    const next = addOpenPointReply(base, 'op_1', reply('rp_a_1', 'Async, through the queue.'));
    const changes = diffFile(base, next);
    expect(changes).toEqual([{ kind: 'reply', point: 'op_1', id: 'rp_a_1', value: reply('rp_a_1', 'Async, through the queue.') }]);
    expect(applyChanges(base, changes)).toEqual(next);
  });

  it('keeps both of two replies written at once, in the same order on every copy', () => {
    const base = withPoint();
    const mine = diffFile(base, addOpenPointReply(base, 'op_1', reply('rp_a_1', 'Mine', AT + 2000)));
    const theirs = diffFile(base, addOpenPointReply(base, 'op_1', reply('rp_b_1', 'Theirs', AT + 1000)));
    const one = applyChanges(applyChanges(base, mine), theirs);
    const other = applyChanges(applyChanges(base, theirs), mine);
    expect(repliesOf(one)).toEqual(['Theirs', 'Mine']);
    expect(one).toEqual(other);
  });

  it('carries an edit and a delete of one reply, and leaves the others', () => {
    const base = addOpenPointReply(addOpenPointReply(withPoint(), 'op_1', reply('rp_a_1', 'First', AT)), 'op_1', reply('rp_b_1', 'Second', AT + 1));
    const edited = editOpenPointReply(base, 'op_1', 'rp_a_1', 'First, edited');
    expect(diffFile(base, edited)).toEqual([{ kind: 'reply', point: 'op_1', id: 'rp_a_1', value: reply('rp_a_1', 'First, edited', AT) }]);
    expect(repliesOf(applyChanges(base, diffFile(base, edited)))).toEqual(['First, edited', 'Second']);
    const removed = removeOpenPointReply(base, 'op_1', 'rp_b_1');
    expect(diffFile(base, removed)).toEqual([{ kind: 'reply', point: 'op_1', id: 'rp_b_1', value: null }]);
    expect(repliesOf(applyChanges(base, diffFile(base, removed)))).toEqual(['First']);
  });

  it('lets a change to the point itself leave the replies somebody else wrote', () => {
    const base = withPoint();
    const replied = addOpenPointReply(base, 'op_1', reply('rp_b_1', 'Theirs'));
    // Somebody edits the point's words from a copy that has not seen the reply yet.
    const reworded = diffFile(base, setOpenPointContext(base, 'op_1', 'Sync or async, and who decides?'));
    expect(reworded).toEqual([expect.objectContaining({ kind: 'point', id: 'op_1', apart: true })]);
    const after = applyChanges(replied, reworded);
    expect(after.openPoints[0]!.context).toBe('Sync or async, and who decides?');
    expect(repliesOf(after)).toEqual(['Theirs']);
  });

  it('does not let a point sent whole, without replies, take them away', () => {
    const replied = addOpenPointReply(withPoint(), 'op_1', reply('rp_b_1', 'Theirs'));
    const { replies: _replies, ...bare } = replied.openPoints[0]!;
    const sanitized = sanitizeChanges([{ kind: 'point', id: 'op_1', value: { ...bare, context: 'Changed' } }], replied);
    if (!sanitized.ok) throw new Error(sanitized.reason);
    const after = applyChanges(replied, sanitized.changes);
    expect(after.openPoints[0]!.context).toBe('Changed');
    expect(repliesOf(after)).toEqual(['Theirs']);
  });

  it('reads every reply that arrives the way a file is read, and refuses one that is not a reply', () => {
    const base = withPoint();
    const ok = sanitizeChanges([{ kind: 'reply', point: 'op_1', id: 'rp_x', value: { id: 'rp_x', text: '  fine\u0007  ', at: AT, by: 'Ada', extra: 1 } }], base);
    expect(ok.ok && ok.changes).toEqual([{ kind: 'reply', point: 'op_1', id: 'rp_x', value: { id: 'rp_x', by: 'Ada', text: 'fine', at: AT } }]);
    for (const value of [{ id: 'rp_other', text: 'x', at: AT }, { id: 'rp_x', text: '', at: AT }, { id: 'rp_x', text: 'x', at: Date.UTC(2200, 0, 1) }, { id: 'rp_x', text: 'x', at: 'yesterday' }, 'x']) {
      expect(sanitizeChanges([{ kind: 'reply', point: 'op_1', id: 'rp_x', value }], base).ok).toBe(false);
    }
    expect(sanitizeChanges([{ kind: 'reply', point: 'op_1', id: 'rp_x', value: null }], base).ok).toBe(true);
  });

  it('does nothing with a reply to a point that is gone', () => {
    const base = withPoint();
    const gone = { ...base, openPoints: [] };
    expect(applyChanges(gone, [{ kind: 'reply', point: 'op_1', id: 'rp_a', value: reply('rp_a', 'Late') }])).toBe(gone);
  });

  it('undoes one person’s reply without touching another’s, and undoes a point edit past a reply', () => {
    const base = withPoint();
    const mine = addOpenPointReply(base, 'op_1', reply('rp_a_1', 'Mine'));
    const keys = changeKeys(base, mine);
    const current = addOpenPointReply(mine, 'op_1', reply('rp_b_1', 'Theirs', AT + 5));
    const undone = revertKeys(current, mine, base, keys);
    expect(undone.blocked).toBe(false);
    expect(repliesOf(undone.file)).toEqual(['Theirs']);

    const reworded = setOpenPointContext(base, 'op_1', 'Reworded');
    const since = addOpenPointReply(reworded, 'op_1', reply('rp_b_1', 'Theirs'));
    const back = revertKeys(since, reworded, base, changeKeys(base, reworded));
    expect(back.partial).toBe(false);
    expect(back.file.openPoints[0]!.context).toBe('Sync or async?');
    expect(repliesOf(back.file)).toEqual(['Theirs']);
  });

  it('brings a deleted point back with its replies', () => {
    const replied = addOpenPointReply(withPoint(), 'op_1', reply('rp_a_1', 'Kept'));
    const deleted = { ...replied, openPoints: [] };
    const keys = changeKeys(replied, deleted);
    expect(keys).toEqual(expect.arrayContaining(['point:op_1', keyOf({ kind: 'reply', point: 'op_1', id: 'rp_a_1', value: null })]));
    const back = revertKeys(deleted, deleted, replied, keys);
    expect(back.blocked).toBe(false);
    expect(back.file.openPoints).toEqual(replied.openPoints);
  });

  it('tells history a point whole, replies and all', () => {
    const base = withPoint();
    const next = addOpenPointReply(base, 'op_1', reply('rp_a_1', 'Whole'));
    expect(diffFile(base, next, { whole: true })).toEqual([{ kind: 'point', id: 'op_1', value: next.openPoints[0] }]);
    expect(applyChanges(base, diffFile(base, next, { whole: true }))).toEqual(next);
  });

  it('carries whether a shape or a connector is proposed as an ordinary field', () => {
    const base = withPoint();
    const next = updateEdge(updateNode(base, 'n_b', { proposed: true }), 'e_ab', { proposed: true });
    const changes = diffFile(base, next);
    expect(changes).toEqual([
      { kind: 'fields', target: 'node', id: 'n_b', set: { proposed: true } },
      { kind: 'fields', target: 'edge', id: 'e_ab', set: { proposed: true } },
    ]);
    const sanitized = sanitizeChanges(changes, base);
    if (!sanitized.ok) throw new Error(sanitized.reason);
    expect(applyChanges(base, sanitized.changes)).toEqual(next);
  });
});

describe('replying together in a session', () => {
  const store = useEditorStore;
  let pump: () => number;
  let guest: { state: { file: DraftDocument | null }; session: GuestSession; edit: (fn: (file: DraftDocument) => DraftDocument) => void };

  const settle = () => {
    for (let i = 0; i < 50 && pump() > 0; i += 1);
  };

  beforeEach(() => {
    vi.useFakeTimers();
    __resetCollabBridge();
    __resetInteraction();
    __resetClipboardSync();
    store.setState({ document: withPoint(), path: [], outer: null, liveViewport: null, history: { past: [], future: [] }, selection: { nodes: [], edges: [] }, revision: 0 });
    useUiStore.setState({ readOnly: null, flowTrace: null, interactionActive: false, toasts: [] } as never);
    startHosting({ name: 'Owner' });
    const pair = loopbackPair();
    pump = pair.pump;
    attachCollaborator(pair.a, 'editor');
    const state = { file: null as DraftDocument | null };
    const session = new GuestSession(
      {
        readFile: () => state.file!,
        applyRemote: (file) => {
          state.file = file;
          return true;
        },
        isBusy: () => false,
        open: (file) => {
          state.file = file;
        },
        setAccess: () => {},
        appVersion: PRODUCT.version,
        name: 'Ada',
      },
      { status: () => {}, joined: () => {}, peers: () => {}, presence: () => {}, presenter: () => {}, rejected: () => {}, unconfirmed: () => {}, tooLarge: () => {} },
    );
    session.connect(pair.b);
    guest = {
      state,
      session,
      edit(fn) {
        state.file = fn(state.file!);
        session.localChanged();
      },
    };
    settle();
  });

  afterEach(() => {
    __resetCollabBridge();
    vi.useRealTimers();
  });

  it('keeps the owner’s reply and the collaborator’s, written at the same moment', () => {
    expect(store.getState().addOpenPointReply('op_1', reply('rp_owner_1', 'From the owner', AT + 10))).toBe(true);
    guest.edit((file) => addOpenPointReply(file, 'op_1', reply('rp_guest_1', 'From Ada', AT + 20, 'Ada')));
    settle();
    expect(repliesOf(fileOf(store.getState()))).toEqual(['From the owner', 'From Ada']);
    expect(repliesOf(guest.state.file!)).toEqual(['From the owner', 'From Ada']);
    expect(sharedContent(guest.session.local!)).toEqual(sharedContent(fileOf(store.getState())));
  });

  it('carries the collaborator’s edit and delete of their reply', () => {
    guest.edit((file) => addOpenPointReply(file, 'op_1', reply('rp_guest_1', 'Draft', AT)));
    settle();
    guest.edit((file) => editOpenPointReply(file, 'op_1', 'rp_guest_1', 'Final'));
    settle();
    expect(repliesOf(fileOf(store.getState()))).toEqual(['Final']);
    guest.edit((file) => removeOpenPointReply(file, 'op_1', 'rp_guest_1'));
    settle();
    expect(fileOf(store.getState()).openPoints[0]!.replies).toBeUndefined();
  });
});

describe('the size a point and its replies take', () => {
  it('counts a point removed with its replies once, whether or not the patch also names them', async () => {
    const { fileBytes, growthOf } = await import('../../src/collab/limits');
    let before = withPoint();
    const id = before.openPoints[0]!.id;
    for (let index = 0; index < 20; index += 1) before = addOpenPointReply(before, id, reply(`rp_aaaaaaaa_${index}`, 'r'.repeat(900), AT + index));
    const after = { ...before, openPoints: [] };
    const real = fileBytes(after) - fileBytes(before);
    const told = diffFile(before, after, { implied: true });
    expect(told.filter((change) => change.kind === 'reply')).toHaveLength(20);
    expect(Math.abs(growthOf(before, after, told).bytes - real)).toBeLessThan(200);
    expect(Math.abs(growthOf(before, after, diffFile(before, after)).bytes - real)).toBeLessThan(200);
  });
});
