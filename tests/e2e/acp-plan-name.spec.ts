// The plan an ACP agent names on its session reads with the product's name in front, as Claude's rows do ("Claude Max"):
// agy's bare "Starter" is "Antigravity Starter" on its account card in Settings and in the composer's picker.
import { test, expect } from './fixtures/app';
import { openHarnessList } from './fixtures/harnessPicker';
import { settingsEntry } from './fixtures/settings';

test.use({ harnesses: 'codex', acp: { antigravity: { sessionMeta: { antigravity: { tier: { name: 'Starter' } } } } } });

test("an agent's bare plan tier is shown with its product name", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1024, height: 682 });
  await page.locator('.sidebar-title').first().click();
  await settingsEntry(page).click();
  await page
    .locator('.settings-nav')
    .getByRole('button', { name: /^Antigravity/ })
    .click();
  const card = page.locator('[data-account="acp:antigravity"]');
  await expect(card).toContainText('Antigravity Starter', { timeout: 30_000 });
  await page.screenshot({ path: testInfo.outputPath('plan-account-card.png') });

  await page.locator('.side-row', { hasText: 'Back to app' }).click();
  await openHarnessList(page);
  await page.locator('.hp-harnesses .hp-row', { hasText: 'Antigravity' }).click();
  const model = page.locator('.hp-models .menu-item').first();
  if (await model.count()) await model.click();
  const account = page.locator('.effort-pop .hp-account');
  if (!(await account.isVisible())) await page.getByRole('button', { name: 'Select model' }).click();
  await expect(account).toContainText('Antigravity Starter');
  await page.screenshot({ path: testInfo.outputPath('plan-picker-row.png') });
});
