// Claude Code's controls in states only unit tests had reached: the expired sign-in banner, an API key's "Use it", the plugins' Retry and the MCP server rows.
// e2e-covers: src/components/harness/claude/parts.tsx src/components/harness/claude/Extensions.tsx src/components/harness/claude/OwnSubscription.tsx src/components/harness/claude/ClaudeMcp.tsx src/session/harness/claude/accounts.ts
// e2e-runner: nightly
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect, type Dirs, type Harness } from './fixtures/app';
import { sendMessage, startClaudeChat } from './fixtures/accountsPage';
import { captureExternal } from './fixtures/externalUrls';
import { settingsEntry } from './fixtures/settings';
import { sent, spy } from './fixtures/standIpc';

const STATES_CLAUDE = path.resolve(__dirname, 'fixtures/fake-claude-states.mjs');
const withStates = { uiState: { prefs: { claudeBin: STATES_CLAUDE } } };

const transcript = (page: Page) => page.getByRole('main');
const banner = (page: Page) => page.locator('.acct-banner', { hasText: 'has expired' });
const recheck = (page: Page) => banner(page).getByRole('button', { name: 'Re-check', exact: true });
const stillOut = (page: Page) => page.getByText('Claude Code is still signed out. Finish `claude auth login`, then re-check.');
const signedIn = (page: Page) => page.getByText('Claude Code is signed in.', { exact: true });
const claudeFile = (h: Harness, name: string) => path.join(h.env.CLAUDE_CONFIG_DIR, name);

async function openClaudeSettings(page: Page, tab: 'Overview' | 'Extensions') {
  await page.locator('.sidebar-title').first().click();
  await settingsEntry(page).click();
  await page.locator('.side-row', { hasText: 'Claude Code' }).first().click();
  await page.locator('.settings-tabs').getByText(tab, { exact: true }).click();
}

// a new chat never shows it: with Claude Code signed out new chats start in another agent, or the welcome page takes over
test.describe('the expired sign-in banner, on the login new chats use', () => {
  test.use({ harnesses: 'both' });

  test('Re-check keeps it while signed out, and clears it once signed in', async ({ page, harness }) => {
    await startClaudeChat(page, 'hello there');
    await expect(transcript(page).getByText('fake-claude: hello there', { exact: true })).toBeVisible();
    fs.writeFileSync(claudeFile(harness, '.fake-expired'), '');
    fs.writeFileSync(claudeFile(harness, '.fake-signed-out'), '');
    await sendMessage(page, 'and again');
    await expect(banner(page)).toContainText('Your Claude Code sign-in');
    await spy(harness, ['claude:detect', 'claude:refreshAccounts']);
    await recheck(page).click();
    await expect(stillOut(page)).toBeVisible();
    await expect(banner(page)).toBeVisible();
    await expect.poll(async () => (await sent(harness, 'claude:refreshAccounts')).length).toBeGreaterThan(0);
    // the check that tries the login with a real call
    await expect.poll(async () => (await sent(harness, 'claude:detect')).some((a) => a[2] === true)).toBe(true);
    fs.rmSync(claudeFile(harness, '.fake-expired'));
    fs.rmSync(claudeFile(harness, '.fake-signed-out'));
    await recheck(page).click();
    await expect(signedIn(page)).toBeVisible();
    await expect(banner(page)).toHaveCount(0);
    await sendMessage(page, 'hello again');
    await expect(transcript(page).getByText('fake-claude: hello again', { exact: true })).toBeVisible();
  });
});

const PINNED = '6a1d9a8c-1b2f-4c6d-9e7a-0f1e2d3c4b5a';
const secondFolder = (d: { userData: string }) => path.join(d.userData, 'claude-accounts', 'second');

