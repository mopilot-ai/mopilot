// Bug bash 2026-12-26: a bot's page in the states a runner cannot produce (an agent that cannot answer, held requests, undelivered waits, workers, Slack and tool servers) has every button pressed against a stand-in for main that keeps what each press changed.
// e2e-runner: nightly
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import type { Dirs, Harness } from './fixtures/app';
import { standaloneNewChat } from './fixtures/sidebar';
import { sent } from './fixtures/standIpc';

test.use({ harnesses: 'codex', env: { MOPILOT_FLAGS: 'molly=1,molly.asks=1,molly.slack=1' } });

const botsRow = (p: Page) => p.getByRole('complementary').getByRole('button', { name: /^Bots/ });
const tab = (p: Page, name: string) =>
  p.getByRole('navigation', { name: 'Bot' }).getByRole('button', { name: new RegExp(`^${name}( \\d+)?$`) });
const molly = (p: Page) =>
  p
    .getByRole('complementary')
    .getByRole('button', { name: /^Molly/ })
    .first();
const main = (p: Page) => p.getByRole('main');

/** The bots main lists now, with one more piece of state laid over the first; main's answers to the presses then change that copy and say so. */
async function standBots(page: Page, harness: Harness) {
  const state = await page.evaluate(() => (window as any).native.molly.state());
  await harness.app.evaluate(({ ipcMain, BrowserWindow }, first) => {
    const g = globalThis as any;
    g.__bots = first;
    g.__sent ??= [];
    const bot = () => g.__bots.bots[0];
    const answer: Record<string, (...a: any[]) => unknown> = {
      'molly:state': () => g.__bots,
      'molly:askAllow': (_id, ask) => (bot().asks.find((a: any) => a.id === ask).status = 'queued'),
      'molly:askIgnore': (_id, ask) => (bot().asks.find((a: any) => a.id === ask).status = 'ignored'),
      'molly:waitRetry': (_id, wait) => (bot().waits = bot().waits.filter((w: any) => w.id !== wait)),
      'molly:hookCreate': () => ({ url: 'https://example.com/hook/secret' }),
      'molly:hookRemove': (_id, event) => (bot().settings.events = bot().settings.events.filter((e: any) => e.event !== event)),
      'molly:slackDisconnect': () => (bot().slack = { set: false, connected: false, team: null, error: null }),
      'molly:settings': (_id, patch) => Object.assign(bot().settings, patch),
      'molly:memoryForget': (_id, text) => (bot().memoryFacts = bot().memoryFacts.filter((f: any) => f.text !== text)),
    };
    for (const [channel, run] of Object.entries(answer)) {
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, async (_e, ...args) => {
        g.__sent.push([channel, ...args]);
        const out = run(...args);
        if (channel !== 'molly:state') for (const w of BrowserWindow.getAllWindows()) w.webContents.send('molly:changed');
        // a `call` channel answers {value}, which the bridge unwraps
        return { value: channel === 'molly:state' || channel === 'molly:hookCreate' ? out : true };
      });
    }
  }, state);
}

/** Lays a change over the first bot and has the page read it again. */
async function put(page: Page, harness: Harness, patch: Record<string, unknown>) {
  await harness.app.evaluate(({ BrowserWindow }, p) => {
    Object.assign((globalThis as any).__bots.bots[0], p);
    for (const w of BrowserWindow.getAllWindows()) w.webContents.send('molly:changed');
  }, patch);
}

async function open(page: Page, harness: Harness) {
  await botsRow(page).click();
  await expect(tab(page, 'Settings')).toBeVisible();
  await standBots(page, harness);
}

test('the line under a bot whose agent cannot answer leads to that agent', async ({ page, harness }) => {
  test.setTimeout(180_000);
  await open(page, harness);
  const settingsOpen = () => expect(page.getByRole('button', { name: 'Back to app', exact: true })).toBeVisible();
  const back = async () => {
    await page.getByRole('button', { name: 'Back to app', exact: true }).click();
    await expect(tab(page, 'Settings')).toBeVisible();
  };

  // Claude Code is signed out on this computer
  await put(page, harness, { harness: 'claude' });
  await expect(main(page).getByText('Claude Code is signed out.')).toBeVisible({ timeout: 30_000 });
  await main(page).getByRole('button', { name: 'Sign in', exact: true }).click();
  // the sign-in runs `claude auth login` in a terminal, which closes once it succeeds: the account then shows, and the line goes
  await expect(page.getByRole('button', { name: 'Open profile menu' })).toContainText('Claude', { timeout: 30_000 });
  await botsRow(page).click();
  await expect(tab(page, 'Settings')).toBeVisible();
  await expect(main(page).getByText('Claude Code is signed out.')).toHaveCount(0);
  // another agent the app does not find, then one that says it is signed out
  await put(page, harness, { harness: 'acp:opencode', agentProblem: 'usage-limit' });
  await expect(main(page).getByText(/is out of usage\./)).toBeVisible();
  await main(page).getByRole('button', { name: 'Agent settings', exact: true }).click();
  await settingsOpen();
  await back();
});

