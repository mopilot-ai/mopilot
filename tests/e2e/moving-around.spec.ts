// Moving around: Control-Tab switches chats in visit order, the mouse's back button and Previous prompt move, and the turn rail finds a prompt.
// e2e-covers: src/lib/recentSwitcher.ts src/components/RecentChatSwitcher.tsx src/session/movingAround.ts src/components/thread/TurnSearch.tsx src/components/thread/useMessageSteps.ts
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { shootBoth, SYSTEM_THEME } from './fixtures/shoot';
import { standaloneNewChat, archiveSidebarChat } from './fixtures/sidebar';

// the catalog's ⌘ is Control off a Mac
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const main = (page: Page) => page.getByRole('main');
const reply = (page: Page, text: string) => main(page).getByText(`fake-codex: ${text}`);
const rows = (page: Page) => page.getByRole('listbox', { name: 'Recent chats' }).getByRole('option');

async function send(page: Page, text: string) {
  await composer(page).fill(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(reply(page, text).first()).toBeVisible();
}

test.use({ harnesses: 'codex', seed: { uiState: SYSTEM_THEME } });

test('moving-around: recent chats, mouse back, previous prompt and the rail search', async ({ page, harness }) => {
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  await send(page, 'alpha question');
  await standaloneNewChat(page).click();
  await send(page, 'beta question');
  await standaloneNewChat(page).click();
  await send(page, 'gamma question');

  // a quick press flips to the chat before, and back again
  await composer(page).click();
  await page.keyboard.press('Control+Tab');
  await expect(reply(page, 'beta question')).toBeVisible();
  await page.keyboard.press('Control+Tab');
  await expect(reply(page, 'gamma question')).toBeVisible();

  // held, the list shows the open chat first; a second Tab picks the third
  await page.keyboard.down('Control');
  await page.keyboard.press('Tab');
  // three chats of their own folders, none of them a project; the fake Codex names them alike
  await expect(rows(page)).toHaveText(['Fake chat title', 'Fake chat title', 'Fake chat title']);
  await expect(rows(page).nth(1)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Tab');
  await expect(rows(page).nth(2)).toHaveAttribute('aria-selected', 'true');
  await shootBoth(page, harness.app, 'recent-switcher');
  await page.keyboard.up('Control');
  await expect(rows(page)).toHaveCount(0);
  await expect(reply(page, 'alpha question')).toBeVisible();

  // Shift goes backwards: from the open chat straight to the end of the list
  await page.keyboard.down('Control');
  await page.keyboard.press('Shift+Tab');
  await expect(rows(page).nth(2)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Escape');
  await page.keyboard.up('Control');

  // Escape closes it and nothing moves
  await page.keyboard.down('Control');
  await page.keyboard.press('Tab');
  await expect(rows(page)).toHaveCount(3);
  await page.keyboard.press('Escape');
  await expect(rows(page)).toHaveCount(0);
  await page.keyboard.up('Control');
  await expect(reply(page, 'alpha question')).toBeVisible();

  // an archived chat is gone from the list
  // the sidebar lists newest first
  const listed = page.getByRole('complementary').locator('.side-row', { hasText: 'Fake chat title' });
  await expect(listed).toHaveCount(3);
  await listed.nth(1).hover();
  await archiveSidebarChat(page, listed.nth(1));
  await expect(listed).toHaveCount(2);
  await composer(page).click();
  await page.keyboard.down('Control');
  await page.keyboard.press('Tab');
  await expect(rows(page)).toHaveCount(2);
  await page.keyboard.press('Escape');
  await page.keyboard.up('Control');

  // the mouse's back button: from alpha to the chat shown before it
  const cdp = await page.context().newCDPSession(page);
  const box = (await main(page).boundingBox())!;
  const at = { x: box.x + box.width / 2, y: box.y + 80 };
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...at, button: 'back', buttons: 8, clickCount: 1 });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at, button: 'back', buttons: 0, clickCount: 1 });
  await expect(reply(page, 'gamma question')).toBeVisible();

  // a chat long enough to scroll
  const long = (name: string) => `${name} prompt ${'with many words to fill the page '.repeat(30)}`.trim();
  for (const name of ['first', 'second', 'third', 'fourth']) await send(page, long(name));
  const prompt = (name: string) => main(page).locator('.user-message', { hasText: `${name} prompt` });
  await composer(page).fill('kept draft');
  await composer(page).press('ArrowLeft');
  await composer(page).press('ArrowLeft');
  // how many prompts one screen holds depends on the window: step back until the chat's opening prompt shows
  const opening = main(page).locator('.user-message', { hasText: 'gamma question' });
  await expect(prompt('fourth')).toBeInViewport();
  await expect(async () => {
    await composer(page).press(`${mod}+Alt+ArrowUp`);
    await expect(opening).toBeInViewport({ timeout: 1500 });
  }).toPass();
  await composer(page).press(`${mod}+Alt+ArrowDown`);
  await expect(opening).not.toBeInViewport();
  await expect(prompt('first')).toBeInViewport();
  await page.keyboard.type('X');
  await expect(composer(page)).toHaveText('kept draXft');

  // the rail's search
  await page.getByRole('button', { name: 'Search prompts' }).click();
  const search = page.getByRole('textbox', { name: 'Search prompts' });
  const found = page.locator('.turn-search-row');
  await search.fill('second prompt');
  await expect(found).toHaveCount(1);
  await expect(found.locator('mark')).toHaveText('second prompt');
  // a long prompt is cut to the list's width, never stretches it across the window
  expect((await page.locator('.turn-search').boundingBox())!.width).toBeLessThanOrEqual(320);
  await shootBoth(page, harness.app, 'rail-search');
  await search.fill('nothing like it');
  await expect(page.getByText('No matches', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(search).toHaveValue('');
  await search.fill('first prompt');
  await found.first().click();
  await expect(prompt('first')).toBeInViewport();
  await page.getByRole('button', { name: 'Search prompts' }).click();
  await page.keyboard.press('Escape');
  await expect(search).toHaveCount(0);
});
