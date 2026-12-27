// Bug bash 2026-12-26: a bot's controls are pressed and each result is read back from main: settings, runs, pause, chats, groups and delete.
// e2e-runner: nightly
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';

test.use({ harnesses: 'both', env: { MOPILOT_FLAGS: 'molly=1' } });

const state = (page: Page) => page.evaluate(() => (window as any).native.molly.state());
const bot = async (page: Page, name: string) => (await state(page)).bots.find((b: any) => b.name === name);
const tab = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).first();
const side = (page: Page) => page.getByRole('complementary');

/** Picks the option of an open select that is not the one shown, and returns its text. */
async function pickOther(page: Page, label: string) {
  const select = page.getByRole('button', { name: label, exact: true });
  await select.click();
  const other = page.getByRole('menuitemcheckbox').filter({ hasNot: page.locator('[aria-checked="true"]') });
  const count = await other.count();
  for (let i = 0; i < count; i++) {
    const item = other.nth(i);
    if ((await item.getAttribute('aria-checked')) === 'true') continue;
    const text = (await item.innerText()).trim();
    await item.click();
    return text;
  }
  await page.keyboard.press('Escape');
  return null;
}

test('a bot: settings, background runs, pause, chats, a second bot, a group, and delete', async ({ page }) => {
  test.setTimeout(240_000);
  await side(page).getByRole('button', { name: 'Bots', exact: true }).click();
  await tab(page, 'Settings').click();
  const first = (await state(page)).bots[0];
  const read = async () => (await state(page)).bots.find((b: any) => b.id === first.id);

  await pickOther(page, 'Model');
  await expect.poll(async () => (await read()).model).toBeTruthy();

  const look = page.getByRole('switch', { name: 'Look around on a schedule' });
  const wasLook = (await read()).settings.lookAround.on;
  await look.click();
  await expect.poll(async () => (await read()).settings.lookAround.on).toBe(!wasLook);
  if (wasLook) await look.click();
  await expect.poll(async () => (await read()).settings.lookAround.on).toBe(true);
  const hours = (await read()).settings.lookAround.everyHours;
  await pickOther(page, 'How often');
  await expect.poll(async () => (await read()).settings.lookAround.everyHours).not.toBe(hours);
  const focus = page.getByRole('textbox', { name: 'Look for', exact: true });
  await focus.fill('Failing checks');
  await focus.press('Enter');
  await expect.poll(async () => (await read()).settings.lookAround.focus).toBe('Failing checks');

  const tidy = page.getByRole('switch', { name: 'Tidy memory at night' });
  const wasTidy = (await read()).settings.tidyUp.on;
  await tidy.click();
  await expect.poll(async () => (await read()).settings.tidyUp.on).toBe(!wasTidy);

  // the press either adds a run of its own kind or raises its own refusal
  for (const [name, kind, refused] of [
    ['Look now', 'look', 'Could not start a look around'],
    ['Tidy now', 'tidy', 'Could not start a tidy-up'],
  ] as const) {
    const newest = async () => (await read()).runs.find((r: any) => r.kind === kind)?.id ?? null;
    const before = await newest();
    await page.getByRole('button', { name, exact: true }).click();
    await expect.poll(async () => (await newest()) !== before || (await page.getByText(refused).count()) > 0).toBe(true);
  }

  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect.poll(async () => (await read()).paused).toBe(true);
  await expect(side(page).getByText('paused', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Resume', exact: true }).click();
  await expect.poll(async () => (await read()).paused).toBe(false);

  await tab(page, 'Chats').click();
  await page.getByRole('button', { name: 'New side chat' }).click();
  await expect(page.getByRole('button', { name: 'All chats' })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'All chats' }).click();
  await expect(page.getByRole('button', { name: 'New side chat' })).toBeVisible();

  // New chat beside the bot's tabs opens a side chat
  const sides = async () => (await read()).chats.length;
  const had = await sides();
  await page.getByRole('navigation', { name: 'Bot' }).locator('xpath=..').getByRole('button', { name: 'New chat' }).click();
  await expect.poll(sides).toBe(had + 1);

  // a second bot, from the New bot page
  await side(page)
    .getByRole('button', { name: /^New bot/ })
    .click();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Second');
  await page.getByRole('textbox', { name: 'What is it for?' }).fill('Checks the release');
  // the agent picked on the page is the one the bot gets
  await page.getByRole('button', { name: 'Agent', exact: true }).click();
  await page.getByRole('menuitemcheckbox', { name: /Codex/ }).click();
  await page.getByRole('button', { name: /^Create / }).click();
  await expect.poll(async () => (await bot(page, 'Second'))?.purpose).toBe('Checks the release');
  expect((await bot(page, 'Second')).harness).toBe('codex');
  await side(page)
    .getByRole('button', { name: new RegExp(`^${first.name}`) })
    .first()
    .click();
  await side(page)
    .getByRole('button', { name: /^Second/ })
    .first()
    .click();

  // a group of the two
  await side(page)
    .getByRole('button', { name: /^New bot/ })
    .click();
  await page.getByRole('button', { name: 'New group' }).click();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Release crew');
  for (const name of [first.name, 'Second']) {
    const member = page.getByRole('switch', { name, exact: true });
    if ((await member.getAttribute('aria-checked')) !== 'true') await member.click();
  }
  await page.getByRole('button', { name: /^(Make|Create|Start)/ }).click();
  await expect.poll(async () => ((await state(page)).groups ?? []).map((g: any) => g.name)).toEqual(['Release crew']);
  await expect(side(page).getByRole('button', { name: /^Groups/ })).toBeVisible();
  await side(page)
    .getByRole('button', { name: /^Groups/ })
    .click();
  await page.getByRole('button', { name: /Release crew/ }).click();
  const box = page.getByRole('textbox', { name: 'Message the group' });
  await box.fill(`@${first.name} hello`);
  await box.press('Enter');
  await expect.poll(async () => (await state(page)).groups[0].messages.length).toBeGreaterThan(0);
  // the Send button sends too, once the turn before it has let go of the box
  const posted = (await state(page)).groups[0].messages.length;
  await box.fill('second note');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(box).toHaveValue('');
  await expect.poll(async () => (await state(page)).groups[0].messages.length).toBeGreaterThan(posted);
  const replies = (await state(page)).groups[0].replies;
  await pickOther(page, 'Who answers you');
  await expect.poll(async () => (await state(page)).groups[0].replies).not.toBe(replies);
  await page.getByRole('button', { name: 'All groups' }).click();
  await page.getByRole('button', { name: /Release crew/ }).click();
  await page.getByRole('button', { name: /^Delete/ }).click();
  await page.getByRole('button', { name: 'Keep it' }).click();
  expect((await state(page)).groups).toHaveLength(1);
  await page.getByRole('button', { name: /^Delete/ }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect.poll(async () => ((await state(page)).groups ?? []).length).toBe(0);

  await side(page)
    .getByRole('button', { name: /^Second/ })
    .first()
    .click();
  await tab(page, 'Settings').click();
  await page.getByRole('button', { name: 'Delete…' }).click();
  await page.getByRole('button', { name: 'Keep it' }).click();
  expect(await bot(page, 'Second')).toBeTruthy();
  await page.getByRole('button', { name: 'Delete…' }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect.poll(async () => await bot(page, 'Second')).toBeFalsy();
});
