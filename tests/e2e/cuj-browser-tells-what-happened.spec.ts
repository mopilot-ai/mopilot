// CUJ browser-tells-what-happened (#6450): an agent works on a page that loads late, refuses the first save without a word, keeps a button behind a notice and has a sign-in page. On both harnesses it waits for the text instead of guessing, reads that the save failed, is told what is in front of the button and what the page threw, each time it does, also in the next turn, sees the page in dark, and is told to hand the sign-in over.
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { pickScope } from './fixtures/approvalScope';
import { standaloneNewChat } from './fixtures/sidebar';
import { openHarnessList } from './fixtures/harnessPicker';

const home = (page: Page) => page.getByRole('heading', { name: 'What should we build?' });
const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const transcript = (page: Page) => page.getByRole('main');
const card = (page: Page) => page.locator('.sage-approval');

interface Way {
  who: 'Codex' | 'Claude Code';
  model: string;
  tool(short: string): string;
}
const CODEX: Way = { who: 'Codex', model: 'Fake Model One', tool: (s) => `browser_${s}` };
const CLAUDE: Way = { who: 'Claude Code', model: 'Fake Sonnet', tool: (s) => `mcp__mopilot_browser__${s}` };
const call = (w: Way, short: string, args: object = {}) => `CUCALL ${w.tool(short)} ${JSON.stringify(args)}`;

// The report page. The report shows eight seconds after Load; a save goes out 400 ms after its click, as from a page that waits for more to save, and the page says nothing when it is refused;
// the notice lies on top of Open archive until it is closed.
const REPORT = `<!doctype html><title>Report</title>
<style>#bar{position:relative;width:240px;height:40px}#bar>*{position:absolute;inset:0}#notice{background:#fd8}</style>
<h1>Weekly report</h1>
<button id="close">Close notice</button>
<button id="load">Load report</button>
<button id="save">Save report</button>
<div id="bar"><button id="archive">Open archive</button><div id="notice">Planned maintenance tonight</div></div>
<button id="words">Count words</button>
<p id="status">Nothing loaded</p>
<p id="scheme"></p>
<script>
  const say = (id, text) => { document.getElementById(id).textContent = text; };
  const on = (id, act) => { document.getElementById(id).onclick = act; };
  on('load', () => setTimeout(() => say('status', 'Report ready'), 8000));
  const save = async () => { if ((await fetch('/save', { method: 'POST' })).ok) say('status', 'Report saved'); };
  on('save', () => setTimeout(save, 400));
  on('close', () => document.getElementById('notice').remove());
  on('words', () => { throw new Error('The report has no words'); });
  on('archive', () => fetch('/archive', { method: 'POST' }).then(() => say('status', 'Archive open')));
  const dark = matchMedia('(prefers-color-scheme: dark)');
  const scheme = () => say('scheme', dark.matches ? 'Night colours' : 'Day colours');
  dark.onchange = scheme;
  scheme();
</script>`;
const SIGN_IN = `<!doctype html><title>Sign in</title><h1>Sign in</h1><form><label>Password <input type="password"></label><button>Sign in</button></form>`;

