// A chat with a pull request (its row menu, its row badge, the chip in its message) and the mopilot:// links.
// e2e-runner: nightly
// e2e-covers: src/components/sidebar/ThreadMenu.tsx src/components/sidebar/ThreadPullRequestBadge.tsx src/components/markdown/PullRequestLink.tsx electron/platform/openLinks.cjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect, type Harness } from './fixtures/app';
import { captureExternal } from './fixtures/externalUrls';
import { fakeGhBin, PR_URL } from './fixtures/fakeGh';
import { withPath } from './fixtures/nodeCommand';

const BOUND = '6a1f0c2e-3b4d-4e5f-8a9b-0c1d2e3f4a72';
const { dir: BIN } = fakeGhBin(fs.mkdtempSync(path.join(os.tmpdir(), 'sweep-pr-links-')));

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const home = (page: Page) => page.getByRole('heading', { name: 'What should we build?' });
const row = (page: Page) => page.getByRole('complementary').locator(`[data-sidebar-chat="claude:${BOUND}"]`).first();
const open = (harness: Harness, url: string) =>
  harness.app.evaluate(({ app }, u) => void app.emit('open-url', { preventDefault() {} }, u), url);

test.use({
  harnesses: 'claude',
  shellPath: [BIN],
  mainRequire: [path.resolve('tests/e2e/fixtures/sweep-work-quick-actions.cjs')],
  env: { PATH: withPath([BIN]), MOPILOT_HOST_DEV: '1' },
  seed: {
    claudeSessions: [{ id: BOUND, cwd: 'pr-project', title: 'Fix the parser chat', turns: ['hello'] }],
    userData: {
      'pr-monitors.json': [{ chatId: `claude:${BOUND}`, url: PR_URL, autoFix: false, addressComments: false, seen: [], claim: null }],
    },
  },
});

test('sweep-work: the chat’s row opens its pull request from the badge and the menu', async ({ page, harness }) => {
  test.setTimeout(150_000);
  const opened = await captureExternal(harness);
  await expect(home(page)).toBeVisible({ timeout: 45_000 });
  const badge = row(page).locator('.thread-pr-badge');
  await badge.click({ timeout: 45_000 });
  await expect.poll(opened).toEqual([PR_URL]);
  // the badge is its own button: the chat stays shut
  await expect(home(page)).toBeVisible();

  await row(page).click({ button: 'right' });
  await page.getByRole('menuitem', { name: /^Open PR/ }).click();
  await expect.poll(opened).toEqual([PR_URL, PR_URL]);

  await row(page).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'View PR page', exact: true }).click();
  await expect(page.getByRole('heading', { name: /Fix the parser/ })).toBeVisible({ timeout: 30_000 });
});

test('sweep-work: the pull request chip in a message opens it, in the app or with the modifier outside', async ({ page, harness }) => {
  test.setTimeout(150_000);
  const opened = await captureExternal(harness);
  await row(page).getByText('Fix the parser chat', { exact: true }).click({ timeout: 45_000 });
  await composer(page).fill(`Opened [PR #7](${PR_URL}).`);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const chip = page.getByRole('main').locator('.md-pr-chip').first();
  await chip.click({ timeout: 45_000, modifiers: ['ControlOrMeta'] });
  await expect.poll(opened).toEqual([PR_URL]);
  await chip.click();
  // the field shows the host alone until it has the focus
  const address = page.getByRole('textbox', { name: 'Browser address', exact: true });
  await address.focus();
  await expect(address).toHaveValue(PR_URL);
});

test('sweep-work: mopilot:// links draft a new chat, show the chat they name and fill Add a machine', async ({ page, harness }) => {
  test.setTimeout(150_000);
  await expect(home(page)).toBeVisible({ timeout: 45_000 });
  const folder = path.join(harness.dir, 'home', 'linked-project');
  fs.mkdirSync(folder, { recursive: true });
  await open(harness, `mopilot://chat/new?q=${encodeURIComponent('look at this')}&folder=${encodeURIComponent(folder)}`);
  await expect(composer(page)).toHaveText('look at this');
  await expect(page.getByRole('button', { name: 'Change project: linked-project' })).toBeVisible();

  await open(harness, `mopilot://chat/claude:${BOUND}`);
  await expect(page.getByRole('main').getByText('hello', { exact: true }).first()).toBeVisible();

  await open(harness, 'mopilot://settings/connections/ssh/add?host=me%40linked%3A2222');
  await expect(page.locator('.dialog', { hasText: 'Add a machine' }).getByLabel('Machine', { exact: true })).toHaveValue('me@linked:2222');
});
