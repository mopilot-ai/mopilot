// Moving a chat to another project, as the specs of it do it: two saved projects, the dialog, and its row in the palette.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { expect, type Harness } from './app';

export const sidebar = (page: Page) => page.getByRole('complementary');
export const group = (page: Page, name: string) => sidebar(page).locator('.project-group', { hasText: name });
export const dialog = (page: Page) => page.locator('.dialog');
export const project = (page: Page, name: string) => dialog(page).locator('[role="listbox"] .menu-item', { hasText: name });

/** A git project under HOME, added through the sidebar. */
export async function addProject(page: Page, h: Harness, name: string) {
  const repo = path.join(h.dir, 'home', 'work', name);
  fs.mkdirSync(repo, { recursive: true });
  fs.writeFileSync(path.join(repo, 'README.md'), `${name}\n`);
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('-c', 'user.name=e2e', '-c', 'user.email=e2e@example.com', 'commit', '-q', '-m', 'init');
  await h.app.evaluate(({ dialog: native }, folder) => {
    native.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as any;
  }, repo);
  await sidebar(page).getByRole('button', { name: 'Add new project' }).click();
  await expect(group(page, name)).toBeVisible();
}

export async function openFromPalette(page: Page) {
  await sidebar(page).getByRole('button', { name: 'Search', exact: true }).click();
  await page.keyboard.type('>Move to project');
  await page.keyboard.press('Enter');
}
