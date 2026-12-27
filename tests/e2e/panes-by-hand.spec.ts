// Tabs and panes by hand in the real app: a terminal pane with a counter running is dragged to the other side, to another
// tab and to a tab of its own without the counter stopping; then side pane tabs are pinned, reordered and kept over a reload.
import fs from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { test, expect, sendAppCommand } from './fixtures/app';
import { shootBoth, SYSTEM_THEME } from './fixtures/shoot';

const SPLIT = process.platform === 'darwin' ? 'Meta+d' : 'Control+Shift+D';

/** The highest number the counter in this pane has printed. */
const tick = async (pane: Locator) =>
  Math.max(0, ...[...(await pane.locator('.xterm-rows').innerText()).matchAll(/tick-(\d+)/g)].map((m) => Number(m[1])));
async function counting(pane: Locator) {
  const from = await tick(pane);
  await expect.poll(() => tick(pane), { timeout: 20_000 }).toBeGreaterThan(from);
}
/** Presses on `what` and carries it to a point, the button still held. */
async function carry(page: Page, what: Locator, to: { x: number; y: number }) {
  const from = (await what.boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
}
const at = async (what: Locator, fx: number, fy: number) => {
  const b = (await what.boundingBox())!;
  return { x: b.x + b.width * fx, y: b.y + b.height * fy };
};

test.describe('Tabs and panes by hand', () => {
  test.use({ harnesses: 'claude', seed: { uiState: SYSTEM_THEME } });
  test.skip(process.platform === 'win32', 'the counter is a POSIX shell loop');

  test('moves a running pane, then pins, reorders and keeps side pane tabs', async ({ page, harness }) => {
    test.setTimeout(180_000);
    for (const f of ['.zshrc', '.bashrc', '.bash_profile']) fs.writeFileSync(path.join(harness.dir, 'home', f), '');
    const composer = page.getByRole('textbox', { name: 'Message', exact: true });
    await composer.fill('Say something');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.locator('.assistant-message').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);
    const chat = (await page.locator('[data-sidebar-chat][aria-current="page"]').getAttribute('data-sidebar-chat'))!;

    await sendAppCommand(harness, 'open-terminal');
    const panel = page.locator('.bottom-panel');
    await panel.locator('.term-view').click();
    await page.keyboard.type('i=0; while :; do i=$((i+1)); echo tick-$i; sleep 1; done');
    await page.keyboard.press('Enter');
    const id = (await panel.locator('[data-pane]').getAttribute('data-pane'))!;
    const counter = panel.locator(`[data-pane="${id}"]`);
    await counting(counter);
    await page.keyboard.press(SPLIT);
    await expect(panel.locator('[data-pane]')).toHaveCount(2);
    const other = panel.locator(`[data-pane]:not([data-pane="${id}"])`);
    const order = () => panel.locator('[data-pane]').evaluateAll((all) => all.map((n) => n.getBoundingClientRect().x));
    const left = async () => (await counter.boundingBox())!.x < (await other.boundingBox())!.x;
    expect(await left()).toBe(true);
    const hint = page.locator('.term-drop-hint');

    // to the other side: the half it would take is shown first
    await counter.hover();
    await carry(page, counter.locator('.term-grip'), await at(other, 0.92, 0.5));
    await expect(hint).toBeVisible();
    await shootBoth(page, harness.app, 'panes-drag-preview');
    await page.mouse.up();
    await expect.poll(left).toBe(false);
    await counting(counter);
    // the same without a mouse: the action moves the pane in focus back
    await counter.locator('.xterm').click();
    await sendAppCommand(harness, 'shortcut', 'move-terminal-pane-left');
    await expect.poll(left).toBe(true);
    await counting(counter);

    // Escape in the middle of a drag changes nothing
    const before = await order();
    await counter.hover();
    await carry(page, counter.locator('.term-grip'), await at(other, 0.92, 0.5));
    await expect(hint).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(hint).toHaveCount(0);
    await page.mouse.up();
    expect(await order()).toEqual(before);

    // over another tab's name: it opens, and the pane is dropped under its shell
    await panel.getByRole('button', { name: 'New terminal' }).click();
    const tabs = panel.locator('.bottom-tab');
    await expect(tabs).toHaveCount(2);
    await tabs.first().click();
    await counter.hover();
    await carry(page, counter.locator('.term-grip'), await at(tabs.nth(1), 0.4, 0.5));
    await expect(tabs.nth(1)).toHaveAttribute('aria-pressed', 'true');
    const target = panel.locator('.term-pane:visible');
    const point = await at(target, 0.5, 0.9);
    await page.mouse.move(point.x, point.y, { steps: 8 });
    await expect(hint).toBeVisible();
    await page.mouse.up();
    await expect(panel.locator('.term-pane:visible')).toHaveCount(2);
    await expect(counter).toBeVisible();
    await counting(counter);

    // past the last tab: a tab of its own
    const plus = (await panel.getByRole('button', { name: 'New terminal' }).boundingBox())!;
    await counter.hover();
    await carry(page, counter.locator('.term-grip'), { x: plus.x + plus.width + 80, y: plus.y + plus.height / 2 });
    await expect(hint).toBeVisible();
    await page.mouse.up();
    await expect(tabs).toHaveCount(3);
    await expect(panel.locator('.term-pane:visible')).toHaveCount(1);
    await counting(counter);
    await shootBoth(page, harness.app, 'panes-own-tab');

    // the side pane's tabs
    await sendAppCommand(harness, 'open-changes');
    const strip = page.locator('.tb-tabs .tb-tab');
    const names = () => strip.evaluateAll((all) => all.map((n) => n.getAttribute('aria-label')));
    const named = (name: string) => page.locator(`.tb-tabs .tb-tab[aria-label="${name}"]`);
    await sendAppCommand(harness, 'toggle-files');
    await expect(named('Files')).toBeVisible();
    await named('Files').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Pin tab', exact: true }).click();
    await expect.poll(names).toEqual(['Files', 'Changes']);
    await expect(named('Files').locator('span')).toHaveCount(0);
    // a tab clicked takes the focus, so the close key is the tab's and a field elsewhere blurs
    await named('Changes').click();
    await expect(named('Changes')).toBeFocused();
    const plusTab = page.locator('.tb-tabs').getByRole('button', { name: 'New tab', exact: true });
    await plusTab.click();
    await expect.poll(names).toEqual(['Files', 'Changes', 'New tab']);
    // Close other tabs takes the new one and leaves the pinned one
    await named('Changes').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Close other tabs', exact: true }).click();
    await expect.poll(names).toEqual(['Files', 'Changes']);
    // a pinned tab asks before it closes
    page.once('dialog', (dialog) => void dialog.dismiss());
    await named('Files').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Close', exact: true }).click();
    await expect(named('Files')).toBeVisible();

    await plusTab.click();
    await expect.poll(names).toEqual(['Files', 'Changes', 'New tab']);
    await carry(page, named('New tab'), await at(named('Changes'), 0.2, 0.5));
    await expect(page.locator('.tb-tab-drop-line')).toBeVisible();
    await shootBoth(page, harness.app, 'panes-tab-order');
    await page.mouse.up();
    await expect.poll(names).toEqual(['Files', 'New tab', 'Changes']);

    await page.reload();
    await page.locator(`[data-sidebar-chat="${chat}"]`).first().click();
    await sendAppCommand(harness, 'open-changes');
    await expect.poll(names).toEqual(['Files', 'New tab', 'Changes']);
    await expect(named('Files')).toHaveClass(/pinned/);
    await shootBoth(page, harness.app, 'panes-pinned-after-reload');

    // split view: two tools side by side, and the strip pins and keeps its order as before
    await named('Changes').click();
    await named('Files').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Show beside current tool', exact: true }).click();
    await expect(page.locator('.tool-pane-grid > .pane-tab-body:not([hidden]):not(.pane-tab-back)')).toHaveCount(2);
    await named('New tab').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Pin tab', exact: true }).click();
    await expect.poll(names).toEqual(['Files', 'New tab', 'Changes']);
    await expect(named('New tab')).toHaveClass(/pinned/);
    await shootBoth(page, harness.app, 'panes-tabs-split-view');
  });
});
