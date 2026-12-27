// Fixed thread controls pressed for real: Enter on two side-by-side plan cards, and a wrap-up answer whose send fails.
// e2e-runner: nightly
// e2e-covers: src/components/thread/view/TurnCards.tsx src/components/thread/approvalLogic.ts src/components/thread/TurnBox.tsx src/store/send.ts
import type { Page } from '@playwright/test';
import { test, expect, type Harness } from './fixtures/app';
import { spy, sent } from './fixtures/standIpc';
import { sizeViewport } from './fixtures/window';

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const transcript = (page: Page) => page.getByRole('main');

async function send(page: Page, text: string) {
  await composer(page).fill(text);
  await expect(composer(page)).toHaveText(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
}

test.describe('two plan cards side by side', () => {
  const planMode = {
    id: 'mode',
    name: 'Session Mode',
    category: 'mode',
    type: 'select',
    currentValue: 'plan',
    options: ['build', 'plan'].map((value) => ({ value, name: value })),
  };
  test.use({
    harnesses: 'none',
    acp: { opencode: { configOptions: [planMode] } },
    seed: { uiState: { summaryOpen: false, prefs: { defaultHarness: 'acp:opencode' } } },
  });

  test('Enter approves only the focused pane’s plan, then the other pane’s once it has focus', async ({ page, harness }) => {
    test.setTimeout(120_000);
    await sizeViewport(page, harness, 1600, 900);
    const primary = page.locator('[data-split-target="primary"]');
    const secondary = page.getByRole('region', { name: 'Secondary pane', exact: true });
    const approveIn = (pane: typeof primary) => pane.getByRole('button', { name: /^Approve plan/ });
    const row = (id: string) => page.getByRole('complementary').locator(`[data-sidebar-chat="${id}"]`);
    const planChat = async (text: string) => {
      await send(page, text);
      await expect(approveIn(primary)).toBeVisible();
      return (await primary.locator('.thread-view').getAttribute('data-thread-id'))!;
    };
    const first = await planChat('Plan the migration');
    await page.getByRole('button', { name: 'New chat' }).first().click();
    await expect(page.locator('.thread-view')).toHaveCount(0);
    const second = await planChat('Plan the rollback');
    expect(second).not.toBe(first);

    // the first chat's card mounts first, so its key listener is the one that would wrongly answer
    await row(first).click();
    await expect(primary.locator('.thread-view')).toHaveAttribute('data-thread-id', first);
    await row(second).click({ modifiers: ['Alt'] });
    await expect(secondary.locator('.thread-view')).toHaveAttribute('data-thread-id', second);
    await expect(approveIn(primary)).toBeVisible();
    await expect(approveIn(secondary)).toBeVisible();
    await spy(harness, ['acp:setConfigOption', 'session:send']);
    const approved = async () => (await sent(harness, 'session:send')).map(([chat, item]) => [chat, (item as { text: string }).text]);

    // focus a pane, then leave the key aimed at no element: the case where only the pane's focus says whose key it is
    const focusPane = async (pane: typeof primary, other: typeof primary, message: string) => {
      await pane.locator('.thread-scroll').getByText(message, { exact: true }).click();
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await expect(pane.locator('.thread-view')).toHaveAttribute('data-pane-focused', 'true');
      await expect(other.locator('.thread-view')).toHaveAttribute('data-pane-focused', 'false');
      await expect.poll(() => page.evaluate(() => document.activeElement === document.body)).toBe(true);
    };

    await focusPane(secondary, primary, 'Plan the rollback');
    await page.keyboard.press('Enter');
    await expect(secondary.getByText('fake-acp: Go ahead', { exact: true })).toBeVisible();
    await expect(approveIn(secondary)).toHaveCount(0);
    await expect(approveIn(primary)).toBeVisible();
    await expect(primary.getByText('Go ahead', { exact: true })).toHaveCount(0);
    expect(await approved()).toEqual([[second, 'Go ahead']]);
    expect(await sent(harness, 'acp:setConfigOption')).toHaveLength(1);

    await focusPane(primary, secondary, 'Plan the migration');
    await page.keyboard.press('Enter');
    await expect(primary.getByText('fake-acp: Go ahead', { exact: true })).toBeVisible();
    await expect(approveIn(primary)).toHaveCount(0);
    expect(await approved()).toEqual([
      [second, 'Go ahead'],
      [first, 'Go ahead'],
    ]);
    expect(await sent(harness, 'acp:setConfigOption')).toHaveLength(2);
  });
});

/** The next message main is given fails; later ones reach the real handler. */
function failNextSend(harness: Harness) {
  return harness.app.evaluate(({ ipcMain }) => {
    const g = globalThis as any;
    g.__answers = [];
    const real = (ipcMain as any)._invokeHandlers.get('session:send');
    ipcMain.removeHandler('session:send');
    ipcMain.handle('session:send', async (e, chatId, item) => {
      g.__answers.push(item.text);
      if (g.__answers.length === 1) throw new Error('send refused by the spec');
      return real(e, chatId, item);
    });
  });
}

test('a wrap-up answer that did not go out is offered again, and goes once when pressed again', async ({ page, harness }) => {
  test.setTimeout(90_000);
  const box = page.getByRole('region', { name: 'Where this stands' });
  const wrap = { recap: 'The docs are ready.', ask: 'Publish them?', actions: [{ label: 'Publish' }, { label: 'Not now' }] };
  await composer(page).fill(`a question to click\nMCPCU wrap_up ${JSON.stringify(wrap)}`);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(box.getByRole('button')).toHaveText(['Publish', 'Not now']);
  // an answer sent while the turn still ran would only be queued
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);
  await expect(composer(page)).toHaveText('');
  await failNextSend(harness);
  const attempts = () => harness.app.evaluate(() => (globalThis as any).__answers as string[]);
  const delivered = () =>
    harness.codexLog().filter((e) => e.method === 'turn/start' && e.params.input?.some((i: any) => i.text === 'Not now')).length;

  await box.getByRole('button', { name: 'Not now' }).click();
  await expect(page.getByText(/Couldn't send: .*send refused by the spec/)).toBeVisible();
  await expect(box.locator('.wrap-up-sent')).toHaveCount(0);
  await expect(box.getByRole('button')).toHaveText(['Publish', 'Not now']);
  // the refused answer is offered in the box only, not copied into the composer as a second way to send it
  await expect(composer(page)).toHaveText('');
  await expect(transcript(page).getByText('fake-codex: Not now', { exact: true })).toHaveCount(0);
  expect(delivered()).toBe(0);

  await box.getByRole('button', { name: 'Not now' }).click();
  await expect(transcript(page).getByText('fake-codex: Not now', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);
  expect(await attempts()).toEqual(['Not now', 'Not now']);
  expect(delivered()).toBe(1);
});
