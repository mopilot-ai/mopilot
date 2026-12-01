// What the MoMo journey specs share: opening MoMo on one of the scripted home's scenarios, the dev bridge calls that make the home refuse, hold or answer a turn (each is a hard failure when missing), and a second client window.
import type { ElectronApplication, Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { momoRow } from './momo';

export const views = (page: Page) => page.getByRole('navigation', { name: 'MoMo views' });
export const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });
export const pill = (page: Page, machine: string) => button(page, `Runs on ${machine}`);

/** One of the dev bridge's calls to the scripted home. A build without the call, without the scripted home or outside a dev run answers false: the journey fails, it is never skipped. */
export async function dev(page: Page, call: 'devScenario' | 'devRefuse' | 'devRelease' | 'devTurnAnswer', ...args: unknown[]) {
  const ok = await page.evaluate(([c, a]) => (window as any).native.momoHome[c as string]?.(...(a as unknown[])), [call, args] as const);
  expect(ok, `native.momoHome.${call} answered true (a dev run on a build with the scripted home)`).toBe(true);
}

/** The scripted home refuses the NEXT intent of this kind, once, with its cause and the fix the screen offers. */
export const refuse = (page: Page, kind: string, cause: string, fix?: string, fixLabel?: string) =>
  dev(page, 'devRefuse', kind, cause, fix, fixLabel);

/** Opens MoMo in this window and puts the scripted home in a scenario; the home answers, the page draws it. */
export async function openMomo(page: Page, scenario: string) {
  // a dev run keeps today's pages unless the switch asks for the home main serves; the switch is read when the window loads, so it is set and the window reloads (later windows share the stored switch)
  await page.evaluate(() => localStorage.setItem('momo.homeUi', 'ipc'));
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Message', exact: true }).first()).toBeVisible();
  if (
    !(await page.locator('[data-momo-home]').isVisible()) &&
    !(await page.getByRole('heading', { name: 'Where should MoMo live?' }).isVisible())
  )
    await momoRow(page).click();
  await expect(views(page).or(page.getByRole('heading', { name: 'Where should MoMo live?' }))).toBeVisible({ timeout: 30_000 });
  await dev(page, 'devScenario', scenario);
}

/** A second device: another window of the app on the same home (the home's change reaches every window, and its intents apply to the one home). */
export async function secondClient(app: ElectronApplication, first: Page): Promise<Page> {
  const next = app.waitForEvent('window');
  await first.evaluate(() => (window as any).native.win.open(''));
  const page = await next;
  await page.waitForLoadState('domcontentloaded');
  await expect(page.getByRole('textbox', { name: 'Message', exact: true }).first()).toBeVisible({ timeout: 30_000 });
  await momoRow(page).click();
  await expect(views(page).or(page.getByRole('heading', { name: 'Where should MoMo live?' }))).toBeVisible({ timeout: 30_000 });
  return page;
}

/** Where the Where-MoMo-runs list moves MoMo to a machine. */
export async function moveTo(page: Page, from: string, machine: string) {
  await pill(page, from).click();
  await page
    .getByRole('dialog', { name: 'Where MoMo runs' })
    .getByRole('listitem')
    .filter({ hasText: machine })
    .getByRole('button')
    .click();
}
