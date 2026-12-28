// A web link, a file, a bot's item link or View changes pressed where no side pane stands beside the page (MoMo, Bots,
// Quick Chat): what it names opens outside the app or in it, or the page says why. It used to open in a pane nobody saw.
// A script or an app an answer names is shown in its folder anywhere, never started, and the title bar offers what shows.
// e2e-covers: src/session/open.ts src/session/openSkill.ts src/store/panes.ts src/components/bots/ItemLink.tsx electron/platform/messagePath.cjs src/components/titleBar/TitleBar.tsx src/components/tasks/TasksPill.tsx
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect, type Harness } from './fixtures/app';
import { captureExternal } from './fixtures/externalUrls';
import { send } from './fixtures/mm3Journey';
import { momoChatSession, momoSetupDone, openMomo } from './fixtures/momo';

const LINK = 'https://example.com/sweep';

/** What the app asks the system to open, and to show in its folder, from now on; captureExternal reads the URLs. */
async function capturePaths(harness: Harness) {
  await harness.app.evaluate(({ shell }) => {
    const g = globalThis as any;
    g.__paths = [];
    g.__shown = [];
    shell.openPath = async (p: string) => (g.__paths.push(p), '');
    shell.showItemInFolder = (p: string) => void g.__shown.push(p);
  });
  return {
    opened: () => harness.app.evaluate(() => (globalThis as any).__paths as string[]),
    shown: () => harness.app.evaluate(() => (globalThis as any).__shown as string[]),
  };
}

/** Presses the key of a row in the app's menu. The system hands it to the menu, which a page's own keyboard never reaches. */
const menuKey = (harness: Harness, label: string) =>
  harness.app.evaluate(({ Menu, BrowserWindow }, label) => {
    const find = (items: Electron.MenuItem[]): Electron.MenuItem | undefined =>
      items.map((i) => (i.label === label ? i : i.submenu ? find(i.submenu.items) : undefined)).find(Boolean);
    const window = BrowserWindow.getAllWindows()[0];
    find(Menu.getApplicationMenu()!.items)!.click({ triggeredByAccelerator: true } as any, window, window.webContents);
  }, label);

/** Quick Chat's window. */
async function openMini(page: Page, harness: Harness) {
  await page.evaluate(() => (window as any).native.win.mini());
  await expect.poll(() => harness.app.windows().some((w) => w.url().endsWith('#mini'))).toBe(true);
  return harness.app.windows().find((w) => w.url().endsWith('#mini'))!;
}

/** A chat's answer names a page, a file and a script: each press opens or shows it. The fake agent repeats what it is told. */
async function pressBoth(page: Page, harness: Harness, dir: string, say: (text: string) => Promise<void>) {
  const file = path.join(dir, 'sweep-notes.md');
  const script = path.join(dir, 'setup.command');
  fs.writeFileSync(file, '# Notes\n');
  fs.writeFileSync(script, 'exit 0\n');
  const urls = await captureExternal(harness);
  const paths = await capturePaths(harness);
  await say(`see [the page](${LINK}), \`${file}\` and \`${script}\``);
  const page1 = page.getByRole('link', { name: 'the page' }).last();
  await expect(page1).toBeVisible({ timeout: 30_000 });
  await page1.click();
  await expect.poll(urls).toEqual([LINK]);
  const note = page.locator('a[href$="sweep-notes.md"]').last();
  await expect(note).toBeVisible({ timeout: 20_000 });
  await note.click();
  await expect.poll(paths.opened).toEqual([file]);
  await page.locator('a[href$="setup.command"]').last().click();
  await expect.poll(paths.shown).toEqual([script]);
  expect(await paths.opened(), 'the script was not started').toEqual([file]);
}

test.describe('in MoMo', () => {
  test.use({ harnesses: 'claude', env: { MOPILOT_MOMO_DEV: '1' }, seed: momoSetupDone });

  test('a link and a file in an answer open', async ({ page, harness }) => {
    await openMomo(page);
    const momo = await momoChatSession(page);
    await pressBoth(page, harness, harness.dir, momo.send);
    await expect(page.locator('.titlebar').getByRole('button', { name: 'New tab' })).toHaveCount(0);
  });
});

