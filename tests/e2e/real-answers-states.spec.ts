// What a page says when something cannot be read or done, in states that really occur and with main's own handlers (#6713): git that fails, a
// folder that is not there, saved lists in a damaged file, a chat handed to a bot.
// e2e-runner: nightly
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { test, expect, sendAppCommand, type Harness } from './fixtures/app';
import { addSweepProject, chat } from './fixtures/panelSweep';
import { openConnections, openSettingsSection, settingsEntry } from './fixtures/settings';
import { pickSidebarMenuItem } from './fixtures/sidebar';

const button = (in_: Page | Locator, name: string) => in_.getByRole('button', { name, exact: true });
const alert = (in_: Page | Locator, text: string) => in_.getByRole('alert').filter({ hasText: text });

async function settings(page: Page, section: string) {
  await page.locator('.sidebar-title').first().click();
  await settingsEntry(page).click();
  await openSettingsSection(page, section);
}

test.describe('git that fails', () => {
  // the machine's own git, which answers as macOS's does before its licence is accepted while `refuse` is there
  const BIN = fs.mkdtempSync(path.join(os.tmpdir(), 'mopilot-licence-git-'));
  const REFUSE = path.join(BIN, 'refuse');
  const LICENCE = 'You have not agreed to the Xcode license agreements.';
  const real = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  fs.writeFileSync(
    path.join(BIN, 'git'),
    `#!/bin/sh\nif [ -f '${REFUSE}' ]; then echo '${LICENCE}' >&2; exit 69; fi\nexec '${real}' "$@"\n`,
    {
      mode: 0o755,
    },
  );
  test.use({ harnesses: 'claude', shellPath: [BIN] });
  test.afterAll(() => fs.rmSync(BIN, { recursive: true, force: true }));

  test('is said in Changes and in Code Review, and no repository is called something else', async ({ page, harness }) => {
    test.setTimeout(150_000);
    await addSweepProject(harness, false);
    await chat(page);
    fs.writeFileSync(REFUSE, '');
    await sendAppCommand(harness, 'open-changes');
    const changes = page.locator('.changes-pane');
    await expect(alert(changes, 'Git failed')).toHaveText(`Git failed: ${LICENCE}`);
    await expect(changes.getByText('This folder is not a git repository')).toHaveCount(0);
    await pickSidebarMenuItem(page, 'Code Review');
    await expect(page.getByText(`Git failed in demo: ${LICENCE}`)).toBeVisible();
    await expect(button(page, 'Start review')).toBeDisabled();
    fs.rmSync(REFUSE);
    await button(page, 'Back to chats').click();
    await pickSidebarMenuItem(page, 'Code Review');
    await expect(button(page, 'Start review')).toBeEnabled();
  });
});

