// Global Auto hands the same chat off when Claude's current login is limited and automatic account switching is off.
// e2e-covers: electron/app/sessions.cjs electron/harness/claude/adapter.cjs electron/session/limitContinue.cjs
import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type Dirs } from './fixtures/app';

const SESSION = '7c1e4b2a-9d3f-4e5a-8b6c-1f2e3d4c5b6a';
const CHAT = `claude:${SESSION}`;
const TITLE = 'Auto quota handoff';

test.use({
  harnesses: 'both',
  seed: {
    uiState: { prefs: { autoContinueOnLimit: false, autoSwitchHarnessOnLimit: false } },
    claudeSessions: [{ id: SESSION, cwd: 'work', title: TITLE, turns: ['an earlier request'] }],
    threads: {
      [`${encodeURIComponent(CHAT)}.v2`]: {
        schemaVersion: 2,
        id: CHAT,
        segments: [{ kind: 'claude', nativeId: SESSION, start: 0, count: null }],
        // Hold the existing route so this turn reaches Claude before its limit is reported.
        meta: { config: { autoRoute: 'global', autoRouteState: { turns: 1, switchedAt: 1 } } },
        updatedAt: Date.now(),
      },
    },
    files: (d: Dirs) => {
      fs.writeFileSync(path.join(d.claudeHome, '.fake-limited'), '');
      const second = { id: 'second', email: 'second@example.test', subscriptionType: 'max', authMethod: 'claude.ai', loggedIn: true };
      fs.writeFileSync(
        path.join(d.userData, 'claude-accounts.json'),
        JSON.stringify({ active: 'default', autoSwitch: false, accounts: [second] }),
      );
    },
  },
});

test('Global Auto switches past a Claude limit despite an unused login in the source pool', async ({ page, harness }) => {
  await page.setViewportSize({ width: 1024, height: 682 });
  await page.getByRole('complementary').getByText(TITLE, { exact: true }).first().click();
  const transcript = page.getByRole('main');
  await expect(transcript.getByText('fake-claude: an earlier request', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Select model' })).toContainText('Auto');
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Keep working');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(transcript.getByText('Claude AI usage limit reached', { exact: true })).toBeVisible();
  await expect(transcript.getByText(/fake-codex:.*\bContinue$/s)).toBeVisible({ timeout: 20_000 });
  await expect(transcript.getByText('fake-claude: an earlier request', { exact: true })).toBeVisible();
  const continuations = harness
    .codexLog()
    .filter((entry) => entry.method === 'turn/start' && /(^|\n)Continue$/.test(entry.params.input?.[0]?.text ?? ''));
  expect(continuations).toHaveLength(1);
});
