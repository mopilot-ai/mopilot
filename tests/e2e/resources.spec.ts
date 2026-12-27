// Settings > Resources in the real app: two Claude Code chats, one with a process of its own, their rows and sum, End on one
// and a message that starts it again, a terminal and a browser tab with End on each, the low-disk line from a stubbed reading,
// and a default machine: online (the new chat names it, its row warns, a standalone chat too), dropping under a draft,
// given up for This Mac by hand over a reload, an unsent message kept where it is (also on a machine that stops answering),
// a temporary chat, and offline for a new chat.
// e2e-covers: src/components/pages/settings/Resources.tsx src/components/sidebar/LowResourceLine.tsx electron/app/ipc/resources.cjs
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Page } from '@playwright/test';
import { test, expect, sendAppCommand, type Harness } from './fixtures/app';
import { openSettingsSection } from './fixtures/settings';
import { shootBoth, SYSTEM_THEME } from './fixtures/shoot';
import { goToChat } from './fixtures/sidebar';

// processes are read with ps, which Windows has none of
test.skip(process.platform === 'win32', 'memory per process is not read on Windows');

const MACHINE = 'ssh:me@studio';
const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const transcript = (page: Page) => page.getByRole('main');
const sidebar = (page: Page) => page.getByRole('complementary');

