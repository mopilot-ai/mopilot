// Settings > General > Quick Actions in the real app: the switch writes the three Services workflows and takes only those away again.
// A dev build has no installed .app and a runner may have no Services menu, so main's two handlers run the installer's own code for an
// app path and a home folder of this test; that macOS then lists the actions is the installed app's own check.
// e2e-runner: nightly
// e2e-covers: src/components/pages/settings/QuickActionsRow.tsx electron/platform/quickActions.cjs
import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type Harness } from './fixtures/app';
import { openSettingsSection, settingsEntry } from './fixtures/settings';

const installFor = (h: Harness, home: string) =>
  h.app.evaluate(
    ({ ipcMain }, { file, home }) => {
      const { createQuickActions } = (process as any).mainModule.require(file);
      const actions = createQuickActions({
        platform: 'darwin',
        appPath: '/Applications/MoPilot Code.app',
        home,
        execFile: (_file: string, _args: string[], _options: object, done: () => void) => done(),
      });
      ipcMain.removeHandler('quickActions:status');
      // (in the envelope the bridge unwraps, as main's own handle() answers)
      ipcMain.handle('quickActions:status', () => ({ value: actions.status() }));
      ipcMain.removeHandler('quickActions:set');
      ipcMain.handle('quickActions:set', async (_e, on: boolean) => ({ value: await (on ? actions.install() : actions.uninstall()) }));
    },
    { file: path.resolve('electron/platform/quickActions.cjs'), home },
  );

test('Quick Actions: on writes the three workflows, off removes them and leaves the user’s own', async ({ page, harness }) => {
  const home = path.join(harness.dir, 'quick-actions-home');
  const services = path.join(home, 'Library', 'Services');
  const own = path.join(services, 'My own.workflow');
  fs.mkdirSync(own, { recursive: true });
  await installFor(harness, home);
  await page.locator('.sidebar-title').first().click();
  await settingsEntry(page).click();
  await openSettingsSection(page, 'general');

  const quick = page.getByRole('switch', { name: 'Quick Actions', exact: true });
  const written = () => fs.readdirSync(services).filter((name) => name !== path.basename(own)).length;
  await expect(quick).not.toBeChecked();
  await quick.click();
  await expect(quick).toBeChecked();
  expect(written()).toBe(3);

  // the page is read again: the switch says what is on disk
  await openSettingsSection(page, 'about');
  await openSettingsSection(page, 'general');
  await expect(quick).toBeChecked();
  await quick.click();
  await expect(quick).not.toBeChecked();
  expect(written()).toBe(0);
  expect(fs.existsSync(own)).toBe(true);
});
