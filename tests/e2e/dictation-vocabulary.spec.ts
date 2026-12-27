// Dictation that knows the person's words, in the real app against a fake MoPilot gateway (the engine), a synthetic
// microphone and the fake Codex (the cleanup): a word with a "heard as" is added in Settings, said and written right;
// cleanup replaces the raw words only while they are untouched, and Undo brings them back.
import http from 'node:http';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { chooseSetting, openSettingsSection, settingsEntry } from './fixtures/settings';
import { shootBoth, SYSTEM_THEME } from './fixtures/shoot';

const GATEWAY_PORT = 39_826;

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const mic = (page: Page) => page.locator('.composer button[aria-label="Dictate"]');

/** A test tone as the microphone (Dictation.tsx reads window.__voiceTestStream instead of getUserMedia). */
async function syntheticMicrophone(page: Page) {
  await page.evaluate(() => {
    const ctx = new AudioContext();
    const tone = ctx.createOscillator();
    const level = ctx.createGain();
    const out = ctx.createMediaStreamDestination();
    tone.connect(level).connect(out);
    (window as any).__voiceTestLevel = level.gain;
    tone.start();
    (window as any).__voiceTestStream = out.stream;
  });
}

async function dictate(page: Page) {
  await mic(page).click();
  await expect(mic(page)).toHaveClass(/recording/);
  await page.waitForTimeout(600);
  await mic(page).click();
}

const signedInWithCredits = {
  userData: {
    'mopilot-auth.json': {
      v: 1,
      enc: 'plain',
      data: Buffer.from(
        JSON.stringify({ refreshToken: 'r', gatewayKey: 'gw-test', user: { email: 'credits@example.test' }, deviceId: 'd' }),
      ).toString('base64'),
    },
  },
  uiState: { prefs: { dictationEngine: 'credits', ...SYSTEM_THEME.prefs } },
};

test.describe('dictation vocabulary and cleanup', () => {
  test.use({ harnesses: 'codex', seed: signedInWithCredits, env: { MOPILOT_API: `http://127.0.0.1:${GATEWAY_PORT}` } });
  let gateway: http.Server;
  let said = '';
  const prompts: string[] = [];
  test.beforeAll(async () => {
    gateway = http.createServer((req, res) => {
      res.setHeader('content-type', 'application/json');
      if (req.method !== 'POST' || !req.url?.startsWith('/v1/audio/transcriptions')) return void res.writeHead(404).end('{}');
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        prompts.push(Buffer.concat(chunks).toString('latin1'));
        res.end(JSON.stringify({ text: said }));
      });
    });
    await new Promise<void>((r) => gateway.listen(GATEWAY_PORT, '127.0.0.1', r));
  });
  test.afterAll(() => new Promise<void>((r) => gateway.close(() => r())));

  test('a heard word is written as saved; cleanup keeps an edit, replaces untouched words and undoes', async ({ page, harness }) => {
    await expect(composer(page)).toBeVisible();
    await page.locator('.sidebar-title').first().click();
    await settingsEntry(page).click();
    await openSettingsSection(page, 'voice');
    const vocabulary = page.locator('#voice-vocabulary');
    await vocabulary.getByRole('textbox', { name: 'Words to add' }).fill('useThreadStore = use thread store\nMoPilot = mo pilot');
    await vocabulary.getByRole('button', { name: 'Add' }).click();
    await expect(vocabulary).toContainText('Heard as use thread store');
    await page.getByRole('switch', { name: 'Clean up dictation' }).click();
    await expect(page.getByRole('switch', { name: 'Clean up dictation' })).toBeChecked();
    await page.getByRole('switch', { name: 'Clean up dictation' }).scrollIntoViewIfNeeded();
    await shootBoth(page, harness.app, 'voice-options');
    await vocabulary.getByRole('button', { name: 'Edit MoPilot' }).click();
    await vocabulary.scrollIntoViewIfNeeded();
    await shootBoth(page, harness.app, 'voice-vocabulary');
    await vocabulary.getByRole('button', { name: 'Cancel' }).click();
    // more of the card follows the list, so its last row has a hairline as the others do
    const last = vocabulary.locator('.settings-row', { hasText: 'Heard as mo pilot' });
    expect(await last.evaluate((el) => getComputedStyle(el, '::after').display)).toBe('block');
    await page.locator('.side-row', { hasText: 'Back to app' }).click();

    // a new chat has no agent to tidy with: the words stay as the vocabulary writes them
    await syntheticMicrophone(page);
    said = 'open use thread store in mo pilot';
    await dictate(page);
    await expect(composer(page)).toHaveText('open useThreadStore in MoPilot');
    expect(prompts.at(-1)).toContain('Names and words that may be said: useThreadStore, MoPilot');
    await composer(page).press('Enter');
    await expect(page.getByText('fake-codex: open useThreadStore in MoPilot', { exact: true })).toBeVisible();

    // typed in before the tidied words arrive: the draft stays the person's
    said = 'meet on monday no i mean tuesday';
    await dictate(page);
    await expect(composer(page)).toHaveText(said);
    await composer(page).press('End');
    await composer(page).pressSequentially(' ok');
    await page.waitForTimeout(5000);
    await expect(composer(page)).toHaveText(`${said} ok`);

    // untouched: replaced, and Undo brings the raw words back
    await composer(page).fill('');
    await dictate(page);
    await expect(composer(page)).toHaveText(said);
    await expect(composer(page)).toHaveText('Meet on tuesday.', { timeout: 8000 });
    await composer(page).press('ControlOrMeta+z');
    await expect(composer(page)).toHaveText(said);

    // "Stop after silence": something said, then quiet, ends the recording with nothing pressed
    await page.locator('.sidebar-title').first().click();
    await settingsEntry(page).click();
    await openSettingsSection(page, 'voice');
    await chooseSetting(page, 'Stop after silence', '2 seconds');
    await page.locator('.side-row', { hasText: 'Back to app' }).click();
    await composer(page).fill('');
    said = 'and stop by yourself';
    await mic(page).click();
    await expect(mic(page)).toHaveClass(/recording/);
    await page.waitForTimeout(800);
    await page.evaluate(() => ((window as any).__voiceTestLevel.value = 0));
    await expect(composer(page)).toHaveText(/and stop by yourself/i, { timeout: 10_000 });
    await expect(mic(page)).not.toHaveClass(/recording/);
  });
});