async function send(page: Page, text: string) {
  await composer(page).fill(text);
  await expect(composer(page)).toHaveText(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
}

async function openSettings(harness: Harness, section: string) {
  await sendAppCommand(harness, 'settings');
  await openSettingsSection(harness.page, section);
}

async function openResources(harness: Harness) {
  const { page } = harness;
  await openSettings(harness, 'about');
  await page.getByRole('main').getByRole('button', { name: 'Open', exact: true }).first().click();
  await expect(page.getByRole('heading', { name: 'Resources' })).toBeVisible();
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

// the chat's own process, should a step fail before End takes it
let child = 0;
let server: Server | null = null;
test.afterEach(() => {
  server?.close();
  if (child && alive(child)) process.kill(child);
});

/** A reload, once the app is up again: the sidebar's chats come with boot, which also starts following the theme. */
async function reload(page: Page) {
  await page.reload();
  await expect(sidebar(page).locator('[data-sidebar-chat]').first()).toBeVisible();
}

test.use({ harnesses: 'claude', seed: { uiState: SYSTEM_THEME } });

test('what is using this computer: rows, End, the low-disk line and an offline default machine', async ({ harness }) => {
  const { page, app } = harness;
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  await send(page, 'CHILD first chat');
  const reply = transcript(page).getByText(/fake-claude: CHILD first chat.*\[child: \d+\]/);
  await expect(reply).toBeVisible();
  child = Number(/\[child: (\d+)\]/.exec((await reply.textContent())!)![1]);
  const first = await sidebar(page).locator('[data-sidebar-chat]').first().getAttribute('data-sidebar-chat');
  await sidebar(page).getByRole('button', { name: 'New chat', exact: true }).first().click();
  await send(page, 'second chat');
  await expect(transcript(page).getByText('fake-claude: second chat', { exact: true })).toBeVisible();

  await openResources(harness);
  const rows = page.getByRole('main').locator('.settings-row', { hasText: 'Claude Code ·' });
  // two chats at least (a CLI started ahead for the next chat is listed too: it costs memory like any other)
  await expect.poll(() => rows.count()).toBeGreaterThanOrEqual(2);
  await expect(page.getByRole('main').getByText(/^Running · [\d.]+ [MG]B$/)).toBeVisible();
  const withChild = rows.filter({ hasText: 'processes' });
  await expect(withChild.first()).toBeVisible();
  await expect(page.getByRole('main').getByText('Unused worktrees', { exact: true })).toBeVisible();
  await shootBoth(page, app, 'resources');

  // End on the chat with the child: its agent and what it started go, the chat stays
  expect(alive(child)).toBe(true);
  await withChild.first().getByRole('button', { name: /^End / }).click();
  await expect(withChild).toHaveCount(0);
  await expect.poll(() => alive(child), { timeout: 20_000 }).toBe(false);
  await page.getByRole('button', { name: 'Back to app' }).click();
  await goToChat(page, sidebar(page).locator(`[data-sidebar-chat="${first}"]`));
  await send(page, 'again');
  await expect(transcript(page).getByText('fake-claude: again', { exact: true })).toBeVisible();

  // a terminal with a command running and a browser tab: their rows, and End on each
  await sendAppCommand(harness, 'toggle-bottom-panel');
  await page.locator('.bottom-panel .xterm-helper-textarea').focus();
  await page.keyboard.type('sleep 300');
  await page.keyboard.press('Enter');
  const site = createServer((_req, res) => res.end('<title>Resource tab</title>hello'));
  await new Promise<void>((done) => site.listen(0, '127.0.0.1', done));
  server = site;
  await sendAppCommand(harness, 'open-browser-tab', `http://127.0.0.1:${(site.address() as AddressInfo).port}/`);
  await openResources(harness);
  const main = page.getByRole('main');
  const terminal = main.locator('.settings-row', { hasText: 'Running sleep' });
  await expect(terminal).toBeVisible();
  await expect(terminal).toContainText(/Terminal · \S/);
  const tab = main.locator('.settings-row', { hasText: 'Resource tab' });
  await expect(tab).toContainText('Browser tab ·');
  await shootBoth(page, app, 'resources-terminal-and-tab');
  await terminal.getByRole('button', { name: /^End / }).click();
  await expect(page.getByRole('alertdialog')).toContainText('A command is running');
  await page.getByRole('alertdialog').getByRole('button', { name: 'End', exact: true }).click();
  await expect(terminal).toHaveCount(0);
  await tab.getByRole('button', { name: /^End / }).click();
  await expect(tab).toHaveCount(0);
  await page.getByRole('button', { name: 'Back to app' }).click();

  // this Mac runs low on disk: one line under the chats, which opens the page and can be dismissed
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('resources:health');
    ipcMain.handle('resources:health', () => ({ freeDisk: 1e9, memoryCritical: false }));
  });
  await reload(page);
  const low = sidebar(page).getByRole('button', { name: 'Low on disk space', exact: true });
  await expect(low).toBeVisible();
  // the line stays inside the sidebar: its x stands over the footer's last button
  const middle = async (name: string) => {
    const box = (await sidebar(page).getByRole('button', { name, exact: true }).boundingBox())!;
    return box.x + box.width / 2;
  };
  expect(Math.abs((await middle('Dismiss')) - (await middle('Report a bug')))).toBeLessThanOrEqual(2);
  await shootBoth(page, app, 'low-disk-line');
  await low.click();
  await expect(page.getByRole('heading', { name: 'Resources' })).toBeVisible();
  await page.getByRole('button', { name: 'Back to app' }).click();
  await sidebar(page).getByRole('button', { name: 'Dismiss' }).click();
  await expect(low).toHaveCount(0);

  // new chats start on a machine: the new chat says so, and its row warns that it is low on disk
  // `tell`: the open window hears of it too, as from main's heartbeat
  const studio = (status: string, tell = false) =>
    app.evaluate(
      ({ ipcMain, BrowserWindow }, { machine, tell }) => {
        // machines show only for an account that has Host
        ipcMain.removeHandler('host:access');
        ipcMain.handle('host:access', () => true);
        ipcMain.removeHandler('host:machines');
        ipcMain.handle('host:machines', () => ({ machines: [machine], resolved: true, registryUnreadable: false }));
        ipcMain.removeHandler('host:health');
        ipcMain.handle('host:health', () => ({ value: { freeDisk: 1e9, memoryCritical: false } }));
        if (tell)
          for (const w of BrowserWindow.getAllWindows()) w.webContents.send('host:machines', { machines: [machine], resolved: true });
      },
      { machine: { id: MACHINE, name: 'Studio', note: '', status, agents: [] }, tell },
    );
  const runOn = page.locator('button.host-ctx');
  const newChat = () => sidebar(page).getByRole('button', { name: 'New chat', exact: true }).first().click();
  await studio('online');
  await page.evaluate(async (id) => {
    await window.native.prefs.patch({ newChatMachine: { id, name: 'Studio' } }, []);
  }, MACHINE);
  await reload(page);
  await newChat();
  await expect(runOn).toHaveAttribute('aria-label', /^Run on: Studio/);
  await shootBoth(page, app, 'new-chat-on-default-machine');
  // File > New Standalone Chat is a chat without a project: it starts where Settings says, not on this computer
  await sendAppCommand(harness, 'new-standalone');
  await expect(runOn).toHaveAttribute('aria-label', /^Run on: Studio/);
  // the machine drops while the draft is on screen (sleep, a lost link): the draft stays there and says so
  await studio('offline', true);
  // the strip over the composer, in the machine row's own words for why it is away
  const away = page.locator('.host-away-strip');
  await expect(away).toContainText('Studio');
  await expect(runOn).toHaveAttribute('aria-label', /^Run on: Studio/);
  await shootBoth(page, app, 'new-chat-default-drops');
  await studio('online', true);
  await expect(away).toHaveCount(0);
  // This Mac picked by hand is still picked after a restart of the window, whatever the setting says
  await runOn.click();
  await page.getByRole('menuitemradio').filter({ hasText: 'This Mac' }).click();
  await expect(runOn).toHaveAttribute('aria-label', /^Run on: This Mac/);
  await expect
    .poll(() => page.evaluate(async () => ((await window.native.state.read()) as { newChatRunOn?: { id: string } }).newChatRunOn?.id))
    .toBe('local');
  await reload(page);
  await expect(runOn).toHaveAttribute('aria-label', /^Run on: This Mac/);
  await newChat();
  await expect(runOn).toHaveAttribute('aria-label', /^Run on: Studio/);
  // a message not sent yet stays where it is: New chat comes back to it on This Mac
  await runOn.click();
  await page.getByRole('menuitemradio').filter({ hasText: 'This Mac' }).click();
  await composer(page).fill('written, not sent');
  await sidebar(page).locator(`[data-sidebar-chat="${first}"]`).click();
  await newChat();
  await expect(runOn).toHaveAttribute('aria-label', /^Run on: This Mac/);
  await expect(composer(page)).toHaveText('written, not sent');
  // sent, the pick ends with its chat: the next new chat is Studio's again
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(transcript(page).getByText('fake-claude: written, not sent', { exact: true })).toBeVisible();
  await newChat();
  await expect(runOn).toHaveAttribute('aria-label', /^Run on: Studio/);
  // one written for the default machine is still there after a reload, though the machine no longer answers
  await composer(page).fill('for the studio');
  await expect.poll(() => page.evaluate(async () => (await window.native.speech.textDrafts())?.home?.text)).toBe('for the studio');
  await studio('offline');
  await reload(page);
  await expect(away).toContainText('Studio');
  await expect(runOn).toHaveAttribute('aria-label', /^Run on: Studio/);
  await expect(composer(page)).toHaveText('for the studio');
  await shootBoth(page, app, 'written-draft-on-away-machine');
  // a temporary chat is this computer's, whatever the draft was on
  await sendAppCommand(harness, 'new-temp-chat');
  await expect(runOn).toHaveAttribute('aria-label', /^Run on: This Mac/);
  await composer(page).fill('');
  await studio('online');
  await reload(page);
  await newChat();
  await expect(runOn).toHaveAttribute('aria-label', /^Run on: Studio/);
  await openSettings(harness, 'connections');
  await page.getByRole('tab', { name: 'Control other devices', exact: true }).click();
  await expect(page.locator(`[data-machine="${MACHINE}"]`)).toContainText('Low on disk space');
  await shootBoth(page, app, 'machine-low-disk');

  // that machine is offline: the new chat runs on this computer
  await studio('offline');
  await reload(page);
  await newChat();
  await expect(runOn).toHaveAttribute('aria-label', /^Run on: This Mac/);
  await shootBoth(page, app, 'new-chat-default-offline');
  await send(page, 'runs here');
  await expect(transcript(page).getByText('fake-claude: runs here', { exact: true })).toBeVisible();
  await openSettings(harness, 'general');
  await expect(page.getByRole('main').getByText('Where new chats start', { exact: true })).toBeVisible();
  await shootBoth(page, app, 'new-chat-machine');
});
