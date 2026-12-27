// The Scheduled page's smaller buttons: the scheduler notice off and on, every way out of the task dialog, and the chat a task was set up in.
// e2e-covers: src/components/pages/Scheduled.tsx src/components/pages/scheduled/TaskDetail.tsx src/components/pages/scheduled/ScheduleDialog.tsx
// e2e-runner: nightly
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';

test.use({ harnesses: 'claude' });

const open = async (page: Page) => {
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  await page.getByRole('button', { name: 'Scheduled' }).first().click();
};
const template = (page: Page) => page.locator('.sched-template', { hasText: 'Weekly finances update' }).click();

test('sweep-work: the scheduler turns off and on, and the task dialog closes four ways without saving', async ({ page }) => {
  test.setTimeout(180_000);
  await open(page);
  const notice = page.locator('.sched-notice');
  await notice.getByRole('button', { name: 'Turn off' }).click();
  await expect(notice).toContainText('The scheduler is off');
  await notice.getByRole('button', { name: 'Turn on' }).click();
  await expect(notice).toContainText('Scheduled tasks run while MoPilot is open');

  const dialog = page.getByRole('dialog', { name: 'Schedule a task' });
  for (const leave of [
    () => dialog.getByRole('button', { name: 'Cancel', exact: true }).click(),
    () => dialog.getByRole('button', { name: 'Close dialog' }).click(),
    () => page.keyboard.press('Escape'),
    () => page.mouse.click(5, 300),
  ]) {
    await template(page);
    await expect(dialog).toBeVisible();
    await leave();
    await expect(dialog).toHaveCount(0);
  }
  await expect(page.getByRole('complementary').getByText('No scheduled tasks')).toBeVisible();

  // a task's own page says the scheduler is off, and turns it on
  await template(page);
  await dialog.getByPlaceholder('Instructions...').fill('sweep off');
  await dialog.getByRole('button', { name: 'Create', exact: true }).click();
  const detail = page.locator('.task-detail');
  await expect(detail).toBeVisible();
  await page.locator('.sidebar').getByText('New task').click();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.locator('.sched-row').first().click();
  await expect(detail.locator('.sched-off')).toHaveCount(0);
});

test('sweep-work: a task created while the scheduler is off says so on its page, and Turn on clears it', async ({ page }) => {
  test.setTimeout(180_000);
  await open(page);
  await page.locator('.sched-notice').getByRole('button', { name: 'Turn off' }).click();
  await template(page);
  const dialog = page.getByRole('dialog', { name: 'Schedule a task' });
  await dialog.getByPlaceholder('Instructions...').fill('sweep off');
  await dialog.getByRole('button', { name: 'Create', exact: true }).click();
  const off = page.locator('.task-detail .sched-off');
  await expect(off).toContainText('The scheduler is off');
  await off.getByRole('button', { name: 'Turn on' }).click();
  await expect(off).toHaveCount(0);
});

test('sweep-work: a task set up in a chat leads back to that chat', async ({ page }) => {
  test.setTimeout(180_000);
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  const folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sweep-made-')));
  await page.getByRole('button', { name: 'Change permissions' }).click();
  await page.locator('.perm-menu .menu-item', { hasText: 'Full access' }).click();
  const call = `CUCALL create_scheduled_task ${JSON.stringify({ name: 'Made in chat', prompt: 'Report.', schedule: 'FREQ=WEEKLY;BYDAY=MO;BYHOUR=9;BYMINUTE=0', cwd: folder })}`;
  const composer = page.getByRole('textbox', { name: 'Message', exact: true });
  await composer.fill(call);
  await expect(composer).toHaveText(call);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(
    page
      .getByRole('main')
      .getByText(/Made in chat/)
      .last(),
  ).toBeVisible({ timeout: 45_000 });
  await page.getByRole('button', { name: 'Scheduled' }).first().click();
  await page.locator('.sched-row', { hasText: 'Made in chat' }).click({ timeout: 45_000 });
  await page.locator('.sched-made-in').click();
  await expect(composer).toBeVisible();
  await expect(page.getByRole('main')).toContainText('CUCALL create_scheduled_task');
});
