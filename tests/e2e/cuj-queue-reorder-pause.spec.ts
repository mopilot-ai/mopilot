// CUJ queue-reorder-pause: three follow-ups wait behind a running turn; one is dragged to the front and one moved down,
// the queue is paused so the turn ends with nothing sent, and Resume sends them in the new order. Steer is offered
// where the agent takes a mid-turn message (Codex) and nowhere else (an ACP agent).
// e2e-covers: src/components/composer/queueControls.ts electron/harness/quirks/
import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from './fixtures/app';

for (const family of [
  { label: 'Codex', harnesses: 'codex', acp: {}, defaultHarness: 'codex', log: 'fake-codex.jsonl', steers: true },
  // an agent with no way into a running prompt; opencode has one (its `steering` quirk, `_session/steering`), so it would offer Steer
  { label: 'ACP', harnesses: 'none', acp: { kimi: {} }, defaultHarness: 'acp:kimi', log: 'fake-acp-kimi.jsonl', steers: false },
] as const) {
  test.describe(`queue reorder and pause on ${family.label}`, () => {
    test.skip(process.platform !== 'darwin' && !family.steers, 'ACP admission requires macOS');
    test.use({
      harnesses: family.harnesses,
      acp: family.acp,
      seed: { uiState: { prefs: { defaultHarness: family.defaultHarness, followUp: 'queue', sendWith: 'enter' } } },
    });
    test.afterEach(async ({ harness }) => {
      fs.writeFileSync(path.join(harness.dir, `${family.log}.release`), '');
    });

    test('drag, move, pause and resume the queued messages', async ({ page, harness }, info) => {
      const shot = (name: string) => page.screenshot({ path: info.outputPath(`${name}.png`), animations: 'disabled' });
      const input = page.getByRole('textbox', { name: 'Message', exact: true });
      const log = path.join(harness.dir, family.log);
      fs.writeFileSync(`${log}.hold-next`, '');
      await input.fill('Keep working');
      await input.press('Enter');
      await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
      await expect.poll(() => fs.existsSync(`${log}.hold-next`)).toBe(false);

      const rows = page.getByRole('list', { name: 'Queued messages' }).getByRole('listitem');
      for (const [index, text] of ['alpha', 'bravo', 'charlie'].entries()) {
        await input.fill(text);
        await input.press('Enter');
        await expect(rows).toHaveCount(index + 1);
      }
      const order = () => page.locator('.queue-row .queue-text').allTextContents();
      await expect(rows.getByRole('button', { name: 'Steer' })).toHaveCount(family.steers ? 3 : 0);

      // charlie is dragged above alpha, then alpha moves down from its menu
      await rows.nth(2).dragTo(rows.nth(0), { targetPosition: { x: 80, y: 4 } });
      await expect.poll(order).toEqual(['charlie', 'alpha', 'bravo']);
      await rows.nth(1).getByRole('button', { name: 'Queued message actions' }).click();
      await page.getByRole('menuitem', { name: 'Move down' }).click();
      await expect.poll(order).toEqual(['charlie', 'bravo', 'alpha']);
      await rows.nth(0).hover();
      await shot('1-reordered');

      // paused: the turn ends and nothing goes
      await rows.nth(0).getByRole('button', { name: 'Queued message actions' }).click();
      await page.getByRole('menuitem', { name: 'Pause queue' }).click();
      await expect(page.getByText('Queue paused')).toBeVisible();
      fs.writeFileSync(`${log}.release`, '');
      await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);
      await expect(rows).toHaveCount(3);
      await expect(rows.getByRole('button', { name: 'Send' })).toHaveCount(3);
      await shot('2-paused');

      await page.getByRole('button', { name: 'Resume', exact: true }).click();
      await expect(rows).toHaveCount(0);
      await expect(page.getByText('Queue paused')).toHaveCount(0);
      await expect
        .poll(async () => (await page.locator('.user-message').allTextContents()).map((t) => t.trim()).slice(-3))
        .toEqual(['charlie', 'bravo', 'alpha']);
      await shot('3-sent-in-order');
    });
  });
}
