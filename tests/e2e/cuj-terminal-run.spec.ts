// CUJ terminal-run on both harnesses: the agent runs a command in the user's Terminal panel with run_in_terminal (a card shows the exact line and the folder, Allow once), the shell prints its output, and read_terminal gives it back to the agent; a denied line types nothing.
// e2e-lane: windows — a core journey the release runs on Windows (scripts/e2e-own-runner.mjs WINDOWS_LANE_SPEC)
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect, sendAppCommand, type Harness } from './fixtures/app';
import { pickScope } from './fixtures/approvalScope';
import { openHarnessList } from './fixtures/harnessPicker';

const home = (page: Page) => page.getByRole('heading', { name: 'What should we build?' });
const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const transcript = (page: Page) => page.getByRole('main');
const sidebar = (page: Page) => page.getByRole('complementary');
const card = (page: Page) => page.locator('.sage-approval');

interface Way {
  who: 'Codex' | 'Claude Code';
  model: string;
  /** what this harness puts before the name of an in-app browser tool */
  browser: string;
}
const CODEX: Way = { who: 'Codex', model: 'Fake Model One', browser: 'browser_' };
const CLAUDE: Way = { who: 'Claude Code', model: 'Fake Sonnet', browser: 'mcp__mopilot_browser__' };

const server = http.createServer((_req, res) =>
  res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>Notes</title><h1>Notes</h1>'),
);
let site = '';
test.beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  site = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
test.afterAll(() => {
  server.closeAllConnections();
  server.close();
});

async function send(page: Page, lines: string[]) {
  await composer(page).fill(lines.join('\n'));
  await expect(composer(page)).toContainText(lines[lines.length - 1]);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
}
async function pick(page: Page, w: Way) {
  await openHarnessList(page);
  await page.locator('.hp-harnesses .hp-row', { hasText: w.who }).click();
  await page.locator('.hp-models .menu-item', { hasText: w.model }).click();
  await page.keyboard.press('Escape');
}
const expectIdle = (page: Page) => expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);

async function addProject(h: Harness) {
  const folder = path.join(h.dir, 'home', 'work', 'demo');
  fs.mkdirSync(folder, { recursive: true });
  await h.app.evaluate(({ dialog }, f) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [f] })) as any;
  }, folder);
  await sidebar(h.page).getByRole('button', { name: 'Add new project' }).click();
  await expect(sidebar(h.page).locator('.project-row', { hasText: 'demo' })).toBeVisible();
  return folder;
}

