// MoMo's home surfaces in the e2e specs: opens them on a view the spec sets (the dev switch `momo.homeUi` = ipc), and reloads so no card or form is left open.
import { expect, type Page } from '@playwright/test';
import { momoRow } from './momo';

export const homeViews = (page: Page) => page.getByRole('navigation', { name: 'MoMo views' });
const whereLives = (page: Page) => page.getByRole('heading', { name: 'Where should MoMo live?' });

export async function openHome(page: Page) {
  await expect(page.getByRole('textbox', { name: 'Message', exact: true }).first()).toBeVisible();
  await page.evaluate(() => localStorage.setItem('momo.homeUi', 'ipc'));
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Message', exact: true }).first()).toBeVisible();
  await momoRow(page).click();
  await expect(homeViews(page).or(whereLives(page)).first()).toBeVisible({
    timeout: 30_000,
  });
}

/** Sets what the home answers, then loads the window again. */
export async function showHome(page: Page, view: unknown, tab?: string) {
  await page.evaluate(async (next) => {
    const home = (window as any).native.momoHome;
    await home.devSetView(null);
    await home.devSetView(next);
  }, view);
  await page.reload();
  // the window may come back on MoMo, or on the start page
  const shown = homeViews(page)
    .or(page.getByRole('list', { name: 'Setup steps' }))
    .or(page.locator('[data-momo-home]'));
  await expect(shown.or(momoRow(page)).first()).toBeVisible({
    timeout: 30_000,
  });
  if (!(await shown.first().isVisible())) await momoRow(page).click();
  await expect(shown.first()).toBeVisible();
  if (tab) await homeViews(page).getByRole('button', { name: tab, exact: true }).click();
}