// What the page asked of its server, in order: the first two saves of each test are refused, each in its own way.
const REFUSALS = [500, 503];
const asked: string[] = [];
let server: http.Server;
let site = '';
test.beforeAll(async () => {
  server = http.createServer((req, res) => {
    const path = req.url ?? '/';
    if (req.method === 'POST') {
      const status = (path === '/save' && REFUSALS.find((code) => !asked.includes(`save ${code}`))) || 200;
      asked.push(`${path.slice(1)} ${status}`);
      res.writeHead(status).end();
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html' }).end(path === '/sign-in' ? SIGN_IN : REPORT);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  site = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
test.beforeEach(() => {
  asked.length = 0;
});
test.afterAll(() => {
  server.closeAllConnections();
  server.close();
});

async function newChatOn(page: Page, w: Way) {
  await standaloneNewChat(page).click();
  await expect(home(page)).toBeVisible();
  await openHarnessList(page);
  await page.locator('.hp-harnesses .hp-row', { hasText: w.who }).click();
  await page.locator('.hp-models .menu-item', { hasText: w.model }).click();
  await page.keyboard.press('Escape');
}

/** Sends the calls as one message. */
async function send(page: Page, lines: string[]) {
  await composer(page).fill(lines.join('\n'));
  await expect(composer(page)).toContainText(lines[lines.length - 1]);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
}

test.use({ harnesses: 'both' });

for (const way of [CODEX, CLAUDE]) {
  test(`browser: ${way.who} waits for a late page, and is told of a refused save, a covered button, a page error and a sign-in`, async ({
    page,
  }) => {
    await expect(home(page)).toBeVisible();
    await newChatOn(page, way);
    // the refs navigate's page tree gives this page: the heading 1, Close notice 2, Load report 3, Save report 4, Open archive 5, Count words 6
    await send(page, [
      call(way, 'navigate', { url: `${site}/` }),
      call(way, 'computer', { action: 'left_click', ref: 'ref_3' }),
      call(way, 'computer', { action: 'wait', until_text: 'report READY' }),
      call(way, 'computer', { action: 'left_click', ref: 'ref_4' }),
      call(way, 'computer', { action: 'wait', duration: 1 }),
      call(way, 'computer', { action: 'left_click', ref: 'ref_4' }),
      call(way, 'computer', { action: 'wait', duration: 1 }),
      call(way, 'computer', { action: 'left_click', ref: 'ref_5' }),
      call(way, 'computer', { action: 'left_click', ref: 'ref_2' }),
      call(way, 'computer', { action: 'left_click', ref: 'ref_5' }),
      call(way, 'computer', { action: 'wait', until_text: 'Archive open' }),
      call(way, 'computer', { action: 'left_click', ref: 'ref_4' }),
      call(way, 'computer', { action: 'wait', until_text: 'Report saved' }),
      call(way, 'resize_window', { color_scheme: 'dark' }),
      call(way, 'computer', { action: 'wait', until_text: 'Night colours' }),
      call(way, 'computer', { action: 'left_click', ref: 'ref_6' }),
    ]);
    await expect(card(page)).toContainText(`Allow ${way.who} to use ${site}`);
    await pickScope(card(page), /Allow in this chat/);

    const said = transcript(page);
    // the last answer first: the rest are there once it is
    await expect(said).toContainText('Page errors (1): Error: The report has no words', { timeout: 60_000 });
    await expect(said).toContainText('Met: "report READY" appeared after');
    // both refusals: the second must not look saved
    await expect(said).toContainText('POST /save 500');
    await expect(said).toContainText('POST /save 503');
    await expect(said).toContainText('is in front of ref_5 "Open archive"');
    await expect(said).toContainText(/(Met|Already so): "Archive open"/);
    await expect(said).toContainText(/(Met|Already so): "Report saved"/);
    await expect(said).toContainText(/(Met|Already so): "Night colours"/);
    // the click on the covered button went nowhere: the archive was opened once, after the notice was closed
    expect(asked).toEqual(['save 500', 'save 503', 'archive 200', 'save 200']);

    // the next turn attaches to the page anew, and Chrome tells of that error once more: it is no news and is listed once, but the click that breaks the same way again is told
    await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);
    await send(page, [
      call(way, 'get_page_text'),
      call(way, 'read_console_messages', { onlyErrors: true, pattern: 'no words' }),
      call(way, 'computer', { action: 'left_click', ref: 'ref_6' }),
      call(way, 'read_network_requests', { urlPattern: '/save' }),
      call(way, 'navigate', { url: `${site}/sign-in` }),
    ]);
    await expect(said).toContainText('This page asks for a sign-in. Never type a password', { timeout: 60_000 });
    // none of the answers had a body, which Chrome calls a cancelled request: each is listed by its status, or the save that went through looks failed
    for (const status of [...REFUSALS, 200]) await expect(said).toContainText(`POST ${status} Fetch ${site}/save`);
    const text = await said.innerText();
    const times = (what: RegExp) => [...text.matchAll(what)].length;
    expect([times(/Page errors \(1\): Error: The report has no words/g), times(/ error: Error: The report has no words/g)]).toEqual([2, 1]);
  });
}
