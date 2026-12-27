// Real Google Chrome with MoPilot's extension after a restart that left it without a background: its page says so instead of staying blank, and its button brings the extension back.
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { scratchChromeProfile } from './fixtures/chromeProfile';
import { EXTENSION_DIR, startChrome } from './fixtures/extensionChrome';
import { pressAway } from './fixtures/pressAway';

test.describe.configure({ timeout: 120_000 });

test("an extension whose background didn't start says so on its page, and starts again from there", async () => {
  const profile = scratchChromeProfile();
  profile.create();
  const extension = `${profile.dir}-extension`;
  fs.cpSync(EXTENSION_DIR, extension, { recursive: true });
  const background = path.join(extension, 'background.mjs');
  const good = fs.readFileSync(background, 'utf8');
  const chrome = await startChrome(profile.dir, undefined, extension);
  try {
    const admin = await chrome.context.newPage();
    await admin.goto('chrome://extensions');
    const dev = `(globalThis.chrome.developerPrivate)`;
    // Chrome turns an unpacked extension off as it reloads it, unless developer mode is on
    await admin.evaluate(`${dev}.updateProfileConfiguration({ inDeveloperMode: true })`);
    // Chrome fails to register the background of the extension it starts again. It does so by itself when the old one is
    // still being removed (#6502); a background that throws ends in the same state: enabled, and nothing answers its pages
    fs.writeFileSync(background, "throw new Error('no background');\n");
    await admin.evaluate(`${dev}.reload(${JSON.stringify(chrome.id)}, { failQuietly: true })`);
    const page = await chrome.open('options.html#welcome');
    await expect(page.locator('#line')).toHaveText('Connecting…');
    await expect(page.locator('#line')).toHaveText("The extension didn't start.", { timeout: 30_000 });
    // why the page needs a time limit: Chrome keeps a question for good, with neither an answer nor an error
    const question = `chrome.runtime.sendMessage({ type: 'status' }).then(() => 'answered', (e) => 'refused: ' + e.message)`;
    expect(await page.evaluate(`Promise.race([${question}, new Promise((r) => setTimeout(() => r('nothing'), 3_000))])`)).toBe('nothing');
    fs.writeFileSync(background, good);
    const reopened = chrome.context.waitForEvent('page', { predicate: (p) => p.url().includes('options.html'), timeout: 30_000 });
    await pressAway(page.getByRole('button', { name: 'Restart extension' }), 30_000);
    const again = await reopened;
    // the page it was, the checklist, now with an answer: this profile has no MoPilot
    await expect(again.locator('#welcome')).toBeVisible();
    await expect(again.locator('#line')).toHaveText(
      process.platform === 'darwin'
        ? /^(MoPilot isn't set up on this computer\.|Not connected)$/
        : "Press Connect in MoPilot's Settings → Browser.",
    );
    await expect(again.getByRole('button', { name: 'Restart extension' })).toBeHidden();
  } finally {
    await chrome.close();
    profile.remove();
    fs.rmSync(extension, { recursive: true, force: true });
  }
});
