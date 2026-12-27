// CUJ chrome-js-approval-turn, with Google Chrome and MoPilot's real extension: a yes to page JavaScript in the user's Chrome covers that site for its turn only. Turn 1's second run on the site shows no card; turn 2 of the same chat asks again, and Decline leaves the page untouched.
// e2e-covers: electron/capabilities/browser/scriptApprovals.cjs electron/capabilities/browser/hostTools.cjs electron/capabilities/browser/chromeTools.cjs
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Page } from '@playwright/test';
import { test, expect, pairWithAllow } from './fixtures/chromePairing';
import type { ExtensionChrome, NativePanel } from './fixtures/extensionChrome';
import { completePanelFirstRun } from './fixtures/nativePanelWelcome';

let server: http.Server;
let site = '';
test.beforeAll(async () => {
  server = http.createServer((_req, res) =>
    res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>JS turn page</title><h1>JS turn page</h1>'),
  );
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  site = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
test.afterAll(() => {
  server.closeAllConnections();
  server.close();
});

/** One step's outcome (a card, a run on the page) may take this long on a loaded hosted Mac. */
const STEP = 90_000;
test.describe.configure({ timeout: 300_000 });

/** Chrome with the extension paired and its side panel open on a tab at `site`, asking before acting. */
async function openPanel(page: Page, chrome: ExtensionChrome, kind: string) {
  const welcome = await pairWithAllow(page, chrome);
  const front = await chrome.context.newPage();
  await front.goto(site);
  const side = await chrome.sidePanel(welcome, front);
  await completePanelFirstRun(side);
  await expect.poll(() => side.inPanel(`document.getElementById('harness')?.options.length`)).toBeGreaterThan(0);
  await side.inPanel(
    `(() => { const h=document.getElementById('harness'); h.value=${JSON.stringify(kind)}; h.dispatchEvent(new Event('change')); })()`,
  );
  const tabId = await welcome.evaluate(
    async (url) => (await (globalThis as any).chrome.tabs.query({})).find((t: any) => t.url === url).id,
    site,
  );
  // Full access is the default and asks for nothing: pick "Ask for approval" first (a closed menu's rows can't be clicked)
  await expect.poll(() => side.inPanel(`!document.getElementById('perm').hidden && !document.getElementById('perm').disabled`)).toBe(true);
  await side.click('#perm');
  await expect
    .poll(() =>
      side.inPanel(`[...document.querySelectorAll('#perm-menu button')].some((b) => b.textContent.startsWith('Ask for approval'))`),
    )
    .toBe(true);
  const askIndex = await side.inPanel(
    `[...document.querySelectorAll('#perm-menu button')].findIndex((b) => b.textContent.startsWith('Ask for approval')) + 1`,
  );
  expect(askIndex).toBeGreaterThan(0);
  await side.click(`#perm-menu button:nth-of-type(${askIndex})`);
  await expect.poll(() => side.inPanel(`document.getElementById('perm-menu').hidden`)).toBe(true);
  return { front, side, tabId };
}

const send = (side: NativePanel, text: string) =>
  side.inPanel(`(() => {
    const t = document.getElementById('text');
    t.value = ${JSON.stringify(text)};
    t.dispatchEvent(new Event('input'));
    document.getElementById('composer').requestSubmit();
  })()`);
const cards = (side: NativePanel) => side.inPanel(`document.getElementById('cards').textContent`);
const progress = (side: NativePanel) => side.inPanel(`document.getElementById('progress-text').textContent`);
/** How many tool answers the chat shows: the fake agent ends each turn with one "[cu: …]" per call it made. */
const answers = async (side: NativePanel) =>
  ((await side.inPanel(`document.getElementById('rows').textContent`)) as string).match(/\[cu: /g)?.length ?? 0;
/** The turn that brings the chat to `total` answers is over: "Done" alone could be the turn before. */
async function finished(side: NativePanel, total: number) {
  await expect.poll(() => answers(side), { timeout: STEP }).toBe(total);
  await expect.poll(() => progress(side), { timeout: STEP }).toBe('Done');
  expect(await cards(side)).toBe('');
}
/** A card takes only real input, not the element's click() (panelCards.mjs). */
const choose = (side: NativePanel, choice: 'chat' | 'deny') => side.click(`#cards .choices button[data-choice="${choice}"]`);
/** Waits for the JavaScript card. A site the chat has not used yet asks first: that card is answered for the chat. */
const javaScriptCard = (side: NativePanel) =>
  expect
    .poll(
      async () => {
        const shown = await cards(side);
        if (shown.includes('Allow in this chat')) await choose(side, 'chat');
        return shown;
      },
      { timeout: STEP },
    )
    .toContain('run JavaScript in');
/** "Allow once" on a JavaScript card is held for a second, until the card has taken the answer. */
const holdAllowOnce = (side: NativePanel) =>
  side.click('#cards button[data-choice="once"]', 1100, () =>
    expect
      .poll(
        () => side.inPanel(`(() => { const b = document.querySelector('#cards button[data-choice="once"]'); return !b || b.disabled; })()`),
        { timeout: 5000 },
      )
      .toBe(true),
  );

for (const kind of ['claude', 'codex'] as const)
  test.describe(kind, () => {
    test.use({ harnesses: kind });
    test(`chrome-js-approval-turn on ${kind}: a yes to page JavaScript ends with its turn, so turn 2 asks again and Decline leaves the page alone`, async ({
      page,
      launchChrome,
    }) => {
      const { front, side, tabId } = await openPanel(page, await launchChrome(), kind);
      const runs = () => front.evaluate(() => document.documentElement.dataset.runs ?? '0');
      const tool = kind === 'claude' ? 'mcp__mopilot_chrome__javascript_tool' : 'chrome_javascript_tool';
      // the page records each run, so the checks read what happened on the page and not only the card
      const js = `CUCALL ${tool} ${JSON.stringify({
        tabId,
        text: 'document.documentElement.dataset.runs = String(1 + Number(document.documentElement.dataset.runs || 0))',
      })}`;

      // Turn 1: two runs on the site. The first asks and is allowed; the second goes without a card
      await send(side, [js, js].join('\n'));
      await javaScriptCard(side);
      expect(await runs()).toBe('0');
      await holdAllowOnce(side);
      await expect.poll(runs, { timeout: STEP }).toBe('2');
      await finished(side, 2);

      // Turn 2 of the same chat: the turn ended the yes, so the card appears again and nothing has run yet
      await send(side, js);
      await javaScriptCard(side);
      expect(await runs()).toBe('2');

      // Decline: the script does not run on the page
      await choose(side, 'deny');
      await finished(side, 3);
      expect(await runs()).toBe('2');
    });
  });
