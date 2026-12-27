// Bug bash 2026-12-26: every control of Settings › MoMo, Settings › Quick Chat and MoMo's Memory is pressed, and its result is read back from what was saved.
// e2e-runner: nightly
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { goToMomoSettings, goToMomoView, momoChatSession, openMomo, settingsGroup } from './fixtures/momo';
import { openSettingsSection, settingsEntry } from './fixtures/settings';

const PROPOSE = { name: 'Files check', prompt: 'Tell me if anything in my Files folder changed.', time: '09:00', sources: ['files'] };

const momoPrefs = (userData: string) => () => JSON.parse(fs.readFileSync(path.join(userData, 'ui-state.json'), 'utf8')).prefs?.momo;

test.use({ harnesses: 'claude', env: { MOPILOT_MOMO_DEV: '1', MOPILOT_FLAGS: 'momo.routineCards=0' } });

const toggleIn = (page: Page, title: string) =>
  page
    .locator('.settings-row')
    .filter({ has: page.getByText(title, { exact: true }) })
    .getByRole('switch');

test('Settings › MoMo › Brain: proactivity, quiet hours, toggles, name, style, pause, reset form and setup', async ({ page, harness }) => {
  test.setTimeout(240_000);
  const prefs = momoPrefs(harness.env.MOPILOT_USER_DATA!);
  await openMomo(page);
  await goToMomoSettings(page, 'Brain');

  for (const [label, value] of [
    ['Off', 'off'],
    ['Low', 'low'],
    ['High', 'high'],
    ['Default', 'default'],
  ] as const) {
    await page
      .getByRole('group', { name: 'Proactivity' })
      .or(page.getByRole('radiogroup', { name: 'Proactivity' }))
      .getByText(label, { exact: true })
      .click();
    await expect.poll(() => prefs()?.routines?.proactivity, { message: label }).toBe(value);
  }

  const quiet = toggleIn(page, 'Quiet hours');
  if ((await quiet.getAttribute('aria-checked')) === 'true') {
    await quiet.click();
    await expect.poll(() => prefs()?.routines?.quietHours).toBeNull();
    await expect(page.getByLabel('Quiet hours start')).toHaveCount(0);
  }
  await quiet.click();
  await expect.poll(() => prefs()?.routines?.quietHours?.start).toBeTruthy();
  const start = page.getByLabel('Quiet hours start');
  const end = page.getByLabel('Quiet hours end');
  await start.fill('21:15');
  await start.press('Enter');
  await expect.poll(() => prefs()?.routines?.quietHours?.start).toBe('21:15');
  // start and end at the same time is refused, and the field goes back
  const savedEnd = await end.inputValue();
  await end.fill('21:15');
  await end.press('Enter');
  await expect(page.getByText("Quiet hours can't start and end at the same time")).toBeVisible();
  await expect(end).toHaveValue(savedEnd);

  for (const [title, read] of [
    ['Morning brief', () => prefs()?.brief],
    ['Notify when MoMo needs an answer', () => prefs()?.notify?.needsAnswer],
    ['Name my routine in phone alerts', () => prefs()?.notify?.pushBody],
    ['Let my phone change the brain', () => prefs()?.remote?.brainChange],
  ] as const) {
    const t = toggleIn(page, title);
    const was = (await t.getAttribute('aria-checked')) === 'true';
    await t.click();
    await expect.poll(read, { message: title }).toBe(!was);
    await expect(t).toHaveAttribute('aria-checked', String(!was));
    await t.click();
    await expect.poll(read, { message: title }).toBe(was);
  }

  const name = page.getByRole('textbox', { name: 'Name', exact: true });
  await name.fill('A really long assistant name of 40 chars');
  await name.press('Enter');
  await expect.poll(() => prefs()?.persona?.name).toBe('A really long assistant name of 40 chars');
  await name.fill('   ');
  await name.press('Enter');
  await expect(name).toHaveValue('A really long assistant name of 40 chars');
  await name.fill('MoMo');
  await name.press('Enter');
  await expect.poll(() => prefs()?.persona?.name).toBe('MoMo');

  const styleGroup = page.locator('.settings-row').filter({ has: page.getByText('Style', { exact: true }) });
  await styleGroup.getByText('Warm', { exact: true }).click();
  await goToMomoViewFromSettings(page, 'Memory');
  await expect(page.getByRole('textbox', { name: "MoMo's persona", exact: true })).toHaveValue(/warm/i);

  await page.getByRole('complementary', { name: 'MoMo' }).getByRole('button', { name: 'Settings', exact: true }).click();
  const pauseRow = page.locator('.settings-row').filter({ has: page.getByText('Pause MoMo', { exact: true }) });
  await pauseRow.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect.poll(() => prefs()?.paused).toBe(true);
  await pauseRow.getByRole('button', { name: 'Resume', exact: true }).click();
  await expect.poll(() => prefs()?.paused).toBe(false);

  const reset = page.getByRole('button', { name: 'Reset…', exact: true });
  await reset.click();
  const confirm = page.getByRole('textbox', { name: 'Type MoMo to confirm' });
  await expect(confirm).toBeFocused();
  await expect(page.getByRole('button', { name: 'Reset', exact: true })).toBeDisabled();
  await confirm.press('Escape');
  await expect(confirm).toHaveCount(0);
  await reset.click();
  await page.locator('.momo-reset-form').getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(confirm).toHaveCount(0);

  await page.getByRole('button', { name: 'Open setup', exact: true }).click();
  await expect(page.getByRole('heading', { name: /^Meet /, level: 1 })).toBeVisible();
  await expect.poll(() => prefs()?.onboarding?.done).toBe(false);
});

