// Code navigation in the file view with no language server: the outline, definitions and references by search, back and forward, unsaved text and the file's history.
// e2e-covers: src/components/panels/files/useFileNav.tsx src/components/panels/files/FileNav.tsx src/lib/codeNav.ts electron/platform/searchText.cjs
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { ElectronApplication } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { shootBoth, SYSTEM_THEME } from './fixtures/shoot';

const PANES = `/** The side pane's tabs. */
export function openPaneTab(kind: string) {
  return kind;
}
`;
const STORE = `import { openPaneTab } from './panes';

export class EditorHistory {
  record(path: string) {
    return path;
  }
}
${'\n'.repeat(12)}export function goBack() {
  return openPaneTab('file');
}
`;

const BACK = process.platform === 'darwin' ? 'Control+Minus' : 'Alt+ArrowLeft';
const FORWARD = process.platform === 'darwin' ? 'Control+Shift+Minus' : 'Alt+ArrowRight';

/** Main answers what is in a file `ms` late, as on a slow disk. */
const readLate = (app: ElectronApplication, ms: number) =>
  app.evaluate(({ ipcMain }, late) => {
    const real = ((globalThis as any).realReadText ??= (ipcMain as any)._invokeHandlers.get('fs:readText'));
    ipcMain.removeHandler('fs:readText');
    ipcMain.handle('fs:readText', async (...args) => {
      await new Promise((resolve) => setTimeout(resolve, late));
      return real(...args);
    });
  }, ms);

test.use({ harnesses: 'claude', seed: { uiState: SYSTEM_THEME } });

test('outline, definition, back and forward, references, unsaved text and file history', async ({ page, harness }) => {
  test.setTimeout(150_000);
  const repo = path.join(harness.dir, 'home', 'codenav');
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=Ana', '-c', 'user.email=e2e@example.com', ...args], { cwd: repo, encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(repo, 'src/panes.ts'), PANES);
  git('add', '.');
  git('commit', '-qm', 'Split the pane store');
  fs.writeFileSync(path.join(repo, 'src/store.ts'), STORE);
  git('add', '.');
  git('commit', '-qm', 'Keep drafts on jump');
  await harness.app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as any;
  }, repo);
  await page.getByRole('complementary').getByRole('button', { name: 'Add a project folder' }).click();
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('read [the store](src/store.ts)');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.locator('.assistant-message').getByText('the store', { exact: true }).click();

  const view = page.locator('.side-pane .file-view').filter({ visible: true });
  const head = view.locator('.file-preview-head .file-node-name');
  const code = view.locator('.cm-content');
  const list = view.locator('.file-nav');
  const rows = list.getByRole('option');
  const token = (line: string, name: string) => view.locator('.cm-line', { hasText: line }).getByText(name, { exact: true });
  await expect(code).toContainText('EditorHistory');

  await view.getByRole('button', { name: 'Outline', exact: true }).click();
  await expect(rows).toHaveCount(3);
  await shootBoth(page, harness.app, 'code-navigation-outline');
  await list.getByRole('textbox', { name: 'Filter symbols' }).fill('goBack');
  await expect(rows).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(list).toHaveCount(0);

  await token("return openPaneTab('file')", 'openPaneTab').click();
  await page.keyboard.press('F12');
  await expect(head).toHaveText('src/panes.ts');
  await expect(code).toContainText('side pane');

  await page.keyboard.press(BACK);
  await expect(head).toHaveText('src/store.ts');
  await page.keyboard.press(FORWARD);
  await expect(head).toHaveText('src/panes.ts');
  // files that take a moment to read: a key pressed once the other file is named, before its text is there, steps too
  const named = (name: string) => expect.poll(() => head.textContent(), { intervals: [10] }).toBe(name);
  await readLate(harness.app, 500);
  await page.keyboard.press(BACK);
  await named('src/store.ts');
  expect(await code.count()).toBe(0);
  await page.keyboard.press(FORWARD);
  await named('src/panes.ts');
  await expect(code).toContainText('side pane');
  // and one who has gone on to the message box meanwhile keeps the keyboard
  const message = page.getByRole('textbox', { name: 'Message', exact: true });
  await page.keyboard.press(BACK);
  await named('src/store.ts');
  await message.click();
  await expect(code).toContainText('EditorHistory');
  await page.keyboard.type('hm');
  await expect(message).toHaveText('hm');
  await message.fill('');
  await readLate(harness.app, 0);
  await view.getByRole('button', { name: 'Next place', exact: true }).click();
  await expect(head).toHaveText('src/panes.ts');
  await expect(code).toContainText('side pane');

  await token('export function openPaneTab', 'openPaneTab').click();
  await page.keyboard.press('Shift+F12');
  await expect(list).toContainText('References to openPaneTab');
  await expect(rows).toHaveCount(2);
  await shootBoth(page, harness.app, 'code-navigation-results');
  await rows.filter({ hasText: "return openPaneTab('file')" }).click();
  await expect(head).toHaveText('src/store.ts');
  await list.getByRole('button', { name: 'Close References to openPaneTab' }).click();

  // an edit that is not saved is what gets read
  await code.click();
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End');
  await page.keyboard.type('function brandNew() {}');
  await expect(view.getByText('Unsaved changes')).toBeVisible();
  await view.getByRole('button', { name: 'Outline', exact: true }).click();
  await expect(rows.filter({ hasText: 'brandNew' })).toHaveCount(1);
  await page.keyboard.press('Escape');
  page.once('dialog', (dialog) => void dialog.accept());
  await view.getByRole('button', { name: 'Discard', exact: true }).click();
  await expect(view.getByText('Unsaved changes')).toHaveCount(0);

  await view.getByRole('button', { name: 'File actions' }).click();
  await page.getByRole('menuitem', { name: 'File history', exact: true }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Keep drafts on jump');
  await expect(rows.first()).toContainText('Ana');
  await shootBoth(page, harness.app, 'code-navigation-history');
  const sha = git('rev-parse', 'HEAD').trim();
  await rows.first().click();
  await expect(page.locator('.side-pane')).toContainText(`Commit ${sha.slice(0, 7)}`);
});
