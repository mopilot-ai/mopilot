// CUJ chrome-script on Claude Code and Codex, with Google Chrome and MoPilot's real extension: a click in the user's Chrome answers with what it changed on the page; a script fills, clicks and reads in one call, in the same tab; Stop ends a script that is still clicking, and the next message works on the page again.
// e2e-covers: electron/capabilities/browser/chromeTools.cjs electron/capabilities/browser/hostScript.cjs electron/capabilities/browser/script.cjs electron/capabilities/browser/scriptIds.cjs electron/capabilities/browser/scriptRuntime.cjs electron/capabilities/browser/scriptWorker.cjs electron/capabilities/browser/turnState.cjs electron/capabilities/browser/pageDiff.cjs
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Page } from '@playwright/test';
import { pickScope } from './fixtures/approvalScope';
import type { ExtensionChrome } from './fixtures/extensionChrome';
import { test, expect, pairWithAllow } from './fixtures/chromePairing';

/** A list that takes its time: an item shows 200 ms after the click, and each real click is told to the server. */
const LIST = `<!doctype html><title>Shopping list</title>
<label>Item <input name="item"></label> <button>Add</button><ul></ul>
<script>
  let n = 0;
  document.querySelector('button').addEventListener('click', (e) => {
    fetch('/click?real=' + e.isTrusted);
    const li = document.createElement('li');
    li.textContent = ++n + ' × ' + (document.querySelector('input').value || 'Nothing');
    setTimeout(() => document.querySelector('ul').append(li), 200);
  });
</script>`;
let server: http.Server;
let site = '';
/** Clicks Chrome delivered as the user's own input would be. */
let clicks = 0;
test.beforeAll(async () => {
  server = http.createServer((req, res) => {
    if (req.url === '/click?real=true') clicks++;
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(LIST);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  site = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
test.afterAll(() => {
  server.closeAllConnections();
  server.close();
});

/** One step's outcome (a tab, an answer in the chat) may take this long on a loaded hosted Mac. */
const STEP = 90_000;
test.describe.configure({ timeout: 360_000 });

const transcript = (page: Page) => page.getByRole('main');
const stop = (page: Page) => page.locator('button.send-btn.stop');
/** Sends the steps as one message: the fake agent runs them in order within one turn. */
async function send(page: Page, steps: string[]) {
  const composer = page.getByRole('textbox', { name: 'Message', exact: true });
  await composer.fill(steps.join('\n'));
  await expect(composer).toContainText(steps.at(-1)!);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
}
/** Waits for an outcome. A card for the site on the way (the chat's mode may ask) is answered for the chat. */
async function until(page: Page, done: () => boolean | Promise<boolean>) {
  const card = page.locator('.sage-approval');
  await expect
    .poll(
      async () => {
        if (await done()) return true;
        if (await card.count()) await pickScope(card, /Allow in this chat/);
        return false;
      },
      { timeout: STEP },
    )
    .toBe(true);
}
const says = async (page: Page, text: string) => (await transcript(page).innerText()).includes(text);
const turnOver = (page: Page) => expect(stop(page)).toHaveCount(0, { timeout: STEP });

async function journey(page: Page, launchChrome: () => Promise<ExtensionChrome>, call: (name: string, args: object) => string) {
  clicks = 0;
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  const chrome = await launchChrome();
  const welcome = await pairWithAllow(page, chrome);
  const onSite = () => chrome.context.pages().filter((p) => p.url().startsWith(site));

  // 1. the agent opens the list in the user's Chrome and reads what can be clicked
  await send(page, [call('navigate', { url: site })]);
  await until(page, () => onSite().length === 1);
  await turnOver(page);
  const [list] = onSite();
  const items = () => list.locator('li').allTextContents();
  const tabId: number = await welcome.evaluate(
    async (start) => (await (globalThis as any).chrome.tabs.query({})).find((t: any) => t.url?.startsWith(start)).id,
    site,
  );
  await send(page, [call('read_page', { tabId, filter: 'interactive' })]);
  const add = /button "Add" \[(ref_\d+)\]/;
  await until(page, async () => add.test(await transcript(page).innerText()));
  await turnOver(page);
  const ref = add.exec(await transcript(page).innerText())![1];

  // 2. a click answers with what it changed, though the page takes its time: no second read is needed to see it
  await send(page, [call('read_page', { tabId }), call('computer', { action: 'left_click', ref, tabId })]);
  await until(page, () => says(page, '1 × Nothing'));
  await turnOver(page);
  expect(clicks).toBe(1);

  // 3. a script does several steps in one call, in that same tab, with real clicks
  const code = `await tab.getByLabel('Item').fill('Milk');
await tab.getByRole('button', { name: 'Add' }).click();
await tab.getByText('Milk').waitFor();
return 'in tab ' + tab.id + ', ' + (await tab.title()) + ': ' + (await tab.locator('li').allTextContents()).join(' + ');`;
  await send(page, [call('browser_script', { code })]);
  await until(page, () => says(page, `in tab ${tabId}, Shopping list: 1 × Nothing + 2 × Milk`));
  await turnOver(page);
  expect(clicks).toBe(2);
  expect(await items()).toEqual(['1 × Nothing', '2 × Milk']);
  expect(onSite().length).toBe(1);

  // 4. Stop ends a script in the middle: the page is clicked no more
  const many = "for (let i = 0; i < 300; i++) { await tab.getByRole('button', { name: 'Add' }).click(); await sleep(150); }";
  await send(page, [call('browser_script', { code: many, timeoutMs: 55_000 })]);
  await expect.poll(() => clicks, { timeout: STEP }).toBeGreaterThanOrEqual(5);
  await stop(page).click();
  await turnOver(page);
  const stopped = clicks;
  await page.waitForTimeout(3_000);
  expect(clicks, 'a click already on its way may still land').toBeLessThanOrEqual(stopped + 1);

  // 5. the next message goes on with the same page
  await send(page, [call('browser_script', { code: "return 'now on ' + (await tab.title())" })]);
  await until(page, () => says(page, 'now on Shopping list'));
  await turnOver(page);
}

// ACP agents reach the same tool through the shared registry: tests/controlMatrixChromeScript.test.ts (CM-Z40 to CM-Z42).
test.describe('Claude Code', () => {
  test.use({ harnesses: 'claude' });
  test('chrome-script on Claude Code: a click says what it changed, a script does many steps in one call, Stop ends it', async ({
    page,
    launchChrome,
  }) => {
    await journey(page, launchChrome, (name, args) => `CUCALL mcp__mopilot_chrome__${name} ${JSON.stringify(args)}`);
  });
});

test.describe('Codex', () => {
  test.use({ harnesses: 'codex' });
  test('chrome-script on Codex: a click says what it changed, a script does many steps in one call, Stop ends it', async ({
    page,
    launchChrome,
  }) => {
    await journey(page, launchChrome, (name, args) => `CUCALL chrome_${name} ${JSON.stringify(args)}`);
  });
});
