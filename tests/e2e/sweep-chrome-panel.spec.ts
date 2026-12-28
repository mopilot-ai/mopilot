// Bug bash, area chrome: every control of the Chrome side panel that no journey presses yet, in a real Chrome against the app with a fake Codex, and each result checked where it lands.
// e2e-runner: nightly
import http from 'node:http';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import { test, expect, pairWithAllow } from './fixtures/chromePairing';
import { completePanelFirstRun } from './fixtures/nativePanelWelcome';
import { Sweep, answers, fail, failOnLoad, onTop, tabs, weeklyTask, wrapRequests } from './fixtures/chromeSweep';

let server: http.Server;
let site = '';
test.beforeAll(async () => {
  server = http.createServer((_req, res) =>
    res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>Expense form</title><h1>Expenses</h1>'),
  );
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  site = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
test.afterAll(() => {
  server.closeAllConnections();
  server.close();
});

const LONG_NAME = 'A chat whose name goes on for much longer than a side panel is wide';
const LONG_CHAT = Array.from({ length: 30 }, (_x, i) => `Question ${i + 1} of the long chat`);
test.describe.configure({ timeout: 420_000 });
test.use({
  harnesses: 'codex',
  codexProjects: ['work/alpha', 'work/a-project-with-a-name-that-is-much-longer-than-the-panel'],
  seed: {
    codexThreads: [
      { id: 'long-chat', name: 'Long chat', cwd: 'work/alpha', turns: LONG_CHAT },
      { id: 'alpha-chat', name: 'Alpha chat', cwd: 'work/alpha', turns: ['Hello alpha'] },
      { id: 'named-chat', name: LONG_NAME, turns: ['Hello name'] },
      { id: 'old-chat', name: 'Archived chat', archived: true, turns: ['Hello archive'] },
    ],
    files: (d: { codexHome: string }) => weeklyTask(d.codexHome),
  },
});

test('the side panel: header, chat list, composer and thread', async ({ page: app, harness, launchChrome }, info) => {
  const chrome = await launchChrome();
  const options = await pairWithAllow(app, chrome);
  const front = await chrome.context.newPage();
  await front.goto(site);
  const side = await chrome.sidePanel(options, front);
  await completePanelFirstRun(side);
  const panel = await side.panel();
  await expect(panel.locator('#composer')).toBeVisible({ timeout: 30_000 });
  await panel.evaluate(wrapRequests);
  for (const p of [app, options, panel]) p.setDefaultTimeout(10_000);
  const s = new Sweep(side.real ? 'side panel' : 'side panel in a tab');
  const at = async (state: string) => {
    if (!side.real) for (const w of [360, 320] as const) await s.width(panel, state, w, 700);
  };
  const box = panel.getByRole('textbox', { name: 'Message' });
  const sidebar = panel.getByRole('complementary', { name: 'Chats' });
  const error = panel.locator('#error');
  const stop = panel.getByRole('button', { name: 'Stop', exact: true });
  await expect(panel.locator('#model')).toContainText('Fake Model', { timeout: 20_000 });
  await at('a new chat');
  // --- the header
  const more = panel.getByRole('button', { name: 'More', exact: true });
  const menu = panel.locator('#header-menu');
  await s.press('More opens and closes: again, Escape, a press elsewhere', async () => {
    await more.click();
    await expect(menu).toBeVisible();
    await more.click();
    await expect(menu).toBeHidden();
    await more.click();
    await panel.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(more).toBeFocused();
    await more.click();
    await panel.locator('.empty-mark').click();
    await expect(menu).toBeHidden();
  });
  await more.click();
  await at('the More menu');
  await panel.keyboard.press('Escape');
  await s.press('More > Extension settings', async () => {
    const before = (await tabs(options)).filter((u) => u.includes('options.html')).length;
    await more.click();
    await panel.getByRole('menuitem', { name: 'Extension settings' }).click();
    await expect(menu).toBeHidden();
    await expect
      .poll(async () => (await tabs(options)).filter((u) => u.includes('options.html')).length, { timeout: 10_000 })
      .toBeGreaterThanOrEqual(before);
    const active = await options.evaluate(async () =>
      (await (globalThis as any).chrome.tabs.query({ active: true, lastFocusedWindow: true })).map((t: any) => String(t.url)),
    );
    expect(String(active)).toContain('options.html');
  });
  await panel.bringToFront();
  await s.press('More > Scheduled tasks', async () => {
    await more.click();
    await panel.getByRole('menuitem', { name: 'Scheduled tasks' }).click();
    await expect(sidebar.getByRole('heading', { name: 'Scheduled' })).toBeInViewport();
    await expect(sidebar.locator('#tasks .row-chat')).toHaveText(/Weekly report/, { timeout: 10_000 });
    return sidebar.locator('#tasks .row-chat').innerText();
  });
  await s.press("a scheduled task's row opens the app's Scheduled page", async () => {
    await sidebar.locator('#tasks .row-chat').click();
    await expect(app.locator('.sched-row')).toContainText('Weekly report', { timeout: 15_000 });
  });

  // --- the chat list
  const rows = sidebar.locator('#recents .row-chat');
  await s.press('the chats of the app are in Recents', async () => {
    await expect(rows.filter({ hasText: 'Long chat' })).toHaveCount(1, { timeout: 20_000 });
    await expect(rows.filter({ hasText: LONG_NAME })).toHaveCount(1);
    await expect(rows.filter({ hasText: 'Archived chat' })).toHaveCount(0);
  });
  await at('the chat list');
  await s.press('Recents: Archived, then Active', async () => {
    await sidebar.getByRole('combobox', { name: 'Show' }).selectOption('archived');
    await expect(rows.filter({ hasText: 'Archived chat' })).toHaveCount(1, { timeout: 20_000 });
    await expect(rows.filter({ hasText: 'Long chat' })).toHaveCount(0);
    await sidebar.getByRole('combobox', { name: 'Show' }).selectOption('active');
    await expect(rows.filter({ hasText: 'Long chat' })).toHaveCount(1, { timeout: 20_000 });
    await expect(rows.filter({ hasText: 'Archived chat' })).toHaveCount(0);
  });
  await s.press('Archived, then Active at once: the list is the active one', async () => {
    await fail(panel, { method: 'recent', ms: 1_500 });
    await sidebar.getByRole('combobox', { name: 'Show' }).selectOption('archived');
    await sidebar.getByRole('combobox', { name: 'Show' }).selectOption('active');
    await panel.waitForTimeout(2_500);
    await expect(rows.filter({ hasText: 'Long chat' })).toHaveCount(1);
    await expect(rows.filter({ hasText: 'Archived chat' })).toHaveCount(0);
  });
  await s.press('By project', async () => {
    await sidebar.getByRole('checkbox', { name: 'By project' }).check();
    await expect(sidebar.locator('#recents .group-head').first()).toHaveText('alpha');
    await expect(sidebar.locator('#recents .group-head').last()).toHaveText('No project');
    await sidebar.getByRole('checkbox', { name: 'By project' }).uncheck();
    await expect(sidebar.locator('#recents .group-head')).toHaveCount(0);
  });
  await s.press('a project row, All chats', async () => {
    const alpha = sidebar.locator('#projects .row-chat', { hasText: /^alpha$/ });
    await alpha.click();
    await expect(rows.filter({ hasText: LONG_NAME })).toHaveCount(0);
    await expect(rows.filter({ hasText: 'Alpha chat' })).toHaveCount(1);
    await sidebar.locator('#projects .row-chat', { hasText: 'All chats' }).click();
    await expect(rows.filter({ hasText: LONG_NAME })).toHaveCount(1);
  });
  const options3 = (title: string) => sidebar.getByRole('button', { name: `More options for ${title}` }).first();
  const rowMenus = sidebar.locator('.row-menu');
  await s.press("a chat's ⋯: again closes it", async () => {
    await options3('Long chat').click();
    await expect(rowMenus).toHaveCount(1);
    await options3('Long chat').click();
    await expect(rowMenus).toHaveCount(0);
  });
  await s.press("a chat's ⋯: Escape closes it", async () => {
    await options3('Long chat').click();
    await panel.keyboard.press('Escape');
    await expect(rowMenus).toHaveCount(0, { timeout: 2_000 });
    await expect(options3('Long chat')).toBeFocused();
  });
  await s.press("a chat's ⋯: a press elsewhere closes it", async () => {
    if (!(await rowMenus.count())) await options3('Long chat').click();
    await sidebar.locator('.side-head span').click();
    await expect(rowMenus).toHaveCount(0, { timeout: 2_000 });
  });
  await s.press("a chat's ⋯: another chat's closes it", async () => {
    // from the last row up: an open menu lies over the next row's ⋯
    const all = sidebar.locator('#recents .row-more');
    await all.last().click();
    await all.first().click();
    await expect(rowMenus).toHaveCount(1, { timeout: 2_000 });
    await expect(sidebar.locator('#recents > .row').first().locator('.row-menu')).toBeVisible();
    await panel.keyboard.press('Escape');
  });
  await s.press('⋯ of the last row that fits: its menu opens in sight', async () => {
    if (side.real) return 'the panel has the height it has';
    await sidebar.evaluate((el) => (el.scrollTop = 0));
    const last = sidebar.locator('#recents .row-more').last();
    const { y, height } = (await last.boundingBox())!;
    await panel.setViewportSize({ width: 360, height: Math.ceil(y + height + 2) });
    await last.click();
    for (const item of await rowMenus.getByRole('menuitem').all()) await expect(item).toBeInViewport({ ratio: 0.9 });
    await panel.keyboard.press('Escape');
    await panel.setViewportSize({ width: 360, height: 700 });
    return `at ${Math.ceil(y + height + 2)}`;
  });
  await s.press('Pin, Unpin', async () => {
    await options3('Alpha chat').click();
    await sidebar.getByRole('menuitem', { name: 'Pin', exact: true }).click();
    await expect(sidebar.locator('#pinned')).toContainText('Alpha chat', { timeout: 15_000 });
    await options3('Alpha chat').click();
    await sidebar.getByRole('menuitem', { name: 'Unpin' }).click();
    await expect(sidebar.locator('#pinned')).toBeHidden({ timeout: 15_000 });
    await expect(rows.filter({ hasText: 'Alpha chat' })).toHaveCount(1);
  });
  await s.press('a Pin that fails says so where one can see it', async () => {
    await fail(panel, { method: 'pin', error: "Couldn't pin that chat." });
    // a list scrolled down to the chat
    if (!side.real) await panel.setViewportSize({ width: 360, height: 300 });
    await options3('Alpha chat').click();
    await sidebar.getByRole('menuitem', { name: 'Pin', exact: true }).click();
    await expect(panel.getByText("Couldn't pin that chat.")).toHaveCount(1);
    const down = await sidebar.evaluate((el) => el.scrollTop);
    expect(await onTop(panel, '#error, #side-error')).toBe(true);
    if (!side.real) await panel.setViewportSize({ width: 360, height: 700 });
    return `scrolled ${down}`;
  });
  await s.press('View all in MoPilot: a failure is seen', async () => {
    await fail(panel, { method: 'open', error: "Couldn't open MoPilot." });
    await sidebar.getByRole('button', { name: 'View all in MoPilot' }).click();
    await expect(panel.getByText("Couldn't open MoPilot.")).toHaveCount(1);
    expect(await onTop(panel, '#error, #side-error')).toBe(true);
  });
  await s.press('View all in MoPilot', async () => {
    const before = await panel.evaluate(() => (globalThis as any).__asked.length);
    await sidebar.getByRole('button', { name: 'View all in MoPilot' }).click();
    await expect.poll(() => panel.evaluate((n) => (globalThis as any).__asked.slice(n).join(), before)).toContain('open');
  });
  await s.press('Hide sidebar', async () => {
    await sidebar.getByRole('button', { name: 'Hide sidebar' }).click();
    await expect(sidebar).toBeHidden();
  });

  // --- a new chat in a project, and its composer
  await s.press('＋ New chat in a project, and Not in this project', async () => {
    await panel.getByRole('button', { name: 'Show sidebar' }).click();
    await sidebar.locator('#projects .row-chat', { hasText: 'a-project-with-a-name' }).click();
    await sidebar.getByRole('button', { name: '＋ New chat' }).click();
    await expect(panel.locator('#project-name')).toContainText('In a-project-with');
  });
  await at('a new chat in a project with a long name');
  await s.press('Not in this project', async () => {
    await panel.getByRole('button', { name: 'Not in this project' }).click();
    await expect(panel.locator('#project')).toBeHidden();
  });
  const plus = panel.getByRole('button', { name: 'Add files and more' });
  await s.press('Add a screenshot of this tab, and its ×', async () => {
    if (!side.real) await front.bringToFront();
    await expect(panel.locator('#tab-title')).toHaveText('Expense form', { timeout: 15_000 });
    await panel.evaluate(() => document.getElementById('plus')?.click());
    await panel.evaluate(() => document.getElementById('shot')?.click());
    await expect(panel.locator('#attached .chip')).toHaveText(/Screenshot\.png/, { timeout: 20_000 });
    await panel.bringToFront();
    await panel.getByRole('button', { name: 'Remove Screenshot.png' }).click();
    await expect(panel.locator('#attached')).toBeHidden();
  });
  await panel.bringToFront();
  const file = info.outputPath('a-report-with-a-long-name-for-the-third-quarter-of-the-year.txt');
  fs.mkdirSync(info.outputDir, { recursive: true });
  fs.writeFileSync(file, 'Report');
  const addFile = async () => {
    await plus.click();
    const chooser = panel.waitForEvent('filechooser', { timeout: 10_000 });
    await panel.getByRole('menuitem', { name: 'Add files' }).click();
    await (await chooser).setFiles(file);
    await expect(panel.locator('#attached .chip')).toHaveText(/a-report-with/, { timeout: 20_000 });
  };
  await s.press('Add files, and its ×', async () => {
    await addFile();
    await expect(panel.locator('#plus-menu')).toBeHidden();
  });
  await at('a file with a long name');
  await s.press('the × of a file', async () => {
    await panel.locator('#attached .chip button').click();
    await expect(panel.locator('#attached')).toBeHidden();
  });
  await s.press('New chat starts empty: text and files', async () => {
    await addFile();
    await box.fill('A thought');
    await panel.getByRole('button', { name: 'New chat', exact: true }).click();
    await expect(box).toHaveValue('');
    await expect(panel.locator('#attached .chip')).toHaveCount(0);
  });
  if (await panel.locator('#attached .chip').count()) await panel.locator('#attached .chip button').first().click();
  await s.press('a skill from the / menu, its ×, and New chat takes it away', async () => {
    const skill = panel.locator('#skills .chip');
    const pick = async () => {
      await box.fill('/tidy');
      await panel.getByRole('option', { name: /tidy-notes/ }).click({ timeout: 15_000 });
      await expect(skill).toHaveText(/tidy-notes/);
    };
    await pick();
    await panel.getByRole('button', { name: 'Remove tidy-notes' }).click();
    await expect(skill).toHaveCount(0);
    await pick();
    await panel.getByRole('button', { name: 'New chat', exact: true }).click();
    await expect(skill).toHaveCount(0);
  });
  await s.press('/ menu: the arrow keys keep the choice in sight', async () => {
    const commands = Array.from({ length: 8 }, (_, i) => ({ name: `step-${i}`, description: 'One of many', kind: 'skill' }));
    await fail(panel, { method: 'commands', result: { commands } });
    if (!side.real) await panel.setViewportSize({ width: 360, height: 300 });
    await box.fill('/');
    const all = panel.locator('#slash-menu').getByRole('option');
    await expect(all).toHaveCount(8, { timeout: 15_000 });
    for (let i = 0; i < 8; i++) {
      await expect(all.nth(i)).toHaveAttribute('aria-selected', 'true');
      await expect(all.nth(i)).toBeInViewport({ ratio: 0.9 });
      await box.press('ArrowDown');
    }
    expect(await panel.locator('#slash-menu').evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
    await box.fill('');
    if (!side.real) await panel.setViewportSize({ width: 360, height: 700 });
  });
  await s.press("Don't include this tab: its button says how to have it back", async () => {
    if (!side.real) await front.bringToFront();
    await expect(panel.locator('#tab-title')).toHaveText('Expense form', { timeout: 15_000 });
    await panel.bringToFront();
    await plus.click();
    const off = panel.locator('#tab-off');
    if (!(await off.isVisible())) return 'no tab while the panel is itself the tab in front';
    const before = `${await off.textContent()} ${await panel.locator('#tab').getAttribute('class')}`;
    await off.click();
    const after = `${await off.textContent()} ${await panel.locator('#tab').getAttribute('class')}`;
    expect(after).not.toBe(before);
    return `${before} -> ${after}`;
  });
  await panel.keyboard.press('Escape');
  await s.press('Dictate without a microphone says so', async () => {
    const before = await tabs(options);
    await panel.getByRole('button', { name: 'Dictate' }).click();
    await expect(error).toContainText('No dictation service is available.', { timeout: 20_000 });
    await expect(panel.getByRole('button', { name: 'Dictate' })).toBeEnabled({ timeout: 10_000 });
    return `${await error.innerText()} | new tabs: ${(await tabs(options)).filter((u) => !before.includes(u))}`;
  });
  await panel.bringToFront();
  await s.press('the × of an error', async () => {
    await panel.getByRole('button', { name: 'Dismiss error' }).click();
    await expect(error).toBeHidden();
  });
  await s.press('the model menu: list of models, and back', async () => {
    await panel.locator('#model').click();
    await panel.getByRole('button', { name: 'Select harness and model' }).click();
    await expect(panel.locator('#model-menu h4')).toHaveText('Models');
    const list = await panel.locator('#model-rows').innerText();
    await panel.getByRole('button', { name: 'Back to effort' }).click();
    await expect(panel.getByRole('button', { name: 'Select harness and model' })).toBeVisible();
    return list;
  });
  await at('the model menu');
  await panel.keyboard.press('Escape');
  await s.press('Full access asks first, and Escape leaves it as it was', async () => {
    const was = await panel.locator('#perm').textContent();
    // what the last look left (320 by 700), and a short panel
    for (const height of [0, 520]) {
      if (height && !side.real) await panel.setViewportSize({ width: 360, height });
      await panel.locator('#perm').click();
      await panel.getByRole('menuitemradio', { name: /^Full access/ }).click();
      await expect(panel.getByRole('group', { name: /^Turn on Full access\?/ })).toBeInViewport({ ratio: 0.9 });
      await expect(panel.getByRole('menuitem', { name: 'Cancel', exact: true })).toBeFocused();
      await panel.keyboard.press('Escape');
      await expect(panel.locator('#perm-menu')).toBeHidden();
      await expect(panel.locator('#perm')).toHaveText(was!);
    }
  });
  await panel.locator('#perm').click();
  await at('the permission menu');
  await panel.keyboard.press('Escape');

  // --- sending: twice at once is one message, Stop twice is one stop
  const mine = panel.locator('#rows .you');
  await s.press('Send pressed twice at once sends once', async () => {
    await box.fill('Only once please');
    await panel.getByRole('button', { name: 'Send' }).dblclick();
    await expect(panel.locator('#progress-text')).toHaveText('Done', { timeout: 60_000 });
    await expect(mine.filter({ hasText: 'Only once please' })).toHaveCount(1);
  });
  await s.press('Enter twice at once sends once', async () => {
    await box.fill('Enter only once');
    await box.press('Enter');
    await box.press('Enter');
    await expect(panel.locator('#progress-text')).toHaveText('Done', { timeout: 60_000 });
    await expect(mine.filter({ hasText: 'Enter only once' })).toHaveCount(1);
  });
  await s.press('Stop pressed twice at once', async () => {
    await box.fill('Keep going SLOW');
    await panel.getByRole('button', { name: 'Send' }).click();
    await expect(stop).toBeVisible({ timeout: 30_000 });
    await stop.dblclick();
    await expect(panel.locator('#progress-text')).toHaveText('Stopped', { timeout: 30_000 });
    await expect(error).toBeHidden();
  });
  await s.press('Retry sends the last message again', async () => {
    const before = await mine.count();
    await panel.locator('#rows .reply').last().hover();
    await panel.getByRole('button', { name: 'Retry', exact: true }).click();
    await expect.poll(() => mine.count(), { timeout: 30_000 }).toBeGreaterThan(before);
    await stop.click({ timeout: 10_000 }).catch(() => undefined);
  });
  await at('a chat with a stopped turn');

  // --- a long chat opened from the list
  await s.press('a chat opened from the list, one that fails to load, and Try again', async () => {
    await panel.getByRole('button', { name: 'Show sidebar' }).click();
    // the project picked for the new chat above still filters the list
    await sidebar.locator('#projects .row-chat', { hasText: 'All chats' }).click();
    await expect(rows.filter({ hasText: 'Long chat' })).toHaveCount(1, { timeout: 20_000 });
    await fail(panel, { method: 'read', error: "Couldn't read that chat." });
    await rows.filter({ hasText: 'Long chat' }).click();
    await expect(panel.locator('#load-error')).toBeVisible({ timeout: 10_000 });
    await panel.getByRole('button', { name: 'Try again' }).click();
    await expect(panel.locator('#rows')).toContainText('Question 30 of the long chat', { timeout: 20_000 });
    await expect(panel.locator('#load-error')).toBeHidden();
    await expect(error).toBeHidden({ timeout: 2_000 });
  });
  await s.press('Scroll to latest message', async () => {
    const chat = panel.locator('#chat');
    await chat.evaluate((el) => (el.scrollTop = 0));
    const jump = panel.getByRole('button', { name: 'Scroll to latest message' });
    await expect(jump).toBeVisible();
    await jump.click();
    await expect(jump).toBeHidden();
    expect(await chat.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight)).toBeLessThan(5);
  });
  await s.press('Copy message', async () => {
    const reply = panel.locator('#rows .reply').last();
    await reply.hover();
    await reply.getByRole('button', { name: 'Copy message' }).click();
    await expect(panel.locator('#copy-notice')).toHaveText('Copied');
  });
  await s.press('Open in MoPilot from the chat list', async () => {
    await panel.getByRole('button', { name: 'Show sidebar' }).click();
    await options3('Alpha chat').click();
    await sidebar.getByRole('menuitem', { name: 'Open in MoPilot' }).click();
    await expect(app.getByRole('main')).toContainText('Hello alpha', { timeout: 20_000 });
    await expect(rowMenus).toHaveCount(0, { timeout: 2_000 });
  });
  if (await sidebar.isVisible()) await sidebar.getByRole('button', { name: 'Hide sidebar' }).click();
  await s.press("a chat's models can't be read as it opens: Retry reads them", async () => {
    await fail(panel, { method: 'options', error: "Couldn't read its models." }, 2); // as it opens, and after its first read
    await panel.getByRole('button', { name: 'Show sidebar' }).click();
    await sidebar.getByRole('combobox', { name: 'Show' }).selectOption('archived');
    await rows.filter({ hasText: 'Archived chat' }).click({ timeout: 20_000 });
    await error.getByRole('button', { name: 'Retry' }).click({ timeout: 20_000 });
    await expect(panel.locator('#perm')).toBeVisible();
    await expect(error).toBeHidden();
  });
  await s.press('an archived chat opens, and can be written in', async () => {
    await expect(panel.locator('#rows')).toContainText('Hello archive', { timeout: 20_000 });
    await box.fill('Written in an archived chat');
    await panel.getByRole('button', { name: 'Send' }).click();
    await expect(panel.locator('#progress-text')).toHaveText('Done', { timeout: 60_000 });
    return `error: ${await error.innerText()}`;
  });
  await s.press('the list says Archived where it shows archived chats', async () => {
    await panel.getByRole('button', { name: 'Show sidebar' }).click();
    return `${await sidebar.getByRole('combobox', { name: 'Show' }).inputValue()}: ${await rows.allTextContents()}`;
  });
  if (await sidebar.isVisible()) await sidebar.getByRole('button', { name: 'Hide sidebar' }).click();

  await s.press('no harness ready: New chat asks again, and so does Retry, until there is one', async () => {
    if (side.real) return "the panel can't be loaded again here";
    await failOnLoad(panel, { method: 'harnesses', result: { harnesses: [] } }, 2);
    await panel.reload();
    const asked = () => panel.evaluate(() => (globalThis as any).__asked.filter((m: string) => m === 'harnesses').length);
    await expect(panel.locator('#rows')).toContainText('Hello archive', { timeout: 20_000 }); // the tab's chat is back
    await panel.getByRole('button', { name: 'New chat', exact: true }).click();
    await expect.poll(asked).toBe(2);
    // that chat's: a pick there would change it
    await expect(panel.locator('#model, #perm').filter({ visible: true })).toHaveCount(0);
    await expect(error).toContainText('No harness can start a chat now.');
    await error.getByRole('button', { name: 'Retry' }).click();
    await expect(error).toBeHidden({ timeout: 10_000 });
    await expect(panel.locator('#model')).toContainText('Fake Model', { timeout: 20_000 });
  });

  // --- the connection goes
  await s.press('Disconnected: the panel offers Connect, and it asks in MoPilot', async () => {
    await options.bringToFront();
    await options.reload();
    await options.getByRole('button', { name: 'Disconnect' }).click({ timeout: 15_000 });
    await expect(panel.locator('#state-title')).toHaveText('Connect to MoPilot', { timeout: 20_000 });
    await panel.bringToFront();
    await panel.getByRole('button', { name: 'Connect', exact: true }).click();
    await expect(panel.locator('#state-title')).toHaveText('Allow this Chrome in MoPilot', { timeout: 20_000 });
    const allow = app.getByTestId('chrome-allow-dialog');
    await allow.getByRole('button', { name: 'Allow', exact: true }).click({ timeout: 40_000 });
    await expect(panel.locator('#composer')).toBeVisible({ timeout: 60_000 });
  });
  await s.press('MoPilot quits: the panel offers to open it, and what came of the press stays', async () => {
    await harness.quit();
    await expect(panel.locator('#state-title')).toHaveText("MoPilot isn't running", { timeout: 45_000 });
    await answers(panel, () => panel.getByRole('button', { name: 'Open MoPilot', exact: true }).click(), 10_000);
    const said = await panel.locator('#state-text').textContent();
    // past the panel's next question
    await panel.waitForTimeout(6_000);
    await expect(panel.locator('#state-text')).toHaveText(said!);
    await expect(panel.getByRole('button', { name: 'Open MoPilot', exact: true })).toBeVisible();
    return said;
  });
  await s.press('MoPilot opened by hand: the panel follows', async () => {
    await harness.relaunch();
    await expect(panel.locator('#composer')).toBeVisible({ timeout: 60_000 });
    await expect(error).toBeHidden();
    await expect(panel.locator('#model')).toContainText('Fake Model', { timeout: 20_000 });
  });
  s.done();
});
