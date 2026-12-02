// Journey 4, moving MoMo to another machine on main's scripted home: a move held at Sealed that is refused, cancelled, then released to the end, a failed move with its real cause, a move that finishes while the old machine is offline, a target that needs an update, an agent signed out; every intent is answered by the home, and the second client sees each state.
import { test, expect } from './fixtures/app';
import { codexCliLogin } from './fixtures/codexAccounts';
import { momoSetupDone } from './fixtures/momo';

test.use({
  harnesses: 'claude',
  env: { MOPILOT_MOMO_DEV: '1' },
  seed: { files: (d) => codexCliLogin(d), ...momoSetupDone },
});

import { button, dev, moveTo, openMomo, pill, refuse, secondClient } from './fixtures/momoJourney';

test('a move held at Sealed: a refused Cancel shows its cause, Cancel before the switch keeps MoMo on Studio on both clients', async ({
  page,
  harness,
}) => {
  await openMomo(page, 'moving');
  const other = await secondClient(harness.app, page);
  for (const p of [page, other]) {
    await expect(p.getByRole('heading', { name: 'Moving MoMo to Mac mini' })).toBeVisible();
    await expect(p.getByRole('list', { name: 'Move progress' }).locator('[aria-current="step"]')).toHaveText('Sealed');
  }
  await expect(page.getByText('You can cancel until the switch.')).toBeVisible();
  await refuse(page, 'move-cancel', 'Studio didn’t answer the cancel.');
  await button(page, 'Cancel').click();
  await expect(page.getByText('Studio didn’t answer the cancel.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Moving MoMo to Mac mini' })).toBeVisible();
  await button(page, 'Cancel').click();
  // Cancel is read by the move at its next step: the held step goes on, and the move gives up before the switch
  await dev(page, 'devRelease');
  for (const p of [page, other]) {
    await expect(pill(p, 'Studio')).toBeVisible();
    await expect(p.getByRole('heading', { name: 'Moving MoMo to Mac mini' })).toHaveCount(0);
  }
});

test('a held move released goes on to the end: Mac mini is home on both clients', async ({ page, harness }) => {
  await openMomo(page, 'moving');
  const other = await secondClient(harness.app, page);
  await expect(page.getByRole('list', { name: 'Move progress' }).locator('[aria-current="step"]')).toHaveText('Sealed');
  await dev(page, 'devRelease');
  for (const p of [page, other]) await expect(pill(p, 'Mac mini')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('heading', { name: 'Moving MoMo to Mac mini' })).toHaveCount(0);
});

test('a move that fails says why and keeps MoMo on Studio; a refused Retry says why, Retry then moves, and Stay ends a failed move', async ({
  page,
}) => {
  await openMomo(page, 'move-failed');
  await moveTo(page, 'Studio', 'Mac mini');
  await expect(page.getByRole('heading', { name: 'Move didn’t finish' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Mac mini stopped answering.')).toBeVisible();
  await expect(page.getByText(/MoMo is still on Studio\. Nothing was lost\./)).toBeVisible();
  await refuse(page, 'move-retry', 'Studio didn’t answer. MoMo is still on Studio.');
  await button(page, 'Retry').click();
  await expect(page.getByText('Studio didn’t answer. MoMo is still on Studio.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Move didn’t finish' })).toBeVisible();
  await button(page, 'Retry').click();
  await expect(pill(page, 'Mac mini')).toBeVisible({ timeout: 30_000 });
});

test('Stay on Studio ends a failed move; a refused Stay says why and keeps the failure', async ({ page }) => {
  await openMomo(page, 'move-failed');
  await moveTo(page, 'Studio', 'Mac mini');
  await expect(page.getByRole('heading', { name: 'Move didn’t finish' })).toBeVisible({ timeout: 15_000 });
  await refuse(page, 'move-stay', 'Studio didn’t answer. MoMo is still on Studio.');
  await button(page, 'Stay on Studio').click();
  await expect(page.getByText('Studio didn’t answer. MoMo is still on Studio.')).toBeVisible();
  await button(page, 'Stay on Studio').click();
  await expect(page.getByRole('heading', { name: 'Move didn’t finish' })).toHaveCount(0);
  await expect(pill(page, 'Studio')).toBeVisible();
});

test('a move that finishes while Studio is offline: Mac mini is home and Studio clears itself later', async ({ page }) => {
  await openMomo(page, 'move-old-offline');
  await moveTo(page, 'Studio', 'Mac mini');
  await expect(page.getByRole('heading', { name: 'Moved to Mac mini' })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('Studio is offline and still holds a copy. It clears itself when it is back.')).toBeVisible();
  await button(page, 'Got it').click();
  await expect(pill(page, 'Mac mini')).toBeVisible();
});

test('a home that is out of date: a refused Update says why, Update then takes new work', async ({ page }) => {
  await openMomo(page, 'needs-update');
  await expect(page.getByRole('heading', { name: 'MoPilot on Studio is out of date' })).toBeVisible();
  await refuse(page, 'update-machine', 'Studio can’t be reached to update it.');
  await button(page, 'Update Studio').click();
  await expect(page.getByText('Studio can’t be reached to update it.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'MoPilot on Studio is out of date' })).toBeVisible();
  await button(page, 'Update Studio').click();
  await expect(page.getByRole('heading', { name: 'MoPilot on Studio is out of date' })).toHaveCount(0, { timeout: 15_000 });
  await moveTo(page, 'Studio', 'Mac mini');
  await expect(pill(page, 'Mac mini')).toBeVisible({ timeout: 30_000 });
});

test('an agent signed out on the home: the cause, a refused Sign in says why, Sign in then fixes it', async ({ page }) => {
  await openMomo(page, 'needs-sign-in');
  await expect(page.getByRole('heading', { name: /is signed out on Studio/ })).toBeVisible();
  await refuse(page, 'sign-in-agent', 'Studio didn’t answer. Sign in there, then try again.');
  await button(page, /^Sign in on Studio/).click();
  await expect(page.getByText('Studio didn’t answer. Sign in there, then try again.')).toBeVisible();
  await expect(page.getByRole('heading', { name: /is signed out on Studio/ })).toBeVisible();
  await button(page, /^Sign in on Studio/).click();
  await expect(page.getByRole('heading', { name: /is signed out on Studio/ })).toHaveCount(0, { timeout: 15_000 });
});

const WAIT = (lane: string, what: string) => test.fixme(`waits on ${lane}: ${what}`, async () => {});
WAIT('momo-home', 'the owner reclaiming MoMo from a machine that took over (reclaim is not in the scripted home)');
WAIT(
  'momo-home (H2c)',
  'the move with Claude Code, Codex and an ACP agent signed in on the target: the scripted home has one fixed agent set per machine',
);
