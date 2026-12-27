// MCP Apps: a tool with a page gets a card under its row, for Claude Code's own server and for a server added in Settings (on Kimi). The card asks before it runs a tool, opens a link or adds a message; its page reaches nothing but the bridge; a restart draws it again.
// e2e-covers: electron/mcpApps/ src/components/thread/McpAppCard.tsx src/components/thread/McpAppBlock.tsx src/lib/mcpAppHost.ts
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { shootBoth, SYSTEM_THEME } from './fixtures/shoot';

const SERVER = path.join(__dirname, 'fixtures', 'app-mcp.mjs');

const composer = (page: Page) => page.locator('.composer [contenteditable="true"], .composer textarea').first();
const send = async (page: Page, text: string) => {
  await composer(page).click();
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
};
const card = (page: Page) => page.locator('[data-mcp-app]').last();
const board = (page: Page) => card(page).frameLocator('iframe');
const log = (page: Page) => board(page).locator('#said');

async function seesBoard(page: Page) {
  await expect(card(page)).toContainText('From demo', { timeout: 60_000 });
  await expect(board(page).locator('h1')).toHaveText('Sprint board', { timeout: 30_000 });
  await expect(board(page).locator('li')).toHaveText('T-1 Ship the card');
  await expect(log(page)).toContainText('host MoPilot');
  await expect(log(page)).toContainText('result Board: T-1 is blocked');
  // the turn is over and folded ("Worked for"), the card still under its row: the reply no longer scrolls it under a click
  await expect(page.locator('.worked-for:not(.running)').last()).toBeVisible({ timeout: 60_000 });
  await expect(card(page)).toBeVisible();
}

/**
 * The frame has stopped moving. The transcript follows a card as it grows, and a click aimed into the frame while it does
 * lands beside the button.
 */
async function holdsStill(page: Page) {
  let before = '';
  await expect
    .poll(
      async () => {
        const now = JSON.stringify(await card(page).locator('iframe').boundingBox());
        const same = now === before;
        before = now;
        return same;
      },
      { intervals: [400] },
    )
    .toBe(true);
}

/** A question takes a click once it has stood a moment. */
async function answer(bar: Locator, name: string) {
  const button = bar.getByRole('button', { name, exact: true });
  await expect(button).toBeEnabled();
  await button.click();
}

/** The page's own probes: no parent document, storage, undeclared network or bridge of the app's, nor the keyboard of who is typing. */
async function seesIsolation(page: Page) {
  await expect(board(page).locator('#probe')).toHaveText('parent blocked\nstorage blocked\nfetch blocked\nbridge blocked\nfocus blocked', {
    useInnerText: true,
  });
  await expect(composer(page)).toBeFocused();
}

/** A page that scrolls to its last line stays in its frame: the chat does not move under its reader. */
async function scrollsOnlyItself(page: Page) {
  await page.setViewportSize({ width: 1100, height: 420 });
  const chat = page.locator('.thread-scroll:visible').first();
  await card(page).evaluate((el) => el.scrollIntoView({ block: 'end' }));
  await chat.evaluate((el) => el.scrollBy(0, -200));
  await holdsStill(page);
  const before = await chat.evaluate((el) => el.scrollTop);
  const last = board(page).locator('#probe');
  await last.evaluate((el) => el.scrollIntoView());
  await last.evaluate((el) => el.scrollIntoView(false));
  await last.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await holdsStill(page);
  expect(await chat.evaluate((el) => el.scrollTop)).toBe(before);
  await page.setViewportSize({ width: 1100, height: 900 });
}

