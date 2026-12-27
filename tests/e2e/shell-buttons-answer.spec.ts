// Shell controls that used to do nothing: the chat menu's Add scheduled task on a first visit, Toggle Activity View with the sidebar closed, and menu commands with Quick Chat in front.
// e2e-runner: nightly
import { test, expect } from './fixtures/app';

test.use({ harnesses: 'codex' });

test('the scheduled task dialog, the activity view and Quick Chat menu commands answer', async ({ page, harness }) => {
  const menu = (label: string) =>
    harness.app.evaluate(({ Menu }, l) => {
      for (const top of Menu.getApplicationMenu()!.items) top.submenu?.items.find((i) => i.label === l)?.click();
    }, label);
  const composer = page.getByRole('textbox', { name: 'Message', exact: true });
  await composer.fill('shell buttons');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('main').getByText('fake-codex: shell buttons', { exact: true })).toBeVisible();

  // Open changes opens the changes tab
  await page.getByRole('button', { name: 'Chat actions' }).click();
  await page.getByRole('menuitem', { name: 'Open changes' }).click();
  await expect(page.locator('.tb-tab.active')).toBeVisible();
  // the tab is closed again before the next press
  await page.getByRole('button', { name: 'Hide tabs' }).click();

  // the Scheduled page has not loaded yet: the request waits for it
  await page.getByRole('button', { name: 'Chat actions' }).click();
  await page.getByRole('menuitem', { name: 'Add scheduled task…' }).click();
  // the dialog names no chat (the unit test reads which chat it is for), so the check here is that this request opened it
  await expect(page.getByRole('dialog', { name: 'Schedule a task' })).toBeVisible();
  await page.keyboard.press('Escape');

  // back to the chat: the Scheduled page has its own side column
  await menu('New Chat');
  const sidebar = page.getByRole('complementary');
  await menu('Toggle Sidebar');
  await expect(sidebar.getByRole('button', { name: 'Search', exact: true })).toBeHidden();
  await menu('Toggle Activity View');
  await expect(sidebar.getByRole('button', { name: 'Search', exact: true })).toBeVisible();
  await expect(sidebar.getByText('Priority', { exact: true })).toBeVisible();

  // from a page with its own side column the command leaves it for the view
  await sidebar.getByRole('button', { name: 'Scheduled' }).first().click();
  await expect(sidebar.getByText('Runs on this Mac')).toBeVisible();
  await menu('Toggle Activity View');
  await expect(sidebar.getByText('Priority', { exact: true })).toBeVisible();

  // the test's display has no window manager, so which window is in front is said here rather than asked of it
  const quickChatInFront = () =>
    harness.app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getFocusedWindow = () => BrowserWindow.getAllWindows().find((w) => w.isAlwaysOnTop() && w.isVisible()) ?? null;
    });
  // with Quick Chat in front, Settings opens in the app window and Close hides Quick Chat
  const quick = harness.app.waitForEvent('window');
  await menu('Quick Chat');
  await quick;
  const miniShown = () =>
    harness.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((w) => w.isAlwaysOnTop() && w.isVisible()));
  await expect.poll(miniShown).toBe(true);
  await quickChatInFront();
  await menu('Close Tab or Window');
  await expect.poll(miniShown).toBe(false);
  await menu('Quick Chat');
  await expect.poll(miniShown).toBe(true);
  await quickChatInFront();
  await menu('Settings…');
  await expect(page.getByText('Back to app')).toBeVisible();
});
