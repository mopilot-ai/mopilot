// The app fixture with a scratch Chrome profile it writes its native host into, Chrome with MoPilot's extension started on it when a journey asks, and pairing them with the app's one Allow.
import fs from 'node:fs';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';
import { test as base } from './app';
import { scratchChromeProfile } from './chromeProfile';
import { EXTENSION_DIR, startChrome, type ExtensionChrome } from './extensionChrome';
import { pressAway } from './pressAway';
import { NATIVE_HOST, PROTOCOL_VERSION } from '../../../electron/chrome-extension/src/protocol.mjs';

export const test = base.extend<{
  /** The profile holds a Chrome's preferences without the extension, as one the user has used (else it is empty). */
  chromeUsedBefore: boolean;
  profile: ReturnType<typeof scratchChromeProfile>;
  /** `windowless`: Chrome runs on with no window open, its profile and the extension with it, as nothing but a journey's end closes it. */
  launchChrome: (o?: { windowless?: boolean }) => Promise<ExtensionChrome>;
}>({
  chromeUsedBefore: [false, { option: true }],
  profile: async ({ chromeUsedBefore }, use) => {
    const p = scratchChromeProfile();
    p.create();
    if (chromeUsedBefore) {
      fs.mkdirSync(path.join(p.dir, 'Default'));
      fs.writeFileSync(path.join(p.dir, 'Default', 'Preferences'), JSON.stringify({ extensions: { settings: {} } }));
    }
    await use(p);
    p.remove();
  },
  env: async ({ profile }, use) => use(profile.env),
  // Chrome starts once the app is up (its native host is written at startup) and closes before the app does, one the app
  // started itself too: Playwright takes the app for running as long as that one does
  launchChrome: async ({ profile, harness }, use, info) => {
    const lines: string[] = [];
    let chrome: ExtensionChrome | null = null;
    await use(async ({ windowless = false } = {}) => {
      await expect(harness.page.getByRole('main')).toBeVisible();
      const log = (s: string) => lines.push(`${new Date().toISOString()} ${s}`);
      chrome = await startChrome(profile.dir, log, EXTENSION_DIR, windowless ? ['--no-startup-window'] : []);
      return chrome;
    });
    if (lines.length) await info.attach('chrome.log', { body: lines.join('\n') });
    await (chrome as ExtensionChrome | null)?.close();
    await profile.quit();
  },
});
export { expect };

/**
 * How long the app's Allow dialog may take: the extension's first ask can miss the app (the native host is not up yet),
 * and it then asks again at its reconnect alarm (RECONNECT_ALARM, every 30 s), so one whole alarm period and the ask
 * itself must fit. A wait of the period alone ends just before the second ask lands.
 */
export const ALLOW_DIALOG_MS = 2 * 30_000 + 15_000;

/**
 * Which side stopped when the app's question never came (once in some 60 pairings, #6568): what the extension's page
 * says, what its background answers, and what the app answers when its native host is asked once more, from the page
 * ("pending": the app asks the user when it is asked, so it was the extension that never asked).
 */
const whyNoQuestion = (welcome: Page) =>
  welcome.evaluate(
    async ([host, protocol]) => {
      const { runtime } = (globalThis as any).chrome;
      const said = (answer: Promise<unknown>) =>
        Promise.race([
          answer.then(
            (a) => JSON.stringify(a),
            (e: Error) => `error: ${e.message}`,
          ),
          new Promise((resolve) => setTimeout(() => resolve('no answer in 5 seconds'), 5_000)),
        ]);
      return [
        `page: ${document.getElementById('line')?.textContent}`,
        `background: ${await said(runtime.sendMessage({ type: 'status' }))}`,
        `app: ${await said(runtime.sendNativeMessage(host, { type: 'claim', protocol, auto: true }))}`,
      ].join('\n');
    },
    [NATIVE_HOST, PROTOCOL_VERSION] as const,
  );

/** The page the extension opens as it is installed, once it says how the connection is. */
export async function installPage(chrome: ExtensionChrome): Promise<Page> {
  const settings = (p: Page) => p.url().includes('options.html');
  let welcome =
    chrome.context.pages().find(settings) ?? (await chrome.context.waitForEvent('page', { predicate: settings, timeout: 15_000 }));
  await welcome.waitForLoadState();
  // Chrome can leave an extension it just started again without a background (#6502): its page then says so, and the user
  // presses the button there, which closes this page and opens it again
  await expect(welcome.locator('#line')).toHaveText(/^(?!Connecting…$)./, { timeout: 30_000 });
  if ((await welcome.locator('#line').textContent()) === "The extension didn't start.") {
    base.info().annotations.push({ type: 'extension restarted', description: 'Chrome had left it without a background (#6502)' });
    const reopened = chrome.context.waitForEvent('page', { predicate: settings, timeout: 30_000 });
    await pressAway(welcome.getByRole('button', { name: 'Restart extension' }), 30_000);
    welcome = await reopened;
    await welcome.waitForLoadState();
  }
  await expect(welcome.locator('#welcome')).toBeVisible();
  await expect(welcome.locator('#step-connect')).toHaveText('Connect to MoPilot');
  return welcome;
}

/**
 * The extension's install page, then the app's one Allow (the extension asked through the native host by itself), and
 * the page saying it is connected: no code pasted and nothing pressed in Chrome. Returns the install page.
 */
export async function pairWithAllow(page: Page, chrome: ExtensionChrome): Promise<Page> {
  const welcome = await installPage(chrome);
  const allow = page.getByTestId('chrome-allow-dialog');
  await expect(allow)
    .toContainText('Allow Chrome to connect?', { timeout: ALLOW_DIALOG_MS })
    .catch(async (error: Error) => {
      const why = await Promise.race([
        whyNoQuestion(welcome).catch((e: Error) => `The extension's page can't be asked: ${e.message}`),
        new Promise((resolve) => setTimeout(() => resolve("The extension's page doesn't answer."), 15_000)),
      ]);
      throw new Error(`${error.message}\n${why}`, { cause: error });
    });
  await allow.getByRole('button', { name: 'Allow', exact: true }).click();
  await expect(allow).toHaveCount(0, { timeout: 30_000 });
  // after Allow the extension connects at once, or, when that try misses the app, at its next reconnect alarm: one period and the try
  await expect(welcome.locator('#line')).toHaveText('Connected to MoPilot', { timeout: 2 * 30_000 });
  return welcome;
}
