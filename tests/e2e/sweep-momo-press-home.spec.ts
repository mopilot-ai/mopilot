// Bug bash 2026-12-26: every button of MoMo's home pages is pressed on a populated view, and each press must change what is on screen.
// e2e-runner: nightly
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { codexCliLogin } from './fixtures/codexAccounts';
import { momoRow, momoSetupDone } from './fixtures/momo';
import { pressAll } from './fixtures/pressAll';
import { fixtureView, scenarioView } from '../../src/components/momo/home/homeFixtures';

test.use({
  harnesses: 'claude',
  env: { MOPILOT_MOMO_DEV: '1' },
  seed: { files: (d) => codexCliLogin(d), ...momoSetupDone },
});

const views = (page: Page) => page.getByRole('navigation', { name: 'MoMo views' });

async function openHome(page: Page) {
  await expect(page.getByRole('textbox', { name: 'Message', exact: true }).first()).toBeVisible();
  await page.evaluate(() => localStorage.setItem('momo.homeUi', 'ipc'));
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Message', exact: true }).first()).toBeVisible();
  await momoRow(page).click();
  await expect(
    views(page)
      .or(page.getByRole('heading', { name: 'Where should MoMo live?' }))
      .first(),
  ).toBeVisible({ timeout: 30_000 });
}

/** Sets what the home answers, then loads the window again, so no open card, form or dialog is left. */
async function show(page: Page, view: unknown, tab?: string) {
  await page.evaluate(async (next) => {
    const home = (window as any).native.momoHome;
    await home.devSetView(null);
    await home.devSetView(next);
  }, view);
  await page.reload();
  const home = views(page).or(page.getByRole('heading', { name: 'Where should MoMo live?' }));
  // the window may come back on MoMo, or on the start page
  await expect(home.or(momoRow(page)).first()).toBeVisible({ timeout: 30_000 });
  if (!(await home.first().isVisible())) await momoRow(page).click();
  await expect(home.first()).toBeVisible({ timeout: 30_000 });
  if (tab) await views(page).getByRole('button', { name: tab, exact: true }).click();
}

const full = () => {
  const view = fixtureView();
  view.tasks.forEach((t) => {
    t.startedAt = Date.now() - 60_000;
  });
  return view;
};

const SETUP = ['where', 'google', 'notifications', 'brief', 'ready'];

const SURFACES: [string, () => unknown, string?][] = [
  ['chat', full, 'Chat'],
  ['tasks', full, 'Tasks'],
  ['notes', full, 'Notes'],
  ['rules', full, 'Rules'],
  ['notes, a source signed out', () => scenarioView('source-gone'), 'Notes'],
  ['nothing yet: notes', () => scenarioView('empty'), 'Notes'],
  ['nothing yet: rules', () => scenarioView('empty'), 'Rules'],
  ['asleep', () => scenarioView('asleep')],
  ['not installed', () => scenarioView('not-installed')],
  ['move stuck', () => scenarioView('move-stuck')],
  ...SETUP.map((step): [string, () => unknown] => [
    `setup: ${step}`,
    () => ({ ...scenarioView('first-run'), setup: { step, google: 'idle', notifications: 'unknown' } }),
  ]),
];

for (const [name, view, tab] of SURFACES)
  test(`every button: ${name}`, async ({ page }) => {
    test.setTimeout(400_000);
    await openHome(page);
    const { dead, pressed } = await pressAll(page, {
      reset: () => show(page, view(), tab),
      // the tab already shown, and the machine already picked, change nothing
      skip: new RegExp(`^(${tab ?? 'Chat'}|Studio Online .*)$`),
    });
    console.log(`SWEEP ${name}: ${pressed.length} presses; dead: ${dead.join(' | ') || 'none'}`);
    expect(pressed.length, 'the sweep found something to press').toBeGreaterThan(0);
    expect(dead).toEqual([]);
  });
