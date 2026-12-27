// The full pages beside the chats, their buttons pressed against the fake GitHub: review a pull request's threads, search the review list, local review outside a repository, an issue with no checkout, and no sideways scroll at the smallest window.
// e2e-covers: src/components/pages/Review.tsx src/components/pages/review/LocalReview.tsx src/components/pages/pullRequest/PrActions.tsx src/components/pages/pullRequest/PrThreadActions.tsx src/components/pages/issues/IssueDetail.tsx
// e2e-runner: nightly
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { claudeChatMessages } from './fixtures/claudeChat';
import { fakeGhBin, PR_URL } from './fixtures/fakeGh';
import { withPath } from './fixtures/nodeCommand';
import { pickSidebarMenuItem } from './fixtures/sidebar';
import { sizeViewport } from './fixtures/window';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-gh-sweep-'));
const STATE = path.join(DIR, 'state.json');
const CWDS = path.join(DIR, 'cwds.jsonl');
const { dir: BIN, log } = fakeGhBin(DIR, { FAKE_GH_STATE_FILE: STATE, FAKE_GH_CWD_LOG: CWDS });

test.use({ harnesses: 'both', shellPath: [BIN], env: { PATH: withPath([BIN]) } });
test.beforeEach(() =>
  fs.writeFileSync(
    STATE,
    JSON.stringify({
      isDraft: true,
      mergeStateStatus: 'CLEAN',
      reviewDecision: null,
      statusCheckRollup: [],
      reviewThreads: [
        {
          id: 'PRRT_thread1',
          path: 'parser.js',
          line: 1,
          diffSide: 'RIGHT',
          isResolved: false,
          isOutdated: false,
          comments: { pageInfo: { hasNextPage: false }, nodes: [{ id: 'k1', author: { login: 'cy' }, body: 'Off by one.', url: '' }] },
        },
      ],
    }),
  ),
);
const calls = () =>
  fs
    .readFileSync(log, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as string[]);
const ran = (test: (a: string[]) => boolean) => expect.poll(() => calls().some(test), { timeout: 30_000 }).toBe(true);

/** Nothing on the page scrolls sideways. */
const fits = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

test('sweep-work: the pull request page’s buttons reach GitHub', async ({ page, harness }) => {
  test.setTimeout(240_000);
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  await pickSidebarMenuItem(page, 'Code Review');
  await page.locator('.review-pr-row', { hasText: 'Fix the parser' }).click();
  await expect(page.getByRole('group', { name: 'Pull request status' })).toBeVisible({ timeout: 30_000 });
  await sizeViewport(page, harness, 1024, 682);
  await fits(page);
  for (const tab of ['Checks', 'Files', 'Conversation']) {
    await page.getByRole('tab', { name: new RegExp(`^${tab}`) }).click();
    await fits(page);
  }
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();

  await page.getByRole('button', { name: 'Reply', exact: true }).click();
  await page.getByRole('textbox', { name: 'Reply' }).fill('fixed now');
  await page.getByRole('button', { name: 'Reply', exact: true }).click();
  await ran((a) => a.includes('graphql') && a.some((x) => x.includes('fixed now')));
  await page.getByRole('button', { name: 'Resolve', exact: true }).click();
  await ran((a) => a.some((x) => x.includes('resolveReviewThread')));

  for (const [verdict, flag] of [
    ['Comment', '--comment'],
    ['Request changes', '--request-changes'],
  ]) {
    const panel = page.getByRole('form', { name: 'Review' });
    await page.getByRole('button', { name: 'Review', exact: true }).click();
    await panel.getByRole('radio', { name: verdict }).click();
    await panel.getByRole('textbox', { name: 'Review comment' }).fill(`${verdict} from the sweep`);
    await panel.getByRole('button', { name: 'Submit review' }).click();
    await ran((a) => a[0] === 'pr' && a[1] === 'review' && a.includes(flag));
    // the panel closes once GitHub answered; the next verdict opens a new one
    await expect(panel).toHaveCount(0);
  }
  await page.getByRole('button', { name: 'Ready for review' }).click();
  await ran((a) => a[0] === 'pr' && a[1] === 'ready');

  // no project holds a checkout: the chat starts, says where, and only one starts for two presses
  await page.getByRole('button', { name: 'Review in new chat' }).dblclick();
  await expect(page.getByText(/No project's Git remote is acme\/demo/)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('main').getByText(`Review pull request ${PR_URL}`).first()).toBeVisible();
  // one chat: the agent was asked once, not once per press
  const asked = () =>
    [...harness.codexLog().filter((l) => l.method === 'turn/start'), ...claudeChatMessages(harness)].filter((l) => {
      const text = JSON.stringify(l);
      return text.includes('Review pull request') && !text.includes('as a short chat title');
    }).length;
  await expect.poll(asked).toBe(1);
});

test('sweep-work: review search, local review, and an issue with no checkout', async ({ page, harness }) => {
  test.setTimeout(240_000);
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  await pickSidebarMenuItem(page, 'Code Review');
  await expect(page.getByText(/isn’t a Git repository/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start review' })).toBeDisabled();
  const search = page.getByPlaceholder('Search or paste a PR link');
  await search.fill('#7');
  await search.press('Enter');
  await expect(page.getByRole('group', { name: 'Pull request status' })).toBeVisible({ timeout: 30_000 });

  await page.getByRole('button', { name: 'Back to chats' }).click();
  await page.locator('.sidebar-title').click();
  await page.getByRole('menuitem', { name: 'Issues', exact: true }).click();
  await page.locator('.review-pr-row', { hasText: 'Parser crashes' }).click();
  await page.getByRole('button', { name: 'Start in new chat', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'checkout of acme/demo' })).toBeVisible({ timeout: 30_000 });
  const folder = path.join(harness.dir, 'home', 'work', 'demo');
  fs.mkdirSync(folder, { recursive: true });
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: folder });
  execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/acme/demo.git'], { cwd: folder });
  await harness.app.evaluate(({ dialog }, f) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [f] })) as never;
  }, folder);
  await sizeViewport(page, harness, 1024, 682);
  await fits(page);
  await page.getByRole('button', { name: 'Add folder' }).click();
  // the chat starts with the issue picked; a refusal shows as the alert's own words
  const branch = page.getByRole('button', { name: /^Branch: #31 / });
  await expect
    .poll(async () => ({ alerts: await page.getByRole('alert').allInnerTexts(), picked: await branch.count() }), { timeout: 30_000 })
    .toEqual({ alerts: [], picked: 1 });

  // with that project picked, a typed number is looked up in its checkout
  await pickSidebarMenuItem(page, 'Code Review');
  const box = page.getByPlaceholder('Search or paste a PR link');
  await box.fill('#7');
  await box.press('Enter');
  await expect
    .poll(() =>
      fs
        .readFileSync(CWDS, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l) as { cwd: string; argv: string[] })
        .filter((l) => l.argv.slice(0, 3).join(' ') === 'pr view 7')
        .map((l) => fs.realpathSync(l.cwd))
        .at(-1),
    )
    .toBe(fs.realpathSync(folder));
});
