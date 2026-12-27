// Settings' Other agents list and the install cards: each control is pressed and its result asserted.
// e2e-covers: src/components/pages/settings/OtherHarnesses.tsx src/components/harness/RegistryAgents.tsx src/components/harness/InstallGuidance.tsx
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect, type Dirs } from './fixtures/app';
import { captureExternal, openedExternal } from './fixtures/externalUrls';
import { openSettingsSection, settingsEntry } from './fixtures/settings';

async function otherAgents(page: Page) {
  if (!(await page.locator('.settings-nav').isVisible())) {
    await page.getByRole('button', { name: 'Open profile menu' }).click();
    await settingsEntry(page).click();
  }
  await openSettingsSection(page, 'other-harnesses');
  await expect(page.locator('.other-harnesses')).toBeVisible();
}

// the agent directory as last fetched: the page shows it without the network
function directory({ userData }: Dirs) {
  const dir = path.join(userData, 'registry-agents');
  fs.mkdirSync(dir, { recursive: true });
  const agent = (id: string) => ({
    id,
    name: id,
    version: '1.0.0',
    description: `the ${id} agent`,
    distribution: { npx: { package: id } },
  });
  fs.writeFileSync(
    path.join(dir, 'catalog.json'),
    JSON.stringify({ checkedAt: Date.now(), agents: [agent('alpha-agent'), agent('beta-agent')] }),
  );
}

test.describe('one basic agent installed', () => {
  test.use({ harnesses: 'codex', acp: { opencode: {} }, seed: { files: directory } });

  test('details, re-checks, location, docs, show all and the agent directory', async ({ page, harness }) => {
    test.setTimeout(180_000);
    await captureExternal(harness);
    await otherAgents(page);
    const root = page.locator('.other-harnesses');
    const toast = (text: string) => expect(page.locator('.toast', { hasText: text }).first()).toBeVisible();
    const opened = async () => (await openedExternal(harness)).at(-1) ?? '';

    const installed = root.locator('.basic-row[data-harness="opencode"]');
    await installed.getByRole('button', { name: 'Show opencode details' }).click();
    await expect(installed.locator('.basic-row-details')).toBeVisible();
    await installed.locator('.basic-row-foot').getByRole('button', { name: 'Re-check' }).click();
    await toast('opencode is ready.');
    await installed.getByRole('button', { name: 'Hide opencode details' }).click();
    await expect(installed.locator('.basic-row-details')).toHaveCount(0);

    const available = root.locator('section, .settings-group').filter({ hasText: 'Available to install' }).last();
    const row = available
      .locator('.basic-row')
      .filter({ has: page.getByRole('button', { name: 'Set location…' }) })
      .first();
    const id = await row.getAttribute('data-harness');
    const same = available.locator(`.basic-row[data-harness="${id}"]`);
    await same.getByRole('button', { name: 'Set location…' }).first().click();
    const details = same.locator('.basic-row-details');
    await details.getByRole('button', { name: 'Change…' }).click();
    const field = details.getByRole('textbox');
    await field.fill('/nowhere/agent');
    await field.press('Enter');
    await details.getByRole('button', { name: 'Reset' }).click();
    await expect(details).toContainText('Found automatically');
    await same.getByRole('button', { name: 'Done' }).click();
    await expect(details).toHaveCount(0);
    await same
      .getByRole('button', { name: /^(Docs|Get it from)/ })
      .first()
      .click();
    await expect.poll(opened).toMatch(/^https:\/\//);

    await available.getByRole('button', { name: 'Re-check', exact: true }).click();
    await toast('Checked again.');
    const rows = available.locator('.basic-row');
    const few = await rows.count();
    await available.getByRole('button', { name: 'Show all' }).click();
    await expect.poll(() => rows.count()).toBeGreaterThan(few);
    await available.getByRole('button', { name: 'Show fewer' }).click();
    await expect(rows).toHaveCount(few);

    await root.getByRole('button', { name: 'Browse agent directory' }).click();
    const search = root.getByRole('searchbox', { name: 'Find an agent' });
    await expect(search).toBeVisible({ timeout: 30_000 });
    const listed = root.locator('[data-registry-agent]');
    await expect(listed.first()).toBeVisible();
    await search.fill('zz-no-such-agent');
    await expect(listed).toHaveCount(0);
    await search.fill('');
    await root.getByRole('button', { name: 'Refresh directory' }).click();
    await expect(root.getByRole('button', { name: 'Refresh directory' })).toBeEnabled({ timeout: 30_000 });
    await expect(listed.first()).toBeVisible();
  });
});

test.describe('nothing installed', () => {
  test.use({ harnesses: 'none', acp: {} });

  test("an install card's Docs opens the vendor's page and Set location opens its path field", async ({ page, harness }) => {
    await captureExternal(harness);
    await page.getByRole('button', { name: 'Open profile menu' }).click();
    await settingsEntry(page).click();
    await page.locator('.settings-nav .side-row', { hasText: 'All agents' }).click();
    const cards = page.locator('.install-cards');
    if ((await page.locator('.install-fold').getAttribute('aria-expanded')) !== 'true') await page.locator('.install-fold').click();
    await cards
      .getByRole('button', { name: /^(Docs|Get it from)/ })
      .first()
      .click();
    await expect.poll(async () => (await openedExternal(harness)).at(-1)).toMatch(/^https:\/\//);
    // a first-class agent's location is on its own page
    await cards.locator('[data-install="codex"]').getByRole('button', { name: 'Set location…' }).first().click();
    await expect(cards).toHaveCount(0);
    await expect(page.locator('.settings-page')).toContainText('Codex');
  });
});
