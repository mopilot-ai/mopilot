// The presses the other journeys leave out on the full pages: find, filter and delete a scheduled task, the code review menu, open on GitHub, refresh issues, and the skill and plugin searches.
// e2e-covers: src/components/pages/scheduled/ScheduledNav.tsx src/components/pages/scheduled/TaskDetail.tsx src/components/pages/Review.tsx src/components/pages/Issues.tsx src/components/skills/AllSkills.tsx src/components/skills/SkillDetailDialog.tsx src/components/plugins/StorePage.tsx
// e2e-runner: nightly
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect, type Dirs } from './fixtures/app';
import { captureExternal } from './fixtures/externalUrls';
import { fakeGhBin, PR_URL } from './fixtures/fakeGh';
import { withPath } from './fixtures/nodeCommand';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-gh-more-'));
const { dir: BIN, log } = fakeGhBin(DIR, {});

function seedMarketplace(d: Dirs) {
  const write = (file: string, text: string) => {
    const at = path.join(d.home, 'acme-market', file);
    fs.mkdirSync(path.dirname(at), { recursive: true });
    fs.writeFileSync(at, text);
  };
  write(
    '.claude-plugin/marketplace.json',
    JSON.stringify({ name: 'acme', plugins: [{ name: 'notes-kit', description: 'Keeps your notes tidy.', source: './notes-kit' }] }),
  );
  write('notes-kit/.claude-plugin/plugin.json', JSON.stringify({ name: 'notes-kit', version: '1.0.0', description: 'Keeps notes.' }));
  write('notes-kit/skills/tidy/SKILL.md', '---\nname: tidy\ndescription: Tidy notes\n---\nTidy them all.');
}

test.use({ harnesses: 'claude', seed: { files: seedMarketplace }, shellPath: [BIN], env: { PATH: withPath([BIN]) } });

const searches = () =>
  fs
    .readFileSync(log, 'utf8')
    .split('\n')
    .filter((l) => l.startsWith('["search","issues"')).length;

const fromSidebarMenu = async (page: Page, name: string) => {
  await page.locator('.sidebar-title').click();
  await page.getByRole('menuitem', { name, exact: true }).click();
};

test('sweep-work: a scheduled task is found, filtered, and deleted only after a yes', async ({ page }) => {
  test.setTimeout(180_000);
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  await page.getByRole('button', { name: 'Scheduled' }).first().click();
  await page.locator('.sched-template', { hasText: 'Weekly finances update' }).click();
  const dialog = page.getByRole('dialog', { name: 'Schedule a task' });
  await dialog.getByPlaceholder('Instructions...').fill('sweep delete me');
  await dialog
    .getByRole('button', { name: /^Save|Create|Schedule$/ })
    .last()
    .click();
  const row = page.locator('.sched-row', { hasText: 'Weekly finances update' });
  await expect(row).toBeVisible();

  await page.getByRole('button', { name: 'Search', exact: true }).last().click();
  const search = page.getByPlaceholder('Search tasks');
  await search.fill('zzz');
  await expect(page.getByText('No scheduled tasks')).toBeVisible();
  await search.fill('finances');
  await expect(row).toBeVisible();

  const filter = async (name: string) => {
    await page.getByRole('button', { name: 'Filter', exact: true }).click();
    await page.getByRole('menuitemcheckbox', { name, exact: true }).click();
  };
  await filter('Paused');
  await expect(row).toHaveCount(0);
  await filter('Active');
  await expect(row).toBeVisible();
  await filter('All tasks');

  await row.click();
  const remove = async (yes: boolean) => {
    page.once('dialog', (d) => void (yes ? d.accept() : d.dismiss()));
    await page.getByRole('button', { name: 'Task actions' }).click();
    await page.getByRole('menuitem', { name: 'Delete' }).click();
  };
  await remove(false);
  await expect(row).toBeVisible();
  await remove(true);
  await expect(row).toHaveCount(0);
});

test('sweep-work: the review menu, open on GitHub and refreshing issues', async ({ page, harness }) => {
  test.setTimeout(180_000);
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  const opened = await captureExternal(harness);
  await fromSidebarMenu(page, 'Code Review');
  await page.locator('.review-pr-row', { hasText: 'Fix the parser' }).click();
  await page.getByRole('button', { name: /Open on GitHub/ }).click();
  await expect.poll(opened).toContain(PR_URL);
  const menu = async (name: string) => {
    await page.getByRole('button', { name: 'Code review options' }).click();
    await page.getByRole('menuitem', { name, exact: true }).click();
  };
  await menu('Refresh');
  await menu('Review local changes');
  await expect(page.getByRole('button', { name: 'Start review' })).toBeVisible();
  await page.getByRole('button', { name: 'Back to chats' }).click();

  await fromSidebarMenu(page, 'Issues');
  await expect(page.locator('.review-pr-row', { hasText: 'Parser crashes' })).toBeVisible({ timeout: 30_000 });
  const before = searches();
  await page.getByRole('button', { name: 'Refresh issues' }).click();
  await expect.poll(searches).toBeGreaterThan(before);
});

test('sweep-work: plugin and skill search, and a skill’s detail closes on Escape', async ({ page, harness }) => {
  test.setTimeout(180_000);
  await page.getByRole('button', { name: 'Plugins' }).first().click();
  const seg = (name: string) => page.locator('.plugin-store-bar .segmented button', { hasText: name }).click();
  await seg('Discover');
  await page.getByRole('button', { name: 'Add marketplace' }).first().click();
  const add = page.getByRole('dialog', { name: 'Add marketplace' });
  await add.getByLabel('Marketplace source').fill(path.join(harness.env.HOME, 'acme-market'));
  await add.getByLabel('Marketplace source').press('Enter');
  await expect(add).toHaveCount(0);
  const card = page.locator('.plugin-card', { hasText: 'Notes Kit' });
  await page.getByRole('textbox', { name: 'Search plugins' }).fill('zzz');
  await expect(card).toHaveCount(0);
  await page.getByRole('textbox', { name: 'Search plugins' }).fill('notes');
  await card.getByRole('button', { name: 'Install Notes Kit' }).click();
  await page.getByRole('dialog', { name: 'Install Notes Kit' }).getByRole('button', { name: 'Install', exact: true }).click();

  await page.getByRole('button', { name: 'Skills', exact: true }).first().click();
  const skill = page.locator('.plugin-card', { hasText: 'Tidy notes' });
  await expect(skill).toBeVisible({ timeout: 30_000 });
  await page.getByRole('textbox', { name: 'Search skills' }).fill('zzz');
  await expect(skill).toHaveCount(0);
  await page.getByRole('textbox', { name: 'Search skills' }).fill('tidy');
  await skill.click();
  await expect(page.getByRole('dialog')).toContainText('Tidy them all.');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
