// CUJ menu-bar-status: from the menu-bar item alone, a Claude Code command is allowed, a held file edit opens its chat, a running Codex chat is stopped, and each signed-in account's plan is listed (app.menuStatus, #6151).
// e2e-covers: electron/app/menu.cjs electron/app/menuStatus.cjs electron/app/menuStatusItems.cjs shared/quickAnswer.mjs shared/lockScreenHold.mjs electron/remote/usage.cjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect, type Dirs, type Harness } from './fixtures/app';
import { standaloneNewChat } from './fixtures/sidebar';
import { openHarnessList } from './fixtures/harnessPicker';

test.skip(process.platform !== 'darwin', 'the macOS menu-bar item');
const jwt = (claims: object) => `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.x`;
/** A ChatGPT login in the Codex home, as `codex login` leaves it: a subscription, whose plan is listed. */
function chatgptLogin(d: Dirs) {
  const auth = { 'https://api.openai.com/auth': { chatgpt_account_id: 'acct-first', chatgpt_plan_type: 'plus' } };
  const tokens = {
    access_token: jwt({ ...auth, exp: 4e9 }),
    id_token: jwt({ ...auth, email: 'first@example.test' }),
    refresh_token: 'fake',
    account_id: 'acct-first',
  };
  fs.writeFileSync(path.join(d.codexHome, 'auth.json'), JSON.stringify({ auth_mode: 'chatgpt', tokens }));
}
// the closing native screenshot needs real focus
test.use({ harnesses: 'both', env: { SAGE_E2E_BACKGROUND: '0', FAKE_CODEX_USAGE: '1' }, seed: { files: chatgptLogin } });

const home = (page: Page) => page.getByRole('heading', { name: 'What should we build?' });
const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const transcript = (page: Page) => page.getByRole('main');
const card = (page: Page) => page.locator('.approval-card');

