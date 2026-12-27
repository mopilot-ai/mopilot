// Bug bash 2026-12-26: the rows of the app menu and the menu-bar item that only macOS has, each chosen on the real menu objects, with what it changes.
// A role item (Edit, Window, Hide, Quit) has no click of its own on macOS: its role is read from the menu and the action that role sends is sent to the first responder.
// e2e-runner: nightly
// e2e-covers: electron/app/menu.cjs electron/app/alwaysOn.cjs electron/computerHistory/tray.cjs electron/perf/cpuProfileAction.cjs
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect, type Harness } from './fixtures/app';
import { pickScope } from './fixtures/approvalScope';
import { COMPUTER_TOOLS, remoteFlags } from './fixtures/flags';

test.skip(process.platform !== 'darwin', 'the macOS app menu and menu-bar item');
// the Edit and Window actions go to the window in front, so the window needs real focus
test.use({
  harnesses: 'claude',
  computerHelper: true,
  env: { SAGE_E2E_BACKGROUND: '0' },
  seed: { files: remoteFlags(COMPUTER_TOOLS), uiState: { prefs: { confirmClose: 'shortcut' } } },
});

const home = (page: Page) => page.getByRole('heading', { name: 'What should we build?' });
const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });

async function send(page: Page, text: string) {
  await composer(page).fill(text);
  await expect(composer(page)).toHaveText(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
}

/** The app menu's item with `role`, as the menu holds it. */
const roleItem = (h: Harness, role: string) =>
  h.app.evaluate(({ Menu }, role) => {
    const find = (items: Electron.MenuItem[]): Electron.MenuItem | undefined => {
      for (const item of items) {
        const found = String(item.role).toLowerCase() === role ? item : find(item.submenu?.items ?? []);
        if (found) return found;
      }
    };
    const item = find(Menu.getApplicationMenu()!.items);
    return item ? { label: item.label, enabled: item.enabled, visible: item.visible } : null;
  }, role.toLowerCase());

/** What macOS does when a role item is chosen: it sends the role's action to the first responder. */
async function chooseRole(h: Harness, role: string, action: string) {
  expect(await roleItem(h, role), role).toMatchObject({ enabled: true, visible: true });
  await h.app.evaluate(({ app, BrowserWindow, Menu }, action) => {
    app.focus({ steal: true });
    BrowserWindow.getAllWindows()
      .find((w) => w.isVisible() && !w.webContents.getURL().includes('#mini'))
      ?.focus();
    // a quit ends the app, so the call answers first
    setImmediate(() => Menu.sendActionToFirstResponder(action));
  }, action);
}

const clipboardText = (h: Harness) => h.app.evaluate(({ clipboard }) => clipboard.readText());
const windowState = (h: Harness) =>
  h.app.evaluate(({ app, BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((w) => {
      const url = w.webContents.getURL();
      return url.startsWith('file:') && !url.includes('#mini');
    })!;
    return { visible: win.isVisible(), minimized: win.isMinimized(), appHidden: app.isHidden(), width: win.getBounds().width };
  });

test('the app menu: Edit, Window, Hide, Services, the performance profile and Quit', async ({ page, harness }) => {
  test.setTimeout(180_000);
  await expect(home(page)).toBeVisible();

  await composer(page).click();
  await page.keyboard.type('alpha');
  await expect(composer(page)).toHaveText('alpha');
  await chooseRole(harness, 'selectAll', 'selectAll:');
  await chooseRole(harness, 'copy', 'copy:');
  await expect.poll(() => clipboardText(harness)).toBe('alpha');
  await harness.app.evaluate(({ clipboard }) => clipboard.clear());
  await chooseRole(harness, 'cut', 'cut:');
  await expect(composer(page)).toHaveText('');
  await expect.poll(() => clipboardText(harness)).toBe('alpha');
  await chooseRole(harness, 'paste', 'paste:');
  await expect(composer(page)).toHaveText('alpha');
  await chooseRole(harness, 'undo', 'undo:');
  await expect(composer(page)).toHaveText('');
  await chooseRole(harness, 'redo', 'redo:');
  await expect(composer(page)).toHaveText('alpha');
  await chooseRole(harness, 'selectAll', 'selectAll:');
  await chooseRole(harness, 'delete', 'delete:');
  await expect(composer(page)).toHaveText('');

  await chooseRole(harness, 'minimize', 'performMiniaturize:');
  await expect.poll(async () => (await windowState(harness)).minimized).toBe(true);
  await harness.app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((w) => w.isMinimized())!;
    win.restore();
    win.setSize(900, 650);
  });
  await expect.poll(async () => (await windowState(harness)).width).toBe(900);
  await chooseRole(harness, 'zoom', 'performZoom:');
  await expect.poll(async () => (await windowState(harness)).width).toBeGreaterThan(900);
  // with no other app's window to get in front of, the windows staying up is all a runner can show
  await chooseRole(harness, 'front', 'arrangeInFront:');
  expect(await windowState(harness)).toMatchObject({ visible: true, minimized: false });

  // macOS fills the Services submenu from the other apps on the Mac
  expect(await roleItem(harness, 'services')).toMatchObject({ enabled: true, visible: true });
  await chooseRole(harness, 'hide', 'hide:');
  await expect.poll(async () => (await windowState(harness)).appHidden).toBe(true);
  await chooseRole(harness, 'unhide', 'unhideAllApplications:');
  await expect.poll(async () => (await windowState(harness)).appHidden).toBe(false);
  await chooseRole(harness, 'hideOthers', 'hideOtherApplications:');
  expect((await windowState(harness)).appHidden).toBe(false);

  await harness.app.evaluate(({ shell, Menu }) => {
    shell.showItemInFolder = (file: string) => void ((globalThis as any).__revealed = file);
    const help = Menu.getApplicationMenu()!.items.find((i) => i.label === 'Help')!;
    help.submenu!.items.find((i) => i.label === 'Capture Performance Profile…')!.click();
  });
  const revealed = () => harness.app.evaluate(() => ((globalThis as any).__revealed as string | undefined) ?? '');
  await expect.poll(revealed, { timeout: 45_000 }).toContain('.cpuprofile');
  const profile = await revealed();
  expect(path.dirname(profile)).toBe(path.join(harness.dir, 'userData', 'perf'));
  expect(JSON.parse(fs.readFileSync(profile, 'utf8')).nodes.length).toBeGreaterThan(0);

  // Quit with a turn running asks; with nothing running it quits
  await send(page, 'SLOW claude work');
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
  await chooseRole(harness, 'quit', 'terminate:');
  const dialog = page.getByRole('alertdialog', { name: 'Quit MoPilot?' });
  await expect(dialog).toContainText('1 turn');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);
  const closed = harness.app.waitForEvent('close');
  await chooseRole(harness, 'quit', 'terminate:');
  await closed;
});

