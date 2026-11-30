/**
 * Starting a relay to hold to the protocol (`docs/reference/relay-protocol.md`), and a small client for
 * talking to it. The official relay is the binary `RELAY_BIN` names (built from `relay/`); another
 * implementation can be tested the same way, by pointing `RELAY_BIN` at a command that takes the same
 * `serve --config <file>` arguments and logs `{"event":"listening","address":"host:port"}` on stderr.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PROTOCOL = 'draft-canvas.relay.v2';

export const token = (id: string) => `dcr_${id}_${randomBytes(32).toString('base64url')}`;
export const sha256Hex = (text: string) => createHash('sha256').update(text).digest('hex');
export const sha256B64 = (text: string) => createHash('sha256').update(text).digest('base64url');
export const id22 = () => randomBytes(16).toString('base64url');
export const secret43 = () => randomBytes(32).toString('base64url');

export interface RelayOptions {
  auth: 'open' | 'token';
  require?: 'everyone' | 'hosts';
  tokens?: { value: string; id: string; expires?: string }[];
  origins?: string[];
  /** A fixed port, to restart a relay at the same address. */
  port?: number;
}

export function configFor(options: RelayOptions): string {
  const lines = ['host = "127.0.0.1"', `port = ${options.port ?? 0}`, `allowed_origins = ${JSON.stringify(options.origins ?? ['*'])}`, '', '[auth]', `mode = "${options.auth}"`];
  if (options.auth === 'token') lines.push(`require = "${options.require ?? 'everyone'}"`);
  for (const entry of options.tokens ?? []) {
    lines.push('', '[[auth.tokens]]', `id = "${entry.id}"`, `sha256 = "${sha256Hex(entry.value)}"`);
    if (entry.expires) lines.push(`expires = "${entry.expires}"`);
  }
  return `${lines.join('\n')}\n`;
}

/** The relay binary: `RELAY_BIN`, or the one `cargo build --release` leaves in `relay/target`. */
export function relayBinary(): string | null {
  const configured = process.env.RELAY_BIN?.trim();
  if (configured) return resolve(configured);
  const binaryName = process.platform === 'win32' ? 'draft-canvas-relay.exe' : 'draft-canvas-relay';
  const built = fileURLToPath(new URL(`../../relay/target/release/${binaryName}`, import.meta.url));
  return existsSync(built) ? built : null;
}

export interface RunningRelay {
  url: string;
  http: string;
  stop(signal?: NodeJS.Signals): Promise<number | null>;
  logs: string[];
}

export async function startRelay(options: RelayOptions): Promise<RunningRelay> {
  const bin = relayBinary();
  if (!bin) throw new Error('No relay to test: build it (cargo build --release --manifest-path relay/Cargo.toml) or set RELAY_BIN.');
  const dir = mkdtempSync(join(tmpdir(), 'relay-conformance-'));
  const config = join(dir, 'relay.toml');
  writeFileSync(config, configFor(options));
  const child: ChildProcess = spawn(bin, ['serve', '--config', config], { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, DCR_HOST: '', DCR_PORT: '' } });
  const logs: string[] = [];
  const address = await new Promise<string>((done, fail) => {
    const timer = setTimeout(() => fail(new Error(`The relay didn't start:\n${logs.join('\n')}`)), 10_000);
    let buffered = '';
    child.stderr!.on('data', (chunk: Buffer) => {
      buffered += chunk.toString('utf8');
      for (;;) {
        const end = buffered.indexOf('\n');
        if (end < 0) break;
        const line = buffered.slice(0, end);
        buffered = buffered.slice(end + 1);
        logs.push(line);
        try {
          const entry = JSON.parse(line) as { event?: string; address?: string };
          if (entry.event === 'listening' && entry.address) {
            clearTimeout(timer);
            done(entry.address);
          }
        } catch {
          /* Not a log line. */
        }
      }
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      fail(new Error(`The relay exited with ${code}:\n${logs.join('\n')}`));
    });
  });
  return {
    url: `ws://${address}`,
    http: `http://${address}`,
    logs,
    stop: (signal = 'SIGTERM') =>
      new Promise((done) => {
        if (child.exitCode !== null || child.signalCode !== null) return done(child.exitCode);
        child.once('exit', (code) => {
          rmSync(dir, { recursive: true, force: true });
          done(code);
        });
        child.kill(signal);
      }),
  };
}

/* ---------------------------------------------------------------- client -- */

export interface Client {
  socket: WebSocket;
  /** Every text frame, parsed, and every binary frame, as bytes, in order. */
  frames: (Record<string, unknown> | Uint8Array)[];
  closed: Promise<{ code: number; reason: string }>;
  next(predicate?: (frame: Record<string, unknown> | Uint8Array) => boolean, ms?: number): Promise<Record<string, unknown> | Uint8Array>;
  text(): Promise<Record<string, unknown>>;
  send(value: unknown): void;
  close(): void;
}

/** A v2 socket to `path` on `base`, offering exactly the v2 subprotocol. */
export function connect(base: string, path: string, protocols: string[] = [PROTOCOL]): Client {
  const socket = new WebSocket(`${base}/${path}`, protocols);
  socket.binaryType = 'arraybuffer';
  const frames: Client['frames'] = [];
  const waiters: (() => void)[] = [];
  let read = 0;
  socket.addEventListener('message', (event) => {
    frames.push(typeof event.data === 'string' ? (JSON.parse(event.data) as Record<string, unknown>) : new Uint8Array(event.data as ArrayBuffer));
    for (const wake of waiters.splice(0)) wake();
  });
  const closed = new Promise<{ code: number; reason: string }>((done) => {
    socket.addEventListener('close', (event) => {
      done({ code: event.code, reason: event.reason });
      for (const wake of waiters.splice(0)) wake();
    });
    // A handshake the server refused (a 401 instead of an upgrade) is a 1006 close. Node 22's
    // WebSocket says only `error` for it and never `close`, so the suite hung there in CI.
    let opened = false;
    socket.addEventListener('open', () => (opened = true));
    socket.addEventListener('error', () => {
      if (opened) return;
      done({ code: 1006, reason: '' });
      for (const wake of waiters.splice(0)) wake();
    });
  });
  let isClosed = false;
  void closed.then(() => (isClosed = true));
  const next: Client['next'] = (predicate = () => true, ms = 5_000) =>
    new Promise((done, fail) => {
      const timer = setTimeout(() => fail(new Error(`No frame in ${ms} ms; had ${JSON.stringify(frames.slice(read).map((f) => (f instanceof Uint8Array ? `<${f.length} bytes>` : f)))}`)), ms);
      const look = () => {
        while (read < frames.length) {
          const frame = frames[read++]!;
          if (predicate(frame)) {
            clearTimeout(timer);
            return done(frame);
          }
        }
        if (isClosed) {
          clearTimeout(timer);
          return fail(new Error('Closed before the frame came.'));
        }
        waiters.push(look);
      };
      look();
    });
  return {
    socket,
    frames,
    closed,
    next,
    text: () => next((frame) => !(frame instanceof Uint8Array)) as Promise<Record<string, unknown>>,
    send: (value) => socket.send(value instanceof Uint8Array ? (value as Uint8Array<ArrayBuffer>) : typeof value === 'string' ? value : JSON.stringify(value)),
    close: () => socket.close(1000),
  };
}

export function opened(client: Client): Promise<void> {
  return new Promise((done, fail) => {
    if (client.socket.readyState === WebSocket.OPEN) return done();
    client.socket.addEventListener('open', () => done(), { once: true });
    client.socket.addEventListener('close', () => fail(new Error('Closed before it opened.')), { once: true });
  });
}
