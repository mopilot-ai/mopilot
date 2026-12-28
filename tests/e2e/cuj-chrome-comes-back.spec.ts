// CUJ chrome-comes-back, with Google Chrome and MoPilot's real extension (#6653): the extension runs in the user's Chrome and MoPilot was away. An agent's next step brings the two together at once, whether
// MoPilot was only closed for a while (nothing to press), came back on another port, or has another secret (the user allows Chrome once more). And where MoPilot has no native host, as on Linux
// (#6654), or Chrome may not use it (#6672), the extension's page and MoPilot's Settings say what the user can really do, and one press in Chrome connects.
// e2e-covers: electron/chrome-extension/src/hostPairing.mjs electron/chrome-extension/src/client.mjs electron/chrome-extension/src/options.mjs electron/capabilities/browser/chromeExtension.cjs electron/capabilities/browser/chromePairPage.cjs electron/app/chromeAskNotice.cjs
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { sendAppCommand, type Harness } from './fixtures/app';
import { ALLOW_DIALOG_MS, test, expect, installPage, pairWithAllow } from './fixtures/chromePairing';
import { quoteSite, stepOpens } from './fixtures/chromeStep';
import type { ExtensionChrome } from './fixtures/extensionChrome';
import { NATIVE_HOST } from '../../electron/chrome-extension/src/protocol.mjs';

let site: Awaited<ReturnType<typeof quoteSite>>;
test.beforeAll(async () => {
  site = await quoteSite();
});
test.afterAll(() => site.close());
test.describe.configure({ timeout: 180_000 });

const settings = (p: Page) => p.url().includes('options.html');
/** The port in the pairing code the extension has. */
const portOf = async (chrome: ExtensionChrome) =>
  Number(await chrome.inWorker("chrome.storage.local.get('pairing').then((got) => got.pairing.split(':')[2])"));

/** Between two of the extension's tries, which are up to half a minute apart: here the next one never comes by itself. */
const betweenTries = (chrome: ExtensionChrome) =>
  chrome.inWorker(`(() => {
    const { setTimeout } = globalThis;
    globalThis.setTimeout = (run, ms, ...rest) => (ms < 10_000 ? setTimeout(run, ms, ...rest) : 0);
    return chrome.alarms.clear('mopilot-reconnect');
  })()`);

/** MoPilot is closed long enough for the extension to stop trying every few seconds, `meanwhile` happens, and it is opened again. */
async function away(harness: Harness, meanwhile: () => unknown = () => undefined) {
  await harness.quit();
  await new Promise((r) => setTimeout(r, 9_000));
  await meanwhile();
  await harness.relaunch();
  await expect(harness.page.getByRole('main')).toBeVisible();
}

/** The user's Chrome, connected before, its settings page open. The extension stays in the profile, where MoPilot looks for it before it opens the extension's page there. */
async function connected(page: Page, chrome: ExtensionChrome) {
  await pairWithAllow(page, chrome);
  await chrome.keepExtension();
  const own = await chrome.open('options.html');
  await expect(own.locator('#line')).toHaveText('Connected to MoPilot', { timeout: 60_000 });
  return own;
}

/** The user's one Allow, whenever MoPilot asks. */
const allows = (page: Page) =>
  page.getByTestId('chrome-allow-dialog').getByRole('button', { name: 'Allow', exact: true }).click({ timeout: ALLOW_DIALOG_MS });

for (const [kind, name] of [
  ['claude', 'Claude Code'],
  ['codex', 'Codex'],
] as const)
  test.describe(name, () => {
    test.use({ harnesses: kind });
    test(`chrome-comes-back on ${name}: MoPilot was closed for a while, and the next step connects at once with nothing to press`, async ({
      page,
      harness,
      launchChrome,
    }) => {
      const chrome = await launchChrome();
      const own = await connected(page, chrome);
      await betweenTries(chrome);
      await away(harness);
      await expect(own.locator('#line')).toHaveText("MoPilot isn't open.");
      await stepOpens(harness.page, harness, chrome, kind, site.url);
      await expect(harness.page.getByTestId('chrome-allow-dialog')).toHaveCount(0);
      await expect(own.locator('#line')).toHaveText('Connected to MoPilot');
      // the page that brought it back has gone (#6648): what is left is the one opened above
      await expect.poll(() => chrome.context.pages().filter(settings).length).toBe(1);
      // the user's tab is in front in their window, as they left it: the agent's opened behind it
      expect(await own.evaluate(() => document.visibilityState)).toBe('visible');
    });
  });

test.describe('MoPilot is another one by now', () => {
  test.use({ harnesses: 'claude' });

  test('chrome-comes-back: another program has MoPilot’s port, so the step asks the user once and goes on', async ({
    page,
    harness,
    launchChrome,
  }) => {
    const chrome = await launchChrome();
    await connected(page, chrome);
    const port = await portOf(chrome);
    const other = net.createServer((s) => s.destroy());
    try {
      await away(harness, () => new Promise<void>((r) => other.listen(port, '127.0.0.1', r)));
      await Promise.all([allows(harness.page), stepOpens(harness.page, harness, chrome, 'claude', site.url)]);
      expect(await portOf(chrome)).not.toBe(port);
    } finally {
      other.close();
    }
  });

  test('chrome-comes-back: MoPilot has another secret, so the extension asks by itself, and is allowed once', async ({
    page,
    harness,
    launchChrome,
  }) => {
    const chrome = await launchChrome();
    const own = await connected(page, chrome);
    const port = await portOf(chrome);
    await away(harness, () => fs.rmSync(path.join(harness.dir, 'userData', 'capabilities', 'chrome-extension-pairing.json')));
    await allows(harness.page);
    await expect(own.locator('#line')).toHaveText('Connected to MoPilot', { timeout: 60_000 });
    expect(await portOf(chrome), 'the same port: it was refused there, not left without an answer').toBe(port);
    await stepOpens(harness.page, harness, chrome, 'claude', site.url);
  });
});

