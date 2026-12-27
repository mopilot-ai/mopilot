// An MCP server added once in Settings › Connectors is used by every agent, when its row says: the open Claude Code chat from its next turn, a new Codex chat and a new chat of an ACP agent, all on the one running server. A tool that does more than read asks first, and a server switched off is refused at once in the chats that had it. The server is a real one on stdio (fixtures/notes-mcp.mjs); the agents are the scripted ones, which call the tool by the name MoPilot offers it under.
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { call, chat, codexLogin, home, send, sidebar, transcript } from './fixtures/peerChats';
import { openSettingsSection, settingsEntry } from './fixtures/settings';
import { shootBoth, SYSTEM_THEME } from './fixtures/shoot';

const NOTES = path.join(__dirname, 'fixtures', 'notes-mcp.mjs');

test.use({ harnesses: 'both', acp: { kimi: {} }, seed: { ...codexLogin, uiState: { prefs: SYSTEM_THEME.prefs } } });

async function openMcpServers(page: Page) {
  await page.locator('.sidebar-title').first().click();
  await settingsEntry(page).click();
  await openSettingsSection(page, 'connectors');
  await page.locator('.settings-group', { hasText: 'MCP servers' }).scrollIntoViewIfNeeded();
}
const backToApp = (page: Page) => page.locator('.side-row', { hasText: 'Back to app' }).click();
const openChat = (page: Page, title: string) => sidebar(page).locator('.thread-row', { hasText: title }).click();

test('a server added in Settings is used by an open Claude Code chat, a new Codex chat and a new ACP chat, and refused once it is off', async ({
  page,
  harness,
}) => {
  test.slow();
  await page.setViewportSize({ width: 1100, height: 760 });
  await expect(home(page)).toBeVisible();
  await chat(page, harness, 'Claude Code', 'hello', 'Planning');

  await openMcpServers(page);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByLabel('Name').fill('Notes');
  await page.getByLabel('Command').fill(`node ${NOTES}`);
  await page.getByRole('button', { name: 'Review' }).click();
  await page.getByRole('group', { name: 'Review before it runs' }).getByRole('button', { name: 'Add and run' }).click();
  const row = page.locator('.mcp-server', { hasText: 'Notes' });
  await expect(row).toContainText('On, 2 tools');
  await row.click();
  await shootBoth(page, harness.app, 'mcp-server-on');
  // the names chats know its tools by carry a tag of the server
  const offered: string[] = await page.evaluate(async () => {
    const view = await (window as any).native.gateway.list();
    return view.servers.flatMap((s: any) => s.tools.map((t: any) => t.offered));
  });
  const tool = (name: string) => offered.find((n) => n.endsWith(`_${name}`))!;
  expect(offered).toEqual([tool('add_note'), tool('read_notes')]);
  await backToApp(page);

  // the chat that was already open: its next turn has the tools, and the one that changes something asks first
  await openChat(page, 'Planning');
  await send(page, call('Claude Code', tool('add_note'), { text: 'buy milk' }));
  const ask = page.locator('.approval-card');
  await expect(ask).toContainText('Run add_note on Notes?');
  await shootBoth(page, harness.app, 'mcp-server-asks');
  await ask.getByRole('button', { name: /Allow once/ }).click();
  await expect(transcript(page)).toContainText('Added buy milk');

  // Codex and an ACP agent, in chats started since: the same server, so the note is there; reading asks nothing
  await chat(page, harness, 'Codex', 'hello there', 'Shopping');
  await send(page, call('Codex', tool('read_notes'), {}));
  await expect(transcript(page)).toContainText('Notes: buy milk');
  await chat(page, harness, 'Kimi Code', 'hello again', 'Errands');
  await send(page, `MCPTOOL ${tool('read_notes')} {}`);
  await expect(transcript(page)).toContainText('Notes: buy milk');
  await expect(ask).toHaveCount(0);
  await shootBoth(page, harness.app, 'mcp-server-used');

  // switched off, no chat that had it can use it
  await openMcpServers(page);
  await row.getByRole('switch', { name: 'Notes on or off' }).click();
  await expect(row).toContainText('Off');
  await backToApp(page);
  for (const [title, line] of [
    ['Planning', call('Claude Code', tool('read_notes'), {})],
    ['Shopping', call('Codex', tool('read_notes'), {})],
  ]) {
    await openChat(page, title);
    await send(page, line);
    await expect(transcript(page)).toContainText('[cu: error:');
    await expect(transcript(page).getByText('Notes: buy milk')).toHaveCount(title === 'Shopping' ? 1 : 0);
  }
  await shootBoth(page, harness.app, 'mcp-server-off-in-a-chat');
});
