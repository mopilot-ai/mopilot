// Settings controls that show only in some state: each is pressed and its result read. Real state where a runner can
// make it; where it cannot (Computer History, a failed migration, imported browser data) main's answer is stood in.
// e2e-runner: nightly
import fs from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { openSettingsSection, settingsEntry } from './fixtures/settings';
import { addProject } from './fixtures/addProject';
import { sent, stand } from './fixtures/standIpc';

test.use({ harnesses: 'both' });

async function openSettings(page: Page) {
  await page.locator('.sidebar-title').first().click();
  await settingsEntry(page).click();
  await expect(page.locator('.settings-nav .side-row').first()).toBeVisible();
}

/** Leaves the page and comes back, so it reads its state again. */
async function reopen(page: Page, id: string) {
  await openSettingsSection(page, 'labs');
  await openSettingsSection(page, id);
}

const row = (page: Page, title: string) =>
  page
    .locator('.settings-page .settings-row')
    .filter({ has: page.locator('.settings-row-title').getByText(title, { exact: true }) })
    .first();
const button = (in_: Page | Locator, name: string) => in_.getByRole('button', { name, exact: true });

async function pick(page: Page, select: Locator, label: string) {
  await select.click();
  await page.locator('.menu .menu-item').filter({ hasText: label }).first().click();
}

test('General and Appearance: quiet hours, the command reinstall, accent and the advanced sizes', async ({ page, harness }) => {
  await openSettings(page);
  await openSettingsSection(page, 'general');
  const quiet = row(page, 'Notification quiet hours');
  await quiet.getByRole('switch').click();
  const start = quiet.getByLabel('Notification quiet hours start');
  const end = quiet.getByLabel('Notification quiet hours end');
  await start.fill('21:15');
  await start.press('Enter');
  await end.fill('07:45');
  await end.press('Enter');
  await reopen(page, 'general');
  await expect(start).toHaveValue('21:15');
  await expect(end).toHaveValue('07:45');
  await end.fill('21:15');
  await end.press('Enter');
  await expect(
    page
      .getByText('Quiet hours can’t start and end at the same time')
      .or(page.getByText("Quiet hours can't start and end at the same time")),
  ).toBeVisible();
  await reopen(page, 'general');
  await expect(end).toHaveValue('07:45');

  const outdated = { enabled: true, installed: true, outdated: true, path: '/usr/local/bin/mopilot', onPath: true, node: true };
  await stand(harness, { 'cli:status': outdated, 'cli:install': { ...outdated, outdated: false } });
  await reopen(page, 'general');
  await button(row(page, 'mopilot command'), 'Reinstall').click();
  await expect(button(row(page, 'mopilot command'), 'Reinstall')).toHaveCount(0);
  expect(await sent(harness, 'cli:install')).toHaveLength(1);

  await openSettingsSection(page, 'appearance');
  await button(page, 'Advanced').click();
  for (const [title, choice] of [
    ['Chat font size', '16px'],
    ['Code font size', '14px'],
  ]) {
    const select = row(page, title).locator('[class~="select-btn"]');
    await pick(page, select, choice);
    await expect(select).toContainText(choice);
  }
  await expect
    .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--fs-chat').trim()))
    .toContain('16');
  const wrap = row(page, 'Wrap long lines in code blocks').getByRole('switch');
  const was = await wrap.getAttribute('aria-checked');
  await wrap.click();
  await reopen(page, 'appearance');
  await button(page, 'Advanced').click();
  await expect(wrap).toHaveAttribute('aria-checked', was === 'true' ? 'false' : 'true');
  await expect(row(page, 'Chat font size')).toContainText('16px');
});

