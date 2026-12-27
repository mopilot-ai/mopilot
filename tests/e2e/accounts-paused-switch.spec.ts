// A paused login is skipped when MoPilot moves a chat by itself, on both agents: the login in use runs out of usage in a chat, the chat goes on with the login that is NOT paused (named in the note by the name the user gave it), the paused one with the most left is untouched, and after Resume the same limit takes it. Real app, fake Codex and fake Claude Code with three logins each.
// e2e-covers: electron/identity/accounts/limits.cjs electron/identity/contract/switch.cjs electron/identity/codexAccounts.cjs electron/identity/accountMeta.cjs src/components/accounts/AccountListRow.tsx
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect, type Dirs, type Harness } from './fixtures/app';
import { accountRow, backToApp, openAccounts, renameAccount, sendMessage, setPaused, startClaudeChat } from './fixtures/accountsPage';
import { threeCodexAccounts } from './fixtures/codexAccounts';
import { SYSTEM_THEME, shootBoth } from './fixtures/shoot';

const transcript = (page: Page) => page.getByRole('main');

test.describe('Codex: three logins', () => {
  test.use({ seed: { files: threeCodexAccounts, uiState: SYSTEM_THEME } });

  test('the paused login with the most left is skipped; after Resume the next limit takes it', async ({ page, harness }) => {
    await page.setViewportSize({ width: 1024, height: 682 });
    // "second" has the most left; the user pauses it and names "third"
    await openAccounts(page);
    await renameAccount(page, 'codex:third', 'third@example.test', 'Side project');
    await setPaused(page, 'codex:second', 'second@example.test', true);
    await expect(accountRow(page, 'codex:second').getByText('Paused', { exact: true })).toBeVisible();
    await expect(accountRow(page, 'codex:third').locator('.acct-email')).toHaveText('Side project');
    await shootBoth(page, harness.app, 'paused-switch-accounts');
    await backToApp(page);

    // the CLI's own login runs out in a chat: it goes on with "third", by its name, and never touches "second"
    await sendMessage(page, 'USAGELIMIT build the report');
    const moved = transcript(page).getByText(/^Usage limit reached(?: on .+?)?\. Continued on Side project$/);
    await expect(moved).toBeVisible();
    await expect(transcript(page).getByText('fake-codex: Continue where you left off.', { exact: true })).toBeVisible({ timeout: 20_000 });
    await moved.scrollIntoViewIfNeeded();
    await shootBoth(page, harness.app, 'paused-switch-moved');
    const view = await page.evaluate(() => (window as any).native.accounts.list());
    expect(Object.values(view.chatAccounts).map((c: any) => c.id)).toEqual(['third']);
    expect(view.active).toBe('third');
    expect(view.accounts.find((a: any) => a.id === 'second').chats).toBe(0);

    // resumed, it is taken by the next limit: the chat's login ("third") runs out too
    await openAccounts(page);
    await setPaused(page, 'codex:second', 'second@example.test', false);
    await expect(accountRow(page, 'codex:second').getByText('Paused', { exact: true })).toHaveCount(0);
    await backToApp(page);
    fs.writeFileSync(path.join(harness.env.CODEX_HOME, '.fake-limited-logins'), JSON.stringify(['acct-first', 'acct-third']));
    await sendMessage(page, 'USAGELIMIT and the summary');
    const taken = transcript(page).getByText(/^Usage limit reached(?: on .+?)?\. Continued on second@example\.test$/);
    await expect(taken).toBeVisible();
    await taken.scrollIntoViewIfNeeded();
    await shootBoth(page, harness.app, 'paused-switch-resumed');
    const after = await page.evaluate(() => (window as any).native.accounts.list());
    expect(after.active).toBe('second');
  });
});