test.describe('on a computer with Claude Code only, and out of usage', () => {
  test.use({ harnesses: 'claude', seed: { files: (d: Dirs) => fs.writeFileSync(path.join(d.claudeHome, '.fake-limited'), '') } });

  test('a bot on the agent that is out of usage, then on one that is not installed, leads on from its line', async ({ page, harness }) => {
    test.setTimeout(180_000);
    await botsRow(page).click();
    await page.getByRole('button', { name: 'What needs my attention today?' }).click();
    const limited = main(page).getByText('Claude Code is out of usage.');
    await expect(limited).toBeVisible({ timeout: 60_000 });
    const way = limited.locator('xpath=following-sibling::button');
    await way.click();
    await expect(page.getByRole('button', { name: 'Back to app', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Back to app', exact: true }).click();
    await expect(tab(page, 'Settings')).toBeVisible();
    await standBots(page, harness);
    await put(page, harness, { harness: 'codex' });
    await expect(main(page).getByText('Codex is not installed.')).toBeVisible({ timeout: 30_000 });
    await main(page).getByRole('button', { name: 'Agent settings', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Back to app', exact: true })).toBeVisible();
  });
});

test('requests, held asks, an undelivered wait, a worker, webhooks, Slack, a tool server and a memory', async ({ page, harness }) => {
  test.setTimeout(240_000);
  await open(page, harness);
  const now = Date.now();
  const before = await page.evaluate(async () => (await (window as any).native.molly.state()).bots[0]);
  const ask = (id: string, actorName: string) => ({
    id,
    actor: actorName,
    actorName,
    source: 'github',
    status: 'held',
    createdAt: now,
    text: `From ${actorName}`,
  });
  await put(page, harness, {
    asks: [ask('a1', 'Sam'), ask('a2', 'Kim')],
    held: [{ id: 'h1', from: 'Scout', to: 'Writer', botId: before.id, chatId: 'no-such-chat' }],
  });

  await tab(page, 'Activity').click();
  await main(page).getByRole('button', { name: 'Allow Sam' }).click();
  await expect(main(page).getByRole('button', { name: 'Allow Sam' })).toHaveCount(0);
  await expect(main(page).getByRole('button', { name: 'Ignore' })).toHaveCount(1);
  await main(page).getByRole('button', { name: 'Ignore' }).click();
  await expect(main(page).getByRole('button', { name: 'Ignore' })).toHaveCount(0);
  expect(await sent(harness, 'molly:askAllow')).toEqual([[before.id, 'a1']]);
  expect(await sent(harness, 'molly:askIgnore')).toEqual([[before.id, 'a2']]);
  await main(page).getByRole('button', { name: 'Review' }).click();
  await expect(main(page).getByRole('button', { name: 'Review' })).toHaveCount(0);

  await put(page, harness, {
    held: [],
    waits: [{ id: 'w1', prompt: 'Ping the deploy', spec: { undelivered: { cause: 'The agent was not reachable' } } }],
  });
  await tab(page, 'Items').click();
  const stuck = main(page).getByRole('region', { name: 'Not delivered: Ping the deploy' });
  await stuck.getByRole('button', { name: 'Try again' }).click();
  await expect(stuck).toHaveCount(0);

  // a member of a group that could not finish: Open leads to its chat
  await harness.app.evaluate((_e, id) => {
    (globalThis as any).__bots.groups = [
      {
        id: 'g1',
        name: 'Release crew',
        replies: 'mentions',
        members: [{ botId: id, name: 'Scout' }],
        messages: [],
        items: [],
        held: [],
        listening: [{ botId: id, name: 'Scout', state: 'failed', chatId: 'worker-1' }],
      },
    ];
  }, before.id);
  await put(page, harness, { waits: [] });
  await page
    .getByRole('complementary')
    .getByRole('button', { name: /^Groups/ })
    .click();
  await main(page)
    .getByRole('button', { name: /Release crew/ })
    .click();
  await main(page).getByRole('button', { name: 'Open', exact: true }).click();
  await expect(main(page).getByText('Scout could not finish its turn')).toHaveCount(0);
  await molly(page).click();

  await put(page, harness, {
    waits: [],
    chats: [{ chatId: 'worker-1', role: 'worker', item: 7, needs: true }],
  });
  await tab(page, 'Chats').click();
  const card = main(page).getByRole('button', { name: /item #7/ });
  await card.click();
  await expect(card).toHaveCount(0);
  await molly(page).click();
  const row = page.getByRole('group', { name: /'s workers$/ }).getByRole('button');
  await row.click();
  await expect(row).toHaveAttribute('aria-current', 'page');

  await molly(page).click();
  await put(page, harness, {
    chats: [],
    memoryFacts: [{ line: '1', date: null, text: 'Likes short replies' }],
    memoryLines: 1,
  });
  await tab(page, 'Memory').click();
  await main(page).getByRole('button', { name: 'Forget: Likes short replies' }).click();
  await expect(main(page).getByText('Nothing remembered yet.')).toBeVisible();

  await harness.app.evaluate(() => {
    (globalThis as any).__bots.toolServers = [{ key: 'notes', name: 'Notes server', status: 'connected' }];
  });
  await put(page, harness, {
    settings: { ...before.settings, events: [{ id: 'h1', source: 'webhook', event: 'h1', prompt: 'Check the queue' }] },
    slack: { set: true, connected: true, team: 'Acme', error: null },
  });
  await tab(page, 'Settings').click();
  await main(page).getByRole('button', { name: 'Disconnect Slack' }).click();
  await expect(main(page).getByRole('button', { name: 'Create the Slack app' })).toBeVisible();
  const tool = main(page).getByRole('switch', { name: 'Notes server' });
  await expect(tool).toHaveAttribute('aria-checked', 'false');
  await tool.click();
  await expect(tool).toHaveAttribute('aria-checked', 'true');
  const hook = main(page)
    .locator('span')
    .filter({ hasText: /^Check the queue$/ });
  await hook.locator('xpath=following-sibling::button').click();
  await expect(hook).toHaveCount(0);
  // Make stands only for a signed-in owner: the account the page reads is a stand-in too
  await harness.app.evaluate(({ BrowserWindow }) => {
    for (const w of BrowserWindow.getAllWindows())
      w.webContents.send('mopilot:event', { signedIn: true, signingIn: false, user: null, balanceMicros: null });
  });
  await main(page).locator('#bot-hook-name').fill('Deploys');
  await main(page).locator('#bot-hook-prompt').fill('Check the deploy');
  await main(page).getByRole('button', { name: 'Make a webhook' }).click();
  await expect(main(page).getByText('Copy it now; it is not shown again:')).toBeVisible();
  await expect(main(page).locator('#bot-hook-name')).toHaveValue('');
  expect(await sent(harness, 'molly:hookCreate')).toEqual([[before.id, { name: 'Deploys', prompt: 'Check the deploy' }]]);
});

test('a chat is handed to a bot, and a template picked for a new bot says what it watches', async ({ page }) => {
  test.setTimeout(180_000);
  await botsRow(page).click();
  await expect(tab(page, 'Settings')).toBeVisible();
  const side = page.getByRole('complementary');
  await side.getByRole('button', { name: /^New bot/ }).click();
  await expect(main(page).getByText(/It watches /)).toHaveCount(0);
  await page.getByRole('button', { name: 'Start from', exact: true }).click();
  await page.getByRole('menuitemcheckbox').nth(1).click();
  await expect(main(page).getByText(/It watches /)).toBeVisible();

  await page.getByRole('button', { name: 'Back to chats' }).click();
  await standaloneNewChat(page).click();
  const composer = page.getByRole('textbox', { name: /Message|Ask/ }).first();
  await composer.fill('hand me over');
  await composer.press('Enter');
  const row = side.locator('.side-row').filter({ hasText: 'hand me over' }).first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  await row.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Hand to bot' }).click();
  const name = await page.evaluate(async () => (await (window as any).native.molly.state()).bots[0].name);
  await page.getByRole('menuitem', { name, exact: true }).click();
  await expect(page.getByText(`${name} follows this chat now.`)).toBeVisible({ timeout: 30_000 });
});
