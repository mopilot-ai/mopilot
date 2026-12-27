// Bug bash 2026-12-26: MoMo's views, its settings, Quick Chat and Bots measured at the smallest and a wide window: no sideways scroll, squeezed text, narrow field or clipped button.
// e2e-runner: nightly
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { codexCliLogin } from './fixtures/codexAccounts';
import { goToMomoSettings, goToMomoView, openMomo } from './fixtures/momo';
import { pressHides } from './fixtures/pressAway';
import { openSettingsSection } from './fixtures/settings';
import { sizeRealWindow } from './fixtures/window';

const SIZES = [
  [1024, 682],
  [1440, 900],
] as const;

/** What looks broken on screen, one line each. */
const problems = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = [];
    const named = (e: Element) =>
      `${e.tagName.toLowerCase()}.${String((e as HTMLElement).className).slice(0, 40)} "${(e.getAttribute('aria-label') ?? e.textContent ?? '').trim().slice(0, 40)}"`;
    for (const e of document.querySelectorAll<HTMLElement>('body *')) {
      const r = e.getBoundingClientRect();
      if (!r.width || !r.height || getComputedStyle(e).visibility === 'hidden') continue;
      const style = getComputedStyle(e);
      if (/auto|scroll/.test(style.overflowX) && e.scrollWidth > e.clientWidth + 2) out.push(`sideways scroll: ${named(e)}`);
      const field = e.matches('textarea, input:not([type=checkbox]):not([type=radio]):not([type=file])');
      if (field && r.width < 90) out.push(`narrow field ${Math.round(r.width)}px: ${named(e)}`);
      if (e.matches('button') && e.scrollWidth > e.clientWidth + 2 && style.textOverflow !== 'ellipsis')
        out.push(`clipped button: ${named(e)}`);
      const own = [...e.childNodes].some((n) => n.nodeType === 3 && (n.textContent ?? '').trim().length > 20);
      if (own && r.width < 90 && r.height > 60) out.push(`squeezed text ${Math.round(r.width)}px: ${named(e)}`);
      if (r.right > window.innerWidth + 2 && r.left < window.innerWidth && !e.closest('[data-offscreen-ok]'))
        out.push(`past the right edge: ${named(e)}`);
    }
    return [...new Set(out)];
  });

test.use({
  harnesses: 'both',
  env: { MOPILOT_MOMO_DEV: '1', MOPILOT_FLAGS: 'molly=1,momo.routineCards=0' },
  seed: { files: (d) => codexCliLogin(d) },
});

test('MoMo, Quick Chat and Bots fit both window sizes', async ({ page, harness }) => {
  test.setTimeout(300_000);
  const found: string[] = [];
  const look = async (where: string, p: Page = page) => {
    for (const line of await problems(p)) found.push(`${where}: ${line}`);
  };
  await openMomo(page);
  for (const [w, h] of SIZES) {
    await sizeRealWindow(page, harness, w, h);
    for (const view of ['Chat', 'Tasks', 'Memory'] as const) {
      await goToMomoView(page, view);
      await look(`${w} MoMo ${view}`);
    }
    await goToMomoSettings(page, 'Brain');
    for (const tab of ['Brain', 'Routines', 'Sources'] as const) {
      await page
        .getByRole('tab', { name: tab, exact: true })
        .or(page.getByRole('button', { name: tab, exact: true }))
        .first()
        .click();
      await page.waitForTimeout(500);
      await look(`${w} Settings MoMo ${tab}`);
    }
    await openSettingsSection(page, 'mini');
    await look(`${w} Settings Quick Chat`);
    await page.getByRole('button', { name: 'Back to app' }).click();
    const bots = page.getByRole('complementary').getByRole('button', { name: 'Bots', exact: true });
    // Settings was opened from MoMo, whose own column has no Bots row: back to the coding chats first
    if (!(await bots.isVisible())) await page.getByRole('button', { name: 'Back to chats' }).click();
    await bots.click();
    await look(`${w} Bots`);
    // Bots has its own column: back to the coding chats, then MoMo again
    await page.getByRole('button', { name: 'Back to chats' }).click();
    await page.getByRole('complementary').locator('.momo-row').click();
  }
  await page.evaluate(() => (window as any).native.win.mini());
  await expect.poll(() => harness.app.windows().some((x) => x.url().endsWith('#mini'))).toBe(true);
  const mini = harness.app.windows().find((x) => x.url().endsWith('#mini'))!;
  await expect(mini.getByRole('textbox', { name: 'Message', exact: true })).toBeVisible();
  await look('Quick Chat', mini);
  await mini.getByRole('button', { name: 'Ask MoMo' }).click();
  await expect(mini.getByRole('textbox', { name: 'Message MoMo' })).toBeVisible();
  await look('Quick Chat Ask MoMo', mini);
  expect(found).toEqual([]);
});

test.describe('no agent', () => {
  test.use({ harnesses: 'none' });

  test('Quick Chat says no agent is ready and its button opens the agents page', async ({ page, harness }) => {
    await expect(page.locator('body')).toBeVisible();
    await page.evaluate(() => (window as any).native.win.mini());
    await expect.poll(() => harness.app.windows().some((x) => x.url().endsWith('#mini'))).toBe(true);
    const mini = harness.app.windows().find((x) => x.url().endsWith('#mini'))!;
    await expect(mini.getByText('No agent is ready.')).toBeVisible({ timeout: 30_000 });
    await pressHides(mini.getByRole('button', { name: 'Set up an agent' }));
    const miniShown = () =>
      harness.app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().some((w) => w.webContents.getURL().endsWith('#mini') && w.isVisible()),
      );
    await expect.poll(miniShown).toBe(false);
    // the app window shows the way in: Settings' agents page, or the welcome list while nothing can run a chat
    await expect(page.getByText(/All agents|Sign in|Set up|Install/).first()).toBeVisible();
  });
});
