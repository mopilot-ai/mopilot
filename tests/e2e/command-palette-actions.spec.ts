// The command palette acts: '>' lists only actions with their keys, the open chat's actions run the menus' handlers, the last searches show with nothing typed, a chat link shows its chat (an unknown one says so), and Regenerate title names the chat again, on the fake Codex.
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { SYSTEM_THEME, shootBoth } from './fixtures/shoot';

test.use({ harnesses: 'codex', seed: { uiState: { prefs: SYSTEM_THEME.prefs } } });

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const palette = (page: Page) => page.locator('.palette');
const field = (page: Page) => page.locator('.palette-input');
const sidebar = (page: Page) => page.getByRole('complementary');
/** Opens the palette with the sidebar's button: ⌘K is the app menu's key, which a test's key press never reaches. */
async function openPalette(page: Page) {
  await sidebar(page).getByRole('button', { name: 'Search', exact: true }).click();
  await expect(palette(page)).toBeVisible();
}
const row = (page: Page, title: string) =>
  page.locator('.palette-item', { has: page.locator('.palette-title', { hasText: new RegExp(`^${title}$`) }) });

async function send(page: Page, text: string) {
  await composer(page).fill(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('main').getByText(`fake-codex: ${text}`, { exact: true })).toBeVisible();
}

test('actions after >, the open chat pinned and its link copied from the palette, recent searches, a chat link and Regenerate title', async ({
  page,
  harness,
}) => {
  await send(page, 'tidy the release notes');
  await openPalette(page);

  // '>' lists only actions: the chat's own, the app's with their keys, themes and settings pages; no chats
  await field(page).fill('>');
  await expect(row(page, 'Pin chat')).toBeVisible();
  await expect(row(page, 'Toggle sidebar').locator('.palette-right')).toBeVisible();
  await expect(row(page, 'Theme: Dark')).toBeVisible();
  await expect(page.locator('.palette-section', { hasText: 'Chats' })).toHaveCount(0);
  await shootBoth(page, harness.app, 'palette-actions', { animations: 'disabled' });

  // the row runs the handler the shortcut runs: the chat is pinned, and the row now offers Unpin
  await field(page).fill('> pin');
  await row(page, 'Pin chat').click();
  await expect(palette(page)).toHaveCount(0);
  await openPalette(page);
  await field(page).fill('>unpin');
  await expect(row(page, 'Unpin chat')).toBeVisible();
  await page.keyboard.press('Escape');

  // a search that led to a chat is remembered and listed, removable, with nothing typed
  await openPalette(page);
  await field(page).fill('release');
  // the chat is found by its words, and listed under the title its agent has given it by now
  await row(page, '(tidy the release notes|Fake chat title)').first().click();
  await openPalette(page);
  // a press on a heading leaves the keyboard in the field, where the arrows, Enter and Escape are heard
  await page.locator('.palette-section', { hasText: 'Recent searches' }).click();
  await expect(field(page)).toBeFocused();
  await expect(row(page, 'release')).toBeVisible();
  await shootBoth(page, harness.app, 'palette-recent-searches', { animations: 'disabled' });
  await page.getByRole('button', { name: 'Remove search release' }).click({ force: true });
  await expect(page.locator('.palette-section', { hasText: 'Recent searches' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  // Copy chat link from the palette puts a mopilot://chat link on the clipboard; opened by the app (from a new chat), it shows the chat
  await openPalette(page);
  await field(page).fill('>copy chat link');
  await row(page, 'Copy chat link').click();
  await expect(page.getByText('Copied chat link')).toBeVisible();
  const link = await harness.app.evaluate(({ clipboard }) => clipboard.readText());
  expect(link).toMatch(/^mopilot:\/\/chat\/[^/]+$/);
  const open = (url: string) =>
    harness.app.evaluate(({ app }, u) => void app.emit('open-url', { preventDefault: () => undefined }, u), url);
  await sidebar(page).getByRole('button', { name: 'New chat' }).first().click();
  await expect(composer(page)).toBeVisible();
  await open(link);
  await expect(page.getByRole('main').getByText('fake-codex: tidy the release notes', { exact: true })).toBeVisible();
  // an unknown id says so and opens nothing
  await open('mopilot://chat/no-such-chat');
  await expect(page.getByText('No chat matches that link')).toBeVisible();

  // Rename chat and Regenerate chat title: a name typed by hand is replaced by the one the chat's own agent writes
  const title = page.locator('.tb-title-text');
  await openPalette(page);
  await field(page).fill('>rename');
  await row(page, 'Rename chat').click();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type('My own name');
  await page.keyboard.press('Enter');
  await expect(title).toHaveText('My own name');
  await openPalette(page);
  await field(page).fill('>regenerate');
  await row(page, 'Regenerate chat title').click();
  await expect(title).toHaveText('Fake chat title');
  await expect(page.getByText(/Couldn't regenerate the title/)).toHaveCount(0);
  await shootBoth(page, harness.app, 'palette-after-actions', { animations: 'disabled' });
});