/** MoMo's navigation is replaced by Settings' while a settings page is open: back to the MoMo row, then the view. */
async function goToMomoViewFromSettings(page: Page, view: 'Memory' | 'Chat') {
  await page.getByRole('button', { name: 'Back to app' }).click();
  // Settings was opened from MoMo, so leaving it may land there already
  const row = page.getByRole('complementary').locator('.momo-row');
  if (await row.isVisible()) await row.click();
  await goToMomoView(page, view);
}

test('Memory: add, search, edit, cancel and delete a fact, and save both documents', async ({ page }) => {
  test.setTimeout(180_000);
  await openMomo(page);
  await goToMomoView(page, 'Memory');

  const add = page.getByRole('textbox', { name: 'Add a fact' });
  await expect(page.getByRole('button', { name: 'Add', exact: true })).toBeDisabled();
  await add.fill('I drink green tea');
  await add.press('Enter');
  await expect(page.locator('[data-fact]').filter({ hasText: 'I drink green tea' })).toBeVisible();
  await expect(add).toHaveValue('');
  await add.fill(`A very long fact ${'with many words '.repeat(20)}`);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.locator('[data-fact]')).toHaveCount(2);

  await page.getByRole('searchbox', { name: 'Search facts' }).fill('green');
  await expect(page.locator('[data-fact]')).toHaveCount(1);
  await page.getByRole('searchbox', { name: 'Search facts' }).fill('zzzz');
  await expect(page.getByText('No matching facts')).toBeVisible();
  await page.getByRole('searchbox', { name: 'Search facts' }).fill('');

  const tea = page.locator('[data-fact]').filter({ hasText: 'green tea' });
  await tea.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('textbox', { name: 'Fact', exact: true }).fill('I drink black tea');
  await tea.or(page.locator('.momo-fact-edit')).first();
  await page.locator('.momo-fact-edit').getByRole('button', { name: 'Cancel' }).click();
  await expect(tea).toBeVisible();
  await tea.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Fact', exact: true })).toHaveValue('I drink green tea');
  await page.getByRole('textbox', { name: 'Fact', exact: true }).fill('I drink black tea');
  await page.locator('.momo-fact-edit').getByRole('button', { name: 'Save' }).click();
  const black = page.locator('[data-fact]').filter({ hasText: 'black tea' });
  await expect(black).toBeVisible();

  await black.getByRole('button', { name: 'Delete "I drink black tea"' }).click();
  await black.getByRole('button', { name: 'Cancel' }).click();
  await black.getByRole('button', { name: 'Delete "I drink black tea"' }).click();
  await black.getByRole('button', { name: 'Confirm deleting "I drink black tea"' }).click();
  await expect(black).toHaveCount(0);

  const about = page.getByRole('textbox', { name: 'About you', exact: true });
  await about.fill('My name is Sam.');
  await about.locator('xpath=following-sibling::div[1]').getByRole('button', { name: 'Save' }).click();
  await goToMomoView(page, 'Chat');
  await goToMomoView(page, 'Memory');
  await expect(page.getByRole('textbox', { name: 'About you', exact: true })).toHaveValue('My name is Sam.');
});

