// Settings in the real app: no page squeezes, clips or leaves a control unnamed, every search word lands on its row,
// and Escape and the number fields behave. Against both fakes.
// e2e-runner: nightly
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { settingsEntry, settingsLabel } from './fixtures/settings';
import { sizeViewport } from './fixtures/window';
import { NAV } from '../../src/lib/settingsNav';
import { keywordsOn, searchSettings } from '../../src/lib/settingsSearch';
import { PAGE_WORDS } from '../support/settingsPageWords';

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
/** The other pages Settings search knows: what they draw follows the agents and the sign-ins there are. */
const AGENT_PAGES = ['accounts', 'harnesses', 'codex', 'claude', 'other-harnesses', 'connections', 'connectors'];
/** The two that Settings lists only for some, so they are not in its own list of pages, and their names. */
const LISTED_FOR_SOME: Record<string, string> = { momo: 'MoMo', superagent: 'Superagent' };
const labelOf = (id: string) => LISTED_FOR_SOME[id] ?? settingsLabel(id);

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

/** The search hit of a page, by the start of its label, which holds the word found too ("Accounts & billing" + "Codex credits"). */
const hitOf = (page: Page, id: string) =>
  page
    .locator('.settings-nav .side-row.has-hint', {
      has: page.locator('.side-row-label', { hasText: new RegExp(`^${labelOf(id)}`) }),
    })
    .first();
const searchField = (page: Page) => page.getByRole('textbox', { name: 'Search settings', exact: true });
const FOUND = '.settings-page .settings-row-found';
/** What a page shows in place of a setting that it cannot have now (src/lib/settingsFocus.ts). */
const INSTEAD = '[data-setting~="instead"]';

/**
 * Presses every search word of these pages as a hit, and returns the ones that are not listed, or after which nothing on the page is
 * marked. `release`: the switches are as people have them; `without`: the page's agent is not installed, so its notice may stand in.
 */
async function lostWords(page: Page, pages: string[], { release = false, without = false } = {}) {
  await openSettings(page);
  const search = searchField(page);
  const lost: string[] = [];
  const words = keywordsOn(process.platform, () => !release);
  for (const id of pages) {
    // the helper is macOS's: elsewhere these pages say it is unavailable and draw no rows
    if (process.platform !== 'darwin' && id.startsWith('computer')) continue;
    const item = NAV.find((n) => n.id === id) ?? { id, label: labelOf(id), group: 'App' };
    for (const word of words[id] ?? []) {
      // a page found by its name shows no hint and lands at its top
      if (PAGE_WORDS.has(word) || !searchSettings([item], word, words)[0].hint) continue;
      await search.fill(word);
      const hit = hitOf(page, id);
      if (!(await hit.count())) {
        lost.push(`${id}: ${word} (not listed)`);
        continue;
      }
      await hit.click();
      try {
        await expect(page.locator(without ? FOUND : `${FOUND}:not(${INSTEAD})`)).toBeVisible({ timeout: 3000 });
      } catch {
        lost.push(`${id}: ${word}`);
      }
      // the sidebar lists pages again, to leave this one so the next hit draws its page afresh
      await search.fill('');
      await page.locator('.settings-nav .side-row', { has: page.getByText(settingsLabel('labs'), { exact: true }) }).click();
      await expect(page.locator('.settings-title')).toHaveText(settingsLabel('labs'));
    }
  }
  return lost;
}

test('every search word of these pages lands on its setting', async ({ page }) => {
  test.setTimeout(420_000);
  expect(await lostWords(page, PAGES)).toEqual([]);
});

test('every search word of the agent, account and connection pages lands on its setting', async ({ page }) => {
  test.setTimeout(420_000);
  const pressed = [...PAGES, ...AGENT_PAGES, ...Object.keys(LISTED_FOR_SOME)];
  expect(Object.keys(keywordsOn(process.platform)).filter((id) => !pressed.includes(id))).toEqual([]);
  expect(await lostWords(page, AGENT_PAGES)).toEqual([]);
});

test.describe('for an account MoMo is allowed for, with Superagent on', () => {
  test.use({ env: { MOPILOT_MOMO_DEV: '1' } });

  test('every search word of their pages lands on its setting', async ({ page }) => {
    test.setTimeout(240_000);
    expect(await lostWords(page, Object.keys(LISTED_FOR_SOME))).toEqual([]);
  });
});

// the specs run with every switch in development on, which draws rows that a release does not have
test.describe('with the switches of a release', () => {
  test.use({ env: { MOPILOT_FLAGS: '{}' } });

  test('every search word that a release offers lands on its setting', async ({ page }) => {
    test.setTimeout(600_000);
    expect(await lostWords(page, [...PAGES, ...AGENT_PAGES], { release: true })).toEqual([]);
  });
});

for (const [missing, installed] of [
  ['claude', 'codex'],
  ['codex', 'claude'],
] as const)
  test.describe(`without ${missing}`, () => {
    test.use({ harnesses: installed });

    test('a search word of its page lands on the setting, or on what says why it is not there', async ({ page }) => {
      test.setTimeout(420_000);
      expect(await lostWords(page, [missing], { without: true })).toEqual([]);
    });
  });

test("a hit opens its own section again after the page's tabs were pressed", async ({ page }) => {
  await openSettings(page);
  for (const [id, word, other] of [
    ['codex', 'Web search', 'Extensions'],
    ['claude', 'CLI location', 'Overview'],
  ]) {
    await searchField(page).fill(word);
    await hitOf(page, id).click();
    await expect(page.locator(FOUND)).toBeVisible();
    await expect(page.locator(FOUND)).toHaveCount(0);
    await page.locator('.settings-tabs').getByText(other, { exact: true }).click();
    await hitOf(page, id).click();
    await expect(page.locator(FOUND)).toBeVisible();
  }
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
