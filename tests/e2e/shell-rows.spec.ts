// Shell controls pressed one by one in the real app: menu rows that open windows, pages and links, the app's own links, the tray, and the smallest window in the dark theme.
// e2e-runner: nightly
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { captureExternal } from './fixtures/externalUrls';

test.use({ harnesses: 'codex' });
test.setTimeout(240_000);

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });

test('menu rows, links, tray and a small dark window', async ({ page, harness }, testInfo) => {
  const app = harness.app;
  const menu = (label: string) =>
    app.evaluate(({ Menu }, l) => {
      for (const top of Menu.getApplicationMenu()!.items) top.submenu?.items.find((i) => i.label === l)?.click();
    }, label);
  const openUrl = (url: string) => app.evaluate(({ app: a }, u) => void a.emit('open-url', { preventDefault: () => undefined }, u), url);
  const back = () => page.getByText('Back to app').click();
  await composer(page).fill('rows sweep');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('main').getByText('fake-codex: rows sweep', { exact: true })).toBeVisible();

  await test.step('documentation and community rows open their addresses', async () => {
    const opened = await captureExternal(harness);
    for (const label of ['Claude Code Documentation', 'Codex Documentation', 'Join the Community']) await menu(label);
    await expect
      .poll(opened)
      .toEqual(['https://code.claude.com/docs', 'https://developers.openai.com/codex', 'https://mopilot.ai/discord']);
  });

  await test.step('Check for Updates and Keyboard Shortcuts open their pages', async () => {
    await menu('Check for Updates…');
    await expect(page.getByRole('main').getByRole('heading', { name: 'About' })).toBeVisible();
    await back();
    await menu('Keyboard Shortcuts');
    await expect(page.getByRole('main').getByRole('heading', { name: 'Keyboard shortcuts' })).toBeVisible();
    await back();
  });

  await test.step('Report a Bug from the menu and the footer button', async () => {
    await menu('Report a Bug…');
    await expect.soft(page.locator('.dialog, [role=dialog]')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect.soft(page.locator('.dialog, [role=dialog]')).toHaveCount(0);
    await page.getByRole('complementary').getByRole('button', { name: 'Report a bug' }).click();
    await expect.soft(page.locator('.dialog, [role=dialog]')).toBeVisible();
    await page.keyboard.press('Escape');
  });

  await test.step('Open Folder starts a chat in the chosen folder', async () => {
    const folder = testInfo.outputPath('picked-project');
    fs.mkdirSync(folder, { recursive: true });
    await app.evaluate(({ dialog }, p) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [p] })) as any;
    }, folder);
    await menu('Open Folder…');
    await expect.soft(page.getByRole('complementary').getByText(path.basename(folder)).first()).toBeVisible();
  });

  // a drafted-chat link is honoured only with Quick Actions turned on, so only the Connections link is pressed here
  await test.step('the app link to Connections', async () => {
    await openUrl('mopilot://settings/connections');
    await expect.soft(page.getByRole('main').getByRole('heading', { name: 'Connections' })).toBeVisible();
    await back();
  });

  await test.step('New Window opens a second window', async () => {
    const count = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
    const before = await count();
    const opened = app.waitForEvent('window');
    await menu('New Window');
    const second = await opened;
    await expect.poll(count).toBe(before + 1);
    await second.close();
  });

  await test.step('the tray offers its rows and New Chat from it opens one', async () => {
    await app.evaluate(({ Tray }) => {
      const set = Tray.prototype.setContextMenu;
      Tray.prototype.setContextMenu = function (menu) {
        (globalThis as any).trayMenu = menu;
        return set.call(this, menu);
      };
    });
    await page.evaluate(() => (window as any).native.app.setTray(true));
    const labels = () => app.evaluate(() => ((globalThis as any).trayMenu?.items ?? []).map((i: any) => i.label).filter(Boolean));
    await expect.poll(labels).toEqual(expect.arrayContaining(['Show MoPilot', 'New Chat', 'Open Quick Chat', 'Quit MoPilot']));
    await app.evaluate(() => (globalThis as any).trayMenu.items.find((i: any) => i.label === 'New Chat').click());
    await expect.soft(page.getByRole('main').getByText('fake-codex: rows sweep')).toHaveCount(0);
    await page.evaluate(() => (window as any).native.app.setTray(false));
  });

  await test.step('smallest window, dark theme: nothing scrolls sideways and the account menu fits', async () => {
    await app.evaluate(({ BrowserWindow, nativeTheme }) => {
      nativeTheme.themeSource = 'dark';
      BrowserWindow.getAllWindows()[0].setSize(760, 520);
    });
    await page.locator('[data-sidebar-chat]').first().dispatchEvent('click');
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    const toggle = page.getByRole('button', { name: 'Open profile menu' });
    if (!(await toggle.isVisible())) await menu('Toggle Sidebar');
    await toggle.click();
    const box = (await page.getByRole('menu').first().boundingBox())!;
    const size = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
    expect.soft(box.x).toBeGreaterThanOrEqual(0);
    expect.soft(box.y).toBeGreaterThanOrEqual(0);
    expect.soft(box.x + box.width).toBeLessThanOrEqual(size.width);
    expect.soft(box.y + box.height).toBeLessThanOrEqual(size.height);
    await page.keyboard.press('Escape');
  });
});