test('Routines: approve, pause, resume, edit its days, remove and decline', async ({ page }) => {
  test.setTimeout(240_000);
  await openMomo(page);
  const { chat, send } = await momoChatSession(page);
  await expect(chat.getByText(/fake-claude: /).first()).toBeVisible({ timeout: 30_000 });
  await send(`CUCALL momo_routine_propose ${JSON.stringify(PROPOSE)}`);
  await expect(chat.getByText(/Proposed the routine/).first()).toBeVisible({ timeout: 30_000 });
  await goToMomoSettings(page, 'Routines');
  const routines = settingsGroup(page, 'Routines');
  const card = (name: string) => routines.locator('> div > *').filter({ hasText: name }).first();
  await card('Files check').getByRole('button', { name: 'Approve' }).click();
  await expect(card('Files check').getByRole('button', { name: 'Pause' })).toBeVisible();
  await card('Files check').getByRole('button', { name: 'Pause' }).click();
  await expect(card('Files check').getByText('Paused', { exact: true })).toBeVisible();
  await card('Files check').getByRole('button', { name: 'Resume' }).click();
  await expect(card('Files check').getByText('Paused', { exact: true })).toHaveCount(0);

  const edit = card('Files check').getByRole('button', { name: 'Edit' });
  await edit.click();
  const form = page.getByRole('form', { name: 'Edit Files check' });
  const monday = form.getByRole('button', { name: 'Mon', exact: true });
  const tuesday = form.getByRole('button', { name: 'Tue', exact: true });
  await monday.click();
  await expect(monday).toHaveAttribute('aria-pressed', 'true');
  await page.mouse.move(0, 0);
  // a picked day has to look different from one that is not
  const look = (l: typeof monday) => l.evaluate((el) => `${getComputedStyle(el).backgroundColor} ${getComputedStyle(el).borderColor}`);
  // polled: the pill eases into its new color
  await expect.poll(async () => (await look(monday)) === (await look(tuesday))).toBe(false);
  await form.getByRole('textbox', { name: 'Name' }).fill('Files check on Monday');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toHaveCount(0);
  await expect(card('Files check on Monday')).toContainText('Mon');

  await card('Files check on Monday').getByRole('button', { name: 'Edit' }).click();
  await page.getByRole('form').getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('form')).toHaveCount(0);

  page.once('dialog', (d) => void d.dismiss());
  await card('Files check on Monday').getByRole('button', { name: 'Remove Files check on Monday' }).click();
  await expect(card('Files check on Monday')).toBeVisible();
  page.once('dialog', (d) => void d.accept());
  await card('Files check on Monday').getByRole('button', { name: 'Remove Files check on Monday' }).click();
  await expect(routines.getByText('Files check on Monday')).toHaveCount(0);

  // the starters wait for approval: Decline takes one away
  const declines = routines.getByRole('button', { name: 'Decline' });
  const before = await declines.count();
  expect(before).toBeGreaterThan(0);
  await declines.first().click();
  await expect(declines).toHaveCount(before - 1);
});

test('Settings › Quick Chat: Open and the shortcut switch', async ({ page, harness }) => {
  await page.getByRole('button', { name: 'Open profile menu' }).click();
  await settingsEntry(page).click();
  await openSettingsSection(page, 'mini');
  const row = page.locator('.settings-row').filter({ has: page.getByText('Quick Chat shortcut', { exact: true }) });
  await row.getByRole('button', { name: 'Open' }).click();
  await expect.poll(() => harness.app.windows().some((w) => w.url().endsWith('#mini'))).toBe(true);
  const sw = row.getByRole('switch');
  const registered = () => harness.app.evaluate(({ globalShortcut }) => globalShortcut.isRegistered('Alt+Space'));
  if ((await sw.getAttribute('aria-checked')) !== 'true') await sw.click();
  // on: registered, or the row says who has the keys
  await expect.poll(async () => (await registered()) || (await page.getByText(/in use|used by another app/).count()) > 0).toBe(true);
  if ((await sw.getAttribute('aria-checked')) === 'true') {
    await sw.click();
    await expect.poll(registered).toBe(false);
  }
});
