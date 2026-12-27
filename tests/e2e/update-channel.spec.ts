// About → Update channel: an account is offered only the channels it gets, a pick reaches the update check, and one saved while signed in offers the sign-in once signed out.
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { captureExternal } from './fixtures/externalUrls';
import { openSettingsSelect, settingsEntry, settingsSelect } from './fixtures/settings';

async function openAbout(page: Page) {
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  await page.locator('.sidebar-title').first().click();
  await settingsEntry(page).click();
  await page.locator('.side-row', { hasText: 'About' }).click();
}
const settingsRow = (page: Page, title: string) => page.locator('.settings-row', { hasText: title });

test('update-channel: signed out on Stable there is no channel to pick, and a search for it lands on the update rows', async ({ page }) => {
  await openAbout(page);
  await expect(settingsRow(page, 'Update automatically')).toBeVisible();
  await expect(settingsRow(page, 'Update channel')).toHaveCount(0);
  await page.getByRole('textbox', { name: 'Search settings', exact: true }).fill('update channel');
  await page.locator('.settings-nav .side-row', { hasText: 'About' }).click();
  await expect(settingsRow(page, 'Update automatically')).toBeInViewport();
});

test.describe('an invited account', () => {
  // the sign-in as an earlier build saved it; the account service is away, so the account stays as saved
  const account = { refreshToken: 'r', gatewayKey: 'k', deviceId: 'd', user: { id: 'u', email: 'user@example.test', features: ['beta'] } };
  test.use({
    seed: {
      userData: {
        'mopilot-auth.json': { v: 1, enc: 'plain', data: Buffer.from(JSON.stringify(account)).toString('base64') },
      },
    },
    mainRequire: [path.join(__dirname, 'fixtures', 'update-hook.cjs')],
  });

  test('update-channel: picks Beta and Stable again, each reaching the update check, and is not offered Dogfood', async ({
    page,
    harness,
  }) => {
    const saved = () =>
      JSON.parse(fs.readFileSync(path.join(harness.env.MOPILOT_USER_DATA!, 'ui-state.json'), 'utf8')).prefs?.updateChannel;
    const checked = () => harness.app.evaluate(() => (globalThis as any).__updateHook.updater.channel as string);
    await openAbout(page);
    for (const [label, channel] of [
      ['Beta', 'beta'],
      ['Stable', 'stable'],
    ]) {
      const option = await openSettingsSelect(page, 'Update channel', label);
      await expect(page.getByRole('menuitemcheckbox', { name: 'Dogfood' })).toHaveCount(0);
      await option.click();
      await expect(settingsSelect(page, 'Update channel')).toHaveText(label);
      await expect.poll(saved).toBe(channel);
      await expect.poll(checked).toBe(channel);
    }
  });
});

test('about: View notices opens the shipped third-party notices file', async ({ page, harness }) => {
  // never open a real editor from the test
  await harness.app.evaluate(({ shell }) => {
    (globalThis as any).__opened = [];
    shell.openPath = async (p: string) => ((globalThis as any).__opened.push(p), '');
  });
  await openAbout(page);
  await settingsRow(page, 'Third-party notices').getByRole('button', { name: 'View notices' }).click();
  await expect
    .poll(() => harness.app.evaluate(() => (globalThis as any).__opened as string[]))
    .toEqual([expect.stringMatching(/THIRD_PARTY_NOTICES\.md$/)]);
});

for (const [name, updateChannel, asks] of [
  ['Dogfood', 'dogfood', 'Sign in to MoPilot to get Dogfood updates again.'],
  ['Beta', 'beta', 'Sign in with an invited MoPilot account to get Beta updates.'],
])
  test.describe(`${name} chosen, then signed out`, () => {
    test.use({ seed: { uiState: { prefs: { updateChannel } } }, mainRequire: [path.join(__dirname, 'fixtures', 'update-hook.cjs')] });
    test(`about: ${name} waits for the sign-in the version row offers, and Cancel ends it without an error`, async ({ page, harness }) => {
      const opened = await captureExternal(harness);
      await openAbout(page);
      const version = page.locator('.settings-row', { hasText: /^Version / });
      await expect(version).toContainText(asks);
      await expect(settingsSelect(page, 'Update channel')).toHaveText(name);
      const signIn = version.getByRole('button', { name: 'Sign in', exact: true });
      await signIn.click();
      await expect.poll(opened).toEqual([expect.stringContaining('/desktop/authorize?')]);
      await version.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(signIn).toBeVisible();
      await expect(page.getByText('Cancelled.')).toHaveCount(0);
    });
  });
