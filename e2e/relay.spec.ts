import { spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { create, newCanvas } from './canvas';

/**
 * Bring Your Own Relay, end to end: two browsers that share nothing collaborate through the official
 * relay binary (`relay/`, or `RELAY_BIN`), set up the way a person would — paste its address in
 * Collaborate, connect, start; open the link elsewhere, see where it goes, ask to join.
 *
 * Checked at the network level, in every browser: each page's WebSockets go to the custom relay and
 * nowhere else, and no peer connection is ever made — not before, during, or after the relay is gone.
 * A missing relay binary fails this file; it is never skipped.
 */

/** The editor's origin, which the relay is configured to allow (`playwright.config.ts`). */
const APP_ORIGIN = `http://localhost:${process.env.PLAYWRIGHT_PORT ?? 5180}`;

const binaryName = process.platform === 'win32' ? 'draft-canvas-relay.exe' : 'draft-canvas-relay';
const RELAY_BIN = process.env.RELAY_BIN ? resolve(process.env.RELAY_BIN) : fileURLToPath(new URL(`../relay/target/release/${binaryName}`, import.meta.url));

interface Relay {
  address: string;
  port: number;
  stop(): Promise<void>;
}

async function startRelay(options: { tokens?: string[]; port?: number } = {}): Promise<Relay> {
  if (!existsSync(RELAY_BIN)) throw new Error(`No relay binary at ${RELAY_BIN}. Build it (cargo build --release --manifest-path relay/Cargo.toml) or set RELAY_BIN.`);
  const dir = mkdtempSync(join(tmpdir(), 'relay-e2e-'));
  const config = join(dir, 'relay.toml');
  const lines = ['host = "127.0.0.1"', `port = ${options.port ?? 0}`, `allowed_origins = ["${APP_ORIGIN}"]`, '', '[auth]'];
  if (options.tokens?.length) {
    lines.push('mode = "token"');
    options.tokens.forEach((value, i) => lines.push('', '[[auth.tokens]]', `id = "e2e${i}"`, `sha256 = "${createHash('sha256').update(value).digest('hex')}"`));
  } else {
    lines.push('mode = "open"');
  }
  writeFileSync(config, `${lines.join('\n')}\n`);
  const child: ChildProcess = spawn(RELAY_BIN, ['serve', '--config', config], { stdio: ['ignore', 'ignore', 'pipe'] });
  const address = await new Promise<string>((done, fail) => {
    let buffered = '';
    const timer = setTimeout(() => fail(new Error(`The relay didn't start: ${buffered}`)), 10_000);
    child.stderr!.on('data', (chunk: Buffer) => {
      buffered += chunk.toString();
      const match = /"event":"listening","address":"([^"]+)"/.exec(buffered);
      if (match) {
        clearTimeout(timer);
        done(match[1]!);
      }
    });
    child.on('exit', (code) => fail(new Error(`The relay exited with ${code}: ${buffered}`)));
  });
  return {
    address: `http://localhost:${address.split(':').at(-1)}`,
    port: Number(address.split(':').at(-1)),
    stop: () =>
      new Promise((done) => {
        if (child.exitCode !== null || child.signalCode !== null) return done();
        child.once('exit', () => done());
        child.kill('SIGTERM');
      }),
  };
}

/** Records every WebSocket a page opens and counts any peer connection it tries to make. */
async function watchNetwork(context: BrowserContext) {
  await context.addInitScript(() => {
    const native = window.RTCPeerConnection;
    (window as unknown as { peerConnections: number }).peerConnections = 0;
    if (native) {
      window.RTCPeerConnection = function (...args: ConstructorParameters<typeof RTCPeerConnection>) {
        (window as unknown as { peerConnections: number }).peerConnections += 1;
        return new native(...args);
      } as unknown as typeof RTCPeerConnection;
    }
  });
  const sockets: string[] = [];
  // Everything but the dev server's own hot-reload socket, which a built app doesn't have.
  const devServer = APP_ORIGIN.replace(/^http/, 'ws');
  context.on('page', (page) => page.on('websocket', (socket) => void (socket.url().startsWith(devServer) || sockets.push(socket.url()))));
  return sockets;
}

