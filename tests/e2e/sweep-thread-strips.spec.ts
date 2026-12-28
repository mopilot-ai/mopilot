// Bug bash, transcript: the browser sign-in sheet, the compaction loop's Stop, a plan with queued messages, the limit
// note's Switch harness and a terminal chat's Start again.
// e2e-runner: nightly
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect, type Harness } from './fixtures/app';
import { pressMenu } from './fixtures/menu';
import { SYSTEM_THEME } from './fixtures/shoot';

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const send = async (page: Page, text: string) => {
  await composer(page).fill(text);
  await composer(page).press('Enter');
};

const BIN = fs.mkdtempSync(path.join(os.tmpdir(), 'sweep-terminal-'));
const RUNS = path.join(BIN, 'runs');
fs.writeFileSync(path.join(BIN, 'opencode'), `#!/bin/sh\necho run >> "${RUNS}"\nexit 0\n`, { mode: 0o755 });
const runs = () => (fs.existsSync(RUNS) ? fs.readFileSync(RUNS, 'utf8').split('\n').filter(Boolean).length : 0);

/** Records the sheet's answers in main's place. */
const standSheet = (harness: Harness) =>
  harness.app.evaluate(({ ipcMain }) => {
    const g = globalThis as any;
    g.__sheet = [];
    for (const channel of ['browser:credentialAnswer', 'browser:credentialForget']) {
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, (_e, ...args) => void g.__sheet.push([channel.split(':')[1], ...args]));
    }
  });

const showSheet = (harness: Harness, chatId: string, id: string | null) =>
  harness.app.evaluate(
    ({ BrowserWindow }, [chatId, id]) => {
      const list = id
        ? [
            {
              id,
              chatId,
              origin: 'https://example.test',
              reason: 'To read the report',
              fields: [
                { kind: 'username', label: 'Username' },
                { kind: 'password', label: 'Password' },
              ],
              saved: [{ id: 'saved-1', username: 'sam@example.test' }],
              canSave: true,
            },
          ]
        : [];
      for (const w of BrowserWindow.getAllWindows()) w.webContents.send('browser:credentialRequestsChanged', list);
    },
    [chatId, id] as const,
  );

test.describe('Codex', () => {
  test.use({ harnesses: 'both', seed: { uiState: SYSTEM_THEME } });

  test('the sign-in sheet: saved login, Forget, Fill, Decline and doing it oneself', async ({ page, harness }) => {
    await send(page, 'hello');
    await expect(page.getByRole('main').getByText('fake-codex: hello', { exact: true })).toBeVisible();
    const row = page.getByRole('complementary').locator('[data-sidebar-chat]').first();
    const chatId = (await row.getAttribute('data-sidebar-chat'))!;
    await standSheet(harness);
    const sheet = page.getByRole('dialog', { name: 'Sign in to example.test' });
    const answered = () => harness.app.evaluate(() => (globalThis as any).__sheet as unknown[][]);

    await showSheet(harness, chatId, 'one');
    await sheet.getByRole('combobox', { name: 'Saved login' }).selectOption('saved-1');
    await sheet.getByRole('button', { name: 'Forget' }).click();
    await expect.poll(answered).toContainEqual(['credentialForget', 'saved-1']);
    await sheet.getByLabel('Username').fill('typed@example.test');
    await sheet.getByLabel('Password').fill('not-a-real-password');
    await sheet.getByRole('checkbox').check();
    await sheet.getByRole('button', { name: /^Fill/ }).click();
    await expect.poll(async () => JSON.stringify(await answered())).toContain('"action":"fill"');

    for (const [id, name] of [
      ['two', 'Decline'],
      ['three', /sign in myself/i],
    ] as const) {
      await showSheet(harness, chatId, id);
      await sheet.getByRole('button', { name }).click();
      await expect.poll(async () => JSON.stringify(await answered())).toContain(`"${id}"`);
    }
    await showSheet(harness, chatId, null);
    await expect(sheet).toHaveCount(0);
  });

  test('a compaction loop’s Stop interrupts the turn', async ({ page, harness }) => {
    await send(page, 'SLOW COMPACTLOOP keep going');
    const stall = page.locator('.turn-stall');
    const stop = stall.getByRole('button', { name: 'Stop', exact: true });
    await stop.click();
    await expect.poll(() => harness.codexLog().some((e) => e.method === 'turn/interrupt')).toBe(true);
    // the ended turn keeps its note, with nothing left to stop
    await expect(stop).toHaveCount(0);
  });

  test('the limit note’s Switch harness opens the harness list', async ({ page }) => {
    await send(page, 'USAGELIMIT now');
    await page
      .getByRole('main')
      .getByRole('button', { name: /^(Switch harness|Continue on another harness)$/ })
      .click();
    await expect(page.locator('.hp-harnesses')).toBeVisible();
  });
});

test.describe('Claude Code plan', () => {
  test.use({ harnesses: 'claude', seed: { uiState: { prefs: { ...SYSTEM_THEME.prefs, followUp: 'queue' } } } });

  test('Keep planning with queued sends the queued message as the reason and takes it off the queue', async ({ page, harness }) => {
    await page.getByRole('button', { name: 'Add files and more' }).click();
    await page.locator('.add-panel').getByText('Plan mode', { exact: true }).click();
    await send(page, 'LATEPLAN add a hello file');
    await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
    await send(page, 'also cover the empty case');
    await expect(page.getByRole('button', { name: 'Approve plan' })).toBeVisible();
    const keep = page.getByRole('button', { name: 'Keep planning with queued' });
    await keep.click();
    await expect(keep).toHaveCount(0);
    await expect.poll(() => JSON.stringify(harness.claudeLog())).toContain('also cover the empty case');
    await expect(page.locator('.queued-row, .queue-row')).toHaveCount(0);
  });
});

test.describe('a terminal chat', () => {
  test.use({
    harnesses: 'none',
    shellPath: [BIN],
    acp: { opencode: {} },
    seed: { uiState: { prefs: { defaultHarness: 'acp:opencode' } } },
  });

  test('its ended agent is started again from the bar, and the menu’s Find in Chat searches its terminal', async ({ page, harness }) => {
    await page.getByRole('button', { name: 'Add files and more' }).click();
    await page.locator('.add-panel-item', { hasText: /^opencode$/ }).click();
    const bar = page.locator('.terminal-chat-bar');
    await expect.poll(runs).toBe(1);
    await bar.getByRole('button', { name: /^(Start again|Start over)$/ }).click();
    await expect.poll(runs).toBe(2);
    expect(await pressMenu(harness, 'Find in Chat')).toBe(true);
    await expect(page.getByRole('textbox', { name: 'Find in terminal' })).toBeFocused();
  });
});
