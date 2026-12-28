// Bug bash: the browser import dialog on a real Chrome profile seeded under the test's HOME: Cancel, Escape, the X, a failed import's Retry and Done. Only macOS lists browsers to import from.
// e2e-covers: src/components/dialogs/BrowserImportDialog.tsx electron/app/ipc/browserImport.cjs electron/capabilities/browser/import/importer.cjs electron/capabilities/browser/import/sources.cjs
// e2e-runner: nightly
import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from './fixtures/app';
import { openSettingsSection, settingsEntry } from './fixtures/settings';

test.skip(process.platform !== 'darwin', 'only macOS lists browsers to import from');

const profile = (home: string) => path.join(home, 'Library', 'Application Support', 'Google', 'Chrome', 'Default');

test.use({
  harnesses: 'claude',
  seed: {
    files: ({ home }) => {
      fs.mkdirSync(profile(home), { recursive: true });
      fs.writeFileSync(path.join(profile(home), 'Bookmarks'), 'not a bookmarks file');
    },
  },
});

test('Cancel, Escape and the X close it; a failed import’s Retry brings the bookmark in; Done closes', async ({ page, harness }) => {
  await page.locator('.sidebar-title').first().click();
  await settingsEntry(page).click();
  await openSettingsSection(page, 'browser');
  const dialog = page.getByRole('dialog', { name: /Import/ });
  const open = async () => {
    await page.getByRole('button', { name: 'Import…', exact: true }).click();
    await expect(dialog.getByRole('combobox', { name: 'From' })).toContainText('Google Chrome');
  };
  for (const close of [
    () => dialog.getByRole('button', { name: 'Cancel', exact: true }).click(),
    () => page.keyboard.press('Escape'),
    () => dialog.getByRole('button', { name: 'Close', exact: true }).click(),
  ]) {
    await open();
    await close();
    await expect(dialog).toHaveCount(0);
  }

  await open();
  // bookmarks alone: cookies and passwords would ask the keychain, and this profile has no history
  for (const name of ['Saved passwords', 'Cookies', 'Browsing history']) {
    await dialog.getByRole('switch', { name }).click();
    await expect(dialog.getByRole('switch', { name })).not.toBeChecked();
  }
  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(dialog).toContainText('Import failed');
  await expect(dialog.getByRole('alert')).toBeVisible();
  const roots = {
    bookmark_bar: { type: 'folder', children: [{ type: 'url', name: 'Sweep bookmark', url: 'https://example.test/sweep' }] },
  };
  fs.writeFileSync(path.join(profile(path.join(harness.dir, 'home')), 'Bookmarks'), JSON.stringify({ roots }));
  await dialog.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(dialog).toContainText('Import complete');
  await expect(dialog).toContainText('1 bookmark');
  await expect(dialog.getByRole('button', { name: 'Retry', exact: true })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByLabel('Imported browser data')).toContainText(/bookmark/i);
});
