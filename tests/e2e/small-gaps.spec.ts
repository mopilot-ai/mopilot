// Small things that did nothing or were missing: /plan in an ACP chat, where chat links open, choosing sites on a browser
// import, and restarting terminal chats after an account switch.
// e2e-covers: src/store/terminalRestart.ts electron/harness/terminal/accountRestart.cjs src/session/open.ts src/session/harness/acp.ts src/components/dialogs/BrowserImportSites.tsx src/components/pages/settings/Browser.tsx
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { twoCodexAccounts } from './fixtures/codexAccounts';
import { captureExternal, openedExternal } from './fixtures/externalUrls';
import { settingsEntry } from './fixtures/settings';
import { shootBoth, SYSTEM_THEME } from './fixtures/shoot';

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const send = async (page: Page, text: string) => {
  await composer(page).fill(text);
  await composer(page).press('Enter');
};
async function openSettings(page: Page, section: string) {
  await page.locator('.sidebar-title').first().click();
  await settingsEntry(page).click();
  await page.locator('.side-row', { hasText: section }).click();
}

const opencode = {
  configOptions: [
    {
      id: 'mode',
      name: 'Mode',
      category: 'mode',
      type: 'select',
      currentValue: 'build',
      options: ['build', 'plan'].map((value) => ({ value, name: value })),
    },
  ],
};

test.describe('an ACP chat', () => {
  test.use({
    harnesses: 'none',
    acp: { opencode },
    seed: { uiState: { prefs: { ...SYSTEM_THEME.prefs, defaultHarness: 'acp:opencode' } } },
  });

  test('/plan with a request turns Plan mode on and sends it once', async ({ page, harness }) => {
    await expect(composer(page)).toBeVisible();
    await send(page, '/plan fix it');
    await expect(page.getByRole('main').getByText('fake-acp: fix it', { exact: true })).toBeVisible();
    await expect(page.locator('.plan-chip')).toBeVisible();
    const log = harness.acpLog('opencode').filter((e) => e.kind === 'in');
    expect(log.some((e) => e.msg?.method === 'session/set_config_option' && e.msg.params.value === 'plan')).toBe(true);
    const sent = log.filter((e) => e.msg?.method === 'session/prompt' && e.msg.params.prompt.some((b: any) => b.text === 'fix it'));
    expect(sent).toHaveLength(1);
    await shootBoth(page, harness.app, 'acp-plan');
  });
});

test.describe('web links set to the default browser', () => {
  test.use({
    harnesses: 'none',
    acp: { opencode: {} },
    seed: { uiState: { prefs: { ...SYSTEM_THEME.prefs, defaultHarness: 'acp:opencode', webLinkDestination: 'default' } } },
  });

  test('a chat link leaves the app, the modified click opens it in the pane, and Settings says so', async ({ page, harness }) => {
    await send(page, 'read https://example.com/docs today');
    const link = page
      .getByRole('main')
      .getByRole('link', { name: /example\.com\/docs/ })
      .last();
    await captureExternal(harness);
    await link.click();
    await expect.poll(() => openedExternal(harness)).toEqual(['https://example.com/docs']);
    await expect(page.locator('.browser-bar')).toHaveCount(0);
    await link.click({ modifiers: [process.platform === 'darwin' ? 'Meta' : 'Control'] });
    await expect(page.locator('.browser-bar')).toBeVisible();
    expect(await openedExternal(harness)).toHaveLength(1);
    await openSettings(page, 'Browser');
    await expect(page.getByText('Open web links in', { exact: true })).toBeVisible();
    await shootBoth(page, harness.app, 'settings-web-links');
  });
});

test.describe('a browser import with chosen sites', () => {
  test.use({ seed: { uiState: SYSTEM_THEME } });

  test('lists the sites and runs only the checked ones', async ({ page, harness }) => {
    // no browser on the runner has a profile to read: main's import steps are stood in for
    await harness.app.evaluate(({ ipcMain }) => {
      const stand = (channel: string, fn: (...args: any[]) => unknown) => {
        ipcMain.removeHandler(channel);
        ipcMain.handle(channel, (_e, ...args) => fn(...args));
      };
      stand('browser:import:sources', () => [
        {
          id: 'chrome',
          name: 'Google Chrome',
          kind: 'chromium',
          status: 'ready',
          profiles: [{ id: 'Default', name: 'Work', path: '/c' }],
          kinds: { bookmarks: true, history: true, cookies: true, passwords: true },
          passwordFile: false,
        },
      ]);
      stand('browser:import:start', () => ({
        ok: true,
        jobId: 'j1',
        failed: {},
        sites: [
          { site: 'github.com', count: 12, logins: 1, sensitive: false, reason: null },
          { site: 'example-bank.com', count: 4, logins: 0, sensitive: true, reason: 'Banking' },
        ],
      }));
      stand('browser:import:run', (request) => {
        (globalThis as any).__importRun = request;
        return { ok: true, results: { cookies: { status: 'ok', imported: 12 } } };
      });
    });
    await openSettings(page, 'Browser');
    await page.getByRole('button', { name: 'Import…', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Import from your browser' });
    await dialog.getByRole('checkbox', { name: 'Choose which sites' }).check();
    await dialog.getByRole('button', { name: 'Import', exact: true }).click();
    await dialog.getByRole('checkbox', { name: /^example-bank\.com/ }).uncheck();
    await shootBoth(page, harness.app, 'import-choose-sites');
    await dialog.getByRole('button', { name: 'Import', exact: true }).click();
    await expect.poll(() => harness.app.evaluate(() => (globalThis as any).__importRun)).toEqual({ jobId: 'j1', sites: ['github.com'] });
  });
});

const BIN = fs.mkdtempSync(path.join(os.tmpdir(), 'small-gaps-'));
const RUNS = path.join(BIN, 'runs');
// a Codex CLI that says which login it was started on and stays up
fs.writeFileSync(path.join(BIN, 'codex'), `#!/bin/sh\necho "home=$CODEX_HOME" >> "${RUNS}"\nexec sleep 600\n`, { mode: 0o755 });
const homes = () => (fs.existsSync(RUNS) ? fs.readFileSync(RUNS, 'utf8').split('\n').filter(Boolean) : []);

test.describe('a Codex terminal chat', () => {
  test.use({ harnesses: 'both', shellPath: [BIN], seed: { files: (d) => twoCodexAccounts(d), uiState: SYSTEM_THEME } });

  test('after an account switch, Restart starts it on the new login', async ({ page, harness }) => {
    await page.getByRole('button', { name: 'Add files and more' }).click();
    await page.locator('.add-panel-item', { hasText: /^Codex$/ }).click();
    await expect.poll(() => homes().length).toBe(1);
    await openSettings(page, 'Accounts & billing');
    await page.locator('.acct-row', { hasText: 'second@example.test' }).getByRole('button', { name: 'Use' }).click();
    const toast = page.locator('.toast', { hasText: '1 Codex terminal still uses the old account.' });
    await expect(toast).toBeVisible();
    await shootBoth(page, harness.app, 'restart-terminals');
    await toast.getByRole('button', { name: 'Restart', exact: true }).click();
    await expect.poll(() => homes().length).toBe(2);
    expect(homes()[1]).toMatch(/accounts[\\/]second$/);
  });
});
