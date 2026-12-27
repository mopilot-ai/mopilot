// The composer's microphone: voice conversation with Mute, End and a failure's Dismiss, the hold-to-talk shortcut, and an
// audio message for an agent that takes audio, recorded and played. A test tone stands in for the microphone.
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { standaloneNewChat } from './fixtures/sidebar';
import { stand } from './fixtures/standIpc';

const home = (page: Page) => page.getByRole('heading', { name: 'What should we build?' });
const box = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const mic = (page: Page) => page.locator('.composer button[aria-label="Dictate"]');

/** A test tone as the microphone (read from window.__voiceTestStream instead of getUserMedia). */
async function syntheticMicrophone(page: Page) {
  await page.evaluate(() => {
    const ctx = new AudioContext();
    const tone = ctx.createOscillator();
    const out = ctx.createMediaStreamDestination();
    tone.connect(out);
    tone.start();
    (window as any).__voiceTestStream = out.stream;
  });
}

test.describe('voice', () => {
  // the voice shortcut has no key outside macOS until one is bound
  test.use({ harnesses: 'codex', seed: { uiState: { prefs: { keybindings: { 'start-voice': '⇧⌘Y' } } } } });

  test('a voice conversation mutes and ends, and one that cannot start is dismissed', async ({ page, harness }) => {
    await expect(box(page)).toBeVisible();
    await syntheticMicrophone(page);
    await stand(harness, { 'speech:conversation': {} });
    const bar = page.locator('.voice-bar');
    await page.getByRole('button', { name: 'Voice conversation', exact: true }).click();
    await expect(bar).toBeVisible();
    await bar.getByRole('button', { name: 'Mute', exact: true }).click();
    // the call never connects here: the button itself says the microphone is muted
    await expect(bar.getByRole('button', { name: 'Unmute', exact: true })).toBeVisible();
    await bar.getByRole('button', { name: 'Unmute', exact: true }).click();
    await expect(bar.getByRole('button', { name: 'Mute', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'End voice', exact: true }).click();
    await expect(bar).toHaveCount(0);

    await stand(harness, { 'speech:conversation': { fail: 'voice is closed today' } });
    await page.getByRole('button', { name: 'Voice conversation', exact: true }).click();
    await expect(bar).toContainText('voice is closed today');
    await bar.getByRole('button', { name: 'Dismiss', exact: true }).click();
    await expect(bar).toHaveCount(0);
  });

  test('the dictation shortcut held down records until the keys come up', async ({ page, harness }) => {
    await expect(box(page)).toBeVisible();
    await syntheticMicrophone(page);
    // a runner has no dictation service: main answers that one is there
    await stand(harness, {
      'speech:available': true,
      'speech:options': { chain: ['credits'], choices: [] },
      'speech:begin': 'e2e-capture',
      'speech:end': null,
    });
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(mic(page)).toBeVisible();
    await box(page).click();
    await page.keyboard.down('Control');
    await page.keyboard.down('Shift');
    await page.keyboard.down('KeyY');
    // a synthetic key never reaches a native accelerator: run the menu item the key is bound to
    await harness.app.evaluate(({ Menu, BrowserWindow }) => {
      const find = (items: Electron.MenuItem[]): Electron.MenuItem | undefined =>
        items.map((i) => (i.label === 'Start voice chat' ? i : i.submenu ? find(i.submenu.items) : undefined)).find(Boolean);
      const window = BrowserWindow.getAllWindows()[0];
      find(Menu.getApplicationMenu()!.items)!.click(undefined, window, window.webContents);
    });
    await expect(mic(page)).toHaveClass(/recording/);
    // held past the tap length (holdToTalk.ts HOLD_MS)
    await page.waitForTimeout(800);
    await page.keyboard.up('KeyY');
    await page.keyboard.up('Shift');
    await page.keyboard.up('Control');
    await expect(mic(page)).not.toHaveClass(/recording/);
  });
});

test.describe('audio message', () => {
  test.use({ harnesses: 'codex', acp: { kimi: { audio: true } } });

  test('the + menu records an audio message and its player plays it', async ({ page }) => {
    await standaloneNewChat(page).click();
    await expect(home(page)).toBeVisible();
    await page.getByRole('button', { name: /^Select (model|harness)$/ }).click();
    const toList = page.getByRole('button', { name: 'Select harness and model' });
    if (await toList.isVisible()) await toList.click();
    await page.locator('.hp-harnesses .hp-row', { hasText: 'Kimi Code' }).click();
    await syntheticMicrophone(page);
    // the agent says it takes audio when its session starts
    await box(page).fill('hello');
    await box(page).press('Enter');
    await expect(page.getByRole('main').getByText('hello').first()).toBeVisible();
    await page.getByRole('button', { name: 'Add files and more' }).click();
    await page.locator('.add-panel-item', { hasText: 'Audio message' }).click();
    await expect(mic(page)).toHaveClass(/recording/);
    await page.waitForTimeout(1500);
    await mic(page).click();
    const player = page.locator('audio.audio-message');
    await expect(player).toBeVisible();
    // wide enough for its play button and its track
    expect((await player.boundingBox())!.width).toBeGreaterThan(200);
    await player.click({ position: { x: 25, y: 20 } });
    await expect.poll(() => player.evaluate((a: HTMLAudioElement) => a.currentTime)).toBeGreaterThan(0);
  });
});
