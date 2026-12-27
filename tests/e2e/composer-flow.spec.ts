// Composer flow: a draft is stashed and restored (text, a picture, six entries, the empty list), queued messages are joined by Send all, and the effort keys open the picker and step the model button; screenshots in both themes, at the usual size and at 1024x682.
// e2e-covers: src/components/composer/ComposerStash.tsx src/components/composer/queueSend.ts src/components/ui/useEffortKeys.ts
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { SYSTEM_THEME, shootBoth } from './fixtures/shoot';

test.use({
  harnesses: 'codex',
  seed: { uiState: { ...SYSTEM_THEME, prefs: { ...SYSTEM_THEME.prefs, defaultHarness: 'codex', followUp: 'queue', sendWith: 'enter' } } },
});

/** The composer keys' modifier: ⌃⇧ on macOS, Alt+Shift elsewhere (shared/shortcuts.mjs). */
const MOD = process.platform === 'darwin' ? 'Control+Shift' : 'Alt+Shift';

/** A paste of one 1x1 PNG into the message box, as a copied screenshot arrives. */
const pastePicture = (page: Page) =>
  page.getByRole('textbox', { name: 'Message', exact: true }).evaluate((box) => {
    const bytes = Uint8Array.from(
      atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='),
      (c) => c.charCodeAt(0),
    );
    const data = new DataTransfer();
    data.items.add(new File([bytes], 'screenshot.png', { type: 'image/png' }));
    box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });

test('stash a draft, restore it, join the queue with Send all, and step effort by key', async ({ page, harness }) => {
  // a shot waits for the toasts to fade, so they never sit over the picture
  const shoot = async (name: string) => {
    await expect(page.locator('.toast')).toHaveCount(0, { timeout: 15_000 });
    await shootBoth(page, harness.app, name);
  };
  const input = page.getByRole('textbox', { name: 'Message', exact: true });
  const log = path.join(harness.dir, 'fake-codex.jsonl');
  const badge = page.getByRole('button', { name: 'Stashed prompts' });
  const items = page.locator('.stash-item');
  test.info().annotations.push({ type: 'note', description: 'Fake Codex only; nothing here talks to a real agent.' });

  // text only: parked, listed, put back
  await input.fill('a draft worth keeping');
  await input.press(`${MOD}+S`);
  await expect(input).toHaveText('');
  await expect(badge).toBeVisible();
  await badge.click();
  await expect(items).toHaveCount(1);
  await shoot('stash-text');
  await page.locator('.stash-item [role="menuitem"]').click();
  await expect(input).toHaveText('a draft worth keeping');
  await expect(badge).toHaveCount(0);

  // with a picture: the picture comes back with it
  await input.fill('look at this');
  await pastePicture(page);
  await expect(page.locator('.attachment.image')).toHaveCount(1);
  await input.press(`${MOD}+S`);
  await expect(input).toHaveText('');
  await badge.click();
  await expect(items.first()).toContainText('1 attached');
  await shoot('stash-picture');
  await page.locator('.stash-item [role="menuitem"]').first().click();
  await expect(input).toHaveText('look at this');
  await expect(page.locator('.attachment.image')).toHaveCount(1);
  await page.locator('.attachment-remove').click();

  // six entries
  for (const n of [1, 2, 3, 4, 5, 6]) {
    await input.fill(`Prompt number ${n}: write the migration for table ${n}`);
    await input.press(`${MOD}+S`);
    await expect(input).toHaveText('');
  }
  await badge.click();
  await expect(items).toHaveCount(6);
  await shoot('stash-six');
  await page.keyboard.press('Escape');

  // the empty list says how to fill it
  await badge.click();
  for (let left = 6; left > 0; left--) await items.first().getByRole('button', { name: 'Delete stashed prompt' }).click();
  await expect(items).toHaveCount(0);
  await shoot('stash-empty');
  await page.keyboard.press('Escape');

  // Send all joins what waits, in order
  await input.fill('');
  fs.writeFileSync(`${log}.hold-next`, '');
  await input.fill('Keep working');
  await input.press('Enter');
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
  const rows = page.getByRole('list', { name: 'Queued messages' }).getByRole('listitem');
  for (const [index, text] of ['alpha', 'bravo'].entries()) {
    await input.fill(text);
    await input.press('Enter');
    await expect(rows).toHaveCount(index + 1);
  }
  await shoot('send-all');
  await page.setViewportSize({ width: 1024, height: 682 });
  await expect(page.getByRole('button', { name: 'Send all' })).toBeVisible();
  await shoot('send-all-1024');
  // the stash list at the narrow size too
  await input.fill('a draft at a narrow window');
  await input.press(`${MOD}+S`);
  await badge.click();
  await shoot('stash-text-1024');
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole('button', { name: 'Send all' }).click();
  await expect(rows).toHaveCount(0);
  fs.writeFileSync(`${log}.release`, '');
  await expect.poll(async () => (await page.locator('.user-message').allTextContents()).map((t) => t.trim()).at(-1)).toBe('alpha\n\nbravo');

  // the effort keys: the picker opens by key, and lowering from Medium (this model's top level) changes the model button
  await input.press(`${MOD}+E`);
  await expect(page.locator('.effort-pop')).toBeVisible();
  await shoot('effort-picker');
  await page.keyboard.press('Escape');
  const model = page.getByRole('button', { name: /model/i }).first();
  const before = await model.textContent();
  await input.press(`${MOD}+,`);
  await expect.poll(() => model.textContent()).toContain('Low');
  expect(before).toContain('Medium');
  await shoot('effort-lowered');
});
