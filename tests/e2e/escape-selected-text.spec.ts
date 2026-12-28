// Escape while words of a reply or lines of a diff are selected puts away their own actions; the side pane stays until the next one.
// e2e-covers: src/components/thread/SelectionToolbar.tsx src/components/diff/DiffCommentSurface.tsx
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { send } from './fixtures/mm3Journey';

test.use({ harnesses: 'codex' });

/** Drags over a line of text as a hand does, which also takes the focus out of the message box (its Escape is its own). */
async function dragOver(page: Page, at: Locator) {
  await at.scrollIntoViewIfNeeded();
  const line = await at.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const { left, right, top, bottom } = range.getClientRects()[0];
    return { left, right, y: (top + bottom) / 2 };
  });
  await page.mouse.move(line.left + 1, line.y);
  await page.mouse.down();
  await page.mouse.move(line.right - 1, line.y, { steps: 5 });
  await page.mouse.up();
}

test('Escape drops the selected words or lines first, and only then closes the side pane', async ({ page }) => {
  const main = page.getByRole('main');
  const pane = page.locator('.side-pane');
  const stays = async () => {
    // a pane that closes stays in the page for its exit, marked as leaving
    await expect(pane).not.toHaveClass(/\bleaving\b/);
    await expect(pane).toBeVisible();
  };
  await send(page, 'EDITFILE please');
  await main
    .locator('.approval-card')
    .getByRole('button', { name: /Allow once/ })
    .click();
  await main.locator('.edited-card').getByRole('button', { name: 'View changes', exact: true }).click();
  await stays();

  await send(page, 'explain the retry loop');
  const reply = main.getByText('fake-codex: explain the retry loop', { exact: true });
  await expect(main.getByRole('button', { name: 'Fork chat from here', exact: true })).toHaveCount(2);
  await dragOver(page, reply);
  const actions = page.getByRole('group', { name: 'Selected text actions' });
  await expect(actions).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(actions).toHaveCount(0);
  await stays();

  await dragOver(page, pane.locator('.idiff-code').filter({ hasText: /\S/ }).first());
  const comment = page.getByRole('button', { name: 'Comment on selected lines' });
  await expect(comment).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(comment).toHaveCount(0);
  await stays();

  await page.keyboard.press('Escape');
  await expect(pane).toHaveCount(0);
});
