// e2e-covers: electron/platform/orcaEnvironment.cjs electron/platform/worktreeScripts.cjs src/store/worktreeScripts.ts src/components/composer/WorktreeSetupCard.tsx src/components/dialogs/ScriptApprovalDialog.tsx src/components/pages/settings/OrcaEnvironment.tsx
// CUJ worktree-setup-flow (#6219): a project's orca.yaml setup script is asked about before it runs, shows while it
// runs, stays as a failure with its output until Retry works, is asked again when it changes, and a restored worktree
// whose script was never approved says it went without it.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { Page } from '@playwright/test';
import { test, expect, type Harness } from './fixtures/app';
import { deleteWorktree } from './fixtures/worktreeDelete';
import { settingsEntry } from './fixtures/settings';

test.skip(process.platform === 'win32', 'the scripts here are POSIX shell');
test.use({ harnesses: 'codex' });

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const sidebar = (page: Page) => page.getByRole('complementary');
const dialog = (page: Page) => page.getByRole('alertdialog');

/** A script that waits for `<dir>/go`, then fails until `<dir>/ok` exists. */
const gated = (dir: string) =>
  `echo "installing packages"; while [ ! -f "${dir}/go" ]; do sleep 0.2; done; if [ -f "${dir}/ok" ]; then echo ready > setup-ran.txt; else echo "npm ERR! missing script"; exit 1; fi`;
const yaml = (setup: string) => `scripts:\n  setup: |\n    ${setup}\n`;