test('About: the request log’s filters and buttons, and a migration that failed', async ({ page, harness }) => {
  await openSettings(page);
  const line = (harnessName: string, outcome: string, account: string) => ({
    v: 1,
    t: '2026-10-17T09:00:00.000Z',
    chat: 'c1',
    harness: harnessName,
    account: { id: account },
    req: `${harnessName}-model`,
    outcome,
  });
  await stand(harness, { 'ledger:recent': [line('claude', 'error', 'a'), line('codex', 'ok', 'k')], 'ledger:reveal': { ok: true } });
  await openSettingsSection(page, 'about');
  await page.getByTestId('request-log-toggle').click();
  const lines = page.getByTestId('request-log-line');
  await expect(lines).toHaveCount(2);
  for (const [label, value] of [
    ['Harness', 'codex'],
    ['Account', 'k'],
    ['Outcome', 'ok'],
  ]) {
    const select = page.getByTestId('request-log').or(page.locator('.settings-page')).getByLabel(label, { exact: true }).first();
    const before = (await sent(harness, 'ledger:recent')).length;
    await select.selectOption(value);
    await expect.poll(async () => (await sent(harness, 'ledger:recent')).length).toBeGreaterThan(before);
    expect(JSON.stringify((await sent(harness, 'ledger:recent')).at(-1))).toContain(value);
    await select.selectOption('');
  }
  const reads = (await sent(harness, 'ledger:recent')).length;
  await button(page, 'Refresh').click();
  await expect.poll(async () => (await sent(harness, 'ledger:recent')).length).toBeGreaterThan(reads);
  await button(page, 'Reveal folder').click();
  await expect.poll(async () => (await sent(harness, 'ledger:reveal')).length).toBe(1);
  await lines.first().getByRole('button', { name: 'Copy' }).click();
  expect(await harness.app.evaluate(({ clipboard }) => clipboard.readText())).toContain('claude-model');

  await harness.app.evaluate(({ shell }) => {
    (shell as any).showItemInFolder = (p: string) => ((globalThis as any).__shown = p);
  });
  await stand(harness, { 'migration:report': { fail: 'disk busy' } });
  await reopen(page, 'about');
  await button(page, 'Chat data').click();
  await expect(page.getByTestId('migration-report')).toContainText('disk busy');
  const counts = { chats: 3, pinned: 1, unread: 0, archived: 0, projects: 1, scheduled: 0 };
  await stand(harness, {
    'migration:report': {
      result: 'failed',
      at: 1_700_000_000_000,
      backupOk: true,
      backup: '/tmp/backup-of-the-sweep',
      report: { before: counts, after: counts, failed: [] },
    },
    'migration:retry': [{ id: '2026-10-threads-v2', result: 'ok' }],
  });
  await button(page.getByTestId('migration-report'), 'Try again')
    .or(button(page.getByTestId('migration-report'), 'Retry'))
    .first()
    .click();
  await expect(page.getByTestId('migration-counts')).toBeVisible();
  await button(page, 'Show backup').click();
  await expect.poll(() => harness.app.evaluate(() => (globalThis as any).__shown)).toContain('backup-of-the-sweep');
  await button(page.getByTestId('migration-report'), 'Retry').click();
  await expect.poll(async () => (await sent(harness, 'migration:retry')).length).toBe(1);
});

test('the sidebar’s Computer History row and the chat-data banner lead to their pages', async ({ page, harness }) => {
  const settings = { enabled: true, paused: false, apps: [], sites: [], retentionDays: 30, explainerSeen: true };
  const state = { status: 'recording', settings, suspended: [], error: null, settingsError: null };
  await stand(harness, {
    'computerHistory:state': { ok: true, state, exclusions: { apps: [], healthSites: [] } },
    'migration:status': [{ id: '2026-10-threads-v2', result: 'failed' }],
    'migration:retry': [{ id: '2026-10-threads-v2', result: 'ok' }],
  });
  // both are read as the window starts
  await page.reload();
  const back = button(page, 'Back to app');
  await page
    .getByRole('complementary')
    .getByRole('button', { name: /^Computer History · / })
    .click();
  await expect(row(page, 'Status')).toBeVisible();
  await back.click();
  const banner = page.getByTestId('migration-banner');
  await button(banner, 'Report').click();
  await expect(page.getByTestId('migration-report')).toBeVisible();
  await back.click();
  await button(banner, 'Retry').click();
  await expect(banner).toHaveCount(0);
  expect(await sent(harness, 'migration:retry')).toHaveLength(1);
});

