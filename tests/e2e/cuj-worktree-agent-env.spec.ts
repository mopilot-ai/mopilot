// e2e-covers: electron/platform/worktreeAgentEnv.cjs electron/harness/codexOutgoing.cjs electron/harness/claude/sessions.cjs
// CUJ worktree-agent-env (#6219): a chat started in a worktree gives its harness the worktree's variables, so the
// agent's own commands see them: Codex as the thread's shell_environment_policy.set, Claude Code in its session's
// environment. A chat in the project folder gets none.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { Page } from '@playwright/test';
import { test, expect, type Harness } from './fixtures/app';
import { openHarnessList } from './fixtures/harnessPicker';

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const sidebar = (page: Page) => page.getByRole('complementary');

async function pickRepo(page: Page, h: Harness) {
  const repo = path.join(h.dir, 'home', 'work', 'demo');
  fs.mkdirSync(repo, { recursive: true });
  fs.writeFileSync(path.join(repo, 'README.md'), 'demo\n');
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('-c', 'user.name=e2e', '-c', 'user.email=e2e@example.com', 'commit', '-q', '-m', 'init');
  await h.app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as any;
  }, repo);
  await sidebar(page).getByRole('button', { name: 'Add new project' }).click();
  await expect(sidebar(page).locator('.project-row', { hasText: 'demo' })).toBeVisible();
  return repo;
}

async function sendInWorktree(page: Page, fake: string) {
  await page.locator('label.ctx-check', { hasText: 'Worktree' }).click();
  await expect(page.locator('label.ctx-check input')).toBeChecked();
  await composer(page).fill('hello env');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('main').getByText(`${fake}: hello env`, { exact: true })).toBeVisible();
}

test.use({ harnesses: 'both' });

test("a Codex thread in a worktree carries the worktree's variables", async ({ page, harness }, info) => {
  await expect(composer(page)).toBeVisible();
  const repo = await pickRepo(page, harness);
  await sendInWorktree(page, 'fake-codex');
  const start = () =>
    harness
      .codexLog()
      .map((e: any) => e.msg ?? e)
      .find((m: any) => m.method === 'thread/start' && m.params?.cwd && m.params.cwd !== repo && m.params.cwd.endsWith('demo'));
  await expect.poll(() => !!start()).toBe(true);
  const { cwd, config } = start().params;
  expect(config['shell_environment_policy.set.MOPILOT_WORKSPACE_PATH']).toBe(cwd);
  expect(config['shell_environment_policy.set.CONDUCTOR_ROOT_PATH']).toBe(repo);
  expect(config['shell_environment_policy.set.MOPILOT_PORT']).toMatch(/^4\d{4}$/);
  await page.screenshot({ path: info.outputPath('worktree-env-codex.png') });
});

test("a Claude Code session in a worktree has the worktree's variables in its environment", async ({ page, harness }, info) => {
  await expect(composer(page)).toBeVisible();
  await pickRepo(page, harness);
  await openHarnessList(page);
  await page.locator('.hp-harnesses .hp-row', { hasText: 'Claude Code' }).click();
  await page.locator('.hp-models .menu-item', { hasText: 'Fake Sonnet' }).click();
  await page.keyboard.press('Escape');
  await sendInWorktree(page, 'fake-claude');
  const inWorktree = () =>
    harness.claudeLog().find((e) => e.kind === 'argv' && !!e.worktree?.path && e.worktree.path.includes(`${path.sep}worktrees${path.sep}`));
  await expect.poll(() => !!inWorktree()).toBe(true);
  const logged = inWorktree() as { cwd?: string; worktree: { path: string; port: string } };
  expect(logged.worktree.path).toBe(logged.cwd);
  expect(logged.worktree.port).toMatch(/^4\d{4}$/);
  await page.screenshot({ path: info.outputPath('worktree-env-claude.png') });
});
