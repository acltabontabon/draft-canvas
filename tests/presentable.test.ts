import { describe, expect, it } from 'vitest';
import { createDocument, createNode } from '../src/document/factory';
import { presentable } from '../src/presentation/presentable';
import { journalOf } from '../src/ui/Editor/history/journal';

describe('presentable', () => {
  it('is false for a room with nothing drawn, whatever flows the file holds', () => {
    const doc = createDocument('Empty');
    expect(presentable(doc)).toBe(false);
    expect(presentable({ ...doc, flows: [{ id: 'f', title: 'Checkout', steps: [] }] } as never)).toBe(false);
  });

  it('is true once one shape or one sketch is drawn: a scene is already something to present', () => {
    const doc = createDocument('Shop');
    expect(presentable({ ...doc, nodes: [createNode({ type: 'service', x: 0, y: 0 })] })).toBe(true);
    expect(presentable({ ...doc, ink: [{ id: 'i', points: [0, 0, 10, 10], width: 2 }] } as never)).toBe(true);
  });
});

describe('the History journal', () => {
  const quiet = { remote: { kind: 'none' } as const, revisions: 0 };

  it('says the version on screen and, once history holds any, what is kept from before', () => {
    expect(journalOf({ ...quiet, capture: { kind: 'up-to-date' }, when: '3 minutes ago', earlier: true })).toEqual([
      { at: 'now', title: 'Current version', detail: 'Added 3 minutes ago', tone: 'quiet' },
      { at: 'earlier', title: 'Earlier versions', detail: 'On this device', tone: 'quiet' },
    ]);
  });

  it('never calls a version kept on this device published, and says the remote apart', () => {
    const [, earlier] = journalOf({ capture: { kind: 'up-to-date' }, remote: { kind: 'not-published', ahead: 2 }, revisions: 2, when: null, earlier: true });
    expect(earlier!.detail).toBe('2 new this session · on this device · Not published · 2 revisions only on this device');
  });

  it('has one line before anything is kept, and that line says how history starts', () => {
    const entries = journalOf({ ...quiet, capture: { kind: 'empty' }, when: null, earlier: false });
    expect(entries).toHaveLength(1);
    expect(entries[0]!.detail).toMatch(/next change starts/);
  });

  it('gives a failure its own words and the danger tone', () => {
    const [now] = journalOf({ ...quiet, capture: { kind: 'failed', message: 'Disk full.', quota: true, retryAt: null }, when: null, earlier: true });
    expect(now).toMatchObject({ title: 'History paused: storage full', tone: 'danger' });
    expect(now!.detail).toMatch(/Your diagram is still saved/);
  });
});
