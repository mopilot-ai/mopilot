// A bot's worker works where its owner means, in the real app: the owner names a git folder, the bot starts a worker on an item there, and the worker edits a file in a worktree of its own on its own branch. Its card and its row under the bot are there, opening it keeps the Bots page, and the item says Working. In a turn the owner did not begin the same tool leaves a card that starts in that folder when the owner clicks it.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { Page } from '@playwright/test';
import { test, expect, type Harness } from './fixtures/app';
import { send } from './fixtures/mm3Journey';
import { SYSTEM_THEME, shootBoth } from './fixtures/shoot';

const botsRow = (p: Page) => p.getByRole('complementary').getByRole('button', { name: /^Bots/ });
// a tab's name carries its count ("Chats 1")
const tab = (p: Page, name: string) => p.getByRole('button', { name: new RegExp(`^${name}( \\d+)?$`) });
const main = (p: Page) => p.getByRole('main');
const botNav = (p: Page) => p.getByRole('navigation', { name: 'Bot' });
const nav = (p: Page) => p.locator('.page-nav-column .sidebar-section[aria-label="Bots"]');
const idle = (page: Page) => expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0, { timeout: 60_000 });
const codex = (tool: string, args: object) => `MCPCU ${tool} ${JSON.stringify(args)}`;

/** The repository the owner names: a plain git folder that is none of the app's saved projects. */
const repoIn = (h: Harness) => path.join(h.dir, 'home', 'work', 'shop');
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

/** The chats started from another chat, by id, with the journal's record of each (main's journal). */
const children = (h: Harness): [string, any][] => {
  try {
    return Object.entries(JSON.parse(fs.readFileSync(path.join(h.dir, 'userData', 'orchestration.json'), 'utf8')).children ?? {});
  } catch {
    return [];
  }
};

test.use({
  harnesses: 'codex',
  env: { MOPILOT_FLAGS: 'molly=1' },
  seed: {
    uiState: SYSTEM_THEME,
    files: ({ home }) => {
      const repo = path.join(home, 'work', 'shop');
      fs.mkdirSync(repo, { recursive: true });
      fs.writeFileSync(path.join(repo, 'README.md'), 'The shop\n');
      git(repo, 'init', '-q', '-b', 'main');
      git(repo, 'add', '.');
      git(repo, '-c', 'user.name=e2e', '-c', 'user.email=e2e@example.test', 'commit', '-q', '-m', 'init');
    },
  },
});

