// Snooze in the sidebar: a chat's menu snoozes it for an hour, it leaves Recents for the collapsed Snoozed row, and Bring back returns it.
import { test, expect } from './fixtures/app';
import { SYSTEM_THEME, shootBoth } from './fixtures/shoot';

const ID = '019c0000-0000-7000-8000-000000000091';
const OTHER = '019c0000-0000-7000-8000-000000000092';

test.use({
  harnesses: 'codex',
  env: { MOPILOT_FLAGS: 'molly=0' },
  seed: {
    codexThreads: [
      { id: ID, name: 'Snooze me', turns: ['A saved chat'] },
      { id: OTHER, name: 'Stay in the list', turns: ['Another chat'] },
    ],
    uiState: { summaryOpen: true, prefs: SYSTEM_THEME.prefs },
  },
});

test('Snooze moves a chat to the Snoozed row and Bring back returns it to Recents', async ({ harness }) => {
  const page = harness.page;
  await page.setViewportSize({ width: 1024, height: 682 });
  const sidebar = page.getByRole('complementary');
  const recents = sidebar.locator('.sidebar-section').filter({ has: page.getByRole('button', { name: 'Recents', exact: true }) });
  const row = recents.locator(`[data-sidebar-chat="${ID}"]`);
  await expect(row).toBeVisible();
  await row.hover();
  await row.getByRole('button', { name: 'More options', exact: true }).click();
  const menu = page.getByRole('menu');
  await menu.getByRole('menuitem', { name: 'Snooze' }).hover();
  await page.getByRole('menuitem', { name: '1 hour', exact: true }).click();
  await expect(page.getByText(/^Snoozed until /)).toBeVisible();
  await expect(recents.locator(`[data-sidebar-chat="${ID}"]`)).toHaveCount(0);
  await expect(recents.locator(`[data-sidebar-chat="${OTHER}"]`)).toBeVisible();
  const snoozed = sidebar.locator('[data-snoozed-section]');
  await expect(snoozed).toContainText('Snoozed');
  await snoozed.locator('.side-label').click();
  const snoozedRow = snoozed.locator(`[data-sidebar-chat="${ID}"]`);
  await expect(snoozedRow).toBeVisible();
  await expect(snoozedRow.locator('.snoozed-until')).toBeVisible();
  await shootBoth(page, harness.app, 'snooze-sidebar');
  await snoozedRow.hover();
  await snoozedRow.getByRole('button', { name: 'More options', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Snooze' }).hover();
  await page.getByRole('menuitem', { name: 'Bring back', exact: true }).click();
  await expect(recents.locator(`[data-sidebar-chat="${ID}"]`)).toBeVisible();
  await expect(sidebar.locator('[data-snoozed-section]')).toHaveCount(0);
});
