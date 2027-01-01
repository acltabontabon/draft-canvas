import { expect, test, type Browser, type Page } from '@playwright/test';
import { clickEdge, connect, create, newCanvas, presentButton } from './canvas';

/**
 * A live session between two browsers that share nothing — two contexts, two storages — over a real
 * WebRTC connection. People knock through the session link (the dev relay Playwright starts) and the
 * owner lets them in; the direct invite and reply code are the fallback without the relay.
 *
 * No STUN server on the internet is asked, so the run needs no internet.
 */
// Each engine hides a machine's own addresses from WebRTC by default (mDNS names a CI runner may not
// resolve); these keep plain host candidates, the one concession to two peers on one machine.
test.use({
  launchOptions: [
    async ({ browserName }, use) => {
      if (browserName === 'chromium') return use({ args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] });
      if (browserName === 'firefox') {
        return use({
          firefoxUserPrefs: {
            'media.peerconnection.ice.obfuscate_host_addresses': false,
            'media.peerconnection.ice.loopback': true,
          },
        });
      }
      return use({});
    },
    { scope: 'worker' },
  ],
});

/** The ICE servers `startSession` sets up: one STUN server at a documentation address nothing answers. */
const UNANSWERED_STUN = 'stun:192.0.2.1:3478';

/**
 * Whether this engine, on this machine, can connect two browser contexts the way a session does —
 * separate processes, full gathering, the offer and answer swapped whole. Two peers in one page
 * prove nothing: they share one mDNS registry, so hidden host addresses resolve there and nowhere
 * else. Playwright's WebKit hides them with no switch to turn that off, and a CI runner has no mDNS
 * responder; its WebKit on macOS gathers no candidates at all. Chromium is never asked, so a
 * regression in the app still fails loudly there. What the probe saw goes into the report.
 */
async function peersConnect(browser: Browser, browserName: string): Promise<boolean> {
  if (browserName === 'chromium') return true;
  const probe = async (stun: string | null) => {
    const contexts = await Promise.all([browser.newContext(), browser.newContext()]);
    try {
      const [a, b] = await Promise.all(contexts.map((context) => context.newPage()));
      const setUp = async (page: Page, offer: string | null) =>
        page.evaluate(
          async ({ stun, offer }) => {
            const pc = new RTCPeerConnection({ iceServers: stun ? [{ urls: stun }] : [], bundlePolicy: 'max-bundle' });
            const channel = pc.createDataChannel('probe', { negotiated: true, id: 0 });
            const open = new Promise<boolean>((resolve) => {
              channel.onopen = () => resolve(true);
              setTimeout(() => resolve(false), 8_000);
            });
            (window as unknown as { probe: unknown }).probe = { pc, open };
            const gathered = new Promise<void>((resolve) => {
              pc.onicegatheringstatechange = () => pc.iceGatheringState === 'complete' && resolve();
              setTimeout(resolve, 5_000);
            });
            if (offer) await pc.setRemoteDescription({ type: 'offer', sdp: offer });
            await pc.setLocalDescription(offer ? await pc.createAnswer() : await pc.createOffer());
            await gathered;
            return pc.localDescription!.sdp;
          },
          { stun, offer },
        );
      const offer = await setUp(a, null);
      const answer = await setUp(b, offer);
      const finish = (page: Page, answer: string | null) =>
        page.evaluate(async (answer) => {
          const { pc, open } = (window as unknown as { probe: { pc: RTCPeerConnection; open: Promise<boolean> } }).probe;
          if (answer) await pc.setRemoteDescription({ type: 'answer', sdp: answer });
          const result = await open;
          pc.close();
          return result;
        }, answer);
      const [opened] = await Promise.all([finish(a, answer), finish(b, null)]);
      return { opened, offered: candidates(offer), answered: candidates(answer) };
    } catch (error) {
      return { opened: false, error: String(error).slice(0, 200) };
    } finally {
      await Promise.all(contexts.map((context) => context.close()));
    }
  };
  // Each candidate by kind (`udp v4 host`, `udp mdns host`, …), never its address: the log is public.
  const candidates = (sdp: string) =>
    (sdp.match(/^a=candidate:.*$/gm) ?? []).map((line) => {
      const [, , transport, , address, , , type] = line.split(' ');
      const kind = address.endsWith('.local') ? 'mdns' : address.startsWith('127.') || address === '::1' ? 'loopback' : address.includes(':') ? 'v6' : 'v4';
      return `${transport.toLowerCase()} ${kind} ${type}`;
    });
  const withStun = await probe(UNANSWERED_STUN);
  const withoutStun = withStun.opened ? null : await probe(null);
  test.info().annotations.push({
    type: 'webrtc-probe',
    description: JSON.stringify({ browserName, withStun, withoutStun }),
  });
  console.warn(`[webrtc-probe] ${browserName}: ${JSON.stringify({ withStun, withoutStun })}`);
  return withStun.opened;
}

