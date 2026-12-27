// CUJ chrome-share-tab on Claude Code and Codex, with Google Chrome and MoPilot's real extension: the agent asks for a tab, the extension's own page lists the user's tabs to the user alone, one click shares one, and the agent works in it. Declining, and the strip, leave nothing behind. The user adds a tab to a message themselves too, a new chat's first one included, and has it back when they take its chip out.
// e2e-covers: electron/capabilities/browser/chromeTabRequest.cjs electron/capabilities/browser/chromeTabPick.cjs electron/capabilities/browser/chromeTabDrafts.cjs electron/app/ipc/browserChromePick.cjs src/store/chromePick.ts electron/capabilities/browser/chromeTools.cjs electron/capabilities/browser/chromeHost.cjs electron/capabilities/browser/chromeLink.cjs electron/chrome-extension/src/shareRequests.mjs electron/chrome-extension/src/sharePage.mjs src/components/thread/HandoffStrip.tsx
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Page } from '@playwright/test';
import type { ExtensionChrome } from './fixtures/extensionChrome';
import { test, expect, pairWithAllow } from './fixtures/chromePairing';
import { pressAway } from './fixtures/pressAway';

const DRAFT = '<!doctype html><title>Quarterly draft</title><h1>Revenue is up 12 percent</h1>';
const OTHER = '<!doctype html><title>Private mail</title><h1>Nothing the agent may see</h1>';
const NOTES = '<!doctype html><title>Team notes</title><h1>We ship on Friday</h1>';
const PAGES: Record<string, string> = { '/draft': DRAFT, '/other': OTHER, '/notes': NOTES };
let server: http.Server;
let site = '';
test.beforeAll(async () => {
  server = http.createServer((req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(PAGES[req.url ?? ''] ?? DRAFT));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  site = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
test.afterAll(() => {
  server.closeAllConnections();
  server.close();
});

/** One step's outcome (a tab, an answer in the chat) may take this long on a loaded hosted Mac. */
const STEP = 90_000;
test.describe.configure({ timeout: 300_000 });

const transcript = (page: Page) => page.getByRole('main');
/** Sends the steps as one message: the fake agent runs them in order within one turn. */
async function send(page: Page, steps: string[]) {
  const composer = page.getByRole('textbox', { name: 'Message', exact: true });
  await composer.fill(steps.join('\n'));
  await expect(composer).toContainText(steps.at(-1)!);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
}
const turnOver = (page: Page) => expect(page.locator('button.send-btn.stop')).toHaveCount(0, { timeout: STEP });
/** Answers on the share page, which closes with the answer. */
const answer = (share: Page, name: 'Share' | 'Not now') => pressAway(share.getByRole('button', { name, exact: true }), STEP);

async function journey(page: Page, launchChrome: () => Promise<ExtensionChrome>, call: (name: string, args: object) => string) {
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  const chrome = await launchChrome();
  const welcome = await pairWithAllow(page, chrome);
  // the user's own tabs: the one to share, and one that must stay unseen
  const draft = await chrome.context.newPage();
  await draft.goto(`${site}/draft`);
  const other = await chrome.context.newPage();
  await other.goto(`${site}/other`);
  await (await chrome.context.newPage()).goto(`${site}/notes`);
  /** A tab of the user's as Chrome has it: its id, its tab group (-1: in none), and that group's title. */
  const tabOf = (title: string) =>
    welcome.evaluate(
      async ([start, name]) => {
        const { tabs, tabGroups } = (globalThis as any).chrome;
        const tab = (await tabs.query({})).find((t: any) => t.url?.startsWith(start) && t.title === name);
        // the group can go between the two answers, with its last tab: no title then, and the next look has the tab in none
        const group = tab?.groupId > 0 ? await tabGroups.get(tab.groupId).catch(() => null) : null;
        return { id: tab?.id, group: tab?.groupId, title: String(group?.title ?? '') };
      },
      [site, title],
    );
  const sharePage = () => chrome.context.pages().filter((p) => /\/share\.html\?/.test(p.url()));
  const strip = page.locator('.handoff-strip');
  const composer = page.getByRole('textbox', { name: 'Message', exact: true });
  const chip = composer.locator('.composer-tab-token');
  /** The user adds one of their tabs to the message from the + menu: its page has no agent's reason, and only a strip shows over the composer. */
  const addTab = async (title: string) => {
    await page.getByRole('button', { name: 'Add files and more' }).click();
    await page.locator('.add-panel').getByText('Chrome tab', { exact: true }).click();
    await expect.poll(() => sharePage().length, { timeout: STEP }).toBe(1);
    await expect(strip).toContainText('Pick a tab in Chrome');
    const mine = sharePage()[0];
    await mine.getByRole('option', { name: new RegExp(title) }).click();
    await expect(mine.locator('#reason')).toBeHidden();
    await answer(mine, 'Share');
    await expect.poll(() => sharePage().length, { timeout: STEP }).toBe(0);
    await expect(strip).toHaveCount(0);
    await expect(chip).toHaveText(title);
  };
  /** Sends the message with the tab in it: the agent reads the tab `id`. */
  const sendRead = async (id: number) => {
    await composer.press('End');
    await composer.press('Shift+Enter');
    await page.keyboard.insertText(call('get_page_text', { tabId: id }));
    await page.getByRole('button', { name: 'Send', exact: true }).click();
  };

  // 0. a new chat: the user picks the tab before they send. They take it out and undo that (it stays), take it out again (the tab is theirs, still open),
  // pick it once more, and the chat has it
  // the @ menu's row asks Chrome too: the strip's Open tab brings the page back, and its × calls the pick off
  await composer.fill('@chrome');
  await page.getByText('Pick a Chrome tab…', { exact: true }).click();
  await expect.poll(() => sharePage().length, { timeout: STEP }).toBe(1);
  // with another tab in front, Open tab brings the page forward again
  const front = await chrome.context.newPage();
  await front.bringToFront();
  await strip.getByRole('button', { name: 'Open tab', exact: true }).click();
  await expect.poll(() => sharePage()[0].evaluate(() => document.visibilityState), { timeout: STEP }).toBe('visible');
  await front.close();
  await strip.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(strip).toHaveCount(0);
  for (const left of sharePage()) await left.close();

  await composer.fill('Read');
  await addTab('Team notes');
  await expect.poll(async () => (await tabOf('Team notes')).title, { timeout: STEP }).toContain('New chat');
  const drafts = (await tabOf('Team notes')).group;
  await chip.getByRole('button', { name: 'Remove Team notes' }).click();
  await expect(chip).toHaveCount(0);
  await composer.press('ControlOrMeta+z');
  await expect(chip).toHaveCount(1);
  // longer than a chip may be gone (CHIP_GONE_MS)
  await page.waitForTimeout(7_000);
  expect((await tabOf('Team notes')).group, 'undo kept the tab').toBe(drafts);
  await chip.getByRole('button', { name: 'Remove Team notes' }).click();
  await expect(chip).toHaveCount(0);
  await expect(composer).toHaveText(/^Read\s*$/);
  await expect.poll(async () => (await tabOf('Team notes')).group, { timeout: STEP }).toBe(-1);
  await addTab('Team notes');
  const notes = await tabOf('Team notes');
  await sendRead(notes.id);
  await expect(transcript(page)).toContainText('We ship on Friday', { timeout: STEP });
  await turnOver(page);
  const now = await tabOf('Team notes');
  expect(now.id).toBe(notes.id);
  expect(now.group).toBeGreaterThan(0);
  expect(now.group, 'the chat’s own tab group').not.toBe(notes.group);

  // 1. the agent asks: the extension opens its own page, the strip and the chat say it is the user's turn
  await send(page, [call('request_tab', { reason: 'I need the draft you have open' })]);
  await expect.poll(() => sharePage().length, { timeout: STEP }).toBe(1);
  await expect(strip).toContainText('Share a tab in Chrome', { timeout: STEP });
  await expect(strip).toContainText('I need the draft you have open');
  await expect(strip.getByRole('button', { name: 'Done, continue' })).toHaveCount(0);
  const ask = sharePage()[0];
  await expect(ask.getByRole('option', { name: /Quarterly draft/ })).toBeVisible({ timeout: STEP });
  await expect(ask.getByRole('option', { name: /Private mail/ })).toBeVisible();

  // 2. the user says no: the page and the strip go, and the agent is told
  await answer(ask, 'Not now');
  await expect.poll(() => sharePage().length, { timeout: STEP }).toBe(0);
  await expect(strip).toHaveCount(0);
  await expect(transcript(page)).toContainText("didn't share a tab", { timeout: STEP });
  await turnOver(page);

  // 3. it asks again: one pick shares that tab only, and the agent reads it
  await send(page, [call('request_tab', { reason: 'I need the draft you have open' })]);
  await expect.poll(() => sharePage().length, { timeout: STEP }).toBe(1);
  const again = sharePage()[0];
  await again.getByRole('option', { name: /Quarterly draft/ }).click();
  await answer(again, 'Share');
  await expect.poll(() => sharePage().length, { timeout: STEP }).toBe(0);
  await expect(strip).toHaveCount(0);
  await expect(transcript(page)).toContainText('The user shared Chrome tab', { timeout: STEP });
  await turnOver(page);
  const { id: tabId } = await tabOf('Quarterly draft');
  await send(page, [call('get_page_text', { tabId })]);
  await expect(transcript(page)).toContainText('Revenue is up 12 percent', { timeout: STEP });
  await turnOver(page);
  // the other tab was never shared: asking for its text is refused
  const { id: otherId } = await tabOf('Private mail');
  await send(page, [call('get_page_text', { tabId: otherId })]);
  await expect(transcript(page)).not.toContainText('Nothing the agent may see', { timeout: 15_000 });
  await turnOver(page);

  // 4. the user adds that tab to a message themselves: it goes with the tab, and the agent now reads what it was refused before
  await composer.fill('Now read');
  await addTab('Private mail');
  await sendRead(otherId);
  await expect(transcript(page)).toContainText('Nothing the agent may see', { timeout: STEP });
  await turnOver(page);
}

// ACP agents reach the same tool through the shared registry: tests/controlMatrixChromeTabRequest.test.ts (CM-Z60 to CM-Z63).
test.describe('Claude Code', () => {
  test.use({ harnesses: 'claude' });
  test('chrome-share-tab on Claude Code: the user picks one tab in the extension’s page, declines once, and the agent sees only the pick', async ({
    page,
    launchChrome,
  }) => {
    await journey(page, launchChrome, (name, args) => `CUCALL mcp__mopilot_chrome__${name} ${JSON.stringify(args)}`);
  });
});

test.describe('Codex', () => {
  test.use({ harnesses: 'codex' });
  test('chrome-share-tab on Codex: the user picks one tab in the extension’s page, declines once, and the agent sees only the pick', async ({
    page,
    launchChrome,
  }) => {
    await journey(page, launchChrome, (name, args) => `CUCALL chrome_${name} ${JSON.stringify(args)}`);
  });
});
