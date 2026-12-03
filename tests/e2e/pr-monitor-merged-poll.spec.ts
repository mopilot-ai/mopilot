// The PR monitor stops polling GitHub for a bound PR once it has read it merged with nothing owed: every PR ever bound
// read once a minute forever spent the account's GraphQL budget, until reads were refused and badges went grey.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect } from './fixtures/app';
import { fakeGhBin, PR_URL } from './fixtures/fakeGh';
import { withPath } from './fixtures/nodeCommand';

const BOUND = '6a1f0c2e-3b4d-4e5f-8a9b-0c1d2e3f4a71';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-monitor-merged-poll-'));
const state = path.join(root, 'pr.json');
fs.writeFileSync(state, JSON.stringify({ state: 'MERGED', mergedAt: '2026-10-19T11:00:00Z' }));
const { dir: BIN, log } = fakeGhBin(path.join(root, 'bin'), { FAKE_GH_STATE_FILE: state });
/** The monitor's reads: `gh pr view <url> --json …` (electron/platform/prGithub.cjs); the badge's put `--` before it. */
const monitorReads = () =>
  fs.existsSync(log)
    ? fs
        .readFileSync(log, 'utf8')
        .split('\n')
        .filter((line) => line.startsWith(JSON.stringify(['pr', 'view', PR_URL]).slice(0, -1))).length
    : 0;

test.use({
  harnesses: 'claude',
  shellPath: [BIN],
  env: { PATH: withPath([BIN]) },
  seed: {
    claudeSessions: [{ id: BOUND, cwd: 'pr-project', title: 'Bound to a merged PR', turns: ['hello'] }],
    userData: {
      'pr-monitors.json': [{ chatId: `claude:${BOUND}`, url: PR_URL, autoFix: true, addressComments: true, seen: [], claim: null }],
    },
  },
});

test("the monitor reads a merged PR once, not on every minute's sweep", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const side = page.getByRole('complementary');
  await expect(side.getByText('Bound to a merged PR', { exact: true }).first()).toBeVisible({ timeout: 30_000 });
  // the launch's sweep reads it
  await expect.poll(monitorReads, { timeout: 60_000 }).toBeGreaterThanOrEqual(1);
  const first = monitorReads();
  // two more minutes hold two more sweeps; the badge still shows the PR merged
  await page.waitForTimeout(130_000);
  expect(monitorReads()).toBe(first);
  await expect(side.locator(`[data-sidebar-chat="claude:${BOUND}"]`).first().locator('.thread-pr-badge')).toHaveClass(/\bmerged\b/);
  await page.screenshot({ path: testInfo.outputPath('sidebar.png') });
  testInfo.annotations.push({ type: 'monitor reads', description: String(first) });
});
