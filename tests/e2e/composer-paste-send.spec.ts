// A message with a pasted text goes out when the agent's capabilities are read again while its file is looked up (main says so whenever an account, a flag or a machine changes).
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { SYSTEM_THEME } from './fixtures/shoot';

test.use({
  harnesses: 'both',
  seed: { uiState: SYSTEM_THEME },
  mainRequire: [path.join(__dirname, 'fixtures', 'caps-notice-hook.cjs')],
});

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
type Notice = { armed: boolean; given: number };

test('Enter on a pasted text is not lost when the capabilities change during its lookup', async ({ page, harness }) => {
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  await composer(page).focus();
  await page.evaluate(
    (text) => {
      const data = new DataTransfer();
      data.setData('text/plain', text);
      document.activeElement?.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    },
    'x'.repeat(40 * 1024),
  );
  await expect(page.locator('.attachment .attachment-name')).toHaveText(['Pasted text · 40 KB']);
  await composer(page).fill('read this');
  await harness.app.evaluate(() => void ((global as unknown as { __capsNotice: Notice }).__capsNotice.armed = true));
  await composer(page).press('Enter');
  await expect(page.locator('.user-message .mention-chip.file')).toHaveText('Pasted text · 40 KB');
  await expect(page.locator('.user-message')).toHaveCount(1);
  await expect(page.locator('.user-message')).toContainText('read this');
  expect(await harness.app.evaluate(() => (global as unknown as { __capsNotice: Notice }).__capsNotice.given)).toBe(1);
});
