// A chat that sets a scheduled task's "Only run if" through MoPilot's tools, against the fake Claude Code: in Ask mode the card shows the whole command and its folder, Deny makes no task, Allow makes it; then the task's page folds the check's skips in a row into one row beside the run that started, and the dialog shows the field.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { createdTaskFile, createdTaskText } from './fixtures/tasks';
import { SYSTEM_THEME, shootBoth } from './fixtures/shoot';

test.use({ harnesses: 'claude', seed: { uiState: SYSTEM_THEME } });

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const NAME = 'Nightly build check';
/** A command far longer than a card line: the card shows all of it, wrapped. */
const COMMAND = `cd "$PWD" && test -n "$(git status --porcelain 2>/dev/null)" || test -f ./needs-build.flag # ${'checks that something changed since the last build before spending a run on it. '.repeat(3).trim()}`;

test('a chat in Ask mode proposes “Only run if”: the card shows the whole command and its folder, Deny makes no task, Allow makes it, and the history folds the skips', async ({
  page,
  harness,
}) => {
  test.skip(process.platform === 'win32', 'the command is a POSIX shell line');
  const folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'only-run-if-')));
  const automations = path.join(harness.dir, 'home', '.mopilot', 'automations');
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  // a shell command in Ask mode asks, so this tool asks too (Full access would not)
  await page.getByRole('button', { name: 'Change permissions' }).click();
  await page.locator('.perm-menu .menu-item', { hasText: 'Ask for approval' }).click();
  await expect(page.getByRole('button', { name: 'Change permissions' })).toHaveText('Ask for approval');
  const call = `CUCALL create_scheduled_task ${JSON.stringify({
    name: NAME,
    prompt: 'Build it and report what failed.',
    schedule: 'FREQ=WEEKLY;BYDAY=MO;BYHOUR=9;BYMINUTE=0',
    cwd: folder,
    only_run_if: COMMAND,
  })}`;
  const send = async () => {
    await composer(page).fill(call);
    await expect(composer(page)).toHaveText(call);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
  };
  const card = page.locator('.approval-card[data-kind="scheduleGate"]');

  await send();
  await expect(card).toBeVisible({ timeout: 30_000 });
  await expect(card.getByTestId('schedule-gate-command')).toHaveText(COMMAND);
  await expect(card.getByTestId('schedule-gate-folder')).toHaveText(`In ${folder}`);
  await expect(card.getByRole('button', { name: /^Allow/ })).toBeVisible();
  await shootBoth(page, harness.app, 'only-run-if-card');
  await card.getByRole('button', { name: /^Deny/ }).click();
  await expect(
    page
      .getByRole('main')
      .getByText(/did not allow that “Only run if” command/)
      .first(),
  ).toBeVisible({ timeout: 30_000 });
  expect(createdTaskText(automations, NAME), 'Deny makes no task').toBe('');

  await send();
  await expect(card).toBeVisible({ timeout: 30_000 });
  await card.getByRole('button', { name: /^Allow/ }).click();
  await expect(
    page
      .getByRole('main')
      .getByText(/"onlyRunIf"/)
      .first(),
  ).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => createdTaskText(automations, NAME)).toContain('precheck_sig = "');
  expect(createdTaskText(automations, NAME)).toMatch(new RegExp(`cwds = \\[ ?"${folder}" ?\\]`));

  // the task's runs: one that started, then 37 the check skipped (the last with another exit code)
  const file = createdTaskFile(automations, NAME);
  const id = path.basename(path.dirname(file));
  const ledger = path.join(harness.dir, 'home', '.mopilot', 'automation-runs', id);
  fs.mkdirSync(ledger, { recursive: true });
  const record = (at: number, fields: object) =>
    fs.writeFileSync(path.join(ledger, `${at}.json`), JSON.stringify({ taskId: id, scheduledFor: at, ...fields }));
  const start = Date.now() - 4 * 3600_000;
  record(start, { status: 'started', chatId: 'seeded-chat', harness: 'claude' });
  for (let i = 1; i <= 37; i += 1) record(start + i * 300_000, { status: 'skipped', reason: `gate-exit:${i === 37 ? 2 : 1}` });

  await page.getByRole('button', { name: 'Scheduled' }).first().click();
  await page.locator('.sched-row', { hasText: NAME }).click();
  const detail = page.locator('.task-detail');
  await expect(detail.locator('.sched-run')).toHaveCount(2);
  await expect(detail.locator('.sched-run').first()).toContainText('Skipped 37 times');
  await expect(detail.locator('.sched-run').first()).toContainText('“Only run if” exited 2');
  await expect(detail.locator('.sched-run').nth(1)).toContainText('Ran');
  await shootBoth(page, harness.app, 'only-run-if-history');

  await page.getByRole('button', { name: 'Task actions' }).click();
  await page.getByRole('menuitem', { name: 'Edit' }).click();
  const dialog = page.getByRole('dialog', { name: 'Schedule a task' });
  await expect(dialog.getByRole('textbox', { name: 'Only run if' })).toHaveValue(COMMAND);
  await shootBoth(page, harness.app, 'only-run-if-dialog');
});
