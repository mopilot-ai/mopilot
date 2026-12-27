// Accounts & billing's MoPilot buttons and run-out choice, settings search's clear button, the new chat page's project name, and what a Codex-only page offers without Codex.
// e2e-covers: src/components/pages/MoPilotSettings.tsx src/components/pages/HarnessSettings.tsx src/components/pages/Settings.tsx src/components/pages/Home.tsx src/components/pages/Login.tsx
// e2e-runner: nightly
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect, type Dirs } from './fixtures/app';
import { captureExternal } from './fixtures/externalUrls';
import { settingsEntry } from './fixtures/settings';

const faults = () => `${process.cwd()}/tests/e2e/fixtures/sweep-work-faults.cjs`;
const openBilling = async (page: Page) => {
  await page.locator('.sidebar-title').first().click();
  await settingsEntry(page).click();
  await page.locator('.side-row', { hasText: 'Accounts & billing' }).click();
};

test.describe('signed out of MoPilot', () => {
  test.use({
    harnesses: 'both',
    seed: {
      files: (dirs: Dirs) => {
        const at = path.join(dirs.home, 'projects/sweep-app');
        fs.mkdirSync(at, { recursive: true });
        fs.writeFileSync(
          path.join(dirs.userData, 'projects.json'),
          JSON.stringify({ projects: [{ id: 'p', name: 'Sweep app', path: at }] }),
        );
      },
    },
  });

  test('sweep-work: the project name opens its menu; sign-in cancels; the run-out choice is one agent’s; search clears', async ({
    page,
    harness,
  }) => {
    test.setTimeout(240_000);
    await expect(page.getByRole('heading', { name: /What should we/ })).toBeVisible();
    await page.locator('.project-row[aria-label="Sweep app"]').hover();
    await page.getByRole('button', { name: 'New chat in Sweep app' }).click();
    await page.locator('button.home-project').click();
    await expect(page.locator('.project-menu')).toBeVisible();
    await page.keyboard.press('Escape');

    await captureExternal(harness);
    await openBilling(page);
    const signIn = page.getByRole('main').getByRole('button', { name: 'Sign in', exact: true }).first();
    const mopilot = page.locator('.settings-row', { hasText: 'Sign in with Google or GitHub' });
    await mopilot.getByRole('button', { name: 'Sign in', exact: true }).click();
    const waiting = page.locator('.settings-row', { hasText: 'Finish signing in in your browser' });
    await waiting.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(mopilot).toBeVisible();
    await expect(signIn).toBeVisible();

    const fold = page.locator('details.acct-advanced', { has: page.locator('#billing-codex') });
    await fold.locator('summary').click();
    const codex = page.locator('#billing-codex');
    const select = codex.locator('.settings-row', { hasText: 'When every account runs out' }).getByRole('button');
    await expect(select).toHaveText('Ask to use paid access');
    await select.click();
    await page.getByRole('menuitemcheckbox', { name: 'Stop', exact: true }).click();
    await expect(select).toHaveText('Stop');
    const claudeFold = page.locator('details.acct-advanced', { has: page.locator('#billing-claude') });
    await claudeFold.locator('summary').click();
    await expect(page.locator('#billing-claude .settings-row', { hasText: 'When every account runs out' }).getByRole('button')).toHaveText(
      'Ask to use paid access',
    );

    const search = page.locator('.settings-nav').getByRole('textbox', { name: 'Search settings', exact: true });
    await search.fill('zzzz');
    await page.getByRole('button', { name: 'Clear search' }).click();
    await expect(search).toHaveValue('');
    await expect(page.locator('.side-row', { hasText: 'Accounts & billing' })).toBeVisible();
  });
});

test.describe('signed in to MoPilot', () => {
  test.use({
    harnesses: 'both',
    mainRequire: [faults()],
    seed: {
      userData: {
        'mopilot-auth.json': {
          v: 1,
          enc: 'plain',
          data: Buffer.from(
            JSON.stringify({ refreshToken: 'r', gatewayKey: 'gw-test', user: { email: 'credits@example.test' }, deviceId: 'd' }),
          ).toString('base64'),
        },
      },
    },
  });

  test('sweep-work: Manage account and Buy credits open their pages, Refresh asks, Sign out signs out', async ({ page, harness }) => {
    test.setTimeout(180_000);
    await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
    const opened = await captureExternal(harness);
    await openBilling(page);
    const main = page.getByRole('main');
    await main.getByRole('button', { name: 'Manage account' }).click();
    await expect.poll(async () => (await opened()).join()).toContain('/account');
    await main.getByRole('button', { name: 'Buy credits' }).first().click();
    await expect.poll(async () => (await opened()).join()).toContain('/credits');
    const reads = () => harness.app.evaluate(() => ((globalThis as any).__calls?.['mopilot:refresh'] ?? 0) as number);
    const before = await reads();
    await main.getByRole('button', { name: 'Refresh', exact: true }).first().click();
    await expect.poll(reads).toBeGreaterThan(before);
    await main.getByRole('button', { name: 'Sign out', exact: true }).first().click();
    await expect(main.getByText('Sign in with Google or GitHub')).toBeVisible({ timeout: 30_000 });
  });
});

test.describe('without Codex', () => {
  test.use({ harnesses: 'claude' });

  test('sweep-work: the Codex tab’s Install Codex opens its instructions', async ({ page, harness }) => {
    test.setTimeout(180_000);
    await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
    const opened = await captureExternal(harness);
    await page.getByRole('button', { name: 'Plugins' }).first().click();
    await page.locator('.ext-harness-tabs').getByRole('button', { name: 'Codex' }).click();
    await page.getByRole('button', { name: 'Install Codex' }).click();
    await expect.poll(async () => (await opened()).join()).toMatch(/^https:/);
  });
});

test.describe('Codex signed out', () => {
  test.use({ harnesses: 'both', env: { FAKE_CODEX_AUTH: 'signed-out' } });

  test('sweep-work: the Codex tab’s Sign in starts Codex’s sign-in', async ({ page, harness }) => {
    test.setTimeout(180_000);
    await captureExternal(harness);
    await page.getByRole('button', { name: 'Plugins' }).first().click({ timeout: 45_000 });
    await page.locator('.ext-harness-tabs').getByRole('button', { name: 'Codex' }).click();
    await page.getByRole('status').filter({ hasText: 'Needs Codex' }).getByRole('button', { name: 'Sign in' }).click();
    await expect.poll(() => harness.codexLog().some((e) => e.method === 'account/login/start')).toBe(true);
  });
});

test.describe('an account with no chats and no phone', () => {
  test.use({
    harnesses: 'codex',
    seed: {
      userData: {
        'mopilot-auth.json': {
          v: 1,
          enc: 'plain',
          data: Buffer.from(
            JSON.stringify({
              refreshToken: 'fake',
              gatewayKey: 'fake',
              user: { id: 'test-user', email: 'user@example.test' },
              deviceId: 'd',
            }),
          ).toString('base64'),
        },
      },
    },
    env: { MOPILOT_FLAGS: 'remote.enabled=1,host.codePair=0', MOPILOT_PHONE_DEV: '1', MOPILOT_RELAY_URL: 'ws://127.0.0.1:9' },
  });

  test('sweep-work: the new chat page’s Connect your phone opens pairing', async ({ page }) => {
    await page.getByRole('main').getByRole('button', { name: 'Connect your phone', exact: true }).click({ timeout: 45_000 });
    await expect(page.locator('.dialog', { hasText: 'Connect your phone' })).toBeVisible();
  });
});
