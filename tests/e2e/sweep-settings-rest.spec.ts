// The last settings controls outside the machine pages: accent, voice hotkey, a harness's CLI location, a cloud
// environment's Edit, and Claude Code's Install where it is missing.
// e2e-runner: nightly
import { test, expect } from './fixtures/app';
import { openedExternal } from './fixtures/externalUrls';
import { openSettingsSection, settingsEntry } from './fixtures/settings';
import { stand } from './fixtures/standIpc';
import type { Page } from '@playwright/test';

async function openSettings(page: Page) {
  await page.locator('.sidebar-title').first().click();
  await settingsEntry(page).click();
  await expect(page.locator('.settings-nav .side-row').first()).toBeVisible();
}

const row = (page: Page, title: string) =>
  page
    .locator('.settings-page .settings-row')
    .filter({ has: page.locator('.settings-row-title').getByText(title, { exact: true }) })
    .first();

test.describe('both agents', () => {
  test.use({ harnesses: 'both', seed: { uiState: { prefs: { voiceHotkey: 'CommandOrControl+Shift+9' } } } });

  test('Appearance, Voice, CLI location and cloud environments', async ({ page, harness }) => {
    await openSettings(page);
    await openSettingsSection(page, 'appearance');
    const accent = row(page, 'Accent').locator('[class~="select-btn"]');
    const variable = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent'));
    const before = await variable();
    await accent.click();
    await page.locator('.menu .menu-item').nth(2).click();
    await expect.poll(variable).not.toBe(before);

    await openSettingsSection(page, 'voice');
    const hotkey = row(page, 'Voice input hotkey');
    await hotkey.getByRole('button', { name: 'Turn off' }).click();
    await expect(hotkey).toContainText('Off');
    await expect(hotkey.getByRole('button', { name: 'Turn off' })).toHaveCount(0);

    await openSettingsSection(page, 'other-harnesses');
    const unset = page.locator('.basic-row').filter({ has: page.getByRole('button', { name: 'Set location…' }) });
    const id = await unset.first().getAttribute('data-harness');
    const agent = page.locator(`.basic-row[data-harness="${id}"]`);
    await agent.getByRole('button', { name: 'Set location…' }).click();
    await agent.getByRole('button', { name: 'Change…' }).click();
    const input = agent.getByRole('textbox', { name: /binary path/ });
    await input.fill(process.execPath);
    await input.press('Enter');
    // with a path set it is listed as installed; its details' CLI menu holds the Reset
    await agent.getByRole('button', { name: /^Show .* details$/ }).click();
    await agent.getByRole('button', { name: /CLI options$/ }).click();
    await page.getByRole('menuitem', { name: 'Reset' }).click();
    await expect(agent.getByRole('button', { name: 'Set location…' })).toBeVisible();

    await stand(harness, { 'cloud:envs': { envs: [{ id: 'env-1', label: 'Sweep env', repo: 'me/repo' }] } });
    await openSettingsSection(page, 'codex');
    await page
      .getByRole('tab', { name: 'Advanced' })
      .or(page.getByRole('button', { name: 'Advanced', exact: true }))
      .first()
      .click();
    await row(page, 'Sweep env').getByRole('button', { name: 'Edit' }).click();
    await expect.poll(async () => (await openedExternal(harness)).at(-1) ?? '').toContain('/environment/env-1');
  });
});

test.describe('no Claude Code', () => {
  test.use({ harnesses: 'codex' });

  test('Accounts: Install opens Claude Code’s setup page', async ({ page, harness }) => {
    await openSettings(page);
    await openSettingsSection(page, 'accounts');
    // a runner always has a Claude Code to find, so detection's answer is stood in and the page asks again
    const missing = { state: 'missing', bin: null, version: null, candidates: [], plan: null, account: 'default' };
    await stand(harness, { 'claude:detect': missing });
    await page.getByTitle('Re-check sign-in and usage').first().click();
    await row(page, 'Claude Code isn’t installed').getByRole('button', { name: 'Install' }).click();
    await expect.poll(async () => (await openedExternal(harness)).at(-1) ?? '').toContain('code.claude.com');
  });
});
