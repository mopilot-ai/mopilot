// Bug bash, area chrome: what a press in the Chrome side panel comes to outside it, in a real Chrome against the app with a fake Codex: what the agent was given, the app's window, the clipboard, Chrome's tabs and the keyboard's place.
// e2e-runner: nightly
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { test, expect, pairWithAllow } from './fixtures/chromePairing';
import { completePanelFirstRun } from './fixtures/nativePanelWelcome';
import { Sweep, tabs } from './fixtures/chromeSweep';

let server: http.Server;
let host = '';
test.beforeAll(async () => {
  server = http.createServer((_req, res) =>
    res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>Expense form</title><h1>Expenses</h1>'),
  );
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
});
test.afterAll(() => {
  server.closeAllConnections();
  server.close();
});

test.describe.configure({ timeout: 300_000 });
test.use({
  harnesses: 'codex',
  codexProjects: ['work/alpha'],
  seed: { codexThreads: [{ id: 'alpha-chat', name: 'Alpha chat', cwd: 'work/alpha', turns: ['Hello alpha'] }] },
});

test('the side panel: what a press comes to outside it', async ({ page: app, harness, launchChrome }) => {
  const chrome = await launchChrome();
  const options = await pairWithAllow(app, chrome);
  const front = await chrome.context.newPage();
  await front.goto(`http://${host}/`);
  const side = await chrome.sidePanel(options, front);
  await completePanelFirstRun(side);
  const panel = await side.panel();
  for (const p of [app, options, panel]) p.setDefaultTimeout(10_000);
  const s = new Sweep(side.real ? 'side panel, results' : 'side panel in a tab, results');
  const box = panel.getByRole('textbox', { name: 'Message' });
  const sidebar = panel.getByRole('complementary', { name: 'Chats' });
  const ready = () => expect(panel.locator('#model')).toContainText('Fake Model', { timeout: 30_000 });
  await ready();

  await s.press('the tip about the toolbar, and its ×: it goes, and stays away', async () => {
    // this Chrome has the extension on its toolbar, so the page is told it does not
    await panel.addInitScript(() => {
      (globalThis as any).chrome.action.getUserSettings = async () => ({ isOnToolbar: false });
    });
    await panel.reload();
    await ready();
    const tip = panel.locator('#pin-tip');
    await expect(tip).toBeVisible();
    await tip.getByRole('button', { name: 'Dismiss' }).click();
    await expect(tip).toBeHidden();
    await panel.reload();
    await ready();
    await expect(tip).toBeHidden();
  });

  // --- the list and the header
  const more = panel.getByRole('button', { name: 'More', exact: true });
  const alpha = sidebar.getByRole('button', { name: 'More options for Alpha chat' }).first();
  await s.press('Escape gives the focus back: to More, and to a chat’s ⋯', async () => {
    await more.click();
    await panel.keyboard.press('Escape');
    await expect(more).toBeFocused();
    await panel.getByRole('button', { name: 'Show sidebar' }).click();
    await alpha.click({ timeout: 20_000 });
    await panel.keyboard.press('Escape');
    await expect(alpha).toBeFocused();
  });
  await s.press('Open in MoPilot from a chat’s ⋯, by the keyboard: the app opens it, and the focus is back on the ⋯', async () => {
    await alpha.press('Enter');
    await sidebar.getByRole('menuitem', { name: 'Open in MoPilot' }).press('Enter');
    await expect(app.getByRole('main')).toContainText('Hello alpha', { timeout: 20_000 });
    await expect(alpha).toBeFocused();
  });
  const windows = () => harness.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.isVisible()).length);
  await s.press('View all in MoPilot brings its window', async () => {
    await harness.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.hide()));
    await expect.poll(windows).toBe(0);
    await sidebar.getByRole('button', { name: 'View all in MoPilot' }).click();
    await expect.poll(windows, { timeout: 15_000 }).toBeGreaterThan(0);
  });
  await panel.bringToFront();
  await s.press('Extension settings at the foot of the list', async () => {
    await sidebar.getByRole('button', { name: 'Extension settings' }).click();
    const active = () =>
      options.evaluate(async () => {
        const [tab] = await (globalThis as any).chrome.tabs.query({ active: true, lastFocusedWindow: true });
        return String(tab?.url);
      });
    await expect.poll(active, { timeout: 10_000 }).toContain('options.html');
    return (await tabs(options)).filter((u) => u.includes('options.html')).length;
  });
  await panel.bringToFront();
  await s.press('the title of an open chat opens the list', async () => {
    await sidebar.locator('#recents .row-chat').filter({ hasText: 'Alpha chat' }).click();
    await expect(sidebar).toBeHidden();
    await expect(panel.locator('#rows')).toContainText('Hello alpha', { timeout: 20_000 });
    await panel.locator('#title').click();
    await expect(sidebar).toBeVisible();
    await sidebar.getByRole('button', { name: 'Hide sidebar' }).click();
  });

  // --- what the agent is given
  const started = (text: string) =>
    harness.codexLog().find((e) => e.method === 'turn/start' && String(e.params.input?.[0]?.text ?? '').includes(text))?.params;
  const send = async (text: string) => {
    await box.fill(text);
    await panel.getByRole('button', { name: 'Send' }).click();
    await expect(panel.locator('#rows .reply').last()).toContainText(text, { timeout: 60_000 });
    await expect(panel.locator('#progress-text')).toHaveText('Done', { timeout: 60_000 });
    return panel.locator('#rows .you').filter({ hasText: text }).locator('.tab');
  };
  const toggle = async (label: string, after: string) => {
    await panel.locator('#plus').click();
    await panel.getByRole('button', { name: label, exact: true }).click();
    await expect(panel.locator('#tab-off')).toHaveText(after);
    if (await panel.locator('#plus-menu').isVisible()) await panel.locator('#plus').click();
  };
  await panel.getByRole('button', { name: 'New chat', exact: true }).click();
  await s.press('Don’t include this tab: neither the message nor the agent has it', async () => {
    await front.bringToFront();
    await expect(panel.locator('#tab-title')).toHaveText('Expense form', { timeout: 15_000 });
    await panel.bringToFront();
    await toggle("Don't include this tab", 'Include this tab');
    await expect(await send('Without the tab')).toHaveCount(0);
    expect(started('Without the tab')).toBeTruthy();
    expect(JSON.stringify(started('Without the tab'))).not.toContain(host);
  });
  await s.press('Include this tab: both have it again', async () => {
    await toggle('Include this tab', "Don't include this tab");
    await expect(await send('With the tab')).toHaveText(host);
    expect(JSON.stringify(started('With the tab'))).toContain(host);
  });
  await s.press('Copy message: the message is in the clipboard', async () => {
    const reply = panel.locator('#rows .reply').last();
    await reply.hover();
    await reply.getByRole('button', { name: 'Copy message' }).click();
    await expect(panel.locator('#copy-notice')).toHaveText('Copied');
    expect(await harness.app.evaluate(({ clipboard }) => clipboard.readText())).toContain('With the tab');
  });
  // --- what the chat may do, picked in a chat whose last turn ran with less
  const perm = panel.locator('#perm');
  const level = (name: RegExp) => panel.getByRole('menuitemradio', { name });
  const openAlpha = async () => {
    await panel.getByRole('button', { name: 'Show sidebar' }).click();
    await sidebar.locator('#recents .row-chat').filter({ hasText: 'Alpha chat' }).click();
    await expect(panel.locator('#rows')).toContainText('Hello alpha', { timeout: 20_000 });
  };
  await openAlpha();
  await send('Before full access');
  await s.press('Full access: one entry, one question in the menu’s place, and Cancel leaves it as it was', async () => {
    const was = await perm.textContent();
    await perm.click();
    await expect(panel.locator('#perm-menu').getByText('Full access')).toHaveCount(1);
    // a double click asks, and answers nothing
    await level(/^Full access/).dblclick();
    await expect(panel.locator('#perm-menu')).toHaveText(/^Turn on Full access\?/);
    await expect(level(/./)).toHaveCount(0);
    await panel.getByRole('menuitem', { name: 'Cancel', exact: true }).click();
    await expect(perm).toHaveText(was!);
    await expect(perm).toBeFocused();
  });
  await s.press('Turn on: the button says so, also once the chat is opened again, and the next message runs with it', async () => {
    await perm.click();
    await level(/^Full access/).click();
    await panel.getByRole('menuitem', { name: 'Turn on', exact: true }).click();
    await expect(perm).toHaveText('Full access');
    await expect(panel.locator('#perm-menu')).toBeHidden();
    // the menus are read again, and no message has gone since the pick
    await panel.getByRole('button', { name: 'New chat', exact: true }).click();
    await openAlpha();
    await expect(perm).toHaveText('Full access');
    await send('With full access');
    const log = harness.codexLog();
    const at = log.findIndex((e) => e.method === 'turn/start' && String(e.params.input?.[0]?.text ?? '').includes('With full access'));
    expect(
      JSON.stringify(log.slice(0, at + 1).findLast((e) => /"(dangerFullAccess|readOnly|workspaceWrite)"/.test(JSON.stringify(e.params)))),
    ).toContain('dangerFullAccess');
  });
  await s.press('Read-only picked while a turn runs: it waits, and says so until the turn has ended', async () => {
    await box.fill('Keep going SLOW');
    await panel.getByRole('button', { name: 'Send' }).click();
    const stop = panel.getByRole('button', { name: 'Stop', exact: true });
    await expect(stop).toBeVisible({ timeout: 30_000 });
    await perm.click();
    await level(/^Read-only/).click();
    await expect(perm).toHaveText('Read-only · next');
    await perm.click();
    await expect(level(/^Read-only/)).toContainText('From the next turn');
    await expect(level(/^Read-only/)).toHaveAttribute('aria-checked', 'true');
    await panel.keyboard.press('Escape');
    await stop.click();
    await expect(perm).toHaveText('Read-only', { timeout: 30_000 });
  });
  s.done();
});
