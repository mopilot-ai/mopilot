// Bug bash 2026-12-26: a message held for a chat another Claude app has open (Send here, Cancel), and every key on the computer-use, browser, MoMo and host approval cards.
// e2e-runner: nightly
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { COMPUTER_TOOLS, remoteFlags } from './fixtures/flags';
import { momoSeed, openMomoChat } from './fixtures/momo';
import { standaloneNewChat } from './fixtures/sidebar';

test.skip(process.platform === 'win32', 'another app’s Claude sessions go unseen on Windows');

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const transcript = (page: Page) => page.getByRole('main');
const sageCard = (page: Page) => page.locator('.sage-approval');

async function send(page: Page, text: string) {
  await composer(page).fill(text);
  await expect(composer(page)).toHaveText(text);
  await page.locator('.send-btn[aria-label="Send"]').click();
}

/** Presses a key as a person would: plain Enter goes to whatever the card focused; the others with nothing focused, since a focused composer keeps its own keys. */
async function key(page: Page, name: string) {
  if (name !== 'Enter') await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press(name);
}

const idle = (page: Page) => expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0, { timeout: 60_000 });

const SID = 'bbbbbbbb-1111-4222-8333-444444444444';

test.describe('a chat another Claude app has open', () => {
  test.use({
    harnesses: 'claude',
    seed: { claudeSessions: [{ id: SID, cwd: 'proj', title: 'Open elsewhere', turns: ['hello'] }] },
  });

  test('a held message: Cancel gives the words back, Send here sends them', async ({ page, harness }) => {
    test.setTimeout(180_000);
    // another app's CLI on this chat: a process named claude that resumes it and is no child of MoPilot
    const other = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 170_000)', '--', `--resume=${SID}`], {
      argv0: '/tmp/other-app/claude',
      stdio: 'ignore',
    });
    // main holds a message by telling the window its send was refused; the next scan finds the other app idle
    const hold = () =>
      harness.app.evaluate(({ BrowserWindow }, chatId) => {
        for (const w of BrowserWindow.getAllWindows())
          w.webContents.send('codex:item', { kind: 'locked', chatId, item: { text: 'held words', attachments: [], opts: {} } });
      }, `claude:${SID}`);
    try {
      await page.getByRole('complementary').getByText('Open elsewhere', { exact: true }).first().click();
      await expect(transcript(page).getByText('hello', { exact: true })).toBeVisible();
      const notice = page.locator('.elsewhere-notice');
      await hold();
      await expect(notice).toContainText('This chat is also open in', { timeout: 30_000 });
      await expect(notice).toContainText('held words');
      await notice.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(notice).toHaveCount(0);
      await expect(composer(page)).toHaveText('held words');

      await composer(page).fill('');
      await hold();
      await notice.getByRole('button', { name: 'Send here', exact: true }).click({ timeout: 30_000 });
      await expect(notice).toHaveCount(0);
      await expect(
        transcript(page)
          .getByText(/fake-claude: held words/)
          .first(),
      ).toBeVisible({ timeout: 60_000 });
    } finally {
      other.kill();
    }
  });
});

