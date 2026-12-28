// Bug bash: the terminal strip and panes are pressed by mouse and keys, and the shell processes are read.
// e2e-runner: nightly
import fs from 'node:fs';
import path from 'node:path';
import { test, expect, sendAppCommand } from './fixtures/app';
import { addSweepProject, auditSizes, chat, watchErrors } from './fixtures/panelSweep';

test.use({ harnesses: 'claude' });

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

test('sweep: terminal tabs, splits, find, links, exit, close, restore', async ({ page, harness }) => {
  test.setTimeout(240_000);
  const errors = watchErrors(page);
  const { repo } = await addSweepProject(harness, false);
  await chat(page);
  await sendAppCommand(harness, 'open-terminal');
  const panel = page.locator('.bottom-panel');
  await expect(panel).toBeVisible();
  const step = (s: string) => console.log(`STEP ${s}`);
  // elsewhere than on a Mac the shell keeps Ctrl+D and Ctrl+F, so the terminal's keys take Shift (shared/shortcuts.mjs)
  const mac = process.platform === 'darwin';
  const keys = mac
    ? { right: 'Meta+d', down: 'Meta+Shift+d', close: 'Meta+Shift+w', find: 'Meta+f' }
    : { right: 'Control+Shift+D', down: 'Alt+Shift+-', close: 'Control+Shift+W', find: 'Control+Shift+F' };
  const asked: string[] = [];
  page.on('dialog', (d) => {
    asked.push(d.message());
    void d.accept();
  });
  const run = async (line: string) => {
    await page.keyboard.type(line);
    await page.keyboard.press('Enter');
  };
  const pidOf = async (file: string) => {
    await run(`echo $$ > ${file}`);
    await expect
      .poll(() => (fs.existsSync(path.join(repo, file)) ? fs.readFileSync(path.join(repo, file), 'utf8').trim() : ''))
      .not.toBe('');
    return Number(fs.readFileSync(path.join(repo, file), 'utf8'));
  };
  await panel.locator('.xterm').first().click();
  const first = await pidOf('p1');

  step('new tab, switch by keys, close by keys');
  await panel.getByTitle('New terminal').click();
  await expect(panel.locator('[data-term-tab]')).toHaveCount(2);
  await panel.locator('.xterm:visible').first().click();
  const second = await pidOf('p2');
  expect(second).not.toBe(first);
  const tab = panel.locator('[data-term-tab]').first();
  await tab.focus();
  await page.keyboard.press('Enter');
  await expect(tab).toHaveAttribute('aria-pressed', 'true');
  // the terminal just shown takes the keyboard a frame later: a key pressed before that goes to it, not to the button
  await expect(panel.locator('.xterm:visible .xterm-helper-textarea')).toBeFocused();
  await panel
    .locator('[data-term-tab]')
    .nth(1)
    .getByRole('button', { name: /^Close/ })
    .press('Enter');
  await expect(panel.locator('[data-term-tab]')).toHaveCount(1);
  await expect.poll(() => alive(second)).toBe(false);
  await auditSizes(page, '.bottom-panel', 'terminal');

  step('close a tab running a job');
  await panel.getByTitle('New terminal').dblclick();
  console.log('TABS after double click on +:', await panel.locator('[data-term-tab]').count());
  await panel.locator('.xterm:visible').first().click();
  const busy = await pidOf('p3');
  await run('sleep 600');
  await page.waitForTimeout(500);
  await panel
    .locator('[data-term-tab][aria-pressed=true]')
    .getByRole('button', { name: /^Close/ })
    .click();
  await page.waitForTimeout(1000);
  // a running job is asked about (the dialog above agrees), and only then ended
  await expect.poll(() => asked).toContain('A command is still running in this terminal. Close it anyway?');
  await expect.poll(() => alive(busy)).toBe(false);
  console.log('AFTER close, front tab pressed count:', await panel.locator('[data-term-tab][aria-pressed=true]').count());

  step('split by keys, close pane');
  await panel.locator('.xterm:visible').first().click();
  await page.keyboard.press(keys.right);
  await page.waitForTimeout(800);
  await expect(panel.locator('.xterm:visible')).toHaveCount(2);
  console.log(
    'BUTTONS:',
    (await panel.locator('button:visible').evaluateAll((b) => b.map((x) => x.getAttribute('aria-label') || x.getAttribute('title')))).join(
      ', ',
    ),
  );
  await page.keyboard.press(keys.down);
  await page.waitForTimeout(800);
  await expect(panel.locator('.xterm:visible')).toHaveCount(3);
  await auditSizes(page, '.bottom-panel', 'terminal split');
  await page.keyboard.press(keys.close);
  await page.waitForTimeout(800);
  await expect(panel.locator('.xterm:visible')).toHaveCount(2);

  step('find');
  await panel.locator('.xterm:visible').first().click();
  await run('echo needle-needle');
  await page.keyboard.press(keys.find);
  const find = panel.getByRole('textbox', { name: 'Find in terminal', exact: true });
  await expect(find).toBeFocused();
  await find.fill('needle');
  await page.waitForTimeout(400);
  console.log('FIND bar:', (await panel.locator('[class*=find]').first().innerText()).replace(/\n/g, ' / '));
  await find.press('Enter');
  await find.press('Shift+Enter');
  await find.press('Escape');
  await expect(find).toHaveCount(0);

  step('a link printed');
  await run('clear; echo http://127.0.0.1:9/from-terminal');
  await page.waitForTimeout(800);

  step('exit');
  await panel.locator('.xterm:visible').first().click();
  await run('exit');
  await page.waitForTimeout(1500);
  console.log(
    'AFTER exit:',
    (await panel.innerText()).replace(/\n/g, ' / ').slice(0, 200),
    '| tabs',
    await panel.locator('[data-term-tab]').count(),
  );

  step('hiding the panel over a running job asks first');
  await panel.locator('.xterm:visible').first().click();
  const job = await pidOf('p4');
  await run('sleep 600');
  await page.waitForTimeout(500);
  const before = asked.length;
  await panel.getByTitle('Hide panel').click();
  await expect.poll(() => asked.length).toBe(before + 1);
  await expect(panel).toBeHidden();
  await expect.poll(() => alive(job)).toBe(false);
  await sendAppCommand(harness, 'open-terminal');
  await expect(panel).toBeVisible();

  step('hide and show brings the tabs back');
  await panel.getByTitle('Hide panel').click();
  await expect(panel).toBeHidden();
  await sendAppCommand(harness, 'open-terminal');
  await expect(panel).toBeVisible();
  // the tabs come back, each with a new shell (docs/terminal.md): the old ones ended with the hidden panel
  await expect(panel.locator('[data-term-tab]').first()).toBeVisible();
  await expect.poll(() => alive(first)).toBe(false);
  expect.soft(errors).toEqual([]);
});