test.describe('Chrome may not use the native host', () => {
  test.use({ harnesses: 'claude' });
  test('chrome-comes-back: MoPilot has its native host, but Chrome reaches none, as where a policy forbids it: the page opens again with a code, and one press there lets the step go on (#6672)', async ({
    page,
    harness,
    profile,
    launchChrome,
  }) => {
    const hosts =
      process.platform === 'win32'
        ? path.join(harness.dir, 'userData', 'capabilities', 'chrome-native-host')
        : path.join(profile.dir, 'NativeMessagingHosts');
    const manifest = path.join(hosts, `${NATIVE_HOST}.json`);
    await expect.poll(() => fs.existsSync(manifest), { timeout: 30_000 }).toBe(true);
    fs.rmSync(manifest);
    const chrome = await launchChrome();
    await installPage(chrome);
    await chrome.keepExtension();

    const code = async () => {
      for (const p of chrome.context.pages().filter(settings))
        if ((await p.locator('#line').textContent()) === 'MoPilot asks to use this Chrome.') return p;
    };
    const press = async () => {
      await expect.poll(async () => !!(await code()), { timeout: 60_000 }).toBe(true);
      const offered = (await code())!;
      await offered.locator('#connect').click();
      await expect(offered.locator('#line')).toHaveText('Connected to MoPilot', { timeout: 30_000 });
    };
    await Promise.all([stepOpens(page, harness, chrome, 'claude', site.url), press()]);
    await expect(page.getByTestId('chrome-allow-dialog')).toHaveCount(0);
  });
});

const hostless = test.extend({
  env: async ({ profile }, use) => {
    const { MOPILOT_CHROME_NATIVE_HOST: _host, ...env } = profile.env;
    await use(env);
  },
});
hostless.describe('no native host', () => {
  hostless.use({ harnesses: 'codex', chromeUsedBefore: true });
  hostless(
    'chrome-comes-back: where MoPilot has no native host, one press in Chrome connects, and every text says what works there',
    async ({ page, harness, launchChrome }) => {
      const chrome = await launchChrome();
      const installed = await installPage(chrome);
      await expect(installed.locator('#line')).toHaveText("Press Connect in MoPilot's Settings → Browser.", { timeout: 30_000 });
      await expect(installed.getByRole('button', { name: 'Download MoPilot' })).toBeVisible();
      await expect(installed.locator('#connect')).toBeHidden();
      const panel = await chrome.open('sidepanel.html');
      await expect(panel.locator('#state-text')).toHaveText("Press Connect in MoPilot's Settings → Browser.");
      await panel.close();

      // Settings → Browser: the row finds the extension by itself once Chrome has written it down, up to ten seconds after it
      // came. Connect opens the extension's page with a one-time code, and says to go on there
      await chrome.keepExtension();
      await sendAppCommand(harness, 'settings');
      await page.locator('.side-row', { hasText: 'Browser' }).click();
      const row = page.locator('.settings-row').filter({ has: page.getByText('MoPilot extension', { exact: true }) });
      await expect(row).toContainText('Press Connect, then finish in Chrome.', { timeout: 30_000 });
      const opening = chrome.context.waitForEvent('page', { predicate: settings, timeout: 30_000 });
      await row.getByRole('button', { name: 'Connect', exact: true }).click();
      await expect(page.getByText('Opened in Chrome. Finish connecting there.')).toBeVisible();
      const offered = await opening;
      await expect(offered.locator('#line')).toHaveText('MoPilot asks to use this Chrome.', { timeout: 30_000 });
      expect(offered.url()).not.toContain('claim');

      // an agent's step waits for the same press
      await sendAppCommand(harness, 'new-chat');
      await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
      await Promise.all([
        stepOpens(page, harness, chrome, 'codex', site.url),
        expect(page.getByRole('main'))
          .toContainText('CUCALL')
          .then(() => offered.locator('#connect').click()),
      ]);
      await expect(offered.locator('#line')).toHaveText('Connected to MoPilot');

      // Try it reaches MoPilot over the connection
      const checklist = await chrome.open('options.html#welcome');
      await checklist.getByRole('button', { name: 'Try it' }).click();
      await expect(checklist.locator('#step-try')).toHaveClass(/done/);
      await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toContainText('news.ycombinator.com');

      // closed: nothing here can open MoPilot, so no button says it can; open again, the next step needs no press
      await betweenTries(chrome);
      await away(harness, async () => {
        await expect(checklist.locator('#line')).toHaveText("MoPilot isn't open.");
        await expect(checklist.getByRole('button', { name: 'Open MoPilot' })).toBeHidden();
      });
      await stepOpens(harness.page, harness, chrome, 'codex', `${site.url}again`);
    },
  );
});
