// "Copy file" from the file tree, for the specs that run it on Linux and Windows (copy-file.spec.ts) and on a Mac (copy-file-mac.spec.ts), each with
// the format its own file manager reads: where the system has a program that reads the clipboard, that program says which file is on it.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { expect, sendAppCommand, test, type Harness } from './app';
import { addSweepProject, chat } from './panelSweep';
import { shootBoth } from './shoot';

// the menu names the file manager of the system it runs on
const REVEAL = process.platform === 'darwin' ? 'Reveal in Finder' : process.platform === 'win32' ? 'Show in Explorer' : 'Show in folder';

// a name that a shell, a script and a URL would each read as something else
const NAME = "notes d'été $1.txt";

/** The file or folder another program finds on the clipboard; null where the runner has none that reads one. */
function onClipboard(): string | null {
  const run = (cmd: string, ...args: string[]) => execFileSync(cmd, args, { encoding: 'utf8' }).trim().replace(/\/$/, '');
  if (process.platform === 'darwin') return run('osascript', '-e', 'POSIX path of (the clipboard as «class furl»)');
  if (process.platform === 'win32')
    return run(
      'powershell.exe',
      '-NoProfile',
      '-Command',
      '[Console]::OutputEncoding = [Text.Encoding]::UTF8; (Get-Clipboard -Format FileDropList).FullName',
    );
  return null;
}

export async function copyFileJourney(page: Page, harness: Harness) {
  const { repo } = await addSweepProject(harness);
  fs.writeFileSync(path.join(repo, NAME), 'hello\n');
  await chat(page);
  await sendAppCommand(harness, 'toggle-files');
  const row = (name: string) => page.locator('.files-tree .file-node').filter({ hasText: name });
  const pick = async (name: string, item: string) => {
    await row(name).click({ button: 'right' });
    await page.getByRole('menuitem', { name: item, exact: true }).click();
  };
  const isThere = async (where: string) => {
    const real = fs.realpathSync.native(where);
    if (onClipboard() !== null) await expect.poll(() => fs.realpathSync.native(onClipboard()!)).toBe(real);
  };

  await test.step('the file itself is copied: another program finds it, and the message box attaches it', async () => {
    await row(NAME).click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: 'Copy file contents', exact: true })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: REVEAL, exact: true })).toBeVisible();
    await shootBoth(page, harness.app, 'file-tree-menu');
    await page.getByRole('menuitem', { name: 'Copy file', exact: true }).click();
    await expect(page.getByText('Copied file', { exact: true })).toBeVisible();
    await isThere(path.join(repo, NAME));
    const composer = page.getByRole('textbox', { name: 'Message', exact: true });
    await composer.focus();
    await page.keyboard.press('ControlOrMeta+V');
    const chip = page.locator('.composer .attachment');
    await expect(chip).toHaveCount(1);
    await expect(chip).toContainText('notes d');
    await expect(composer).toHaveText('');
  });

  await test.step('a folder is copied whole, and a file that is gone is said', async () => {
    await pick('src', 'Copy folder');
    await expect(page.getByText('Copied folder', { exact: true })).toBeVisible();
    await isThere(path.join(repo, 'src'));
    fs.rmSync(path.join(repo, NAME));
    await pick(NAME, 'Copy file');
    await expect(page.getByText(`Couldn't copy ${NAME}: the file is gone`)).toBeVisible();
    await isThere(path.join(repo, 'src'));
  });
}
