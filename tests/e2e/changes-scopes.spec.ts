// Seeing exactly the change you mean in the Changes pane: one commit, a merge commit, another branch, whitespace and test files hidden, and the scope kept over a reload.
// e2e-covers: src/components/panels/ChangesHead.tsx src/components/panels/ChangesScopePicker.tsx src/components/panels/useChangesScope.ts src/styles/app/changes-scopes.css
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from './fixtures/app';
import { shootBoth, SYSTEM_THEME } from './fixtures/shoot';

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

test.use({ harnesses: 'codex', seed: { uiState: { summaryOpen: true, prefs: { ...SYSTEM_THEME.prefs } } } });

test('a commit, a merge commit, another branch, hidden whitespace and tests, and a reload that keeps the scope', async ({
  page,
  harness,
}) => {
  const repo = path.join(harness.dir, 'home', 'work', 'scopes');
  const write = (file: string, text: string) => fs.writeFileSync(path.join(repo, file), text);
  const commit = (file: string, text: string, message: string) => {
    write(file, text);
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', message);
  };
  fs.mkdirSync(repo, { recursive: true });
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.name', 'e2e');
  git(repo, 'config', 'user.email', 'e2e@example.com');
  commit('a.ts', 'const a = 1;\n', 'Initial');
  commit('space.ts', 'const s = 1;\n', 'Add spacing file');
  git(repo, 'branch', 'earlier', 'main');
  git(repo, 'switch', '-q', '-c', 'side');
  commit('side.ts', 'export const side = true;\n', 'Side work');
  git(repo, 'switch', '-q', '-c', 'feature', 'main');
  commit('a.ts', 'const a = 2;\n', 'Raise a\n\nThe old value was too small.');
  git(repo, 'merge', '-q', '--no-ff', '-m', 'Merge side', 'side');
  write('a.test.ts', 'test("a", () => {});\n');
  write('space.ts', 'const  s  =  1;\n');

  await harness.app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as any;
  }, repo);
  await page.getByRole('complementary').getByRole('button', { name: 'Add new project' }).click();
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('look at these changes');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('main').getByText('fake-codex: look at these changes', { exact: true })).toBeVisible();
  await page
    .locator('.summary-panel')
    .getByRole('button', { name: /Branch changes/ })
    .click();

  const pane = page.locator('.changes-pane');
  const scope = pane.locator('.cp-scope');
  const file = (name: string) => pane.locator(`.cp-file[data-path="${name}"]`);
  const choose = async (item: string) => {
    await scope.click();
    await page.getByRole('menuitemcheckbox', { name: item, exact: true }).click();
  };
  await expect(file('side.ts')).toBeVisible();

  // one commit, found by its subject, with its message
  await choose('Commits');
  await page.getByRole('combobox', { name: 'Search commits by message or id' }).fill('raise');
  await expect(page.getByRole('option')).toHaveCount(1);
  await page.getByRole('option', { name: /Raise a/ }).click();
  await expect(scope).toContainText('Commit ');
  await expect(pane.locator('.cp-commit-message')).toContainText('The old value was too small.');
  await expect(pane.locator('.cp-file')).toHaveCount(1);
  await expect(file('a.ts')).toBeVisible();

  // the merge commit, against its first parent
  await choose('Commits');
  await expect(page.getByRole('option', { name: /Side work/ })).toBeVisible();
  await shootBoth(page, harness.app, 'changes-scopes-commits');
  await page.getByRole('option', { name: /Merge side/ }).click();
  await expect(pane.locator('.cp-commit-message')).toContainText('Merge commit: changes against its first parent');
  await expect(pane.locator('.cp-file')).toHaveCount(1);
  await expect(file('side.ts')).toBeVisible();
  await shootBoth(page, harness.app, 'changes-scopes-merge');

  // another branch: what this one changed since it left it
  await choose('Compare with…');
  await page.getByRole('combobox', { name: 'Search branches' }).fill('earl');
  await expect(page.getByRole('option')).toHaveCount(1);
  await shootBoth(page, harness.app, 'changes-scopes-branches');
  await page.getByRole('option', { name: 'earlier' }).click();
  await expect(scope).toContainText('vs earlier');
  await expect(file('space.ts')).toBeVisible();
  await expect(file('a.test.ts')).toBeVisible();

  // the two toggles
  const toggle = async (name: string) => {
    await pane.getByRole('button', { name: 'Changes options', exact: true }).click();
    await page.getByRole('menuitemcheckbox', { name, exact: true }).click();
  };
  await toggle('Hide test files');
  await expect(file('a.test.ts')).toHaveCount(0);
  await expect(pane.locator('.cp-hidden-tests')).toContainText('1 test file hidden');
  await toggle('Hide whitespace changes');
  // its only edit is whitespace: nothing is left of it to read
  await expect(file('space.ts').locator('.cp-file-note')).toContainText('whitespace only');
  await expect(file('space.ts').locator('.diff-comment-add')).toHaveCount(0);
  await shootBoth(page, harness.app, 'changes-scopes-hidden');
  await pane.locator('.cp-hidden-tests').getByRole('button', { name: 'Show' }).click();
  await expect(file('a.test.ts')).toBeVisible();

  // the scope and the toggles are still there after a reload
  await page.reload();
  await page.getByRole('complementary').getByText('Fake chat title', { exact: true }).first().click();
  await expect(page.getByRole('main').getByText('fake-codex: look at these changes', { exact: true })).toBeVisible();
  // the menu's "Open review tab", which asks for no scope of its own
  await harness.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('app:command', 'open-changes'));
  await expect(scope).toContainText('vs earlier');
  await expect(pane.locator('.cp-hidden-tests')).toContainText('1 test file hidden');
});
