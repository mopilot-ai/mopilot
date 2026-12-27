// Settings → Archived chats says nothing about a Codex the person never installed, and still says so (with Retry) when Codex is installed but won't start (#6482).
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { settingsEntry } from './fixtures/settings';
import { sent, spy } from './fixtures/standIpc';
import { shootBoth, SYSTEM_THEME } from './fixtures/shoot';

async function openArchived(page: Page) {
  await page.locator('.sidebar-title').first().click();
  await settingsEntry(page).click();
  await page.locator('.side-row', { hasText: 'Archived chats' }).click();
  await expect(page.getByText('No archived chats').or(page.getByRole('alert'))).toBeVisible();
}

test.describe('no Codex installed', () => {
  test.use({ harnesses: 'claude', seed: { uiState: SYSTEM_THEME } });

  test('the archive page has no line about Codex', async ({ harness }) => {
    const page = harness.page;
    await openArchived(page);
    await expect(page.getByText('No archived chats')).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect(page.getByText(/Codex/)).toHaveCount(0);
    await shootBoth(page, harness.app, 'archived-no-codex');
  });
});

test.describe('Codex installed but it quits as it starts', () => {
  test.use({ harnesses: 'codex', env: { FAKE_CODEX_QUIT_ON_START: '1' }, seed: { uiState: SYSTEM_THEME } });

  test('the archive page still says it could not load the Codex chats, with Retry', async ({ harness }) => {
    const page = harness.page;
    await openArchived(page);
    await expect(page.getByRole('alert')).toContainText("Couldn't load the archived Codex chats");
    await expect(page.getByRole('alert').getByRole('button', { name: 'Retry' })).toBeVisible();
    await shootBoth(page, harness.app, 'archived-codex-not-connected');
    // Retry starts Codex again, and the page still says why it could not
    await spy(harness, ['codex:restart']);
    await page.getByRole('alert').getByRole('button', { name: 'Retry' }).click();
    await expect.poll(async () => (await sent(harness, 'codex:restart')).length).toBeGreaterThan(0);
    await expect(page.getByRole('alert')).toContainText("Couldn't load the archived Codex chats");
  });
});
