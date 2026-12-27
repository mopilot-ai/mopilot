// Saved logins in Accounts & billing: rename a login in place from its menu, pause it from automatic switching and resume it, and its usage history once main has kept enough readings. Real app against the fake Codex with two ChatGPT accounts.
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { backToApp, openAccounts } from './fixtures/accountsPage';
import { twoCodexAccounts } from './fixtures/codexAccounts';
import { openHarnessList } from './fixtures/harnessPicker';
import { SYSTEM_THEME, shootBoth } from './fixtures/shoot';

/** Readings main kept over the last days (usage-history.json beside account-meta.json): one a day at a growing share used. */
function keptReadings(userData: string) {
  const day = 24 * 60 * 60_000;
  const readings = Array.from({ length: 8 }, (_, i) => [Date.now() - (7 - i) * day, 10 + i * 9]);
  const history = Object.fromEntries(['5h', 'Weekly'].map((w) => [JSON.stringify(['codex', 'default', w]), readings]));
  fs.writeFileSync(path.join(userData, 'usage-history.json'), JSON.stringify({ version: 1, history }));
}

test.use({
  // the fake Codex reports 42% of the 5-hour window and 10% of the weekly one
  env: { FAKE_CODEX_USAGE: '1' },
  seed: {
    files: (d) => {
      twoCodexAccounts(d);
      keptReadings(d.userData);
    },
    uiState: SYSTEM_THEME,
  },
});

const second = (page: Page) => page.locator('.acct-row[data-account="codex:second"]');

test('accounts: a login is renamed in place, paused and resumed', async ({ page, harness }) => {
  await page.setViewportSize({ width: 1024, height: 682 });
  await openAccounts(page);
  await expect(second(page)).toContainText('second@example.test');
  await shootBoth(page, harness.app, 'accounts-before-notes');

  // rename from the row's menu: Enter saves, the name shows where the account is named, its email stays under it
  await second(page).getByRole('button', { name: 'More for second@example.test' }).click();
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  const name = second(page).getByRole('textbox', { name: 'Account name' });
  await name.fill('Side project');
  await name.press('Enter');
  await expect(second(page).locator('.acct-email')).toHaveText('Side project');
  await expect(second(page)).toContainText('second@example.test');

  // pause: the badge and Resume appear, the login stays listed and usable
  await second(page).getByRole('button', { name: 'More for Side project' }).click();
  await page.getByRole('menuitem', { name: 'Pause', exact: true }).click();
  await expect(second(page).getByText('Paused', { exact: true })).toBeVisible();
  await expect(second(page).getByRole('button', { name: 'Use' })).toBeVisible();
  // one Resume, in the menu: no second button beside it
  await expect(second(page).getByRole('button', { name: 'Resume', exact: true })).toHaveCount(0);
  await shootBoth(page, harness.app, 'accounts-named-and-paused');

  // the name and the pause are still there after the window is loaded again
  await page.reload();
  await openAccounts(page);
  await expect(second(page).locator('.acct-email')).toHaveText('Side project');
  await expect(second(page).getByText('Paused', { exact: true })).toBeVisible();

  // the history main kept is a closed disclosure; opened it draws a bar per day, named in words
  const history = page.locator('.acct-row[data-account="codex:default"] [data-testid="usage-history"]');
  await expect(history).toBeVisible();
  await expect(history.locator('summary')).toHaveText('Usage history');
  await history.locator('summary').click();
  await history.scrollIntoViewIfNeeded();
  await expect(history.locator('.estimated-cost-day').first()).toBeVisible();
  await expect(history.locator('.estimated-cost-day').last()).toHaveAttribute('aria-label', /^[A-Z][a-z]{2} \d{1,2}: \d+% at most$/);
  // seven days by default, thirty on the other button: the readings kept are 8 days old at most, so the older days read "no reading"
  await expect(history.locator('.estimated-cost-days').first().locator('.estimated-cost-day')).toHaveCount(7);
  await shootBoth(page, harness.app, 'accounts-usage-history-7-days');
  await history.getByRole('button', { name: '30 days' }).click();
  await expect(history.getByRole('button', { name: '30 days' })).toHaveAttribute('aria-pressed', 'true');
  await expect(history.locator('.estimated-cost-days').first().locator('.estimated-cost-day')).toHaveCount(30);
  await expect(history.locator('.estimated-cost-day').first()).toHaveAttribute('aria-label', /: no reading$/);
  await shootBoth(page, harness.app, 'accounts-usage-history-30-days');
  await history.getByRole('button', { name: '7 days' }).click();

  await second(page).getByRole('button', { name: 'More for Side project' }).click();
  await page.getByRole('menuitem', { name: 'Resume', exact: true }).click();
  await expect(second(page).getByText('Paused', { exact: true })).toHaveCount(0);
});