async function journey(page: Page, harness: Harness, w: Way) {
  await expect(home(page)).toBeVisible();
  const folder = await addProject(harness);
  await expect(page.getByRole('button', { name: 'Change project: demo' })).toBeVisible();
  await pick(page, w);

  // 1. the card names the exact line and the folder; Allow once types it into a new Terminal tab
  // the line the agent asks for, in the terminal's own shell: PowerShell on Windows (src/lib/platform.ts defaultShell)
  const command = process.platform === 'win32' ? 'echo W6_$(20+22)' : 'echo W6_$((20+22))';
  await send(page, [`CUCALL run_in_terminal ${JSON.stringify({ command })}`]);
  await expect(card(page)).toHaveAttribute('data-kind', 'terminalTab');
  await expect(card(page)).toContainText(`Allow ${w.who} to run this in a terminal?`);
  await expect(card(page).locator('code').first()).toHaveText(command);
  await expect(card(page)).toContainText(`in ${folder}`);
  await expect(card(page).getByRole('button', { name: /^Allow in this chat/ })).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('terminal-command-card.png') });
  await card(page)
    .getByRole('button', { name: /^Allow once/ })
    .click();
  await expect(transcript(page)).toContainText('Typed the command into terminal tab');
  await expectIdle(page);

  // 2. the shell ran it; the agent reads the output back
  await send(page, ['CUCALL read_terminal {"wait_for_output_ms":4000}']);
  await expect(transcript(page)).toContainText('W6_42');
  await expectIdle(page);

  // 3. a denied line types nothing, and the agent is told so
  await send(page, [
    `CUCALL run_in_terminal ${JSON.stringify({ command: process.platform === 'win32' ? 'echo DENIED_$(1+1)' : 'echo DENIED_$((1+1))' })}`,
  ]);
  await expect(card(page)).toHaveAttribute('data-kind', 'terminalTab');
  await card(page).getByRole('button', { name: /^Deny/ }).click();
  await expect(transcript(page)).toContainText('declined to run that command');
  await expectIdle(page);
  await send(page, ['CUCALL read_terminal {}']);
  await expect(transcript(page)).not.toContainText('DENIED_2');
  await expectIdle(page);

  // 4. a terminal that comes while the next message is being written leaves the keyboard in the message (#6766): the folder
  //    is asked about once, and the second time the terminal comes by itself, after a tool that takes a while
  const tabs = page.locator('.tb-tabs .tb-tab');
  await send(page, ['CUCALL open_terminal_tab {}']);
  await card(page)
    .getByRole('button', { name: /^Allow/ })
    .first()
    .click();
  await expectIdle(page);
  const open = await tabs.count();
  await send(page, ['CUCALL read_terminal {"wait_for_output_ms":2000}', 'CUCALL open_terminal_tab {}']);
  await composer(page).pressSequentially('and when it is done ');
  await expect(tabs).toHaveCount(open + 1);
  await page.keyboard.type('say what it printed', { delay: 20 });
  await expect(composer(page)).toHaveText('and when it is done say what it printed');
  await expectIdle(page);

  // 5. nor does the terminal left in front when the agent closes its own
  const tab_id = await page.locator('.tb-tab.active').getAttribute('data-term-tab');
  await send(page, [
    'CUCALL read_terminal {"wait_for_output_ms":2000}',
    `CUCALL stop_terminal_tab ${JSON.stringify({ tab_id, close: true })}`,
  ]);
  await composer(page).pressSequentially('and then ');
  await expect(tabs).toHaveCount(open);
  await page.keyboard.type('tidy up', { delay: 20 });
  await expect(composer(page)).toHaveText('and then tidy up');
  await expectIdle(page);

  // 6. or when it closes the page it was reading
  await send(page, [`CUCALL ${w.browser}tabs_create ${JSON.stringify({ url: site })}`]);
  await expect(card(page)).toContainText(new URL(site).host);
  await pickScope(card(page), /Allow once/);
  await expect(page.locator('.tb-tab.active')).toContainText('Notes');
  await expectIdle(page);
  const [, tabId] = /tabId: (\S+?)\./.exec(await transcript(page).innerText())!;
  await send(page, ['CUCALL read_terminal {"wait_for_output_ms":2000}', `CUCALL ${w.browser}tabs_close ${JSON.stringify({ tabId })}`]);
  await composer(page).pressSequentially('once the page is gone ');
  await expect(tabs).toHaveCount(open);
  await page.keyboard.type('write to me', { delay: 20 });
  await expect(composer(page)).toHaveText('once the page is gone write to me');
  await expectIdle(page);

  // 7. one the person picks takes it; one that comes back with its chat does not, for they went there to write
  const shell = page.locator('.pane-term:visible .xterm-helper-textarea');
  await tabs.first().click();
  await expect(shell).toBeFocused();
  await sidebar(page).getByRole('button', { name: 'New chat', exact: true }).first().click();
  await expect(home(page)).toBeVisible();
  await expect(shell).toHaveCount(0);
  await sidebar(page).locator('.thread-row').first().click();
  await expect(shell).toHaveCount(1);
  await expect(composer(page)).toBeFocused();
  // and the message box of the page a key goes to has it, though the terminal had it until then
  await page.locator('.pane-term:visible').click();
  await expect(shell).toBeFocused();
  await sendAppCommand(harness, 'back');
  await expect(home(page)).toBeVisible();
  await expect(composer(page)).toBeFocused();
}

test.use({ harnesses: 'both' });

test('terminal-run on Codex: the card names the line and folder, Allow once runs it, read_terminal returns the output; Deny types nothing', async ({
  page,
  harness,
}) => {
  await journey(page, harness, CODEX);
});

test('terminal-run on Claude Code: the card names the line and folder, Allow once runs it, read_terminal returns the output; Deny types nothing', async ({
  page,
  harness,
}) => {
  await journey(page, harness, CLAUDE);
});
