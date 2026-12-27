// Chat mention chips in the message field, Message another chat, and the Worktree suggestion: each press is checked where
// its result lands.
// e2e-covers: src/components/composer/ComposerInput.tsx src/components/composer/WorktreeHint.tsx
// e2e-runner: nightly
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { Page } from '@playwright/test';
import { sessionToken } from '../../shared/sessionMentions.mjs';
import { test, expect, type Harness } from './fixtures/app';

test.use({ harnesses: 'codex', seed: { uiState: { prefs: { defaultHarness: 'codex' } } } });

const box = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const chats = (h: Harness) => {
  const dir = path.join(h.dir, 'userData', 'threads');
  return fs.existsSync(dir)
    ? fs
        .readdirSync(dir)
        .filter((f) => f.endsWith('.v2'))
        .map((f) => decodeURIComponent(f.slice(0, -3)))
    : [];
};
const send = async (page: Page, text: string) => {
  await box(page).fill(text);
  await box(page).press('Enter');
  await expect(page.getByRole('main').getByText(`fake-codex: ${text}`)).toBeVisible();
};

test('a chat mention chip opens its chat and offers Open, Send message and Close', async ({ page, harness }) => {
  await expect(box(page)).toBeVisible();
  await send(page, 'alpha');
  await expect.poll(() => chats(harness).length).toBe(1);
  const [alpha] = chats(harness);
  await page.getByRole('button', { name: 'New chat' }).first().click();
  await send(page, 'beta');
  const main = page.getByRole('main');
  const inBeta = main.getByText('fake-codex: beta');
  const chip = box(page).locator('[data-session-token]');
  // a pasted reference becomes the chip, as one copied from another draft does
  const mention = async () => {
    await box(page).fill('ask ');
    await box(page).press('End');
    await page.evaluate(
      (text) => {
        const data = new DataTransfer();
        data.setData('text/plain', text);
        document.activeElement!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
      },
      sessionToken(alpha, 'Alpha'),
    );
    await expect(chip).toHaveCount(1);
  };

  await mention();
  await chip.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Close' }).click();
  await expect(page.getByRole('menuitem', { name: 'Open chat' })).toHaveCount(0);
  await expect(inBeta).toBeVisible();
  await chip.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Send message' }).click();
  const compose = page.getByRole('dialog', { name: 'Message another chat' });
  await expect(compose).toBeVisible();
  await compose.getByRole('button', { name: 'Close' }).click();
  await expect(compose).toHaveCount(0);

  await page.getByRole('button', { name: 'Add files and more' }).click();
  await page.locator('.add-panel-item', { hasText: 'Message another chat' }).click();
  await expect(compose).toBeVisible();
  await compose.getByRole('button', { name: 'Close' }).click();

  await chip.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Open chat' }).click();
  await expect(main.getByText('fake-codex: alpha')).toBeVisible();
  // and a plain click on the chip opens it too
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(inBeta).toBeVisible();
  await mention();
  await chip.click();
  await expect(main.getByText('fake-codex: alpha')).toBeVisible();
});

test('the Worktree suggestion turns Worktree on, and its × keeps it away', async ({ page, harness }) => {
  await expect(box(page)).toBeVisible();
  const repo = path.join(harness.dir, 'home', 'work', 'demo');
  fs.mkdirSync(repo, { recursive: true });
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n');
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('-c', 'user.name=e2e', '-c', 'user.email=e2e@example.com', 'commit', '-q', '-m', 'init');
  await harness.app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as any;
  }, repo);
  await page.getByRole('complementary').getByRole('button', { name: 'Add new project' }).click();
  await expect(page.locator('.project-row', { hasText: 'demo' })).toBeVisible();
  const newChat = async () => {
    await page.locator('.project-row', { hasText: 'demo' }).hover();
    await page.getByRole('button', { name: 'New chat in demo' }).click();
  };
  await newChat();
  // a turn under way in the folder itself
  const log = path.join(harness.dir, 'fake-codex.jsonl');
  fs.writeFileSync(`${log}.hold-next`, '');
  await box(page).fill('keep working');
  await box(page).press('Enter');
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
  await newChat();
  const hint = page.locator('.wt-hint');
  const worktree = page.locator('label.ctx-check input');
  await expect(worktree).not.toBeChecked();
  await hint.getByRole('button', { name: 'Turn on' }).click();
  await expect(worktree).toBeChecked();
  await expect(hint).toHaveCount(0);
  await page.locator('label.ctx-check').click();
  await expect(hint).toBeVisible();
  await hint.getByRole('button', { name: 'Dismiss' }).click();
  await expect(hint).toHaveCount(0);
  await expect(worktree).not.toBeChecked();
  fs.writeFileSync(`${log}.release`, '');
});
