// What the owner does on a bot's items reaches the bot, in the real app: an answer picked on an item goes into the bot's chat as the owner's own message on every kind of agent; one the agent refuses is said and changes nothing; a worker that stops to ask is seen from anywhere; one the quit cut off waits with Continue while one that had finished does not; a room says what each member is doing.
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect, type Harness } from './fixtures/app';
import { send } from './fixtures/mm3Journey';
import { SYSTEM_THEME, shootBoth } from './fixtures/shoot';

// the row carries what needs its owner ("Bots , 1 needs you")
const botsRow = (p: Page) => p.getByRole('complementary').getByRole('button', { name: /^Bots/ });
const tab = (p: Page, name: string) => p.getByRole('button', { name, exact: true });
const main = (p: Page) => p.getByRole('main');
const nav = (p: Page) => p.locator('.page-nav-column .sidebar-section[aria-label="Bots"]');
const FLAGS = { MOPILOT_FLAGS: 'molly=1' };

/** Bots open on the first bot, its first message sent and answered by the agent named `says`. */
async function meet(page: Page, says: string) {
  await botsRow(page).click();
  await page.getByLabel(/^Message /).fill('hello');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(main(page).getByText(`${says}: hello`, { exact: true })).toBeVisible({ timeout: 90_000 });
  await idle(page);
}

const idle = (page: Page) => expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0, { timeout: 60_000 });

/** Has the bot call each tool in turn, one message each. */
async function have(page: Page, ...calls: string[]) {
  for (const call of calls) {
    await send(page, call);
    await idle(page);
  }
}

/** The chats started from another chat, by id (main's journal). */
const childIds = (h: Harness): string[] => {
  try {
    return Object.keys(JSON.parse(fs.readFileSync(path.join(h.dir, 'userData', 'orchestration.json'), 'utf8')).children ?? {});
  } catch {
    return [];
  }
};

const codex = (tool: string, args: object) => `MCPCU ${tool} ${JSON.stringify(args)}`;

const AGENTS = [
  { name: 'Codex', says: 'fake-codex', use: { harnesses: 'codex' as const, acp: {} }, call: codex },
  {
    name: 'Claude Code',
    says: 'fake-claude',
    use: { harnesses: 'claude' as const, acp: {} },
    call: (tool: string, args: object) => `CUCALL ${tool} ${JSON.stringify(args)}`,
  },
  {
    name: 'an ordinary agent',
    says: 'fake-acp',
    use: { harnesses: 'none' as const, acp: { opencode: {} } },
    // its arguments hold no space
    call: (tool: string, args: object) => `MCPTOOL ${tool} ${JSON.stringify(args).replace(/ /g, '\\u0020')}`,
  },
];

for (const agent of AGENTS) {
  test.describe(`a bot on ${agent.name}`, () => {
    test.use({ ...agent.use, env: FLAGS, seed: { uiState: SYSTEM_THEME } });

    test('an answer picked on an item is the owner’s message in its chat, and the item goes back to work', async ({ harness, page }) => {
      test.setTimeout(240_000);
      await meet(page, agent.says);
      const ask = { number: 1, status: 'needs_you', ask: 'Publish **now**?', options: ['Now', 'Later'], recommended: 1 };
      await have(
        page,
        agent.call('bot_item_add', { title: 'Publish the notes', done_means: 'They are on the site' }),
        agent.call('bot_item_update', ask),
      );
      const items = page.getByRole('navigation', { name: 'Bot' }).getByRole('button', { name: /^Items/ });
      await expect(items).toContainText('1');
      await items.click();
      await page.getByRole('button', { name: /Publish the notes/ }).click();
      await expect(page.getByLabel('Answer in your own words')).toBeVisible();
      // its words are Markdown, as in the chat
      await expect(main(page).locator('strong', { hasText: 'now' })).toBeVisible();
      await shootBoth(page, harness.app, 'bots-item-asks');
      await page.getByRole('button', { name: /^Now/ }).click();
      // it goes on under In progress and stays open there, with the answer on it
      await expect(page.getByLabel('Comment on this item')).toBeVisible({ timeout: 30_000 });
      await expect(items).not.toContainText('1');
      await shootBoth(page, harness.app, 'bots-item-answered');
      await tab(page, 'Chat').click();
      await expect(main(page).getByText('My answer: Now').first()).toBeVisible();
      // the agent got the owner's words: some echo the bot's context block first, so the answer holds them, not starts with them
      await expect(main(page).getByText(new RegExp(`${agent.says}:[\\s\\S]*On item #1`))).toBeVisible({ timeout: 60_000 });
      await shootBoth(page, harness.app, 'bots-answer-in-chat');
    });
  });
}