async function project(page: Page, h: Harness, setup: string) {
  const repo = path.join(h.dir, 'home', 'work', 'demo');
  fs.mkdirSync(repo, { recursive: true });
  fs.writeFileSync(path.join(repo, 'orca.yaml'), yaml(setup));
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

async function send(page: Page, text: string) {
  const box = page.locator('label.ctx-check input');
  if (!(await box.isChecked())) await page.locator('label.ctx-check', { hasText: 'Worktree' }).click();
  await expect(box).toBeChecked();
  await composer(page).fill(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
}

const worktreesOf = (h: Harness) => {
  const root = path.join(h.dir, 'home', '.mopilot', 'worktrees');
  return fs.existsSync(root) ? fs.readdirSync(root).map((id) => path.join(root, id, 'demo')) : [];
};

test('an orca.yaml setup script is approved, runs in view, fails, retries and asks again when it changes', async ({
  page,
  harness,
}, info) => {
  const shot = (name: string) => page.screenshot({ path: info.outputPath(`${name}.png`) });
  await expect(composer(page)).toBeVisible();
  const gate = path.join(harness.dir, 'gate');
  fs.mkdirSync(gate);
  const repo = await project(page, harness, gated(gate));

  await send(page, 'first');
  await expect(dialog(page)).toContainText('Run setup script from demo?');
  await expect(dialog(page)).toContainText('installing packages');
  expect(worktreesOf(harness).some((w) => fs.existsSync(path.join(w, 'setup-ran.txt')))).toBe(false);
  await shot('setup-1-approval');
  await dialog(page).getByRole('button', { name: 'Always run this script' }).click();

  await expect(page.getByRole('main').getByText('Running setup script…')).toBeVisible();
  await expect(page.locator('.new-chat-starting .setup-output')).toContainText('installing packages');
  await shot('setup-2-running');
  fs.writeFileSync(path.join(gate, 'go'), '');

  const failed = page.getByRole('alert', { name: 'Setup script failed (exit 1)' });
  await expect(failed).toContainText('npm ERR! missing script');
  await expect(page.getByRole('main').getByText('fake-codex: first', { exact: true })).toBeVisible();
  await shot('setup-3-failed');
  await failed.getByRole('button', { name: 'Show output' }).click();
  await expect(failed).toContainText('installing packages');
  await shot('setup-4-output');

  fs.writeFileSync(path.join(gate, 'ok'), '');
  await failed.getByRole('button', { name: 'Retry' }).click();
  await expect(failed).toHaveCount(0);
  await expect.poll(() => worktreesOf(harness).some((w) => fs.existsSync(path.join(w, 'setup-ran.txt')))).toBe(true);
  await shot('setup-5-retried');

  // the approved script runs without asking; a changed one asks again
  fs.writeFileSync(path.join(repo, 'orca.yaml'), yaml('echo changed > setup-changed.txt'));
  await sidebar(page).locator('.project-row', { hasText: 'demo' }).hover();
  await sidebar(page).getByRole('button', { name: 'New chat in demo' }).click();
  await send(page, 'second');
  await expect(dialog(page)).toContainText("demo's setup script changed. Run the new version?");
  // the next keys of somebody typing as it comes are no answer (#6766)
  await expect(dialog(page)).toBeFocused();
  for (const key of ['Space', 'Enter']) await page.keyboard.press(key);
  await shot('setup-6-changed');
  await dialog(page).getByRole('button', { name: "Don't run" }).click();
  await expect(page.getByRole('main').getByText('fake-codex: second', { exact: true })).toBeVisible();
  expect(worktreesOf(harness).some((w) => fs.existsSync(path.join(w, 'setup-changed.txt')))).toBe(false);

  // a run that fails again: Dismiss closes its card
  fs.writeFileSync(path.join(repo, 'orca.yaml'), yaml('exit 1'));
  await sidebar(page).locator('.project-row', { hasText: 'demo' }).hover();
  await sidebar(page).getByRole('button', { name: 'New chat in demo' }).click();
  await send(page, 'third');
  await dialog(page).getByRole('button', { name: 'Run once' }).click();
  await failed.getByRole('button', { name: 'Dismiss' }).click();
  await expect(failed).toHaveCount(0);

  await page.locator('.sidebar-title').first().click();
  await settingsEntry(page).click();
  await page.locator('.side-row', { hasText: 'Git', hasNotText: 'GitHub' }).click();
  await page
    .getByRole('tab', { name: 'Environments' })
    .or(page.getByRole('button', { name: 'Environments', exact: true }))
    .first()
    .click();
  await page.locator('.settings-row', { hasText: 'demo' }).first().click();
  await expect(page.getByText('Waiting for your approval')).toBeVisible();
  await shot('setup-7-settings');
});

test('a restored worktree whose setup script was never approved says so, and Review runs it', async ({ page, harness }, info) => {
  const shot = (name: string) => page.screenshot({ path: info.outputPath(`${name}.png`) });
  await expect(composer(page)).toBeVisible();
  const repo = await project(page, harness, 'echo ready > setup-ran.txt');
  await send(page, 'hello');
  await dialog(page).getByRole('button', { name: "Don't run" }).click();
  await expect(page.getByRole('main').getByText('fake-codex: hello', { exact: true })).toBeVisible();
  const [worktree] = worktreesOf(harness);
  deleteWorktree(repo, worktree);

  await composer(page).fill('again');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('main').getByText('fake-codex: again', { exact: true })).toBeVisible();
  const skipped = page.getByRole('status', { name: 'Setup script skipped: not approved yet.' });
  await expect(skipped).toBeVisible();
  expect(fs.existsSync(path.join(worktree, 'setup-ran.txt'))).toBe(false);
  await shot('setup-8-skipped');
  await skipped.getByRole('button', { name: 'Review' }).click();
  await dialog(page).getByRole('button', { name: 'Run once' }).click();
  await expect.poll(() => fs.existsSync(path.join(worktree, 'setup-ran.txt'))).toBe(true);
  await expect(skipped).toHaveCount(0);

  // run once is not an approval: a worktree made again is skipped again, and Dismiss closes that card
  deleteWorktree(repo, worktree);
  await composer(page).fill('once more');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(skipped).toBeVisible();
  await skipped.getByRole('button', { name: 'Dismiss' }).click();
  await expect(skipped).toHaveCount(0);
});