test('the owner names a git folder: the worker edits a file in its own worktree and branch, and stays the bot’s own chat', async ({
  harness,
  page,
}) => {
  test.setTimeout(420_000);
  const shop = repoIn(harness);
  await botsRow(page).click();
  await page.getByLabel(/^Message /).fill('hello');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(main(page).getByText('fake-codex: hello', { exact: true })).toBeVisible({ timeout: 90_000 });
  await idle(page);
  await send(page, codex('bot_item_add', { title: 'Fix the cart', done_means: 'The total adds up' }));
  await idle(page);
  await send(page, codex('bot_item_add', { title: 'Polish the footer', done_means: 'It reads well' }));
  await idle(page);

  // the owner's own message names the folder; the tool call in it starts the worker there (written so the bot's own turn does not read EDITFILE)
  const start = { item: 1, title: 'Cart fix', task: 'EDITFILE now: write the fix', project: shop };
  await send(page, codex('bot_worker_start', start).replace('EDITFILE', 'EDITFIL\\u0045'));
  await expect.poll(() => children(harness).length, { timeout: 90_000 }).toBe(1);
  await idle(page);
  const [id, child] = children(harness)[0];
  // its own worktree of the owner's repository, on a branch of its own: the project's checkout is untouched
  expect(child.useWorktree).toBe(true);
  expect(child.from).toBe(shop);
  expect(child.cwd).not.toBe(shop);
  const branch = git(child.cwd, 'rev-parse', '--abbrev-ref', 'HEAD');
  expect(branch).not.toBe('main');
  expect(branch).not.toBe('');
  expect(git(shop, 'worktree', 'list', '--porcelain')).toContain(child.cwd);

  // the worker asks before it writes: the bot's page counts it, from the Bots column and from the Chats tab
  const request = page.locator('.needs-you-row');
  await expect(request).toBeVisible({ timeout: 90_000 });
  await expect(nav(page).getByRole('img', { name: 'Needs you' }).first()).toBeVisible();
  // its row under the bot, named by the item it works on
  await expect(
    nav(page)
      .getByRole('group', { name: /workers$/ })
      .getByRole('button', { name: /Fix the cart/ }),
  ).toBeVisible();
  await tab(page, 'Chats').click();
  const row = main(page).getByRole('button', { name: /Worker chat · item #1/ });
  await expect(row).toBeVisible();
  await expect(botNav(page).getByRole('button', { name: /^Chats/ })).toContainText('1');
  await shootBoth(page, harness.app, 'bots-workers-running');

  // its card in the Home Chat opens it on the Bots page, never as an ordinary chat
  await tab(page, 'Chat').click();
  const card = main(page)
    .getByRole('button', { name: /Cart fix/ })
    .first();
  await expect(card).toBeVisible({ timeout: 30_000 });
  await card.click();
  await expect(botNav(page)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Back to chats' })).toBeVisible();
  await expect(
    main(page)
      .getByText(/EDITFILE now: write the fix/)
      .first(),
  ).toBeVisible({ timeout: 30_000 });
  await shootBoth(page, harness.app, 'bots-workers-open');

  // approving the edit, in the worker's own chat (the strip in the Home Chat lists its workers' requests, not its own),
  // writes the file in the worktree, and only there
  await main(page)
    .getByRole('button', { name: /^(Yes|Allow)/ })
    .first()
    .click();
  await expect.poll(() => fs.existsSync(path.join(child.cwd, 'hello.txt')), { timeout: 90_000 }).toBe(true);
  expect(fs.existsSync(path.join(shop, 'hello.txt'))).toBe(false);
  // the worker's record is the bot's: marked in its chat meta, and the item says Working
  await expect.poll(async () => page.evaluate(async (chat) => (await window.native.session.snapshot(chat)) !== null, id)).toBe(true);
  await tab(page, 'Items').click();
  await expect(main(page).getByRole('button', { name: /Fix the cart/ })).toContainText(/Working/i);
  await shootBoth(page, harness.app, 'bots-workers-item-working');
});

test('a turn the owner did not begin leaves a card that starts in that folder when the owner clicks it', async ({ harness, page }) => {
  test.setTimeout(420_000);
  const shop = repoIn(harness);
  await botsRow(page).click();
  await page.getByLabel(/^Message /).fill('hello');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(main(page).getByText('fake-codex: hello', { exact: true })).toBeVisible({ timeout: 90_000 });
  await idle(page);
  await send(page, codex('bot_item_add', { title: 'Polish the footer', done_means: 'It reads well' }));
  await idle(page);
  // the owner names the folder once, in their own words; a reminder later brings the bot back with no word of theirs
  await send(page, `Footer work goes in ${shop}`);
  await idle(page);
  const later = `MCPCU bot_worker_start ${JSON.stringify({ item: 1, title: 'Footer polish', task: 'Polish the footer text', project: shop })}`;
  await send(page, codex('bot_wait_create', { when: '1m', prompt: later }));
  await idle(page);
  const suggestion = main(page).getByRole('group', { name: '1 suggested task', exact: true });
  await expect(suggestion).toBeVisible({ timeout: 180_000 });
  await expect(suggestion.locator('.suggest-row')).toContainText('In a worktree');
  expect(children(harness)).toHaveLength(0);
  await shootBoth(page, harness.app, 'bots-workers-card');
  await suggestion.getByRole('button', { name: 'Start', exact: true }).click();
  await expect.poll(() => children(harness).length, { timeout: 90_000 }).toBe(1);
  const [, child] = children(harness)[0];
  expect(child.from).toBe(shop);
  expect(child.useWorktree).toBe(true);
  expect(child.cwd).not.toBe(shop);
  await tab(page, 'Chats').click();
  await expect(main(page).getByRole('button', { name: /Worker chat · item #1/ })).toBeVisible({ timeout: 30_000 });
  await tab(page, 'Items').click();
  await expect(main(page).getByRole('button', { name: /Polish the footer/ })).toContainText(/Working/i);
});
