// Settings in the real app: no page squeezes, clips or leaves a control unnamed, every search word lands on its row,
// and Escape and the number fields behave. Against both fakes.
// e2e-runner: nightly
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { settingsEntry, settingsLabel } from './fixtures/settings';
import { sizeViewport } from './fixtures/window';
import { keywordsOn } from '../../src/lib/settingsSearch';

test.use({ harnesses: 'both' });

const PAGES = [
  'general',
  'appearance',
  'mini',
  'shortcuts',
  'privacy',
  'computer',
  'computer-history',
  'computer-access',
  'browser',
  'voice',
  'git',
  'archived',
  'labs',
  'about',
];

async function openSettings(page: Page) {
  await page.locator('.sidebar-title').first().click();
  await settingsEntry(page).click();
  await expect(page.locator('.settings-nav .side-row').first()).toBeVisible();
}

async function openPage(page: Page, id: string) {
  await page.locator('.settings-nav .side-row', { has: page.getByText(settingsLabel(id), { exact: true }) }).click();
  await expect(page.locator('.settings-title')).toHaveText(settingsLabel(id));
  // the rows that wait for main
  await page.waitForTimeout(700);
}

// a select's trigger by its class word: it may cut its value short, so it is left out of the clipped buttons
const SELECT = '[class~="select-btn"]';

/** What on a page is squeezed, clipped, unnamed or scrolls sideways. */
const survey = (page: Page) =>
  page.evaluate((SELECT) => {
    const root = document.querySelector<HTMLElement>('.settings-page')!;
    const nameOf = (el: Element) =>
      (el.getAttribute('aria-label') || el.textContent?.trim() || el.getAttribute('placeholder') || el.getAttribute('title') || '').slice(
        0,
        60,
      );
    const rowOf = (el: Element) => el.closest('.settings-row')?.querySelector('.settings-row-title')?.textContent?.slice(0, 60) ?? '';
    const problems: string[] = [];
    if (root.scrollWidth > root.clientWidth + 1) problems.push(`sideways scroll ${root.scrollWidth - root.clientWidth}px`);
    for (const el of root.querySelectorAll<HTMLElement>('.settings-row-text')) {
      const w = el.getBoundingClientRect().width;
      if (el.offsetParent && w < 180) problems.push(`narrow text ${Math.round(w)}px: ${el.textContent?.slice(0, 50)}`);
    }
    for (const el of root.querySelectorAll<HTMLElement>(`button:not(${SELECT}):not(.side-row)`)) {
      if (el.offsetParent && el.clientWidth && el.scrollWidth > el.clientWidth + 2) problems.push(`clipped button: ${nameOf(el)}`);
      if (el.offsetParent && el.getBoundingClientRect().height > 48 && el.matches('.btn-pill, .btn'))
        problems.push(`wrapped button: ${nameOf(el)}`);
    }
    for (const group of root.querySelectorAll('.settings-group')) {
      const title = group.querySelector('.settings-group-title')?.textContent?.trim();
      const rows = group.querySelectorAll('.settings-row-title');
      if (title && rows.length === 1 && rows[0].textContent?.trim() === title) problems.push(`title repeats its only row: ${title}`);
    }
    for (const el of root.querySelectorAll('button, input, select, textarea')) {
      if (!(el as HTMLElement).offsetParent) continue;
      const labelled = nameOf(el) || el.closest('label') || el.getAttribute('role') === 'switch';
      if (!labelled) problems.push(`unnamed ${el.tagName.toLowerCase()} in row "${rowOf(el)}"`);
    }
    return problems;
  }, SELECT);

test('every page: nothing squeezed, clipped or unnamed at both window sizes', async ({ page, harness }) => {
  test.setTimeout(240_000);
  await openSettings(page);
  const problems: string[] = [];
  for (const id of PAGES) {
    if (!(await page.locator('.settings-nav .side-row', { has: page.getByText(settingsLabel(id), { exact: true }) }).count())) continue;
    for (const [width, height] of [
      [1024, 682],
      [1440, 900],
    ]) {
      await sizeViewport(page, harness, width, height);
      await openPage(page, id);
      const found = await survey(page);
      for (const p of found) problems.push(`${id} @${width}: ${p}`);
    }
  }
  for (const p of problems) console.log(`PROBLEM\t${p}`);
  expect(problems).toEqual([]);
});

// words that name a page rather than one setting on it, or a row that draws only once there is something to show
const PAGE_WORDS = new Set([
  'Floating window',
  'Hotkeys',
  'Key bindings',
  'Experimental',
  'Beta',
  'Bots',
  'Early access',
  'Archive',
  'Restore chats',
  'Computer control',
  'Remote',
  'Revoke',
]);

test('every search word of these pages lands on its setting', async ({ page }) => {
  test.setTimeout(420_000);
  await openSettings(page);
  const search = page.getByRole('textbox', { name: 'Search settings', exact: true });
  const lost: string[] = [];
  const words = keywordsOn(process.platform);
  for (const id of PAGES) {
    // the helper is macOS's: elsewhere these pages say it is unavailable and draw no rows
    if (process.platform !== 'darwin' && id.startsWith('computer')) continue;
    for (const word of words[id] ?? []) {
      if (PAGE_WORDS.has(word)) continue;
      await search.fill(word);
      const hit = page.locator('.settings-nav .side-row.has-hint', {
        has: page.locator('.side-row-label', { hasText: settingsLabel(id) }),
      });
      // a page found by its name shows no hint and lands at its top
      if (!(await hit.count())) continue;
      await hit.first().click();
      try {
        await expect(page.locator('.settings-page .settings-row-found')).toBeVisible({ timeout: 3000 });
      } catch {
        lost.push(`${id}: ${word}`);
      }
      // the sidebar lists pages again, to leave this one so the next hit draws its page afresh
      await search.fill('');
      await page.locator('.settings-nav .side-row', { has: page.getByText(settingsLabel('labs'), { exact: true }) }).click();
      await expect(page.locator('.settings-title')).toHaveText(settingsLabel('labs'));
    }
  }
  expect(lost).toEqual([]);
});

test('fields: Escape clears a search, then leaves Settings; a half-typed number is not used', async ({ page }) => {
  await openSettings(page);
  const search = page.getByRole('textbox', { name: 'Search settings', exact: true });
  await search.fill('queue');
  await search.press('Escape');
  await expect(search).toHaveValue('');
  await openPage(page, 'shortcuts');
  const shortcuts = page.getByRole('textbox', { name: 'Search shortcuts' });
  await shortcuts.fill('zzzz');
  await expect(page.getByText('No shortcuts match')).toBeVisible();
  await shortcuts.press('Escape');
  await expect(shortcuts).toHaveValue('');
  await openPage(page, 'git');
  const keep = page.getByRole('spinbutton', { name: 'Worktrees to keep' });
  await keep.fill('');
  await expect(keep).toHaveValue('');
  await keep.pressSequentially('3');
  await keep.press('Enter');
  await openPage(page, 'labs');
  await openPage(page, 'git');
  await expect(page.getByRole('spinbutton', { name: 'Worktrees to keep' })).toHaveValue('3');
  await page.locator('.settings-title').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('.settings-nav')).toHaveCount(0);
});
