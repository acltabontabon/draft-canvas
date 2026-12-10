import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** A worker in a given state that moves on when told to, the way the browser reports it. */
class FakeWorker extends EventTarget {
  state: ServiceWorkerState;
  readonly messages: unknown[] = [];
  constructor(state: ServiceWorkerState) {
    super();
    this.state = state;
  }
  moveTo(state: ServiceWorkerState): void {
    this.state = state;
    this.dispatchEvent(new Event('statechange'));
  }
  postMessage(message: unknown): void {
    this.messages.push(message);
  }
}

interface FakeRegistration {
  installing: FakeWorker | null;
  waiting: FakeWorker | null;
  active: FakeWorker | null;
  update: ReturnType<typeof vi.fn>;
}

function installWorkers(registration: FakeRegistration) {
  const container = {
    register: vi.fn(async () => registration),
    getRegistration: vi.fn(async () => registration),
  };
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: container });
  return container;
}

async function load() {
  vi.resetModules();
  return import('../src/lib/shellFence');
}

beforeEach(() => {
  vi.stubEnv('PROD', true);
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  Reflect.deleteProperty(navigator, 'serviceWorker');
  Reflect.deleteProperty(navigator, 'onLine');
});

describe('shell before fence', () => {
  it('waits for this build’s worker to finish installing before storage opens', async () => {
    const worker = new FakeWorker('installing');
    const registration: FakeRegistration = { installing: worker, waiting: null, active: new FakeWorker('activated'), update: vi.fn() };
    const container = installWorkers(registration);
    const { ensureShellInstalled } = await load();
    let done = false;
    const waiting = ensureShellInstalled(5000).then(() => (done = true));
    await vi.waitFor(() => expect(container.register).toHaveBeenCalledWith('./sw.js', { scope: './' }));
    await Promise.resolve();
    expect(done).toBe(false);
    worker.moveTo('installed');
    await waiting;
    expect(done).toBe(true);
    // An install already under way is not asked to start again.
    expect(registration.update).not.toHaveBeenCalled();
  });

  it('asks an existing registration for this build, then waits for what it installs', async () => {
    const registration: FakeRegistration = { installing: null, waiting: null, active: new FakeWorker('activated'), update: vi.fn() };
    const fresh = new FakeWorker('installing');
    registration.update.mockImplementation(async () => {
      registration.installing = fresh;
    });
    installWorkers(registration);
    const { ensureShellInstalled } = await load();
    const waiting = ensureShellInstalled(5000);
    await vi.waitFor(() => expect(registration.update).toHaveBeenCalled());
    fresh.moveTo('installed');
    await waiting;
  });

  it('goes ahead after the timeout when the worker never finishes', async () => {
    vi.useFakeTimers();
    const registration: FakeRegistration = { installing: new FakeWorker('installing'), waiting: null, active: null, update: vi.fn() };
    installWorkers(registration);
    const { ensureShellInstalled } = await load();
    let done = false;
    const waiting = ensureShellInstalled(3000).then(() => (done = true));
    await vi.advanceTimersByTimeAsync(2999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await waiting;
    expect(done).toBe(true);
  });

  it('goes ahead at once offline, or without service workers', async () => {
    const registration: FakeRegistration = { installing: new FakeWorker('installing'), waiting: null, active: null, update: vi.fn() };
    const container = installWorkers(registration);
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    let { ensureShellInstalled } = await load();
    await ensureShellInstalled(60_000);
    expect(container.register).not.toHaveBeenCalled();

    Reflect.deleteProperty(navigator, 'serviceWorker');
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
    ({ ensureShellInstalled } = await load());
    await ensureShellInstalled(60_000);
  });

  it('a registration that fails never holds storage back', async () => {
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { register: vi.fn(async () => Promise.reject(new Error('404'))) },
    });
    const { ensureShellInstalled } = await load();
    await ensureShellInstalled(60_000);
  });

  it('after the fence, asks the waiting worker to take over and remembers that this tab did', async () => {
    const waiting = new FakeWorker('installed');
    const registration: FakeRegistration = { installing: null, waiting, active: new FakeWorker('activated'), update: vi.fn() };
    installWorkers(registration);
    const { activateShell, shellActivatedHere } = await load();
    expect(shellActivatedHere()).toBe(false);
    await activateShell();
    expect(waiting.messages).toEqual([{ type: 'SKIP_WAITING' }]);
    expect(shellActivatedHere()).toBe(true);
  });

  it('does nothing in a development build', async () => {
    vi.stubEnv('PROD', false);
    const registration: FakeRegistration = { installing: null, waiting: new FakeWorker('installed'), active: null, update: vi.fn() };
    const container = installWorkers(registration);
    const { activateShell, ensureShellInstalled } = await load();
    await ensureShellInstalled();
    await activateShell();
    expect(container.register).not.toHaveBeenCalled();
    expect(registration.waiting!.messages).toEqual([]);
  });
});

