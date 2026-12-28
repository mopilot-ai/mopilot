// Fixed shell buttons pressed in the real app: menu commands with the window hidden, a failed Archive, and a project's Archive chats.
// e2e-runner: nightly
// e2e-covers: electron/app/menu.cjs electron/app/windows.cjs src/components/titleBar/TitleBar.tsx src/components/sidebar/ProjectGroup.tsx src/components/sidebar/archiveChats.ts
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect, type Harness } from './fixtures/app';
import { pressMenu } from './fixtures/menu';
import { sent, stand } from './fixtures/standIpc';

test.use({ harnesses: 'codex' });

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const sidebar = (page: Page) => page.getByRole('complementary');
const settingsTitle = (page: Page) => page.locator('.settings-title');
const toast = (page: Page, text: string) => page.locator('.toast', { hasText: text });

async function chat(page: Page, text: string) {
  await composer(page).fill(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('main').getByText(`fake-codex: ${text}`, { exact: true })).toBeVisible();
}

test.describe('application menu with the window hidden', () => {
  const windowVisible = (h: Harness) =>
    h.app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().some(
        (w) => w.webContents.getURL().startsWith('file:') && !w.webContents.getURL().includes('#mini') && w.isVisible(),
      ),
    );

  // macOS focuses no hidden window; a display with no window manager may still say it does
  const prepare = (h: Harness) =>
    h.app.evaluate(({ BrowserWindow, dialog }) => {
      BrowserWindow.getFocusedWindow = () => null;
      dialog.showOpenDialog = (async () => ({ canceled: true, filePaths: [] })) as any;
    });

  async function hideThenPress(h: Harness, label: string) {
    await h.app.evaluate(({ BrowserWindow }) => {
      for (const w of BrowserWindow.getAllWindows()) w.hide();
    });
    await expect.poll(() => windowVisible(h), `${label}: hidden before the press`).toBe(false);
    const found = await h.app.evaluate(({ Menu }, l) => {
      // "About" carries the app's name, which differs by build
      const item = Menu.getApplicationMenu()!
        .items.flatMap((top) => top.submenu?.items ?? [])
        .find((i) => (l === 'About' ? i.label.startsWith('About ') : i.label === l));
      item?.click();
      return !!item;
    }, label);
    expect(found, `menu item ${label}`).toBe(true);
  }

  // left out: Quick Chat (its own window), Close Tab or Window (nothing to close), and zoom, unreads and private details (every window at once)
  const COMMANDS = [
    'Paste and Match Style',
    'About',
    'Check for Updates…',
    'Settings…',
    'Log Out…',
    'New Chat',
    'New Standalone Chat',
    'New Temporary Chat',
    'Open Folder…',
    'Open Browser Tab',
    'Copy Working Directory',
    'Find in Chat',
    'Toggle Sidebar',
    'Toggle Bottom Panel',
    'Toggle Terminal',
    'Toggle Changes Panel',
    'Open Changes Tab',
    'Toggle Navigation Panel',
    'Toggle Pinned Summary',
    'Command Menu…',
    'Search Chats…',
    'Search Files',
    'Toggle Activity View',
    'Next Chat Needing Attention',
    'Previous Chat',
    'Next Chat',
    'Close Split View',
    'Back',
    'Forward',
    'Keyboard Shortcuts',
    'Report a Bug…',
  ];

  test('every command item brings the hidden window up', async ({ page, harness }) => {
    test.setTimeout(300_000);
    await chat(page, 'menu chat');
    await prepare(harness);
    for (const label of COMMANDS) {
      await hideThenPress(harness, label);
      await expect.soft.poll(() => windowVisible(harness), { message: `${label}: window up`, timeout: 5_000 }).toBe(true);
      // an open palette or dialog would swallow the next command
      await page.keyboard.press('Escape');
    }
  });

  test('an item that can do nothing says why; the command palette dims the same one with the same reason', async ({ page, harness }) => {
    const press = (label: string) => pressMenu(harness, label);
    await expect(composer(page)).toBeVisible();
    for (const [label, why] of [
      ['Back', 'Nothing to go back to'],
      ['Forward', 'Nothing to go forward to'],
      ['Previous Chat', 'No other chat'],
      ['Next Chat Needing Attention', 'No other chat needs attention'],
      ['Reopen Closed Tab', 'No closed tab to reopen'],
      ['Close Split View', 'No split view is open'],
      ['Find in Chat', 'Open a chat first'],
      ['Toggle Pinned Summary', 'Open a chat first'],
    ]) {
      // the last item's reason may be this one's too: wait until it is gone, so it does not stand for this one
      await expect(toast(page, why)).toHaveCount(0);
      expect(await press(label), `menu item ${label}`).toBe(true);
      await expect(toast(page, why), label).toBeVisible();
    }

    expect(await press('Command Menu…')).toBe(true);
    const palette = page.locator('.palette');
    await palette.locator('.palette-input').fill('>back');
    const row = palette.locator('[aria-disabled="true"]', { hasText: 'Nothing to go back to' });
    await expect(row).toBeVisible();
    await page.keyboard.press('Escape');

    await expect(palette).toHaveCount(0);
    expect(await press('Settings…')).toBe(true);
    await expect(settingsTitle(page)).toHaveText('General');
    expect(await press('Toggle Sidebar')).toBe(true);
    await expect(toast(page, 'Not available in Settings')).toBeVisible();
    // there is a page to go back to now, so the same item goes there and says nothing more
    await expect(toast(page, 'Nothing to go back to')).toHaveCount(0);
    expect(await press('Back')).toBe(true);
    await expect(composer(page)).toBeVisible();
    await expect(toast(page, 'Nothing to go back to')).toHaveCount(0);
  });

  test('New Chat, Settings, About, Keyboard Shortcuts and Search Chats lead where they say', async ({ page, harness }) => {
    await chat(page, 'menu chat');
    // a tooltip left under the pointer would swallow a shortcut command
    await page.mouse.move(0, 0);
    await prepare(harness);
    const reply = page.getByRole('main').getByText('fake-codex: menu chat', { exact: true });
    const up = () => expect.poll(() => windowVisible(harness)).toBe(true);

    await hideThenPress(harness, 'New Chat');
    await up();
    await expect(composer(page)).toBeVisible();
    await expect(reply).toHaveCount(0);

    await expect(settingsTitle(page)).toHaveCount(0);
    await hideThenPress(harness, 'Settings…');
    await up();
    await expect(settingsTitle(page)).toHaveText('General');

    // pressed again from hidden, it must not toggle Settings closed
    await hideThenPress(harness, 'Settings…');
    await up();
    await expect(settingsTitle(page)).toHaveText('General');

    await hideThenPress(harness, 'About');
    await up();
    await expect(settingsTitle(page)).toHaveText('About');

    await hideThenPress(harness, 'Keyboard Shortcuts');
    await up();
    await expect(settingsTitle(page)).toHaveText('Keyboard shortcuts');

    await expect(page.locator('.palette')).toHaveCount(0);
    await hideThenPress(harness, 'Search Chats…');
    await up();
    await expect(page.locator('.palette')).toBeVisible();
  });
});

