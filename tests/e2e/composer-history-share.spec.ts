// The "Share Computer History" dialog from the + menu: each press is checked by what the dialog or the message shows.
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { stand, sent } from './fixtures/standIpc';

test.use({ harnesses: 'codex' });

const box = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Share Computer History' });
const open = async (page: Page) => {
  await page.getByRole('button', { name: 'Add files and more' }).click();
  await page.locator('.add-panel-item', { hasText: 'Computer History' }).click();
  await expect(dialog(page)).toBeVisible();
};
const state = (enabled: boolean) => ({ ok: true, state: { settings: { enabled } } });

test('off, the dialog opens its settings; on, range and sources shape what is shared', async ({ page, harness }) => {
  await expect(box(page)).toBeVisible();
  await stand(harness, { 'computerHistory:state': state(false) });
  await open(page);
  await dialog(page).getByRole('button', { name: 'Open Computer History settings' }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Computer History' }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Back', exact: true }).click();

  await stand(harness, {
    'computerHistory:state': state(true),
    'computerHistory:memories': {
      ok: true,
      memories: [{ app: 'Notes', bundleId: 'com.example.notes' }],
      text: 'You read the plan',
      block: 'shared-block',
    },
  });
  await expect(box(page)).toBeVisible();
  await open(page);
  await dialog(page).getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog(page)).toHaveCount(0);

  await open(page);
  await expect(dialog(page).locator('.ch-share-preview')).toHaveText('You read the plan');
  const yesterday = dialog(page).getByRole('radio', { name: 'Yesterday' });
  await yesterday.click();
  await expect(yesterday).toHaveAttribute('aria-checked', 'true');
  const notes = dialog(page).getByRole('checkbox', { name: 'Notes' });
  await notes.click();
  await expect(notes).not.toBeChecked();
  // the preview is asked again for what is left checked
  await expect.poll(async () => JSON.stringify((await sent(harness, 'computerHistory:memories')).at(-1))).toContain('"apps":[]');
  await dialog(page).getByRole('button', { name: 'Share with this chat' }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.locator('.composer .attachment', { hasText: 'Computer History · Yesterday' })).toBeVisible();
});
