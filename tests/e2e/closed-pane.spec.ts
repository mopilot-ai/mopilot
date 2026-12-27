// A closed right pane stops reading, and keeps what was done in it: opened again, Changes shows what changed on disk meanwhile with the filter and the folded file as they were, and the message box keeps the focus.
// e2e-covers: src/components/panels/SidePane.tsx src/components/panels/DiffPanel.tsx src/lib/paneClosed.ts
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test, expect, sendAppCommand } from './fixtures/app';
import { shootBoth, SYSTEM_THEME } from './fixtures/shoot';

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' });

test.use({ harnesses: 'codex', seed: { uiState: { prefs: { ...SYSTEM_THEME.prefs, defaultTerminal: 'right' } } } });

test('Changes beside a terminal, closed while a file changes on disk, opens as it was with the change', async ({ page, harness }) => {
  const repo = path.join(harness.dir, 'home', 'work', 'closed-pane');
  const write = (file: string, text: string) => fs.writeFileSync(path.join(repo, file), text);
  for (const f of ['.zshrc', '.bashrc', '.bash_profile']) fs.writeFileSync(path.join(harness.dir, 'home', f), '');
  fs.mkdirSync(repo, { recursive: true });
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.name', 'e2e');
  git(repo, 'config', 'user.email', 'e2e@example.com');
  write('alpha.ts', 'const a = 1;\n');
  write('beta.ts', 'const b = 1;\n');
  write('other.md', 'one\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'Initial');
  write('alpha.ts', 'const a = 2;\n');
  write('beta.ts', 'const b = 2;\n');
  write('other.md', 'two\n');

  await harness.app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as any;
  }, repo);
  await page.getByRole('complementary').getByRole('button', { name: 'Add new project' }).click();
  const composer = page.getByRole('textbox', { name: 'Message', exact: true });
  await composer.fill('look at these');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('main').getByText('fake-codex: look at these', { exact: true })).toBeVisible();

  await sendAppCommand(harness, 'open-terminal');
  await expect(page.locator('.pane-term .xterm-helper-textarea')).toBeAttached();
  await sendAppCommand(harness, 'open-changes');
  const pane = page.locator('.changes-pane');
  const file = (name: string) => pane.locator(`.cp-file[data-path="${name}"]`);
  await expect(file('alpha.ts')).toBeVisible();
  const filter = pane.getByPlaceholder('Filter files...');
  await filter.fill('.ts');
  await expect(file('other.md')).toHaveCount(0);
  const folded = file('beta.ts').getByRole('button', { name: 'beta.ts', exact: true });
  await folded.click();
  await expect(folded).toHaveAttribute('aria-expanded', 'false');
  await composer.click();

  // the pane's toggle, by command: it takes no focus
  await sendAppCommand(harness, 'shortcut', 'toggle-workspace');
  await expect(pane).toBeHidden();
  write('alpha.ts', 'const a = 3; // written while the pane was closed\n');
  await sendAppCommand(harness, 'shortcut', 'toggle-workspace');
  await expect(file('alpha.ts')).toContainText('written while the pane was closed');
  await expect(filter).toHaveValue('.ts');
  await expect(folded).toHaveAttribute('aria-expanded', 'false');
  await expect(composer).toBeFocused();
  await shootBoth(page, harness.app, 'closed-pane-reopened');
});