/** The labels of the menu the app last gave its menu-bar item. */
const trayLabels = (h: Harness) =>
  h.app.evaluate(() => ((globalThis as any).__trayMenu as Electron.Menu | undefined)?.items.map((i) => i.label) ?? []);
/** Waits for the row at `path` (each step a pattern its label matches) and clicks it. */
async function choose(h: Harness, ...path: RegExp[]) {
  await expect.poll(() => trayLabels(h)).toContainEqual(expect.stringMatching(path[0]));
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

test('the menu-bar item: Show, Quick Chat, Prevent sleep, Computer History, Stop computer use and Quit', async ({ page, harness }) => {
  test.setTimeout(180_000);
  await expect(home(page)).toBeVisible();
  await harness.app.evaluate(({ Tray, powerSaveBlocker }) => {
    const set = Tray.prototype.setContextMenu;
    Tray.prototype.setContextMenu = function (this: Electron.Tray, menu: Electron.Menu | null) {
      (globalThis as any).__trayMenu = menu;
      set.call(this, menu);
    };
    const start = powerSaveBlocker.start.bind(powerSaveBlocker);
    const ids: number[] = ((globalThis as any).__blockers = []);
    powerSaveBlocker.start = (type) => {
      const id = start(type);
      ids.push(id);
      return id;
    };
  });
  await page.evaluate(() => (window as any).native.app.setTray(true));

  await harness.app.evaluate(({ BrowserWindow }) => {
    for (const w of BrowserWindow.getAllWindows()) w.hide();
  });
  await expect.poll(async () => (await windowState(harness)).visible).toBe(false);
  await choose(harness, /^Show /);
  await expect.poll(async () => (await windowState(harness)).visible).toBe(true);

  const quickChat = () =>
    harness.app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().some((w) => w.webContents.getURL().includes('#mini') && w.isVisible()),
    );
  expect(await quickChat()).toBe(false);
  await choose(harness, /^Open Quick Chat$/);
  await expect.poll(quickChat).toBe(true);
  await choose(harness, /^Open Quick Chat$/);
  await expect.poll(quickChat).toBe(false);

  const awake = () =>
    harness.app.evaluate(({ powerSaveBlocker }) =>
      ((globalThis as any).__blockers as number[]).some((id) => powerSaveBlocker.isStarted(id)),
    );
  expect(await awake()).toBe(false);
  await choose(harness, /^Prevent sleep$/, /^Always$/);
  await expect.poll(awake).toBe(true);
  await choose(harness, /^Prevent sleep$/, /^With a paired phone$/);
  await expect.poll(awake).toBe(false);

  const historyState = () => page.evaluate(async () => (await (window as any).native.computerHistory.state()).state);
  await page.evaluate(() => (window as any).native.computerHistory.setEnabled(true));
  await choose(harness, /^Pause Computer History$/);
  await expect.poll(async () => (await historyState()).status).toBe('paused');
  await choose(harness, /^Resume Computer History$/);
  await expect.poll(async () => (await historyState()).settings.paused).toBe(false);
  await expect.poll(() => trayLabels(harness)).toContain('Pause Computer History');
  await page.evaluate(() => (window as any).native.computerHistory.setEnabled(false));

  await choose(harness, /^Show /);
  await send(page, 'CUCALL computer_click {"x":10,"y":20} SLOW');
  await pickScope(page.locator('.sage-approval'), /Allow in this chat/);
  await expect(page.locator('.cu-activity')).toBeVisible();
  // the click is done and the turn goes on: a stop sent while the tool still runs would reach the fake agent too early
  await expect(page.getByRole('main').getByText(/\[cu: Done: click in Notes\./)).toBeVisible();
  await choose(harness, /^Stop computer use$/);
  await expect.poll(() => harness.helper!.log.filter((m) => m.method === 'control.release').length).toBe(1);
  await expect(page.locator('.cu-activity')).toHaveCount(0);
  await expect.poll(() => trayLabels(harness)).not.toContain('Stop computer use');
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);
  expect(harness.claudeLog().some((e) => e.kind === 'in' && e.msg?.request?.subtype === 'interrupt')).toBe(true);

  const quit = await harness.app.evaluate(() => {
    const items: Electron.MenuItem[] = (globalThis as any).__trayMenu.items;
    const item = items[items.length - 1];
    return { label: item.label, role: String(item.role).toLowerCase(), enabled: item.enabled };
  });
  expect(quit).toEqual({ label: expect.stringMatching(/^Quit /), role: 'quit', enabled: true });
  // the menu-bar item's quit role sends the same action as the app menu's
  const closed = harness.app.waitForEvent('close');
  await chooseRole(harness, 'quit', 'terminate:');
  await closed;
});