test.describe('computer-use and browser cards', () => {
  test.use({ harnesses: 'claude', computerHelper: true, seed: { files: remoteFlags(COMPUTER_TOOLS) } });

  test('Escape denies; 1 and ⌘Enter allow once; 2 allows the chat', async ({ page, harness }) => {
    test.setTimeout(240_000);
    const clicks = () => harness.helper!.log.filter((m) => m.method === 'input.click').length;
    const click = async () => {
      await send(page, 'CUCALL computer_click {"x":10,"y":20}');
      await expect(sageCard(page)).toContainText('control Notes');
    };
    await click();
    await key(page, 'Escape');
    await expect(sageCard(page)).toHaveCount(0);
    await idle(page);
    expect(clicks()).toBe(0);
    let n = 0;
    for (const name of ['1', 'Meta+Enter']) {
      await click();
      await key(page, name);
      await expect.poll(clicks).toBe(++n);
      await idle(page);
    }
    await click();
    await key(page, '2');
    await expect.poll(clicks).toBe(++n);
    await idle(page);
    // the chat is allowed: the next click runs with no card
    await send(page, 'CUCALL computer_click {"x":10,"y":20}');
    await expect.poll(clicks).toBe(++n);
    await expect(sageCard(page)).toHaveCount(0);
    await idle(page);
  });

  for (const name of ['3', 'Meta+Shift+Enter']) {
    test(`${name} allows the app always: a new chat clicks with no card`, async ({ page, harness }) => {
      test.setTimeout(180_000);
      const clicks = () => harness.helper!.log.filter((m) => m.method === 'input.click').length;
      await send(page, 'CUCALL computer_click {"x":10,"y":20}');
      await expect(sageCard(page)).toContainText('control Notes');
      await key(page, name);
      await expect.poll(clicks).toBe(1);
      await idle(page);
      await standaloneNewChat(page).click();
      await send(page, 'CUCALL computer_click {"x":10,"y":20}');
      await expect.poll(clicks).toBe(2);
      await expect(sageCard(page)).toHaveCount(0);
    });
  }

  test('the browser’s site card: 1, 2 and Escape, which the chat keeps', async ({ page }) => {
    test.setTimeout(240_000);
    const server = http.createServer((_req, res) => res.end('<title>Local</title>ok'));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const site = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const open = () => send(page, `CUCALL mcp__mopilot_browser__navigate {"url":"${site}/"}`);
    const asked = () => expect(sageCard(page)).toContainText(`use ${site}`, { timeout: 30_000 });
    // each of these leaves the site unallowed, so the next open asks again
    // each key in its own chat, so neither answer carries into the next ask
    for (const name of ['1', '2']) {
      await standaloneNewChat(page).click();
      await open();
      await asked();
      await key(page, name);
      await expect(sageCard(page)).toHaveCount(0);
      await idle(page);
    }
    // 2 allowed this chat: no card
    await open();
    await idle(page);
    await expect(sageCard(page)).toHaveCount(0);
    // a new chat asks again; a site denied with Escape is not asked about again there
    await standaloneNewChat(page).click();
    await open();
    await asked();
    await key(page, 'Escape');
    await expect(sageCard(page)).toHaveCount(0);
    await idle(page);
    await open();
    await idle(page);
    await expect(sageCard(page)).toHaveCount(0);
    await expect(
      transcript(page)
        .getByText(/did not allow/)
        .first(),
    ).toBeVisible();
    server.closeAllConnections();
    server.close();
  });
});

test.describe('the desktop access card', () => {
  test.use({ harnesses: 'claude', computerHelper: true });

  test('Escape denies; Enter and 1 allow', async ({ page }) => {
    test.setTimeout(240_000);
    for (const name of ['Escape', 'Enter', '1']) {
      await standaloneNewChat(page).click();
      await send(page, 'CUCALL mcp__mopilot_computer__request_access {"apps":["Notes"],"reason":"Read the notes"}');
      await expect(sageCard(page)).toContainText('Notes', { timeout: 30_000 });
      await key(page, name);
      await expect(sageCard(page)).toHaveCount(0);
      await idle(page);
      const answered = transcript(page).getByText(name === 'Escape' ? /didn.t allow|denied|declined/i : /granted|allowed/i);
      await expect(answered.first()).toBeVisible({ timeout: 30_000 });
    }
  });
});

test.describe('MoMo’s card', () => {
  test.use({ harnesses: 'claude', env: { MOPILOT_MOMO_DEV: '1' }, ...momoSeed('claude') });

  test('Escape denies; Enter and 1 allow once; 2 allows the chat', async ({ page }) => {
    test.setTimeout(240_000);
    const { chat, send: say } = await openMomoChat(page);
    const card = chat.locator('[data-kind="momoAction"]');
    const declined = chat.getByText(/declined/i);
    const ask = async () => {
      await say('CUCALL momo_debug_action {"text":"one"}');
      await expect(card).toBeVisible({ timeout: 30_000 });
    };
    await ask();
    await key(page, 'Escape');
    await expect(card).toHaveCount(0);
    await expect.poll(() => declined.count()).toBeGreaterThan(0);
    const refusals = await declined.count();
    for (const name of ['Enter', '1', '2']) {
      await idle(page);
      await ask();
      await key(page, name);
      await expect(card).toHaveCount(0);
    }
    await idle(page);
    await say('CUCALL momo_debug_action {"text":"one"}');
    await idle(page);
    await expect(card).toHaveCount(0);
    expect(await declined.count()).toBe(refusals);
  });
});

test.describe('the host card', () => {
  test.use({ harnesses: 'claude' });

  test('Escape denies; Enter and 1 allow', async ({ page }) => {
    test.setTimeout(240_000);
    const card = page.locator('.approval-card[data-kind="hostAsk"]');
    const reply = (text: string | RegExp) => transcript(page).getByText(text).first();
    for (const name of ['Escape', 'Enter', '1']) {
      const folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'keys-e2e-')));
      await send(page, `CUCALL request_directory ${JSON.stringify({ path: folder })}`);
      await expect(card).toContainText(folder, { timeout: 30_000 });
      await key(page, name);
      await expect(card).toHaveCount(0);
      await expect(reply(name === 'Escape' ? /declined to give access to that folder/ : `Folder access granted: ${folder}`)).toBeVisible({
        timeout: 30_000,
      });
      await idle(page);
    }
  });
});
