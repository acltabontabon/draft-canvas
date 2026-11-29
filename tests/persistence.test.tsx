import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DesktopDoc } from '../src/desktop/store';
import { useEditorStore } from '../src/store/editorStore';
import { SLOW_SAVE_MS, persistenceOf, useSlowSaving, type PersistenceFacts } from '../src/ui/Editor/persistence';
import { StatusBar } from '../src/ui/Editor/StatusBar';
import { TitleCluster } from '../src/ui/Editor/toolbar/TitleCluster';
import { saveFailureMessage } from '../src/storage/saveFailure';

function facts(patch: Partial<PersistenceFacts> = {}): PersistenceFacts {
  return {
    durable: true,
    save: { status: 'idle' },
    role: 'off',
    unconfirmed: 0,
    leftCopy: false,
    desktop: false,
    doc: { kind: 'none' },
    saving: false,
    ...patch,
  };
}

const file = (patch: Partial<Extract<DesktopDoc, { kind: 'file' }>> = {}): DesktopDoc => ({
  kind: 'file',
  name: 'shop.draftcanvas',
  displayPath: '~/work/shop.draftcanvas',
  dirty: false,
  readOnly: false,
  ...patch,
});

function Probe({ active }: { active: boolean }) {
  return <span>{useSlowSaving(active) ? 'slow' : 'fast'}</span>;
}

describe('persistenceOf', () => {
  it('says nothing healthy, and a dot only while a change is still unsaved', () => {
    expect(persistenceOf(facts())).toMatchObject({ signal: 'idle', slot: 'empty', aside: null, exception: null });
    expect(persistenceOf(facts({ save: { status: 'saved' } }))).toMatchObject({ signal: 'saved', slot: 'empty', exception: null });
    expect(persistenceOf(facts({ save: { status: 'dirty' } }))).toMatchObject({ signal: 'dirty', slot: 'dirty', exception: null });
    expect(persistenceOf(facts({ save: { status: 'saving' } }))).toMatchObject({ signal: 'saving', slot: 'saving', exception: null });
  });

  it('keeps a guest on the live copy, and a left copy as not saved', () => {
    expect(persistenceOf(facts({ role: 'guest', save: { status: 'error', failure: 'full' } }))).toMatchObject({
      signal: 'saved', slot: 'empty', aside: 'live', exception: null,
    });
    expect(persistenceOf(facts({ role: 'guest', unconfirmed: 2 }))).toMatchObject({ signal: 'saving', slot: 'sending', aside: 'live' });
    expect(persistenceOf(facts({ leftCopy: true, desktop: true, doc: file({ dirty: true }) }))).toMatchObject({
      signal: 'dirty', slot: 'empty', aside: 'not-saved', exception: null,
    });
  });

  it('maps a desktop file and a Quick Draft without inventing a save-error strip', () => {
    expect(persistenceOf(facts({ desktop: true, doc: { kind: 'quick', dirty: true }, saving: false }))).toMatchObject({
      signal: 'dirty', slot: 'dirty', aside: 'save', exception: null,
    });
    expect(persistenceOf(facts({ desktop: true, saving: true, doc: file() }))).toMatchObject({
      signal: 'saving', slot: 'saving', aside: null, exception: null,
    });
    expect(persistenceOf(facts({ desktop: true, doc: file({ readOnly: true }) }))).toMatchObject({ aside: 'read-only', exception: null });
    expect(persistenceOf(facts({ desktop: true, doc: file({ outside: 'missing', dirty: true }) }))).toMatchObject({
      signal: 'error',
      slot: 'dirty',
      exception: { kind: 'disk', outside: 'missing', name: 'shop.draftcanvas' },
    });
    expect(persistenceOf(facts({ desktop: true, doc: { kind: 'none' }, save: { status: 'error', failure: 'other' } })).exception?.kind).toBe('error');
  });

  it('raises storage blocked, a conflict and a failed save, and lets a conflict win', () => {
    expect(persistenceOf(facts({ durable: false, save: { status: 'dirty' } })).exception).toEqual({ kind: 'memory' });
    expect(persistenceOf(facts({ save: { status: 'error', conflict: 'changed', failure: 'full' } })).exception).toEqual({
      kind: 'conflict', conflict: 'changed',
    });
    const failed = persistenceOf(facts({ save: { status: 'error', failure: 'full', message: saveFailureMessage('full') } }));
    expect(failed.exception).toMatchObject({ kind: 'error', label: 'Storage full — not saved', failure: 'full' });
    expect(failed.slot).toBe('empty');
  });
});

describe('useSlowSaving', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('appears only after the delay, and hides the moment saving ends', () => {
    vi.useFakeTimers();
    const view = render(<Probe active />);
    expect(screen.getByText('fast')).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(SLOW_SAVE_MS - 1);
    });
    expect(screen.getByText('fast')).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByText('slow')).toBeInTheDocument();
    view.rerender(<Probe active={false} />);
    expect(screen.getByText('fast')).toBeInTheDocument();
  });
});

describe('the title and the strip', () => {
  afterEach(() => {
    vi.useRealTimers();
    // The strip is still mounted here. Resetting the store outside `act` re-renders it.
    act(() => useEditorStore.setState({ save: { status: 'idle' } }));
  });

  it('shows a dot while dirty, Saving… only once a save takes a moment, and neither once it lands', () => {
    vi.useFakeTimers();
    useEditorStore.setState({ save: { status: 'dirty' } });
    const view = render(<TitleCluster title="Shop" onTitleChange={() => {}} durable />);
    const slot = () => document.querySelector('.dc-save-slot');
    expect(document.querySelector('.dc-save-dot')).not.toBeNull();
    expect(slot()).not.toHaveTextContent('Saving…');

    act(() => useEditorStore.setState({ save: { status: 'saving' } }));
    expect(slot()).not.toHaveTextContent('Saving…');
    act(() => {
      vi.advanceTimersByTime(SLOW_SAVE_MS);
    });
    // The word is on the slot and in the title's description. It is not a live region.
    expect(slot()).toHaveTextContent('Saving…');
    expect(document.getElementById('dc-persistence-desc')).toHaveTextContent('Saving…');
    expect(document.querySelector('[role="status"]')).toBeNull();

    act(() => useEditorStore.setState({ save: { status: 'saved' } }));
    expect(slot()).not.toHaveTextContent('Saving…');
    expect(document.querySelector('.dc-save-dot')).toBeNull();
    view.unmount();
  });

  it('puts a failed save on the strip, and Retry calls the handler once', () => {
    useEditorStore.setState({ save: { status: 'error', failure: 'other', message: saveFailureMessage('other') } });
    const retry = vi.fn();
    render(<StatusBar durable onSaveFailure={{ retry, exportCopy: vi.fn(), leave: vi.fn() }} />);
    expect(screen.getByText('Couldn’t save', { exact: true })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(retry).toHaveBeenCalledTimes(1);
  });
});
