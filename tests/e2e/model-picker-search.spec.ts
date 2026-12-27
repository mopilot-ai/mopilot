// The model picker's search in the real app against the fake Claude Code and Codex: a field focused when the harness list opens, a typo still finds the model, older ones folded, a star pins it to Favorites, a number key picks the first row, typing on the first view finds a model, and a pick of another agent in a started chat is the usual switch.
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { SYSTEM_THEME, shootBoth } from './fixtures/shoot';
import { openHarnessList } from './fixtures/harnessPicker';

test.use({ harnesses: 'both', seed: { uiState: SYSTEM_THEME }, env: { FAKE_CLAUDE_OLDER: '1' } });

const modelButton = (page: Page) => page.getByRole('button', { name: 'Select model' });
const field = (page: Page) => page.getByRole('combobox', { name: 'Search models' });
const rows = (page: Page) => page.locator('.mp-model [role="menuitemradio"] .menu-title');

async function openList(page: Page) {
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  await openHarnessList(page);
  await expect(field(page)).toBeFocused();
}

test('model-picker-search: type to find a model across agents, star it, and pick it by number', async ({ page, harness }) => {
  await openList(page);
  // the field is a combobox over the list: it names the row the arrows highlight
  await expect(field(page)).toHaveAttribute('aria-controls', /.+/);
  await shootBoth(page, harness.app, 'search-1-open');
  await field(page).fill('fake');
  await expect(rows(page).first()).toBeVisible();
  await expect(page.locator('.mp-model', { hasText: 'Claude Code' }).first()).toBeVisible();
  await expect(page.locator('.mp-model', { hasText: 'Codex' }).first()).toBeVisible();
  await shootBoth(page, harness.app, 'search-2-two-agents');
  // older models stay folded behind a row until asked for
  await field(page).fill('opus');
  await expect(rows(page)).toHaveText(['Fake Opus']);
  await shootBoth(page, harness.app, 'search-3-older-folded');
  await page.getByText('Show older models (1)').click();
  await expect(rows(page)).toHaveText(['Fake Opus', 'Fake Opus 4.1']);
  // an arrow and Return pick from the field
  await field(page).fill('zzzzzzzz');
  await expect(page.getByText('No models found')).toBeVisible();
  await shootBoth(page, harness.app, 'search-4-none');
  // a letter out of place still finds it; star two models, the older one among them
  await field(page).fill('modle two');
  await expect(rows(page).first()).toContainText('Fake Model Two');
  await page
    .getByRole('button', { name: /Add to favorites: Fake Model Two/ })
    .first()
    .click();
  await field(page).fill('opus 4');
  await page.getByRole('button', { name: /Add to favorites: Fake Opus 4.1/ }).click();
  await field(page).fill('');
  await expect(page.getByText('Favorites', { exact: true })).toBeVisible();
  // every favorite is listed with the field empty, the older one too, newest first
  await expect(rows(page)).toHaveText(['Fake Opus 4.1', 'Fake Model Two']);
  await expect(page.locator('.mp-num')).toHaveText([/1$/, /2$/]);
  await shootBoth(page, harness.app, 'search-5-favorites');
  // the first row is number 1 (Command on macOS, Control elsewhere)
  await page.keyboard.press('ControlOrMeta+2');
  await expect(modelButton(page)).toContainText('Fake Model Two');
});

test('model-picker-search: typing on the first view opens the list with the text, and Return picks the first match', async ({ page }) => {
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  await modelButton(page).click();
  // it takes the keys a frame after it shows (useFocusWhileOpen), which a person never notices
  await expect(page.locator('.effort-pop')).toBeFocused();
  await page.keyboard.press('s');
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveValue('s');
  await page.keyboard.type('onnet');
  await expect(rows(page)).toHaveText(['Fake Sonnet']);
  await page.keyboard.press('Enter');
  await expect(modelButton(page)).toContainText('Fake Sonnet');
});

test('model-picker-search: in a started chat a result of another agent is the usual move to it', async ({ page }) => {
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('hello codex');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('main').getByText(/fake-codex: hello codex/)).toBeVisible();
  await openHarnessList(page);
  await expect(field(page)).toBeFocused();
  await field(page).fill('sonnet');
  await page.locator('.mp-model', { hasText: 'Fake Sonnet' }).click();
  // the same pending move the harness list's own pick makes
  await expect(page.locator('.switch-chip')).toBeVisible();
});

test.describe('1024 x 682', () => {
  test('model-picker-search: the results fit a small window and scroll under the field', async ({ page, harness }) => {
    await harness.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1024, 682));
    await openList(page);
    await field(page).fill('fake');
    await expect(rows(page).first()).toBeVisible();
    const box = await page.locator('.hp-harnesses').boundingBox();
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThanOrEqual(682);
    await shootBoth(page, harness.app, 'search-6-small-window');
  });
});

test.describe('an agent signed out', () => {
  test.use({ harnesses: 'codex' });
  test('model-picker-search: it is one row with its sign-in', async ({ page, harness }) => {
    await openList(page);
    await field(page).fill('claude');
    const row = page.locator('[data-harness="claude"]');
    await expect(row).toContainText('Signed out');
    await expect(row.getByRole('menuitem', { name: /Sign in/ })).toBeVisible();
    await shootBoth(page, harness.app, 'search-7-signed-out');
  });
});
