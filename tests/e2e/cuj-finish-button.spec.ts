// CUJ finish-button on both harnesses: the Changes pane's one button takes an edit to a pull request. The chat's agent writes the message, the commit goes on a new branch, then Push, Create PR and View PR; a hook that fails and a pull that would conflict go back to the chat, and a rejected push is pulled first.
// e2e-covers: src/components/panels/FinishButton.tsx src/components/panels/FinishFooter.tsx src/components/panels/useFinish.ts
// e2e-covers: electron/app/ipc/finishFlow.cjs electron/platform/finishSteps.cjs electron/app/writeText.cjs electron/harness/codexWrite.cjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { readJsonLineLog } from '../../scripts/fixture-json-log.mjs';
import { test, expect, type Harness } from './fixtures/app';
import { fakeGhBin, PR_URL } from './fixtures/fakeGh';
import { openHarnessList } from './fixtures/harnessPicker';
import { withPath } from './fixtures/nodeCommand';
import { captureExternal } from './fixtures/externalUrls';
import { shootBoth, SYSTEM_THEME } from './fixtures/shoot';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'finish-'));
const PR_STATE = path.join(tmp, 'pr.json');
fs.writeFileSync(PR_STATE, '{}');
const { dir: BIN, log: GH_LOG } = fakeGhBin(path.join(tmp, 'bin'), { FAKE_GH_STATE_FILE: PR_STATE });

test.use({
  harnesses: 'both',
  shellPath: [BIN],
  env: { PATH: withPath([BIN]) },
  seed: { uiState: { prefs: SYSTEM_THEME.prefs } },
});
test.beforeEach(() => {
  fs.rmSync(GH_LOG, { force: true });
  fs.writeFileSync(PR_STATE, '{}');
});

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const transcript = (page: Page) => page.getByRole('main');
const sidebar = (page: Page) => page.getByRole('complementary');
const pane = (page: Page) => page.locator('.changes-pane');
const footer = (page: Page) => pane(page).locator('.cp-commit');
const button = (page: Page, name: string) => footer(page).getByRole('button', { name, exact: true });
const card = (page: Page) => footer(page).getByRole('alert');
const idle = (page: Page) => expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=e2e', '-c', 'user.email=e2e@example.com', ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();

/** A project on `main` with a remote of its own on disk, as a clone has one, added from the sidebar. */
async function addProject(h: Harness) {
  const work = path.join(h.dir, 'home', 'work');
  const repo = path.join(work, 'demo');
  const remote = path.join(work, 'demo.git');
  fs.mkdirSync(repo, { recursive: true });
  git(work, 'init', '-q', '--bare', '-b', 'main', remote);
  fs.writeFileSync(path.join(repo, 'README.md'), 'demo\n');
  git(repo, 'init', '-q', '-b', 'main');
  // the commits and merges the app makes need an author: git on a Mac makes one up, on Linux it refuses
  git(repo, 'config', 'user.name', 'e2e');
  git(repo, 'config', 'user.email', 'e2e@example.com');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'init');
  git(repo, 'remote', 'add', 'origin', remote);
  git(repo, 'push', '-q', '-u', 'origin', 'main');
  git(repo, 'remote', 'set-head', 'origin', 'main');
  await h.app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as any;
  }, repo);
  await sidebar(h.page).getByRole('button', { name: 'Add new project' }).click();
  await expect(sidebar(h.page).locator('.project-row', { hasText: 'demo' })).toBeVisible();
  return { repo, remote, work };
}

/** The agent's edit, then the pane on what is uncommitted. */
async function editAndOpen(page: Page, fake: string) {
  await composer(page).fill('EDITFILE please');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page
    .locator('.approval-card')
    .getByRole('button', { name: /Allow once/ })
    .click();
  await expect(transcript(page).getByText(`${fake}: EDITFILE please [edit: written]`, { exact: true })).toBeVisible();
  await idle(page);
  await transcript(page).locator('.edited-card').getByRole('button', { name: 'View changes', exact: true }).click();
  await pane(page).locator('.cp-scope').click();
  await page
    .getByRole('menuitem', { name: 'Uncommitted changes' })
    .or(page.getByText('Uncommitted changes', { exact: true }))
    .first()
    .click();
}

