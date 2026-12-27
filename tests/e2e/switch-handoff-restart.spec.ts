// A switched chat's hand-over opens after a restart, is forked, and opens in the fork too, also after another restart:
// the text stays in main and every copy of the chat keeps it.
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { shootBoth } from './fixtures/shoot';
import { openHarnessList } from './fixtures/harnessPicker';

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });

test.use({ harnesses: 'both' });

/** Opens the divider of the chat on screen and reads what was handed over. */
async function readHandoff(page: Page) {
  const divider = page.locator('.switch-divider');
  await divider.getByRole('button', { name: 'Details', exact: true }).click();
  await divider.getByRole('button', { name: 'View handoff', exact: true }).click();
  await expect(divider.locator('.switch-handoff')).toContainText('<sage-handoff from="Codex"');
  return divider.locator('.switch-handoff').innerText();
}

/** The chat on screen, opened again after a restart from its sidebar row. */
async function openAgain(harness: { relaunch(): Promise<void>; page: Page }, chatId: string) {
  await harness.relaunch();
  const page = harness.page;
  await page
    .locator(`[data-sidebar-chat=${JSON.stringify(chatId)}]`)
    .first()
    .click();
  await expect(page.locator('.thread-view').first()).toHaveAttribute('data-thread-id', chatId);
  return page;
}

const openChat = async (page: Page) => (await page.locator('.thread-view').first().getAttribute('data-thread-id'))!;

test("a switched chat's hand-over opens after a restart, and in its fork", async ({ harness }) => {
  let page = harness.page;
  await composer(page).fill('first task');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('main').getByText('fake-codex: first task', { exact: true })).toBeVisible();
  await openHarnessList(page);
  await page.locator('.hp-harnesses .hp-row', { hasText: 'Claude Code' }).click();
  await page.locator('.hp-models .menu-item', { hasText: 'Fake Sonnet' }).click();
  await composer(page).fill('second task');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.locator('.switch-divider')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);
  const chat = await openChat(page);

  page = await openAgain(harness, chat);
  const handed = await readHandoff(page);
  await shootBoth(page, harness.app, 'switch-handoff-after-restart');

  // a mark sends the window the chat's record again, without the text
  await page.evaluate((id) => window.native.chats.patchMeta(id, { unread: true }), chat);
  await page.getByRole('button', { name: 'Chat actions' }).click();
  await page.locator('.menu-item', { hasText: /^Fork$/ }).click();
  await page.locator('.menu-item', { hasText: 'Fork into new chat' }).click();
  await expect(page.getByText('Forked into a new chat')).toBeVisible();
  await expect.poll(() => openChat(page)).not.toBe(chat);
  const fork = await openChat(page);
  expect(await readHandoff(page)).toBe(handed);

  page = await openAgain(harness, fork);
  expect(await readHandoff(page)).toBe(handed);
  await shootBoth(page, harness.app, 'switch-handoff-in-fork');
});