const peerConnections = (page: Page) => page.evaluate(() => (window as unknown as { peerConnections: number }).peerConnections);
const labels = (page: Page) => page.locator('.react-flow__node').allInnerTexts();

/** Starts a session through the relay at `address`, set up from nothing: paste, connect, start. */
async function startThroughRelay(owner: Page, address: string, token?: string): Promise<string> {
  await owner.getByRole('button', { name: 'Share', exact: true }).click();
  await owner.getByRole('menuitem', { name: /^Collaborate/ }).click();
  const dialog = owner.getByRole('dialog', { name: 'Collaborate' });
  await dialog.getByLabel('Your name').fill('Olive');
  await dialog.getByRole('button', { name: 'Use your own relay…' }).click();
  await dialog.getByLabel('Relay address').fill(address);
  await dialog.getByRole('button', { name: 'Connect' }).click();
  if (token) {
    await expect(dialog.getByText('This relay needs an access token.')).toBeVisible();
    await dialog.getByLabel('Access token').fill(token);
    await dialog.getByRole('button', { name: 'Connect' }).click();
  }
  await expect(dialog.getByRole('radio', { name: /Through localhost/ })).toBeChecked({ timeout: 10_000 });
  await dialog.getByRole('button', { name: 'Start session' }).click();
  const link = dialog.getByRole('textbox', { name: 'Session link' });
  await expect(link).toHaveValue(/#join=3\./, { timeout: 15_000 });
  const value = await link.inputValue();
  await owner.keyboard.press('Escape');
  return value;
}

async function knockThroughRelay(browser: Browser, link: string, name: string) {
  const context = await browser.newContext();
  const sockets = await watchNetwork(context);
  const page = await context.newPage();
  await page.goto(link);
  const dialog = page.getByRole('dialog', { name: 'Join a live session' });
  await expect(dialog).toBeVisible();
  await expect.poll(() => page.url()).not.toContain('join=');
  // An unfamiliar relay is named before anything connects to it.
  await expect(dialog.getByText('This session runs through a relay at')).toBeVisible();
  expect(sockets).toEqual([]);
  await dialog.getByLabel('Your name').fill(name);
  await dialog.getByRole('button', { name: 'Ask to join' }).click();
  await expect(dialog.getByText('Waiting for Olive to let you in', { exact: false })).toBeVisible({ timeout: 15_000 });
  return { page, sockets };
}

async function letIn(owner: Page, name: string) {
  const card = owner.getByRole('group', { name: `${name} is asking to join` });
  await expect(card).toBeVisible({ timeout: 10_000 });
  await card.getByRole('button', { name: 'Let in' }).click();
}

let relays: Relay[] = [];
test.afterEach(async () => {
  for (const relay of relays) await relay.stop();
  relays = [];
});

test('two browsers collaborate through a custom relay, set up by its address alone, and nothing goes anywhere else', async ({ page: owner, context, browser }) => {
  const relay = await startRelay();
  relays.push(relay);
  const ownerSockets = await watchNetwork(context);
  await owner.reload();
  await newCanvas(owner, 'Payments');
  await create(owner, 'Service', { x: 260, y: 220 });

  const link = await startThroughRelay(owner, relay.address);
  const guest = await knockThroughRelay(browser, link, 'Gus');
  await letIn(owner, 'Gus');

  await expect(guest.page.locator('.dc-editor')).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => labels(guest.page)).toEqual(await labels(owner));
  await expect(guest.page.locator('.dc-status')).toContainText(/Connected through localhost:\d+, end-to-end encrypted/);
  await expect(owner.locator('.dc-status')).toContainText(/through localhost:\d+, end-to-end encrypted/);

  // Edits both ways, and presence.
  await create(guest.page, 'Queue', { x: 520, y: 360 });
  await expect.poll(async () => (await labels(owner)).length, { timeout: 10_000 }).toBe(2);
  await create(owner, 'Data Store', { x: 260, y: 460 });
  await expect.poll(async () => (await labels(guest.page)).length, { timeout: 10_000 }).toBe(3);
  const pane = (await guest.page.locator('.react-flow__pane').boundingBox())!;
  await guest.page.mouse.move(pane.x + 420, pane.y + 300);
  await guest.page.mouse.move(pane.x + 440, pane.y + 310);
  // Gus's pointer reaches the owner (its name tag may be folded while he is still naming the new shape).
  await expect(owner.locator('.dc-presence-cursor')).toHaveCount(1, { timeout: 10_000 });

  // At the network level: only the relay, never a peer connection, never the app's own introducer.
  const relayPrefix = `ws://localhost:${relay.port}/`;
  for (const url of [...ownerSockets, ...guest.sockets]) expect(url.startsWith(relayPrefix), url).toBe(true);
  expect(guest.sockets.length).toBeGreaterThan(0);
  expect(await peerConnections(owner)).toBe(0);
  expect(await peerConnections(guest.page)).toBe(0);
});

