// "Allow MoMo to use <machine>" and the machines MoMo may use, with the relay half (the app's real Allow and Remove steps over a scripted relay lane, electron/app/momoDevLink.cjs), in the real app (#5474, `momo.hostLink`, on in a dev run) over the home lane's scripted home (shared/momoHomeFake.mjs `host-link` scenario, served by main in a dev run): the two Hosts and the relay are the scripted home's, the screens, the IPC and the view parsing are the app's. A task's Allow asks first (Cancel changes nothing, Allow starts the task), the Move sheet says how many tasks on other machines end, and Remove takes a machine off the list after its own question.
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { codexCliLogin } from './fixtures/codexAccounts';
import { momoRow, momoSetupDone } from './fixtures/momo';

test.use({
  harnesses: 'claude',
  env: { MOPILOT_MOMO_DEV: '1' },
  seed: { files: (d) => codexCliLogin(d), ...momoSetupDone },
});

// the home main serves, chosen before MoMo is opened (the seam is chosen once per page)
test.beforeEach(async ({ page }) => {
  await expect(page.getByRole('textbox', { name: 'Message', exact: true }).first()).toBeVisible();
  await page.evaluate(() => localStorage.setItem('momo.homeUi', 'ipc'));
  await page.reload();
});

const views = (page: Page) => page.getByRole('navigation', { name: 'MoMo views' });

/** The frames the scripted relay lane was sent since the journey began, as `[t, link]`. */
const relay = (page: Page) =>
  page.evaluate(async () =>
    ((await (window as any).native.momoHome.devRelay()) as { t: string; link: string }[]).map((f) => [f.t, f.link]),
  );

async function openHostLink(page: Page) {
  await expect(page.getByRole('textbox', { name: 'Message', exact: true }).first()).toBeVisible();
  await momoRow(page).click();
  await expect(views(page)).toBeVisible({ timeout: 30_000 });
  expect(await page.evaluate(() => (window as any).native.momoHome.devScenario('host-link'))).toBe(true);
}

test('a task’s Allow asks first; Cancel changes nothing, Allow starts it; the Move sheet counts the tasks that end; Remove takes a machine off', async ({
  page,
}) => {
  await openHostLink(page);
  const pill = page.getByRole('button', { name: 'Runs on Studio', exact: true });
  const where = page.getByRole('dialog', { name: 'Where MoMo runs' });

  // the Move sheet: two tasks on other machines are working or wait on you
  await pill.click();
  await expect(where.getByText('2 tasks on other machines end when MoMo moves.')).toBeVisible();
  const list = where.getByRole('region', { name: 'Machines MoMo can use' });
  await expect(list.locator('[data-machine="ssh:runner@localhost"]')).toContainText('Runner');
  await expect(list.locator('[data-machine="cloud"]')).toContainText('Waiting for Allow again');
  await page.keyboard.press('Escape');
  await expect(where).toHaveCount(0);

  // the task that waits for Mac mini
  await views(page).getByRole('button', { name: 'Tasks', exact: true }).click();
  await page.locator('[data-task="t-allow"]').click();
  await expect(page.getByText('MoMo isn’t allowed to use Mac mini yet.')).toBeVisible();
  const allowFix = page.getByRole('button', { name: 'Allow MoMo to use Mac mini', exact: true });
  const question = page.getByRole('alertdialog', { name: 'Allow MoMo to use Mac mini?' });

  await allowFix.click();
  await expect(question).toContainText('MoMo can start and follow task sessions on Mac mini, in Ask for approval or read-only.');
  await expect(question).toContainText('Each task gets a new folder made for it.');
  await question.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(question).toHaveCount(0);
  await expect(page.getByText('MoMo isn’t allowed to use Mac mini yet.')).toBeVisible();

  await allowFix.click();
  await question.getByRole('button', { name: 'Allow', exact: true }).click();
  await expect(question).toHaveCount(0);
  await expect(page.getByText('MoMo isn’t allowed to use Mac mini yet.')).toHaveCount(0);
  await expect(allowFix).toHaveCount(0);
  // the relay half: Allow added a link from Studio to Mac mini
  const added = await relay(page);
  expect(added.map(([t]) => t)).toEqual(['homelink.add']);

  // now three tasks run elsewhere, and Mac mini is one of the machines MoMo can use
  await pill.click();
  await expect(where.getByText('3 tasks on other machines end when MoMo moves.')).toBeVisible();
  await expect(list.locator('[data-machine="mini"]')).toContainText('Mac mini');

  // Remove asks first; Cancel keeps the machine, Remove takes it off
  const runner = list.locator('[data-machine="ssh:runner@localhost"]');
  const remove = page.getByRole('alertdialog', { name: 'Remove Runner?' });
  await runner.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(remove).toContainText('MoMo stops using it; its running tasks there stop.');
  await remove.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(remove).toHaveCount(0);
  await expect(runner).toHaveCount(1);
  await runner.getByRole('button', { name: 'Remove', exact: true }).click();
  await remove.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(remove).toHaveCount(0);
  await expect(runner).toHaveCount(0);
  // the relay half: Remove took Runner's link back
  expect((await relay(page)).slice(1)).toEqual([['homelink.remove', 'p_scriptedRunnerLink']]);

  // a machine waiting after a move is allowed again from the list
  const cloud = list.locator('[data-machine="cloud"]');
  await cloud.getByRole('button', { name: 'Allow', exact: true }).click();
  await page
    .getByRole('alertdialog', { name: 'Allow MoMo to use Cloud machine?' })
    .getByRole('button', { name: 'Allow', exact: true })
    .click();
  await expect(cloud).not.toContainText('Waiting for Allow again');
  // the relay half: allowing it again after the move cut the old home's link before adding the new one
  const again = (await relay(page)).slice(2);
  expect(again.map(([t]) => t)).toEqual(['homelink.remove', 'homelink.add']);
  expect(again[0]![1]).toBe('p_scriptedOldCloudLink');
});
