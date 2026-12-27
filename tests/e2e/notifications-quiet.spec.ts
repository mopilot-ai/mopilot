// Quieting what you do not need, in the real app: a muted chat's finished turn shows nothing and stays unread while its approval still
// notifies; a sound is chosen; "While agents work" holds the Mac for a running turn; Settings lists the muted chat and unmutes it.
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { openHarnessList } from './fixtures/harnessPicker';
import { chooseSetting, settingsEntry } from './fixtures/settings';
import { shootBoth, SYSTEM_THEME } from './fixtures/shoot';

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const newChat = (page: Page) => page.locator('.sidebar-nav [aria-label="New chat"]');
const rows = (page: Page) => page.locator('[data-sidebar-chat]');
const stop = (page: Page) => page.getByRole('button', { name: 'Stop', exact: true });

async function send(page: Page, text: string) {
  await composer(page).fill(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
}

async function settings(page: Page) {
  await page.locator('.sidebar-title').first().click();
  await settingsEntry(page).click();
}

async function back(page: Page) {
  await page.locator('.side-row', { hasText: 'Back to app' }).click();
  // the setting reaches the main process with the next (debounced) save
  await page.waitForTimeout(500);
}

async function mute(page: Page, id: string) {
  await page.locator(`[data-sidebar-chat="${id}"]`).first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Snooze' }).hover();
  await expect(page.getByRole('menuitem', { name: 'Mute notifications' })).toBeVisible();
}

test.use({ harnesses: 'both', seed: { uiState: { prefs: { ...SYSTEM_THEME.prefs, notifyOnComplete: 'always' } } } });

test('a muted chat is quiet until it needs you, and the Mac is held while agents work', async ({ harness, page }) => {
  test.setTimeout(150_000);
  await harness.app.evaluate(({ Notification, powerSaveBlocker }) => {
    const g = globalThis as any;
    g.__shown = [];
    g.__awake = 0;
    Notification.prototype.show = function (this: any) {
      g.__shown.push({ body: this.body, silent: this.silent });
    };
    const start = powerSaveBlocker.start.bind(powerSaveBlocker);
    const stopIt = powerSaveBlocker.stop.bind(powerSaveBlocker);
    powerSaveBlocker.start = (type) => {
      g.__awake++;
      return start(type);
    };
    powerSaveBlocker.stop = (id) => {
      g.__awake--;
      return stopIt(id);
    };
  });
  const shown = () => harness.app.evaluate(() => (globalThis as any).__shown as { body: string; silent: boolean }[]);
  const awake = () => harness.app.evaluate(() => (globalThis as any).__awake as number);
  await expect(composer(page)).toBeVisible();

  await settings(page);
  await chooseSetting(page, 'Prevent sleep', 'While agents work');
  await chooseSetting(page, '“Finished” sound', 'None');
  await shootBoth(page, harness.app, 'settings-sounds-and-awake');
  await back(page);
  expect(await awake()).toBe(0);

  // the chosen sound is what a finished turn makes
  await send(page, 'first');
  await expect.poll(async () => (await shown()).length).toBe(1);
  expect((await shown())[0].silent).toBe(true);
  const codex = (await rows(page).first().getAttribute('data-sidebar-chat'))!;

  // muted from its own menu: an approval still notifies
  await mute(page, codex);
  await shootBoth(page, harness.app, 'chat-menu-mute');
  await page.getByRole('menuitem', { name: 'Mute notifications' }).click();
  await page.waitForTimeout(500);
  await send(page, 'APPROVECMD tidy the build folder');
  await expect(page.locator('.approval-card')).toBeVisible();
  await expect.poll(async () => (await shown()).length).toBe(2);

  // a running turn holds the Mac; muted while it runs, its end shows nothing and leaves the unread mark
  await newChat(page).click();
  await openHarnessList(page);
  await page.locator('.hp-harnesses .hp-row', { hasText: 'Claude Code' }).click();
  await page.locator('.hp-models .menu-item', { hasText: 'Fake Sonnet' }).click();
  await send(page, 'AFTERTOOLHOLD summarize the repo');
  await expect(stop(page)).toBeVisible();
  await expect.poll(awake).toBe(1);
  await expect.poll(async () => await rows(page).count()).toBe(2);
  const ids = await rows(page).evaluateAll((list) => list.map((r) => r.getAttribute('data-sidebar-chat')!));
  const claude = ids.find((id) => id !== codex)!;
  await mute(page, claude);
  await page.getByRole('menuitem', { name: 'Mute notifications' }).click();
  await page.waitForTimeout(500);
  await newChat(page).click();
  harness.releaseClaudeCommand();
  await expect(page.locator(`[data-sidebar-chat="${claude}"] .row-dot.unread`).first()).toBeVisible();
  expect((await shown()).length).toBe(2);
  // let go 30 seconds after the last running turn; the chat that waits for an answer does not hold
  await expect.poll(awake, { timeout: 45_000 }).toBe(0);

  await settings(page);
  const unmute = page.getByRole('button', { name: /^Unmute / });
  await expect(unmute).toHaveCount(2);
  await unmute.first().scrollIntoViewIfNeeded();
  await shootBoth(page, harness.app, 'settings-muted');
  await unmute.first().click();
  await expect(unmute).toHaveCount(1);
  await unmute.first().click();
  await expect(unmute).toHaveCount(0);
});
