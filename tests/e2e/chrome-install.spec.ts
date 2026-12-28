// Adding MoPilot's Chrome extension: the welcome page's button opens its store page, and the browser pane's Continue in Chrome and Settings → Browser offer the same step.
// e2e-covers: electron/capabilities/browser/chromeProfileExtension.cjs electron/capabilities/capabilityHealth.cjs shared/capabilityReasons.mjs src/components/pages/WelcomeChrome.tsx src/components/pages/settings/NativeControlStatus.tsx src/components/panels/browserPanel/ChromeHandoff.tsx
import fs from 'node:fs';
import path from 'node:path';
import { test as base, expect, sendAppCommand } from './fixtures/app';
import { scratchChromeProfile } from './fixtures/chromeProfile';
import { welcomeHeading } from './fixtures/welcome';

/** The user's Chrome, as the app reads it: a scratch folder with a used profile that has no MoPilot extension (no Chrome runs, and nothing here opens the store). */
const test = base.extend<{ chromeDir: string }>({
  chromeDir: async ({}, use) => {
    const profile = scratchChromeProfile();
    fs.mkdirSync(path.join(profile.dir, 'Default'), { recursive: true });
    fs.writeFileSync(path.join(profile.dir, 'Default', 'Preferences'), JSON.stringify({ extensions: { settings: {} } }));
    await use(profile.dir);
    profile.remove();
  },
  // the app starts with the profile there
  env: async ({ chromeDir }, use) => {
    // Chrome is a script that writes down what it was asked to open
    const chrome = path.join(chromeDir, 'fake-chrome');
    fs.writeFileSync(chrome, `#!/bin/sh\necho "$@" >> "${chromeDir}/opened"\n`, { mode: 0o755 });
    await use({ MOPILOT_CHROME_RELAY_USER_DATA_DIR: chromeDir, MOPILOT_CHROME_RELAY_EXECUTABLE: chrome });
  },
});

test.describe('a new install', () => {
  test.use({ harnesses: 'none' });

  test('the welcome page’s Add to Chrome opens the extension’s store page', async ({ page, chromeDir }) => {
    await expect(welcomeHeading(page)).toBeVisible({ timeout: 30_000 });
    const row = page.getByTestId('welcome-chrome');
    await expect(row).toHaveText('Use your ChromeAdd to Chrome');
    await row.getByRole('button', { name: 'Add to Chrome', exact: true }).click();
    const opened = path.join(chromeDir, 'opened');
    await expect.poll(() => (fs.existsSync(opened) ? fs.readFileSync(opened, 'utf8') : '')).toContain('chromewebstore');
  });
});

test.describe('a chat', () => {
  test.use({ harnesses: 'claude' });

  test('Continue in Chrome and Settings offer to add it', async ({ page, harness }) => {
    // a chat to show the pane beside (the home page has none)
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Open a page for me');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.locator('.assistant-message').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);
    await sendAppCommand(harness, 'open-browser-tab', 'about:blank');
    const notice = page.locator('.browser-handoff');
    await page.locator('.browser-chrome-btn').click();
    await expect(notice).toContainText("Add MoPilot's extension to Chrome to continue there.");
    await expect(notice.getByRole('button', { name: 'Add to Chrome', exact: true })).toBeVisible();

    await notice.getByRole('button', { name: 'Browser settings', exact: true }).click();
    const row = page.locator('.settings-row').filter({ has: page.getByText('MoPilot extension', { exact: true }) });
    await expect(row).toContainText('Add the MoPilot extension to Chrome.');
    await expect(row.getByRole('button', { name: 'Add to Chrome', exact: true })).toBeVisible();
  });
});
