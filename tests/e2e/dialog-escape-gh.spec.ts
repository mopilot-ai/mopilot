// Two presses that led nowhere: Escape in a dialog that lost the keyboard to a click on its own text, and pages that ask the GitHub CLI of a
// person who never signed in to it.
// e2e-runner: nightly
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, sendAppCommand } from './fixtures/app';
import { addSweepProject, chat } from './fixtures/panelSweep';
import { openSettingsSection, settingsEntry } from './fixtures/settings';
import { pickSidebarMenuItem } from './fixtures/sidebar';

test.describe('a question in Settings', () => {
  test.skip(process.platform === 'win32', 'automatic cleanup is off there');
  test.use({ harnesses: 'claude' });

  test('closes on Escape after a click on its text, and Settings stays', async ({ page }) => {
    await page.locator('.sidebar-title').first().click();
    await settingsEntry(page).click();
    await openSettingsSection(page, 'git');
    await page.getByRole('switch', { name: 'Branch merged' }).click();
    const question = page.getByRole('alertdialog');
    await question.locator('p').first().click();
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(question).toHaveCount(0);
    await expect(page.getByText('Automatic cleanup', { exact: true })).toBeVisible();
  });
});

test.describe('a GitHub CLI that was never signed in to', () => {
  const BIN = fs.mkdtempSync(path.join(os.tmpdir(), 'mopilot-no-gh-'));
  const ASKED = path.join(BIN, 'asked');
  fs.writeFileSync(
    path.join(BIN, 'gh'),
    `#!/bin/sh\necho "$*" >> '${ASKED}'\necho 'To get started with GitHub CLI, please run:  gh auth login' >&2\nexit 4\n`,
    { mode: 0o755 },
  );
  test.use({ harnesses: 'claude', shellPath: [BIN] });
  test.afterAll(() => fs.rmSync(BIN, { recursive: true, force: true }));

  test('Changes claims no pull request, and Code Review says what to do', async ({ page, harness }) => {
    await addSweepProject(harness, false);
    await chat(page);
    await sendAppCommand(harness, 'open-changes');
    const changes = page.locator('.changes-pane');
    await expect(changes).toBeVisible();
    const asked = () => (fs.existsSync(ASKED) ? fs.readFileSync(ASKED, 'utf8') : '');
    await expect.poll(asked).toContain('pr view --json url,state\n');
    // the pane has its answer by now
    await page.waitForTimeout(1500);
    await expect(changes.getByRole('alert')).toHaveCount(0);
    await pickSidebarMenuItem(page, 'Code Review');
    await expect(page.getByRole('alert')).toHaveText('GitHub CLI isn’t signed in. Run `gh auth login` in a terminal. Retry');
  });
});