test.describe("the expired sign-in banner, on a chat's own login", () => {
  test.use({
    harnesses: 'claude',
    seed: {
      uiState: { claudeChats: { [`claude:${PINNED}`]: { id: 'second', pinned: true } } },
      claudeSessions: [{ id: PINNED, cwd: 'work', title: 'Pinned to the second login', turns: ['an old message'] }],
      files: (d: Dirs) => {
        const second = { id: 'second', email: 'second@example.test', subscriptionType: 'max', authMethod: 'claude.ai', loggedIn: true };
        fs.writeFileSync(
          path.join(d.userData, 'claude-accounts.json'),
          JSON.stringify({ active: 'default', autoSwitch: false, accounts: [second] }),
        );
        fs.mkdirSync(secondFolder(d), { recursive: true });
        fs.writeFileSync(path.join(secondFolder(d), '.fake-signed-out'), '');
      },
    },
  });

  test('Re-check answers for that login, not for the one new chats use', async ({ page, harness }) => {
    await page.getByText('Pinned to the second login').first().click();
    await expect(banner(page)).toContainText('Your Claude Code sign-in');
    await recheck(page).click();
    await expect(stillOut(page)).toBeVisible();
    await expect(signedIn(page)).toHaveCount(0);
    await expect(banner(page)).toBeVisible();
    await expect(stillOut(page)).toHaveCount(0, { timeout: 20_000 });
    // signing it in again and giving up is said of it too
    const letGo = harness.holdClaudeLogin();
    await banner(page).getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.locator('.side-pane .xterm').first().click();
    await page.keyboard.press('Control+c');
    await expect(stillOut(page)).toBeVisible();
    await expect(signedIn(page)).toHaveCount(0);
    await expect(banner(page)).toBeVisible();
    letGo();
    fs.rmSync(path.join(secondFolder({ userData: harness.env.MOPILOT_USER_DATA }), '.fake-signed-out'));
    await recheck(page).click();
    await expect(signedIn(page)).toBeVisible();
    await expect(banner(page)).toHaveCount(0);
  });
});

test.describe('an API key bills the chats of a signed-in subscription', () => {
  test.use({
    harnesses: 'claude',
    seed: {
      files: (d: Dirs) => {
        // a made-up key, as an earlier version stored it; nothing is ever called with it
        fs.writeFileSync(path.join(d.userData, 'claude-api-key'), 'sk-ant-test-not-a-key');
        fs.writeFileSync(path.join(d.userData, 'claude-auth-mode'), 'apiKey');
      },
    },
  });

  test('"Use it" moves billing back to the subscription', async ({ page, harness }) => {
    await openClaudeSettings(page, 'Overview');
    const note = page.locator('.acct-own-sub');
    await expect(note).toContainText('is signed in, not in use.');
    await spy(harness, ['claude:setAuthMode']);
    await note.getByRole('button', { name: 'Use it' }).click();
    await expect.poll(() => sent(harness, 'claude:setAuthMode')).toEqual([['subscription']]);
    await expect(note).toHaveCount(0);
    await expect
      .poll(() => fs.readFileSync(path.join(harness.env.MOPILOT_USER_DATA, 'claude-auth-mode'), 'utf8').trim())
      .toBe('subscription');
    await page.locator('.side-row', { hasText: 'Back to app' }).click();
    await startClaudeChat(page, 'on my plan');
    await expect(transcript(page).getByText('fake-claude: on my plan', { exact: true })).toBeVisible();
    // the process that was sent the message started without the key
    const log = harness.claudeLog() as any[];
    const pid = log.find((l) => l.kind === 'in' && JSON.stringify(l.msg).includes('on my plan') && l.msg.type === 'user')?.pid;
    expect(log.find((l) => l.kind === 'argv' && l.pid === pid)?.billing.key).toBe(false);
  });
});

test.describe('Extensions when the plugins could not be read', () => {
  test.use({
    harnesses: 'claude',
    seed: { ...withStates, files: (d: Dirs) => fs.writeFileSync(path.join(d.claudeHome, '.fake-extensions-broken'), '') },
  });

  test('Retry reads them again', async ({ page, harness }) => {
    await openClaudeSettings(page, 'Extensions');
    const plugins = page.locator('.settings-group', { hasText: 'Install a plugin' });
    await expect(plugins).toContainText("Couldn't read the plugins", { timeout: 30_000 });
    await spy(harness, ['claude:catalog']);
    fs.rmSync(claudeFile(harness, '.fake-extensions-broken'));
    await plugins.getByRole('button', { name: 'Retry' }).click();
    await expect(plugins).toContainText('No plugins installed', { timeout: 30_000 });
    await expect(plugins.getByRole('button', { name: 'Retry' })).toHaveCount(0);
    await expect(page.getByText('None configured')).toBeVisible();
    expect((await sent(harness, 'claude:catalog')).length).toBeGreaterThan(0);
  });
});