/** Writes a file of the project as an editor would, and has the pane read it. */
async function edit(page: Page, repo: string, file: string, text: string) {
  fs.writeFileSync(path.join(repo, file), text);
  await pane(page).getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(pane(page).locator('.cp-file-head', { hasText: file })).toBeVisible();
}

const branch = 'fake-message-for-hello-txt';

/** From an edit on `main` to an open pull request, one button all the way. */
async function finish(h: Harness, repo: string, remote: string, who: string) {
  const { page, app } = h;
  await expect(footer(page).getByRole('checkbox', { name: 'On main: commit on a new branch' })).toBeChecked();
  await expect(button(page, 'Commit')).toBeEnabled();
  await shootBoth(page, app, `finish-1-commit-${who}`);
  await button(page, 'Commit').click();
  await expect(page.getByText('Committed changes')).toBeVisible();
  // the agent read the diff and wrote the message, and `main` stayed where it was
  expect(git(repo, 'log', '--format=%s', '-1')).toBe('Fake message for hello.txt');
  expect(git(repo, 'branch', '--show-current')).toBe(branch);
  expect(git(repo, 'log', '--format=%s', '-1', 'main')).toBe('init');

  // nothing left to commit, and the button goes on
  await expect(pane(page).getByText('No changes', { exact: true })).toBeVisible();
  await expect(button(page, 'Push')).toBeEnabled();
  await shootBoth(page, app, `finish-2-push-${who}`);
  await button(page, 'Push').click();
  await expect(page.getByText('Pushed', { exact: true })).toBeVisible();
  expect(git(remote, 'rev-parse', branch)).toBe(git(repo, 'rev-parse', 'HEAD'));

  await button(page, 'Create PR').click();
  const form = footer(page).getByRole('form', { name: 'Create pull request' });
  await expect(form.getByRole('textbox', { name: 'Pull request title' })).toHaveValue('Fake pull request');
  // in a narrow pane too: the form shows whole, with no scroll to its button
  await expect(form.getByRole('button', { name: 'Create pull request', exact: true })).toBeInViewport({ ratio: 1 });
  await expect(form.getByRole('textbox', { name: 'Pull request description' })).toHaveValue('- Fake message for hello.txt');
  await shootBoth(page, app, `finish-3-pr-${who}`);
  fs.writeFileSync(PR_STATE, JSON.stringify({ headRefName: branch }));
  await form.getByRole('button', { name: 'Create pull request', exact: true }).click();
  await expect(page.getByText('Pull request created; attached to this chat')).toBeVisible();
  const made = (readJsonLineLog(GH_LOG) as string[][]).filter((a) => a[0] === 'pr' && a[1] === 'create');
  expect(made).toHaveLength(1);
  expect(made[0]).toEqual(expect.arrayContaining(['--title', 'Fake pull request', '--head', branch, '--base', 'main']));

  const opened = await captureExternal(h);
  await button(page, 'View PR').click();
  await expect.poll(opened).toEqual([PR_URL]);
  // the chat row menu's G opens the same pull request
  await page.getByRole('complementary').locator('[data-sidebar-chat].selected').first().click({ button: 'right' });
  await expect(page.getByRole('menu')).toBeFocused();
  await page.keyboard.press('g');
  await expect.poll(opened).toEqual([PR_URL, PR_URL]);
}

