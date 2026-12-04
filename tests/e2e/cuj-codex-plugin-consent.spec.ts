// CUJ codex-plugin-consent: a new profile is asked before MoPilot adds its plugins to Codex. Until a yes nothing is
// written there; a no keeps the chat working and leaves the way back on the Plugins page; the yes installs, and the
// next start doesn't ask again.
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect, type Dirs, type Harness } from './fixtures/app';

const home = (page: Page) => page.getByRole('heading', { name: 'What should we build?' });
const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const card = (page: Page) => page.locator('.codex-consent');

/** A profile that was never asked, on a Codex that registers MoPilot's marketplace. */
function unasked(d: Dirs) {
  fs.rmSync(path.join(d.home, '.mopilot', 'plugins', 'agent-consent.json'));
  fs.writeFileSync(path.join(d.codexHome, 'fake-marketplace-add'), '');
}

const writes = (h: Harness) =>
  h
    .codexLog()
    .filter((e) => e.method === 'marketplace/add' || e.method === 'plugin/install')
    .map((e) => e.method);

test.use({ harnesses: 'codex', seed: { files: unasked } });

test('asks before adding plugins to Codex: nothing is written until a yes, and a no can be taken back', async ({ page, harness }, info) => {
  const shot = (name: string) => page.screenshot({ path: info.outputPath(`${name}.png`), animations: 'disabled' });
  await expect(home(page)).toBeVisible();
  await composer(page).fill('hello there');
  await composer(page).press('Enter');
  await expect(page.getByRole('main').getByText(/fake-codex: .*hello there/)).toBeVisible();

  // the question sits above the composer, and Codex has had only reads
  await expect(card(page)).toContainText('Add MoPilot plugins to Codex?');
  await expect(card(page)).toContainText('config.toml');
  expect(writes(harness)).toEqual([]);
  await shot('1-asking');

  // no: the card goes, the chat works on, nothing was written
  await card(page).getByRole('button', { name: 'Don’t add' }).click();
  await expect(card(page)).toHaveCount(0);
  await composer(page).fill('still here');
  await composer(page).press('Enter');
  await expect(page.getByRole('main').getByText(/fake-codex: .*still here/)).toBeVisible();
  expect(writes(harness)).toEqual([]);

  // the Plugins page says they are off and keeps the way back
  await page.getByRole('button', { name: 'Plugins' }).first().click();
  await expect(card(page)).toContainText('Plugins are off in Codex');
  await shot('2-off-on-plugins-page');
  await card(page).getByRole('button', { name: 'Add', exact: true }).click();
  await expect(card(page)).toHaveCount(0);
  await expect.poll(() => writes(harness)).toEqual(['marketplace/add', 'plugin/install']);
  await shot('3-added');

  // the answer is kept: the next start doesn't ask
  await harness.relaunch();
  await expect(home(harness.page)).toBeVisible();
  await harness.page.getByRole('button', { name: 'Plugins' }).first().click();
  await expect(harness.page.locator('.page-title')).toHaveText('Plugins');
  await expect(harness.page.locator('.plugin-card').first()).toBeVisible();
  await expect(card(harness.page)).toHaveCount(0);
});