const SERVERS = [
  { name: 'claude.ai Linear', status: 'needs-auth', scope: 'claudeai' },
  { name: 'claude.ai Slack', status: 'connected', scope: 'claudeai' },
  { name: 'tracker', status: 'needs-auth', scope: 'user' },
];

test.describe('Extensions with connectors and a server that needs a sign-in', () => {
  test.use({
    harnesses: 'claude',
    seed: {
      ...withStates,
      files: (d: Dirs) => fs.writeFileSync(path.join(d.claudeHome, '.fake-mcp-servers.json'), JSON.stringify(SERVERS)),
    },
  });

  const row = (page: Page, name: string) => page.locator('.settings-row', { hasText: name });

  test('"Connect in Claude" and "Manage in Claude" open the connectors page and ask for a refresh', async ({ page, harness }) => {
    await openClaudeSettings(page, 'Extensions');
    const linear = row(page, 'claude.ai Linear');
    const note = page.getByText('Finish connecting in Claude with the same account used in MoPilot, then refresh status.');
    const opened = await captureExternal(harness);
    await expect(note).toHaveCount(0);
    await linear.getByRole('button', { name: 'Connect in Claude' }).click({ timeout: 30_000 });
    await expect.poll(opened).toEqual(['https://claude.ai/customize/connectors']);
    await expect(note).toBeVisible();
    await row(page, 'claude.ai Slack').getByRole('button', { name: 'Manage in Claude' }).click();
    await expect.poll(async () => (await opened()).length).toBe(2);
    // connected over there: the refresh the note asks for shows it
    fs.writeFileSync(
      claudeFile(harness, '.fake-mcp-servers.json'),
      JSON.stringify(SERVERS.map((s) => (s.name === 'claude.ai Linear' ? { ...s, status: 'connected' } : s))),
    );
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(linear.getByRole('button', { name: 'Manage in Claude' })).toBeVisible();
  });

  test('"Sign in" runs the login in a terminal, "Cancel sign-in" ends it, and a finished one connects', async ({ page, harness }) => {
    await openClaudeSettings(page, 'Extensions');
    const tracker = row(page, 'tracker');
    const signIn = tracker.getByRole('button', { name: 'Sign in', exact: true });
    const cancel = page.getByRole('button', { name: 'Cancel sign-in' });
    const terminal = page.locator('.term-view');
    const pidFile = claudeFile(harness, '.fake-mcp-login-pid');
    const running = () => {
      try {
        process.kill(Number(fs.readFileSync(pidFile, 'utf8')), 0);
        return true;
      } catch {
        return false;
      }
    };
    await spy(harness, ['claude:extras']);
    await signIn.click({ timeout: 30_000 });
    await expect(terminal).toContainText('finish signing in to tracker');
    expect(running()).toBe(true);
    const reads = (await sent(harness, 'claude:extras')).length;
    await cancel.click();
    await expect(terminal).toHaveCount(0);
    await expect.poll(running).toBe(false);
    await expect.poll(async () => (await sent(harness, 'claude:extras')).length).toBeGreaterThan(reads);
    await expect(page.getByText('Sign-in did not finish.', { exact: false })).toHaveCount(0);
    // again, and this time the browser's part finishes
    fs.rmSync(pidFile);
    await signIn.click();
    await expect(terminal).toContainText('finish signing in to tracker');
    fs.writeFileSync(claudeFile(harness, '.fake-mcp-login-done'), '');
    await expect(terminal).toHaveCount(0);
    await expect(tracker).toContainText('connected', { ignoreCase: true });
    await expect(signIn).toHaveCount(0);
  });
});
