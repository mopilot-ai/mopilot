// A paste of 32 KiB or more lands as a "Pasted text" chip; ⌘⇧V pastes it as text; hidden characters are removed with a notice; a chip whose file is gone says so and is not sent.
import fs from 'node:fs';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { SYSTEM_THEME, shootBoth } from './fixtures/shoot';

test.use({ harnesses: 'both', seed: { uiState: SYSTEM_THEME } });

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const chips = (page: Page) => page.locator('.attachment .attachment-name');

async function paste(page: Page, text: string) {
  await composer(page).focus();
  await page.evaluate((t) => {
    const data = new DataTransfer();
    data.setData('text/plain', t);
    document.activeElement?.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
}

test('a large paste becomes a chip, a small one stays text, and hidden characters are removed', async ({ page, harness }) => {
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  await paste(page, 'x'.repeat(40 * 1024));
  await expect(chips(page)).toHaveText(['Pasted text · 40 KB']);
  await expect(composer(page)).toHaveText('');
  await paste(page, 'y'.repeat(40 * 1024));
  await expect(chips(page)).toHaveText(['Pasted text · 40 KB', 'Pasted text 2 · 40 KB']);
  await shootBoth(page, harness.app, 'pasted-text-chips');
  await paste(page, `hello\u200B\u200B there`);
  await expect(composer(page)).toHaveText('hello there');
  await expect(page.getByText('Removed 2 hidden characters (zero-width).')).toBeVisible();
  await shootBoth(page, harness.app, 'hidden-characters-notice');
});

test('the real Command-Shift-V chord pastes thousands of lines inline, at once and as one undo step', async ({ page, harness }) => {
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  const lines = Array.from({ length: 4000 }, (_, i) => (i % 9 === 0 ? '' : i % 5 === 0 ? `  \tindent <&> ${i}` : `line ${i}`));
  const text = `begin\n${lines.join('\n')}\nfinish\n`;
  await harness.app.evaluate(({ clipboard }, t) => clipboard.writeText(t), text);
  await composer(page).focus();
  const started = Date.now();
  await page.keyboard.press('ControlOrMeta+Shift+V');
  await expect(composer(page)).toContainText('finish', { timeout: 5000 });
  expect(Date.now() - started).toBeLessThan(5000);
  await shootBoth(page, harness.app, 'long-plain-paste');
  await expect(chips(page)).toHaveCount(0);
  // the box holds one block a line, each with exactly the characters pasted (empty lines, leading spaces, tabs, markup characters)
  const blocks = await composer(page).evaluate((el) =>
    Array.from(el.childNodes).map((n) => (n.nodeName === 'DIV' ? (n.textContent ?? '') : `#${n.nodeName}`)),
  );
  // (after a final newline the editor keeps its own empty text node and break for the caret)
  expect(blocks.filter((b) => !b.startsWith('#'))).toEqual(text.split('\n'));
  expect(blocks.filter((b) => b.startsWith('#')).length).toBeLessThanOrEqual(2);
  // one undo removes it all
  await page.keyboard.press('ControlOrMeta+Z');
  await expect(composer(page)).not.toContainText('finish');
  await composer(page).press('ControlOrMeta+A');
  await composer(page).press('Delete');
  // a plain Command-V of a text this size is a chip
  await composer(page).press('ControlOrMeta+V');
  await expect(chips(page)).toHaveText([/^Pasted text · \d+ KB$/]);
});

test('a plain paste over 1 MB says so and changes nothing; an attach over 8 MB says so', async ({ page, harness }) => {
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  await harness.app.evaluate(({ clipboard }) => clipboard.writeText('z'.repeat(1024 * 1024 + 1)));
  await composer(page).focus();
  await page.keyboard.press('ControlOrMeta+Shift+V');
  await expect(page.getByText('Too long to paste as text. Press')).toBeVisible();
  await expect(composer(page)).toHaveText('');
  await expect(chips(page)).toHaveCount(0);
  await paste(page, 'q'.repeat(8 * 1024 * 1024 + 1));
  await expect(page.getByText('Too big to attach. Save it as a file and attach that.')).toBeVisible();
  await expect(chips(page)).toHaveCount(0);
});

test('the sent message shows the chip with its size and opens the same preview', async ({ page, harness }) => {
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  await paste(page, `needle-start ${'x'.repeat(40 * 1024)}`);
  await expect(chips(page)).toHaveText(['Pasted text · 40 KB']);
  // the chip in the message field opens the file it holds, before anything is sent
  await page.locator('.composer .attachment-open').click();
  await expect(page.getByText('needle-start').first()).toBeVisible();
  await composer(page).fill('read this');
  await composer(page).press('Enter');
  const sent = page.locator('.user-message .mention-chip.file');
  await expect(sent).toHaveText('Pasted text · 40 KB');
  await shootBoth(page, harness.app, 'sent-pasted-text');
  await sent.click();
  await expect(page.getByText('needle-start').first()).toBeVisible();
  await shootBoth(page, harness.app, 'sent-pasted-text-preview');
});

test('a chip whose file is gone says so, and the message is not sent', async ({ page, harness }) => {
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  await paste(page, 'a'.repeat(40 * 1024));
  await paste(page, 'b'.repeat(40 * 1024));
  await expect(chips(page)).toHaveCount(2);
  const file = await page.locator('.attachment').nth(1).getAttribute('title');
  expect(file).toContain('pasted-text');
  fs.rmSync(file as string);
  // the tray looks again when it changes
  await paste(page, 'c'.repeat(40 * 1024));
  await expect(chips(page)).toHaveText(['Pasted text · 40 KB', 'Pasted text 2 · file missing', 'Pasted text 3 · 40 KB']);
  await shootBoth(page, harness.app, 'pasted-text-missing');
  await composer(page).press('Enter');
  await expect(page.getByText('Pasted text is gone. Remove it and paste again.')).toBeVisible();
  await expect(chips(page)).toHaveCount(3);
  await shootBoth(page, harness.app, 'pasted-text-not-sent');
});
