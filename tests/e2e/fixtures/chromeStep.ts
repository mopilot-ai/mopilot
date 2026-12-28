// An agent's step in the user's Chrome when the extension's windows are gone (cuj-chrome-windowless, cuj-chrome-wakes): it asks, is allowed and opens its page; a step that hangs or fails says in its error where it stood, since CI keeps no attachments of main's runs.
import { spawn } from 'node:child_process';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, type Page } from '@playwright/test';
import type { Harness } from './app';
import { pickScope } from './approvalScope';
import { CHROME_BIN } from './chromeProfile';
import type { ExtensionChrome } from './extensionChrome';

/** A plain site on this machine: every address is the vendor's quote page. */
export async function quoteSite() {
  const server = http.createServer((_req, res) =>
    res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>Vendor quote</title><h1>Request a quote</h1>'),
  );
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

/** Each harness's way to call a chrome_* tool from a message to the fake agent. ACP's calls go the same way (tests/chromeWindowlessTabs.test.ts). */
export const CALLS = {
  claude: (name: string, args: object) => `CUCALL mcp__mopilot_chrome__${name} ${JSON.stringify(args)}`,
  codex: (name: string, args: object) => `CUCALL chrome_${name} ${JSON.stringify(args)}`,
};

/**
 * The user goes on in another profile of the same Chrome (on the folder `dir`), on the page `url`, and the extension's own
 * profile closes its windows: Chrome lets go of it, the extension with it. What is open then, and which profile the other is.
 */
export async function inAnotherProfile(chrome: ExtensionChrome, dir: string, url: string) {
  const args = [`--user-data-dir=${dir}`, '--profile-directory=Profile 1', '--no-first-run', '--no-default-browser-check', url];
  spawn(CHROME_BIN, args, { detached: true, stdio: 'ignore' }).unref();
  const pages = async () => (await chrome.targets()).filter((t) => t.type === 'page');
  await expect.poll(async () => (await pages()).some((t) => t.url === url), { timeout: 30_000 }).toBe(true);
  const other = (await pages()).find((t) => t.url === url)!.profile;
  for (const p of chrome.context.pages()) if (p.url() !== url) await p.close();
  await expect.poll(() => chrome.running(), { timeout: 30_000 }).toBe(false);
  return { pages, other };
}

/** Sends a step that opens `url` in the user's Chrome, allows it in this chat, and waits until the agent is told of the page and its turn is over. */
export async function stepOpens(page: Page, harness: Harness, chrome: ExtensionChrome, kind: keyof typeof CALLS, url: string) {
  const composer = page.getByRole('textbox', { name: 'Message', exact: true });
  const step = CALLS[kind]('navigate', { url });
  await composer.fill(step);
  await expect(composer).toContainText(step);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const main = page.getByRole('main');
  const card = page.locator('.sage-approval');
  // what the agent is told, with the page's own title: not an error page at its address, nor an earlier step's page
  const told = new RegExp(`Navigated \\S+ to ${url.replace(/[.?+]/g, '\\$&')} \\(Vendor quote\\)`);
  const opened = async () => told.test(await main.innerText());
  const sent = Date.now();
  try {
    await expect
      .poll(async () => ((await opened()) ? 'open' : (await card.count()) ? 'ask' : 'waiting'), { timeout: 90_000 })
      .not.toBe('waiting');
    if (!(await opened())) await pickScope(card, /Allow in this chat/);
    await expect.poll(opened, { timeout: 30_000 }).toBe(true);
    await expect(page.locator('button.send-btn.stop')).toHaveCount(0, { timeout: 30_000 });
  } catch (error) {
    const log = kind === 'claude' ? harness.claudeLog() : harness.codexLog();
    const attached = chrome.browser.isConnected();
    const state = {
      seconds: Math.round((Date.now() - sent) / 1000),
      pages: attached ? (await chrome.targets()).filter((t) => t.type === 'page') : 'not this Chrome any more',
      extension: attached && (await chrome.running()),
      chat: (await main.innerText()).replace(/\s+/g, ' ').slice(-900),
      agent: JSON.stringify(log.slice(-4)).slice(-1_500),
    };
    throw new Error(`${(error as Error).message}\nthe step: ${JSON.stringify(state, null, 1)}`, { cause: error });
  }
}
