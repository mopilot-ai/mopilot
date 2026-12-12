// e2e-covers: electron/platform/worktreeCleanup.cjs src/store/worktreeCleanup.ts src/components/pages/settings/WorktreeCleanup.tsx src/components/pages/settings/Git.tsx
// CUJ worktree-cleanup (#6219): Settings → Git lists the worktrees with what deleting each would lose, never offers one a
// chat works in or one MoPilot didn't make, takes a second confirm for local work, keeps everything when the cleanup
// script fails or something changed meanwhile, and keeps every branch.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { Page } from '@playwright/test';
import { test, expect, type Harness } from './fixtures/app';
import { settingsEntry } from './fixtures/settings';

test.skip(process.platform === 'win32', 'the cleanup script here is POSIX shell');
test.use({ harnesses: 'codex' });

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const sidebar = (page: Page) => page.getByRole('complementary');
const dialog = (page: Page) => page.getByRole('alertdialog');

async function openGit(page: Page) {
  await page.locator('.sidebar-title').first().click();
  await settingsEntry(page).click();
  await page.locator('.side-row', { hasText: 'Git', hasNotText: 'GitHub' }).click();
}

async function project(page: Page, h: Harness) {
  const repo = path.join(h.dir, 'home', 'work', 'demo');
  const gate = path.join(h.dir, 'cleanup-ok');
  fs.mkdirSync(path.join(repo, '.codex', 'environments'), { recursive: true });
  fs.writeFileSync(
    path.join(repo, '.codex', 'environments', 'environment.toml'),
    `version = 1\nname = "demo"\n[setup]\nscript = ""\n[cleanup]\nscript = 'test -f "${gate}"'\n`,
  );
  fs.writeFileSync(path.join(repo, '.gitignore'), '.env\n');
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=e2e', '-c', 'user.email=e2e@example.com', ...args], { cwd: repo }).toString();
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-q', '-m', 'init');
  await h.app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as any;
  }, repo);
  await sidebar(page).getByRole('button', { name: 'Add new project' }).click();
  await expect(sidebar(page).locator('.project-row', { hasText: 'demo' })).toBeVisible();
  return { repo, git, gate };
}

const rootOf = (h: Harness) => path.join(h.dir, 'home', '.mopilot', 'worktrees');

/** A worktree as MoPilot makes one: <root>/<id>/<name> with the holder's marker (none for one made by hand). */
function worktree(h: Harness, repo: string, id: string, branch: string, marked = true) {
  const dir = path.join(rootOf(h), id, path.basename(repo));
  execFileSync('git', ['worktree', 'add', '-q', '-b', branch, dir], { cwd: repo });
  if (marked) fs.writeFileSync(path.join(rootOf(h), id, '.mopilot-worktree.json'), JSON.stringify({ repo, branch, createdAt: Date.now() }));
  return dir;
}

