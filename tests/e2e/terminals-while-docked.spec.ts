// A chat that takes the screen docks the window as a small panel with the chat alone (electron/capabilities/hostDock.cjs). What runs
// in the terminals beside it goes on meanwhile, an action that has ended is not run again, and both panels come back at their size.
// e2e-covers: src/components/panels/SidePaneSlot.tsx src/components/panels/TerminalPanel.tsx src/lib/docked.ts
import fs from 'node:fs';
import path from 'node:path';
import { test, expect, sendAppCommand } from './fixtures/app';
import { pickScope } from './fixtures/approvalScope';
import { remoteFlags } from './fixtures/flags';
import { addSweepProject, chat } from './fixtures/panelSweep';
import { sizeRealWindow } from './fixtures/window';

const call = (name: string, args: object) => `CUCALL mcp__mopilot_computer__${name} ${JSON.stringify(args)}`;
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

test.use({ harnesses: 'claude', computerHelper: true, seed: { files: remoteFlags({ 'native.codex.enabled': false }) } });

test('a chat takes the screen and gives it back: a command in the terminal kept running, a finished action ran once', async ({
  page,
  harness,
}) => {
  test.setTimeout(150_000);
  await sizeRealWindow(page, harness, 1500, 900);
  const { repo } = await addSweepProject(harness, false);
  fs.mkdirSync(path.join(repo, '.codex', 'environments'), { recursive: true });
  fs.writeFileSync(
    path.join(repo, '.codex', 'environments', 'environment.toml'),
    'version = 1\nname = "demo"\n[[actions]]\nname = "Greet"\ncommand = "echo ran >> greeted; echo greeted-$((40+2))"\n',
  );
  const read = (file: string) => (fs.existsSync(path.join(repo, file)) ? fs.readFileSync(path.join(repo, file), 'utf8').trim() : '');
  await chat(page, 'first chat');

  // a command that goes on in the bottom terminal, and an action that has ended in the side pane
  await sendAppCommand(harness, 'open-terminal');
  const bottom = page.locator('.bottom-panel');
  await bottom.locator('.xterm').first().click();
  // it notes every size it is given, as a program that draws the whole terminal would
  await page.keyboard.type('bash -c \'stty size > sizes; trap "stty size >> sizes" WINCH; echo $$ > shell; while :; do sleep 0.2; done\'');
  await page.keyboard.press('Enter');
  await expect.poll(() => Number(read('shell'))).toBeGreaterThan(0);
  const shell = Number(read('shell'));
  await page.getByRole('button', { name: 'Chat actions' }).click();
  await page.getByRole('menuitem', { name: 'Actions', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Greet', exact: true }).click();
  const side = page.locator('.side-pane');
  await expect(side.locator('.xterm-rows')).toContainText('greeted-42', { timeout: 30_000 });
  await expect(side.locator('.xterm-rows')).toContainText('process exited with code 0');
  const sizes = async () => [Math.round((await side.boundingBox())!.width), Math.round((await bottom.boundingBox())!.height)];
  // the pane has sprung open
  await expect.poll(async () => (await sizes())[0]).toBeGreaterThan(300);
  await page.waitForTimeout(600);
  const before = await sizes();
  const columns = () =>
    read('sizes')
      .split('\n')
      .map((size) => Number(size.split(' ')[1]));
  const wide = columns().at(-1)!;
  const noted = columns().length;

  // the chat takes the screen: its first click docks the window
  const helper = harness.helper!;
  const area = await harness.app.evaluate(({ screen }) => screen.getPrimaryDisplay().workArea);
  Object.assign(helper.size, { width: area.x + area.width, height: area.y + area.height });
  await page
    .getByRole('textbox', { name: 'Message', exact: true })
    .fill(
      [
        call('request_access', { apps: ['Notes'], reason: 'Look at a note', screenControl: true }),
        call('screenshot', {}),
        call('left_click', { coordinate: [area.x + 100, area.y + 200] }),
        'CUSTEPS SLOW',
      ].join('\n'),
    );
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const card = page.locator('.sage-approval');
  await expect(card).toHaveAttribute('data-kind', 'computerAccessSet');
  await pickScope(card, /^Allow in this chat/);
  await expect.poll(() => helper.log.filter((m) => m.method === 'input.click').length, { timeout: 30_000 }).toBe(1);
  await expect(page.locator('html')).toHaveClass(/\bdocked\b/);
  await expect(side).toBeHidden();
  await expect(bottom).toBeHidden();
  expect(alive(shell), 'the command goes on while the panel is hidden').toBe(true);
  // the title bar has no button for what is not shown, and the terminal's key does not end what runs in it
  await expect(page.locator('.titlebar').getByRole('button', { name: 'Chat actions' })).toBeVisible();
  for (const name of ['Toggle sidebar', 'Terminal', 'Summary', 'Show tabs'])
    await expect(page.locator('.titlebar').getByRole('button', { name, exact: true })).toHaveCount(0);
  await sendAppCommand(harness, 'toggle-bottom-panel');
  await page.waitForTimeout(300);
  expect(alive(shell), 'nor after the terminal key').toBe(true);

  // and gives it back
  await page.locator('button.send-btn.stop').click();
  await expect(page.locator('html')).not.toHaveClass(/\bdocked\b/, { timeout: 30_000 });
  await expect(side.locator('.xterm-rows')).toContainText('greeted-42');
  await expect(bottom).toBeVisible();
  expect(alive(shell), 'the shell is the one of before').toBe(true);
  await expect(bottom).not.toContainText('restored after restart');
  await expect.poll(sizes).toEqual(before);
  // (the sidebar slides back in, so its terminal may be wider for a moment, never narrower. The same width may end one column
  // apart: xterm rounds a column's width by how many it had before)
  await expect.poll(() => Math.abs(columns().at(-1)! - wide)).toBeLessThanOrEqual(1);
  expect(Math.min(wide, ...columns().slice(noted)), 'never resized for the small window').toBeGreaterThanOrEqual(wide - 1);
  expect(read('greeted'), 'the action was not run again').toBe('ran');

  // (ended here, so closing the app has no running command to ask about)
  await bottom.locator('.xterm').first().click();
  await page.keyboard.press('Control+c');
});