describe('whether a shell was here before this page load', () => {
  it('says no with none registered, yes with one active or waiting, and yes when the browser cannot say', async () => {
    const container = { controller: null as unknown, register: vi.fn(), getRegistration: vi.fn(async (): Promise<unknown> => undefined) };
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: container });
    const { earlierShellHere } = await load();
    expect(await earlierShellHere()).toBe(false);
    container.getRegistration.mockResolvedValue({ installing: null, waiting: null, active: new FakeWorker('activated') });
    expect(await earlierShellHere()).toBe(true);
    container.getRegistration.mockResolvedValue({ installing: new FakeWorker('installing'), waiting: new FakeWorker('installed'), active: null });
    expect(await earlierShellHere()).toBe(true);
    container.getRegistration.mockRejectedValue(new Error('refused'));
    expect(await earlierShellHere()).toBe(true);
  });

  it('does not take this visit’s own first install for an earlier shell', async () => {
    // The page registers its worker on load, which can come before storage is opened: by then the
    // registration exists, with a worker that is only installing. Counted as an earlier shell, it
    // made a first visit wait for itself.
    const container = { controller: null as unknown, register: vi.fn(), getRegistration: vi.fn(async (): Promise<unknown> => ({ installing: new FakeWorker('installing'), waiting: null, active: null })) };
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: container });
    const { earlierShellHere } = await load();
    expect(await earlierShellHere()).toBe(false);
  });

  it('says yes at once when a shell controls this page', async () => {
    const container = { controller: new FakeWorker('activated'), register: vi.fn(), getRegistration: vi.fn(async (): Promise<unknown> => undefined) };
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: container });
    const { earlierShellHere } = await load();
    expect(await earlierShellHere()).toBe(true);
    expect(container.getRegistration).not.toHaveBeenCalled();
  });

  it('says no where there are no service workers to answer a load', async () => {
    vi.stubEnv('PROD', false);
    const { earlierShellHere } = await load();
    expect(await earlierShellHere()).toBe(false);
  });
});

describe('opening browser storage', () => {
  it('installs the shell before an upgrade, opens, then activates it', async () => {
    vi.resetModules();
    const order: string[] = [];
    vi.doMock('../src/lib/shellFence', () => ({
      ensureShellInstalled: vi.fn(async () => void order.push('shell')),
      activateShell: vi.fn(async () => void order.push('activate')),
      earlierShellHere: vi.fn(async () => false),
    }));
    const { IndexedDbRepository } = await import('../src/storage/IndexedDbRepository');
    const open = IndexedDbRepository.open.bind(IndexedDbRepository);
    vi.spyOn(IndexedDbRepository, 'openingWill').mockResolvedValue('upgrade');
    vi.spyOn(IndexedDbRepository, 'open').mockImplementation(async () => {
      order.push('open');
      return open();
    });
    const { getRepository } = await import('../src/storage');
    await getRepository();
    await vi.waitFor(() => expect(order).toEqual(['shell', 'open', 'activate']));
    vi.doUnmock('../src/lib/shellFence');
  });

  it('waits on nothing when the database is already at its version', async () => {
    vi.resetModules();
    const shell = vi.fn(async () => {});
    vi.doMock('../src/lib/shellFence', () => ({ ensureShellInstalled: shell, activateShell: vi.fn(async () => {}), earlierShellHere: vi.fn(async () => true) }));
    const { IndexedDbRepository } = await import('../src/storage/IndexedDbRepository');
    vi.spyOn(IndexedDbRepository, 'openingWill').mockResolvedValue('current');
    const { getRepository } = await import('../src/storage');
    await getRepository();
    expect(shell).not.toHaveBeenCalled();
    vi.doUnmock('../src/lib/shellFence');
  });

  /** Opens storage with the database in `state` and a shell registered here or not; true when it waited for this build's shell. */
  async function waitsForShell(state: 'current' | 'upgrade' | 'create' | 'unknown', earlierShell: boolean): Promise<boolean> {
    vi.resetModules();
    const shell = vi.fn(async () => {});
    vi.doMock('../src/lib/shellFence', () => ({ ensureShellInstalled: shell, activateShell: vi.fn(async () => {}), earlierShellHere: vi.fn(async () => earlierShell) }));
    const { IndexedDbRepository } = await import('../src/storage/IndexedDbRepository');
    vi.spyOn(IndexedDbRepository, 'openingWill').mockResolvedValue(state);
    const { getRepository } = await import('../src/storage');
    await getRepository();
    vi.doUnmock('../src/lib/shellFence');
    return shell.mock.calls.length > 0;
  }

  it('waits on nothing on a first visit: no database, and no shell of any build registered here', async () => {
    // Nobody to fence. It used to wait for the whole app to be cached before Home was shown.
    expect(await waitsForShell('create', false)).toBe(false);
  });

  it('still waits wherever an earlier build could answer the next load', async () => {
    // A database missing where some build's shell is registered: that shell could be 1.x's.
    expect(await waitsForShell('create', true)).toBe(true);
    // An older database is the upgrade itself, with or without a shell.
    expect(await waitsForShell('upgrade', false)).toBe(true);
    expect(await waitsForShell('upgrade', true)).toBe(true);
    // A browser that can't say what is stored: prepared for the upgrade that may come.
    expect(await waitsForShell('unknown', false)).toBe(true);
  });
});
