// CUJ chrome-pairing-in-front (#2449): the user turns MoPilot's extension on in Chrome while the app's window is out of the way. The extension's page says "click Allow in MoPilot", so MoPilot's window has to come back with the question: the app's one Allow is there, and the page is connected after it.
// e2e-lane: windows — a core journey the release runs on Windows (scripts/e2e-own-runner.mjs WINDOWS_LANE_SPEC)
import type { Harness } from './fixtures/app';
import { ALLOW_DIALOG_MS, test, expect, installPage, pairWithAllow } from './fixtures/chromePairing';
import { CALLS } from './fixtures/chromeStep';
import type { Page } from '@playwright/test';

/** The app's window (the page, never Quick Chat or the browser pane's parking window): shown or not. */
const shown = (h: Pick<Harness, 'app'>) =>
  h.app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((w) => {
      const url = w.webContents.getURL();
      return url.startsWith('file:') && !url.includes('#mini');
    });
    return win ? win.isVisible() && !win.isMinimized() : null;
  });

const hide = (h: Pick<Harness, 'app'>) =>
  h.app.evaluate(({ BrowserWindow }) => {
    for (const w of BrowserWindow.getAllWindows())
      if (w.webContents.getURL().startsWith('file:') && !w.webContents.getURL().includes('#mini')) w.hide();
  });

// longer than the question may take (ALLOW_DIALOG_MS), so a run in which it never comes says why
test.describe.configure({ timeout: 180_000 });
test.use({ harnesses: 'codex' });

test('chrome-pairing-in-front: the app window comes back with "Allow Chrome to connect?", and its one Allow pairs', async ({
  page,
  harness,
  launchChrome,
}) => {
  await expect(page.getByRole('main')).toBeVisible();
  // the app is behind Chrome, as it is when the user turns the extension on there
  await hide(harness);
  await expect.poll(() => shown(harness)).toBe(false);
  const chrome = await launchChrome();
  // the extension asks through the native host by itself: the window is back before anyone looks for it
  await expect.poll(() => shown(harness), { timeout: 45_000 }).toBe(true);
  // whoever is typing as it comes goes on typing: those keys neither name this Chrome nor allow it (#6766)
  const question = page.getByTestId('chrome-allow-dialog');
  await expect(question).toBeFocused({ timeout: ALLOW_DIALOG_MS });
  await page.keyboard.type('and the next step');
  await page.keyboard.press('Enter');
  await expect(question.getByLabel('Name this Chrome')).toHaveValue('My Chrome');
  await pairWithAllow(page, chrome);
});

for (const [how, press] of [
  ['Not now', (page: Page) => page.getByTestId('chrome-allow-dialog').getByRole('button', { name: 'Not now' }).click()],
  [
    'Escape',
    async (page: Page) => {
      await expect(page.getByTestId('chrome-allow-dialog')).toBeFocused();
      await page.keyboard.press('Escape');
    },
  ],
] as const) {
  test(`chrome-pairing-refused: ${how} closes "Allow Chrome to connect?"; an agent hears it at once, and Connect in Chrome asks again (#6657)`, async ({
    page,
    harness,
    launchChrome,
  }) => {
    const chrome = await launchChrome();
    const install = await installPage(chrome);
    const dialog = page.getByTestId('chrome-allow-dialog');
    await expect(dialog).toContainText('Allow Chrome to connect?', { timeout: ALLOW_DIALOG_MS });
    await press(page);
    await expect(dialog).toHaveCount(0);

    // the agent's step doesn't wait for a question nobody sees, and opens nothing in Chrome
    const pages = chrome.context.pages().length;
    const composer = page.getByRole('textbox', { name: 'Message', exact: true });
    await composer.fill(CALLS.codex('navigate', { url: 'http://127.0.0.1:9/' }));
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByRole('main')).toContainText('The user answered Not now when MoPilot asked to connect Chrome.', {
      timeout: 20_000,
    });
    expect(chrome.context.pages()).toHaveLength(pages);

    // the user presses Connect in Chrome: the question is back in front of them, though it was there a moment ago
    await expect(install.locator('#line')).toHaveText('Not connected', { timeout: 30_000 });
    await hide(harness);
    await expect.poll(() => shown(harness)).toBe(false);
    await install.locator('#connect').click();
    await expect.poll(() => shown(harness), { timeout: 15_000 }).toBe(true);
    await dialog.getByRole('button', { name: 'Allow', exact: true }).click();
    await expect(install.locator('#line')).toHaveText('Connected to MoPilot', { timeout: 60_000 });
  });
}
