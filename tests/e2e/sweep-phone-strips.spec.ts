// Bug bash: the computer-use and browser strips above the composer. Every button is pressed and held to what the person
// sees change, or to what reaches main.
// e2e-runner: nightly
// e2e-covers: src/components/thread/WorkingIn.tsx src/components/thread/ComputerActivity.tsx src/components/thread/HandoffStrip.tsx src/components/thread/BlockedStrip.tsx src/components/thread/ChromeLinkNotice.tsx src/components/thread/NativeCleanup.tsx
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { pickScope } from './fixtures/approvalScope';
import { openedExternal } from './fixtures/externalUrls';
import { COMPUTER_TOOLS, remoteFlags } from './fixtures/flags';
import { pushSession } from './fixtures/sessionPush';
import { spy, stand, sent } from './fixtures/standIpc';
import { standaloneNewChat } from './fixtures/sidebar';

let server: http.Server;
let site = '';
test.beforeAll(async () => {
  server = http.createServer((_req, res) =>
    res.writeHead(200, { 'content-type': 'text/html' }).end('<title>Lookup</title><h1>Case lookup</h1>'),
  );
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  site = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
test.afterAll(() => {
  server.closeAllConnections();
  server.close();
});

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const transcript = (page: Page) => page.getByRole('main');
const card = (page: Page) => page.locator('.sage-approval');
const idle = (page: Page) => expect(page.locator('button.send-btn.stop')).toHaveCount(0, { timeout: 60_000 });
async function send(page: Page, message: string) {
  // the fake agent records the calls as tool steps only when the message says CUSTEPS
  const text = message.includes('CUCALL') ? `${message}\nCUSTEPS` : message;
  await composer(page).fill(text);
  await expect(composer(page)).toContainText(text.split('\n').at(-1)!);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
}
/** Allows on the card once it is up: its buttons are counted, not waited for. */
async function allow(page: Page) {
  await expect(card(page).locator('.approval-foot')).toBeVisible();
  await pickScope(card(page), /Allow in this chat/);
}
const chatId = async (page: Page) => (await page.locator('[data-sidebar-chat]').first().getAttribute('data-sidebar-chat'))!;

test.describe('computer use', () => {
  test.use({ harnesses: 'claude', computerHelper: true, seed: { files: remoteFlags(COMPUTER_TOOLS) } });

  test('the strip stops the turn that controls an app', async ({ page, harness }) => {
    const helper = harness.helper!;
    await send(page, 'CUCALL computer_click {"x":10,"y":20} SLOW');
    await allow(page);
    const bar = page.locator('.cu-activity');
    await expect(bar.locator('.elsewhere-title')).toHaveText('Using Notes · Esc to stop');
    await bar.getByRole('button', { name: 'Stop', exact: true }).click();
    await idle(page);
    await expect(bar).toHaveCount(0);
    await expect.poll(() => helper.log.filter((m) => m.method === 'control.release').length).toBeGreaterThanOrEqual(1);
  });
});

test.describe('desktop apps', () => {
  test.use({ harnesses: 'claude', computerHelper: true });

  test('the working card brings the app forward, and a refused app offers both ways on', async ({ page, harness }) => {
    await stand(harness, { 'computer:bringToFront': true });
    // a finished step in an app leaves its working card, with the way to bring the app forward
    await send(page, 'CUCALL mcp__mopilot_computer__request_access {"apps":["TextEdit"],"reason":"Read the note","screenControl":true}');
    await allow(page);
    await idle(page);
    await send(page, 'CUCALL mcp__mopilot_computer__app_screenshot {"app":"TextEdit"}');
    await idle(page);
    await page.getByRole('button', { name: 'Bring TextEdit to the front' }).click();
    await expect.poll(async () => (await sent(harness, 'computer:bringToFront')).map((a) => a[0])).toEqual(['TextEdit']);

    // a denied app: both choices of the strip
    const refused = async () => {
      await standaloneNewChat(page).click();
      await send(page, 'CUCALL mcp__mopilot_computer__request_access {"apps":["TextEdit"],"reason":"Read the note"}');
      await card(page).getByRole('button', { name: /Deny/ }).click();
      await idle(page);
      const strip = page.locator('.blocked-strip');
      await expect(strip).toContainText('You didn’t allow TextEdit.');
      return strip;
    };
    const first = await refused();
    await first.getByRole('button', { name: 'Allow TextEdit', exact: true }).click();
    await expect(transcript(page)).toContainText('You can use TextEdit now');
    await expect(first).toHaveCount(0);
    await idle(page);
    const second = await refused();
    await second.getByRole('button', { name: 'I’ll take over', exact: true }).click();
    await expect(second).toContainText('Your turn: tell the agent when you’re done');
    await second.getByRole('button', { name: 'Done, continue', exact: true }).click();
    await expect(transcript(page)).toContainText('I did that step myself');
    await expect(second).toHaveCount(0);
  });
});

test.describe('browser', () => {
  test.use({ harnesses: 'claude' });

  test('a refused site: allow it, open it outside, take over, dismiss; a hand-off can be dismissed', async ({ page, harness }) => {
    test.setTimeout(240_000);
    const call = (name: string, args: object) => `CUCALL mcp__mopilot_browser__${name} ${JSON.stringify(args)}`;
    const strip = page.locator('.blocked-strip');
    const host = new URL(site).host;
    const refused = async () => {
      await standaloneNewChat(page).click();
      await send(page, call('navigate', { url: `${site}/` }));
      await card(page).getByRole('button', { name: /Deny/ }).click();
      await idle(page);
      await expect(strip).toContainText(`You didn’t allow ${host}.`);
    };

    await refused();
    await strip.getByRole('button', { name: 'Dismiss' }).click();
    await expect(strip).toHaveCount(0);

    await refused();
    await strip.getByRole('button', { name: 'Allow this site', exact: true }).click();
    await expect(transcript(page)).toContainText(`I allowed ${host} for this chat`);
    await expect(strip).toHaveCount(0);
    await idle(page);
    // the site opens without a second card
    await send(page, call('navigate', { url: `${site}/` }));
    await idle(page);
    await expect(card(page)).toHaveCount(0);
    await expect(strip).toHaveCount(0);

    await refused();
    // the label names the Chrome the chat's agent controls. Main would start a real Chrome here, so it answers for it
    await stand(harness, { 'browser:continueInChrome': { ok: true, url: site, route: 'claude-in-chrome' } });
    await spy(harness, ['browser:handoffContinuation']);
    await strip.getByRole('button', { name: /^Open in your (Chrome|browser)$/ }).click();
    const asked = async () => (await sent(harness, 'browser:continueInChrome')).map((a) => (a[0] as { url: string }).url);
    await expect.poll(asked).toEqual([site]);
    await expect(strip).toContainText('Your turn: tell the agent when you’re done');
    await strip.getByRole('button', { name: 'Done, continue', exact: true }).click();
    await expect.poll(async () => (await sent(harness, 'browser:handoffContinuation')).length).toBeGreaterThanOrEqual(1);
    await expect(strip).toHaveCount(0);
    await idle(page);

    await refused();
    // the refused visit opened no tab: the site opens for the user
    await strip.getByRole('button', { name: 'I’ll take over', exact: true }).click();
    await expect(strip).toContainText('Your turn: tell the agent when you’re done');
    await expect(page.getByRole('textbox', { name: 'Browser address', exact: true })).toHaveValue(new RegExp(host));
    await strip.getByRole('button', { name: 'Done, continue', exact: true }).click();
    await expect(transcript(page)).toContainText('I did that step myself in the browser');
    await expect(strip).toHaveCount(0);
    await idle(page);

    await standaloneNewChat(page).click();
    await send(page, [call('navigate', { url: `${site}/` }), call('request_signin', { reason: 'Type the case number' })].join('\n'));
    await allow(page);
    await idle(page);
    const handoff = page.locator('.handoff-strip');
    await expect(handoff).toContainText('Type the case number');
    await handoff.getByRole('button', { name: 'Dismiss' }).click();
    await expect(handoff).toHaveCount(0);
  });

  test('a read-only site and a site blocked in settings offer their own way on', async ({ page }) => {
    const host = new URL(site).host;
    const strip = page.locator('.blocked-strip');
    await send(page, `STEPBLOCK site_read_only ${site}/`);
    await page.getByRole('button', { name: /^Allow once/ }).click();
    await idle(page);
    await expect(strip).toContainText(`${host} is read only in this chat.`);
    await strip.getByRole('button', { name: 'Allow changes here', exact: true }).click();
    await expect(transcript(page)).toContainText(`I allowed ${host} to read and change pages for this chat`);
    await expect(strip).toHaveCount(0);
    await idle(page);
    await standaloneNewChat(page).click();
    await send(page, `STEPBLOCK codex_site_blocked ${site}/`);
    await page.getByRole('button', { name: /^Allow once/ }).click();
    await idle(page);
    await strip.getByRole('button', { name: 'Browser settings', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Browser', exact: true })).toBeVisible();
  });
});

test.describe('lost links', () => {
  test.use({ harnesses: 'both' });

  test('a lost Chrome link reconnects or opens its page; a release Codex never confirmed restarts Codex', async ({ page, harness }) => {
    await send(page, 'hello strips');
    await idle(page);
    await expect(transcript(page)).toContainText('hello strips');
    const chat = await chatId(page);

    const reconnectUrl = 'https://claude.ai/chrome/reconnect';
    await stand(harness, { 'claude:chromeReconnect': [] });
    await pushSession(harness, chat, {
      chromeLink: { dropped: true, browser: 'Google Chrome', reconnectUrl },
      controllerPlan: { bu: 'claude-in-chrome' },
    });
    const link = page.locator('.chrome-link');
    await expect(link).toContainText('Claude in Chrome lost its connection to Google Chrome');
    await link.getByRole('button', { name: 'Reconnect', exact: true }).click();
    await expect(link).toContainText('Still disconnected. Check that Chrome is open and Claude is signed in.');
    await expect.poll(() => sent(harness, 'claude:chromeReconnect')).toEqual([[chat]]);
    await link.getByRole('button', { name: 'Open in Chrome', exact: true }).click();
    await expect.poll(() => openedExternal(harness)).toContain(reconnectUrl);
    await pushSession(harness, chat, { chromeLink: null });
    await expect(link).toHaveCount(0);

    await spy(harness, ['codex:restart']);
    await pushSession(harness, chat, { nativeCleanup: { phase: 'failed', turnId: 'turn-1', error: null } });
    const cleanup = page.locator('.cu-activity[data-state="failed"]');
    await expect(cleanup).toContainText('Restart Codex to unblock it.');
    await cleanup.getByRole('button', { name: 'Restart Codex', exact: true }).click();
    await expect.poll(async () => (await sent(harness, 'codex:restart')).length).toBe(1);
    await expect(page.getByRole('alert')).toHaveCount(0);
  });
});
