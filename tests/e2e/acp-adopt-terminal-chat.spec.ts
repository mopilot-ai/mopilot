// A chat started in opencode's own terminal, put in the sidebar: Settings → opencode lists it under Terminal chats; Add shows it
// as a chat with its messages. The database is seeded in the temp HOME, as the agent's CLI would have left it.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, expect } from './fixtures/app';
import { settingsEntry } from './fixtures/settings';

const SESSION = 'ses_terminal_chat_1';

function seedOpencode(home: string) {
  const dir = path.join(home, '.local', 'share', 'opencode');
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, 'opencode.db'));
  db.exec(
    'CREATE TABLE session (id TEXT, directory TEXT, title TEXT, parent_id TEXT, time_created INTEGER, time_updated INTEGER, time_archived INTEGER)',
  );
  db.exec('CREATE TABLE message (id TEXT, session_id TEXT, time_created INTEGER, data TEXT)');
  db.exec('CREATE TABLE part (id TEXT, message_id TEXT, session_id TEXT, time_created INTEGER, data TEXT)');
  const now = Date.now();
  db.prepare('INSERT INTO session VALUES (?,?,?,?,?,?,?)').run(SESSION, home, 'Terminal fix', null, now - 60_000, now - 30_000, null);
  const say = (id: string, role: string, text: string, at: number) => {
    db.prepare('INSERT INTO message VALUES (?,?,?,?)').run(id, SESSION, at, JSON.stringify({ role }));
    db.prepare('INSERT INTO part VALUES (?,?,?,?,?)').run(`p-${id}`, id, SESSION, at, JSON.stringify({ type: 'text', text }));
  };
  say('m1', 'user', 'adopt me from the terminal', now - 50_000);
  say('m2', 'assistant', 'adopted reply from the terminal', now - 40_000);
  db.close();
}

test.use({ harnesses: 'codex', acp: { opencode: { loadSession: true } }, seed: { files: (d) => seedOpencode(d.home) } });

test('a terminal chat of opencode is added to the sidebar with its messages', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1024, height: 682 });
  await page.locator('.sidebar-title').first().click();
  await settingsEntry(page).click();
  await page
    .locator('.settings-nav')
    .getByRole('button', { name: /^opencode/ })
    .click();
  const group = page.locator('[data-harness="opencode"]').getByText('Terminal chats');
  await expect(group).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('Terminal fix')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('terminal-chats-before.png') });
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByText('Added to your chats')).toBeVisible();
  // it leaves the list and opens as a chat holding what was said
  await expect(page.getByText('Terminal fix')).toHaveCount(0);
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.getByRole('main').getByText('adopt me from the terminal', { exact: true })).toBeVisible();
  await expect(page.getByRole('main').getByText('adopted reply from the terminal', { exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('terminal-chats-after.png') });
});
