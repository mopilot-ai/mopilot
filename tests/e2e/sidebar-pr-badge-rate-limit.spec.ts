// A chat's sidebar PR badge while GitHub refuses reads (its GraphQL rate limit spent): it keeps the PR's last colour and
// CI dot, as the summary's Pull requests list does, instead of a grey glyph or the reply's words ("reported open") with no dot.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect } from './fixtures/app';
import { fakeGhBin, PR_URL } from './fixtures/fakeGh';
import { withPath } from './fixtures/nodeCommand';

const CHAT = '6a1f0c2e-3b4d-4e5f-8a9b-0c1d2e3f4a61';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sidebar-pr-badge-rate-limit-'));
const LIMITED = path.join(root, 'rate-limited');
const { dir: BIN, log } = fakeGhBin(path.join(root, 'bin'), { FAKE_GH_RATE_LIMITED: LIMITED });
const prReads = () =>
  fs.existsSync(log)
    ? fs
        .readFileSync(log, 'utf8')
        .split('\n')
        .filter((line) => line.startsWith('["pr","view"')).length
    : 0;

test.use({
  harnesses: 'claude',
  shellPath: [BIN],
  env: { PATH: withPath([BIN]) },
  seed: {
    claudeSessions: [{ id: CHAT, cwd: 'pr-project', title: 'Rate limited PR', turns: [`Opened PR #7 (${PR_URL}).`] }],
  },
});

test('a rate-limited read keeps the badge open with its failing CI dot', async ({ page }, testInfo) => {
  const side = page.getByRole('complementary');
  await expect(side.getByText('Rate limited PR', { exact: true }).first()).toBeVisible({ timeout: 30_000 });
  const badge = side.locator(`[data-sidebar-chat="claude:${CHAT}"]`).first().locator('.thread-pr-badge');
  // the fake PR is open with a failing unit-tests check
  await expect(badge).toHaveClass(/\bopen\b/, { timeout: 30_000 });
  await expect(badge.locator('.thread-pr-dot.failing')).toHaveCount(1);
  await page.screenshot({ path: testInfo.outputPath('before.png') });
  // GitHub's budget runs out; the window's focus reads again (the badge's minute poll would too). Two refused reads
  // after it: the badge's first has settled by the time another starts (its reads never overlap)
  fs.writeFileSync(LIMITED, '');
  const before = prReads();
  await expect
    .poll(
      async () => {
        await page.evaluate(() => window.dispatchEvent(new Event('focus')));
        return prReads();
      },
      { timeout: 120_000, intervals: [3_000] },
    )
    .toBeGreaterThan(before + 1);
  await expect(badge).toHaveClass(/\bopen\b/);
  await expect(badge).not.toHaveClass(/\bunknown\b/);
  await expect(badge.locator('.thread-pr-dot.failing')).toHaveCount(1);
  await expect(badge).toHaveAttribute('aria-label', /PR #7 · open · checks failing/);
  await page.screenshot({ path: testInfo.outputPath('rate-limited.png') });
});
