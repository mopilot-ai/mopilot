// The older pull request view (the pages switch off, and any non-github.com link): its tabs, each failed read's Retry, a check's link, Open on GitHub and Review in a new chat.
// e2e-covers: src/components/pages/review/PullRequestView.tsx src/components/pages/Review.tsx
// e2e-runner: nightly
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect } from './fixtures/app';
import { captureExternal } from './fixtures/externalUrls';
import { fakeGhBin, PR_URL } from './fixtures/fakeGh';
import { withPath } from './fixtures/nodeCommand';
import { pickSidebarMenuItem } from './fixtures/sidebar';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-gh-old-'));
const SIGNED_OUT = path.join(DIR, 'signed-out');
const { dir: BIN } = fakeGhBin(DIR, { FAKE_GH_SIGNED_OUT: SIGNED_OUT });

test.use({ harnesses: 'both', shellPath: [BIN], env: { PATH: withPath([BIN]), MOPILOT_FLAGS: 'shared.codeHost.pages=0' } });

test('sweep-work: the older view’s tabs, retries, check link, Open on GitHub and review chat', async ({ page, harness }) => {
  test.setTimeout(240_000);
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  const opened = await captureExternal(harness);
  await pickSidebarMenuItem(page, 'Code Review');
  const row = page.locator('.review-pr-row', { hasText: 'Fix the parser' });
  await expect(row).toBeVisible({ timeout: 30_000 });
  fs.writeFileSync(SIGNED_OUT, '');
  await row.click();
  const main = page.getByRole('main');
  const failed = main.locator('.pr-load-failed');
  const readAgain = async () => {
    await expect(failed).toBeVisible({ timeout: 30_000 });
    fs.rmSync(SIGNED_OUT);
    await failed.getByRole('button', { name: 'Retry' }).click();
    await expect(failed).toHaveCount(0, { timeout: 30_000 });
  };
  await readAgain();
  await expect(main).toContainText('Parser fix.');

  fs.writeFileSync(SIGNED_OUT, '');
  await main.getByRole('button', { name: /^Files/ }).click();
  await readAgain();
  await expect(main).toContainText('parser.js');
  fs.writeFileSync(SIGNED_OUT, '');
  await main.getByRole('button', { name: /^Checks/ }).click();
  await readAgain();
  await main.getByRole('button', { name: /unit-tests/ }).click();
  await expect.poll(opened).toContain('https://github.com/acme/demo/actions/runs/1');
  await main.getByRole('button', { name: /^Overview/ }).click();
  await expect(main).toContainText('Parser fix.');

  await main.getByRole('button', { name: /Open on GitHub/ }).click();
  await expect.poll(opened).toContain(PR_URL);
  await main.getByRole('button', { name: 'Review in a new chat' }).click();
  await expect(main.getByText(/Review pull request/).first()).toBeVisible({ timeout: 45_000 });
});