/** A hook that fails, a push the remote rejects, and a pull that would conflict: each says so and offers the way on. */
async function trouble(h: Harness, repo: string, remote: string, work: string, who: string) {
  const { page, app } = h;
  const hook = path.join(repo, '.git', 'hooks', 'pre-commit');
  fs.mkdirSync(path.dirname(hook), { recursive: true });
  fs.writeFileSync(hook, '#!/bin/sh\necho "lint: README.md needs a title" >&2\nexit 1\n', { mode: 0o755 });
  await edit(page, repo, 'README.md', 'demo, with more to say\n');
  const message = footer(page).getByRole('textbox');
  await message.fill('Say more');
  await button(page, 'Commit and push').click();
  await expect(card(page)).toContainText('A git hook stopped the commit');
  await expect(card(page).locator('pre')).toHaveText('lint: README.md needs a title');
  await expect(message).toHaveValue('Say more');
  await shootBoth(page, app, `finish-4-hook-${who}`);
  await card(page).getByRole('button', { name: 'Fix in chat' }).click();
  await expect(card(page)).toHaveCount(0);
  await expect(transcript(page).getByText('A git hook stopped the commit.').first()).toBeVisible();
  await idle(page);
  fs.rmSync(hook);

  // someone else pushed to the branch meanwhile: pulled first, then pushed, and nothing was forced
  const other = path.join(work, 'other');
  git(work, 'clone', '-q', '-b', branch, remote, other);
  fs.writeFileSync(path.join(other, 'theirs.txt'), 'theirs\n');
  git(other, 'add', '.');
  git(other, 'commit', '-q', '-m', 'Their commit');
  git(other, 'push', '-q');
  await button(page, 'Commit and push').click();
  await expect(card(page)).toContainText('Push rejected: the remote has newer commits.');
  await card(page).getByRole('button', { name: 'Pull', exact: true }).click();
  await expect(page.getByText('Pulled', { exact: true })).toBeVisible();
  expect(fs.readFileSync(path.join(repo, 'theirs.txt'), 'utf8')).toBe('theirs\n');
  await button(page, 'Push').click();
  await expect(page.getByText('Pushed', { exact: true })).toBeVisible();
  expect(git(remote, 'rev-parse', branch)).toBe(git(repo, 'rev-parse', 'HEAD'));
  expect(git(remote, 'log', '--format=%s', branch).split('\n')).toEqual(expect.arrayContaining(['Their commit', 'Say more']));

  // both sides change the same line: nothing is merged, the file is named, and the chat is asked to merge
  git(other, 'pull', '-q');
  fs.writeFileSync(path.join(other, 'README.md'), 'their words\n');
  git(other, 'commit', '-q', '-am', 'Their words');
  git(other, 'push', '-q');
  await edit(page, repo, 'README.md', 'my words\n');
  await message.fill('My words');
  await button(page, 'Commit and push').click();
  await card(page).getByRole('button', { name: 'Pull', exact: true }).click();
  await expect(card(page)).toContainText('Can’t pull: 1 file conflicts. Nothing changed.');
  await expect(card(page).locator('pre')).toHaveText('README.md');
  await shootBoth(page, app, `finish-5-conflict-${who}`);
  expect(git(repo, 'log', '--format=%s', '-1')).toBe('My words');
  expect(git(repo, 'status', '--porcelain')).toBe('');
  expect(fs.readFileSync(path.join(repo, 'README.md'), 'utf8')).toBe('my words\n');
  await card(page).getByRole('button', { name: 'Fix in chat' }).click();
  await expect(transcript(page).getByText(`origin/${branch} has commits that conflict with this branch.`).first()).toBeVisible();
}

test('finish-button on Codex: one button from an edit to a pull request, and what it offers when a step fails', async ({ harness }) => {
  const { repo, remote, work } = await addProject(harness);
  await editAndOpen(harness.page, 'fake-codex');
  await finish(harness, repo, remote, 'codex');
  await trouble(harness, repo, remote, work, 'codex');
});

test('finish-button on Claude Code: one button from an edit to a pull request, and what it offers when a step fails', async ({
  harness,
}) => {
  const { page } = harness;
  const { repo, remote, work } = await addProject(harness);
  await openHarnessList(page);
  await page.locator('.hp-harnesses .hp-row', { hasText: 'Claude Code' }).click();
  await page.locator('.hp-models .menu-item', { hasText: 'Fake Sonnet' }).click();
  await editAndOpen(page, 'fake-claude');
  await finish(harness, repo, remote, 'claude');
  await trouble(harness, repo, remote, work, 'claude');
});
