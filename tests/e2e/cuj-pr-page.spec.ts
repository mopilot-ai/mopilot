// CUJ pr-page against a fake gh: Code Review opens a pull request's page and it says each state truthfully: loading, signed out, a failed read, running checks that finish on their own, review comments, the diff, merged; Fix checks starts a chat; and a chat's pull request menu opens the page.
// e2e-covers: src/components/pages/pullRequest/PrPage.tsx src/components/pages/pullRequest/PrConversation.tsx src/components/pages/pullRequest/PrChecks.tsx src/components/pages/pullRequest/PrFiles.tsx electron/platform/codeHost/github/page.cjs src/components/pages/pullRequest/openPage.ts src/components/thread/PrMonitor.tsx
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Page, TestInfo } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { PR_URL, fakeGhBin } from './fixtures/fakeGh';
import { withPath } from './fixtures/nodeCommand';
import { pickSidebarMenuItem } from './fixtures/sidebar';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-gh-page-'));
const STATE = path.join(DIR, 'state.json');
const SIGNED_OUT = path.join(DIR, 'signed-out');
const HOLD = path.join(DIR, 'hold');
const { dir: BIN } = fakeGhBin(DIR, { FAKE_GH_STATE_FILE: STATE, FAKE_GH_SIGNED_OUT: SIGNED_OUT, FAKE_GH_HOLD: HOLD });

const run = (name: string, status: string, conclusion: string) => ({
  __typename: 'CheckRun',
  name,
  status,
  conclusion,
  detailsUrl: 'https://github.com/acme/demo/actions/runs/1',
  startedAt: '2026-10-19T10:00:00Z',
  completedAt: status === 'COMPLETED' ? '2026-10-19T10:03:00Z' : null,
});
const reviewed = {
  mergeStateStatus: 'CLEAN',
  reviewDecision: 'CHANGES_REQUESTED',
  body: 'Handles **empty input** in the parser.\n\n- adds a guard\n- adds a test',
  latestReviews: [
    { author: { login: 'bo' }, state: 'APPROVED' },
    { author: { login: 'cy' }, state: 'CHANGES_REQUESTED' },
  ],
  reviewRequests: [{ login: 'dee' }],
  reviews: [
    {
      id: 'r1',
      author: { login: 'cy' },
      state: 'CHANGES_REQUESTED',
      body: 'Please handle empty input.',
      submittedAt: '2026-10-19T09:00:00Z',
    },
  ],
  comments: [{ id: 'c1', author: { login: 'octo' }, body: 'Pushed a fix.', createdAt: '2026-10-19T09:30:00Z' }],
  reviewThreads: [
    {
      id: 'T1',
      path: 'parser.js',
      line: 1,
      diffSide: 'RIGHT',
      isResolved: false,
      isOutdated: false,
      comments: { pageInfo: { hasNextPage: false }, nodes: [{ id: 'k1', author: { login: 'cy' }, body: 'Off by one here.', url: '' }] },
    },
    {
      id: 'T2',
      path: 'parser.js',
      line: 1,
      diffSide: 'RIGHT',
      isResolved: true,
      isOutdated: false,
      comments: { pageInfo: { hasNextPage: false }, nodes: [{ id: 'k2', author: { login: 'bo' }, body: 'Naming.', url: '' }] },
    },
  ],
};
const running = { ...reviewed, statusCheckRollup: [run('unit-tests', 'IN_PROGRESS', ''), run('lint', 'COMPLETED', 'SUCCESS')] };
const broken = { ...reviewed, statusCheckRollup: [run('unit-tests', 'COMPLETED', 'FAILURE'), run('lint', 'COMPLETED', 'SUCCESS')] };
const set = (state: object) => fs.writeFileSync(STATE, JSON.stringify(state));

test.use({ harnesses: 'both', shellPath: [BIN], env: { PATH: withPath([BIN]) } });
test.beforeEach(() => {
  for (const f of [SIGNED_OUT, HOLD]) fs.rmSync(f, { force: true });
  set(running);
});

/** A screenshot once the tabs' and pointer's transitions have settled. */
const shot = async (page: Page, info: TestInfo, name: string) => {
  await page.waitForTimeout(600);
  await page.screenshot({ path: info.outputPath(`${name}.png`) });
};