test.describe('when the agent refuses', () => {
  test.use({ harnesses: 'codex', env: { ...FLAGS, FAKE_CODEX_FAIL: 'turn/start' }, seed: { uiState: SYSTEM_THEME } });

  test('an answer says why and changes nothing, and goes once the agent takes it again', async ({ harness, page }) => {
    test.setTimeout(240_000);
    const works = `${harness.env.FAKE_CODEX_LOG}.unfail`;
    fs.writeFileSync(works, '');
    await meet(page, 'fake-codex');
    await have(
      page,
      codex('bot_item_add', { title: 'Publish the notes' }),
      codex('bot_item_update', { number: 1, status: 'needs_you', ask: 'Publish now?', options: ['Now', 'Later'] }),
    );
    fs.rmSync(works);
    await page
      .getByRole('navigation', { name: 'Bot' })
      .getByRole('button', { name: /^Items/ })
      .click();
    await page.getByRole('button', { name: /Publish the notes/ }).click();
    await page.getByRole('button', { name: 'Now', exact: true }).click();
    await expect(page.getByText(/Could not send your answer/)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByLabel('Answer in your own words')).toBeVisible();
    await shootBoth(page, harness.app, 'bots-answer-refused');
    // an item opened meanwhile stays planned, and says why
    await page.getByRole('button', { name: 'New item' }).click();
    await page.getByLabel('What is the work?').fill('Tag the build');
    await page.getByRole('button', { name: 'Open item' }).click();
    await expect(page.getByText(/has not started on it/)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('Planned', { exact: true }).first()).toBeVisible();
    await shootBoth(page, harness.app, 'bots-item-not-started');
    // the refused words are not left in the chat to go out later
    await tab(page, 'Chat').click();
    await expect(page.locator('.queue-row')).toHaveCount(0);
    fs.writeFileSync(works, '');
    await page
      .getByRole('navigation', { name: 'Bot' })
      .getByRole('button', { name: /^Items/ })
      .click();
    await page.getByRole('button', { name: /Publish the notes/ }).click();
    await page.getByRole('button', { name: 'Now', exact: true }).click();
    await expect(page.getByLabel('Comment on this item')).toBeVisible({ timeout: 30_000 });
    const answers = harness.codexLog().filter((e) => e.method === 'turn/start' && JSON.stringify(e.params).includes('My answer: Now'));
    // the first try was refused, the second taken; nothing in between
    expect(answers).toHaveLength(2);
  });
});

/** The words that make the bot start a worker on one of its items (in its home folder: it names no project). */
const worker = (item: number, title: string, task: string) => codex('bot_worker_start', { item, title, task });

test.describe('its workers', () => {
  test.use({ harnesses: 'codex', env: FLAGS, seed: { uiState: SYSTEM_THEME } });

  test('one that stops to ask is seen from anywhere in the app, until it is answered', async ({ harness, page }) => {
    test.setTimeout(240_000);
    await meet(page, 'fake-codex');
    await have(page, codex('bot_item_add', { title: 'Run the checks' }));
    // the worker asks before its command; written so that the bot's own turn does not read the word
    await send(page, worker(1, 'Check runner', 'APPROVECMD now').replace('APPROVECMD', 'APPROV\\u0045CMD'));
    await expect.poll(() => childIds(harness).length, { timeout: 60_000 }).toBe(1);
    await idle(page);
    const request = page.locator('.needs-you-row');
    await expect(request).toBeVisible({ timeout: 60_000 });
    await expect(nav(page).getByRole('img', { name: 'Needs you' }).first()).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Bot' }).getByRole('button', { name: /^Chats/ })).toContainText('1');
    await shootBoth(page, harness.app, 'bots-worker-asks');
    await page
      .getByRole('navigation', { name: 'Bot' })
      .getByRole('button', { name: /^Items/ })
      .click();
    await expect(main(page).getByRole('img', { name: 'Its worker needs you' })).toBeVisible();
    await main(page)
      .getByRole('button', { name: /Run the checks/ })
      .click();
    await expect(page.getByText('It needs your approval')).toBeVisible();
    await shootBoth(page, harness.app, 'bots-item-worker-asks');
    // no list of chats shows a bot's chats: away from the page, the Bots row says it
    await page.getByRole('button', { name: 'Back to chats' }).click();
    const row = page.getByRole('complementary').getByRole('button', { name: /^Bots/ });
    await expect(row).toContainText(', 1 needs you');
    await shootBoth(page, harness.app, 'bots-asks-from-elsewhere');
    await row.click();
    await request
      .getByRole('button', { name: /^(Yes|Allow)/ })
      .first()
      .click();
    await expect(request).toHaveCount(0, { timeout: 30_000 });
    await expect(nav(page).getByRole('img', { name: 'Needs you' })).toHaveCount(0, { timeout: 30_000 });
    await page.getByRole('button', { name: 'Back to chats' }).click();
    await expect(row).not.toContainText(/needs? you/);
  });

  test('after a quit only the one cut off waits, and Continue sends it on in its own chat', async ({ harness, page }) => {
    test.setTimeout(300_000);
    await meet(page, 'fake-codex');
    await have(page, codex('bot_item_add', { title: 'Long work' }), codex('bot_item_add', { title: 'Quick work' }));
    // SLOW (the worker's turn runs until it is stopped) is written so that the bot's own turn does not read it
    await send(page, worker(1, 'Long worker', 'Report on SLOW things').replace('SLOW', 'SL\\u004fW'));
    await expect.poll(() => childIds(harness).length, { timeout: 60_000 }).toBe(1);
    const [long] = childIds(harness);
    await idle(page);
    await send(page, worker(2, 'Quick worker', 'Report at once'));
    await expect.poll(() => childIds(harness).length, { timeout: 60_000 }).toBe(2);
    const quick = childIds(harness).find((id) => id !== long)!;
    await idle(page);
    const turn = (p: Page, id: string) => p.evaluate(async (chat) => (await window.native.session.snapshot(chat))?.turn ?? null, id);
    await expect.poll(() => turn(page, long)).toBe('running');
    await expect.poll(() => turn(page, quick)).toBe('idle');

    await harness.relaunch();
    const again = harness.page;
    await botsRow(again).click();
    const items = again.getByRole('navigation', { name: 'Bot' }).getByRole('button', { name: /^Items/ });
    await expect(items).toContainText('1', { timeout: 30_000 });
    await items.click();
    await main(again)
      .getByRole('button', { name: /Long work/ })
      .click();
    await expect(again.getByText('Its worker stopped when MoPilot closed.')).toBeVisible();
    await main(again)
      .getByRole('button', { name: /Quick work/ })
      .click();
    await expect(again.getByRole('button', { name: 'Continue', exact: true })).toHaveCount(1);
    await shootBoth(again, harness.app, 'bots-worker-cut-off');
    await again.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(again.getByText('Its worker stopped when MoPilot closed.')).toHaveCount(0, { timeout: 30_000 });
    const told = () =>
      harness
        .codexLog()
        .filter((e) => e.method === 'turn/start' && JSON.stringify(e.params).includes('MoPilot closed while you were working on item #1'))
        .map((e) => e.params.threadId);
    await expect.poll(told, { timeout: 60_000 }).toEqual([long]);
    await again.getByRole('button', { name: 'Open worker' }).first().click();
    await expect(
      main(again)
        .getByText(/Carry on/)
        .first(),
    ).toBeVisible({ timeout: 30_000 });
    await shootBoth(again, harness.app, 'bots-worker-continued');
  });
});

