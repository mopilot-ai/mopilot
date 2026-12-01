// Journey 2, a day on main's scripted home with two clients: the home asleep (banner, queued message, Waiting for Studio on both clients), Wake sends it, a turn the home never got says so and Check again confirms; the brief, tasks, catch-up, tell-now, draft and approval steps wait on the lanes that serve them and are named test.fixme.
import { test, expect } from './fixtures/app';
import { codexCliLogin } from './fixtures/codexAccounts';
import { momoSetupDone } from './fixtures/momo';

test.use({
  harnesses: 'claude',
  env: { MOPILOT_MOMO_DEV: '1' },
  seed: { files: (d) => codexCliLogin(d), ...momoSetupDone },
});

import { button, dev, openMomo, pill, refuse, secondClient } from './fixtures/momoJourney';

test('asleep: a message waits on this device, both clients say so, Wake sends it, and a refused Wake keeps it waiting', async ({
  page,
  harness,
}) => {
  await openMomo(page, 'asleep');
  const other = await secondClient(harness.app, page);
  for (const p of [page, other]) await expect(p.getByText('Nothing is being checked. Your messages wait here.')).toBeVisible();
  const box = page.getByRole('textbox', { name: 'Message MoMo' });
  await expect(box).toHaveAttribute('placeholder', /sends when Studio is back/);
  await box.fill('Also remind me to call Dana on Thursday.');
  await button(page, 'Send').click();
  for (const p of [page, other]) {
    await expect(p.getByText('Also remind me to call Dana on Thursday.')).toBeVisible();
    await expect(p.getByText('Waiting for Studio')).toBeVisible();
  }

  await refuse(page, 'wake', 'Studio didn’t answer the wake.');
  await button(page, /^Wake /).click();
  await expect(page.getByText('Studio didn’t answer the wake.')).toBeVisible();
  await expect(page.getByText('Nothing is being checked. Your messages wait here.')).toBeVisible();

  // woken from the other client: this one stops waiting too, and the message was sent
  await button(other, /^Wake /).click();
  for (const p of [page, other]) {
    await expect(p.getByText('Nothing is being checked. Your messages wait here.')).toHaveCount(0);
    await expect(p.getByText('Waiting for Studio')).toHaveCount(0);
    await expect(pill(p, 'Studio')).toBeVisible();
  }
});

test('a message the home may not have got: Not sure, then Check again says what the home answers', async ({ page }) => {
  await openMomo(page, 'lost-connection');
  await expect(page.getByText('Not sure').first()).toBeVisible();
  await expect(page.getByText('MoMo never sends the same message twice on its own.')).toBeVisible();
  await dev(page, 'devTurnAnswer', 'key-lost0001', 'missing');
  await button(page, 'Check again').click();
  await expect(page.getByText('Studio never got it')).toBeVisible();
  await expect(page.getByText('Not sent. Send now?')).toBeVisible();
  await dev(page, 'devTurnAnswer', 'key-lost0001', 'has');
  await button(page, 'Check again').click();
  await expect(page.getByText('Studio never got it')).toHaveCount(0);
});

const WAIT = (lane: string, what: string) => test.fixme(`waits on ${lane}: ${what}`, async () => {});
WAIT(
  'momo-sched-push + momo-notice',
  'the brief card at its time and its offer (host.momoBriefNow), the catch-up card after a sleep, the tell-now row with its reason',
);
WAIT(
  'momo-tasks + momo-home',
  'Start a task with done_means on Mac mini (Claude Code, Codex, an ACP agent), its row in Tasks, and the home asleep while it keeps running',
);
WAIT('momo-sched-push + momo-mac-ui', 'Draft a reply on a tell-now row (intent.draft) raising an approval card');
WAIT(
  'momo-gate-learn (#5494) + momo-home',
  'the approval card: Edit, Save, Send held then answered (devRelease), refused with its cause, and closed on the second client',
);
