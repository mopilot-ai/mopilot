// Bug bash 2026-12-26: MoMo's Memory and Tasks pages after a failed read, the Sources cards and its channels' delete dialog, each press with its result read.
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { codexCliLogin } from './fixtures/codexAccounts';
import { tapIpc } from './fixtures/ipcTap';
import { goToMomoSettings, goToMomoView, momoSetupDone, openMomo, settingsGroup } from './fixtures/momo';

const env = { MOPILOT_MOMO_DEV: '1' };
const files = (d: Parameters<typeof codexCliLogin>[0]) => codexCliLogin(d);

test.describe('MoMo’s Memory and Tasks', () => {
  test.use({ harnesses: 'claude', env, seed: { files, ...momoSetupDone } });

  test('each failed read has a Retry that reads it, and past facts open and close', async ({ page, harness }) => {
    test.setTimeout(150_000);
    await openMomo(page);
    const past = { ok: true, facts: [{ id: 'p1', text: 'Lived in Austin', createdAt: 1, invalidAt: 1760000000000 }] };
    await tapIpc(harness, 'momoMemory:past', { value: past });
    const reads = ['momoMemory:files', 'momoMemory:list', 'momoMemory:changes', 'momoMemory:loops'];
    const taps = [];
    for (const channel of reads) taps.push(await tapIpc(harness, channel, { throws: `no ${channel.split(':')[1]}` }));
    await goToMomoView(page, 'Memory');
    const retry = (what: string) =>
      page
        .getByRole('alert')
        .filter({ hasText: `no ${what}` })
        .getByRole('button', { name: 'Retry' });
    for (const [i, what] of ['files', 'list', 'changes', 'loops'].entries()) {
      await expect(retry(what)).toBeVisible();
      await taps[i]!.always(null);
      await retry(what).click();
      await expect(retry(what)).toHaveCount(0);
    }
    await expect(page.getByRole('textbox', { name: 'About you' })).toBeVisible();
    await expect(settingsGroup(page, 'Recent changes').getByText('No changes yet')).toBeVisible();

    const group = settingsGroup(page, 'Past facts');
    await group.getByRole('button', { name: 'Show 1' }).click();
    await expect(group.getByText('Lived in Austin')).toBeVisible();
    await group.getByRole('button', { name: 'Hide' }).click();
    await expect(group.getByText('Lived in Austin')).toHaveCount(0);

    const tasks = await tapIpc(harness, 'momoTasks:list', { throws: 'no tasks' });
    await goToMomoView(page, 'Tasks');
    const again = page.getByRole('alert').filter({ hasText: 'no tasks' }).getByRole('button', { name: 'Retry' });
    await expect(again).toBeVisible();
    await tasks.always(null);
    await again.click();
    await expect(page.getByText('Nothing needs you')).toBeVisible();
  });
});

test.describe('MoMo’s sources', () => {
  test.use({ harnesses: 'claude', env, seed: { files, ...momoSetupDone } });

  test('a coding tool is allowed and retried, a source disconnects after a confirm, a wait is cancelled', async ({ page, harness }) => {
    test.setTimeout(150_000);
    await openMomo(page);
    const server = { key: 'k1', name: 'files-mcp', from: 'Claude Code', transport: 'stdio', error: null, tools: [] };
    const servers = (allowed: boolean, status: string) => ({
      value: { ok: true, available: true, servers: [{ ...server, allowed, status }] },
    });
    const mcp = await tapIpc(harness, 'momoMcp:list', servers(false, 'off'));
    const allow = await tapIpc(harness, 'momoMcp:allow', { value: { ok: true } });
    const list = {
      ok: true,
      available: true,
      sources: [
        { id: 'calendar', label: 'Calendar', connected: true, connectedAt: Date.now(), level: 'read' },
        { id: 'reminders', label: 'Reminders', connected: false },
      ],
      waiting: ['reminders'],
    };
    const sources = await tapIpc(harness, 'momoSources:list', { value: list });
    await sources.once({ throws: 'no sources' });
    await tapIpc(harness, 'momoSources:detail', { value: { ok: true, items: [] } });
    const cancel = await tapIpc(harness, 'momoSources:cancelConnect', { value: { ok: true } });
    const disconnect = await tapIpc(harness, 'momoSources:disconnect', { value: { ok: true } });
    await goToMomoSettings(page, 'Sources');

    const failed = page.getByRole('alert').filter({ hasText: 'no sources' });
    await failed.getByRole('button', { name: 'Retry' }).click();
    await expect(failed).toHaveCount(0);

    const tool = page.getByRole('region', { name: 'files-mcp' });
    await mcp.always(servers(true, 'failed'));
    await tool.getByRole('button', { name: 'Allow', exact: true }).click();
    await allow.expectCall(['k1']);
    await expect(tool).toContainText("It didn't start");
    await mcp.always(servers(true, 'ready'));
    await tool.getByRole('button', { name: 'Retry' }).click();
    await allow.expectCall(['k1']);
    await expect(tool).toContainText('MoMo can use 0 of its 0 tools.');

    const reminders = page.getByRole('region', { name: 'Reminders' });
    await reminders.getByRole('button', { name: 'Cancel', exact: true }).click();
    await cancel.expectCall(['reminders']);

    const calendar = page.getByRole('region', { name: 'Calendar' });
    await calendar.locator('summary').click();
    const confirm = calendar.getByText('Delete what MoMo copied from Calendar?');
    await calendar.getByRole('button', { name: 'Disconnect', exact: true }).click();
    await expect(confirm).toBeVisible();
    await calendar.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(confirm).toHaveCount(0);
    expect(await disconnect.calls()).toEqual([]);
    await calendar.getByRole('button', { name: 'Disconnect', exact: true }).click();
    await calendar.getByRole('button', { name: 'Disconnect', exact: true }).click();
    await disconnect.expectCall(['calendar']);
    await expect(confirm).toHaveCount(0);
  });
});