test.describe('Claude Code’s own server', () => {
  test.use({ harnesses: 'claude', seed: { uiState: SYSTEM_THEME }, env: { FAKE_CLAUDE_APPS: '1' } });

  test('the card draws with the result, asks before a tool, a link and a message, and draws again after a restart', async ({
    page,
    harness,
  }) => {
    await page.setViewportSize({ width: 1100, height: 900 });
    await send(page, 'Show me the sprint board APPBOARD');
    await seesBoard(page);
    await seesIsolation(page);
    await expect(page.locator('[data-mcp-app]')).toHaveCount(1);
    await shootBoth(page, harness.app, 'mcp-app-card');
    await scrollsOnlyItself(page);

    await holdsStill(page);
    await board(page).locator('#move').click();
    const question = card(page).getByRole('group', { name: 'Let this card run move_task?' });
    await expect(question).toContainText('A card from demo wants to run this tool.');
    await expect(question).toContainText('Arguments: {"id":"T-1"}');
    await shootBoth(page, harness.app, 'mcp-app-ask');
    expect(harness.claudeLog().some((e) => e.kind === 'mcpAppCall')).toBe(false);
    await answer(question, 'Allow once');
    await expect(log(page)).toContainText('move "Moved T-1"');
    await expect.poll(() => harness.claudeLog().filter((e) => e.kind === 'mcpAppCall').length).toBe(1);

    await holdsStill(page);
    await board(page).locator('#link').click();
    const link = card(page).getByRole('group', { name: 'Open this link?' });
    await expect(link).toContainText('https://example.com/T-1');
    await shootBoth(page, harness.app, 'mcp-app-link');
    await answer(link, 'Cancel');
    await expect(log(page)).toContainText('link {"isError":true}');

    await holdsStill(page);
    await board(page).locator('#say').click();
    const message = card(page).getByRole('group', { name: 'Add this to your message?' });
    await expect(message).toContainText('What blocks T-1?');
    await answer(message, 'Add');
    await expect(composer(page)).toHaveText(/What blocks T-1\?/);

    await page.setViewportSize({ width: 640, height: 900 });
    await shootBoth(page, harness.app, 'mcp-app-narrow');
    await page.setViewportSize({ width: 1100, height: 900 });

    const chat = await page.locator('[data-sidebar-chat]').first().getAttribute('data-sidebar-chat');
    await harness.relaunch();
    const after = harness.page;
    await after.locator(`[data-sidebar-chat="${chat}"]`).first().click();
    await seesBoard(after);
    await shootBoth(after, harness.app, 'mcp-app-restarted');
  });
});

test.describe('a server added in Settings, on Kimi', () => {
  test.use({ harnesses: 'none', acp: { kimi: { resume: true } }, seed: { uiState: SYSTEM_THEME } });

  test('the gateway’s tool gets the same card, and its own call asks in the card', async ({ page, harness }) => {
    await page.setViewportSize({ width: 1100, height: 900 });
    const offered = await page.evaluate(async (server) => {
      const native = (window as any).native;
      const spec = { name: 'demo', launch: { type: 'stdio', command: 'node', args: [server], env: {} } };
      const added = await native.gateway.add(spec, `node ${server}`);
      if (!added.ok) throw new Error(added.error);
      for (let i = 0; i < 100; i++) {
        const list = await native.gateway.list();
        const tool = list.servers?.[0]?.tools.find((t: any) => t.name === 'show_board');
        if (tool) return tool.offered as string;
        await new Promise((r) => setTimeout(r, 200));
      }
      throw new Error('the server did not start');
    }, SERVER);
    await send(page, `Show me the sprint board MCPTOOL ${offered} {}`);
    await seesBoard(page);
    await seesIsolation(page);
    await holdsStill(page);
    await board(page).locator('#move').click();
    const question = card(page).getByRole('group', { name: 'Let this card run move_task?' });
    await answer(question, 'Allow for this card');
    await expect(log(page)).toContainText('move "Moved T-1"');
    await holdsStill(page);
    await board(page).locator('#move').click();
    // allowed for this card, so no second question: a failure says whether one came up or what the card logged
    await expect
      .poll(async () => ((await question.count()) ? `asked again: ${await question.innerText()}` : log(page).innerText()))
      .toMatch(/move "Moved T-1"[\s\S]*move "Moved T-1"/);
    await expect(question).toHaveCount(0);
    await shootBoth(page, harness.app, 'mcp-app-kimi');

    // the reloaded rows carry the same ids, so the card is found again
    const chat = await page.locator('[data-sidebar-chat]').first().getAttribute('data-sidebar-chat');
    await harness.relaunch();
    await harness.page.locator(`[data-sidebar-chat="${chat}"]`).first().click();
    await seesBoard(harness.page);
  });
});