async function send(page: Page, text: string) {
  await composer(page).fill(text);
  await expect(composer(page)).toHaveText(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
}
async function newChatOn(page: Page, who: 'Codex' | 'Claude Code', model: string) {
  await standaloneNewChat(page).click();
  await expect(home(page)).toBeVisible();
  await openHarnessList(page);
  await page.locator('.hp-harnesses .hp-row', { hasText: who }).click();
  await page.locator('.hp-models .menu-item', { hasText: model }).click();
  await page.keyboard.press('Escape');
}

type Row = { label: string; enabled: boolean; rows: Row[] };

/** Keeps the menu the app last gave its menu-bar item, then turns the item on as Settings does. */
async function showMenuBarItem(h: Harness, page: Page) {
  await h.app.evaluate(({ Tray }) => {
    const set = Tray.prototype.setContextMenu;
    Tray.prototype.setContextMenu = function (this: Electron.Tray, menu: Electron.Menu | null) {
      (globalThis as any).__trayMenu = menu;
      set.call(this, menu);
    };
  });
  await page.evaluate(() => (window as any).native.app.setTray(true));
}
const menu = (h: Harness) =>
  h.app.evaluate(() => {
    const read = (m: Electron.Menu | undefined): Row[] =>
      (m?.items ?? []).map((i) => ({ label: i.label, enabled: i.enabled, rows: read(i.submenu ?? undefined) }));
    return read((globalThis as any).__trayMenu);
  });
const labels = (rows: Row[]) => rows.map((r) => r.label);
/** Clicks the row at `path`, each step a pattern its label matches. */
async function choose(h: Harness, ...path: RegExp[]) {
  await h.app.evaluate(
    (_electron, sources) => {
      let items: Electron.MenuItem[] = (globalThis as any).__trayMenu.items;
      let found: Electron.MenuItem | undefined;
      for (const source of sources) {
        found = items.find((i) => new RegExp(source).test(i.label));
        if (!found) throw new Error(`no menu-bar row ${source} among ${items.map((i) => i.label).join(' | ')}`);
        items = found.submenu?.items ?? [];
      }
      found!.click();
    },
    path.map((p) => p.source),
  );
}
/** The rows' labels, which a failure prints. */
const rowsOf = (h: Harness) => expect.poll(async () => labels(await menu(h)), { timeout: 60_000 });
const shows = (h: Harness, pattern: RegExp) => rowsOf(h).toContainEqual(expect.stringMatching(pattern));
const lacks = (h: Harness, pattern: RegExp) => rowsOf(h).not.toContainEqual(expect.stringMatching(pattern));

test('menu-bar-status: allow a command, open a held edit and stop a running chat from the menu bar, with each plan listed', async ({
  page,
  harness,
}, testInfo) => {
  await expect.poll(() => page.evaluate(() => performance.getEntriesByName('mopilot:boot:done').length > 0)).toBe(true);
  await expect(home(page)).toBeVisible();
  await showMenuBarItem(harness, page);
  await shows(harness, /^Show /);
  expect(labels(await menu(harness))).not.toContain('Needs you');

  // 1. a command that only reads: the row shows it whole, and Allow Once answers it with the app on another page
  await newChatOn(page, 'Claude Code', 'Fake Sonnet');
  await send(page, 'READASK claude work');
  await expect(card(page)).toContainText('Allow Claude Code to run this command?', { timeout: 30_000 });
  await shows(harness, /^Needs you$/);
  await shows(harness, / · git status$/);
  // named as the sidebar names it
  await shows(harness, /^Fake chat title · git status$/);
  const asked = (await menu(harness)).find((r) => / · git status$/.test(r.label))!;
  expect(labels(asked.rows).filter(Boolean)).toEqual(['git status', 'Allow Once', 'Deny', 'Open Chat']);
  await standaloneNewChat(page).click();
  await expect(home(page)).toBeVisible();
  await choose(harness, / · git status$/, /^Allow Once$/);
  await lacks(harness, /^Needs you$/);
  await expect.poll(() => (harness.claudeLog().find((e: any) => e.kind === 'read') as any)?.response?.behavior).toBe('allow');

  // 2. a file edit is held: its row only opens the chat, where it is still waiting
  await newChatOn(page, 'Claude Code', 'Fake Sonnet');
  await send(page, 'EDITFILE claude work');
  await expect(card(page)).toBeVisible({ timeout: 30_000 });
  await shows(harness, /^Needs you$/);
  const rows = await menu(harness);
  const held = rows[rows.findIndex((r) => r.label === 'Needs you') + 1];
  expect(held.rows).toEqual([]);
  await standaloneNewChat(page).click();
  await expect(home(page)).toBeVisible();
  await harness.app.evaluate(() => {
    const items: Electron.MenuItem[] = (globalThis as any).__trayMenu.items;
    items[items.findIndex((i) => i.label === 'Needs you') + 1].click();
  });
  await expect(card(page)).toBeVisible();
  await card(page)
    .getByRole('button', { name: /Allow once/i })
    .click();
  await expect(transcript(page)).toContainText('[edit: written]', { timeout: 30_000 });
  await lacks(harness, /^Needs you$/);

  // 3. a long Codex turn is stopped from its Running row
  await newChatOn(page, 'Codex', 'Fake Model One');
  await send(page, 'SLOW codex work');
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
  await shows(harness, /^Running 1$/);
  await choose(harness, /^Running 1$/, /./, /^Stop$/);
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeHidden({ timeout: 30_000 });
  await lacks(harness, /^Running /);

  // 4. both agents' plans are listed
  await shows(harness, /^Claude Code.* (\d+% left|Limited)/);
  await shows(harness, /^Codex.* (\d+% left|Limited)/);
  const final = await menu(harness);
  await testInfo.attach('menu-bar rows', { body: JSON.stringify(final, null, 2), contentType: 'application/json' });

  // the native rendering with all three sections, for the reviewer
  await newChatOn(page, 'Codex', 'Fake Model One');
  await send(page, 'SLOW codex again');
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
  await newChatOn(page, 'Claude Code', 'Fake Sonnet');
  await send(page, 'READASK once more');
  await expect(card(page)).toBeVisible({ timeout: 30_000 });
  await shows(harness, / · git status$/);
  await shows(harness, /^Running 1$/);
  await harness.app.evaluate(async ({ app, BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows().find((w) => w.isVisible())!;
    app.focus({ steal: true });
    // away from the screen's edges, so the whole menu is in the picture
    window.setPosition(80, 40);
    window.focus();
    const popup: Electron.Menu = (globalThis as any).__trayMenu;
    const g = globalThis as any;
    let closed!: () => void;
    g.__closed = new Promise<void>((resolve) => (closed = resolve));
    g.__popup = popup;
    g.__window = window;
    await new Promise<void>((resolve) => {
      popup.once('menu-will-show', () => resolve());
      popup.popup({ window, x: 360, y: 160, callback: closed });
    });
  });
  const shot = testInfo.outputPath('menu-bar-status.png');
  execFileSync('screencapture', ['-x', shot]);
  await testInfo.attach('Menu bar status', { path: shot, contentType: 'image/png' });
  await harness.app.evaluate(async () => {
    const g = globalThis as any;
    g.__popup.closePopup(g.__window);
    await g.__closed;
  });
});