test('worktrees are listed with what would be lost, and only confirmed, unchanged ones are deleted', async ({ page, harness }, info) => {
  const shot = (name: string) => page.screenshot({ path: info.outputPath(`${name}.png`) });
  await expect(composer(page)).toBeVisible();
  const { repo, git, gate } = await project(page, harness);

  await openGit(page);
  await expect(page.getByText('No worktrees yet')).toBeVisible();
  await shot('cleanup-1-empty');
  await page.locator('.side-row', { hasText: 'Back to app' }).click();

  // a chat of the app's own, working in its worktree
  const box = page.locator('label.ctx-check input');
  if (!(await box.isChecked())) await page.locator('label.ctx-check', { hasText: 'Worktree' }).click();
  await composer(page).fill('busy');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('main').getByText('fake-codex: busy', { exact: true })).toBeVisible();

  const clean = worktree(harness, repo, 'aaaa', 'tidy');
  const dirty = worktree(harness, repo, 'bbbb', 'try-cache');
  fs.writeFileSync(path.join(dirty, 'notes.txt'), 'keep?');
  fs.writeFileSync(path.join(dirty, '.env'), 'SECRET=1');
  const hand = worktree(harness, repo, 'cccc', 'hand-made', false);

  await openGit(page);
  const row = (name: string) => page.locator('.settings-row', { hasText: ` · ${name}` });
  const pick = (name: string) => row(name).getByRole('checkbox');
  await expect(row('tidy')).toContainText('Nothing to lose');
  await expect(row('try-cache')).toContainText('1 uncommitted file · .env');
  await expect(row('hand-made')).toContainText('Not created by MoPilot');
  await expect(pick('hand-made')).toBeDisabled();
  const busy = page.locator('.settings-row', { hasText: 'In use by' });
  await expect(busy.getByRole('checkbox')).toBeDisabled();
  await shot('cleanup-2-list');

  // local work takes a second confirm, and a failing cleanup script keeps it
  await pick('try-cache').check();
  await page.getByRole('button', { name: 'Delete 1 worktree…' }).click();
  await expect(dialog(page)).toContainText('Branches are kept.');
  await shot('cleanup-3-confirm');
  await dialog(page).getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(dialog(page)).toContainText('Local work will be lost');
  await shot('cleanup-4-lose');
  await dialog(page).getByRole('button', { name: 'Delete anyway' }).click();
  await expect(dialog(page)).toContainText('Cleanup script failed');
  await expect(dialog(page)).toContainText("wasn't deleted (exit 1)");
  await shot('cleanup-5-script-failed');
  await dialog(page).getByRole('button', { name: 'Cancel' }).click();
  expect(fs.existsSync(path.join(dirty, 'notes.txt'))).toBe(true);
  fs.writeFileSync(gate, '');

  // something written after the confirm opened: nothing goes
  await expect(pick('tidy')).toBeEnabled();
  await pick('tidy').check();
  await page.getByRole('button', { name: 'Delete 1 worktree…' }).click();
  await expect(dialog(page)).toContainText('demo · tidy');
  fs.writeFileSync(path.join(clean, 'late.txt'), 'late');
  await dialog(page).getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.locator('.toast', { hasText: 'tidy changed. Review it again.' })).toBeVisible();
  await expect(row('tidy')).toContainText('1 uncommitted file');
  expect(fs.existsSync(path.join(clean, 'late.txt'))).toBe(true);
  await shot('cleanup-6-changed');
  fs.rmSync(path.join(clean, 'late.txt'));

  // a worktree whose project is gone
  const gone = path.join(harness.dir, 'home', 'work', 'gone');
  execFileSync('git', ['clone', '-q', repo, gone]);
  const orphan = worktree(harness, gone, 'dddd', 'old-spike');
  fs.rmSync(gone, { recursive: true, force: true });
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(row('old-spike')).toContainText('Repository missing');
  await expect(row('tidy')).toContainText('Nothing to lose');

  await page.getByRole('button', { name: 'Select all safe' }).click();
  await expect(pick('tidy')).toBeChecked();
  await expect(pick('try-cache')).not.toBeChecked();
  await pick('try-cache').check();
  await pick('old-spike').check();
  await page.getByRole('button', { name: 'Delete 3 worktrees…' }).click();
  await dialog(page).getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(dialog(page)).toContainText('Repository missing');
  await shot('cleanup-7-lose-many');
  await dialog(page).getByRole('button', { name: 'Delete anyway' }).click();
  await expect(page.locator('.toast', { hasText: 'Deleted 3 worktrees' })).toBeVisible();
  await expect(row('tidy')).toHaveCount(0);
  await shot('cleanup-8-deleted');
  for (const dir of [clean, dirty, orphan]) expect(fs.existsSync(dir)).toBe(false);
  expect(fs.existsSync(hand)).toBe(true);
  expect(git('branch', '--list', 'tidy', 'try-cache').split('\n').filter(Boolean)).toHaveLength(2);
});
