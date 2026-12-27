// A switch tells the person where the conversation goes and, on the divider, what was sent: the chip names the company on the
// one-click path, and the divider opens to the receipt and the exact handoff.
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { shootBoth } from './fixtures/shoot';
import { openHarnessList } from './fixtures/harnessPicker';

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });

test.use({ harnesses: 'both' });

test('switching Codex to Claude Code names the company, then the divider shows what was sent', async ({ harness }) => {
  const page = harness.page;
  await composer(page).fill('first task');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('main').getByText('fake-codex: first task', { exact: true })).toBeVisible();
  await openHarnessList(page);
  await page.locator('.hp-harnesses .hp-row', { hasText: 'Claude Code' }).click();
  await page.locator('.hp-models .menu-item', { hasText: 'Fake Sonnet' }).click();
  await expect(page.locator('.switch-chip')).toContainText('Conversation goes to Anthropic');
  await shootBoth(page, harness.app, 'switch-chip-company');
  await composer(page).fill('second task');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const divider = page.locator('.switch-divider');
  await divider.getByRole('button', { name: 'Details', exact: true }).click();
  await expect(divider.locator('.switch-receipt')).toContainText('Sent: 1 turn');
  await shootBoth(page, harness.app, 'switch-receipt');
  await divider.getByRole('button', { name: 'View handoff', exact: true }).click();
  await expect(divider.locator('.switch-handoff')).toContainText('<sage-handoff from="Codex"');
});
