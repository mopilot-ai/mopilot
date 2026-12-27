// A Claude Code safety check asks in every mode, as tests/e2e/fixtures/fake-claude-asks.mjs (SAFETYASK) does like Claude Code 2.1.330:
// Full access answers it without a card (as Claude desktop does), and a mode that asks shows Claude Code's reason under the command's description.
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { openHarnessList } from './fixtures/harnessPicker';
import { SAFETY_REASON } from './fixtures/fake-turn-details.mjs';

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });

test.use({ harnesses: 'both' });

async function startClaude(page: Page, permission: 'full-access' | 'default') {
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  await openHarnessList(page);
  await page.locator('.hp-harnesses .hp-row', { hasText: 'Claude Code' }).click();
  await page.locator('.hp-models .menu-item', { hasText: 'Fake Sonnet' }).click();
  await page.getByRole('button', { name: 'Change permissions' }).click();
  await page.locator(`.perm-menu .perm-item.${permission}`).click();
  await composer(page).fill('SAFETYASK go');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
}

test('Full access answers a Claude Code safety check without a card', async ({ page, harness }) => {
  await startClaude(page, 'full-access');
  await expect(page.getByRole('main').getByText(/fake-claude: SAFETYASK go \[safety: allow\]/)).toBeVisible();
  await expect(page.locator('.approval-card')).toHaveCount(0);
  const turn = harness.claudeLog().find((e: any) => e.kind === 'turn' && e.text === 'SAFETYASK go') as any;
  expect(turn?.mode).toBe('bypassPermissions');
});

test("a safety-check card in a mode that asks shows Claude Code's reason under the command's description", async ({ page }) => {
  await startClaude(page, 'default');
  const card = page.locator('.approval-card');
  await expect(card.locator('.approval-message')).toHaveText('Rewrite basic picker tests and run');
  await expect(card.locator('.approval-why')).toHaveText(SAFETY_REASON);
  await page.screenshot({ path: test.info().outputPath('safety-ask-card.png') });

  await card.getByRole('button', { name: /Allow once/ }).click();
  await expect(page.getByRole('main').getByText(/fake-claude: SAFETYASK go \[safety: allow\]/)).toBeVisible();
});
