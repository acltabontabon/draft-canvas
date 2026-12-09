import { afterEach, describe, expect, it, vi } from 'vitest';
import { knock } from '../../src/collab/lobby';
import type { SessionLink } from '../../src/collab/rendezvous';
import { guestSession, leaveSessionKeepingView, reconnectSession } from '../../src/store/collabBridge';
import { COLLAB_AT_REST, useCollabStore } from '../../src/store/collabStore';
import { rejoinByRelay } from '../../src/ui/collab/relayGuest';

vi.mock('../../src/collab/lobby', () => ({ knock: vi.fn() }));
vi.mock('../../src/store/collabBridge', () => ({ guestSession: vi.fn(), leaveSessionKeepingView: vi.fn(), reconnectSession: vi.fn() }));

const link = {} as SessionLink;
const oldSession = { id: 'old', resumeKey: 'old-secret', isEnded: false };
const nextSession = { id: 'next', resumeKey: 'next-secret', isEnded: false };

function setup() {
  vi.useFakeTimers();
  useCollabStore.setState({ ...COLLAB_AT_REST, role: 'guest', status: 'reconnecting' });
  vi.mocked(guestSession).mockReturnValue(oldSession as never);
}

async function flush() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

afterEach(() => {
  useCollabStore.setState(COLLAB_AT_REST);
  vi.useRealTimers();
  vi.resetAllMocks();
});

describe('relay reconnects belong to one session', () => {
  it('never retries a later session against the old owner', async () => {
    setup();
    vi.mocked(knock).mockRejectedValue(new Error('Offline'));
    rejoinByRelay(link, 'relay', 'Guest', '')();
    await flush();
    expect(knock).toHaveBeenCalledTimes(1);
    vi.mocked(guestSession).mockReturnValue(nextSession as never);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(knock).toHaveBeenCalledTimes(1);
    expect(reconnectSession).not.toHaveBeenCalled();
    expect(leaveSessionKeepingView).not.toHaveBeenCalled();
  });

  it('cancels an old knock still being prepared and closes its late connection', async () => {
    setup();
    let finish!: (pending: Awaited<ReturnType<typeof knock>>) => void;
    vi.mocked(knock).mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    rejoinByRelay(link, 'relay', 'Guest', '')();
    const cancel = vi.fn();
    const close = vi.fn();
    vi.mocked(guestSession).mockReturnValue(nextSession as never);
    finish({ cancel, transport: Promise.resolve({ close }) } as never);
    await flush();
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledWith('cancelled');
    expect(reconnectSession).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('closes a connection arriving after another session replaced a pending knock', async () => {
    setup();
    let connect!: (transport: unknown) => void;
    const cancel = vi.fn();
    vi.mocked(knock).mockResolvedValue({ cancel, transport: new Promise((resolve) => { connect = resolve; }) } as never);
    rejoinByRelay(link, 'relay', 'Guest', '')();
    await flush();
    vi.mocked(guestSession).mockReturnValue(nextSession as never);
    // The replacement can itself be reconnecting, so checking status alone cannot distinguish it.
    useCollabStore.setState({ selfId: 'next' });
    const close = vi.fn();
    connect({ close });
    await flush();
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledWith('cancelled');
    expect(reconnectSession).not.toHaveBeenCalled();
    expect(leaveSessionKeepingView).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});

/** A connection the test can drop, as the session and the rejoin both watch it. */
function connection() {
  const listeners = new Set<(state: string, reason?: string) => void>();
  const transport = {
    state: 'open',
    onState(listener: (state: string, reason?: string) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    close: vi.fn((reason?: string) => drop(reason)),
  };
  function drop(reason = 'connection-lost') {
    if (transport.state === 'closed') return;
    transport.state = 'closed';
    for (const listener of [...listeners]) listener('closed', reason);
  }
  return { transport, drop, watchers: () => listeners.size };
}

describe('a connection brought back by the relay is watched until the owner’s welcome', () => {
  it('knocks again when it drops before the welcome, though the session never stopped saying "reconnecting"', async () => {
    setup();
    const first = connection();
    const second = connection();
    vi.mocked(knock)
      .mockResolvedValueOnce({ cancel: vi.fn(), transport: Promise.resolve(first.transport) } as never)
      .mockResolvedValueOnce({ cancel: vi.fn(), transport: Promise.resolve(second.transport) } as never);
    rejoinByRelay(link, 'relay', 'Guest', '')();
    await flush();
    expect(reconnectSession).toHaveBeenCalledWith(first.transport);
    // The second drop: the session was reconnecting already, so nobody is told of it again.
    first.drop();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(knock).toHaveBeenCalledTimes(2);
    expect(reconnectSession).toHaveBeenLastCalledWith(second.transport);
    expect(leaveSessionKeepingView).not.toHaveBeenCalled();
  });

  it('says the session was lost at the original two minutes when no connection is ever welcomed', async () => {
    setup();
    const only = connection();
    vi.mocked(knock).mockResolvedValue({ cancel: vi.fn(), transport: Promise.resolve(only.transport) } as never);
    rejoinByRelay(link, 'relay', 'Guest', '')();
    await flush();
    expect(reconnectSession).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(119_000);
    expect(leaveSessionKeepingView).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(leaveSessionKeepingView).toHaveBeenCalledTimes(1);
    expect(knock).toHaveBeenCalledTimes(1);
  });

  it('stops watching once the session is live, and answers the next drop with a knock of its own', async () => {
    setup();
    const first = connection();
    const second = connection();
    vi.mocked(knock)
      .mockResolvedValueOnce({ cancel: vi.fn(), transport: Promise.resolve(first.transport) } as never)
      .mockResolvedValueOnce({ cancel: vi.fn(), transport: Promise.resolve(second.transport) } as never);
    const lost = rejoinByRelay(link, 'relay', 'Guest', '');
    lost();
    await flush();
    useCollabStore.setState({ status: 'live' });
    expect(first.watchers()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    // Dropped again in the same breath: the session says so, and this must not still count as running.
    useCollabStore.setState({ status: 'reconnecting' });
    first.drop();
    lost();
    await flush();
    expect(knock).toHaveBeenCalledTimes(2);
    expect(reconnectSession).toHaveBeenLastCalledWith(second.transport);
    expect(leaveSessionKeepingView).not.toHaveBeenCalled();
  });

  it('leaves a connection another way back replaced alone, and still gives up in time', async () => {
    setup();
    const first = connection();
    vi.mocked(knock).mockResolvedValue({ cancel: vi.fn(), transport: Promise.resolve(first.transport) } as never);
    rejoinByRelay(link, 'relay', 'Guest', '')();
    await flush();
    // The owner's Re-invite was opened meanwhile: the session closes this connection for that one.
    first.drop('replaced');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(knock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(leaveSessionKeepingView).toHaveBeenCalledTimes(1);
  });
});
