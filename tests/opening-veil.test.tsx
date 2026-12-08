import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReactFlowProvider } from '@xyflow/react';
import { CONTEXTUAL_MAX_MS } from '../src/camera/moves';
import { OpeningWatch } from '../src/canvas/OpeningWatch';
import { createDocument } from '../src/document/factory';
import { useUiStore } from '../src/store/uiStore';
import { arriveWith } from '../src/store/useDocumentSession';
import { ErrorBoundary } from '../src/ui/common/ErrorBoundary';
import { OpeningVeil } from '../src/ui/common/OpeningVeil';

/**
 * The veil a diagram arrives behind (`ui/common/OpeningVeil.tsx`): up from the moment a diagram is
 * on its way, down once its canvas says it is drawn, and never left up over something that will
 * not arrive.
 */
beforeEach(() => {
  useUiStore.setState({ opening: null, openFitDocumentId: null });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('a diagram arriving', () => {
  it('raises the veil for a diagram that is opened, and for one just made', () => {
    const opened = createDocument('Payments');
    arriveWith(opened, { reopening: false });
    expect(useUiStore.getState().opening).toEqual({ id: opened.metadata.id, title: 'Payments' });

    const made = createDocument('Untitled diagram');
    arriveWith(made, { reopening: false, fresh: true });
    expect(useUiStore.getState().opening?.id).toBe(made.metadata.id);
  });

  it('leaves the canvas already on screen as it is when it takes a newer copy of itself', () => {
    arriveWith(createDocument('Payments'), { reopening: true });
    expect(useUiStore.getState().opening).toBeNull();
  });

  it('is lifted only by the diagram it was raised for', () => {
    useUiStore.getState().beginOpening('d_new', 'New');
    // The canvas of the diagram that was on screen before, saying it is drawn a frame too late.
    useUiStore.getState().endOpening('d_old');
    expect(useUiStore.getState().opening?.id).toBe('d_new');
    useUiStore.getState().endOpening('d_new');
    expect(useUiStore.getState().opening).toBeNull();
  });
});

describe('the canvas saying it is drawn', () => {
  const watch = (inRoom: boolean) =>
    render(
      <ReactFlowProvider>
        <OpeningWatch documentId="d_1" empty inRoom={inRoom} />
      </ReactFlowProvider>,
    );

  it('waits for the opening fit of a diagram opened at its top level', async () => {
    useUiStore.getState().beginOpening('d_1', 'Payments');
    useUiStore.setState({ openFitDocumentId: 'd_1' });
    watch(false);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(useUiStore.getState().opening?.id).toBe('d_1');
    act(() => useUiStore.getState().clearOpenFit('d_1'));
    await waitFor(() => expect(useUiStore.getState().opening).toBeNull());
  });

  it('does not wait for a fit that a room never applies', async () => {
    // Reopened inside the room it was left in: the fit request stays pending there, and the veil
    // used to stay up for the whole hang guard waiting on it.
    useUiStore.getState().beginOpening('d_1', 'Payments');
    useUiStore.setState({ openFitDocumentId: 'd_1' });
    watch(true);
    await waitFor(() => expect(useUiStore.getState().opening).toBeNull());
  });
});

describe('the opening veil', () => {
  it('names what is arriving, and leaves once the canvas is drawn', () => {
    vi.useFakeTimers();
    render(<OpeningVeil />);
    expect(screen.queryByRole('status')).toBeNull();

    act(() => useUiStore.getState().beginOpening('d_1', 'Payments'));
    const veil = screen.getByRole('status', { name: 'Opening Payments' });
    expect(veil.hasAttribute('data-leaving')).toBe(false);
    expect(veil.getAttribute('aria-busy')).toBe('true');

    act(() => useUiStore.getState().endOpening('d_1'));
    // Still there for the dissolve (`[data-leaving]` in app.css).
    expect(veil.isConnected).toBe(true);
    expect(veil.hasAttribute('data-leaving')).toBe(true);
    expect(veil.getAttribute('aria-busy')).toBe('false');

    act(() => void vi.advanceTimersByTime(CONTEXTUAL_MAX_MS));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('comes back at once for a diagram opened while the last one is still dissolving', () => {
    vi.useFakeTimers();
    render(<OpeningVeil />);
    act(() => useUiStore.getState().beginOpening('d_1', 'First'));
    act(() => useUiStore.getState().endOpening('d_1'));
    act(() => useUiStore.getState().beginOpening('d_2', 'Second'));

    const veil = screen.getByRole('status', { name: 'Opening Second' });
    expect(veil.hasAttribute('data-leaving')).toBe(false);
    // The first one's dissolve must not take the second one's veil down with it.
    act(() => void vi.advanceTimersByTime(CONTEXTUAL_MAX_MS * 2));
    expect(screen.getByRole('status', { name: 'Opening Second' })).toBeTruthy();
  });

  it('lifts on its own when no canvas ever says it is drawn', () => {
    vi.useFakeTimers();
    render(<OpeningVeil />);
    act(() => useUiStore.getState().beginOpening('d_1', 'Payments'));
    act(() => void vi.advanceTimersByTime(60_000));
    expect(useUiStore.getState().opening).toBeNull();
    // And then leaves the way it always does.
    act(() => void vi.advanceTimersByTime(CONTEXTUAL_MAX_MS));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('never stays up over a screen that failed', async () => {
    const silenced = vi.spyOn(console, 'error').mockImplementation(() => {});
    const Broken = (): never => {
      throw new Error('the canvas could not be drawn');
    };
    useUiStore.getState().beginOpening('d_1', 'Payments');
    render(
      <ErrorBoundary message="Something went wrong." actions={[]}>
        <Broken />
      </ErrorBoundary>,
    );
    await waitFor(() => expect(useUiStore.getState().opening).toBeNull());
    silenced.mockRestore();
  });
});