test.describe('beside a chat', () => {
  test.use({ harnesses: 'codex' });

  test('a script or an app an answer names is shown in its folder, never started, with the modifier too', async ({ page, harness }) => {
    const script = path.join(harness.dir, 'setup.command');
    const app = path.join(harness.dir, 'MyApp.app');
    const folder = path.join(harness.dir, '.github');
    fs.writeFileSync(script, 'exit 0\n');
    fs.mkdirSync(path.join(app, 'Contents'), { recursive: true });
    fs.mkdirSync(folder);
    const paths = await capturePaths(harness);
    await send(page, `run \`${script}\` or \`${app}\`, set up in \`${folder}\``);
    const link = (name: string) => page.locator(`.assistant-message a[href$="${name}"]`);
    await expect(link('setup.command')).toBeVisible({ timeout: 30_000 });
    await link('setup.command').click({ modifiers: ['ControlOrMeta'] });
    await link('MyApp.app').click();
    await link('MyApp.app').click({ modifiers: ['ControlOrMeta'] });
    await expect.poll(paths.shown).toEqual([script, app, app]);
    await link('.github').click();
    await expect.poll(paths.opened, 'the folder opens, and nothing before it did').toEqual([folder]);
  });

  test('the title bar and the keys act on a tab or the sidebar only where the window shows them', async ({ page, harness }) => {
    const bar = page.locator('.titlebar');
    const tab = bar.getByRole('button', { name: 'New tab', exact: true });
    const sidebar = bar.getByRole('button', { name: 'Toggle sidebar' });
    const scheduled = page.getByRole('complementary').getByRole('button', { name: 'Scheduled' });
    await expect(tab).toBeVisible();
    await scheduled.click();
    await expect(tab).toHaveCount(0);
    await expect(sidebar).toBeVisible();
    await menuKey(harness, 'Open Browser Tab');
    await menuKey(harness, 'Settings…');
    await expect(page.locator('.settings-nav')).toBeVisible();
    await expect(tab).toHaveCount(0);
    await expect(sidebar).toHaveCount(0);
    await menuKey(harness, 'Toggle Sidebar');
    await page.locator('.side-row', { hasText: 'Back to app' }).click();
    // back where both have a place: the sidebar is still there, and no tab was opened behind the pages
    await page.getByRole('button', { name: 'Back to chats' }).click();
    await expect(scheduled).toBeVisible();
    await expect(tab).toBeVisible();
    await expect(page.locator('.side-pane')).toHaveCount(0);
    await menuKey(harness, 'Open Browser Tab');
    await expect(page.locator('.side-pane')).toBeVisible();
  });
});

test.describe('in Quick Chat', () => {
  test.use({ harnesses: 'codex' });

  test('a link and a file in an answer open', async ({ page, harness }) => {
    const mini = await openMini(page, harness);
    const say = async (text: string) => {
      await mini.getByRole('textbox', { name: 'Message', exact: true }).fill(text);
      await mini.keyboard.press('Enter');
    };
    await pressBoth(mini, harness, harness.dir, say);
    // what stands beside a chat has no place in this window: the chat opens in the app
    await say('EDITFILE please');
    await mini
      .locator('.approval-card')
      .getByRole('button', { name: /Allow once/ })
      .click();
    await mini.locator('.edited-card').getByRole('button', { name: 'View changes', exact: true }).click();
    await expect(page.getByRole('main').locator('.edited-card')).toBeVisible({ timeout: 30_000 });
  });
});

test.describe('in Quick Chat, on Claude Code', () => {
  test.use({ harnesses: 'claude' });

  test('the count of its running tasks opens the chat in the app, which has a place for them', async ({ page, harness }) => {
    const mini = await openMini(page, harness);
    await mini.getByRole('textbox', { name: 'Message', exact: true }).fill('BGTASK look around');
    await mini.keyboard.press('Enter');
    await mini.locator('.tasks-count').first().click({ timeout: 60_000 });
    await expect(page.getByRole('main').locator('.tasks-count').first()).toBeVisible({ timeout: 30_000 });
  });
});