test.describe('a routine on its own schedule rule', () => {
  test.use({ harnesses: 'claude', env, seed: { files, ...momoSetupDone } });

  test('its rule is typed and saved as typed', async ({ page, harness }) => {
    await openMomo(page);
    const routine = {
      id: 'r1',
      name: 'Every three hours',
      prompt: 'Look for changes.',
      schedule: 'Every 3 hours',
      rrule: 'FREQ=HOURLY;INTERVAL=3',
      parts: null,
      sources: [],
      paused: false,
    };
    await tapIpc(harness, 'momoRoutines:view', { value: { routines: [routine], proposals: [], sources: [] } });
    const edit = await tapIpc(harness, 'momoRoutines:edit', { value: routine });
    await goToMomoSettings(page, 'Routines');
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    const form = page.getByRole('form', { name: 'Edit Every three hours' });
    await form.getByRole('textbox', { name: 'Schedule (RRULE)' }).fill('FREQ=HOURLY;INTERVAL=6');
    await form.getByRole('button', { name: 'Save', exact: true }).click();
    await edit.expectCall(['r1', { rrule: 'FREQ=HOURLY;INTERVAL=6' }]);
    await expect(form).toHaveCount(0);
  });
});

test.describe('MoMo’s channels', () => {
  test.use({
    harnesses: 'claude',
    env,
    seed: {
      files,
      uiState: { prefs: { momo: { onboarding: { done: true, step: 0 }, shell: true, channels: true } } },
    },
  });

  const makeChannel = async (page: Page, name: string) => {
    await page.locator('[data-momo-shell]').getByRole('button', { name: 'New channel or group', exact: true }).click();
    await page.getByRole('menuitem', { name: 'New channel', exact: true }).click();
    await page.locator('.dialog').getByRole('textbox', { name: 'Name' }).fill(name);
    await page.locator('.dialog').getByRole('button', { name: 'Create', exact: true }).click();
    await expect(page.locator('.dialog')).toHaveCount(0);
  };

  test('the delete dialog cancels or archives instead, and Everything reads again', async ({ page, harness }) => {
    test.setTimeout(150_000);
    await openMomo(page);
    const rail = page.locator('[data-momo-shell]').getByRole('navigation', { name: 'MoMo' });
    await makeChannel(page, 'Backyard');
    const row = rail.getByRole('button', { name: 'Backyard', exact: true });
    const openDelete = async () => {
      await page.locator('[data-momo-shell]').getByRole('button', { name: 'More for the Backyard channel' }).first().click();
      await page.getByRole('menuitem', { name: 'Delete', exact: true }).click();
    };
    const dialog = page.locator('.dialog');
    await openDelete();
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(row).toBeVisible();
    await openDelete();
    await dialog.getByRole('button', { name: 'Archive instead', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(row).toHaveCount(0);
    await expect(page.getByText('Archived #Backyard')).toBeVisible();
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(row).toBeVisible();

    const feed = await tapIpc(harness, 'momoChannels:everything', { throws: 'no feed' });
    await rail.getByRole('button', { name: 'Everything', exact: true }).click();
    const everything = page.getByRole('region', { name: 'Everything', exact: true });
    const failed = everything.getByRole('alert');
    await expect(failed).toContainText('Couldn’t read your channels.');
    await feed.always(null);
    await failed.getByRole('button', { name: 'Try again' }).click();
    await expect(failed).toHaveCount(0);
  });
});
