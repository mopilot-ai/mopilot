// CUJ chrome-signin-handoff on Claude Code and Codex, with Google Chrome and MoPilot's real extension: the agent hands a sign-in page in the user's Chrome to the user. The tab is theirs past the turn's end, "Open tab" brings that very tab to the front, and "Done, continue" gives it back to the agent.
// e2e-covers: electron/capabilities/browser/chromeHost.cjs electron/capabilities/browser/chromeTools.cjs electron/capabilities/browser/userTurn.cjs electron/capabilities/browser/browserHostList.cjs electron/session/needsYou.cjs src/components/thread/HandoffStrip.tsx
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Page } from '@playwright/test';
import { pickScope } from './fixtures/approvalScope';
import type { ExtensionChrome } from './fixtures/extensionChrome';
import { test, expect, pairWithAllow } from './fixtures/chromePairing';

const SIGN_IN =
  '<!doctype html><title>Sign in to Invoices</title><form method="post" action="/home"><label>Password <input type="password" name="password"></label><button>Sign in</button></form>';
const HOME = '<!doctype html><title>Invoices</title><h1>Invoice 118 is due Friday</h1>';
let server: http.Server;
let site = '';
test.beforeAll(async () => {
  server = http.createServer((req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(req.url === '/home' ? HOME : SIGN_IN));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  site = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
test.afterAll(() => {
  server.closeAllConnections();
  server.close();
});

/** One step's outcome (a tab, an answer in the chat) may take this long on a loaded hosted Mac. */
const STEP = 90_000;
test.describe.configure({ timeout: 300_000 });

const transcript = (page: Page) => page.getByRole('main');
/** Sends the steps as one message: the fake agent runs them in order within one turn. */
async function send(page: Page, steps: string[]) {
  const composer = page.getByRole('textbox', { name: 'Message', exact: true });
  await composer.fill(steps.join('\n'));
  await expect(composer).toContainText(steps.at(-1)!);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
}
const turnOver = (page: Page) => expect(page.locator('button.send-btn.stop')).toHaveCount(0, { timeout: STEP });
/** The steps the app says wait for the user (the Activity view's list, whose count the Dock icon shows). */
const waiting = (page: Page) =>
  page.evaluate(async () =>
    ((await (window as any).native.attention.list()) as { kind: string; detail: string }[])
      .filter((i) => i.kind === 'handoff')
      .map((i) => i.detail),
  );

async function journey(page: Page, launchChrome: () => Promise<ExtensionChrome>, call: (name: string, args: object) => string) {
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  const host = new URL(site).host;
  const chrome = await launchChrome();
  const welcome = await pairWithAllow(page, chrome);
  const onSite = () => chrome.context.pages().filter((p) => p.url().startsWith(site));
  /** The site's tab as Chrome lists it to the extension. */
  const chromeTab = () =>
    welcome.evaluate(async (start) => {
      const tab = (await (globalThis as any).chrome.tabs.query({})).find((t: any) => t.url?.startsWith(start));
      return tab ? { id: tab.id as number, active: tab.active as boolean } : null;
    }, site);

  // 1. the agent opens the sign-in page in the user's Chrome
  await send(page, [call('navigate', { url: site })]);
  const card = page.locator('.sage-approval');
  await expect
    .poll(async () => (onSite().length ? 'open' : (await card.count()) ? 'ask' : 'waiting'), { timeout: STEP })
    .not.toBe('waiting');
  if (!onSite().length) await pickScope(card, /Allow in this chat/);
  await expect.poll(() => onSite().length, { timeout: STEP }).toBe(1);
  await turnOver(page);
  const { id: tabId } = (await chromeTab())!;

  // 2. it hands the tab over: a step on it is refused from then on, and the turn ends with the tab still the user's
  await send(page, [call('request_signin', { tabId, reason: 'Sign in so I can read the invoices' }), call('get_page_text', { tabId })]);
  const strip = page.locator('.handoff-strip');
  await expect(strip).toContainText(`Your turn in Chrome · Sign in to ${host}`, { timeout: STEP });
  await expect(strip).toContainText('Sign in so I can read the invoices');
  await expect(transcript(page)).toContainText(`Handed ${tabId} to the user`, { timeout: STEP });
  await expect(transcript(page)).toContainText(`It is the user's turn on ${tabId}`, { timeout: STEP });
  await turnOver(page);
  await expect(strip).toHaveCount(1);
  expect(await waiting(page)).toEqual([`Sign in to ${host}`]);

  // 3. "Open tab" brings that tab to the front of its window, and opens no second copy of the page
  await welcome.evaluate(async (id) => {
    const { tabs } = (globalThis as any).chrome;
    await tabs.create({ windowId: (await tabs.get(id)).windowId, url: 'about:blank', active: true });
  }, tabId);
  await expect.poll(async () => (await chromeTab())?.active).toBe(false);
  await strip.getByRole('button', { name: 'Open tab', exact: true }).click();
  await expect.poll(async () => (await chromeTab())?.active, { timeout: STEP }).toBe(true);
  expect(onSite().length).toBe(1);

  // 4. the user signs in there; the tab stays theirs until they say they are done
  const [held] = onSite();
  await held.getByLabel('Password').fill('test-only');
  await held.getByRole('button', { name: 'Sign in' }).click();
  await expect(held).toHaveTitle('Invoices');
  await expect(strip).toHaveCount(1);
  await strip.getByRole('button', { name: 'Done, continue', exact: true }).click();
  await expect(strip).toHaveCount(0);
  await expect(transcript(page)).toContainText(`Done on ${host}`, { timeout: STEP });
  await turnOver(page);
  expect(await waiting(page)).toEqual([]);

  // 5. the signed-in tab is the agent's again
  await send(page, [call('get_page_text', { tabId })]);
  await expect(transcript(page)).toContainText('Invoice 118 is due Friday', { timeout: STEP });
  await turnOver(page);
}

// ACP agents reach the same tool through the shared registry: tests/controlMatrixChromeSignin.test.ts (CM-Z43 to CM-Z45).
test.describe('Claude Code', () => {
  test.use({ harnesses: 'claude' });
  test('chrome-signin-handoff on Claude Code: a sign-in in the user’s Chrome waits for the user, Open tab shows it, Done gives it back', async ({
    page,
    launchChrome,
  }) => {
    await journey(page, launchChrome, (name, args) => `CUCALL mcp__mopilot_chrome__${name} ${JSON.stringify(args)}`);
  });
});

test.describe('Codex', () => {
  test.use({ harnesses: 'codex' });
  test('chrome-signin-handoff on Codex: a sign-in in the user’s Chrome waits for the user, Open tab shows it, Done gives it back', async ({
    page,
    launchChrome,
  }) => {
    await journey(page, launchChrome, (name, args) => `CUCALL chrome_${name} ${JSON.stringify(args)}`);
  });
});