test('local editing carries on while the relay is down, and the session recovers when it is back', async ({ page: owner, browser }) => {
  const relay = await startRelay();
  relays.push(relay);
  await newCanvas(owner, 'Outage');
  await create(owner, 'Service', { x: 260, y: 220 });
  const link = await startThroughRelay(owner, relay.address);
  const guest = await knockThroughRelay(browser, link, 'Gus');
  await letIn(owner, 'Gus');
  await expect(guest.page.locator('.dc-editor')).toBeVisible({ timeout: 30_000 });

  await relay.stop();
  await expect(guest.page.locator('.dc-status')).toContainText(/Reconnecting to localhost:\d+/, { timeout: 15_000 });
  // Both keep editing their own copy meanwhile.
  await create(guest.page, 'Queue', { x: 520, y: 360 });
  await create(owner, 'Data Store', { x: 260, y: 460 });
  expect(await labels(owner)).toHaveLength(2);

  const back = await startRelay({ port: relay.port });
  relays.push(back);
  // The guest's change made while the relay was gone arrives once it is back; the owner's reaches them.
  await expect.poll(async () => (await labels(owner)).length, { timeout: 60_000 }).toBe(3);
  await expect.poll(async () => (await labels(guest.page)).length, { timeout: 30_000 }).toBe(3);
  await expect(guest.page.locator('.dc-status')).toContainText('end-to-end encrypted');
  expect(guest.sockets.every((url) => url.startsWith(`ws://localhost:${relay.port}/`))).toBe(true);
  expect(await peerConnections(guest.page)).toBe(0);
});

