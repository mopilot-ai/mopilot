// The dialogs the composer opens take the keyboard: Escape closes the dialog and nothing else, and typing never reaches the box behind it.
// e2e-covers: src/components/ui/Modal.tsx src/components/composer/SketchPad.tsx src/components/composer/ComposerAttachments.tsx
import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from './fixtures/app';

test.use({ harnesses: 'codex', seed: { uiState: { prefs: { defaultHarness: 'codex' } } } });

test('Escape on a composer dialog closes it without stopping the running turn', async ({ page, harness }) => {
  const box = page.getByRole('textbox', { name: 'Message', exact: true });
  const log = path.join(harness.dir, 'fake-codex.jsonl');
  const stop = page.getByRole('button', { name: 'Stop', exact: true });
  const interrupts = () => harness.codexLog().filter((e) => e.method === 'turn/interrupt').length;
  fs.writeFileSync(`${log}.hold-next`, '');
  await box.fill('keep working');
  await box.press('Enter');
  await expect(stop).toBeVisible();

  // /sketch is typed in the box, which keeps the focus unless the dialog takes it
  await box.fill('/sketch');
  await box.press('Enter');
  const sketch = page.locator('.sketch');
  await expect(sketch).toBeVisible();
  await page.keyboard.type('behind');
  await expect(box).toHaveText('');
  await page.keyboard.press('Escape');
  await expect(sketch).toHaveCount(0);
  await expect(stop).toBeVisible();
  expect(interrupts()).toBe(0);
  await expect(box).toBeFocused();

  // a dialog opened from the + menu
  await page.getByRole('button', { name: 'Add files and more' }).click();
  await page.locator('.add-panel-item', { hasText: 'Record a skill' }).click();
  const record = page.locator('.dialog', { hasText: 'Record a skill' });
  await expect(record).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(record).toHaveCount(0);
  await expect(stop).toBeVisible();
  expect(interrupts()).toBe(0);

  // a pasted picture's thumbnail opens the preview, whose Escape is its own too
  await box.evaluate((el) => {
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const data = new DataTransfer();
    data.items.add(new File([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], 'shot.png', { type: 'image/png' }));
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await page.locator('.composer .attachment img').click();
  const preview = page.locator('.lightbox');
  await expect(preview).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(preview).toHaveCount(0);
  expect(interrupts()).toBe(0);
  // with a picture in the box the button is Send: without it, Stop is back, so the turn is still running
  await page.locator('.composer .attachment-remove').click();
  await expect(stop).toBeVisible();
  fs.writeFileSync(`${log}.release`, '');
});

test('Enter and Escape in a dialog leave the approval card behind it unanswered', async ({ page, harness }) => {
  const box = page.getByRole('textbox', { name: 'Message', exact: true });
  await box.fill('APPROVECMD');
  await box.press('Enter');
  const card = page.locator('.approval-card');
  await expect(card).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('open-bug-report', { detail: { threadId: null } })));
  const dialog = page.getByRole('dialog', { name: 'Report a bug' });
  await expect(dialog).toBeVisible();
  await dialog.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(card).toBeVisible();
  expect(harness.codexLog().filter((e) => (e as any).result?.decision)).toEqual([]);
  // the card still answers once the dialog is gone
  await card.getByRole('button', { name: /^Deny/ }).click();
  await expect(card).toHaveCount(0);
});
