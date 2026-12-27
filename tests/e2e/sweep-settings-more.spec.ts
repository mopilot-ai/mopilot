// The settings rows that need a particular project file, model list or saved site: Conductor convert, an orca.yaml
// Review, older model versions, a saved site's Remove, and the profile menu's sign in.
// e2e-runner: nightly
import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from './fixtures/app';
import { openSettingsSection, settingsEntry } from './fixtures/settings';
import { addProject } from './fixtures/addProject';
import { sent, spy, stand } from './fixtures/standIpc';
import { remoteFlags } from './fixtures/flags';
import { CHROME, WITHOUT_OWN_EXTENSION, choosePreferredBrowser } from './fixtures/preferredBrowser';
import type { Page } from '@playwright/test';

test.use({ harnesses: 'both', env: { FAKE_CLAUDE_OLDER: '1' } });

async function openSettings(page: Page) {
  await page.locator('.sidebar-title').first().click();
  await settingsEntry(page).click();
  await expect(page.locator('.settings-nav .side-row').first()).toBeVisible();
}

test('older model versions show and hide, and a saved site is removed', async ({ page, harness }) => {
  await openSettings(page);
  await openSettingsSection(page, 'claude');
  const older = page.locator('.model-chip', { hasText: 'Fake Opus 4.1' });
  await page.getByRole('button', { name: /^\+\d+ more$/ }).click();
  await expect(older).toBeVisible();
  await page.getByRole('button', { name: 'Show less' }).click();
  await expect(older).toHaveCount(0);

  await stand(harness, { 'browser:sites': [{ origin: 'https://sweep.test', level: 'read' }], 'browser:setSite': [] });
  await openSettingsSection(page, 'browser');
  await page.getByRole('button', { name: 'Remove https://sweep.test' }).click();
  await expect
    .poll(async () => (await sent(harness, 'browser:setSite')).map((c) => c.slice(0, 2)))
    .toContainEqual(['https://sweep.test', null]);
  await expect(page.getByRole('button', { name: 'Remove https://sweep.test' })).toHaveCount(0);
});

test('a Conductor config converts, and an orca.yaml script is approved from Settings', async ({ page, harness }) => {
  const project = async (name: string, file: string, body: string) => {
    const dir = path.join(harness.dir, name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, file), body);
    await harness.app.evaluate(({ dialog }, folder) => {
      (dialog as any).showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
    }, dir);
    await addProject(page, name);
    return dir;
  };
  const conductor = await project('baton', 'conductor.json', JSON.stringify({ scripts: { setup: 'echo hi' } }));
  await project('pod', 'orca.yaml', 'scripts:\n  setup: |\n    echo pod\n');
  await openSettings(page);
  const open = async (name: string) => {
    await openSettingsSection(page, 'git');
    await page.getByRole('button', { name: 'Environments' }).click();
    await page.locator('.settings-row', { has: page.getByText(name, { exact: true }) }).click();
  };
  await open('baton');
  await page.getByRole('button', { name: 'Convert to environment.toml' }).click();
  await expect.poll(() => fs.existsSync(path.join(conductor, '.codex', 'environments', 'environment.toml'))).toBe(true);
  await expect(page.getByRole('button', { name: 'Convert to environment.toml' })).toHaveCount(0);

  await openSettingsSection(page, 'appearance');
  await open('pod');
  await page.getByRole('button', { name: 'Review' }).click();
  await page.getByRole('button', { name: 'Always allow' }).click();
  await expect(page.getByText('Waiting for your approval')).toHaveCount(0);
});

test('Profile menu: adding an account starts the sign-in', async ({ page, harness }) => {
  await spy(harness, ['claude:addAccount']);
  await page.getByRole('button', { name: 'Open profile menu' }).click();
  await page.getByRole('menuitem', { name: 'Claude Code' }).first().hover();
  await page.getByRole('menuitem', { name: /^(Add account…|Sign in with another account…)$/ }).click();
  await expect.poll(async () => (await sent(harness, 'claude:addAccount')).length).toBeGreaterThan(0);
});

// MoPilot's own extension serves Chrome on CI, so the Your Chrome rows show only when main says it does not
test.describe('without MoPilot’s own extension', () => {
  test.use({ seed: { files: remoteFlags(WITHOUT_OWN_EXTENSION) } });

  test('Browser: the Your Chrome token and profile are saved and removed', async ({ page, harness }) => {
    const state = { hasToken: false, active: 'chrome', extensionUrl: 'https://extension.test' };
    await stand(harness, { 'browser:chromeState': state, 'browser:setChromeToken': true });
    await spy(harness, ['browser:configure']);
    await page.locator('.sidebar-title').first().click();
    await settingsEntry(page).click();
    await openSettingsSection(page, 'browser');
    await choosePreferredBrowser(page, CHROME);

    const token = page.getByLabel('Connection token');
    const row = page.locator('.settings-row', { has: page.getByText('Connection token', { exact: true }) });
    await token.fill('sweep-token');
    await stand(harness, { 'browser:chromeState': { ...state, hasToken: true } });
    await row.getByRole('button', { name: 'Save' }).click();
    await expect.poll(() => sent(harness, 'browser:setChromeToken')).toEqual([['sweep-token']]);
    await expect(row).toContainText('Saved in your keychain');
    await expect(token).toHaveValue('');
    await stand(harness, { 'browser:chromeState': state });
    await row.getByRole('button', { name: 'Remove' }).click();
    await expect(row).not.toContainText('Saved in your keychain');

    const profile = page.getByLabel('Chrome profile');
    await profile.fill('Profile 1');
    await profile.press('Enter');
    await expect.poll(async () => JSON.stringify(await sent(harness, 'browser:configure'))).toContain('Profile 1');
  });
});
