// CUJ fallback order (#6151), behind the shared.fallback.chain flag: the user sets the order in Settings → General, a Codex
// turn that fails because the provider is overloaded (fake-codex-trouble.mjs OVERLOADED) goes on by itself on Claude Code,
// the chat says so above the composer, and Switch back returns it to Codex. With the order off, nothing moves.
import type { Page } from '@playwright/test';
import { test, expect, type Harness } from './fixtures/app';
import { chooseSetting, settingsEntry } from './fixtures/settings';

const home = (page: Page) => page.getByRole('heading', { name: 'What should we build?' });
const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const transcript = (page: Page) => page.getByRole('main');
const notice = (page: Page) => page.locator('.fallback-notice');
const TITLE = /as a short chat title/;

async function send(page: Page, text: string) {
  await composer(page).fill(text);
  await expect(composer(page)).toHaveText(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
}
const codexSent = (h: Harness) =>
  h
    .codexLog()
    .filter((e) => e.method === 'turn/start')
    .map((e) => String(e.params.input?.[0]?.text ?? ''))
    .filter((t) => !TITLE.test(t));
const claudeSent = (h: Harness) =>
  h
    .claudeLog()
    .filter((e) => e.kind === 'in' && e.msg?.type === 'user')
    .map((e: any) => {
      const c = e.msg.message?.content;
      return typeof c === 'string' ? c : (c ?? []).map((b: any) => b.text ?? '').join('');
    })
    .filter((t) => !TITLE.test(t) && t.trim() !== '/usage');

async function openGeneral(page: Page) {
  await page.locator('.sidebar-title').first().click();
  await settingsEntry(page).click();
  await page.locator('.side-row', { hasText: 'General' }).first().click();
}
const back = (page: Page) => page.locator('.side-row', { hasText: 'Back to app' }).click();

test.describe('fallback order', () => {
  test.use({ harnesses: 'both' });

  test('an overloaded Codex turn goes on along the saved order, says so, and switches back', async ({ page, harness }) => {
    await expect(home(page)).toBeVisible();
    await openGeneral(page);
    const toggle = page.locator('.settings-row', { has: page.getByText('Fallback order', { exact: true }) }).getByRole('switch');
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await expect(page.getByText('First fallback', { exact: true })).toHaveCount(0);
    await toggle.click();
    await chooseSetting(page, 'First fallback', 'Claude Code');
    await expect(page.getByText('Second fallback', { exact: true })).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('fallback-settings.png') });
    await back(page);

    await send(page, 'run the tests');
    await expect(transcript(page).getByText('fake-codex: run the tests', { exact: true })).toBeVisible();
    await expect(notice(page)).toHaveCount(0);

    await send(page, 'OVERLOADED fix the build');
    await expect.poll(() => claudeSent(harness).filter((t) => t.includes('Continue')), { timeout: 30_000 }).toHaveLength(1);
    await expect(notice(page)).toContainText('Codex is overloaded. This chat is on Claude Code.');
    // the switch divider names the same cause, never a usage limit
    await expect(transcript(page).getByText(/Codex is overloaded\. Continued on Claude Code/)).toBeVisible();
    await expect(transcript(page).getByText(/Usage limit reached/)).toHaveCount(0);
    await page.screenshot({ path: test.info().outputPath('fallback-banner.png') });

    await notice(page).getByRole('button', { name: 'Switch back', exact: true }).click();
    await expect(notice(page)).toHaveCount(0);
    await send(page, 'and again');
    await expect.poll(() => codexSent(harness)).toContainEqual(expect.stringContaining('and again'));
    expect(claudeSent(harness).filter((t) => t.includes('and again'))).toHaveLength(0);
  });

  test('with the order off, an overloaded turn stays where it failed', async ({ page, harness }) => {
    await expect(home(page)).toBeVisible();
    await send(page, 'OVERLOADED fix the build');
    await expect(transcript(page).locator('.turn-error')).toContainText('overloaded');
    await page.waitForTimeout(4000);
    expect(claudeSent(harness)).toEqual([]);
    await expect(notice(page)).toHaveCount(0);
  });
});
