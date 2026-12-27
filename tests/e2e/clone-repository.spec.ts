// "Clone a repository" in the real app: from the empty sidebar and from the project menu, with the machine's own git; the address
// github.com/acme/… is answered from a folder, so nothing leaves this machine.
// e2e-covers: electron/platform/gitClone.cjs electron/app/ipc/gitClone.cjs src/components/dialogs/CloneDialog.tsx shared/cloneSource.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Page } from '@playwright/test';
import { expect, test, type Harness } from './fixtures/app';
import { shootBoth, SYSTEM_THEME } from './fixtures/shoot';

/** What stands at github.com/acme: `widget`, with one file. Both ways to write an address lead here, so no way it tries goes out. */
function publish(home: string) {
  const origin = path.join(home, 'origin');
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], { stdio: 'pipe' });
  const seed = path.join(home, 'seed');
  fs.mkdirSync(seed, { recursive: true });
  git('init', '-q', seed);
  fs.writeFileSync(path.join(seed, 'README.md'), '# widget\n');
  git('-C', seed, 'add', '-A');
  git('-C', seed, 'commit', '-qm', 'first');
  git('clone', '-q', '--bare', seed, path.join(origin, 'widget'));
  fs.rmSync(seed, { recursive: true, force: true });
  fs.mkdirSync(path.join(home, 'code'));
  fs.writeFileSync(
    path.join(home, '.gitconfig'),
    `[url "${pathToFileURL(origin).href}/"]\n\tinsteadOf = https://github.com/acme/\n\tinsteadOf = git@github.com:acme/\n`,
  );
}

test.use({ harnesses: 'claude', seed: { uiState: SYSTEM_THEME, files: (dirs) => publish(dirs.home) } });

const sidebar = (page: Page) => page.getByRole('complementary');
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Clone a repository' });
const address = (page: Page) => dialog(page).getByRole('textbox', { name: 'Repository' });
const cloneButton = (page: Page) => dialog(page).getByRole('button', { name: 'Clone', exact: true });
const goesTo = (page: Page) => dialog(page).locator('.host-picker-path');
const home = (h: Harness) => path.join(h.dir, 'home');

test('a repository is cloned from its address, becomes a project, and the next chat works in it', async ({ page, harness }) => {
  const code = path.join(home(harness), 'code');
  await harness.app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as any;
  }, code);

  await sidebar(page).getByRole('button', { name: 'Clone a repository' }).click();
  await expect(address(page)).toBeFocused();
  await expect(cloneButton(page)).toBeDisabled();
  await address(page).fill('widget');
  await expect(dialog(page).getByRole('alert')).toHaveText('Paste a repository’s https or ssh address.');
  // any page of the repository will do
  await address(page).fill('https://github.com/acme/widget/pull/3');
  await expect(dialog(page).getByRole('alert')).toHaveCount(0);
  await expect(goesTo(page)).toContainText('widget');
  await dialog(page).getByRole('button', { name: 'Change folder' }).click();
  await expect(goesTo(page)).toContainText(/code[\\/]widget/);
  await shootBoth(page, harness.app, 'clone-ready');

  await cloneButton(page).click();
  await expect(dialog(page)).toHaveCount(0, { timeout: 45_000 });
  expect(fs.readFileSync(path.join(code, 'widget', 'README.md'), 'utf8')).toMatch(/^# widget\r?\n$/);
  // whole, and nothing left beside it
  expect(fs.readdirSync(code)).toEqual(['widget']);
  await expect(sidebar(page).locator('.project-row', { hasText: 'widget' })).toBeVisible();

  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('hello clone');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('main').getByText('fake-claude: hello clone', { exact: true })).toBeVisible();
  const ranIn = harness.claudeLog().flatMap((e) => (e.kind === 'argv' && e.argv.some((a) => a.startsWith('--session-id=')) ? [e.cwd] : []));
  expect(ranIn).toEqual([path.join(code, 'widget')]);
});

test('a repository that is not there is said, and one that is here already is opened, not cloned twice', async ({ page, harness }) => {
  await sidebar(page).getByRole('button', { name: 'Clone a repository' }).click();
  await address(page).fill('acme/missing');
  await address(page).press('Enter');
  await expect(dialog(page).getByRole('alert')).toHaveText('No such repository, or this Mac can’t sign in to it.', { timeout: 45_000 });
  await shootBoth(page, harness.app, 'clone-refused');
  expect(fs.readdirSync(home(harness)).filter((name) => name.includes('missing'))).toEqual([]);
  await address(page).fill('acme/widget');
  await address(page).press('Enter');
  await expect(dialog(page)).toHaveCount(0, { timeout: 45_000 });
  const mine = path.join(home(harness), 'widget', 'mine.txt');
  fs.writeFileSync(mine, 'mine');

  // the same repository again, from the project menu: the checkout that is there is the answer
  await page.locator('.home-project').click();
  await page.locator('.project-menu').getByText('Clone a repository…').click();
  await address(page).fill('git@github.com:acme/widget.git');
  await address(page).press('Enter');
  await expect(dialog(page)).toHaveCount(0, { timeout: 45_000 });
  expect(fs.readFileSync(mine, 'utf8')).toBe('mine');
  await expect(sidebar(page).locator('.project-row', { hasText: 'widget' })).toHaveCount(1);
  // another folder of that name is left alone
  fs.mkdirSync(path.join(home(harness), 'notes'));
  await page.locator('.home-project').click();
  await page.locator('.project-menu').getByText('Clone a repository…').click();
  await address(page).fill('acme/notes');
  await address(page).press('Enter');
  await expect(dialog(page).getByRole('alert')).toHaveText('Another “notes” is already in that folder.');
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
});
