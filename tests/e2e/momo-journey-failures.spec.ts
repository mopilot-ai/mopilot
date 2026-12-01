// Journey 6, failures: each row of the design's When-it-fails tables that main's scripted home can raise shows its real cause, a refused fix shows the refusal and keeps the failure on screen, and the fix then works; every other row is a named test.fixme with the lane it waits on.
import { test, expect } from './fixtures/app';
import { codexCliLogin } from './fixtures/codexAccounts';
import { momoSetupDone } from './fixtures/momo';

test.use({
  harnesses: 'claude',
  env: { MOPILOT_MOMO_DEV: '1' },
  seed: { files: (d) => codexCliLogin(d), ...momoSetupDone },
});

import { button, dev, openMomo, pill, refuse } from './fixtures/momoJourney';

type Row = { name: string; scenario: string; shows: string[]; fix: RegExp | string; kind: string; gone: string };

const ROWS: Row[] = [
  {
    name: 'home asleep',
    scenario: 'asleep',
    shows: ['Nothing is being checked. Your messages wait here.'],
    fix: /^Wake /,
    kind: 'wake',
    gone: 'Nothing is being checked. Your messages wait here.',
  },
  {
    name: 'target out of date',
    scenario: 'needs-update',
    shows: ['MoPilot on Studio is out of date'],
    fix: 'Update Studio',
    kind: 'update-machine',
    gone: 'MoPilot on Studio is out of date',
  },
  {
    name: 'agent signed out',
    scenario: 'needs-sign-in',
    shows: ['is signed out on Studio', 'MoMo can’t think until it is signed in.'],
    fix: /^Sign in on Studio/,
    kind: 'sign-in-agent',
    gone: 'MoMo can’t think until it is signed in.',
  },
  {
    name: 'message delivery uncertain',
    scenario: 'lost-connection',
    shows: ['Not sure', 'MoMo never sends the same message twice on its own.'],
    fix: 'Check again',
    kind: 'check-turn',
    gone: 'MoMo never sends the same message twice on its own.',
  },
];

for (const row of ROWS)
  test(`${row.name}: the cause is shown, a refused fix keeps it on screen, then the fix works`, async ({ page }) => {
    await openMomo(page, row.scenario);
    for (const s of row.shows) await expect(page.getByText(s).first()).toBeVisible();
    const refusal = 'Studio didn’t answer. Try again.';
    await refuse(page, row.kind, refusal);
    if (row.kind === 'check-turn') await dev(page, 'devTurnAnswer', 'key-lost0001', 'has');
    await button(page, row.fix).first().click();
    await expect(page.getByText(refusal)).toBeVisible();
    await expect(page.getByText(row.shows[0]).first()).toBeVisible();
    await button(page, row.fix).first().click();
    await expect(page.getByText(row.gone)).toHaveCount(0, { timeout: 15_000 });
  });

test('the home never got the message: the row says so and Check again does not resend', async ({ page }) => {
  await openMomo(page, 'lost-connection');
  await dev(page, 'devTurnAnswer', 'key-lost0001', 'missing');
  await button(page, 'Check again').click();
  await expect(page.getByText('Studio never got it')).toBeVisible();
  await expect(page.getByText('Not sent. Send now?')).toBeVisible();
  await expect(page.getByText('Yes, attach it and show me the reply.')).toHaveCount(1);
});

test('this machine is no longer home: the page says where MoMo went', async ({ page }) => {
  await openMomo(page, 'moved-away');
  await expect(page.getByText(/MoMo moved to Studio at /)).toBeVisible();
  await expect(page.getByText('This Mac holds no MoMo data.')).toBeVisible();
  await expect(pill(page, 'Studio')).toHaveCount(0);
});

const WAIT = (lane: string, what: string) => test.fixme(`waits on ${lane}: ${what}`, async () => {});
WAIT(
  'momo-home',
  'home stopped answering without an announcement (Try again, Move MoMo); home machine gone (Start fresh here); Open Studio on the moved-away page',
);
WAIT(
  'momo-notice + momo-sched-push',
  'usage limit with Use Codex, daily budget with Read now, brief did not start with Show it now, brief paused with Resume, phone cannot receive pushes with Pair again, notifications off with Open Settings, the failed sender check with Open message and Don’t act',
);
WAIT(
  'momo-google',
  'Google ended the sign-in with Reconnect, Google slow with Try now, message gone from Gmail, two edits to one line with Review both and Keep mine',
);
WAIT(
  'momo-tasks + momo-home',
  'each task failure code (machine not reachable, agent missing, signed out, usage limit, session error, unanswered card, retry cap, not meeting done_means, restarted) with its fix, each on Claude Code, Codex and an ACP agent',
);
WAIT(
  'momo-gate-learn',
  'card expired, outcome uncertain after Send, audit log unwritable, recipient unreadable, two rules disagree, home moved while a card waited, taint',
);
