// The dialogs the composer opens take the keyboard: Escape closes the dialog and nothing else, and typing never reaches the box behind it.
// e2e-covers: src/components/ui/Modal.tsx src/lib/dialogKeys.ts src/components/composer/SketchPad.tsx src/components/composer/ComposerAttachments.tsx src/components/composer/SparseChip.tsx
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { addProject } from './fixtures/addProject';
import { test, expect, sendAppCommand, type Harness } from './fixtures/app';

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

/** A git project on the new-chat page with Worktree on, its side pane open, and its sparse checkout menu's New preset dialog. */
async function sparseDialog(harness: Harness) {
  const { page, app, dir } = harness;
  const repo = path.join(dir, 'home', 'work', 'mono');
  fs.mkdirSync(repo, { recursive: true });
  fs.writeFileSync(path.join(repo, 'README.md'), 'mono');
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo });
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('-c', 'user.name=e2e', '-c', 'user.email=e2e@example.com', 'commit', '-q', '-m', 'init');
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as any;
  }, repo);
  await addProject(page, 'mono');
  await page.locator('label.ctx-check', { hasText: 'Worktree' }).click();
  await sendAppCommand(harness, 'open-changes');
  await expect(page.locator('.changes-pane')).toBeVisible();
  await page.getByRole('button', { name: 'Checkout: Full checkout', exact: true }).click();
  await page.getByRole('menuitem', { name: 'New preset…' }).click();
  const dialog = page.getByRole('dialog', { name: 'New sparse preset' });
  await expect(dialog.getByRole('textbox', { name: 'Name' })).toBeFocused();
  return dialog;
}

test('Escape is the open dialog’s: also once the button that was pressed is switched off, and nothing behind it hears the key', async ({
  page,
  harness,
}) => {
  const dialog = await sparseDialog(harness);
  // a pane that was closed slides away for half a second, so being on the page is not yet having stayed
  const stays = async () => {
    await expect(page.locator('.side-pane')).not.toHaveClass(/\bleaving\b/);
    await expect(page.locator('.changes-pane')).toBeVisible();
  };
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await stays();

  await page.getByRole('button', { name: 'Checkout: Full checkout', exact: true }).click();
  await page.getByRole('menuitem', { name: 'New preset…' }).click();
  // Save is off while main looks at the preset, which leaves the keyboard on nothing when the refusal comes
  await dialog.getByRole('button', { name: 'Save preset' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Name is required.');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await stays();
});
