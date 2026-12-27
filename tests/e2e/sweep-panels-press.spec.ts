// Bug bash: controls no earlier sweep pressed, each followed by its result. A step that fails logs FAIL and the next runs.
// e2e-runner: nightly
import fs from 'node:fs';
import path from 'node:path';
import { test, expect, sendAppCommand } from './fixtures/app';
import { openedExternal } from './fixtures/externalUrls';
import { addSweepProject, chat } from './fixtures/panelSweep';
import type { Page } from '@playwright/test';

test.use({ harnesses: 'claude' });

function stepper(page: Page) {
  const failed: string[] = [];
  const step = async (name: string, run: () => Promise<void>) => {
    console.log(`STEP ${name}`);
    await run().catch(async (e: Error) => {
      console.log(`FAIL ${name}: ${e.message.split('\n').slice(0, 6).join(' / ')}`);
      failed.push(name);
      // Escape only while a menu is up: with none it would close the side pane
      await expect
        .poll(async () => {
          const up = await page.locator('.menu').count();
          if (up) await page.keyboard.press('Escape');
          return up;
        })
        .toBe(0);
    });
  };
  return { step, failed };
}

const dragBy = async (page: Page, handle: ReturnType<Page['locator']>, dx: number, dy: number) => {
  const box = (await handle.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 8 });
  await page.mouse.up();
};

test('sweep: terminal panes, the panel and pane edges, split tools', async ({ page, harness }) => {
  test.setTimeout(240_000);
  const { step, failed } = stepper(page);
  const { repo } = await addSweepProject(harness, false);
  page.setDefaultTimeout(12_000);
  page.on('dialog', (d) => void d.accept());
  await chat(page);
  await sendAppCommand(harness, 'open-terminal');
  const panel = page.locator('.bottom-panel');
  await panel.locator('.xterm').first().click();
  const run = async (line: string) => {
    await page.keyboard.type(line);
    await page.keyboard.press('Enter');
  };
  const height = async () => (await panel.boundingBox())!.height;
  const rows = panel.locator('.xterm:visible .xterm-rows');

  await step('drag the panel’s top edge', async () => {
    const before = await height();
    await dragBy(page, panel.locator('.bottom-resize'), 0, -90);
    await expect.poll(height).toBeGreaterThan(before + 40);
  });
  await step('clear terminal', async () => {
    await panel.locator('.xterm:visible').first().click();
    await run('echo wipe-me-$((40+2))');
    await expect(rows.first()).toContainText('wipe-me-42');
    await sendAppCommand(harness, 'shortcut', 'clear-terminal');
    await expect(rows.first()).not.toContainText('wipe-me-42');
  });
  await step('a printed GitHub link opens on a modified click', async () => {
    await run('clear; echo https://github.com/octo/demo/pull/7');
    const line = rows.first().locator('> div', { hasText: /^https:\/\/github\.com\/octo\/demo\/pull\/7/ });
    const box = (await line.boundingBox())!;
    await page.mouse.move(box.x + 40, box.y + box.height / 2);
    const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';
    await page.keyboard.down(modifier);
    await page.mouse.click(box.x + 40, box.y + box.height / 2);
    await page.keyboard.up(modifier);
    const address = page.getByRole('textbox', { name: 'Browser address', exact: true });
    await expect
      .poll(async () => {
        const left = (await openedExternal(harness)).join(' ');
        return `${left} ${(await address.count()) ? await address.inputValue() : ''}`;
      })
      .toContain('pull/7');
    if (await page.locator('.side-pane').isVisible()) await page.getByRole('button', { name: 'Hide tabs' }).click();
  });
  await step('split, focus the other pane, move it, resize, close one', async () => {
    await panel.locator('.xterm:visible').first().click();
    await sendAppCommand(harness, 'shortcut', 'split-terminal-right');
    await expect(panel.locator('.xterm:visible')).toHaveCount(2);
    const focusedPane = () =>
      panel.evaluate((el) => [...el.querySelectorAll('.xterm')].findIndex((x) => x.contains(document.activeElement)));
    await expect.poll(focusedPane).toBeGreaterThanOrEqual(0);
    const first = await focusedPane();
    await sendAppCommand(harness, 'shortcut', 'next-terminal-pane');
    await expect.poll(focusedPane).not.toBe(first);
    await sendAppCommand(harness, 'shortcut', 'prev-terminal-pane');
    await expect.poll(focusedPane).toBe(first);
    const lefts = () => panel.locator('.xterm:visible').evaluateAll((x) => x.map((e) => Math.round(e.getBoundingClientRect().x)));
    const at = async () => (await lefts())[await focusedPane()];
    const before = await at();
    await sendAppCommand(
      harness,
      'shortcut',
      before > Math.min(...(await lefts())) ? 'move-terminal-pane-left' : 'move-terminal-pane-right',
    );
    await expect.poll(at).not.toBe(before);
    const width = async () => (await panel.locator('.xterm:visible').first().boundingBox())!.width;
    const wide = await width();
    await dragBy(page, panel.getByRole('separator', { name: 'Resize terminal panes' }), 80, 0);
    await expect.poll(width).not.toBe(wide);
    await sendAppCommand(harness, 'shortcut', 'close-terminal-pane');
    await expect(panel.locator('.xterm:visible')).toHaveCount(1);
  });
  await panel.getByTitle('Hide panel').click();

  const pane = page.locator('.side-pane');
  const width = async () => (await pane.boundingBox())!.width;
  await step('drag the side pane’s edge, double-click restores the width', async () => {
    await sendAppCommand(harness, 'toggle-changes');
    await expect(pane).toBeVisible();
    await page.waitForTimeout(600);
    const before = await width();
    await dragBy(page, pane.locator('.pane-resize'), 100, 0);
    await expect.poll(width).toBeLessThan(before - 40);
    await pane.locator('.pane-resize').dblclick();
    await expect.poll(async () => Math.abs((await width()) - before)).toBeLessThan(4);
  });
  await step('split tools: columns, rows, one pane, remove', async () => {
    await sendAppCommand(harness, 'toggle-files');
    const tabs = page.locator('.tb-tabs .tb-tab:not(.chat-tab)');
    await expect(tabs).toHaveCount(2);
    const named = (name: string) => tabs.filter({ hasText: name }).first();
    const split = async () => {
      // the menu offers it on a tool that is not already in view: bring Changes to the front, then add Files
      await named('Changes').click();
      await named('Files').click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Show beside current tool', exact: true }).click();
    };
    await split();
    const columns = page.getByRole('button', { name: 'Arrange tools in columns' });
    const inRows = page.getByRole('button', { name: 'Arrange tools in rows' });
    await inRows.click();
    await expect(inRows).toHaveAttribute('aria-pressed', 'true');
    await columns.click();
    await expect(columns).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'Return to one tool pane' }).click();
    await expect(columns).toHaveCount(0);
    await split();
    await page
      .getByRole('button', { name: /^Remove .* from split$/ })
      .first()
      .click();
    await expect(columns).toHaveCount(0);
    await expect(tabs).toHaveCount(2);
  });
  fs.writeFileSync(path.join(repo, 'done'), 'done');
  expect.soft(failed, 'failed steps, each logged with FAIL').toEqual([]);
});