test.describe('closing the window over a running command', () => {
  test.use({ seed: { uiState: { prefs: { confirmClose: 'shortcut' } } } });

  test('sweep: window close and quit ask, and Cancel keeps the window and the command', async ({ page, harness }) => {
    test.setTimeout(120_000);
    const { repo } = await addSweepProject(harness, false);
    await chat(page);
    await sendAppCommand(harness, 'open-terminal');
    const panel = page.locator('.bottom-panel');
    await panel.locator('.xterm').first().click();
    await page.keyboard.type('echo $$ > running; sleep 600');
    await page.keyboard.press('Enter');
    const file = path.join(repo, 'running');
    await expect.poll(() => (fs.existsSync(file) ? Number(fs.readFileSync(file, 'utf8')) : 0)).toBeGreaterThan(0);
    const shell = Number(fs.readFileSync(file, 'utf8'));
    await page.waitForTimeout(500);
    // the native question is answered Cancel, and kept to be read
    await harness.app.evaluate(({ dialog }) => {
      const asked: string[] = [];
      (globalThis as any).__asked = asked;
      dialog.showMessageBoxSync = ((...args: any[]) => (asked.push(args.at(-1).message), 1)) as typeof dialog.showMessageBoxSync;
    });
    const asked = () => harness.app.evaluate(() => (globalThis as any).__asked as string[]);
    await harness.app.evaluate(({ BrowserWindow }) => {
      for (const w of BrowserWindow.getAllWindows()) if (w.isVisible()) w.close();
    });
    await expect.poll(asked).toHaveLength(1);
    await harness.app.evaluate(({ app }) => app.quit());
    await expect.poll(asked).toHaveLength(2);
    expect((await asked())[0]).toBe('A command is still running in this terminal. Close it anyway?');
    await expect(panel).toBeVisible();
    expect(alive(shell)).toBe(true);
    await panel.locator('.xterm').first().click();
    await page.keyboard.press('Control+c');
  });
});
