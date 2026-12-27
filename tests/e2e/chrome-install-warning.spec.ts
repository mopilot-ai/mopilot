// Adding MoPilot's Chrome extension where Chrome's Enhanced protection warns first (#6560): the welcome page, Settings → Browser and the browser pane's Continue in Chrome each say which button goes on; with standard protection none of them does.
// e2e-covers: electron/capabilities/browser/chromeProfileExtension.cjs electron/capabilities/capabilityHealth.cjs shared/capabilityReasons.mjs src/components/pages/WelcomeChrome.tsx src/components/pages/settings/NativeControlStatus.tsx src/components/panels/browserPanel/ChromeHandoff.tsx
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test as base, expect, sendAppCommand } from './fixtures/app';
import { scratchChromeProfile } from './fixtures/chromeProfile';
import { welcomeHeading } from './fixtures/welcome';

const ADD = 'Add the MoPilot extension to Chrome.';
const WARNED = `${ADD} If Chrome says it isn’t trusted, click Continue to install.`;

/**
 * The user's Chrome, as the app reads it: a scratch folder with a used profile that has no MoPilot extension (no Chrome
 * runs, and nothing here opens the store). `protect` turns Enhanced protection on or off, saved where a profile signed in
 * to Google keeps it.
 */
const test = base.extend<{ chromeDir: string; protect: (enhanced: boolean) => void }>({
  chromeDir: async ({}, use) => {
    const profile = scratchChromeProfile();
    fs.mkdirSync(path.join(profile.dir, 'Default'), { recursive: true });
    await use(profile.dir);
    profile.remove();
  },
  protect: async ({ chromeDir }, use) => {
    const protect = (enhanced: boolean) =>
      fs.writeFileSync(
        path.join(chromeDir, 'Default', 'Preferences'),
        JSON.stringify({ extensions: { settings: {} }, account_values: { safebrowsing: { enabled: true, enhanced } } }),
      );
    protect(true);
    await use(protect);
  },
  // the app starts with the profile there
  env: async ({ chromeDir, protect: _ready }, use) => {
    // Chrome is a script that writes down what it was asked to open
    const chrome = path.join(chromeDir, 'fake-chrome');
    fs.writeFileSync(chrome, `#!/bin/sh\necho "$@" >> "${chromeDir}/opened"\n`, { mode: 0o755 });
    await use({ MOPILOT_CHROME_RELAY_USER_DATA_DIR: chromeDir, MOPILOT_CHROME_RELAY_EXECUTABLE: chrome });
  },
});

/** The user comes back to the window, which reads Chrome's state again. */
const comeBack = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('focus')));

test.describe('a new install', () => {
  test.use({ harnesses: 'none' });

  test('the welcome page says how to go on past the warning, under Add to Chrome', async ({ page, protect, chromeDir }, testInfo) => {
    await expect(welcomeHeading(page)).toBeVisible({ timeout: 30_000 });
    const row = page.getByTestId('welcome-chrome');
    await expect(row.getByRole('button', { name: 'Add to Chrome', exact: true })).toBeVisible();
    await expect(row).toContainText(WARNED);
    await page.screenshot({ path: testInfo.outputPath('welcome.png') });

    protect(false);
    await comeBack(page);
    await expect(row).toHaveText('Use your ChromeAdd to Chrome');
    // the step's button opens the extension's store page
    await row.getByRole('button', { name: 'Add to Chrome', exact: true }).click();
    const opened = path.join(chromeDir, 'opened');
    await expect.poll(() => (fs.existsSync(opened) ? fs.readFileSync(opened, 'utf8') : '')).toContain('chromewebstore');
  });
});

test.describe('a chat', () => {
  test.use({ harnesses: 'claude' });

  test('Continue in Chrome and Settings say how to go on past the warning', async ({ page, harness, protect }, testInfo) => {
    // a chat to show the pane beside (the home page has none)
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Open a page for me');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.locator('.assistant-message').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);
    await sendAppCommand(harness, 'open-browser-tab', 'about:blank');
    const chrome = page.locator('.browser-chrome-btn');
    const notice = page.locator('.browser-handoff');
    await chrome.click();
    await expect(notice).toContainText(WARNED);
    await expect(notice.getByRole('button', { name: 'Add to Chrome', exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('pane.png') });
    // standard protection: nothing warns, and the notice keeps its own words
    protect(false);
    await notice.getByRole('button', { name: 'Cancel', exact: true }).click();
    await chrome.click();
    await expect(notice).toContainText("Add MoPilot's extension to Chrome to continue there.");
    await expect(notice).not.toContainText('Continue to install');

    await notice.getByRole('button', { name: 'Browser settings', exact: true }).click();
    const row = page.locator('.settings-row').filter({ has: page.getByText('MoPilot extension', { exact: true }) });
    await expect(row).toContainText(ADD);
    await expect(row).not.toContainText('Continue to install');
    protect(true);
    await comeBack(page);
    await expect(row).toContainText(WARNED);
    await expect(row.getByRole('button', { name: 'Add to Chrome', exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('settings.png') });
  });
});
