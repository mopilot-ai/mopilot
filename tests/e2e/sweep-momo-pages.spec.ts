// Bug bash 2026-12-26: the buttons of MoMo’s settings and failed main chat, Superagent and Quick Chat’s held shortcut, each with its result read.
// e2e-runner: nightly
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { codexCliLogin } from './fixtures/codexAccounts';
import { tapIpc } from './fixtures/ipcTap';
import { goToMomoSettings, momoRow, momoSetupDone, openMomo } from './fixtures/momo';
import { openSettingsSection, settingsEntry } from './fixtures/settings';

const env = { MOPILOT_MOMO_DEV: '1' };
const files = (d: Parameters<typeof codexCliLogin>[0]) => codexCliLogin(d);
const press = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click();

test.describe('MoMo’s settings', () => {
  test.use({ harnesses: 'claude', env, seed: { files, ...momoSetupDone } });

  test('brain, background memory, routines, audit log and allowed sites', async ({ page, harness }) => {
    test.setTimeout(120_000);
    await openMomo(page);
    const background = await tapIpc(harness, 'momoMemory:background');
    await background.once({ value: { ok: false, error: 'locked' } });
    // main answers these in an envelope the bridge opens: { value }
    const trust = await tapIpc(harness, 'momoTrust:status', {
      value: {
        value: {
          audit: { state: 'stuck', exportable: false, reason: 'The log can’t go on.' },
          approvals: { state: 'unreadable' },
          sites: ['example.com'],
        },
      },
    });
    const over = await tapIpc(harness, 'momoTrust:startOverAudit', { value: { value: { aside: 'old' } } });
    const aside = await tapIpc(harness, 'momoTrust:setAsideApprovals', { value: { value: {} } });
    const remove = await tapIpc(harness, 'momoTrust:removeSite', { value: { value: { removed: true } } });
    await goToMomoSettings(page, 'Brain');
    const group = page.locator('.settings-row').filter({ hasText: 'Daily limit' });
    await expect(group).toContainText("Couldn't read its use.");
    await group.getByRole('button', { name: 'Try again' }).click();
    await expect(group).not.toContainText("Couldn't read its use.");

    await press(page, 'Start a new log');
    await expect(page.getByText('Started a new log. The old one was kept.')).toBeVisible();
    expect((await over.calls()).length).toBe(1);
    await press(page, 'Set aside');
    await expect(page.getByText('Set aside. MoMo asks again from now on.')).toBeVisible();
    expect((await aside.calls()).length).toBe(1);
    await page.locator('.settings-row').filter({ hasText: 'example.com' }).getByRole('button', { name: 'Remove' }).click();
    await expect(page.getByText('Removed example.com')).toBeVisible();
    expect(await remove.calls()).toEqual([['example.com']]);
    expect((await trust.calls()).length).toBeGreaterThan(3);

    const brain = page.locator('.momo-brain-btn').first();
    await brain.click();
    await page.locator('.hp-harnesses .hp-row', { hasText: 'Claude Code' }).click();
    await page.locator('.hp-models .menu-item', { hasText: 'Fake Opus' }).first().click();
    await expect(brain).toContainText('Fake Opus');
    await expect
      .poll(() => page.evaluate(async () => JSON.stringify(await (window as any).native.momoChat.getBrain())))
      .toContain('Fake Opus');

    const view = await tapIpc(harness, 'momoRoutines:view');
    await view.once({ throws: 'locked' });
    await page
      .getByRole('tab', { name: 'Routines' })
      .or(page.getByRole('button', { name: 'Routines', exact: true }))
      .first()
      .click();
    const retry = page.getByRole('button', { name: 'Try again', exact: true });
    await retry.click();
    await expect(retry).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Routines', level: 2 })).toBeVisible();
  });
});

