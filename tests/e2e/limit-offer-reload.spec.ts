// An exhausted Claude Code subscription offers paid access once, and reloading MoPilot does not re-show that toast.
// e2e-covers: src/session/harness/billing.ts src/harness/limitOfferStore.ts
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect, type Dirs } from './fixtures/app';
import { openHarnessList } from './fixtures/harnessPicker';

const home = (page: Page) => page.getByRole('heading', { name: 'What should we build?' });

test.use({
  harnesses: 'claude',
  seed: {
    uiState: { prefs: { defaultHarness: 'claude', autoRouteNewChats: null } },
    files: (d: Dirs) => {
      fs.writeFileSync(path.join(d.claudeHome, '.fake-usage-full'), '');
      // Stored API key with subscription mode active so the exhausted subscription offers paid fallback.
      fs.writeFileSync(path.join(d.userData, 'claude-api-key'), 'sk-ant-test-reload-offer\n', { mode: 0o600 });
    },
  },
});

test('reloading MoPilot does not re-show an already-offered Claude Code subscription limit toast', async ({ page }) => {
  await expect(home(page)).toBeVisible();
  const offerButton = page.getByRole('button', { name: 'Continue with API key', exact: true });
  await expect(offerButton).toBeVisible({ timeout: 30_000 });

  const persisted = await page.evaluate(() => localStorage.getItem('mopilot.limitOffers'));
  expect(persisted, 'the offered window must be recorded in localStorage').toBeTruthy();

  await page.reload();
  await expect(home(page)).toBeVisible();

  // Wait for Claude detection and usage to settle after reload; the account still reads at its limit.
  await openHarnessList(page);
  await expect(page.locator('.hp-harnesses .hp-row', { hasText: 'Claude Code' }).getByText(/Limit reached/)).toBeVisible({
    timeout: 30_000,
  });

  await expect(offerButton).toHaveCount(0);
  await expect(page.getByText(/subscription limit/i)).toHaveCount(0);
});
