import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { INITIAL_EVOLUTION, useEvolutionStore } from '../src/store/evolution/evolutionStore';
import { HistoryStatus } from '../src/ui/Editor/history/HistoryStatus';

beforeEach(() => {
  useEvolutionStore.setState(INITIAL_EVOLUTION);
});

describe('HistoryStatus', () => {
  it('draws no chip while history is off for the device', () => {
    render(<HistoryStatus />);
    expect(screen.queryByRole('button', { name: /^History/ })).toBeNull();
  });

  it('stays an icon while history is simply up to date, and opens downward into a short menu', () => {
    useEvolutionStore.setState({ capture: { kind: 'up-to-date' }, repoId: 'repo' });
    render(<HistoryStatus />);
    const chip = screen.getByRole('button', { name: 'History' });
    expect(chip).not.toHaveTextContent(/timeline|paused|revision/i);
    fireEvent.click(chip);
    const dialog = screen.getByRole('dialog', { name: 'History' });
    expect(dialog).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'View timeline' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'History settings' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Got it' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add to history now' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'About history' }));
    expect(dialog).toHaveTextContent('History keeps earlier versions of this diagram on this device');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'History' })).toBeNull();
    expect(chip).toHaveFocus();
  });

  it('names a pause, and keeps a pending capture quiet', () => {
    useEvolutionStore.setState({ capture: { kind: 'failed', quota: true, message: 'Storage is full.', retryAt: null } });
    const { unmount } = render(<HistoryStatus />);
    expect(screen.getByRole('button', { name: 'History: History paused: storage full' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^History/ }));
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    unmount();

    useEvolutionStore.setState({ capture: { kind: 'pending', since: 1 } });
    render(<HistoryStatus />);
    expect(screen.getByRole('button', { name: 'History' })).not.toHaveTextContent(/pending|new/i);
  });
});
