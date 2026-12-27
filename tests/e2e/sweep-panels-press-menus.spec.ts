// Bug bash: the summary's agent transcripts, and Try again after a view crashed.
// e2e-runner: nightly
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { chat } from './fixtures/panelSweep';

// newest first
const chatRow = (page: Page, nth: number) => page.getByRole('complementary').locator('[data-sidebar-chat]').nth(nth);

test('sweep: the summary’s Agent transcripts opens, and a row opens the agent’s transcript', async ({ page }) => {
  // SPAWN_TWO is one spawn of two agents: the task list keys the first, so the second is listed by its recorded link
  await chat(page, 'check it SPAWN_TWO');
  const card = page.locator('details.summary-agent-transcripts');
  // the summary is open beside a chat unless closed
  await expect(page.locator('.summary-panel')).toBeVisible();
  await expect(card).toBeVisible();
  await card.locator('summary').click();
  await expect(card).toHaveAttribute('open', '');
  // the second of the two agents: the task list shows the other
  await card.getByRole('button', { name: 'Agent 2' }).click();
  await expect(page.locator('.side-pane')).toContainText('fake-codex sub-agent: the tests pass');
});

test('sweep: Try again draws a view again after it crashed while drawing', async ({ page }) => {
  await chat(page, 'a chat with the ZEBRAFISH word');
  await page.getByRole('button', { name: 'New chat', exact: true }).first().click();
  await expect(page.locator('.conn-error')).toHaveCount(0);
  // a fault in drawing, for as long as the flag is up: the next draw of that text throws
  await page.evaluate(() => {
    (window as any).__crash = true;
    const strings = String.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
    for (const name of ['replace', 'split', 'slice', 'trim', 'match']) {
      const real = strings[name];
      strings[name] = function (this: string, ...args: unknown[]) {
        if ((window as any).__crash && String(this).includes('ZEBRAFISH')) throw new Error('drawing failed for the sweep');
        return real.apply(this, args);
      };
    }
  });
  await chatRow(page, 0).click();
  await expect(page.getByText(/^Something went wrong/)).toBeVisible();
  await page.evaluate(() => void ((window as any).__crash = false));
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(page.getByText(/^Something went wrong/)).toHaveCount(0);
  await expect(page.getByRole('main').getByText('a chat with the ZEBRAFISH word', { exact: true }).first()).toBeVisible();
});
