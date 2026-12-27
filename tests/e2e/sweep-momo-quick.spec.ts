// Bug bash 2026-12-26: Quick Chat's Send, Stop and New chat, and Ask MoMo's Send and Open MoMo, each with its result.
// e2e-runner: nightly
import type { Page } from '@playwright/test';
import { test, expect, type Harness } from './fixtures/app';
import { momoSetupDone } from './fixtures/momo';
import { pressHides } from './fixtures/pressAway';

async function quickChat(page: Page, harness: Harness) {
  await expect(page.getByRole('textbox', { name: 'Message', exact: true }).first()).toBeVisible();
  await page.evaluate(() => (window as any).native.win.mini());
  await expect.poll(() => harness.app.windows().some((w) => w.url().endsWith('#mini'))).toBe(true);
  return harness.app.windows().find((w) => w.url().endsWith('#mini'))!;
}

test.describe('Quick Chat', () => {
  test.use({ harnesses: 'codex' });

  test('Send sends, Stop stops the running turn and New chat empties the window', async ({ page, harness }) => {
    test.setTimeout(180_000);
    const mini = await quickChat(page, harness);
    const box = mini.getByRole('textbox', { name: 'Message', exact: true });
    const send = mini.getByRole('button', { name: 'Send', exact: true });
    await box.fill('SLOW count slowly');
    await send.click();
    const stop = mini.getByRole('button', { name: 'Stop', exact: true });
    await expect(stop).toBeVisible({ timeout: 60_000 });
    await stop.click();
    await expect(stop).toHaveCount(0, { timeout: 60_000 });
    await mini.getByRole('button', { name: 'New chat' }).click();
    await expect(mini.getByText('SLOW count slowly', { exact: true })).toHaveCount(0);
  });
});

test.describe('Ask MoMo', () => {
  test.use({ harnesses: 'claude', env: { MOPILOT_MOMO_DEV: '1' }, seed: momoSetupDone });

  test('Send to MoMo is answered, and both ways to open MoMo show it in the app', async ({ page, harness }) => {
    test.setTimeout(240_000);
    const mini = await quickChat(page, harness);
    await mini.getByRole('button', { name: 'Ask MoMo' }).click();
    const box = mini.getByRole('textbox', { name: 'Message MoMo' });
    await box.fill('what is on today');
    await mini.getByRole('button', { name: 'Send to MoMo' }).click();
    await expect(mini.getByText('fake-claude: what is on today').first()).toBeVisible({ timeout: 90_000 });
    const momo = page.getByRole('complementary', { name: 'MoMo' });
    await pressHides(mini.getByRole('button', { name: 'Open MoMo', exact: true }).last());
    await expect(momo).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Back to chats' }).click();
    await expect(momo).toHaveCount(0);
    // opening MoMo put Quick Chat away: bring it back for the link in the conversation's note
    await page.evaluate(() => (window as any).native.win.mini());
    await pressHides(mini.getByRole('button', { name: 'Open MoMo', exact: true }).first());
    await expect(momo).toBeVisible({ timeout: 30_000 });
  });
});