test('the chat menu says why Archive failed, and the chat stays listed and open', async ({ page, harness }) => {
  await chat(page, 'keep me');
  const row = sidebar(page).locator('.thread-row', { hasText: 'Fake chat title' });
  await expect(row).toBeVisible();
  await stand(harness, { 'orchestration:snapshot': { fail: 'disk full' } });

  await page.getByRole('button', { name: 'Chat actions' }).click();
  await page.getByRole('menuitem', { name: 'Archive' }).click();

  await expect(toast(page, "Couldn't archive the chat: disk full")).toBeVisible();
  expect(await sent(harness, 'orchestration:snapshot')).toHaveLength(1);
  await expect(row).toBeVisible();
  await expect(page.getByRole('main').getByText('fake-codex: keep me', { exact: true })).toBeVisible();
});

test.describe("a project's Archive chats", () => {
  const NAMES = ['demo chat one', 'demo chat two', 'demo chat three'];
  test.use({
    codexProjects: ['work/demo'],
    seed: {
      codexThreads: NAMES.map((name, i) => ({
        id: `019b0000-0000-7000-8000-00000000010${i}`,
        name,
        cwd: 'work/demo',
        turns: [name],
      })),
    },
  });

  const group = (page: Page, name: string) =>
    sidebar(page)
      .locator('.project-group')
      .filter({ has: page.locator('.project-row', { hasText: name }) });
  const item = (page: Page) => page.getByRole('menuitem', { name: 'Archive chats' });
  const openMenu = (page: Page, name: string) => group(page, name).locator('.project-row').click({ button: 'right' });

  test('is off for a project with no chats', async ({ page, harness }) => {
    await expect(group(page, 'demo').locator('.thread-row')).toHaveCount(3);
    await openMenu(page, 'demo');
    await expect(item(page)).toBeEnabled();
    await page.keyboard.press('Escape');
    await expect(item(page)).toHaveCount(0);

    // a folder just added has no chats: the way a person comes to an empty project
    const folder = path.join(harness.dir, 'home', 'empty');
    fs.mkdirSync(folder, { recursive: true });
    await harness.app.evaluate(({ dialog }, dir) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [dir] })) as any;
    }, folder);
    await sidebar(page).getByRole('button', { name: 'Add new project' }).click();
    await expect(group(page, 'empty').getByText('No active chats')).toBeVisible();
    await openMenu(page, 'empty');
    await expect(item(page)).toBeDisabled();
  });

  test('says how many were archived and why it stopped, and keeps the rest listed', async ({ page, harness }) => {
    const rows = group(page, 'demo').locator('.thread-row');
    await expect(rows).toHaveCount(3);
    // the second chat's archive fails; the others reach main's own answer
    await harness.app.evaluate(({ ipcMain }) => {
      const g = globalThis as any;
      const real = (ipcMain as any)._invokeHandlers.get('orchestration:snapshot');
      g.__snapshots = 0;
      ipcMain.removeHandler('orchestration:snapshot');
      ipcMain.handle('orchestration:snapshot', async (e, ...args) => {
        if (++g.__snapshots === 2) throw new Error('disk full');
        return real(e, ...args);
      });
    });
    const asked: string[] = [];
    page.once('dialog', (d) => {
      asked.push(d.message());
      void d.accept();
    });

    // just after launch the list is drawn once more, when the app knows the project's id, and an open menu goes with the old row
    await expect(async () => {
      if (!(await item(page).isVisible())) await openMenu(page, 'demo');
      await item(page).click({ timeout: 3_000 });
    }).toPass({ timeout: 30_000 });

    await expect(toast(page, 'Archived 1 chat, then stopped: disk full')).toBeVisible();
    expect(asked).toEqual(['Archive all 3 chats in demo?']);
    await expect(rows).toHaveCount(2);
    // the loop stopped at the failure: the third was never tried
    expect(await harness.app.evaluate(() => (globalThis as any).__snapshots)).toBe(2);
  });
});