test.describe('saved lists in a damaged file', () => {
  const FILES = ['projects.json', 'browser-bookmarks.json', 'host-registry.json', 'capabilities/computer.json'];
  test.use({
    harnesses: 'claude',
    env: { MOPILOT_HOST_DEV: '1' },
    seed: {
      files: ({ userData }) => {
        for (const name of FILES) {
          fs.mkdirSync(path.dirname(path.join(userData, name)), { recursive: true });
          fs.writeFileSync(path.join(userData, name), 'not json');
        }
      },
    },
  });
  const save = (harness: Harness, name: string, data: object) =>
    fs.writeFileSync(path.join(harness.dir, 'userData', name), JSON.stringify(data));

  test('Settings: machines, apps and worktrees say so, and Retry reads them once they are whole', async ({ page, harness }) => {
    test.skip(process.platform === 'win32', 'the Host settings are not offered on Windows runners');
    await openConnections(page);
    const machines = alert(page, "Couldn't read the saved machines.");
    await expect(machines).toBeVisible();
    await expect(page.getByText('No machines yet.')).toHaveCount(0);
    await button(page, 'Sign out everywhere').click();
    await button(page, 'Sign out').click();
    await expect(page.getByLabel('Sign out results')).toHaveText("Saved machines that couldn't be read were not signed out.");
    const attic = { id: 'ssh:me@attic', name: 'attic', address: 'me@attic', socketPath: '', capabilities: {}, harnesses: [] };
    save(harness, 'host-registry.json', { version: 1, hosts: [{ ...attic, lastHeartbeat: null, setup: '' }] });
    await button(machines, 'Retry').click();
    await expect(machines).toHaveCount(0);
    await expect(page.locator('[data-machine="ssh:me@attic"]')).toBeVisible();

    await openSettingsSection(page, 'computer');
    const apps = alert(page, "Couldn't read the saved apps.");
    await expect(apps).toHaveCount(2);
    save(harness, 'capabilities/computer.json', {
      global: [{ bundleId: 'com.example.notes', name: 'Example Notes', level: 'full', at: 1 }],
      deny: ['com.example.bank'],
    });
    await button(apps.first(), 'Retry').click();
    await expect(apps).toHaveCount(0);
    await expect(page.locator('.settings-row').filter({ hasText: 'Example Notes' })).toBeVisible();
    await expect(page.locator('.settings-row').filter({ hasText: 'com.example.bank' })).toBeVisible();

    // the folder of the worktrees, in the test's own home
    const root = path.join(harness.dir, 'home', '.mopilot', 'worktrees');
    fs.mkdirSync(root, { recursive: true });
    fs.chmodSync(root, 0o000);
    try {
      await openSettingsSection(page, 'git');
      const worktrees = alert(page, "Couldn't list the worktrees");
      await expect(worktrees).toBeVisible();
      await expect(page.getByText('No worktrees yet')).toHaveCount(0);
      fs.chmodSync(root, 0o755);
      await button(worktrees, 'Retry').click();
      await expect(worktrees).toHaveCount(0);
      await expect(page.getByText('No worktrees yet')).toBeVisible();
    } finally {
      fs.chmodSync(root, 0o755);
    }
  });

  test('Projects and Bookmarks say so, and show the entries once the files are whole', async ({ page, harness }) => {
    test.setTimeout(150_000);
    const server = http.createServer((_req, res) => res.end('<title>A page</title>'));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    try {
      await pickSidebarMenuItem(page, 'All projects');
      const projects = alert(page, "Couldn't read the saved projects.");
      await expect(projects).toBeVisible();
      await expect(page.getByText('No projects yet')).toHaveCount(0);
      const folder = path.join(harness.dir, 'home', 'work', 'kept');
      fs.mkdirSync(folder, { recursive: true });
      save(harness, 'projects.json', { schemaVersion: 2, projects: [{ id: 'p1', name: 'kept', path: folder, source: 'sage' }] });
      await button(projects, 'Retry').click();
      await expect(projects).toHaveCount(0);
      await expect(page.getByRole('main').getByText('kept', { exact: true }).first()).toBeVisible();

      await sendAppCommand(harness, 'new-chat');
      await chat(page);
      await sendAppCommand(harness, 'open-browser-tab', `http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
      const pane = page.locator('.side-pane');
      await expect(page.getByRole('textbox', { name: 'Browser address', exact: true })).toBeVisible();
      await button(pane, 'Bookmark this page').click();
      await expect(page.getByText(/^Couldn't bookmark this page: ./)).toBeVisible();
      await button(pane, 'Bookmarks').click();
      const bookmarks = alert(page, "Couldn't read the saved bookmarks: The file that keeps them is damaged or can't be opened.");
      await expect(bookmarks).toBeVisible();
      await expect(page.getByText(/No bookmarks yet/)).toHaveCount(0);
      const kept = { id: 'b1', title: 'Kept page', url: 'https://kept.test/', folderPath: [], addedAt: 1, source: 'user' };
      save(harness, 'browser-bookmarks.json', { version: 1, items: [kept] });
      await page.keyboard.press('Escape');
      await expect(bookmarks).toHaveCount(0);
      await button(pane, 'Bookmarks').click();
      await expect(page.getByText('Kept page')).toBeVisible();
    } finally {
      server.close();
    }
  });
});

test.describe('a folder that is not there', () => {
  test.use({ harnesses: 'codex' });

  test('Show on the old downloads says there is nothing to show', async ({ page }) => {
    await settings(page, 'about');
    await page.locator('.settings-row', { hasText: 'What is using this computer' }).getByRole('button').click();
    await button(page, 'Show old downloads').click();
    await expect(page.getByText('There’s nothing there to show.')).toBeVisible();
  });
});

test.describe('a chat handed to a bot', () => {
  test.use({ harnesses: 'codex', env: { MOPILOT_FLAGS: 'molly=1' } });

  test('opens from its item', async ({ page }) => {
    test.setTimeout(150_000);
    await chat(page, 'hand me over');
    const row = page.getByRole('complementary').locator('.side-row').filter({ hasText: 'hand me over' }).first();
    await row.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Hand to bot' }).click();
    const name = await page.evaluate(async () => (await (window as any).native.molly.state()).bots[0].name);
    await page.getByRole('menuitem', { name, exact: true }).click();
    await expect(page.getByText(`${name} follows this chat now.`)).toBeVisible({ timeout: 30_000 });
    await page.getByRole('complementary').getByRole('button', { name: /^Bots/ }).click();
    await page
      .getByRole('navigation', { name: 'Bot' })
      .getByRole('button', { name: /^Items/ })
      .click();
    await page
      .getByRole('main')
      .getByRole('button', { name: /Follow: / })
      .click();
    await expect(page.getByText('Worker chat was deleted')).toHaveCount(0);
    await button(page.getByRole('main'), 'Open chat').click();
    await expect(page.getByRole('main').getByText('fake-codex: hand me over').first()).toBeVisible();
  });
});
