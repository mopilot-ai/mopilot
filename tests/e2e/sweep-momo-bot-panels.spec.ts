// Bug bash 2026-12-26: a bot's requests, webhooks, folders, memory, suggestions and reminders are pressed, and each result is read back from main.
// e2e-runner: nightly
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { openedExternal } from './fixtures/externalUrls';
import { send } from './fixtures/mm3Journey';

test.use({ harnesses: 'codex', env: { MOPILOT_FLAGS: 'molly=1,molly.asks=1,molly.slack=1' } });

const botsRow = (p: Page) => p.getByRole('complementary').getByRole('button', { name: /^Bots/ });
const botNav = (p: Page) => p.getByRole('navigation', { name: 'Bot' });
const tab = (p: Page, name: string) => botNav(p).getByRole('button', { name: new RegExp(`^${name}( \\d+)?$`) });
const main = (p: Page) => p.getByRole('main');
const bot = (p: Page) => p.evaluate(async () => (await (window as any).native.molly.state()).bots[0]);
const idle = (p: Page) => expect(p.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0, { timeout: 60_000 });
const call = (tool: string, args: object) => `MCPCU ${tool} ${JSON.stringify(args)}`;

test('Settings: who can ask, webhooks, the Slack app, the folder and a named folder', async ({ page, harness }) => {
  test.setTimeout(180_000);
  await botsRow(page).click();
  await tab(page, 'Settings').click();

  const mode = main(page).locator('#bot-ask-mode');
  const other = await mode.locator('option:not(:checked)').first().getAttribute('value');
  await mode.selectOption(other!);
  await expect.poll(async () => (await bot(page)).settings.asks.mode).toBe(other);
  await main(page).getByLabel('Who can ask: GitHub').fill('octocat');
  await main(page).getByRole('button', { name: 'Save Who can ask' }).click();
  await expect.poll(async () => (await bot(page)).settings.asks.github).toEqual(['octocat']);
  const full = main(page).getByRole('checkbox', { name: /Start request chats/ });
  await full.click();
  await expect.poll(async () => (await bot(page)).settings.asks.fullAccess).toBe(true);

  // signed out of MoPilot, the Sign in button stands where Make would, and opens the account page
  await main(page).getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(main(page).getByText('Finish in your browser…')).toBeVisible();
  await main(page).getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(main(page).getByText('Sign in to MoPilot to use webhooks.')).toBeVisible();
  await expect(main(page).getByRole('button', { name: 'Make a webhook' })).toHaveCount(0);
  await harness.app.evaluate(({ shell }) => {
    const seen: string[] = ((globalThis as any).opened = []);
    shell.openPath = async (file: string) => (seen.push(file), '');
  });
  const opened = () => harness.app.evaluate(() => (globalThis as any).opened as string[]);
  await main(page).getByRole('button', { name: 'Create the Slack app' }).click();
  await expect.poll(async () => (await openedExternal(harness)).join(' ')).toContain('api.slack.com');
  await main(page).locator('#bot-slack-app').fill('xapp-not-a-token');
  await main(page).locator('#bot-slack-bot').fill('xoxb-not-a-token');
  await main(page).locator('#bot-slack-owner').fill('U000000');
  await main(page).getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText(/Could not connect Slack/)).toBeVisible({ timeout: 30_000 });
  await expect(main(page).locator('#bot-slack-app')).toHaveValue('xapp-not-a-token');

  const home = (await bot(page)).home;
  await main(page)
    .locator('.settings-row')
    .filter({ has: page.getByText('Folder', { exact: true }) })
    .getByRole('button', { name: 'Open' })
    .click();
  await expect.poll(async () => await opened()).toContain(home);

  const folder = path.join(harness.dir, 'home', 'named');
  fs.mkdirSync(folder, { recursive: true });
  await page.evaluate(async ([id, dir]) => (window as any).native.molly.settings(id, { folders: [dir] }), [(await bot(page)).id, folder]);
  await main(page)
    .getByRole('button', { name: /^Remove .*named$/ })
    .click();
  await expect.poll(async () => (await bot(page)).settings.folders ?? []).toEqual([]);
});

test('a starter, then what the bot adds: a suggestion started and dismissed, a memory forgotten and undone, a reminder cancelled', async ({
  page,
}) => {
  test.setTimeout(300_000);
  await botsRow(page).click();
  const starter = page.getByRole('button', { name: 'What needs my attention today?' });
  const words = (await starter.innerText()).trim();
  await starter.click();
  await expect(main(page).getByText(`fake-codex: ${words}`).first()).toBeVisible({ timeout: 90_000 });
  await idle(page);
  for (const message of [
    call('bot_suggest', { text: 'Tag the release' }),
    call('bot_suggest', { text: 'Close the stale issue' }),
    call('bot_memory_add', { fact: 'The owner drinks green tea' }),
    call('bot_wait_create', { when: '2h', prompt: 'Check the build' }),
    call('bot_item_add', { title: 'Publish the notes', done_means: 'They are on the site' }),
    call('bot_item_update', { number: 1, status: 'needs_you', ask: 'Publish now?', options: ['Now', 'Later'], recommended: 1 }),
  ]) {
    await send(page, message);
    await idle(page);
  }

  // the Home Chat says an item waits, and Review leads to it
  await main(page)
    .getByRole('button', { name: /needs you.*Review/i })
    .click();
  const suggestion = (text: string) => main(page).locator('p').filter({ hasText: text });
  await suggestion('Close the stale issue').getByRole('button', { name: 'Dismiss' }).click();
  await expect.poll(async () => (await bot(page)).suggestions.map((s: any) => s.text)).toEqual(['Tag the release']);
  await suggestion('Tag the release').getByRole('button', { name: 'Start' }).click();
  await expect.poll(async () => (await bot(page)).items.map((i: any) => i.title)).toContain('Tag the release');

  await tab(page, 'Memory').click();
  const facts = async () => (await bot(page)).memoryFacts.map((f: any) => f.text).join('|');
  await main(page)
    .getByRole('button', { name: /^Forget: .*green tea/ })
    .click();
  await expect.poll(facts).not.toContain('green tea');
  await main(page).getByRole('button', { name: 'Undo' }).first().click();
  await expect.poll(facts).toContain('green tea');

  // an automation the bot made with its own tool is removed from Settings
  await tab(page, 'Chat').click();
  await send(page, call('bot_on_event', { source: 'github', event: 'ci_failed', prompt: 'Look at the failure' }));
  await idle(page);
  const events = async () => (await bot(page)).settings.events.length;
  await expect.poll(events).toBe(1);
  await tab(page, 'Settings').click();
  await main(page).locator('.settings-row').filter({ hasText: 'ci_failed' }).getByRole('button', { name: 'Remove' }).click();
  await expect.poll(events).toBe(0);

  await tab(page, 'Activity').click();
  await main(page).locator('p').filter({ hasText: 'Check the build' }).getByRole('button', { name: 'Cancel' }).click();
  await expect.poll(async () => (await bot(page)).waits.length).toBe(0);
});
