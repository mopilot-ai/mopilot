// Sidebar rows, dialog buttons and three settings states no spec had pressed: each press is followed by what the person sees change.
// e2e-runner: nightly
// e2e-covers: src/components/sidebar/SidebarHistory.tsx src/components/sidebar/MigrationBanner.tsx src/components/sidebar/SidebarUpdate.tsx
// e2e-covers: src/components/dialogs/QuitDialog.tsx src/components/dialogs/BugReportDialog.tsx src/components/dialogs/BrowserImportDialog.tsx
// e2e-covers: src/components/dialogs/DesignLoginDialog.tsx src/components/dialogs/ArchiveFamilyDialog.tsx
// e2e-covers: src/components/pages/settings/HarnessPage.tsx src/components/harness/codex/settingsImport.tsx
import type { Page } from '@playwright/test';
import { test, expect, type Harness } from './fixtures/app';
import { captureExternal, openedExternal } from './fixtures/externalUrls';
import { chat } from './fixtures/panelSweep';
import { openSettingsSection, settingsEntry } from './fixtures/settings';
import { archiveSidebarChat } from './fixtures/sidebar';
import { sent, stand } from './fixtures/standIpc';

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const sidebar = (page: Page) => page.getByRole('complementary');
/** Settings on one page, from the app. */
async function openSettings(page: Page, section: string) {
  await page.getByRole('button', { name: 'Open profile menu' }).click();
  await settingsEntry(page).click();
  await openSettingsSection(page, section);
}
const emit = (h: Harness, channel: string, ...args: unknown[]) =>
  h.app.evaluate(
    ({ BrowserWindow }, [c, a]) => {
      for (const w of BrowserWindow.getAllWindows()) w.webContents.send(c as string, ...(a as unknown[]));
    },
    [channel, args] as const,
  );

