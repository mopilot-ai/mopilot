// A scheduled task runs with the agent and folder it shows, for each of the four agents, and Run now pressed twice starts one run.
// e2e-covers: src/components/pages/scheduled/TaskDetail.tsx src/components/pages/scheduled/ScheduleDialog.tsx
// e2e-runner: nightly
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { claudeChatMessages, claudeChatProcesses } from './fixtures/claudeChat';

// the hidden session that writes the chat's title quotes the message too (shared/title.mjs)
const TITLE_ASK = 'as a short chat title';
test.use({ harnesses: 'both', acp: { opencode: {}, antigravity: {} } });

async function pick(page: Page, label: string, option: string) {
  await page.getByRole('dialog', { name: 'Schedule a task' }).getByRole('button', { name: label }).click();
  await page
    .getByRole('menuitemcheckbox')
    .filter({ has: page.locator('.menu-title', { hasText: new RegExp(`^${option}$`) }) })
    .or(page.getByRole('menuitemcheckbox', { name: option, exact: true }))
    .click();
}

for (const agent of ['Codex', 'Claude Code', 'opencode', 'Antigravity']) {
  test(`sweep-work: a scheduled task runs once on ${agent}, in its folder`, async ({ page, harness }) => {
    test.setTimeout(180_000);
    await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
    await page.getByRole('button', { name: 'Scheduled' }).first().click();
    await page.locator('.sched-template', { hasText: 'Weekly finances update' }).click();
    const dialog = page.getByRole('dialog', { name: 'Schedule a task' });
    const prompt = `sweep run on ${agent}`;
    await dialog.getByPlaceholder('Instructions...').fill(prompt);
    await dialog.getByRole('button', { name: 'Advanced' }).click();
    await pick(page, 'Run with', agent);
    await expect(dialog.getByRole('switch', { name: 'Run in a new worktree' })).toHaveAttribute('aria-checked', 'false');
    await dialog.getByRole('switch', { name: 'Start each run in new chat' }).click();
    await dialog
      .getByRole('button', { name: /^Save|Create|Schedule$/ })
      .last()
      .click();
    await expect(page.getByText('Scheduled task saved')).toBeVisible();
    const detail = page.locator('.task-detail');
    await expect(detail.locator('.auto-meta')).toContainText(agent);

    await page.getByRole('button', { name: 'Run now' }).dblclick();
    await expect(page.getByRole('main').getByText(prompt).first()).toBeVisible({ timeout: 60_000 });
    await page.getByRole('button', { name: 'Scheduled' }).first().click();
    await page.locator('.sched-row', { hasText: 'Weekly finances update' }).click();
    await expect(detail.locator('.sched-run')).toHaveCount(1);
    await detail.getByRole('button', { name: 'Open chat' }).click();

    // what the agent itself received: its folder, and the prompt once
    const home = fs.realpathSync(path.join(harness.dir, 'home'));
    // what each agent received: the prompt exactly once, in the home folder
    const id = agent === 'opencode' ? 'opencode' : agent === 'Antigravity' ? 'antigravity' : null;
    const mine = (l: unknown) => JSON.stringify(l).includes(prompt) && !JSON.stringify(l).includes(TITLE_ASK);
    const sent = () =>
      id
        ? harness.acpLog(id).filter((l) => l.kind === 'in' && l.msg?.method === 'session/prompt' && mine(l)).length
        : agent === 'Codex'
          ? harness.codexLog().filter((l) => l.method === 'turn/start' && mine(l)).length
          : claudeChatMessages(harness).filter(mine).length;
    await expect.poll(sent).toBe(1);
    const cwds = id
      ? harness
          .acpLog(id)
          .filter((l) => l.kind === 'in' && l.msg?.method === 'session/new' && !l.msg.params.cwd.includes('mopilot-acp-probe-'))
          .map((l) => l.msg.params.cwd as string)
      : agent === 'Codex'
        ? harness
            .codexLog()
            .filter((l) => l.method === 'thread/start' && !(l.params as any)?.ephemeral)
            .map((l) => (l.params as any).cwd as string)
        : harness
            .claudeLog()
            .filter((l: any) => l.kind === 'argv' && claudeChatProcesses(harness).has(l.pid) && l.cwd)
            .map((l: any) => l.cwd as string);
    expect(cwds.length).toBeGreaterThan(0);
    expect(new Set(cwds.map((c) => fs.realpathSync(c)))).toEqual(new Set([home]));
  });
}
