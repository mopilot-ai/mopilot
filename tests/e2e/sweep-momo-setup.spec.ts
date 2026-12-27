// Bug bash 2026-12-26: every button of MoMo's two first runs is pressed (the home's setup steps, and this Mac's Meet, Notifications and Setting up), and what it saved or sent is read.
// e2e-runner: nightly
import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from './fixtures/app';
import { codexCliLogin } from './fixtures/codexAccounts';
import { tapIpc } from './fixtures/ipcTap';
import { meetHeading, momoChat, momoSetupDone, notificationsHeading, openMomo } from './fixtures/momo';
import { openHome, showHome } from './fixtures/momoHome';
import { scenarioView } from '../../src/components/momo/home/homeFixtures';

const env = { MOPILOT_MOMO_DEV: '1' };

const step = (name: string, google = 'idle', notifications = 'unknown') => ({
  ...scenarioView('first-run'),
  setup: { step: name, google, notifications },
});

test.describe('the home’s setup', () => {
  test.use({
    harnesses: 'claude',
    env,
    seed: { files: (d) => codexCliLogin(d), ...momoSetupDone },
  });

  test('where it lives, what it can read, how it reaches you', async ({ page, harness }) => {
    test.setTimeout(120_000);
    await openHome(page);
    const intents = await tapIpc(harness, 'momoHome:intent', {
      value: { ok: true },
    });
    const sent = (intent: object) => intents.expectCall([intent]);
    const press = (name: string) => page.getByRole('button', { name, exact: true }).click();

    await showHome(page, step('where'));
    const radio = (name: RegExp) => page.getByRole('radio', { name });
    await radio(/^This Mac/).click();
    await expect(radio(/^This Mac/)).toHaveAttribute('aria-checked', 'true');
    await radio(/^This Mac/).press('ArrowUp');
    await expect(radio(/^Studio/)).toHaveAttribute('aria-checked', 'true');
    await press('Continue with Studio');
    await sent({ kind: 'choose-home', machineId: 'studio' });

    const none = step('where');
    await showHome(page, { ...none, home: { ...none.home, machines: [] } });
    await expect(page.getByRole('button', { name: /^Continue with/ })).toHaveCount(0);
    await press('Add a machine');
    await expect(page.locator('.settings-title')).toHaveText('Connections');

    await showHome(page, step('read'));
    await press('Continue in browser');
    await sent({ kind: 'setup.google', to: 'waiting' });
    await press('Not now');
    await sent({ kind: 'setup.next' });
    await showHome(page, step('read', 'waiting'));
    await press('Cancel');
    await sent({ kind: 'setup.google', to: 'idle' });
    await showHome(page, step('read', 'connected'));
    await press('Done');
    await sent({ kind: 'setup.next' });
    await press('Disconnect');
    await sent({ kind: 'setup.google', to: 'idle' });

    await showHome(page, step('reach'));
    await press('Allow notifications');
    await sent({ kind: 'setup.notifications', to: 'allowed' });
    await press('Not now');
    await sent({ kind: 'setup.notifications', to: 'denied' });
    await showHome(page, step('reach', 'idle', 'denied'));
    await press('Continue');
    await sent({ kind: 'setup.next' });
    await press('Open Settings');
    await expect(page.locator('.settings-title')).toHaveText('MoMo');
  });
});

test.describe('this Mac’s first run', () => {
  test.use({ harnesses: 'claude', env });

  test('name, notifications, the brief, and Try again after a failed setup', async ({ page, harness }) => {
    test.setTimeout(150_000);
    const prefs = () => JSON.parse(fs.readFileSync(path.join(harness.env.MOPILOT_USER_DATA!, 'ui-state.json'), 'utf8')).prefs?.momo;
    await openMomo(page, { setup: 'stay' });
    await expect(meetHeading(page)).toBeVisible();
    const name = page.getByRole('textbox', { name: 'Name', exact: true });
    await name.fill('Juniper');
    await expect(page.getByRole('heading', { name: 'Meet Juniper', level: 1 })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Continue', exact: true })).toBeEnabled({ timeout: 15_000 });
    await name.press('Enter');
    await expect(notificationsHeading(page)).toBeVisible();
    await expect.poll(() => prefs()?.persona?.name).toBe('Juniper');

    const notices = await tapIpc(harness, 'momoChat:enableNotices', {
      value: { ok: true },
    });
    const connect = (title: string) => page.locator('.momo-connect-row').filter({ hasText: title });
    await connect('Notifications').getByRole('button', { name: 'Turn on' }).click();
    await expect.poll(async () => (await notices.calls()).length).toBe(1);
    await expect(connect('Notifications')).toContainText('On');
    await connect('Morning brief').getByRole('button', { name: 'Turn on' }).click();
    await expect.poll(() => prefs()?.brief).toBe(true);
    await expect(connect('Morning brief')).toContainText('On');

    const memory = await tapIpc(harness, 'momoMemory:files');
    await memory.once({ value: { ok: false, error: 'The disk is full.' } });
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Couldn’t set up MoMo' })).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('.momo-progress').getByRole('alert')).toContainText('The disk is full.');
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(momoChat(page)).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => prefs()?.onboarding?.done).toBe(true);
  });
});

// only a basic agent on free models, which can't run MoMo (#2357): the app opens, and setup has no brain to start MoMo on
test.describe('with no agent that can run MoMo', () => {
  test.use({ harnesses: 'none', env, acp: { opencode: {} }, seed: { uiState: { prefs: { welcomeDone: true } } } });

  test('setup says so and its button opens Accounts and billing', async ({ page }) => {
    await openMomo(page, { setup: 'stay' });
    await expect(meetHeading(page)).toBeVisible();
    await page.getByRole('button', { name: 'Open Accounts and billing' }).click({ timeout: 30_000 });
    await expect(page.locator('.settings-title')).toHaveText(/Accounts/);
  });
});

// no agent at all (Claude signed out, Codex missing): the whole window is about connecting one, whatever row was pressed
test.describe('with no agent at all', () => {
  test.use({ harnesses: 'none', env, seed: { uiState: { prefs: { welcomeDone: true } } } });

  test('MoMo in the sidebar shows the agents to connect, not an empty page', async ({ page }) => {
    await page.getByRole('complementary').locator('.momo-row').click();
    await expect(page.getByRole('main').getByRole('heading', { name: 'Connect your coding agents' })).toBeVisible({ timeout: 30_000 });
  });
});
