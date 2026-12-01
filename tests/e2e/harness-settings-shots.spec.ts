// Screenshots of Settings → each harness page (Overview, Extensions, Advanced) and All agents, for the visual review of
// the harness settings frame: Codex, Claude Code and basic harnesses (Antigravity, opencode, Kimi) side by side.
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { settingsEntry } from './fixtures/settings';
import { shoot } from './fixtures/shoot';

// needs a Mac, so the PR check runs it on its macOS runner (scripts/e2e-select.mjs MAC_ONLY_SPEC)
test.skip(process.platform !== 'darwin', 'a basic harness is admitted only with sage-mcp, which builds only on macOS');

const MODELS = {
  id: 'model',
  name: 'Model',
  category: 'model',
  type: 'select',
  currentValue: 'opencode/big-pickle',
  options: [
    { value: 'opencode/big-pickle', name: 'OpenCode/Big Pickle' },
    { value: 'anthropic/claude-sonnet', name: 'Anthropic/Claude Sonnet 5.5' },
  ],
};

test.use({
  harnesses: 'both',
  acp: { antigravity: {}, opencode: { configOptions: [MODELS] }, kimi: {} },
});

async function openSettings(page: Page) {
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.locator('.sidebar-title').first().click();
  await settingsEntry(page).click();
  await expect(page.locator('.settings-nav .side-row').first()).toBeVisible();
}
const navRow = (page: Page, label: string) =>
  page.locator('.settings-nav .side-row', { has: page.locator('.side-row-label', { hasText: new RegExp(`^${label}$`) }) });

/** Every tab of one harness's page, each shot to its own file. */
async function shootTabs(page: Page, name: string) {
  const tabs = page.locator('.settings-tabs');
  for (const tab of ['Overview', 'Extensions', 'Advanced']) {
    await tabs.getByText(tab, { exact: true }).click();
    // what a tab reads from its harness settles before the shot
    await page.waitForTimeout(800);
    await shoot(page, `${name}-${tab.toLowerCase()}`, { fullPage: true });
  }
}

test('harness pages and All agents', async ({ page }) => {
  await openSettings(page);
  await navRow(page, 'All agents').click();
  await expect(page.locator('[data-harness-row="codex"]')).toBeVisible();
  // the basic ones are admitted once their fakes answered
  await expect(page.locator('[data-harness-row="acp:opencode"]')).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1500);
  await shoot(page, 'all-agents', { fullPage: true });

  await navRow(page, 'Codex').click();
  await expect(page.locator('.harness-head-title')).toHaveText('Codex');
  await shootTabs(page, 'codex');

  await navRow(page, 'Claude Code').click();
  await expect(page.locator('.harness-head-title')).toHaveText('Claude Code');
  await shootTabs(page, 'claude');

  for (const [id, label] of [
    ['antigravity', 'Antigravity'],
    ['opencode', 'opencode'],
    ['kimi', 'Kimi Code'],
  ]) {
    await navRow(page, label).click();
    await expect(page.locator(`[data-harness="${id}"] .harness-head-title`)).toHaveText(label);
    await shootTabs(page, id);
  }
});
