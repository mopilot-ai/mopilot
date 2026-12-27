// A scheduled task's "Only run if" command in the real app: written in the dialog, Test shows its exit code and output without starting a chat, the saved task keeps it (and is MoPilot's alone, not the Codex app's), and Run now still starts the chat whatever the command says. Against the fake Codex.
import path from 'node:path';
import { test, expect, type Harness } from './fixtures/app';
import { createdTaskText } from './fixtures/tasks';
import { SYSTEM_THEME, shootBoth } from './fixtures/shoot';

test.use({ harnesses: 'both', seed: { uiState: SYSTEM_THEME } });

const stored = (h: Harness) => createdTaskText(path.join(h.dir, 'home', '.mopilot', 'automations'), 'Weekly finances update');

test('Only run if: Test, save, edit, and Run now ignores it', async ({ page, harness }) => {
  test.skip(process.platform === 'win32', 'the command is a POSIX shell line');
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  await page.getByRole('button', { name: 'Scheduled' }).first().click();
  await page.locator('.sched-template', { hasText: 'Weekly finances update' }).click();
  const dialog = page.getByRole('dialog', { name: 'Schedule a task' });
  await dialog.getByPlaceholder('Instructions...').fill('tidy up the notes folder');

  const field = dialog.getByRole('textbox', { name: 'Only run if' });
  await expect(field).toHaveAttribute('placeholder', /git status --porcelain/);
  await expect(dialog.getByText('Skips the run, and spends no tokens, when it exits non-zero.')).toBeVisible();
  await field.fill('echo nothing to do; exit 3');
  await dialog.getByRole('button', { name: 'Test', exact: true }).click();
  const result = dialog.getByTestId('sched-gate-result');
  await expect(result).toContainText('Exit 3: the run would be skipped');
  await expect(result).toContainText('nothing to do');
  await shootBoth(page, harness.app, 'only-run-if-skipped');
  // changing the command takes a result that is no longer about it away, with its room
  await field.fill('echo changes; exit 0');
  await expect(result).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Test', exact: true }).click();
  await expect(result).toContainText('Exit 0: the task would run');
  await dialog.getByRole('switch', { name: 'Add its output to the prompt' }).click();
  await shootBoth(page, harness.app, 'only-run-if-passes');
  await dialog
    .getByRole('button', { name: /^Save|Create|Schedule$/ })
    .last()
    .click();
  await expect(page.getByText('Scheduled task saved')).toBeVisible();

  // MoPilot's alone: the Codex app would run it without the command
  await expect.poll(() => stored(harness)).toContain('precheck = "echo changes; exit 0"');
  expect(stored(harness)).toContain('precheck_output = true');

  // Run now ignores the command
  await page.locator('.sched-row', { hasText: 'Weekly finances update' }).click();
  await page.getByRole('button', { name: 'Run now' }).click();
  await expect(
    page
      .getByRole('main')
      .getByText(/tidy up the notes folder/)
      .first(),
  ).toBeVisible();

  // editing shows what was saved; emptying the command removes the gate
  await page.getByRole('button', { name: 'Scheduled' }).first().click();
  await page.locator('.sched-row', { hasText: 'Weekly finances update' }).click();
  await page.getByRole('button', { name: 'Task actions' }).click();
  await page.getByRole('menuitem', { name: 'Edit' }).click();
  const edit = page.getByRole('dialog', { name: 'Schedule a task' });
  await expect(edit.getByRole('textbox', { name: 'Only run if' })).toHaveValue('echo changes; exit 0');
  await edit.getByRole('textbox', { name: 'Only run if' }).fill('');
  await edit.getByRole('button', { name: /^Save/ }).last().click();
  await expect.poll(() => stored(harness)).not.toContain('precheck');
});
