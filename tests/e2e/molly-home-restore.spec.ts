// A bot's home folder deleted under a running app: the next message in its chat goes through and the folder is back.
import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from './fixtures/app';
import { send } from './fixtures/mm3Journey';

test.use({ harnesses: 'codex', env: { MOPILOT_FLAGS: 'molly=1' } });

test('a message after the bot folder was deleted is sent, not refused', async ({ harness, page }, testInfo) => {
  // the sidebar's one Bots row opens the Bots page; its own nav lists each bot (#6275)
  await page.getByRole('complementary').getByRole('button', { name: 'Bots', exact: true }).click();
  const bots = page.locator('.page-nav-column .sidebar-section[aria-label="Bots"]');
  await bots.getByRole('button', { name: /Molly/ }).first().click();
  await page.getByLabel('Message Molly').fill('What can you help me with?');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('What can you help me with?').first()).toBeVisible();
  const home = path.join(harness.env.HOME, '.mopilot', 'bots', 'molly');
  await expect.poll(() => fs.existsSync(path.join(home, 'SOUL.md'))).toBe(true);
  await expect(page.getByRole('button', { name: 'Stop' })).toHaveCount(0);

  fs.rmSync(path.dirname(home), { recursive: true, force: true });
  await send(page, 'what can you do?');

  await expect.poll(() => fs.existsSync(path.join(home, 'SOUL.md'))).toBe(true);
  await expect(page.getByText('what can you do?').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Stop' })).toHaveCount(0);
  await expect(page.getByText("This chat's folder no longer exists")).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('molly-home-restore.png') });
});