/** What each fake CLI process read, with the login folder it ran as. */
function inputsByLogin(h: Harness) {
  const dirOf = new Map<number, string>();
  const out: { login: string; text: string }[] = [];
  for (const l of h.claudeLog()) {
    if (l.kind === 'argv' && (l as any).configDir) dirOf.set(l.pid, path.basename((l as any).configDir));
    if (l.kind === 'in' && l.msg?.type === 'user') {
      const c = l.msg.message?.content;
      const text = typeof c === 'string' ? c : (c ?? []).map((b: any) => b.text ?? '').join('');
      out.push({ login: dirOf.get(l.pid) ?? '?', text });
    }
  }
  return out;
}

/** The CLI's own login is out of usage; "spare" (the most left, 5% used) is paused and "work" (60% used) is named. */
function threeClaudeLogins(d: Dirs) {
  fs.writeFileSync(path.join(d.claudeHome, '.fake-limited'), '');
  const login = (id: string) => ({ id, email: `${id}@example.test`, subscriptionType: 'max', authMethod: 'claude.ai', loggedIn: true });
  fs.writeFileSync(
    path.join(d.userData, 'claude-accounts.json'),
    JSON.stringify({ active: 'default', autoSwitch: true, accounts: [login('spare'), login('work')] }),
  );
  for (const [id, used] of [
    ['spare', 5],
    ['work', 60],
  ] as const) {
    const dir = path.join(d.userData, 'claude-accounts', id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '.fake-usage-used'), String(used));
  }
  const entries = { '["claude","spare"]': { paused: true }, '["claude","work"]': { name: 'Side project' } };
  fs.writeFileSync(path.join(d.userData, 'account-meta.json'), JSON.stringify({ version: 1, entries }));
}

test.describe('Claude Code: three logins', () => {
  test.use({ harnesses: 'claude', seed: { files: threeClaudeLogins, uiState: SYSTEM_THEME } });

  test('the paused login with the most left is skipped; after Resume the next limit takes it', async ({ page, harness }) => {
    await page.setViewportSize({ width: 1024, height: 682 });
    await startClaudeChat(page, 'hello there');
    const moved = transcript(page).getByText(/^Max limit reached(?: on .+?)?\. Continued on Side project$/);
    await expect(moved).toBeVisible();
    await expect(transcript(page).getByText('fake-claude: Continue where you left off.', { exact: true })).toBeVisible();
    await moved.scrollIntoViewIfNeeded();
    await shootBoth(page, harness.app, 'paused-switch-claude-moved');
    const sent = inputsByLogin(harness);
    expect(sent.find((m) => m.text === 'Continue where you left off.')?.login).toBe('work');
    // the paused login answers the app's own /usage reads and is sent no chat message
    expect(sent.filter((m) => m.login === 'spare' && m.text !== '/usage')).toEqual([]);

    // resumed, it is a login like the others again: "work" runs out as well, and the chat goes on there
    await page.evaluate(() => (window as any).native.accountMeta.set('claude', 'spare', { paused: false }));
    // (the app links what ~/.claude holds into an added login's folder, its marker too: "work" gets a file of its own in the link's place)
    const mark = path.join(harness.env.MOPILOT_USER_DATA, 'claude-accounts', 'work', '.fake-limited');
    fs.rmSync(mark, { force: true });
    fs.writeFileSync(mark, '');
    await sendMessage(page, 'and the summary');
    const taken = transcript(page).getByText(/^Max limit reached(?: on .+?)?\. Continued on spare@example\.test$/);
    await expect(taken).toBeVisible();
    await taken.scrollIntoViewIfNeeded();
    await shootBoth(page, harness.app, 'paused-switch-claude-resumed');
    // the message was asked on the login the chat had moved to, and goes on on the resumed one
    const logins = (text: string) => inputsByLogin(harness).flatMap((m) => (m.text === text ? [m.login] : []));
    await expect.poll(() => logins('Continue where you left off.')).toEqual(['work', 'spare']);
    expect(logins('and the summary')).toEqual(['work']);
  });
});