const LONG = 'Quarterly reporting workspace!';

test('accounts: a rename that cannot be saved keeps the words and says why; once it can, it is saved and survives a relaunch', async ({
  page,
  harness,
}) => {
  await page.setViewportSize({ width: 1024, height: 682 });
  await openAccounts(page);
  await expect(second(page)).toContainText('second@example.test');
  // a folder where the notes file goes: main cannot write it (made after the window read the notes, which it keeps)
  const file = path.join(harness.env.MOPILOT_USER_DATA, 'account-meta.json');
  fs.rmSync(file, { force: true });
  fs.mkdirSync(file);
  await second(page).getByRole('button', { name: 'More for second@example.test' }).click();
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  const field = second(page).getByRole('textbox', { name: 'Account name' });
  await field.fill(LONG);
  await field.press('Enter');
  await expect(page.getByText("Couldn't save the new name on this computer.", { exact: true })).toBeVisible();
  await expect(field).toHaveValue(LONG);
  await expect(second(page).locator('.acct-email')).toHaveCount(0);
  await shootBoth(page, harness.app, 'accounts-rename-refused');

  // the path is free: Enter again saves, with the 30-character name and the email under it
  fs.rmdirSync(file);
  await field.press('Enter');
  await expect(second(page).getByRole('textbox')).toHaveCount(0);
  await expect(second(page).locator('.acct-email')).toHaveText(LONG);
  await expect(second(page)).toContainText('second@example.test');
  await shootBoth(page, harness.app, 'accounts-rename-long-name');

  await harness.relaunch();
  const again = harness.page;
  await openAccounts(again);
  await expect(second(again).locator('.acct-email')).toHaveText(LONG);
});

test.describe('a given name where the account is named', () => {
  test.use({ harnesses: 'both', env: { SAGE_NO_RELAY: '' } });

  test('accounts: the name is in the composer picker and changes in a second window without a reload', async ({ page, harness }) => {
    await page.setViewportSize({ width: 1024, height: 682 });
    // a second window, open on the accounts page before the rename
    const opened = harness.app.waitForEvent('window');
    await page.evaluate(() => (window as any).native.win.open());
    const other = await opened;
    await other.setViewportSize({ width: 1024, height: 682 });
    await openAccounts(other);
    await expect(second(other)).toContainText('second@example.test');

    await openAccounts(page);
    await second(page).getByRole('button', { name: 'More for second@example.test' }).click();
    await page.getByRole('menuitem', { name: 'Rename' }).click();
    await second(page).getByRole('textbox', { name: 'Account name' }).fill(LONG);
    await second(page).getByRole('textbox', { name: 'Account name' }).press('Enter');
    await expect(second(other).locator('.acct-email')).toHaveText(LONG);
    await shootBoth(other, harness.app, 'accounts-name-second-window');

    // the composer's account picker calls it by the name, in this window and the other
    for (const win of [page, other]) {
      await backToApp(win);
      await openHarnessList(win);
      await win.locator('.hp-harnesses .hp-row', { hasText: 'Codex' }).click();
      await expect(win.getByRole('menuitemradio', { name: new RegExp(LONG) })).toBeVisible();
    }
    await shootBoth(page, harness.app, 'accounts-name-in-picker');
  });
});