test('Computer History: pause, resume, apps, days, deleting and a read that failed', async ({ page, harness }) => {
  await openSettings(page);
  page.on('dialog', (d) => void d.accept());
  const settings = { enabled: true, paused: false, apps: [], sites: [], retentionDays: 30, explainerSeen: true };
  const state = { status: 'recording', settings, suspended: [], error: null, settingsError: null };
  const ok = (s: unknown = state) => ({ ok: true, state: s });
  const exclusions = { apps: [], healthSites: [] };
  await stand(harness, {
    'computerHistory:state': { ...ok(), exclusions },
    'computerHistory:pause': ok({ ...state, status: 'paused' }),
    'computerHistory:resume': ok(),
    'computerHistory:candidates': { ok: true, apps: [{ bundleId: 'com.apple.TextEdit', name: 'TextEdit', excluded: null }] },
    'computerHistory:allowApp': ok(),
    'computerHistory:days': { ...ok(), days: ['2026-10-18'] },
    'computerHistory:memories': { ...ok(), text: 'what the sweep remembers', memories: [], block: null, unreadable: 0 },
    'computerHistory:deleteDay': ok(),
    'computerHistory:deleteAll': ok(),
  });
  await openSettingsSection(page, 'computer-history');
  const status = row(page, 'Status');
  await button(status, 'Pause').click();
  await expect(button(status, 'Resume')).toBeVisible();
  await button(status, 'Resume').click();
  await expect(button(status, 'Pause')).toBeVisible();
  await page.getByLabel('App to add').selectOption('com.apple.TextEdit');
  await button(row(page, 'Add an app'), 'Add').click();
  await expect.poll(() => sent(harness, 'computerHistory:allowApp')).toEqual([[{ bundleId: 'com.apple.TextEdit', name: 'TextEdit' }]]);
  await button(page, 'Show').click();
  await expect(page.getByText('what the sweep remembers')).toBeVisible();
  await button(page, 'Hide').click();
  await expect(page.getByText('what the sweep remembers')).toHaveCount(0);
  await page.locator('.settings-page button[aria-label^="Delete "]').first().click();
  await expect.poll(() => sent(harness, 'computerHistory:deleteDay')).toEqual([['2026-10-18']]);
  await button(page, 'Delete all').click();
  await expect.poll(async () => (await sent(harness, 'computerHistory:deleteAll')).length).toBe(1);

  await stand(harness, {
    'computerHistory:state': { ...ok({ ...state, status: 'needs-permission' }), exclusions },
    'computer:openSettings': true,
  });
  await reopen(page, 'computer-history');
  await button(row(page, 'Status'), 'Open System Settings').click();
  await expect.poll(async () => (await sent(harness, 'computer:openSettings')).length).toBe(1);

  await stand(harness, { 'computerHistory:state': { fail: 'locked' }, 'computerHistory:days': { fail: 'EACCES' } });
  await reopen(page, 'computer-history');
  await expect(page.locator('.config-warning').first()).toBeVisible();
  await stand(harness, { 'computerHistory:state': { ...ok(), exclusions }, 'computerHistory:days': { ...ok(), days: [] } });
  for (const retry of await button(page.locator('.settings-page'), 'Retry').all()) await retry.click();
  await expect(page.locator('.config-warning')).toHaveCount(0);
});

test('Computer access: a failed read offers Retry, and a live session can be stopped', async ({ page, harness }) => {
  await openSettings(page);
  await stand(harness, { 'computerAccess:state': { fail: 'no answer' }, 'computerAccess:log': [] });
  await openSettingsSection(page, 'computer-access');
  const host = {
    available: true,
    problem: null,
    enabled: true,
    blocked: false,
    lan: false,
    listening: null,
    pairing: null,
    request: null,
    devices: [],
    active: [{ id: 'a1', deviceName: 'Laptop', harness: 'codex' }],
  };
  await stand(harness, { 'computerAccess:state': { host, computers: [] }, 'computerAccess:stop': true });
  await button(page, 'Retry').click();
  await button(page.getByTestId('access-active'), 'Stop').click();
  await expect.poll(() => sent(harness, 'computerAccess:stop')).toEqual([['a1']]);
});