test.describe('on the Bots page', () => {
  test.use({ harnesses: 'codex', env: { MOPILOT_FLAGS: 'molly=1' } });

  test('a link in a bot’s chat opens, and View changes says why it can’t be shown there', async ({ page, harness }) => {
    test.setTimeout(180_000);
    const main = page.getByRole('main');
    await page.getByRole('complementary').getByRole('button', { name: /^Bots/ }).click();
    await page.getByLabel(/^Message /).fill('hello');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(main.getByText('fake-codex: hello', { exact: true })).toBeVisible({ timeout: 90_000 });
    await pressBoth(page, harness, harness.dir, (text) => send(page, text));
    await send(page, 'EDITFILE please');
    await main
      .getByRole('button', { name: /^(Yes|Allow)/ })
      .first()
      .click();
    await main.locator('.edited-card').getByRole('button', { name: 'View changes', exact: true }).click();
    await expect(page.getByText('This page has no side panel to show it in')).toBeVisible();
  });

  test('every kind of link on an item leads to what it names', async ({ page, harness }) => {
    test.setTimeout(120_000);
    const nav = page.getByRole('navigation', { name: 'Bot' });
    const main = page.getByRole('main');
    const items = async () => {
      await page
        .getByRole('complementary')
        .getByRole('button', { name: /^Molly/ })
        .first()
        .click();
      await nav.getByRole('button', { name: /^Items/ }).click();
      await main.getByRole('button', { name: /#1 Ship it/ }).click();
    };
    await page.getByRole('complementary').getByRole('button', { name: /^Bots/ }).click();
    await expect(nav).toBeVisible();
    // the page reads one item with a link of each kind; what they lead to is the app's own
    const state = await page.evaluate(() => (window as any).native.molly.state());
    const bot = state.bots[0];
    const at = Date.now();
    const none = { description: null, doneMeans: null, ask: null, closeNote: null, snoozedUntil: null, closedAt: null };
    const link = (kind: string, ref: string) => ({ kind, ref, at });
    const item = {
      ...none,
      ...{ uid: 'i1', number: 1, botId: bot.id, chatId: 'c', source: 'user', title: 'Ship it', status: 'working' },
      ...{ version: 1, lastEventId: 0, lastActivityAt: at, createdAt: at, updatedAt: at, events: [] },
      links: [
        link('url', LINK),
        link('file', 'sweep-notes.md'),
        link('automation', 'w1'),
        link('pr', 'https://github.com/acme/app/pull/12'),
      ],
    };
    const wait = {
      ...{ id: 'w1', botId: bot.id, chatId: 'c', kind: 'time', ref: null, prompt: 'Ping the deploy', dueAt: at + 9e6 },
      ...{ attempts: 0, maxAttempts: 3, status: 'open', createdAt: at, updatedAt: at },
    };
    state.bots[0] = { ...bot, items: [item], waits: [wait] };
    await harness.app.evaluate(({ ipcMain, BrowserWindow }, value) => {
      ipcMain.removeHandler('molly:state');
      ipcMain.handle('molly:state', () => ({ value }));
      for (const w of BrowserWindow.getAllWindows()) w.webContents.send('molly:changed');
    }, state);
    const home: string = bot.home;
    fs.mkdirSync(home, { recursive: true });
    const file = path.join(home, 'sweep-notes.md');
    fs.writeFileSync(file, '# Notes\n');
    const urls = await captureExternal(harness);
    const paths = await capturePaths(harness);

    await items();
    await main.getByRole('button', { name: `Link: ${LINK}` }).click();
    await expect.poll(urls).toEqual([LINK]);
    await main.getByRole('button', { name: 'File: sweep-notes.md' }).click();
    await expect.poll(async () => (await paths.opened()).map((p) => path.basename(p))).toEqual(['sweep-notes.md']);
    await main.getByRole('button', { name: 'Automation: w1' }).click();
    await expect(main.getByText(/Ping the deploy/)).toBeVisible();
    await items();
    await main.getByRole('button', { name: /^Pull request: / }).click();
    await expect(main.getByRole('button', { name: /Open in browser|Open on GitHub/ })).toBeVisible({ timeout: 30_000 });
  });
});