test('pr-page: loading, signed out, running and failing checks, review comments, files, merged, and Fix checks', async ({ page }, info) => {
  test.setTimeout(240_000);
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  await pickSidebarMenuItem(page, 'Code Review');
  const row = page.locator('.review-pr-row', { hasText: 'Fix the parser' });
  await expect(row).toBeVisible();

  // 1. loading, while GitHub has not answered
  fs.writeFileSync(HOLD, '');
  await row.click();
  await expect(page.getByRole('status', { name: 'Loading pull request' })).toBeVisible();
  await shot(page, info, '01-loading');

  // 2. signed out: what to run, and Retry
  fs.writeFileSync(SIGNED_OUT, '');
  fs.rmSync(HOLD);
  await expect(page.getByRole('alert').filter({ hasText: 'gh auth login' })).toBeVisible({ timeout: 30_000 });
  await shot(page, info, '02-signed-out');
  fs.rmSync(SIGNED_OUT);
  await page.getByRole('button', { name: 'Retry', exact: true }).click();

  // 3. running checks
  const status = page.getByRole('group', { name: 'Pull request status' });
  // a requested change is what to act on, whatever its checks do
  await expect(status).toContainText('Changes requested', { timeout: 30_000 });
  await expect(page.getByRole('list', { name: 'Reviewers' })).toContainText('dee review requested');
  await expect(page.getByText('Off by one here.')).toBeVisible();
  await shot(page, info, '03-conversation-running');

  // 4. the page notices by itself that the check failed
  set(broken);
  await expect(page.getByRole('tab', { name: /^Checks/ })).toContainText('1 ✕', { timeout: 60_000 });
  await page.getByRole('tab', { name: /^Checks/ }).click();
  await expect(page.getByRole('list', { name: 'Checks' }).getByRole('listitem').first()).toContainText('unit-tests');
  await shot(page, info, '04-checks-failing');
  await page.getByRole('tab', { name: /^Files/ }).click();
  // the diff itself, not only the file list that stands in while it is read
  const diff = page.getByRole('tabpanel').locator('.pr-files');
  await expect(diff).toContainText('parser.js', { timeout: 30_000 });
  await expect(diff).toContainText('new');
  await shot(page, info, '05-files');

  // 5. a refresh that fails keeps the page
  fs.writeFileSync(SIGNED_OUT, '');
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(page.getByText(/Couldn’t refresh/)).toBeVisible();
  await expect(page.getByRole('heading', { name: /Fix the parser/ })).toBeVisible();
  await page.getByRole('tab', { name: /^Conversation/ }).click();
  await shot(page, info, '06-refresh-failed');
  fs.rmSync(SIGNED_OUT);

  // 6. merged: said once, nothing left to fix
  set({ ...broken, state: 'MERGED' });
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(status).toContainText('Merged into main');
  await expect(page.getByRole('button', { name: 'Fix checks' })).toHaveCount(0);
  await shot(page, info, '07-merged');

  // 7. open again with the failure: Fix checks starts a chat that names the pull request
  set(broken);
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await page.getByRole('button', { name: 'Fix checks' }).click();
  await expect(
    page
      .getByRole('main')
      .getByText(new RegExp(`Fix the failing checks on pull request ${PR_URL.replace(/[/.]/g, '\\$&')}`))
      .first(),
  ).toBeVisible();
  await shot(page, info, '08-fix-checks-chat');
});

test('pr-page entry points: a chat tracking its pull request opens the page from the pull request’s menu', async ({
  page,
  harness,
}, info) => {
  set(broken);
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  const folder = path.join(harness.dir, 'home', 'work', 'demo');
  fs.mkdirSync(folder, { recursive: true });
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: folder });
  execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/acme/demo.git'], { cwd: folder });
  await harness.app.evaluate(({ dialog }, f) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [f] })) as any;
  }, folder);
  const sidebar = page.getByRole('complementary');
  await sidebar.getByRole('button', { name: 'Add new project' }).click();
  await expect(page.getByRole('button', { name: 'Change project: demo' })).toBeVisible();
  const composer = page.getByRole('textbox', { name: 'Message', exact: true });
  await composer.fill('push the parser fix');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(
    page
      .getByRole('main')
      .getByText(/: push the parser fix$/)
      .first(),
  ).toBeVisible({ timeout: 60_000 });

  const summary = page.locator('.summary-panel');
  await summary.getByTitle('More').click();
  await page.getByText('Track pull request…', { exact: true }).click();
  await page.getByRole('textbox', { name: 'Pull request URL' }).fill(PR_URL);
  await page.getByRole('button', { name: 'Track', exact: true }).click();
  await page.getByRole('group', { name: 'Pull request controls' }).getByRole('button', { name: 'More PR options' }).click();
  await shot(page, info, '09-chat-pr-menu');
  await page.getByRole('menuitem', { name: 'View PR page', exact: true }).click();
  await expect(page.getByRole('heading', { name: /Fix the parser/ })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('group', { name: 'Pull request status' })).toBeVisible();
  await shot(page, info, '10-opened-from-chat');
});