async function startSession(owner: Page): Promise<string> {
  await owner.getByRole('button', { name: 'Share', exact: true }).click();
  await owner.getByRole('menuitem', { name: /^Collaborate/ }).click();
  const dialog = owner.getByRole('dialog', { name: 'Collaborate' });
  await dialog.getByLabel('Your name').fill('Olive');
  // A session link goes through the relay, so the owner picks "Anyone with the link" — with a STUN server
  // at a documentation address (TEST-NET-1) that nothing answers, so the run asks nothing of the
  // internet. (A loopback address doesn't do: Chromium then fails to pair the host candidates.)
  await dialog.getByText('Anyone with the link').click();
  // The STUN server is set behind the privacy seal, with the rest of what leaves the browser.
  await dialog.getByRole('button', { name: 'How your diagram stays private' }).click();
  await dialog.getByText('Use your own STUN server').click();
  await dialog.getByLabel('Server').fill(UNANSWERED_STUN);
  await dialog.getByRole('button', { name: 'Start session' }).click();
  const link = dialog.getByRole('textbox', { name: 'Session link' });
  await expect(link).toHaveValue(/#join=2\./, { timeout: 15_000 });
  // Behind the seal, said plainly: the relay never sees the diagram.
  await dialog.getByRole('button', { name: 'How your diagram stays private' }).click();
  await expect(dialog.getByRole('note')).toContainText('Your diagram never passes through the relay');
  await dialog.getByRole('button', { name: 'How your diagram stays private' }).click();
  await expect(dialog.getByRole('note')).toHaveCount(0);
  return link.inputValue();
}

/** Opens the session link in a browser of its own and asks to join; resolves once they are waiting. */
async function knock(browser: Browser, link: string, name: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.goto(link);
  const dialog = page.getByRole('dialog', { name: 'Join a live session' });
  await expect(dialog).toBeVisible();
  // The link leaves the address as soon as it is read: not bookmarked, not synced into history.
  await expect.poll(() => page.url()).not.toContain('join=');
  await dialog.getByLabel('Your name').fill(name);
  await dialog.getByRole('button', { name: 'Ask to join' }).click();
  await expect(dialog.getByText('Waiting for Olive to let you in', { exact: false })).toBeVisible({ timeout: 15_000 });
  return page;
}

async function letIn(owner: Page, name: string, role: 'Can edit' | 'Can view' = 'Can edit') {
  const card = owner.getByRole('group', { name: `${name} is asking to join` });
  await expect(card).toBeVisible({ timeout: 10_000 });
  if (role === 'Can view') await card.getByLabel(`What ${name} can do`).selectOption('viewer');
  await card.getByRole('button', { name: 'Let in' }).click();
}

async function openInvite(owner: Page): Promise<string> {
  const dialog = owner.getByRole('dialog', { name: 'Collaborate' });
  await dialog.getByText('Invite one person directly').click();
  await dialog.getByRole('button', { name: 'Create invite link' }).click();
  const link = dialog.getByLabel('Send this link to one person');
  await expect(link).toHaveValue(/#join=1\./, { timeout: 15_000 });
  return link.inputValue();
}

async function join(browser: Browser, link: string, name: string): Promise<{ page: Page; reply: string }> {
  const page = await (await browser.newContext()).newPage();
  await page.goto(link);
  const dialog = page.getByRole('dialog', { name: 'Join a live session' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Your name').fill(name);
  await dialog.getByRole('button', { name: 'Join' }).click();
  const code = dialog.getByLabel('Send this reply code back to the person who invited you');
  await expect(code).toHaveValue(/^1\./, { timeout: 15_000 });
  return { page, reply: await code.inputValue() };
}

async function paste(owner: Page, reply: string) {
  const dialog = owner.getByRole('dialog', { name: 'Collaborate' });
  await dialog.getByLabel('Paste their reply code').fill(reply);
  await dialog.getByRole('button', { name: 'Connect' }).click();
}

const labels = (page: Page) => page.locator('.react-flow__node').allInnerTexts();

test('two browsers edit one canvas live, and the owner stays in charge', async ({ page: owner, browser, browserName }) => {
  await newCanvas(owner, 'Payments');
  test.skip(!(await peersConnect(browser, browserName)), 'This engine can’t connect two browser contexts on this machine');
  await create(owner, 'Service', { x: 260, y: 220 });

  const link = await startSession(owner);
  await owner.keyboard.press('Escape');
  const guest = { page: await knock(browser, link, 'Gus') };
  // The knock arrives in the people column on the owner's canvas, with Gus's own name on it.
  await letIn(owner, 'Gus');

  // The collaborator's copy opens with the owner's canvas on it.
  await expect(guest.page.locator('.dc-editor')).toBeVisible({ timeout: 30_000 });
  await expect(guest.page.getByLabel('Diagram title')).toHaveValue('Payments');
  await expect.poll(() => labels(guest.page)).toEqual(await labels(owner));
  await expect(owner.getByRole('complementary', { name: 'People in this session' }).getByRole('button', { name: /^Gus:/ })).toBeVisible();
  // Let in, they leave the door: nobody is left waiting.
  await expect(owner.getByRole('region', { name: 'Waiting to join' })).toHaveCount(0);

  // Each sees where the other is pointing, with their name.
  const guestPane = (await guest.page.locator('.react-flow__pane').boundingBox())!;
  await guest.page.mouse.move(guestPane.x + 420, guestPane.y + 300);
  await guest.page.mouse.move(guestPane.x + 440, guestPane.y + 310);
  await expect(owner.locator('.dc-presence-cursor').filter({ hasText: 'Gus' })).toBeVisible({ timeout: 10_000 });

  // An edit on either side shows up on the other.
  await create(guest.page, 'Queue', { x: 520, y: 360 });
  await expect.poll(async () => (await labels(owner)).length, { timeout: 10_000 }).toBe(2);
  await create(owner, 'Data Store', { x: 260, y: 460 });
  await expect.poll(async () => (await labels(guest.page)).length, { timeout: 10_000 }).toBe(3);

  // The owner presents; the collaborator is offered to follow, and their view goes along.
  await presentButton(owner).click();
  const prompt = guest.page.locator('.dc-follow');
  await expect(prompt).toContainText('Olive is presenting', { timeout: 10_000 });
  await prompt.getByRole('button', { name: 'Follow' }).click();
  await expect(prompt).toContainText('Following Olive');
  await owner.keyboard.press('Escape');
  await expect(prompt).toBeHidden({ timeout: 10_000 });

  // The owner makes the collaborator view-only: their canvas says so and takes no edits.
  await owner.getByRole('button', { name: /^Live session, 2 people/ }).click();
  const dialog = owner.getByRole('dialog', { name: 'Collaborate' });
  await dialog.getByLabel('What Gus can do').selectOption('viewer');
  await expect(guest.page.getByRole('status').filter({ hasText: 'view only' })).toBeVisible();

  // Undo on the owner's side takes back only the owner's own edit.
  await owner.keyboard.press('Escape');
  await owner.locator('.react-flow__pane').click({ position: { x: 40, y: 40 } });
  await owner.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
  await expect.poll(async () => (await labels(guest.page)).length, { timeout: 10_000 }).toBe(2);

  // Taking back Gus's changes removes the Queue he added — on both sides — and nothing of the owner's.
  await owner.getByRole('button', { name: /^Live session/ }).click();
  await dialog.getByRole('button', { name: 'Undo changes' }).click();
  await expect.poll(async () => (await labels(guest.page)).length, { timeout: 10_000 }).toBe(1);
  await expect.poll(async () => (await labels(owner)).length).toBe(1);

  // Removing them ends their session, and their screen says why.
  await dialog.getByRole('button', { name: 'Remove Gus from the session' }).click();
  const removed = guest.page.getByRole('dialog', { name: 'Olive removed you from the session' });
  await expect(removed).toBeVisible();
  // Taken out by the owner, they get no copy of the owner's canvas to carry off: only the way home.
  await expect(removed.getByRole('button', { name: 'Back to home' })).toBeFocused();
  await expect(removed.getByRole('button', { name: /copy/ })).toHaveCount(0);
  await expect(guest.page.locator('.dc-editor')).toHaveAttribute('data-session-ended', 'true');
  await expect(guest.page.locator('.dc-editor-body')).toHaveAttribute('inert', '');
  await expect(guest.page.locator('.dc-read-only-banner')).toHaveCount(0);
  await guest.page.context().close();
});

test('a shape the owner locks stays put for a collaborator, who can still edit it and unlock it', async ({ page: owner, browser, browserName }) => {
  await newCanvas(owner, 'Locked together');
  test.skip(!(await peersConnect(browser, browserName)), 'This engine can’t connect two browser contexts on this machine');
  await create(owner, 'Service', { x: 320, y: 260 });

  const link = await startSession(owner);
  await owner.keyboard.press('Escape');
  const guest = await knock(browser, link, 'Gus');
  await letIn(owner, 'Gus');
  await expect(guest.locator('.dc-editor')).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => labels(guest)).toEqual(await labels(owner));

  /** The one shape as each copy of the diagram has it. */
  const shape = (page: Page) =>
    page.evaluate(async () => {
      const { useEditorStore } = await import('/src/store/editorStore.ts');
      const [node] = useEditorStore.getState().document.nodes as { x: number; y: number; width: number; height: number; held?: boolean; text?: string }[];
      return { x: node!.x, y: node!.y, width: node!.width, height: node!.height, held: node!.held === true, text: node!.text ?? '' };
    });
  const pull = async (page: Page, dx: number, dy: number) => {
    const box = (await page.locator('.dc-node').first().boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + dx, box.y + box.height / 2 + dy, { steps: 10 });
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await page.mouse.up();
  };

  // The owner locks it; the lock reaches the collaborator like any other field.
  await owner.locator('.dc-node').first().click({ button: 'right' });
  await owner.getByRole('menuitem', { name: 'Lock position' }).click();
  const locked = await shape(owner);
  expect(locked.held).toBe(true);
  await expect.poll(async () => (await shape(guest)).held, { timeout: 10_000 }).toBe(true);

  // The collaborator's drag moves nothing, on either canvas, and says why.
  await pull(guest, 180, 120);
  await expect(guest.getByText('Position locked.')).toBeVisible();
  expect(await shape(guest)).toEqual(locked);
  expect(await shape(owner)).toEqual(locked);

  // What it says is still theirs to change, and the box does not grow for it.
  await guest.locator('.dc-node').first().dblclick();
  const name = guest.locator('.dc-node-editor');
  await name.fill('Payments, renamed by a collaborator at some length');
  await name.blur();
  await expect.poll(async () => (await shape(owner)).text, { timeout: 10_000 }).toContain('renamed by a collaborator');
  expect(await shape(owner)).toMatchObject({ x: locked.x, y: locked.y, width: locked.width, height: locked.height, held: true });

  // Anyone who can edit can unlock it, in one action; then it moves, and the owner sees it move.
  await guest.locator('.dc-node').first().click({ button: 'right' });
  await guest.getByRole('menuitem', { name: 'Unlock position' }).click();
  await expect.poll(async () => (await shape(owner)).held, { timeout: 10_000 }).toBe(false);
  await pull(guest, 180, 120);
  await expect.poll(async () => (await shape(owner)).x, { timeout: 10_000 }).toBeGreaterThan(locked.x + 100);
  expect(await shape(guest)).toEqual(await shape(owner));
  await guest.context().close();
});

test('a collaborator who follows a walkthrough sees the presenter’s own step, lit on their canvas', async ({ page: owner, browser, browserName }) => {
  await newCanvas(owner, 'Orders');
  test.skip(!(await peersConnect(browser, browserName)), 'This engine can’t connect two browser contexts on this machine');
  await create(owner, 'Service', { x: 260, y: 240 });
  await create(owner, 'Service', { x: 620, y: 240 });
  // A third shape the flow never touches: what the presenter's focus takes out of the picture.
  await create(owner, 'Service', { x: 440, y: 470 });
  await connect(owner, 0, 1);
  // One connector, one flow: the chip starts a flow with it and Enter keeps the default name.
  await clickEdge(owner);
  await owner.locator('.dc-edge-inspector').getByRole('button', { name: /^Details/ }).click();
  await owner.locator('.dc-edge-inspector [data-flow-state]').click();
  await owner.locator('.dc-flow-title-input').press('Enter');
  // Naming a flow opens the Flows panel, which sits where the knock card will.
  await owner.locator('.dc-flow-panel').getByRole('button', { name: 'Close' }).click();

  const link = await startSession(owner);
  await owner.keyboard.press('Escape');
  const guest = await knock(browser, link, 'Gus');
  await letIn(owner, 'Gus', 'Can view');
  await expect(guest.locator('.dc-edge-line')).toHaveCount(1, { timeout: 30_000 });
  // Let in to watch: the confirmation says so, and promises no shared edits.
  await expect(guest.getByText('Joined. You can view this diagram.')).toBeVisible();
  await expect(guest.getByText('Edits you make are shared live')).toHaveCount(0);

  await presentButton(owner).click();
  const prompt = guest.locator('.dc-follow');
  await expect(prompt).toContainText('Untitled flow · opening', { timeout: 10_000 });
  await prompt.getByRole('button', { name: 'Follow' }).click();
  await expect(guest.locator('.dc-edge[data-active="true"]')).toHaveCount(0);

  // The owner's first step is the follower's first step, and its connector is the one lit.
  await owner.keyboard.press('ArrowRight');
  await expect(owner.locator('.dc-edge[data-active="true"]')).toHaveCount(1);
  await expect(prompt).toContainText('Untitled flow · step 1', { timeout: 10_000 });
  await expect(guest.locator('.dc-edge[data-active="true"]')).toHaveCount(1);
  // The step's caption comes along; the walkthrough's controls stay the presenter's.
  await expect(guest.getByRole('region', { name: 'Step details' })).toContainText('Step 1 of 1');
  await expect(guest.getByRole('region', { name: 'Flow playback' })).toHaveCount(0);

  // The presenter's choice of focus comes along too. Isolation: the shape the flow never touches
  // leaves the follower's picture, kept in its place and out of reach; nothing of theirs moves.
  const unseen = guest.locator('.dc-node[data-buildup="unseen"]');
  const places = () => guest.locator('.react-flow__node').evaluateAll((nodes) => nodes.map((node) => (node as HTMLElement).style.transform));
  const before = await places();
  await expect(unseen).toHaveCount(0);
  await owner.keyboard.press('m');
  await expect(owner.getByRole('button', { name: 'Focus: Isolation' })).toBeVisible();
  await expect(unseen).toHaveCount(1, { timeout: 10_000 });
  await expect(unseen).toHaveCSS('visibility', 'hidden');
  expect(await places()).toEqual(before);
  // The follower is shown it and is not handed the choice.
  await expect(guest.getByRole('button', { name: /^Focus:/ })).toHaveCount(0);
  // Unfold keeps what no step names as the story's setting, so the shape is back; and it stays
  // when the presenter returns to Spotlight.
  await owner.keyboard.press('m');
  await expect(owner.getByRole('button', { name: 'Focus: Unfold' })).toBeVisible();
  await expect(unseen).toHaveCount(0, { timeout: 10_000 });
  await owner.keyboard.press('m');
  await expect(owner.getByRole('button', { name: 'Focus: Spotlight' })).toBeVisible();
  await expect(unseen).toHaveCount(0);
  await owner.keyboard.press('m');
  await expect(unseen).toHaveCount(1, { timeout: 10_000 });
  await owner.keyboard.press('m');
  await owner.keyboard.press('m');
  await expect(owner.getByRole('button', { name: 'Focus: Spotlight' })).toBeVisible();
  await expect(unseen).toHaveCount(0, { timeout: 10_000 });

  await owner.keyboard.press('ArrowRight');
  await expect(prompt).toContainText('Untitled flow · end', { timeout: 10_000 });
  await expect(guest.locator('.dc-edge[data-active="true"]')).toHaveCount(0);

  // Letting go puts the canvas back as it was; so does the presentation ending.
  await owner.keyboard.press('ArrowLeft');
  await expect(guest.locator('.dc-edge[data-active="true"]')).toHaveCount(1, { timeout: 10_000 });
  await prompt.getByRole('button', { name: 'Stop following' }).click();
  await expect(guest.locator('.dc-edge[data-active="true"]')).toHaveCount(0);
  await prompt.getByRole('button', { name: 'Follow' }).click();
  await expect(guest.locator('.dc-edge[data-active="true"]')).toHaveCount(1);
  await owner.keyboard.press('Escape');
  await expect(prompt).toBeHidden({ timeout: 10_000 });
  await expect(guest.locator('.dc-edge[data-active="true"]')).toHaveCount(0);
});

test('when the owner ends the session, the collaborator’s canvas closes behind a card, and a copy can be kept', async ({ page: owner, browser, browserName }) => {
  await newCanvas(owner, 'Payments');
  test.skip(!(await peersConnect(browser, browserName)), 'This engine can’t connect two browser contexts on this machine');
  await create(owner, 'Service', { x: 260, y: 220 });

  const link = await startSession(owner);
  await owner.keyboard.press('Escape');
  const guest = { page: await knock(browser, link, 'Gus') };
  await letIn(owner, 'Gus');
  await expect(guest.page.locator('.dc-editor')).toBeVisible({ timeout: 30_000 });

  await expect.poll(async () => (await labels(guest.page)).length).toBe(1);
  await owner.getByRole('button', { name: /^Live session/ }).click();
  const dialog = owner.getByRole('dialog', { name: 'Collaborate' });
  await dialog.getByRole('button', { name: 'End session' }).click();

  const sessionEnd = guest.page.getByRole('dialog', { name: 'Olive ended the session' });
  await expect(sessionEnd).toBeVisible({ timeout: 15_000 });
  await expect(guest.page.locator('.dc-editor-body')).toHaveAttribute('inert', '');
  // Nothing behind the card takes a key: select-all and Delete leave the canvas as it was.
  await guest.page.keyboard.press(process.platform === 'darwin' ? 'Meta+a' : 'Control+a');
  await guest.page.keyboard.press('Delete');
  await expect.poll(async () => (await labels(guest.page)).length).toBe(1);
  await expect(guest.page.locator('.react-flow__node.selected')).toHaveCount(0);

  await sessionEnd.getByRole('button', { name: 'Keep a copy' }).click();
  await expect(guest.page.locator('.dc-session-end')).toHaveCount(0);
  await expect(guest.page.locator('.dc-editor')).not.toHaveAttribute('data-session-ended');
  await expect(guest.page.getByLabel('Diagram title')).toHaveValue('Payments');
  await guest.page.context().close();
});

test('someone the owner turns away is told so, and never gets in', async ({ page: owner, browser }) => {
  await newCanvas(owner, 'Doorstep');
  const link = await startSession(owner);
  await owner.keyboard.press('Escape');
  const stranger = await knock(browser, link, 'Stranger');
  await owner.getByRole('group', { name: 'Stranger is asking to join' }).getByRole('button', { name: 'Deny' }).click();
  await expect(stranger.getByText('The owner didn’t let you in.')).toBeVisible({ timeout: 10_000 });
  await expect(stranger.locator('.dc-editor')).toHaveCount(0);
  await stranger.context().close();
});

test('without the relay, a direct invite and reply code still work — and a wrong code is refused', async ({ page: owner, browser, browserName }) => {
  await newCanvas(owner, 'Mixups');
  test.skip(!(await peersConnect(browser, browserName)), 'This engine can’t connect two browser contexts on this machine');
  await startSession(owner);
  const first = await openInvite(owner);
  const other = await join(browser, first, 'Early');
  // A new invite replaces the first; the first's reply now answers nothing.
  const dialog = owner.getByRole('dialog', { name: 'Collaborate' });
  await dialog.getByRole('button', { name: 'Cancel invite' }).click();
  await dialog.getByRole('button', { name: 'Create invite link' }).click();
  const link = dialog.getByLabel('Send this link to one person');
  await expect(link).toHaveValue(/#join=1\./, { timeout: 15_000 });
  await paste(owner, other.reply);
  await expect(dialog.getByRole('alert')).toBeVisible();

  const right = await join(browser, await link.inputValue(), 'Right');
  await dialog.getByLabel('Paste their reply code').fill(right.reply);
  await dialog.getByRole('button', { name: 'Connect' }).click();
  await expect(right.page.locator('.dc-editor')).toBeVisible({ timeout: 30_000 });
  await other.page.context().close();
  await right.page.context().close();
});

test('Start session stays in view in a short window, with a relay’s address being typed', async ({ page: owner }) => {
  // The smallest window the editor is drawn in comfortably on a laptop: the dialog scrolls there once
  // the relay's field is open, and Start session was scrolled out of it with nothing to say so.
  await owner.setViewportSize({ width: 1280, height: 720 });
  await newCanvas(owner, 'Short window');
  await owner.getByRole('button', { name: 'Share', exact: true }).click();
  await owner.getByRole('menuitem', { name: /^Collaborate/ }).click();
  const dialog = owner.getByRole('dialog', { name: 'Collaborate' });
  const start = dialog.getByRole('button', { name: 'Start session' });
  const inside = async (what: ReturnType<Page['locator']>, name: string) => {
    const frame = (await dialog.boundingBox())!;
    const box = (await what.boundingBox())!;
    expect(box.y, `${name}: top`).toBeGreaterThanOrEqual(frame.y);
    expect(box.y + box.height, `${name}: bottom`).toBeLessThanOrEqual(frame.y + frame.height);
  };
  await inside(start, 'Start session');

  await dialog.getByRole('button', { name: 'Use your own relay…' }).click();
  const relay = dialog.getByRole('group', { name: 'Use your own relay' });
  await relay.getByRole('textbox').first().fill('http://localhost:8787');
  // A relay on this device: said as what it is, the connection to it and not what a session carries.
  await expect(relay).toContainText('The connection to it has no TLS, so use it only for testing.');
  await inside(start, 'Start session, with the relay’s address open');
  // And the field's own button came up clear of it, not under it.
  const connect = (await relay.getByRole('button', { name: 'Connect' }).boundingBox())!;
  expect(connect.y + connect.height).toBeLessThanOrEqual((await start.boundingBox())!.y);
});
