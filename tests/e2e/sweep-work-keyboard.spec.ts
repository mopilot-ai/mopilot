// One keyboard pass and one dark pass over the full pages: every control is reached with Tab, and in the dark theme its label stands out from what is behind it.
// e2e-covers: src/components/pages/Scheduled.tsx src/components/pages/Review.tsx src/components/pages/Issues.tsx src/components/pages/scheduled/ScheduledNav.tsx src/components/pages/pullRequest/PrPage.tsx src/components/plugins/StorePage.tsx
// e2e-runner: nightly
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { fakeGhBin } from './fixtures/fakeGh';
import { withPath } from './fixtures/nodeCommand';
import { SYSTEM_THEME } from './fixtures/shoot';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-gh-keys-'));
const { dir: BIN } = fakeGhBin(DIR, {});

test.use({ harnesses: 'both', shellPath: [BIN], env: { PATH: withPath([BIN]) }, seed: SYSTEM_THEME });

const CONTROLS = 'button, a[href], input, textarea, select, summary';

/** The visible, enabled controls of the page that Tab never lands on. */
async function unreached(page: Page) {
  const total = await page.evaluate((selector) => {
    let n = 0;
    for (const el of document.querySelectorAll<HTMLElement>(selector)) {
      const seen = el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && !el.closest('[inert]');
      // a tab or radio that is not the chosen one is reached with the arrow keys
      const roving = el.tabIndex < 0 && !!el.closest('[role="tablist"], [role="radiogroup"], [role="menu"], [role="listbox"]');
      if (seen && !(el as HTMLButtonElement).disabled && !roving) el.dataset.kb = String(n++);
      else delete el.dataset.kb;
    }
    return n;
  }, CONTROLS);
  for (let i = 0; i < total + 20; i++) {
    await page.keyboard.press('Tab');
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.setAttribute('data-kb-hit', ''));
  }
  return page.evaluate(() => {
    const out = [...document.querySelectorAll<HTMLElement>('[data-kb]:not([data-kb-hit])')].map(
      (el) => `${el.tagName}.${el.className} ${el.getAttribute('aria-label') ?? el.textContent?.trim().slice(0, 30)}`,
    );
    for (const el of document.querySelectorAll('[data-kb-hit]')) el.removeAttribute('data-kb-hit');
    return out;
  });
}

/** Labelled buttons whose text is under 3:1 against what is painted behind it. */
const faint = (page: Page) =>
  page.evaluate(() => {
    const paint = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    const rgba = (color: string) => {
      paint.clearRect(0, 0, 1, 1);
      paint.fillStyle = color;
      paint.fillRect(0, 0, 1, 1);
      return [...paint.getImageData(0, 0, 1, 1).data];
    };
    const over = (top: number[], under: number[]) => under.map((u, i) => (i < 3 ? (top[i] * top[3] + u * (255 - top[3])) / 255 : 255));
    const behind = (el: Element | null): number[] =>
      el
        ? over(rgba(getComputedStyle(el).backgroundColor), behind(el.parentElement))
        : rgba(getComputedStyle(document.body).backgroundColor);
    const light = (c: number[]) => {
      const [r, g, b] = c.slice(0, 3).map((v) => (v / 255 <= 0.04 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    return [...document.querySelectorAll<HTMLButtonElement>('button')]
      .filter((el) => !el.disabled && el.textContent?.trim() && el.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
      .map((el) => {
        const bg = behind(el);
        const [a, b] = [light(over(rgba(getComputedStyle(el).color), bg)), light(bg)].sort((x, y) => y - x);
        return { name: el.textContent!.trim().slice(0, 30), ratio: Math.round(((a + 0.05) / (b + 0.05)) * 10) / 10 };
      })
      .filter((el) => el.ratio < 3);
  });

const PAGES: [string, (page: Page) => Promise<void>][] = [
  ['Scheduled', (page) => page.getByRole('button', { name: 'Scheduled' }).first().click()],
  [
    'Pull request',
    async (page) => {
      await page.locator('.sidebar-title').click();
      await page.getByRole('menuitem', { name: 'Code Review' }).click();
      await page.locator('.review-pr-row', { hasText: 'Fix the parser' }).click();
      await expect(page.getByRole('group', { name: 'Pull request status' })).toBeVisible({ timeout: 30_000 });
    },
  ],
  [
    'Issues',
    async (page) => {
      await page.locator('.sidebar-title').click();
      await page.getByRole('menuitem', { name: 'Issues', exact: true }).click();
      await page.locator('.review-pr-row', { hasText: 'Parser crashes' }).click();
      await expect(page.getByText('Seen it too.')).toBeVisible({ timeout: 30_000 });
    },
  ],
  ['Plugins', (page) => page.getByRole('button', { name: 'Plugins' }).first().click()],
];

test('sweep-work: every control is reached with Tab, and reads in the dark', async ({ page }) => {
  test.setTimeout(400_000);
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  await page.emulateMedia({ colorScheme: 'dark' });
  const found: Record<string, unknown> = {};
  for (const [name, open] of PAGES) {
    // a full page replaces the sidebar with its own column: leave it for the chats' one, where the next page is picked
    const back = page.getByRole('button', { name: 'Back to chats' });
    if (await back.isVisible()) await back.click();
    await open(page);
    await page.waitForTimeout(1500);
    const dim = await faint(page);
    const skipped = await unreached(page);
    if (dim.length || skipped.length) found[name] = { dim, skipped };
  }
  console.log('keyboard and dark:', JSON.stringify(found));
  expect(found).toEqual({});
});
