// Bug bash 2026-12-26: the buttons of MoMo’s shell (rail, side pane, sessions) and its Tasks panel rows, each with its result read.
// e2e-runner: nightly
import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from './fixtures/app';
import { codexCliLogin } from './fixtures/codexAccounts';
import { tapIpc } from './fixtures/ipcTap';
import { momoRow } from './fixtures/momo';
import { standaloneNewChat } from './fixtures/sidebar';

const env = { MOPILOT_MOMO_DEV: '1' };
const files = (d: Parameters<typeof codexCliLogin>[0]) => codexCliLogin(d);

const routines = { proactivity: 'default', quietHours: null };

test.describe('MoMo’s shell and Tasks panel', () => {
  test.use({
    harnesses: 'claude',
    env,
    seed: {
      files,
      uiState: {
        prefs: {
          momo: {
            onboarding: { done: true, step: 0 },
            routines,
            shell: true,
            channels: true,
            tasksPanel: true,
            sessions: true,
            suggestions: true,
          },
        },
      },
    },
  });

  test('rail, pane, sessions, task rows and suggestions', async ({ page, harness }) => {
    test.setTimeout(150_000);
    const prefs = () => JSON.parse(fs.readFileSync(path.join(harness.env.MOPILOT_USER_DATA!, 'ui-state.json'), 'utf8')).prefs?.momo;
    const composer = page.getByRole('textbox', {
      name: 'Message',
      exact: true,
    });
    await standaloneNewChat(page).click();
    await composer.fill('RUNCMD claude work');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    const card = page.locator('.approval-card');
    await expect(card).toBeVisible({ timeout: 30_000 });

    const now = Date.now();
    const row = (kind: string, state: string, tab: string, title: string) => ({
      id: `${kind}:${title}`,
      kind,
      tab,
      state,
      title,
      detail: null,
      at: null,
      dueAt: null,
      dueDay: null,
      ref: title,
      outcome: null,
      nextAt: null,
      paused: false,
    });
    const list = {
      ok: true,
      v: 2,
      now,
      paused: false,
      tasks: [
        row('loop', 'needs-you', 'active', 'Call the landlord'),
        row('run', 'review', 'active', 'Sum up the mail'),
        row('brief', 'failed', 'active', 'Morning brief'),
        row('run', 'done', 'resolved', 'Old report'),
        row('routine', 'scheduled', 'scheduled', 'Files check'),
      ],
    };
    const tasks = await tapIpc(harness, 'momoTasks:list', { value: list });
    const marks = await tapIpc(harness, 'momoTasks:mark', {
      value: { ok: true },
    });
    const brief = await tapIpc(harness, 'momoBrief:runNow', {
      value: { ok: false, error: 'No mail source.' },
    });
    const suggestion = (id: string) => ({
      id,
      title: `Suggestion ${id}`,
      why: 'why',
      source: 'Mail',
      step: 'step',
      channel: 'main',
      kind: 'reply',
      status: 'new',
      createdAt: now,
      expiresAt: now + 86_400_000,
      score: { urgency: 1, cost: 1, confidence: 1, novelty: 1, total: 4 },
    });
    await tapIpc(harness, 'momoSuggestions:list', {
      value: {
        ok: true,
        shown: 1,
        suggestions: [suggestion('a'), suggestion('b'), suggestion('c')],
      },
    });

    // the coding chat shows its approval card where the composer was, so MoMo is opened from the sidebar alone
    await momoRow(page).click();
    const shell = page.locator('[data-momo-shell]');
    const rail = shell.getByRole('navigation', { name: 'MoMo' });
    const openPane = (name: string) => shell.getByRole('button', { name, exact: true }).click();

    await openPane('Tasks');
    const pane = shell.getByRole('region', { name: 'Tasks', exact: true });
    const fact = (title: string) => pane.locator('[data-task]').filter({ hasText: title });
    await pane.getByRole('button', { name: 'New task' }).click();
    await expect(shell.getByRole('textbox', { name: 'Message', exact: true })).toBeFocused();

    const more = () => fact('Sum up the mail').getByRole('button', { name: 'More for Sum up the mail' }).click();
    const marked = (title: string, what: string) => marks.expectCall([`run:${title}`, what]);
    await fact('Sum up the mail').getByRole('button', { name: 'Mark as done', exact: true }).click();
    await marked('Sum up the mail', 'done');
    for (const [item, what] of [
      ['Mark as done', 'done'],
      ['Archive', 'archive'],
      ['Delete', 'delete'],
    ] as const) {
      await more();
      await page.getByRole('menuitem', { name: item, exact: true }).click();
      await marked('Sum up the mail', what);
    }
    await fact('Morning brief').getByRole('button', { name: 'Try again' }).click();
    await expect.poll(async () => (await brief.calls()).length).toBe(1);
    await expect(page.getByText('No mail source.')).toBeVisible();
    await fact('Call the landlord').getByRole('button', { name: 'Add to Calendar' }).click();
    await expect.poll(() => JSON.stringify(harness.claudeLog()), { timeout: 30_000 }).toContain('Call the landlord');
    const memory = rail.getByRole('button', { name: 'Memory', exact: true });
    await memory.click();
    await expect(memory).toHaveAttribute('aria-current', 'page');
    await more();
    await page.getByRole('menuitem', { name: 'Show in channel' }).click();
    await expect(memory).not.toHaveAttribute('aria-current', 'page');
    await expect(shell.getByRole('region', { name: 'Chat', exact: true })).toBeVisible();

    const tab = (name: RegExp) => pane.getByRole('tab', { name });
    await tab(/^Resolved/).click();
    await fact('Old report').getByRole('button', { name: 'Reopen' }).click();
    await marked('Old report', 'reopen');
    await tab(/^Up next/).click();
    await expect(pane.locator('[data-suggestion]')).toHaveCount(1);
    await pane.getByRole('button', { name: 'Show 2 more' }).click();
    await expect(pane.locator('[data-suggestion]')).toHaveCount(3);
    await tab(/^Scheduled/).click();
    await pane.getByRole('button', { name: 'Pause all' }).click();
    await expect.poll(() => prefs()?.paused).toBe(true);
    // a list that can't be read says so, and Try again reads it
    await tasks.once({ throws: 'locked' });
    await pane.getByRole('button', { name: 'Close' }).click();
    await openPane('Tasks');
    await expect(pane.getByRole('alert')).toContainText('Couldn’t read your tasks.');
    await pane.getByRole('button', { name: 'Try again' }).click();
    await expect(pane.getByRole('alert')).toHaveCount(0);

    await openPane('Sessions');
    await shell.getByRole('region', { name: 'Sessions', exact: true }).locator('[data-session-row]').click();
    await expect(card).toBeVisible();
    await expect(shell).toHaveCount(0);
    await momoRow(page).click();

    await rail.getByRole('button', { name: 'Everything' }).hover();
    await rail.getByRole('button', { name: 'Create channel or group' }).click();
    await page.getByRole('menuitem', { name: 'New channel', exact: true }).click();
    await expect(page.locator('.dialog').getByRole('textbox', { name: 'Name' })).toBeVisible();
    // Escape is the dialog's: the pane behind it stays
    await page.keyboard.press('Escape');
    await expect(page.locator('.dialog')).toHaveCount(0);
    await rail.locator('button[title="Accounts & billing"]').click();
    await expect(page.locator('.settings-title')).toHaveText(/Accounts/);
    await page.getByRole('button', { name: 'Back to app' }).click();
    await rail.getByRole('button', { name: 'Back to chats' }).click();
    await expect(shell).toHaveCount(0);
    await expect(standaloneNewChat(page)).toBeVisible();
  });
});
