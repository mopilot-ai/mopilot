// The pull request and issue buttons the other journeys leave out: cancel, reopen, each merge method and auto-merge, address, a comment's and a check's link, and each Retry.
// e2e-covers: src/components/pages/pullRequest/PrActions.tsx src/components/pages/pullRequest/PrThreadActions.tsx src/components/pages/pullRequest/PrConversation.tsx src/components/pages/pullRequest/PrChecks.tsx src/components/pages/pullRequest/PrFiles.tsx src/components/pages/issues/IssueDetail.tsx src/components/pages/Issues.tsx
// e2e-runner: nightly
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { captureExternal } from './fixtures/externalUrls';
import { fakeGhBin } from './fixtures/fakeGh';
import { withPath } from './fixtures/nodeCommand';
import { pickSidebarMenuItem } from './fixtures/sidebar';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-gh-rows-'));
const STATE = path.join(DIR, 'state.json');
const SIGNED_OUT = path.join(DIR, 'signed-out');
const { dir: BIN, log } = fakeGhBin(DIR, { FAKE_GH_STATE_FILE: STATE, FAKE_GH_SIGNED_OUT: SIGNED_OUT, FAKE_GH_ALL_METHODS: '1' });

test.use({ harnesses: 'both', shellPath: [BIN], env: { PATH: withPath([BIN]) } });

const thread = (resolved: boolean) => ({
  id: 'PRRT_thread1',
  path: 'parser.js',
  line: 1,
  diffSide: 'RIGHT',
  isResolved: resolved,
  isOutdated: false,
  comments: { pageInfo: { hasNextPage: false }, nodes: [{ id: 'k1', author: { login: 'cy' }, body: 'Off by one.', url: COMMENT_URL }] },
});
const COMMENT_URL = 'https://github.com/acme/demo/pull/7#issuecomment-1';
const CHECK_URL = 'https://github.com/acme/demo/actions/runs/9';
const write = (over: Record<string, unknown> = {}) =>
  fs.writeFileSync(
    STATE,
    JSON.stringify({
      isDraft: false,
      mergeStateStatus: 'CLEAN',
      reviewDecision: null,
      reviewThreads: [thread(false)],
      comments: [{ id: 'c1', author: { login: 'amy' }, body: 'Looks close.', createdAt: '2026-10-19T10:00:00Z', url: COMMENT_URL }],
      statusCheckRollup: [
        { __typename: 'CheckRun', name: 'linked', status: 'COMPLETED', conclusion: 'SUCCESS', detailsUrl: CHECK_URL },
        { __typename: 'CheckRun', name: 'bare', status: 'COMPLETED', conclusion: 'SUCCESS', detailsUrl: '' },
      ],
      ...over,
    }),
  );
test.beforeEach(() => {
  fs.rmSync(SIGNED_OUT, { force: true });
  write();
});

const calls = () =>
  fs
    .readFileSync(log, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as string[]);
const ran = (test: (a: string[]) => boolean) => expect.poll(() => calls().some(test), { timeout: 30_000 }).toBe(true);
const openPr = async (page: Page) => {
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  await pickSidebarMenuItem(page, 'Code Review');
  await page.locator('.review-pr-row', { hasText: 'Fix the parser' }).click();
  await expect(page.getByRole('group', { name: 'Pull request status' })).toBeVisible({ timeout: 30_000 });
};
const refresh = (page: Page) => page.getByRole('button', { name: 'Refresh', exact: true }).click();

test('sweep-work: cancel, reopen, a comment’s and a check’s link, and Files Retry', async ({ page, harness }) => {
  test.setTimeout(180_000);
  await openPr(page);
  const opened = await captureExternal(harness);

  await page.getByRole('button', { name: 'Reply', exact: true }).click();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Reply' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Review', exact: true }).click();
  const panel = page.getByRole('form', { name: 'Review' });
  await panel.getByRole('button', { name: 'Cancel' }).click();
  await expect(panel).toHaveCount(0);

  await page.getByRole('button', { name: 'View', exact: true }).click();
  await expect.poll(opened).toContain(COMMENT_URL);

  write({ reviewThreads: [thread(true)] });
  await refresh(page);
  // a resolved thread is folded to one line until it is opened
  await page.locator('summary', { hasText: 'Resolved' }).click();
  await page.getByRole('button', { name: 'Reopen' }).click();
  await ran((a) => a.some((x) => x.includes('unresolveReviewThread')));

  await page.getByRole('tab', { name: /^Checks/ }).click();
  await page.getByRole('button', { name: /linked/ }).click();
  await expect.poll(opened).toContain(CHECK_URL);
  await expect(page.getByRole('button', { name: /bare/ })).toHaveCount(0);

  fs.writeFileSync(SIGNED_OUT, '');
  await page.getByRole('tab', { name: /^Files/ }).click();
  const retry = page.getByRole('button', { name: 'Retry', exact: true });
  await expect(retry).toBeVisible({ timeout: 30_000 });
  fs.rmSync(SIGNED_OUT);
  await retry.click();
  await expect(page.locator('.pr-files')).toBeVisible({ timeout: 30_000 });
});

