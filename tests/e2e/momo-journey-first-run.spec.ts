// Journey 1, first run on main's scripted home: the recommended machine is chosen (a refused choice shows its cause and changes nothing), then the home is Studio for every client; the steps whose intents no home serves yet are named test.fixme with the lane they wait on.
import { test, expect } from './fixtures/app';
import { codexCliLogin } from './fixtures/codexAccounts';
import { momoSetupDone } from './fixtures/momo';

test.skip(process.platform !== 'darwin', 'the harness reaches MoPilot’s tools through sage-mcp, which builds only on macOS');

test.use({
  harnesses: 'claude',
  env: { MOPILOT_MOMO_DEV: '1' },
  seed: { files: (d) => codexCliLogin(d), ...momoSetupDone },
});

import { button, dev, openMomo, pill, refuse, secondClient, views } from './fixtures/momoJourney';

test('where MoMo lives: a refused choice says why and changes nothing; the choice reaches the second client', async ({ page, harness }) => {
  await openMomo(page, 'first-run');
  await expect(page.getByRole('heading', { name: 'Where should MoMo live?' })).toBeVisible();
  await expect(page.getByText('Recommended')).toBeVisible();
  await expect(page.getByText('Everything MoMo knows stays on that machine, encrypted.')).toBeVisible();
  const other = await secondClient(harness.app, page);
  await expect(other.getByRole('heading', { name: 'Where should MoMo live?' })).toBeVisible();

  await page.getByRole('radio', { name: /Studio/ }).click();
  await refuse(page, 'choose-home', 'Studio isn’t answering. Try again in a moment.');
  await button(page, 'Continue with Studio').click();
  await expect(page.getByText('Studio isn’t answering. Try again in a moment.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Where should MoMo live?' })).toBeVisible();
  await expect(other.getByRole('heading', { name: 'Where should MoMo live?' })).toBeVisible();

  await button(page, 'Continue with Studio').click();
  await expect(pill(page, 'Studio')).toBeVisible();
  await expect(views(page)).toBeVisible();
  // the home is one record: the other client sees the same choice without asking
  await expect(pill(other, 'Studio')).toBeVisible();
  await dev(page, 'devScenario', 'running');
});

const WAIT = (lane: string, what: string) => test.fixme(`waits on ${lane}: ${what}`, async () => {});
WAIT(
  'momo-home + momo-google (#5492)',
  'what it can read: setup.google intents served by the home, the consent finished against the fake Google server (waiting, connected, a failed first try with its cause)',
);
WAIT('momo-home + momo-sched-push', 'how it reaches you: setup.notifications served by the home (allowed, Not now keeps things in Chat)');
for (const agent of ['Claude Code', 'Codex', 'an ACP agent'])
  WAIT(
    'momo-home (H2 Host chat, H2c Codex brain)',
    `first chat answered by ${agent} through the home's turn ledger, with the message accepted, the answer shown, and a refused send keeping the text`,
  );