test.describe('a room of bots', () => {
  test.use({ harnesses: 'codex', env: FLAGS, seed: { uiState: SYSTEM_THEME } });

  test('says who answers, who is paused and who finished without a word, and shows what a bot posts', async ({ harness, page }) => {
    test.setTimeout(240_000);
    const release = `${harness.env.FAKE_CODEX_LOG}.release`;
    await botsRow(page).click();
    await page.getByRole('button', { name: 'New bot' }).click();
    await page.locator('#first-bot-name').fill('Scout');
    await page.getByRole('button', { name: 'Create Scout' }).click();
    await expect(nav(page).getByRole('button', { name: /Scout/ })).toBeVisible();
    await tab(page, 'Settings').click();
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Resume', exact: true })).toBeVisible();

    // the first group starts from New bot; the Groups row is there once one exists
    await page.getByRole('button', { name: 'New bot' }).click();
    await page.getByRole('button', { name: 'New group' }).click();
    await page.locator('#group-name').fill('Release');
    for (const name of ['Molly', 'Scout']) await page.getByRole('switch', { name, exact: true }).click();
    await shootBoth(page, harness.app, 'bots-new-group');
    await page.getByRole('button', { name: 'Make the group' }).click();
    const say = async (text: string) => {
      await page.getByLabel('Message the group').fill(text);
      await page.getByLabel('Message the group').press('Enter');
    };
    await say('SLOW plan the release');
    await expect(page.getByText(/is answering…/)).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText('Scout is paused')).toBeVisible();
    await shootBoth(page, harness.app, 'bots-room-answering');
    fs.writeFileSync(release, '');
    await expect(page.getByText(/finished without posting/)).toBeVisible({ timeout: 60_000 });
    await shootBoth(page, harness.app, 'bots-room-silent');
    await say(codex('group_post', { text: 'The notes are **ready**.' }));
    // the room's history in the prompt still holds SLOW, so this turn is held too until it is released once more
    fs.writeFileSync(release, '');
    // the owner's own message holds the same words, so look at the one Molly posted
    await expect(
      main(page)
        .getByRole('listitem')
        .filter({ hasText: /^Molly ·/ })
        .locator('strong', { hasText: 'ready' }),
    ).toBeVisible({
      timeout: 60_000,
    });
    await expect(page.getByText(/is answering…|finished without posting/)).toHaveCount(0, { timeout: 30_000 });
    await shootBoth(page, harness.app, 'bots-room-posted');
    await main(page).getByRole('button', { name: 'Delete…' }).scrollIntoViewIfNeeded();
    await shootBoth(page, harness.app, 'bots-room-members');
  });
});
