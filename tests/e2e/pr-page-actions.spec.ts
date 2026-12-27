// The pull request page acts: Review sends an approval, and Merge asks once naming the branch and the method, then merges pinned to the head the page showed, all through a fake gh whose argv log is the proof.
// e2e-covers: src/components/pages/pullRequest/PrActions.tsx src/components/pages/pullRequest/PrThreadActions.tsx src/components/pages/pullRequest/usePrAction.ts electron/platform/codeHost/github/actions.cjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect } from './fixtures/app';
import { fakeGhBin } from './fixtures/fakeGh';
import { withPath } from './fixtures/nodeCommand';
import { pickSidebarMenuItem } from './fixtures/sidebar';
import { shootBoth, SYSTEM_THEME } from './fixtures/shoot';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-gh-actions-'));
const STATE = path.join(DIR, 'state.json');
const { dir: BIN, log } = fakeGhBin(DIR, { FAKE_GH_STATE_FILE: STATE });

test.use({ harnesses: 'both', shellPath: [BIN], env: { PATH: withPath([BIN]) }, seed: SYSTEM_THEME });
test.beforeEach(() => fs.writeFileSync(STATE, JSON.stringify({ mergeStateStatus: 'CLEAN', reviewDecision: null, statusCheckRollup: [] })));

const calls = () =>
  fs
    .readFileSync(log, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as string[]);

test('pr-page actions: approve, then merge after one question', async ({ page, harness }) => {
  test.setTimeout(180_000);
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  await pickSidebarMenuItem(page, 'Code Review');
  await page.locator('.review-pr-row', { hasText: 'Fix the parser' }).click();
  await expect(page.getByRole('group', { name: 'Pull request status' })).toBeVisible({ timeout: 30_000 });

  await page.getByRole('button', { name: 'Review', exact: true }).click();
  await shootBoth(page, harness.app, 'pr-page-review-panel');
  await page.getByRole('button', { name: 'Submit review' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Approved.' })).toBeVisible({ timeout: 30_000 });
  expect(calls().some((a) => a[0] === 'pr' && a[1] === 'review' && a.includes('--approve'))).toBe(true);

  await page.getByRole('button', { name: 'Merge…' }).click();
  await expect(page.getByText('Merge fix/parser into main with a squash?')).toBeVisible({ timeout: 30_000 });
  await shootBoth(page, harness.app, 'pr-page-merge-question');
  await page.getByRole('group', { name: 'Merge' }).getByRole('button', { name: 'Merge', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Merged.' })).toBeVisible({ timeout: 30_000 });
  const merge = calls().find((a) => a[0] === 'pr' && a[1] === 'merge')!;
  expect(merge).toContain('--squash');
  expect(merge[merge.indexOf('--match-head-commit') + 1]).toBe('a1b2c3d4e5f6');
  await shootBoth(page, harness.app, 'pr-page-merged-said');
});