for (const [choice, flags] of [
  ['Squash and merge', ['--squash']],
  ['Merge commit', ['--merge']],
  ['Rebase and merge', ['--rebase']],
  ['Merge when checks pass', ['--squash', '--auto']],
] as const) {
  test(`sweep-work: merge with “${choice}” reaches gh`, async ({ page }) => {
    test.setTimeout(180_000);
    const auto = choice === 'Merge when checks pass';
    // auto-merge is for a pull request still waiting on its checks: a ready one is refused, as it would merge at once
    if (auto) write({ mergeStateStatus: 'BLOCKED' });
    await openPr(page);
    await page.getByRole('button', { name: 'Merge…' }).click();
    const merge = page.getByRole('group', { name: 'Merge' });
    if (auto) await merge.getByRole('checkbox', { name: choice }).check();
    else await merge.getByRole('radio', { name: choice }).click();
    await merge.getByRole('button', { name: auto ? 'Merge when ready' : 'Merge', exact: true }).click();
    await ran((a) => a[0] === 'pr' && a[1] === 'merge' && flags.every((f) => a.includes(f)));
  });
}

test('sweep-work: an action GitHub refuses says why, and Dismiss clears it', async ({ page }) => {
  test.setTimeout(180_000);
  await openPr(page);
  fs.writeFileSync(SIGNED_OUT, '');
  await page.getByRole('button', { name: 'Resolve', exact: true }).click();
  const said = page.getByRole('alert').filter({ has: page.getByRole('button', { name: 'Dismiss' }) });
  await expect(said).toBeVisible({ timeout: 30_000 });
  await said.getByRole('button', { name: 'Dismiss' }).click();
  await expect(said).toHaveCount(0);
});

test('sweep-work: the merge question’s Cancel merges nothing, a link in the text opens, and a failed page opens in the browser', async ({
  page,
  harness,
}) => {
  test.setTimeout(180_000);
  write({ body: 'See [the notes](https://example.test/notes).' });
  await openPr(page);
  const opened = await captureExternal(harness);
  await page.getByRole('link', { name: 'the notes' }).click();
  await expect.poll(opened).toContain('https://example.test/notes');
  const merges = () => calls().filter((a) => a[0] === 'pr' && a[1] === 'merge').length;
  const before = merges();
  await page.getByRole('button', { name: 'Merge…' }).click();
  const merge = page.getByRole('group', { name: 'Merge' });
  await merge.getByRole('button', { name: 'Cancel' }).click();
  await expect(merge).toHaveCount(0);
  expect(merges()).toBe(before);

  fs.writeFileSync(SIGNED_OUT, '');
  await refresh(page);
  await page.getByRole('button', { name: 'Back to chats' }).click();
  await pickSidebarMenuItem(page, 'Code Review');
  await page.locator('.review-pr-row', { hasText: 'Fix the parser' }).click();
  await page.getByRole('button', { name: /Open in browser/ }).click({ timeout: 45_000 });
  await expect.poll(opened).toContain('https://github.com/acme/demo/pull/7');
});

test('sweep-work: an open issue’s Refresh reads it again', async ({ page }) => {
  test.setTimeout(180_000);
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  await page.locator('.sidebar-title').click();
  await page.getByRole('menuitem', { name: 'Issues', exact: true }).click();
  await page.locator('.review-pr-row', { hasText: 'Parser crashes' }).click({ timeout: 30_000 });
  await expect(page.getByText('Seen it too.')).toBeVisible({ timeout: 30_000 });
  const reads = () => calls().filter((a) => a[0] === 'issue' && a[1] === 'view').length;
  const before = reads();
  await page.getByRole('main').getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect.poll(reads).toBeGreaterThan(before);
});

test('sweep-work: Address in new chat sends the comments to the agent', async ({ page, harness }) => {
  test.setTimeout(180_000);
  await openPr(page);
  await page.getByRole('button', { name: 'Address in new chat' }).click();
  await expect(
    page
      .getByRole('main')
      .getByText(/Address the unresolved review comments/)
      .first(),
  ).toBeVisible({ timeout: 45_000 });
  const sent = () => JSON.stringify(harness.codexLog().filter((e) => e.method === 'turn/start')) + JSON.stringify(harness.claudeLog());
  await expect.poll(sent).toContain('Address the unresolved review comments');
});

test('sweep-work: an issue’s Open and Retry, and Open Connectors', async ({ page, harness }) => {
  test.setTimeout(180_000);
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  const opened = await captureExternal(harness);
  const issues = async () => {
    await page.locator('.sidebar-title').click();
    await page.getByRole('menuitem', { name: 'Issues', exact: true }).click();
  };
  await issues();
  const row = page.locator('.review-pr-row', { hasText: 'Parser crashes' });
  await expect(row).toBeVisible({ timeout: 30_000 });
  fs.writeFileSync(SIGNED_OUT, '');
  await row.click();
  const retry = page.getByRole('button', { name: 'Retry', exact: true });
  await expect(retry).toBeVisible({ timeout: 30_000 });
  fs.rmSync(SIGNED_OUT);
  await retry.click();
  await expect(page.getByText('Seen it too.')).toBeVisible({ timeout: 30_000 });
  await page.locator('button.btn-pill', { hasText: 'Open' }).click();
  await expect.poll(opened).toContain('https://github.com/acme/demo/issues/31');

  await page.getByRole('tab', { name: 'Linear', exact: true }).click();
  await page.getByRole('button', { name: 'Open Connectors' }).click();
  await expect(page.getByRole('heading', { name: 'Connectors' }).first()).toBeVisible();
});
