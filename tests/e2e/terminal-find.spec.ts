// Find in the terminal in the real app: ⌘F over the focused shell's scrollback (xterm's own wrapping and wide letters),
// next and previous, match case, output arriving, Escape back to the shell, and ⌘F in the chat still finding in the chat.
import fs from 'node:fs';
import path from 'node:path';
import { test, expect, sendAppCommand } from './fixtures/app';
import { shootBoth, SYSTEM_THEME } from './fixtures/shoot';

const FIND = process.platform === 'darwin' ? 'Meta+f' : 'Control+Shift+F';

test.describe('Find in the terminal', () => {
  test.use({ harnesses: 'claude', seed: { uiState: SYSTEM_THEME } });
  test.skip(process.platform === 'win32', 'the lines are printed with a POSIX shell');

  test('finds in the scrollback, keeps its place under new output and gives the shell back', async ({ page, harness }) => {
    // An empty HOME would make zsh start its first-run setup menu instead of a prompt.
    for (const f of ['.zshrc', '.bashrc', '.bash_profile']) fs.writeFileSync(path.join(harness.dir, 'home', f), '');
    const composer = page.getByRole('textbox', { name: 'Message', exact: true });
    await composer.fill('Say something');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.locator('.assistant-message').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);

    await sendAppCommand(harness, 'open-terminal');
    const panel = page.locator('.bottom-panel');
    const view = panel.locator('.term-view');
    await view.click();
    const rows = panel.locator('.xterm-rows > div');
    const run = async (command: string) => {
      await page.keyboard.type(command);
      await page.keyboard.press('Enter');
    };
    const field = panel.getByRole('textbox', { name: 'Find in terminal', exact: true });
    const count = panel.locator('.term-find .chat-find-count');
    const open = async () => {
      await page.keyboard.press(FIND);
      await expect(field).toBeFocused();
    };

    await run("seq 1 40 | sed 's/^/row /'");
    await expect(rows.filter({ hasText: /^row 40\s*$/ })).toHaveCount(1);
    // printed while the bar is open (the typed command itself holds no match)
    await run('(sleep 8; echo "ro""w 19 late") &');
    await open();
    await field.fill('row 1');
    await expect(count).toHaveText(/^\d+ of 11$/);
    const at = async () => Number((await count.textContent())!.split(' ')[0]);
    const first = await at();
    await field.press('Enter');
    await expect(count).toHaveText(`${(first % 11) + 1} of 11`);
    await field.press('Shift+Enter');
    await expect(count).toHaveText(`${first} of 11`);
    await shootBoth(page, harness.app, 'terminal-find');
    // the late line raises the total; the match stays the same one
    await expect(count).toHaveText(`${first} of 12`, { timeout: 20_000 });
    await field.press('Escape');
    await expect(field).toHaveCount(0);

    // Escape gave the shell its keys back
    await run('clear; for w in Mk mk MK; do echo "q${w}q"; done');
    await expect(rows.filter({ hasText: /^qMKq\s*$/ })).toHaveCount(1);
    await open();
    await field.fill('qmkq');
    await expect(count).toHaveText(/^\d of 3$/);
    await panel.getByRole('button', { name: 'Match case', exact: true }).click();
    await expect(count).toHaveText('1 of 1');
    await field.fill('QMKQ');
    await expect(count).toHaveText('No results');
    await panel.getByRole('button', { name: 'Match case', exact: true }).click();
    await field.press('Escape');

    // a word that starts three columns before the pane's edge, and wide letters
    await run('printf "%$((COLUMNS-3))s%s%s\\n" "" wrap ped-word');
    await run("printf '中%s字\\n' 文查找");
    await expect(rows.filter({ hasText: '中文查找字' })).toHaveCount(1);
    await open();
    await field.fill('wrapped-word');
    await expect(count).toHaveText('1 of 1');
    await shootBoth(page, harness.app, 'terminal-find-wrapped');
    await field.fill('文查找字');
    await expect(count).toHaveText('1 of 1');
    await field.press('Escape');

    // a full scrollback: how long a typed term takes to be counted
    await run("seq 1 6000 | sed 's/^/n /'");
    await expect(rows.filter({ hasText: /^n 6000\s*$/ })).toHaveCount(1);
    await open();
    const before = Date.now();
    await field.fill('n 5999');
    await expect(count).toHaveText('1 of 1');
    console.log(`[terminal-find] counted in a full scrollback in ${Date.now() - before} ms`);
    await field.press('Escape');

    // ⌘F with the chat focused is still the chat's
    await composer.click();
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+f' : 'Control+f');
    await expect(page.getByRole('textbox', { name: 'Find in chat', exact: true })).toBeFocused();
    await expect(field).toHaveCount(0);
  });
});