test('a relay that needs a token asks for one only then, and refuses a wrong one in plain words', async ({ page: owner, browser }) => {
  const good = `dcr_e2e0_${randomBytes(32).toString('base64url')}`;
  const relay = await startRelay({ tokens: [good] });
  relays.push(relay);
  await newCanvas(owner, 'Tokens');
  await owner.getByRole('button', { name: 'Share', exact: true }).click();
  await owner.getByRole('menuitem', { name: /^Collaborate/ }).click();
  const dialog = owner.getByRole('dialog', { name: 'Collaborate' });
  await dialog.getByRole('button', { name: 'Use your own relay…' }).click();
  await dialog.getByLabel('Relay address').fill(relay.address);
  await dialog.getByRole('button', { name: 'Connect' }).click();
  await expect(dialog.getByText('This relay needs an access token.')).toBeVisible();
  await dialog.getByLabel('Access token').fill(`dcr_e2e0_${randomBytes(32).toString('base64url')}`);
  await dialog.getByRole('button', { name: 'Connect' }).click();
  await expect(dialog.getByText('The relay didn’t accept the access token.', { exact: false })).toBeVisible();
  await dialog.getByLabel('Access token').fill(good);
  await dialog.getByRole('checkbox', { name: /Remember it until this tab closes/ }).uncheck();
  await dialog.getByRole('button', { name: 'Connect' }).click();
  await expect(dialog.getByRole('radio', { name: /Through localhost/ })).toBeChecked({ timeout: 10_000 });
  // The token never appears on the page.
  expect(await owner.content()).not.toContain(good);

  // Someone joining needs one too, and is asked for it — the owner's token is never in the link.
  await dialog.getByLabel('Your name').fill('Olive');
  await dialog.getByRole('button', { name: 'Start session' }).click();
  const link = await dialog.getByRole('textbox', { name: 'Session link' }).inputValue();
  expect(link).not.toContain(good);
  await owner.keyboard.press('Escape');
  const page = await (await browser.newContext()).newPage();
  await page.goto(link);
  const join = page.getByRole('dialog', { name: 'Join a live session' });
  await join.getByLabel('Your name').fill('Gus');
  await join.getByRole('button', { name: 'Ask to join' }).click();
  await expect(join.getByText('This relay needs an access token.')).toBeVisible({ timeout: 15_000 });
  await join.getByLabel(/^Access token for/).fill(good);
  await join.getByRole('button', { name: 'Ask to join' }).click();
  await expect(join.getByText('Waiting for Olive to let you in', { exact: false })).toBeVisible({ timeout: 15_000 });
});

test('an address nobody answers at says so, without guessing why', async ({ page }) => {
  await newCanvas(page, 'Unreachable');
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Collaborate/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Collaborate' });
  await dialog.getByRole('button', { name: 'Use your own relay…' }).click();
  await dialog.getByLabel('Relay address').fill('http://localhost:9');
  await dialog.getByRole('button', { name: 'Connect' }).click();
  await expect(dialog.getByRole('alert')).toContainText('couldn’t reach the relay at localhost:9', { timeout: 15_000 });
  // And an address that would go unencrypted across a network is refused before anything is tried.
  await dialog.getByLabel('Relay address').fill('http://relay.example.com');
  await dialog.getByRole('button', { name: 'Connect' }).click();
  await expect(dialog.getByRole('alert')).toContainText('needs an encrypted address');
});

test('a relay profile file is shown before it is kept, and kept without being used', async ({ page }) => {
  await newCanvas(page, 'Import');
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k');
  await page.keyboard.type('Collaboration settings');
  await page.keyboard.press('Enter');
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await expect(settings.getByRole('heading', { name: 'Collaboration' })).toBeVisible();
  const file = join(mkdtempSync(join(tmpdir(), 'relay-profile-')), 'engineering.draftrelay');
  writeFileSync(file, JSON.stringify({ format: 'draft-canvas-relay', version: 1, name: 'Engineering', endpoint: 'https://relay.corp.example', auth: 'token' }));
  await settings.locator('input[type=file]').setInputFiles(file);
  const confirm = settings.getByRole('group', { name: 'Import a relay' });
  await expect(confirm).toContainText('wss://relay.corp.example');
  await expect(confirm).toContainText('it will ask for an access token');
  await confirm.getByRole('button', { name: 'Add relay' }).click();
  await expect(settings.locator('.dc-relay-row').filter({ hasText: 'Engineering' })).toBeVisible();
  // Kept, never chosen: sessions still start the way they did.
  await expect(settings.getByRole('radio', { name: 'Peer-to-peer' })).toBeChecked();
  // A file with a credential in it is refused whole.
  writeFileSync(file, JSON.stringify({ format: 'draft-canvas-relay', version: 1, name: 'Bad', endpoint: 'https://relay.corp.example', token: 'dcr_x_y' }));
  await settings.locator('input[type=file]').setInputFiles(file);
  await expect(page.getByText('contains a credential')).toBeVisible();
});