test.describe('the earlier Morning briefing', () => {
  test.use({
    harnesses: 'claude',
    env,
    seed: { files, uiState: { prefs: { momo: { onboarding: { done: true, step: 0 }, brief: true } } } },
  });

  test('Turn it off pauses that routine', async ({ page, harness }) => {
    await openMomo(page);
    const routine = { id: 'r1', name: 'Morning briefing', paused: false, schedule: { kind: 'daily', time: '08:00' }, sources: [] };
    await tapIpc(harness, 'momoRoutines:view', { value: { routines: [routine], proposals: [], sources: [] } });
    const edit = await tapIpc(harness, 'momoRoutines:edit', { value: { ...routine, paused: true } });
    await goToMomoSettings(page, 'Brain');
    await press(page, 'Turn it off');
    await edit.expectCall(['r1', { paused: true }]);
  });
});

test.describe('MoMo without its main chat', () => {
  test.use({ harnesses: 'claude', env, seed: { files, ...momoSetupDone } });

  test('says why, with Try again and Set up an agent', async ({ page, harness }) => {
    const main = await tapIpc(harness, 'momoChat:mainChat', {
      throws: 'No harness can run MoMo now: install one or sign in.',
    });
    await momoRow(page).click();
    const chat = page.getByRole('region', { name: 'Chat', exact: true });
    await expect(chat.getByRole('alert')).toContainText('No harness can run MoMo now: install one or sign in.');
    const before = (await main.calls()).length;
    await chat.getByRole('button', { name: 'Try again' }).click();
    await expect.poll(async () => (await main.calls()).length).toBeGreaterThan(before);
    await chat.getByRole('button', { name: 'Set up an agent' }).click();
    await expect(page.locator('.settings-title')).toHaveText('All agents');
    await page.getByRole('button', { name: 'Back to app' }).click();
    // once the chat can be made again, Try again makes it
    await main.always(null);
    await chat.getByRole('button', { name: 'Try again' }).click();
    await expect(chat.getByRole('textbox', { name: 'Message', exact: true })).toBeVisible({ timeout: 20_000 });
  });
});

test.describe('Superagent', () => {
  test.use({ harnesses: 'claude' });

  test('a failed read, a damaged database and Pause GitHub', async ({ page, harness }) => {
    const state = await tapIpc(harness, 'superagent:state');
    const ack = await tapIpc(harness, 'superagent:acknowledge', { value: { value: true } });
    await state.once({ throws: 'main is busy' });
    await state.once({
      value: { value: { ok: false, error: { code: 'damaged', message: 'The database is damaged.', setAside: null } } },
    });
    await page.getByRole('button', { name: 'Open profile menu' }).click();
    await settingsEntry(page).click();
    await page.locator('.settings-nav .side-row', { hasText: 'Superagent' }).click();
    await press(page, 'Try again');
    await press(page, 'Start fresh…');
    await expect(page.getByText('Start a fresh database?')).toBeVisible();
    await press(page, 'Cancel');
    await expect(page.getByText('Superagent stopped')).toBeVisible();
    await press(page, 'Start fresh…');
    await press(page, 'Start fresh');
    await expect.poll(async () => (await ack.calls()).length).toBe(1);
    const pause = page.getByRole('switch', { name: 'Pause GitHub' });
    await pause.click();
    await expect(pause).toHaveAttribute('aria-checked', 'true');
    await expect.poll(() => page.evaluate(async () => (await (window as any).native.superagent.state()).config.paused.github)).toBe(true);
  });
});

test.describe('Quick Chat’s shortcut held by another app', () => {
  test.use({ harnesses: 'claude' });

  test('the row says so and the switch stays off', async ({ page, harness }) => {
    await tapIpc(harness, 'mini:shortcut', { value: false });
    await page.getByRole('button', { name: 'Open profile menu' }).click();
    await settingsEntry(page).click();
    await openSettingsSection(page, 'mini');
    const row = page.locator('.settings-row').filter({ hasText: 'Quick Chat shortcut' });
    const sw = row.getByRole('switch');
    // a fresh profile may have the shortcut on: then the row already says who has the keys
    if ((await sw.getAttribute('aria-checked')) === 'true') {
      await expect(row).toContainText('is used by another app');
      await sw.click();
      await expect(sw).toHaveAttribute('aria-checked', 'false');
    }
    await sw.click();
    await expect(page.getByText(/is already in use/)).toBeVisible();
    await expect(sw).toHaveAttribute('aria-checked', 'false');
  });
});
