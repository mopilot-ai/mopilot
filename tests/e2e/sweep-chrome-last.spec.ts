// Bug bash, area chrome: the last controls of the Chrome extension nobody had pressed, in a real Chrome: Use this one and Update extension, More models, long cards, a blocked page's Retry, Show image, and the toolbar button and Ask MoPilot.
// e2e-runner: nightly
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Locator, Page } from '@playwright/test';
import { test, expect, pairWithAllow } from './fixtures/chromePairing';
import { scratchChromeProfile } from './fixtures/chromeProfile';
import { startChrome, type ExtensionChrome } from './fixtures/extensionChrome';
import { completePanelFirstRun } from './fixtures/nativePanelWelcome';
import { ExtensionPeer, pairingCode } from '../../electron/capabilities/browser/chromeExtensionTransport.cjs';
import { acceptWebSocket } from '../../electron/capabilities/browser/wsServer.cjs';
import { NO_UPDATE } from '../../electron/chrome-extension/src/updates.mjs';

const FRAME_EXTENSION = path.join(__dirname, 'fixtures', 'frame-extension-stays');
let server: http.Server;
let site = '';
/** How often the page another extension keeps its frame in was asked for. */
let staysLoads = 0;
test.beforeAll(async () => {
  server = http.createServer((req, res) => {
    if (req.url?.startsWith('/stays')) staysLoads++;
    res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>Expense form</title><h1>Expenses</h1>');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  site = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
test.afterAll(() => {
  server.closeAllConnections();
  server.close();
});
test.describe.configure({ timeout: 420_000 });

/** The side panel of a tab on `url`, set up, 360 px wide. */
async function openPanel(chrome: ExtensionChrome, options: Page, url: string) {
  const front = await chrome.context.newPage();
  await front.goto(url);
  const side = await chrome.sidePanel(options, front);
  await completePanelFirstRun(side);
  const panel = await side.panel();
  await panel.setViewportSize({ width: 360, height: 700 });
  await expect(panel.locator('#composer')).toBeVisible({ timeout: 30_000 });
  return { front, panel };
}

async function send(panel: Page, text: string) {
  await panel.getByRole('textbox', { name: 'Message' }).fill(text);
  await panel.getByRole('button', { name: 'Send' }).click();
}

/** A MoPilot of another protocol version on a port of its own, until `current` makes it the extension's own version. */
async function otherMoPilot() {
  const secret = randomBytes(32).toString('base64url');
  let newer = true;
  const http1 = http.createServer();
  const sockets: { destroy(): void }[] = [];
  http1.on('upgrade', (req, socket, head) => {
    sockets.push(socket);
    const ws = acceptWebSocket(req, socket as never, head);
    if (!ws) return;
    if (newer) ws.send(JSON.stringify({ type: 'hello', protocol: 2, nonce: randomBytes(16).toString('hex') }));
    else
      new ExtensionPeer(
        ws,
        secret,
        10_000,
        () => null,
        () => false,
      );
  });
  await new Promise<void>((r) => http1.listen(0, '127.0.0.1', r));
  return {
    code: pairingCode({ port: (http1.address() as AddressInfo).port, secret }),
    current: () => void (newer = false),
    close: () => {
      for (const s of sockets) s.destroy();
      http1.close();
    },
  };
}

test.describe('Settings page', () => {
  test.use({ harnesses: 'codex' });

  test('Use this one takes the connection back; Update extension says Updating, then what came of it', async ({
    page: app,
    launchChrome,
  }) => {
    const first = await launchChrome();
    const page = await pairWithAllow(app, first);
    const { pairing } = await page.evaluate(() => (globalThis as any).chrome.storage.local.get('pairing'));
    const profile = scratchChromeProfile();
    profile.create();
    // without developer mode Chrome leaves an unpacked extension disabled after it reloads itself
    fs.mkdirSync(path.join(profile.dir, 'Default'));
    fs.writeFileSync(path.join(profile.dir, 'Default', 'Preferences'), JSON.stringify({ extensions: { ui: { developer_mode: true } } }));
    const second = await startChrome(profile.dir);
    const other = await otherMoPilot();
    try {
      const pairByHand = async (p: Page, code: string) => {
        await p.locator('#advanced summary').click();
        await p.locator('#code').fill(code);
        await p.getByRole('button', { name: 'Pair', exact: true }).click();
      };
      let theirs = await second.open('options.html');
      await expect(theirs.locator('#line')).toHaveText(/^(?!Connecting…$)./, { timeout: 30_000 });
      await pairByHand(theirs, pairing);
      await expect(theirs.locator('#line')).toHaveText('Connected to MoPilot', { timeout: 60_000 });
      await page.bringToFront();
      await expect(page.locator('#line')).toHaveText('MoPilot is using another Chrome profile.', { timeout: 30_000 });
      await page.getByRole('button', { name: 'Use this one', exact: true }).click();
      await expect(page.locator('#line')).toHaveText('Connected to MoPilot', { timeout: 30_000 });
      await expect(page.getByRole('button', { name: 'Use this one', exact: true })).toBeHidden();
      await theirs.bringToFront();
      await expect(theirs.locator('#line')).toHaveText('MoPilot is using another Chrome profile.', { timeout: 30_000 });

      // the second profile meets a newer MoPilot
      await theirs.reload();
      await pairByHand(theirs, other.code);
      const line = theirs.locator('#line');
      const update = theirs.getByRole('button', { name: 'Update extension', exact: true });
      await expect(line).toHaveText('Extension update required.', { timeout: 30_000 });
      // Chrome's own answer for an unpacked extension: there is nothing to install
      await update.click();
      await expect(line).toHaveText(NO_UPDATE, { timeout: 30_000 });
      await expect(update).toBeVisible();
      const chromeFindsOne = () =>
        second.inWorker(
          `(chrome.runtime.requestUpdateCheck = async () => ({ status: 'update_available', version: '9.9.9' }), chrome.runtime.requestUpdateCheck().then((a) => a.status))`,
        );
      expect(await chromeFindsOne()).toBe('update_available');
      await theirs.reload();
      await expect(line).toHaveText('Extension update required.', { timeout: 30_000 });
      await update.click();
      await expect(line).toHaveText('Updating…', { timeout: 15_000 });
      await expect(update).toBeHidden();
      // it never arrives: after DOWNLOAD_MS (2 minutes) the button is back
      await expect(line).toHaveText('Extension update required.', { timeout: 180_000 });
      await expect(update).toBeVisible();
      await update.click();
      await expect(line).toHaveText('Updating…', { timeout: 15_000 });
      // it arrives: the extension starts again, and the version it now is speaks MoPilot's protocol
      other.current();
      const gone = theirs.waitForEvent('close', { timeout: 30_000 });
      await second.inWorker(`(setTimeout(() => chrome.runtime.onUpdateAvailable.dispatch({ version: '9.9.9' }), 100), true)`);
      await gone;
      await expect(async () => {
        theirs = await second.open('options.html');
        await expect(theirs.locator('#line')).toHaveText('Connected to MoPilot', { timeout: 20_000 });
      }).toPass({ timeout: 90_000 });
    } finally {
      other.close();
      await second.close();
      profile.remove();
    }
  });
});

const older = test.extend({ env: async ({ profile }, use) => use({ ...profile.env, FAKE_CLAUDE_OLDER: '1' }) });

test.describe('Side panel composer', () => {
  older.use({ harnesses: 'claude' });

  older('More models shows the older models, one is picked, and the turn runs on it', async ({ page: app, harness, launchChrome }) => {
    const chrome = await launchChrome();
    const options = await pairWithAllow(app, chrome);
    const { panel } = await openPanel(chrome, options, site);
    const model = panel.locator('#model');
    await expect(model).toContainText('Fake Opus', { timeout: 30_000 });
    const list = async () => {
      await model.click();
      await panel.getByRole('button', { name: 'Select harness and model' }).click();
    };
    await list();
    const menu = panel.locator('#model-menu');
    const oldOne = menu.getByRole('button', { name: /4\.1/ }).or(menu.getByRole('menuitemradio', { name: /4\.1/ }));
    await expect(oldOne).toHaveCount(0);
    await menu.getByText('More models', { exact: true }).click();
    await expect(oldOne).toBeInViewport();
    await menu.getByText('Fewer models', { exact: true }).click();
    await expect(oldOne).toHaveCount(0);
    await menu.getByText('More models', { exact: true }).click();
    await oldOne.click();
    await expect(menu).toBeHidden();
    await expect(model).toContainText('4.1', { timeout: 15_000 });
    await send(panel, 'on the older model');
    await expect(panel.locator('#rows .reply').last()).toContainText('on the older model', { timeout: 60_000 });
    await expect.poll(() => (harness.claudeLog() as any[]).filter((e) => e.kind === 'turn').at(-1)?.model).toBe('claude-opus-4-1');
  });
});

/** The card's buttons, links and fields are inside the panel, and nothing in the card scrolls sideways. */
async function insidePanel(card: Locator) {
  await expect
    .poll(() =>
      card.evaluate((el) => {
        const wide = innerWidth;
        const out = [...el.querySelectorAll<HTMLElement>('button, a, input, label')]
          .map((n) => [n, n.getBoundingClientRect()] as const)
          .filter(([, r]) => r.width && (r.left < 0 || r.right > wide))
          .map(([n, r]) => `${n.tagName} ${n.textContent?.slice(0, 20)} ${Math.round(r.left)}..${Math.round(r.right)}`);
        for (const n of [el, ...el.querySelectorAll<HTMLElement>('*'), document.documentElement])
          if (n.scrollWidth > n.clientWidth + 1 && n.clientWidth) out.push(`scrolls sideways: ${n.tagName}.${n.className}`);
        return [wide, ...out];
      }),
    )
    .toEqual([360]);
}

test.describe('Side panel chat', () => {
  test.use({ harnesses: 'claude' });

  test('Show image, cards with very long words, and Retry on a page another extension keeps blocking', async ({
    page: app,
    launchChrome,
  }, info) => {
    fs.mkdirSync(info.outputDir, { recursive: true });
    const [key, cert] = ['img.key', 'img.crt'].map((f) => info.outputPath(f));
    const made = ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=127.0.0.1'];
    execFileSync('openssl', [...made, '-keyout', key, '-out', cert], { stdio: 'ignore' });
    let asked = 0;
    const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpkIQAAAABJRU5ErkJggg==';
    const images = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, (_req, res) => {
      asked++;
      res.writeHead(200, { 'content-type': 'image/png' }).end(Buffer.from(PNG, 'base64'));
    });
    await new Promise<void>((r) => images.listen(0, '127.0.0.1', r));
    try {
      const chrome = await launchChrome();
      await chrome.loadExtension(FRAME_EXTENSION);
      const options = await pairWithAllow(app, chrome);
      const { front, panel } = await openPanel(chrome, options, site);
      const cdp = await chrome.context.newCDPSession(panel);
      await cdp.send('Security.setIgnoreCertificateErrors', { ignore: true });
      const reply = panel.locator('#rows .reply').last();
      const stop = panel.locator('#stop');

      await send(panel, `![A chart](https://127.0.0.1:${(images.address() as AddressInfo).port}/chart.png)`);
      const show = reply.getByRole('button', { name: 'Show image: A chart' });
      await expect(show).toBeVisible({ timeout: 60_000 });
      await expect(stop).toBeHidden();
      expect(asked).toBe(0);
      await show.click();
      await expect
        .poll(() => reply.getByRole('img', { name: 'A chart' }).evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth))
        .toBe(1);
      await expect(show).toHaveCount(0);
      expect(asked).toBe(1);

      await send(panel, 'LONGLINK LONGPATH LONGOPTION');
      const card = panel.locator('#cards .card');
      await expect(card).toContainText('Sign in to go on', { timeout: 60_000 });
      await insidePanel(card);
      await expect(card.getByRole('link')).toBeVisible();
      await card.getByRole('button', { name: 'Done' }).click();
      await expect(card).toContainText('cat /a-very-long', { timeout: 30_000 });
      await insidePanel(card);
      await card.locator('button[data-choice="once"]').click();
      await expect(card).toContainText('Which of /a-very-long', { timeout: 30_000 });
      await insidePanel(card);
      await card.getByRole('radio').first().check();
      await card.getByRole('button', { name: 'Send' }).click();
      await expect(card).toHaveCount(0, { timeout: 30_000 });
      await expect(reply).toContainText('[link: accept] [path: allow] [option: true]', { timeout: 30_000 });
      await expect(stop).toBeHidden();

      const nav = (to: string) => `CUCALL mcp__mopilot_chrome__navigate ${JSON.stringify({ url: `${site}${to}` })}`;
      await front.goto(`${site}stays`);
      await send(panel, `${nav('stays?one')}\n${nav('stays?two')}`);
      const notice = panel.locator('#notice');
      const retry = notice.getByRole('button', { name: 'Retry' });
      await expect(notice).toContainText('Another extension is blocking this page', { timeout: 90_000 });
      await expect(stop).toBeHidden({ timeout: 90_000 });
      await expect(retry).toBeVisible();
      await front.evaluate(() => ((globalThis as any).__before = true));
      const loads = staysLoads;
      await retry.click();
      await expect.poll(() => staysLoads, { timeout: 30_000 }).toBeGreaterThan(loads);
      await expect.poll(() => front.evaluate(() => (globalThis as any).__before ?? false)).toBe(false);
      await expect(notice).toBeHidden({ timeout: 15_000 });
      // the other extension's frame is back, and the next step says so again
      await expect.poll(() => front.frames().filter((f) => f.url().endsWith('/frame.html')).length).toBe(1);
      await send(panel, nav('stays?three'));
      await expect(notice).toContainText('Another extension is blocking this page', { timeout: 90_000 });
      await expect(reply).toContainText('Another Chrome extension has a frame in this page', { timeout: 30_000 });
    } finally {
      images.closeAllConnections();
      images.close();
    }
  });
});

test.describe("Chrome's own menus", () => {
  test.use({ harnesses: 'claude' });

  test("the toolbar button opens the tab's panel; Ask MoPilot puts the selected text in its box", async ({ page: app, launchChrome }) => {
    const chrome = await launchChrome();
    const options = await pairWithAllow(app, chrome);
    const tabIdOf = (url: string) =>
      options.evaluate(async (u) => (await (globalThis as any).chrome.tabs.query({})).find((t: any) => t.url === u).id as number, url);
    const first = await chrome.context.newPage();
    await first.goto(`${site}toolbar`);
    await chrome.pressToolbar(`${site}toolbar`);
    const panel = await chrome.openedPanel(await tabIdOf(`${site}toolbar`));
    await completePanelFirstRun(panel);

    const second = await chrome.context.newPage();
    await second.goto(`${site}menu`);
    // the menu is drawn by Chrome: what its click calls is the extension's own onClicked, run here inside a toolbar
    // press, which is the only way to give it the user's gesture a menu click has (a side panel opens on nothing else)
    expect(await chrome.inWorker(`chrome.contextMenus.update('mopilot-ask', {}).then(() => 'there')`)).toBe('there');
    await chrome.inWorker(`(chrome.action.onClicked.addListener(function once(tab) {
      chrome.action.onClicked.removeListener(once);
      chrome.contextMenus.onClicked.dispatch({ menuItemId: 'mopilot-ask', selectionText: 'Forty dollars for a taxi' }, tab);
    }), true)`);
    await chrome.pressToolbar(`${site}menu`);
    const asked = await chrome.openedPanel(await tabIdOf(`${site}menu`));
    await expect.poll(() => asked.inPanel(`document.getElementById('text')?.value`), { timeout: 30_000 }).toBe('Forty dollars for a taxi');
    await expect.poll(() => asked.inPanel(`document.getElementById('composer')?.hidden`)).toBe(false);
  });
});
