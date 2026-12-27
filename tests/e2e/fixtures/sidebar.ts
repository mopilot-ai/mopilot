// The primary standalone New chat row, distinct from Recents and project actions, and the header menu's pages and activity view.
import { expect, type Locator, type Page } from '@playwright/test';

// a row with role button, not a <button>: it holds the Quick chat button
export const STANDALONE_NEW_CHAT_SELECTOR = '.sidebar-scroll > .sidebar-section > [role="button"][aria-label="New chat"]';
export const standaloneNewChat = (page: Page) => page.getByRole('complementary').locator(STANDALONE_NEW_CHAT_SELECTOR);

/**
 * Goes from one chat to another with `press` (its row, Back) and waits until that one is drawn. Its row is marked at once and the chat follows
 * (src/lib/shownThread.ts); until then the last chat stays on screen, inert, and what is typed in its message field is lost.
 */
export async function goToChat(page: Page, press: Locator) {
  await press.click();
  await expect(page.locator('[data-split-target="primary"][inert]')).toHaveCount(0);
}

/** Sidebar organization commands live in the row's More options menu, as in Claude Desktop. */
export async function chooseSidebarChatAction(page: Page, row: Locator, label: string, options?: Parameters<Locator['click']>[0]) {
  await row.getByRole('button', { name: 'More options', exact: true }).click(options);
  await page.getByRole('menuitem', { name: label, exact: true }).click(options);
}

export const archiveSidebarChat = (page: Page, row: Locator, options?: Parameters<Locator['click']>[0]) =>
  chooseSidebarChatAction(page, row, 'Archive', options);

/** Opens the sidebar header's MoPilot menu: New chat, Open folder, All projects, Code Review, Activity view (with its count), Archived chats, Settings. */
export async function openSidebarMenu(page: Page) {
  await page.getByRole('complementary').locator('.sidebar-title').click();
  return page.locator('.menu');
}

/** Picks one of the header menu's items by its name (the count beside Activity view is not part of it). */
export async function pickSidebarMenuItem(page: Page, name: string) {
  const menu = await openSidebarMenu(page);
  await menu.locator('.menu-title', { hasText: new RegExp('^' + name + '$') }).click();
}

export const toggleActivityView = (page: Page) => pickSidebarMenuItem(page, 'Activity view');

/** The count of chats that need the person, as the header menu's Activity view item shows it; closes the menu after. */
export async function expectActivityCount(page: Page, count: number) {
  const menu = await openSidebarMenu(page);
  const mark = menu.locator('.activity-count');
  if (count) await expect(mark).toHaveText(String(count));
  else await expect(mark).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
}
