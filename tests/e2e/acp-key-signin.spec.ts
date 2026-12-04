// An ACP agent's `env_var` sign-in in the real app (flag acp.signInMethods, on in development): Settings → Other harnesses asks for the key, a wrong one is refused and nothing is kept, the right one is tried, saved encrypted and signs the harness in, also after a restart.
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { openSettingsSection, settingsEntry } from './fixtures/settings';

// needs a Mac, so the PR check runs it on its macOS runner (scripts/e2e-select.mjs MAC_ONLY_SPEC)
test.skip(process.platform !== 'darwin', 'a basic harness is admitted only with sage-mcp, which builds only on macOS');

const home = (page: Page) => page.getByRole('heading', { name: 'What should we build?' });
const row = (page: Page) => page.locator('.basic-row[data-harness="kimi"]');
const state = (page: Page) => row(page).locator('.basic-row-state');
async function openOtherHarnesses(page: Page) {
  await page.locator('.sidebar-title').first().click();
  await settingsEntry(page).click();
  await openSettingsSection(page, 'other-harnesses');
}

test.use({
  harnesses: 'codex',
  acp: {
    kimi: {
      needsAuth: true,
      keyEnv: 'FAKE_ACP_KEY',
      keyValue: 'sk-good-key',
      authMethods: [{ id: 'api-key', name: 'API key', type: 'env_var', vars: [{ name: 'FAKE_ACP_KEY', label: 'Kimi API key' }] }],
    },
  },
});

test('a key sign-in: refused when wrong, saved and signed in when right, kept through a restart, removable', async ({
  harness,
}, testInfo) => {
  let page = harness.page;
  const saved = path.join(harness.dir, 'userData', 'acp-keys', 'kimi.json');
  await expect(home(page)).toBeVisible();
  await openOtherHarnesses(page);
  await expect(state(page)).toHaveText('Not signed in', { timeout: 30_000 });
  const method = page.getByRole('button', { name: 'API key', exact: true }).first();
  if (!(await method.isVisible())) await row(page).getByRole('button', { name: 'Show Kimi Code details' }).click();
  await method.click();
  const field = page.getByLabel('Kimi API key');
  await expect(field).toHaveAttribute('type', 'password');
  await expect(page.getByRole('button', { name: 'Remove saved key' })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('key-form.png') });

  await field.fill('sk-wrong-key');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('.basic-key-form [role="alert"]')).toContainText('refused', { timeout: 30_000 });
  expect(fs.existsSync(saved)).toBe(false);
  await page.screenshot({ path: testInfo.outputPath('key-refused.png') });

  await field.fill('sk-good-key');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('.basic-key-form')).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByText('Ready', { exact: true }).first()).toBeVisible({ timeout: 30_000 });
  expect(fs.readFileSync(saved, 'utf8')).not.toContain('sk-good-key');
  // a key in use is never silent: its row says so, with Remove
  await expect(row(page).getByText('A saved key is set')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('key-signed-in.png') });

  await harness.relaunch();
  page = harness.page;
  await expect(home(page)).toBeVisible();
  await openOtherHarnesses(page);
  await expect(state(page)).toHaveText('Ready', { timeout: 30_000 });

  // signed in, its own page offers the way to another key, and removing the saved one
  await row(page).getByRole('button', { name: 'Show Kimi Code details' }).click();
  await row(page)
    .getByRole('button', { name: /^(Switch account|API key)$/ })
    .click();
  await page.screenshot({ path: testInfo.outputPath('key-remove.png') });
  await page.getByRole('button', { name: 'Remove saved key', exact: true }).click();
  await expect.poll(() => fs.existsSync(path.join(harness.dir, 'userData', 'acp-keys', 'kimi.json'))).toBe(false);
  await expect(page.getByText('A saved key is set')).toHaveCount(0);
});
