// Settings controls on the harness, accounts and Computer use pages that no other spec presses with a checked result.
// e2e-runner: nightly
import { test, expect } from './fixtures/app';
import { openedExternal } from './fixtures/externalUrls';
import { openSettingsSection, settingsEntry } from './fixtures/settings';
import { sent, spy, stand } from './fixtures/standIpc';
import type { Page } from '@playwright/test';

test.use({ harnesses: 'both' });

async function openSettings(page: Page) {
  await page.locator('.sidebar-title').first().click();
  await settingsEntry(page).click();
  await expect(page.locator('.settings-nav .side-row').first()).toBeVisible();
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test('Other harnesses: Re-check probes again, the folded ones show and hide, and Docs opens', async ({ page, harness }) => {
  await openSettings(page);
  await openSettingsSection(page, 'other-harnesses');
  const available = page.locator('.settings-group', { hasText: 'Available to install' });
  const rows = available.locator('.basic-row');
  const folded = await rows.count();
  await button(page, 'Show all').click();
  await expect.poll(() => rows.count()).toBeGreaterThan(folded);
  await button(page, 'Show fewer').click();
  await expect(rows).toHaveCount(folded);
  await available
    .locator('.basic-row-link')
    .filter({ hasText: /Docs|Get it from/ })
    .first()
    .click();
  await expect.poll(async () => (await openedExternal(harness)).at(-1) ?? '').toMatch(/^https:/);
  await spy(harness, ['acp:recheck']);
  await page.locator('.settings-page').getByRole('button', { name: 'Re-check' }).last().click();
  await expect.poll(async () => (await sent(harness, 'acp:recheck')).length).toBeGreaterThan(0);
});

test('Accounts: a provider key, and a model config removed', async ({ page, harness }) => {
  await openSettings(page);
  const provider = { id: 'openai', label: 'OpenAI', wires: ['openai-chat'], baseUrl: null, hasKey: false };
  const config = { id: 'c1', name: 'Work', provider: 'openai', model: 'gpt-x', tierModels: {}, fallbacks: [] };
  await stand(harness, {
    'routing:providers': { value: { providers: [provider], keys: 'ok' } },
    'routing:configs': { value: { configs: [config], invalid: 0, state: 'ok' } },
    'routing:setKey': { value: true },
    'routing:clearKey': { value: true },
    'routing:removeConfig': { value: true },
    'routing:saveConfig': { value: true },
  });
  // the app read its providers at launch: the change event has it read them again
  await harness.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('routing:changed'));
  await openSettingsSection(page, 'accounts');
  const providers = page.locator('#providers-models');
  const key = page.getByLabel('OpenAI key');
  await providers.getByRole('button', { name: 'Add key', exact: true }).click();
  await key.fill('sk-typed');
  await providers.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(key).toHaveCount(0);
  expect(await sent(harness, 'routing:setKey')).toEqual([]);
  await providers.getByRole('button', { name: 'Add key', exact: true }).click();
  await key.fill('sk-sweep');
  await providers.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(() => sent(harness, 'routing:setKey')).toEqual([['openai', 'sk-sweep']]);
  await providers.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Home');
  await providers.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(async () => JSON.stringify(await sent(harness, 'routing:saveConfig'))).toContain('Home');
  await providers.getByRole('button', { name: 'Remove', exact: true }).last().click();
  await expect.poll(() => sent(harness, 'routing:removeConfig')).toEqual([['c1']]);
});

test('Computer use: Remove all forgets every allowed app', async ({ page, harness }) => {
  await openSettings(page);
  await spy(harness, ['computer:revokeAll']);
  const status = await page.evaluate(() => (window as any).native.computer.status());
  await stand(harness, {
    'computer:status': { ...status, grants: { ...status.grants, global: [{ bundleId: 'test.app', name: 'Test App' }] } },
  });
  await openSettingsSection(page, 'computer');
  await button(page, 'Remove all').click();
  await expect.poll(async () => (await sent(harness, 'computer:revokeAll')).length).toBe(1);
});

test('Profile menu: a harness becomes the default for new chats, and Manage accounts opens its accounts', async ({ page }) => {
  const submenu = async (name: string) => {
    await page.getByRole('button', { name: 'Open profile menu' }).click();
    await page.getByRole('menuitem', { name }).first().hover();
  };
  const isDefault = page.getByRole('menuitem', { name: 'Default for new chats' }).getByLabel('Default');
  for (const name of ['Claude Code', 'Codex']) {
    await submenu(name);
    await page.getByRole('menuitem', { name: 'Default for new chats' }).click();
    await page.keyboard.press('Escape');
    await submenu(name);
    await expect(isDefault).toBeVisible();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
  }
  await submenu('Claude Code');
  await page.getByRole('menuitem', { name: 'Manage accounts…' }).click();
  await expect(page.locator('.settings-title')).toHaveText('Accounts & billing');
});