test.describe('sidebar rows', () => {
  test.use({ harnesses: 'claude' });

  test('the Computer History row, the migration banner and the waiting update row', async ({ page, harness }) => {
    const history = {
      status: 'paused',
      settings: { enabled: true, paused: true, apps: [], sites: [], retentionDays: 30, explainerSeen: true },
      suspended: [],
      error: null,
      settingsError: null,
    };
    await stand(harness, {
      'computerHistory:state': { ok: true, state: history, exclusions: { apps: [], healthSites: [] } },
      'computerHistory:days': { ok: true, state: history, days: [] },
      'migration:status': [{ id: '2026-10-threads-v2', result: 'failed' }],
      'migration:retry': [{ id: '2026-10-threads-v2', result: 'ok' }],
      'updates:state': { status: 'waiting', available: { version: '9.9.9' }, waiting: 'wifi' },
      'updates:download': { ok: true },
    });
    await page.reload();
    await sidebar(page)
      .getByRole('button', { name: /Download now$/ })
      .click();
    await expect.poll(async () => (await sent(harness, 'updates:download')).length).toBe(1);

    const banner = sidebar(page).getByTestId('migration-banner');
    await banner.getByRole('button', { name: 'Report' }).click();
    await expect(page.getByTestId('migration-report')).toBeVisible();
    await page.locator('.side-row', { hasText: 'Back to app' }).click();
    await banner.getByRole('button', { name: 'Retry' }).click();
    await expect(banner).toHaveCount(0);

    await sidebar(page)
      .getByRole('button', { name: /^Computer History · / })
      .click();
    await expect(page.getByRole('heading', { name: 'Computer History', exact: true }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Resume', exact: true })).toBeVisible();
  });
});

test.describe('quit and restart dialog', () => {
  test.use({ harnesses: 'claude' });

  test('Quit and stop them, Restart when idle and Restart now each answer main', async ({ page, harness }) => {
    await stand(harness, { 'updates:install': { ok: true } });
    await harness.app.evaluate(({ ipcMain }) => {
      const g = globalThis as any;
      g.__replies = [];
      ipcMain.on('exitGate:confirm:reply', (_e, ...args) => g.__replies.push(args));
    });
    const replies = () => harness.app.evaluate(() => (globalThis as any).__replies as unknown[][]);
    await expect(composer(page)).toBeVisible();
    const dialog = page.getByRole('alertdialog');
    await emit(harness, 'exitGate:confirm', 901, { reason: 'quit', text: '1 chat keeps running on this Mac.', keeps: 1 });
    await dialog.getByRole('button', { name: 'Quit and stop them' }).click();
    await expect(dialog).toHaveCount(0);
    await expect.poll(replies).toContainEqual([901, 'stop']);
    await emit(harness, 'exitGate:confirm', 902, { reason: 'update', text: '1 turn will stop.' });
    await dialog.getByRole('button', { name: 'Restart when idle' }).click();
    await expect(dialog).toHaveCount(0);
    await expect.poll(replies).toContainEqual([902, false]);
    await expect.poll(() => sent(harness, 'updates:install')).toEqual([[{ when: 'idle' }]]);
    await emit(harness, 'exitGate:confirm', 903, { reason: 'update', text: '1 turn will stop.' });
    await dialog.getByRole('button', { name: 'Restart now' }).click();
    await expect.poll(replies).toContainEqual([903, true]);
  });
});

test.describe('bug report dialog', () => {
  test.use({ harnesses: 'claude' });

  test('kinds, Send, Save report to file, Retry, Copy ID, Done and Cancel', async ({ page, harness }) => {
    await stand(harness, { 'bug:submit': { ok: false, error: { kind: 'offline', message: "Couldn't reach MoPilot." } } });
    await harness.app.evaluate(({ dialog }, dir) => {
      dialog.showSaveDialog = (async () => ({ canceled: false, filePath: `${dir}/report.md` })) as any;
    }, harness.dir);
    const open = () => page.evaluate(() => window.dispatchEvent(new CustomEvent('open-bug-report', { detail: { threadId: null } })));
    const dialog = page.getByRole('dialog', { name: 'Report a bug' });
    await expect(composer(page)).toBeVisible();
    await open();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toHaveCount(0);
    await open();
    for (const kind of ['Bad result', 'Other', 'Bug']) {
      const chip = dialog.getByRole('button', { name: kind, exact: true });
      await chip.click();
      await expect(chip).toHaveClass(/\bon\b/);
    }
    await dialog.getByPlaceholder('What happened?').fill('it broke');
    await dialog.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(dialog).toContainText("Couldn't send to MoPilot");
    await dialog.getByRole('button', { name: 'Save report to file' }).click();
    await expect(page.getByText(/^Saved the report to /)).toBeVisible();
    await stand(harness, { 'bug:submit': { ok: true, shortId: 'AB12' } });
    await dialog.getByRole('button', { name: 'Retry' }).click();
    await expect(dialog).toContainText('Report AB12 sent to MoPilot');
    await dialog.getByRole('button', { name: 'Copy ID' }).click();
    await expect.poll(() => harness.app.evaluate(({ clipboard }) => clipboard.readText())).toBe('AB12');
    await dialog.getByRole('button', { name: 'Done' }).click();
    await expect(dialog).toHaveCount(0);
  });
});

test.describe('browser import dialog', () => {
  test.use({ harnesses: 'claude' });

  test('Open Settings, Check again, Choose file, Import, Move to Trash, Done and Close', async ({ page, harness }) => {
    const source = (status: string) => [
      {
        id: 'safari',
        name: 'Safari',
        kind: 'safari',
        status,
        passwordFile: true,
        profiles: [{ id: 'default', name: 'Safari' }],
        kinds: { bookmarks: true, history: true, cookies: false, passwords: true },
      },
    ];
    await stand(harness, {
      'browser:import:sources': source('needs_full_disk_access'),
      'browser:import:openFullDiskAccess': { ok: true },
      'browser:import:choosePasswordFile': { ok: true, name: 'Passwords.csv' },
      'browser:import:trashPasswordFile': { ok: true },
      'browser:import:start': { ok: true, jobId: 'job1', sites: [] },
      'browser:import:run': {
        ok: true,
        results: {
          bookmarks: { status: 'ok', imported: 2 },
          history: { status: 'ok', imported: 3 },
          passwords: { status: 'ok', imported: 1 },
        },
      },
    });
    await chat(page);
    const openImport = async () => {
      await openSettings(page, 'browser');
      await page
        .getByRole('button', { name: /^Import/ })
        .first()
        .click();
    };
    await openImport();
    const dialog = page.getByRole('dialog').last();
    await dialog.getByRole('button', { name: 'Open Settings' }).click();
    await expect.poll(async () => (await sent(harness, 'browser:import:openFullDiskAccess')).length).toBe(1);
    await stand(harness, { 'browser:import:sources': source('ready') });
    await dialog.getByRole('button', { name: 'Check again' }).click();
    await expect(dialog.getByRole('button', { name: 'Check again' })).toHaveCount(0);
    await dialog
      .getByRole('button', { name: /Saved passwords/ })
      .or(dialog.getByRole('switch', { name: /Saved passwords/ }))
      .click();
    await dialog.getByRole('button', { name: 'Choose file…' }).click();
    await expect(dialog).toContainText('Passwords.csv');
    await dialog.getByRole('button', { name: /^Import/ }).click();
    await dialog.getByRole('button', { name: 'Move to Trash' }).click();
    await expect(dialog).toContainText('is in the Trash');
    await dialog.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page
      .getByRole('button', { name: /^Import/ })
      .first()
      .click();
    await page.getByRole('dialog').last().getByRole('button', { name: 'Close' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
});

test.describe('Claude Design sign-in dialog', () => {
  test.use({ harnesses: 'claude' });

  test('open the page again, submit a code, try again, cancel and close', async ({ page, harness }) => {
    await captureExternal(harness);
    await stand(harness, { 'claude:designLogin': null, 'claude:designLoginCode': true, 'claude:designLoginCancel': null });
    const ids = async () => (await sent(harness, 'claude:designLogin')).map((args) => args[0] as string);
    await chat(page);
    const login = async () => {
      await composer(page).fill('/design-login');
      await composer(page).press('Enter');
    };
    await login();
    const dialog = page.getByRole('dialog', { name: 'Sign in to Claude Design' });
    await expect(dialog).toContainText('Starting the sign-in');
    await expect.poll(async () => (await ids()).length).toBeGreaterThan(0);
    const pages = async () =>
      emit(harness, 'claude:designLogin', {
        id: (await ids()).at(-1),
        kind: 'pages',
        url: 'https://claude.ai/design-auto',
        manualUrl: 'https://claude.ai/design-code',
        manualFirst: false,
      });
    await pages();
    await dialog.getByRole('button', { name: 'Open the sign-in page again' }).click();
    await expect.poll(() => openedExternal(harness)).toContain('https://claude.ai/design-auto');
    await dialog.getByRole('textbox').fill('CODE-1');
    await dialog.getByRole('button', { name: 'Submit code' }).click();
    await expect.poll(async () => (await sent(harness, 'claude:designLoginCode')).map((a) => a[1])).toEqual(['CODE-1']);
    await emit(harness, 'claude:designLogin', { id: (await ids()).at(-1), kind: 'done', ok: false, message: 'That code was refused.' });
    await expect(dialog).toContainText('That code was refused.');
    const before = (await ids()).length;
    await dialog.getByRole('button', { name: 'Try again' }).click();
    await expect(dialog).toContainText('Starting the sign-in');
    await expect.poll(async () => (await ids()).length).toBeGreaterThan(before);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toHaveCount(0);
    await login();
    await expect(dialog).toContainText('Starting the sign-in');
    await expect.poll(async () => (await ids()).length).toBeGreaterThan(before + 1);
    await emit(harness, 'claude:designLogin', { id: (await ids()).at(-1), kind: 'done', ok: false, message: 'No network.' });
    await dialog.getByRole('button', { name: 'Close' }).last().click();
    await expect(dialog).toHaveCount(0);
  });
});

test.describe('archive family dialog', () => {
  test.use({ harnesses: 'codex' });

  test('Cancel keeps the chat; Archive all asks main for all of them', async ({ page, harness }) => {
    await chat(page, 'parent chat');
    const started = () => harness.codexLog().find((e) => e.method === 'turn/start')?.params as { threadId: string } | undefined;
    await expect.poll(() => started()?.threadId).toBeTruthy();
    const id = started()!.threadId;
    await harness.app.evaluate(({ ipcMain }, id) => {
      const g = globalThis as any;
      g.__family = [];
      ipcMain.removeHandler('orchestration:snapshot');
      ipcMain.handle('orchestration:snapshot', () => ({ families: [id], children: {} }));
      ipcMain.removeHandler('orchestration:archiveFamily');
      ipcMain.handle('orchestration:archiveFamily', (_e, _thread, choice) => {
        g.__family.push(choice ?? 'ask');
        return choice ? { archived: [], remaining: [] } : { needsChoice: true, remaining: ['b', 'c'], working: 1, archived: [] };
      });
    }, id);
    const calls = () => harness.app.evaluate(() => (globalThis as any).__family as string[]);
    const row = sidebar(page).locator(`[data-sidebar-chat="${id}"]`).first();
    await row.hover();
    await archiveSidebarChat(page, row);
    const dialog = page.getByRole('alertdialog', { name: 'Archive session?' });
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toHaveCount(0);
    await row.hover();
    await archiveSidebarChat(page, row);
    await dialog.getByRole('button', { name: 'Archive all 3 sessions' }).click();
    await expect(dialog).toHaveCount(0);
    await expect.poll(calls).toEqual(['ask', 'ask', 'all']);
  });
});

test.describe('more models', () => {
  test.use({
    harnesses: 'claude',
    env: {
      FAKE_CLAUDE_MORE_MODELS: JSON.stringify([
        { value: 'claude-opus-4-1', displayName: 'Opus 4.1', description: 'An older version', supportedEffortLevels: ['low'] },
      ]),
    },
  });

  test('+1 more lists the older version and Show less folds it', async ({ page }) => {
    await expect(composer(page)).toBeVisible();
    await openSettings(page, 'claude');
    const chips = page.locator('.model-chips');
    await expect(chips).not.toContainText('Opus 4.1');
    await chips.getByRole('button', { name: '+1 more' }).click();
    await expect(chips).toContainText('Opus 4.1');
    await chips.getByRole('button', { name: 'Show less' }).click();
    await expect(chips).not.toContainText('Opus 4.1');
  });
});

test.describe('import settings and usage with nothing to act on', () => {
  test.use({ harnesses: 'codex', seed: { uiState: { prefs: { importedSources: ['claude'] } } } });

  test('Stop syncing drops the source and leaves no dead button', async ({ page }) => {
    await expect(composer(page)).toBeVisible();
    await openSettings(page, 'codex');
    await page.locator('.settings-tabs').getByText('Extensions', { exact: true }).click();
    const row = page.locator('.settings-row', { hasText: 'Content to sync' });
    await row.getByRole('button', { name: 'Stop syncing' }).click();
    await expect(row).toContainText('Available after your first import');
    await expect(row.getByRole('button')).toHaveCount(0);
  });
});

test.describe('accounts with no agent', () => {
  test.use({ harnesses: 'none' });

  test('there is no Open Claude Usage button to press', async ({ page }) => {
    await openSettings(page, 'accounts');
    await expect(page.locator('.settings-content, .settings-page').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open Claude Usage' })).toHaveCount(0);
  });
});
