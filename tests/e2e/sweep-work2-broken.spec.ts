// What an agent that cannot run offers: Settings on its Welcome row, Retry on a page that needs it, Re-check on a sign-in that has waited.
// e2e-covers: src/components/pages/Welcome.tsx src/components/pages/WelcomeAgents.tsx src/components/pages/Login.tsx
import fs from 'node:fs';
import { test, expect } from './fixtures/app';
import { agentRow, welcomeHeading } from './fixtures/welcome';

const welcomeFirst = { uiState: { prefs: { welcomeDone: false } } };

test.describe('a Codex too old to run', () => {
  test.use({ harnesses: 'codex', env: { FAKE_CODEX_VERSION: '0.1.0' }, seed: welcomeFirst });

  test('sweep-work: its Welcome row’s Settings opens its advanced settings', async ({ page }) => {
    await expect(welcomeHeading(page)).toBeVisible({ timeout: 45_000 });
    await agentRow(page, 'Codex').getByRole('button', { name: 'Settings', exact: true }).click();
    await expect(page.locator('.segmented button.on', { hasText: 'Advanced' })).toBeVisible();
  });
});

test.describe('a Codex that does not start', () => {
  test.use({ harnesses: 'both', env: { FAKE_CODEX_FAIL: 'initialize' } });

  test('sweep-work: the Plugins page’s Retry starts it again', async ({ page, harness }) => {
    test.setTimeout(120_000);
    await page.getByRole('button', { name: 'Plugins' }).first().click();
    await page.locator('.ext-harness-tabs').getByRole('button', { name: 'Codex' }).click();
    const note = page.getByRole('status').filter({ hasText: 'Needs Codex' });
    const retry = note.getByRole('button', { name: 'Retry', exact: true });
    await expect(retry).toBeVisible({ timeout: 45_000 });
    // pressed while Codex still fails: it is asked to start once more, and only a press says that it tried
    const starts = () => harness.codexLog().filter((e) => e.method === 'initialize').length;
    const before = starts();
    await retry.click();
    await expect(page.getByText("Codex still couldn't start.")).toBeVisible({ timeout: 45_000 });
    expect(starts()).toBeGreaterThan(before);
    await expect(retry).toBeVisible({ timeout: 45_000 });
    fs.writeFileSync(`${harness.dir}/fake-codex.jsonl.unfail`, '');
    // from here on whatever else in the app needs Codex starts it too, and the button is gone before this press lands
    await retry.click({ timeout: 10_000 }).catch(() => {});
    await expect(note).toHaveCount(0, { timeout: 45_000 });
  });
});

test.describe('an agent whose sign-in has waited', () => {
  test.use({
    harnesses: 'none',
    mainRequire: [`${process.cwd()}/tests/e2e/fixtures/sweep-work-faults.cjs`],
    acp: { kimi: { needsAuth: true, authMethods: [{ id: 'kimi-login', name: 'Login with Kimi', description: 'Sign in to Kimi' }] } },
    seed: welcomeFirst,
  });

  test('sweep-work: its row offers Re-check, which asks the agent again', async ({ page, harness }) => {
    test.setTimeout(150_000);
    await expect(welcomeHeading(page)).toBeVisible({ timeout: 45_000 });
    const row = agentRow(page, 'Kimi Code');
    await row.getByRole('button', { name: 'Sign in', exact: true }).click();
    const asked = () => harness.app.evaluate(() => ((globalThis as any).__calls?.['acp:recheck'] ?? 0) as number);
    const again = row.getByRole('button', { name: 'Re-check', exact: true });
    await expect(again).toBeVisible({ timeout: 45_000 });
    const before = await asked();
    await again.click();
    await expect.poll(asked).toBeGreaterThan(before);
  });
});
