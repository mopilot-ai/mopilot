// A design is shown as it is made, on both harnesses: once the agent checks it with design_check, its first page opens in the file pane beside the chat (rendered, not as source), without the agent also calling show_pane.
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect, type Harness } from './fixtures/app';
import { openHarnessList } from './fixtures/harnessPicker';

const home = (page: Page) => page.getByRole('heading', { name: 'What should we build?' });
const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const transcript = (page: Page) => page.getByRole('main');
const sidebar = (page: Page) => page.getByRole('complementary');

interface Way {
  who: 'Codex' | 'Claude Code';
  model: string;
}
const CODEX: Way = { who: 'Codex', model: 'Fake Model One' };
const CLAUDE: Way = { who: 'Claude Code', model: 'Fake Sonnet' };

async function pick(page: Page, w: Way) {
  await openHarnessList(page);
  await page.locator('.hp-harnesses .hp-row', { hasText: w.who }).click();
  await page.locator('.hp-models .menu-item', { hasText: w.model }).click();
  await page.keyboard.press('Escape');
}

/** A project folder holding a design the agent wrote: design.json and its first page (the first one listed is missing). */
async function addProject(h: Harness) {
  const folder = path.join(h.dir, 'home', 'work', 'shop');
  const site = path.join(folder, 'designs', 'pricing');
  fs.mkdirSync(site, { recursive: true });
  fs.writeFileSync(
    path.join(site, 'design.json'),
    JSON.stringify({ v: 1, type: 'design', title: 'Pricing', pages: ['gone.html', 'index.html'], designSystems: [] }),
  );
  fs.writeFileSync(path.join(site, 'index.html'), '<!doctype html><title>Pricing</title><main><h1>Pricing preview</h1></main>');
  await h.app.evaluate(({ dialog }, f) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [f] })) as any;
  }, folder);
  await sidebar(h.page).getByRole('button', { name: 'Add new project' }).click();
  await expect(sidebar(h.page).locator('.project-row', { hasText: 'shop' })).toBeVisible();
}

async function journey(page: Page, harness: Harness, w: Way) {
  await expect(home(page)).toBeVisible();
  await addProject(harness);
  await expect(page.getByRole('button', { name: 'Change project: shop' })).toBeVisible();
  await pick(page, w);
  // the narrowest window the runners have, with the side pane open
  await page.setViewportSize({ width: 1024, height: 682 });
  await composer(page).fill(`CUCALL design_check ${JSON.stringify({ path: 'designs/pricing' })}`);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  // the fakes echo the tool's result: the check answered
  await expect(transcript(page)).toContainText('Design "Pricing" (design, 2 pages).');
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);
  // the page beside the chat, rendered
  await expect(page.locator('.tb-tab-list').getByText('index.html', { exact: true })).toBeVisible();
  await expect(page.locator('.side-pane .file-preview-head')).toContainText('index.html');
  await expect(
    page.frameLocator('.preview-generation:not([hidden]) iframe[title="HTML preview"]').getByRole('heading', { name: 'Pricing preview' }),
  ).toBeVisible();
  await page.screenshot({ path: test.info().outputPath(`design-preview-${w.who === 'Codex' ? 'codex' : 'claude'}.png`) });
}

test.use({ harnesses: 'both' });

test('design_check on Codex shows the design’s first page beside the chat', async ({ page, harness }) => {
  await journey(page, harness, CODEX);
});

test('design_check on Claude Code shows the design’s first page beside the chat', async ({ page, harness }) => {
  await journey(page, harness, CLAUDE);
});
