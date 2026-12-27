// Opens Settings → Accounts & billing and finds one saved login's row, for the specs that name, pause and read logins there.
import type { Locator, Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { openHarnessList } from './harnessPicker';
import { settingsEntry } from './settings';

export async function openAccounts(page: Page) {
  await page.locator('.sidebar-title').first().click();
  await settingsEntry(page).click();
  await page.locator('.side-row', { hasText: 'Accounts & billing' }).click();
}

/** Back to the chat from a Settings page. */
export const backToApp = (page: Page) => page.locator('.side-row', { hasText: 'Back to app' }).click();

/** A login's row by the key the page gives it, "codex:second". */
export const accountRow = (page: Page, key: string): Locator => page.locator(`.acct-row[data-account="${key}"]`);

/** Names a login from its row's menu; Enter saves. */
export async function renameAccount(page: Page, key: string, was: string, name: string) {
  const row = accountRow(page, key);
  await row.getByRole('button', { name: `More for ${was}` }).click();
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  const field = row.getByRole('textbox', { name: 'Account name' });
  await field.fill(name);
  await field.press('Enter');
}

/** Pauses or resumes a login from its row's menu. */
export async function setPaused(page: Page, key: string, shownAs: string, paused: boolean) {
  await accountRow(page, key)
    .getByRole('button', { name: `More for ${shownAs}` })
    .click();
  await page.getByRole('menuitem', { name: paused ? 'Pause' : 'Resume', exact: true }).click();
}

/** Sends a message from the composer. */
export async function sendMessage(page: Page, text: string) {
  const composer = page.getByRole('textbox', { name: 'Message', exact: true });
  await composer.fill(text);
  await expect(composer).toHaveText(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
}

/** A new Claude Code chat on the fake Sonnet, started with `text`. */
export async function startClaudeChat(page: Page, text: string) {
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  await openHarnessList(page);
  await page.locator('.hp-harnesses .hp-row', { hasText: 'Claude Code' }).click();
  await page.locator('.hp-models .menu-item', { hasText: 'Fake Sonnet' }).click();
  await sendMessage(page, text);
}
