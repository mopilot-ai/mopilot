// A Claude Code goal turn that ends while a background task still runs (the CI watch that wakes the
// session later): the goal stays active instead of being reported stopped before the task resumes it.
// Runs against fake-claude.mjs (BGWAIT).
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { expectGoalRunning, goalCard, goalPill } from './fixtures/goal';

const home = (page: Page) => page.getByRole('heading', { name: 'What should we build?' });
const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const transcript = (page: Page) => page.getByRole('main');

async function send(page: Page, text: string) {
  await composer(page).fill(text);
  await expect(composer(page)).toHaveText(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
}

test.use({ harnesses: 'claude' });

test('a goal whose turn ends with a background task still running stays active', async ({ page }) => {
  await expect(home(page)).toBeVisible();
  await send(page, '/goal ship every module BGWAIT');
  await expect(await goalCard(page)).toContainText('ship every module BGWAIT');
  // the turn ended at once with no Stop hook, and the background agent it left is still running
  await expect(page.locator('.tasks-count')).toContainText('1 running task');
  await expectGoalRunning(page);
  // past the settlement grace and the transcript flush: still running, not "Stopped"
  await page.waitForTimeout(2_500);
  await expectGoalRunning(page);
  await expect(goalPill(page)).not.toContainText('Stopped');
  await expect(transcript(page).getByText(/Goal stopped before it was met/)).toHaveCount(0);
});
