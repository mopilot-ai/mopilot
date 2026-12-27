// The sidebar's header menu, New chat row, activity header and the tray rows this platform has: pressed in the real app.
// e2e-runner: nightly
import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from './fixtures/app';

test.use({ harnesses: 'codex' });
test.setTimeout(240_000);

test('header menu, quick chat button, mark all read and tray rows', async ({ page, harness }, testInfo) => {
  const app = harness.app;
  const sidebar = page.getByRole('complementary');
  const composer = page.getByRole('textbox', { name: 'Message', exact: true });
  const reply = page.getByRole('main').getByText('fake-codex: sidebar chat', { exact: true });
  const headerMenu = async (name: string | RegExp) => {
    await sidebar.getByRole('button', { name: 'MoPilot', exact: true }).click();
    await page.getByRole('menuitem', { name }).or(page.getByRole('menuitemcheckbox', { name })).click();
  };
  await composer.fill('sidebar chat');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(reply).toBeVisible();

  await test.step('header menu: new chat, open folder, activity, mark all read, archived, settings', async () => {
    await headerMenu(/^New chat/);
    await expect(reply).toHaveCount(0);
    const folder = testInfo.outputPath('header-folder');
    fs.mkdirSync(folder, { recursive: true });
    await app.evaluate(({ dialog }, p) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [p] })) as any;
    }, folder);
    await headerMenu(/^Open folder/);
    await expect(sidebar.getByText(path.basename(folder)).first()).toBeVisible();
    await headerMenu(/^Activity view/);
    await expect(sidebar.getByText('Priority', { exact: true })).toBeVisible();
    await sidebar.getByRole('button', { name: 'Mark all as read' }).click();
    await expect(sidebar.getByText('Nothing needs attention')).toBeVisible();
    await headerMenu(/^Activity view/);
    await expect(sidebar.getByText('Priority', { exact: true })).toHaveCount(0);
    await headerMenu(/^Archived chats/);
    await expect(page.getByRole('main').getByRole('heading', { name: /Archived/ })).toBeVisible();
    await page.getByText('Back to app').click();
    await headerMenu(/^Settings/);
    await expect(page.getByText('Back to app')).toBeVisible();
    await page.getByText('Back to app').click();
  });

  const windows = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.isVisible()).length);

  await test.step('the Quick chat button on the New chat row opens the Quick Chat window', async () => {
    const before = await windows();
    await sidebar.getByText('New chat', { exact: true }).first().hover();
    await sidebar.getByRole('button', { name: 'Quick chat' }).click();
    await expect.poll(windows).toBe(before + 1);
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((w) => w.isAlwaysOnTop())
        ?.hide(),
    );
  });

  await test.step('tray: Open Quick Chat, Show MoPilot, Quit', async () => {
    await app.evaluate(({ Tray }) => {
      const set = Tray.prototype.setContextMenu;
      Tray.prototype.setContextMenu = function (menu) {
        (globalThis as any).trayMenu = menu;
        return set.call(this, menu);
      };
    });
    await page.evaluate(() => (window as any).native.app.setTray(true));
    const press = async (label: string) => {
      await expect
        .poll(() => app.evaluate((_e, l) => !!(globalThis as any).trayMenu?.items.some((i: any) => i.label === l), label))
        .toBe(true);
      await app.evaluate((_e, l) => (globalThis as any).trayMenu.items.find((i: any) => i.label === l).click(), label);
    };
    const before = await windows();
    await press('Open Quick Chat');
    await expect.poll(windows).toBe(before + 1);
    const main = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((w) => !w.isAlwaysOnTop() && w.isVisible()));
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.hide()));
    await press('Show MoPilot');
    await expect.poll(main).toBe(true);
    const closed = app.waitForEvent('close');
    await press('Quit MoPilot');
    await closed;
  });
});
