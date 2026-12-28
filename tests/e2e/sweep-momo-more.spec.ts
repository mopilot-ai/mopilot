// Bug bash 2026-12-26: the remaining cheap controls: a routine's other fields, hiding Quick Chat, a bot's agent and its Home Chat.
// e2e-runner: nightly
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { pressMenu } from './fixtures/menu';
import { goToMomoSettings, momoChatSession, openMomo, settingsGroup } from './fixtures/momo';
import { pressHides } from './fixtures/pressAway';

const PROPOSE = { name: 'Files check', prompt: 'Tell me if anything in my Files folder changed.', time: '09:00', sources: ['files'] };

test.use({ harnesses: 'claude', env: { MOPILOT_MOMO_DEV: '1', MOPILOT_FLAGS: 'momo.routineCards=0,molly=1' } });

test('a routine keeps a new prompt, time and source', async ({ page }) => {
  test.setTimeout(240_000);
  await openMomo(page);
  const { chat, send } = await momoChatSession(page);
  await expect(chat.getByText(/fake-claude: /).first()).toBeVisible({ timeout: 30_000 });
  await send(`CUCALL momo_routine_propose ${JSON.stringify(PROPOSE)}`);
  await expect(chat.getByText(/Proposed the routine/).first()).toBeVisible({ timeout: 30_000 });
  await goToMomoSettings(page, 'Routines');
  const card = settingsGroup(page, 'Routines').locator('> div > *').filter({ hasText: 'Files check' }).first();
  await card.getByRole('button', { name: 'Approve' }).click();
  await card.getByRole('button', { name: 'Edit' }).click();
  const form = page.getByRole('form', { name: 'Edit Files check' });
  await form.locator('textarea').fill('Report new files only.');
  await form.locator('input[type="time"]').fill('17:45');
  const source = form.locator('input[type="checkbox"]').last();
  const was = await source.isChecked();
  await source.click();
  await expect(source).toBeChecked({ checked: !was });
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toHaveCount(0);
  await card.getByRole('button', { name: 'Edit' }).click();
  await expect(form.locator('textarea')).toHaveValue('Report new files only.');
  await expect(form.locator('input[type="time"]')).toHaveValue('17:45');
  await expect(source).toBeChecked({ checked: !was });
});

test('Hide Quick Chat hides its window', async ({ page, harness }) => {
  await page.evaluate(() => (window as any).native.win.mini());
  await expect.poll(() => harness.app.windows().some((w) => w.url().endsWith('#mini'))).toBe(true);
  const mini: Page = harness.app.windows().find((w) => w.url().endsWith('#mini'))!;
  const shown = () =>
    harness.app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().some((w) => w.webContents.getURL().endsWith('#mini') && w.isVisible()),
    );
  await expect.poll(shown).toBe(true);
  await pressHides(mini.getByRole('button', { name: 'Hide Quick Chat' }));
  await expect.poll(shown).toBe(false);
});

test.describe('with both agents', () => {
  test.use({ harnesses: 'both' });

  test('a bot takes another agent and opens its Home Chat, which the menu’s Find in Chat searches', async ({ page, harness }) => {
    test.setTimeout(120_000);
    const bot = () => page.evaluate(async () => (await (window as any).native.molly.state()).bots[0]);
    await page.getByRole('complementary').getByRole('button', { name: 'Bots', exact: true }).click();
    await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
    const was = (await bot()).harness;
    await page.getByRole('button', { name: 'Agent', exact: true }).click();
    await page.getByRole('menuitemcheckbox', { name: was === 'claude' ? /Codex/ : /Claude/ }).click();
    await expect.poll(async () => (await bot()).harness).not.toBe(was);
    await page.getByRole('button', { name: 'Chats', exact: true }).first().click();
    await page.getByRole('button', { name: /^Say hello to / }).click();
    await expect.poll(async () => (await bot()).chats.some((c: any) => c.role === 'home'), { timeout: 30_000 }).toBe(true);
    // the page shows the chat without being its own page
    await expect(page.locator('.thread-view[data-thread-id]')).toBeVisible();
    expect(await pressMenu(harness, 'Find in Chat')).toBe(true);
    await expect(page.getByRole('textbox', { name: 'Find in chat' })).toBeVisible();
  });
});