test('Browser: the download folder, site permissions, routines and imported data', async ({ page, harness }) => {
  await openSettings(page);
  page.on('dialog', (d) => void d.accept());
  await harness.app.evaluate(({ dialog }, dir) => {
    (dialog as any).showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
  }, harness.dir);
  const routine = { id: 'r1', rev: 1, name: 'Morning', description: 'open the news', steps: ['Open the news'], runs: 2, updatedAt: 1 };
  await stand(harness, {
    'browser:webPermissions': [{ origin: 'https://maps.test', permissions: ['geolocation'] }],
    'browser:forgetWebPermission': [],
    'routines:list': { ok: true, routines: [routine], skillsProblem: null },
    'routines:edit': { ok: true, routine: { ...routine, name: 'Evening' } },
    'routines:remove': { ok: true },
    'browser:import:imported': {
      history: [{ source: 'chrome', count: 4 }],
      bookmarks: [{ source: 'chrome', count: 3 }],
      passwords: [{ source: 'chrome', count: 2 }],
      cookies: [
        { site: 'news.test', source: 'chrome', importedAt: 1, count: 1 },
        { site: 'mail.test', source: 'chrome', importedAt: 1, count: 2 },
      ],
      last: null,
    },
    'browser:import:deleteHistory': true,
    'browser:import:deleteBookmarks': true,
    'browser:import:deletePasswords': true,
    'browser:import:removeCookies': true,
  });
  await openSettingsSection(page, 'browser');

  const downloads = row(page, 'Downloads Location').or(row(page, 'Location')).first();
  await button(downloads, 'Change').click();
  await button(downloads, 'Reset').click();
  await expect(button(downloads, 'Reset')).toHaveCount(0);

  await page.getByRole('button', { name: 'Remove https://maps.test' }).click();
  await expect.poll(() => sent(harness, 'browser:forgetWebPermission')).toEqual([['https://maps.test']]);
  await expect(page.getByText('No sites', { exact: true }).first()).toBeVisible();

  await button(page, 'Rename').click();
  await page.getByLabel('Name', { exact: true }).fill('nothing');
  await button(page, 'Cancel').click();
  expect(await sent(harness, 'routines:edit')).toEqual([]);
  await button(page, 'Rename').click();
  await page.getByLabel('Name', { exact: true }).fill('Evening');
  await button(page, 'Save').click();
  await expect.poll(async () => (await sent(harness, 'routines:edit')).length).toBe(1);
  const routineRow = page.getByRole('listitem').filter({ hasText: 'Morning' });
  await button(routineRow, 'Delete…').click();
  await button(routineRow, 'Keep').click();
  expect(await sent(harness, 'routines:remove')).toEqual([]);
  await button(routineRow, 'Delete…').click();
  await button(routineRow, 'Delete').click();
  await expect.poll(async () => (await sent(harness, 'routines:remove')).length).toBe(1);

  const imported = page.getByLabel('Imported browser data');
  for (const [at, channel] of [
    [0, 'browser:import:deleteHistory'],
    [1, 'browser:import:deleteBookmarks'],
    [2, 'browser:import:deletePasswords'],
    [3, 'browser:import:removeCookies'],
  ] as const) {
    await imported.getByRole('button').nth(at).click();
    await expect.poll(async () => (await sent(harness, channel)).length).toBeGreaterThan(0);
  }
  await button(imported, 'Remove all').click();
  await expect.poll(async () => (await sent(harness, 'browser:import:removeCookies')).length).toBe(2);

  await stand(harness, { 'routines:list': { fail: 'no store' }, 'browser:webPermissions': { fail: 'no file' } });
  await reopen(page, 'browser');
  await stand(harness, { 'routines:list': { ok: true, routines: [], skillsProblem: null }, 'browser:webPermissions': [] });
  await button(page, 'Try again').click();
  await button(page, 'Retry').click();
  await expect(page.getByText("Couldn't read site permissions")).toHaveCount(0);
});

test.describe('Git', () => {
  test('the worktree list’s Retry and Open, and an environment’s Discard', async ({ page, harness }) => {
    // a project the sidebar adds, so Environments has one to open
    const repo = path.join(harness.dir, 'orchard');
    fs.mkdirSync(repo, { recursive: true });
    await harness.app.evaluate(({ dialog }, dir) => {
      (dialog as any).showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
    }, repo);
    await addProject(page, 'orchard');
    await openSettings(page);
    await harness.app.evaluate(({ shell }) => {
      (shell as any).openPath = async (p: string) => (((globalThis as any).__shown = p), '');
    });
    await stand(harness, {
      'git:worktreeList': { fail: 'no git' },
      'git:worktreeCleanupList': { fail: 'no git' },
    });
    await openSettingsSection(page, 'git');
    await expect(page.getByText(/Couldn't list the worktrees/)).toBeVisible();
    const tree = { path: path.join(harness.dir, 'wt', 'one'), branch: 'b1' };
    await stand(harness, {
      'git:worktreeList': [tree],
      'git:worktreeCleanupList': [
        { ...tree, repo: null, createdAt: 1, bytes: 1, truncated: false, blocker: null, losses: [], keys: [], stamp: 's' },
      ],
    });
    await button(page, 'Retry').click();
    await button(page.locator('.settings-page'), 'Open').first().click();
    await expect.poll(() => harness.app.evaluate(() => (globalThis as any).__shown ?? '')).toContain('one');

    await button(page, 'Environments').click();
    await row(page, 'orchard').click();
    const name = row(page, 'Name').locator('input');
    const saved = await name.inputValue();
    await name.fill('edited');
    await openSettingsSection(page, 'labs');
    await openSettingsSection(page, 'git');
    await button(page, 'Environments').click();
    await row(page, 'orchard').click();
    await expect(name).toHaveValue('edited');
    await button(page, 'Discard').click();
    await expect(name).toHaveValue(saved);
    expect(fs.existsSync(path.join(repo, '.codex'))).toBe(false);
  });
});
