// Bug bash, area chrome: every control of the extension's settings page, its blocked page and its microphone page, pressed in a real Chrome with and without MoPilot, and each result checked where it lands.
// e2e-runner: nightly
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { test as plain } from '@playwright/test';
import { sendAppCommand } from './fixtures/app';
import { test, expect, pairWithAllow } from './fixtures/chromePairing';
import { scratchChromeProfile } from './fixtures/chromeProfile';
import { startChrome } from './fixtures/extensionChrome';
import { pressAway } from './fixtures/pressAway';
import { Sweep, answers, tabs } from './fixtures/chromeSweep';

let server: http.Server;
let site = '';
test.beforeAll(async () => {
  server = http.createServer((req, res) => {
    const title = `Plain page ${(req.url ?? '/').slice(1).replace('?', ' ')}`.trim();
    res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>${title}</title><h1>${title}</h1>`);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  site = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
test.afterAll(() => {
  server.closeAllConnections();
  server.close();
});

const DOWNLOAD = 'https://mopilot.ai/download';

plain('without MoPilot: the settings page, the blocked page and the microphone page', async () => {
  plain.setTimeout(240_000);
  const profile = scratchChromeProfile();
  profile.create();
  const chrome = await startChrome(profile.dir);
  const s = new Sweep('options, no MoPilot');
  try {
    const page = await chrome.open('options.html#welcome');
    const line = page.locator('#line');
    await expect(line).toHaveText(/^(?!Connecting…$)./, { timeout: 30_000 });
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const shown = async () =>
      `${await line.textContent()} [${(await page.locator('.actions button:visible').allTextContents()).join(', ')}]`;
    await s.press('state after the install', shown);
    for (const [w, h] of [
      [1024, 682],
      [500, 682],
    ] as const)
      await s.width(page, 'Connection, not set up', w, h);
    await s.press('Download MoPilot', async () => {
      const before = (await tabs(page)).filter((u) => u.startsWith(DOWNLOAD)).length;
      await button('Download MoPilot').click();
      await expect.poll(async () => (await tabs(page)).filter((u) => u.startsWith(DOWNLOAD)).length - before, { timeout: 10_000 }).toBe(1);
    });
    await page.bringToFront();
    await s.press('Try it: says what is missing', async () => {
      await button('Try it').click();
      await expect(line).toHaveText("Couldn't reach MoPilot. Open it, then try again.", { timeout: 10_000 });
      return shown();
    });
    await s.press('after a failed press the button that fixes it is still there', async () => {
      await expect(page.locator('.actions button:visible')).not.toHaveCount(0);
      return shown();
    });
    await s.press('tabs by the arrow keys, Home and End', async () => {
      await page.getByRole('tab', { name: 'Connection' }).focus();
      await page.keyboard.press('ArrowRight');
      await expect(page.getByRole('tab', { name: 'Site permissions' })).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator('#sites')).toBeVisible();
      await page.keyboard.press('End');
      await expect(page.locator('#shortcuts')).toBeVisible();
      await page.keyboard.press('ArrowRight');
      await expect(page.locator('#connection')).toBeVisible();
      await page.keyboard.press('Home');
      await expect(page.getByRole('tab', { name: 'Connection' })).toBeFocused();
    });
    await s.press('Site permissions while not connected', async () => {
      await page.getByRole('tab', { name: 'Site permissions' }).click();
      await expect(page.locator('#settings-error')).toHaveText('Connect to MoPilot to see these settings.', { timeout: 30_000 });
      return page.locator('#sites').innerText();
    });
    await s.width(page, 'Site permissions, not connected', 1024);
    await s.press('Shortcuts and Change shortcuts', async () => {
      await page.getByRole('tab', { name: 'Shortcuts' }).click();
      await expect(page.locator('#shortcut')).not.toHaveText('');
      const key = await page.locator('#shortcut').textContent();
      await button('Change shortcuts').click();
      await expect.poll(async () => (await tabs(page)).includes('chrome://extensions/shortcuts'), { timeout: 10_000 }).toBe(true);
      return `shortcut: ${key}`;
    });
    await page.bringToFront();

    const newTab = async (url: string) => {
      const opened = chrome.context.waitForEvent('page', { predicate: (p) => p.url().includes('blocked.html'), timeout: 10_000 });
      await page.evaluate((u) => (globalThis as any).chrome.tabs.create({ url: u }), url);
      return opened;
    };
    const blocked = `chrome-extension://${chrome.id}/blocked.html#url=https%3A%2F%2Fwww.example.com%2Fa%2Fvery%2Flong%2Fpath%2Fthat%2Fgoes%2Fon%2Fand%2Fon%2Fwithout%2Fa%2Fspace%2F0123456789012345678901234567890123456789012345678901234567890123456789`;
    await s.press('Go back on a blocked page that is the first page of its tab', async () => {
      const p = await newTab(blocked);
      await p.waitForLoadState();
      const back = p.getByRole('button').first();
      await expect(back).toHaveText('Close tab');
      await pressAway(back, 5_000);
    });
    await s.press('Go back on a blocked page that followed another page', async () => {
      const p = await chrome.context.newPage();
      await p.goto(site);
      await p.evaluate((u) => (location.href = u), `${site}second`);
      await p.waitForURL(`${site}second`);
      await page.evaluate(
        async ([from, to]) => {
          const c = (globalThis as any).chrome;
          const [tab] = (await c.tabs.query({})).filter((t: any) => t.url === from);
          await c.tabs.update(tab.id, { url: to });
        },
        [`${site}second`, blocked] as const,
      );
      await expect(p.getByRole('button').first()).toBeVisible({ timeout: 10_000 });
      await s.width(p, 'blocked page', 1024);
      await s.width(p, 'blocked page', 400);
      await p.getByRole('button').first().click();
      await expect.poll(() => p.url(), { timeout: 5_000 }).toBe(`${site}second`);
    });
    await s.press('Allow microphone', async () => {
      const p = await chrome.open('mic.html');
      await expect(p.locator('#line')).not.toHaveText('', { timeout: 10_000 });
      await p.getByRole('button', { name: 'Allow microphone' }).click();
      await expect(p.locator('#line')).toHaveText('No microphone found.', { timeout: 10_000 });
    });
  } finally {
    await chrome.close();
    profile.remove();
  }
  s.done();
});

test.describe('with MoPilot', () => {
  test.describe.configure({ timeout: 300_000 });
  const LONG = 'https://a-rather-long-subdomain-of-a-company.with-a-long-name.example.co.uk:8443';
  test.use({
    harnesses: 'codex',
    seed: { userData: { 'capabilities/browser-sites-chrome.json': { origins: { 'https://example.com': 'read', [LONG]: 'write' } } } },
  });

  test('with MoPilot: name, sites, Try it, Pair, Disconnect and Connect', async ({ page: app, harness, launchChrome }) => {
    const chrome = await launchChrome();
    const page = await pairWithAllow(app, chrome);
    const s = new Sweep('options, paired');
    const line = page.locator('#line');
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const name = page.locator('#chrome-name');
    for (const p of [app, page]) p.setDefaultTimeout(10_000);
    /** Settings > Browser in the app (its command closes Settings where they are open). */
    const browserSettings = async () => {
      const row = app.locator('.side-row', { hasText: 'Browser' });
      if (!(await row.isVisible())) await sendAppCommand(harness, 'settings');
      await row.click();
    };
    const inApp = async (text: string) => {
      await browserSettings();
      await expect(app.locator('.settings-page, .settings, main').first()).toContainText(text, { timeout: 10_000 });
    };
    await expect(name).toBeVisible({ timeout: 15_000 });
    for (const [w, h] of [
      [1024, 682],
      [1440, 900],
      [500, 682],
    ] as const)
      await s.width(page, 'Connection, connected', w, h);
    await s.press('Save the name: MoPilot shows it', async () => {
      await name.fill('Work Chrome');
      await button('Save').click();
      await inApp('Work Chrome');
    });
    await s.press('Save the name: the page answers', async () => {
      await name.fill('Home Chrome');
      await answers(page, () => button('Save').click());
      await expect(name).toHaveValue('Home Chrome');
    });
    // Settings are open in the app from here on, and follow
    await s.press('Enter in the name field saves', async () => {
      await name.fill('Enter Chrome');
      await name.press('Enter');
      await inApp('Enter Chrome');
    });
    await s.press('Save pressed twice at once', async () => {
      await name.fill('Twice Chrome');
      await button('Save').dblclick();
      await inApp('Twice Chrome');
      await expect(page.locator('#settings-error')).toBeHidden();
    });
    await s.press('Save an empty name', async () => {
      await name.fill('   ');
      await button('Save').click();
      await expect(page.locator('#settings-error')).toHaveText('Use a name of 1 to 80 characters.');
    });
    await s.press('a new look at the page keeps the saved name', async () => {
      const again = await chrome.open('options.html');
      await expect(again.locator('#chrome-name')).toHaveValue('Twice Chrome', { timeout: 15_000 });
      await again.close();
    });
    await s.press('Site permissions lists the saved sites', async () => {
      await page.getByRole('tab', { name: 'Site permissions' }).click();
      await expect(page.locator('#sites-list li')).toHaveCount(2, { timeout: 15_000 });
      return page.locator('#sites-list').innerText();
    });
    for (const [w, h] of [
      [1024, 682],
      [500, 682],
      [360, 682],
    ] as const)
      await s.width(page, 'Site permissions with two sites', w, h);
    await s.press('Revoke', async () => {
      await page.getByRole('button', { name: `Revoke ${LONG}` }).click();
      await expect(page.locator('#sites-list li')).toHaveCount(1, { timeout: 10_000 });
      await browserSettings();
      await expect(app.getByRole('table', { name: 'Sites' })).toContainText('example.com', { timeout: 10_000 });
      await expect(app.getByRole('table', { name: 'Sites' })).not.toContainText('a-rather-long-subdomain');
    });
    await s.press('Revoke the last one', async () => {
      await page.getByRole('button', { name: 'Revoke https://example.com' }).click();
      await expect(page.locator('#sites-empty')).toBeVisible({ timeout: 10_000 });
    });
    await page.getByRole('tab', { name: 'Connection' }).click();
    await s.press('Try it: a new chat with the sample task, not sent', async () => {
      await button('Try it').click();
      await expect(app.getByRole('textbox', { name: 'Message', exact: true })).toContainText('news.ycombinator.com', { timeout: 15_000 });
      await expect(page.locator('#step-try')).toHaveClass(/done/);
      return `${await line.textContent()}`;
    });
    // --- the share page, opened by the app's + menu for the new chat
    for (let i = 0; i < 9; i++) await (await chrome.context.newPage()).goto(`${site}${i}${i ? '' : `?${'a-long-name'.repeat(20)}`}`);
    const shares = () => chrome.context.pages().filter((p) => /\/share\.html\?/.test(p.url()));
    const added = app.getByRole('textbox', { name: 'Message', exact: true }).locator('.composer-tab-token');
    /** `n`: the tabs still to be shared. */
    const share = async (n = 9) => {
      await app.getByRole('button', { name: 'Add files and more' }).click();
      await app.locator('.add-panel').getByText('Chrome tab', { exact: true }).click();
      await expect.poll(() => shares().length, { timeout: 20_000 }).toBe(1);
      const p = shares()[0];
      p.setDefaultTimeout(10_000);
      await expect(p.getByRole('option').nth(n - 1)).toBeVisible({ timeout: 10_000 });
      return p;
    };
    const closed = () => expect.poll(() => shares().length, { timeout: 20_000 }).toBe(0);
    await s.press('Share a tab: the list, the search and a search that finds nothing', async () => {
      const p = await share();
      for (const w of [1024, 500, 360]) await s.width(p, 'Share a tab', w, 682);
      const all = await p.getByRole('option').count();
      const search = p.getByRole('searchbox', { name: 'Search tabs' });
      await search.fill('page 3');
      await expect(p.getByRole('option')).toHaveCount(1);
      await search.fill('nothing like it');
      await expect(p.locator('#empty')).toHaveText('No tabs match.');
      await expect(p.locator('#tabs')).toBeHidden();
      await search.fill('');
      await expect(p.getByRole('option')).toHaveCount(all);
      return `${all} tabs, ${await p.locator('#title').textContent()}`;
    });
    await s.press('Share a tab: Escape is Not now', async () => {
      // the page closes with the press, sometimes before the key is up
      await shares()[0]
        .locator('#search')
        .press('Escape')
        .catch((e) => expect(String(e)).toContain('has been closed'));
      await closed();
      await expect(added).toHaveCount(0);
      await expect(app.locator('.handoff-strip')).toHaveCount(0);
    });
    await s.press('Share a tab: Down, Down and Enter share it', async () => {
      const p = await share();
      const list = p.getByRole('listbox', { name: 'Open tabs' });
      await list.press('ArrowDown');
      await list.press('ArrowDown');
      await expect(p.locator('#tabs [aria-selected=true]')).toHaveCount(1);
      const picked = await p.locator('#tabs [aria-selected=true] .name').textContent();
      // the page closes with the press, sometimes before the key is up
      await list.press('Enter').catch((e) => expect(String(e)).toContain('has been closed'));
      await closed();
      await expect(added).toHaveCount(1, { timeout: 15_000 });
      await expect(added).toContainText(picked!);
      return picked!;
    });
    await s.press('Share a tab: Share pressed twice at once', async () => {
      const p = await share(8);
      await p.getByRole('option').last().click();
      await p
        .getByRole('button', { name: 'Share', exact: true })
        .dblclick()
        .catch((e) => expect(String(e)).toContain('has been closed'));
      await closed();
      await expect(added).toHaveCount(2, { timeout: 15_000 });
    });
    const advanced = page.locator('#advanced');
    await s.press('Pair with a code that is none', async () => {
      await advanced.locator('summary').click();
      await page.locator('#code').fill('not a code');
      await button('Pair').click();
      await expect(page.locator('#hint')).toHaveText("That isn't a MoPilot pairing code.", { timeout: 10_000 });
      await expect(line).toHaveText('Connected to MoPilot');
      return page.locator('.actions button:visible').allTextContents();
    });
    await s.press('Enter in the code field asks as Pair does', async () => {
      await page.reload();
      await expect(line).toHaveText('Connected to MoPilot', { timeout: 15_000 });
      await advanced.locator('summary').click();
      await page.locator('#code').fill('not a code');
      await page.locator('#code').press('Enter');
      await expect(page.locator('#hint')).toHaveText("That isn't a MoPilot pairing code.", { timeout: 5_000 });
      await expect(line).toHaveText('Connected to MoPilot');
    });
    await s.width(page, 'Advanced open', 1024);
    await page.reload();
    await expect(line).toHaveText('Connected to MoPilot', { timeout: 15_000 });
    await s.press('Disconnect', async () => {
      await button('Disconnect').click();
      await expect(line).toHaveText('Not connected', { timeout: 15_000 });
      await expect(button('Connect')).toBeVisible();
      await expect(button('Disconnect')).toBeHidden();
      await expect(page.locator('#name-form')).toBeHidden({ timeout: 10_000 });
    });
    await s.width(page, 'Connection, not connected', 1024);
    await s.press('Connect asks in MoPilot again', async () => {
      await button('Connect').click();
      await expect(line).toHaveText('Allow it in MoPilot to finish connecting.', { timeout: 15_000 });
      const allow = app.getByTestId('chrome-allow-dialog');
      await expect(allow).toBeVisible({ timeout: 30_000 });
      await allow.getByRole('button', { name: 'Allow', exact: true }).click();
      await expect(line).toHaveText('Connected to MoPilot', { timeout: 60_000 });
      await expect(name).toBeVisible({ timeout: 10_000 });
    });
    const open = button('Open MoPilot');
    await s.press('MoPilot quits: the page says so, puts the name away and offers to open it', async () => {
      await harness.quit();
      await expect(line).toHaveText("MoPilot isn't open.", { timeout: 45_000 });
      await expect(open).toBeVisible();
      await expect(page.locator('#name-form')).toBeHidden();
    });
    await s.press('Open MoPilot: what came of it stays, with the button', async () => {
      await answers(page, () => open.click(), 10_000);
      const said = await line.textContent();
      // past the page's next question
      await page.waitForTimeout(6_000);
      if (said !== 'Starting MoPilot…') {
        await expect(line).toHaveText(said!);
        await expect(open).toBeVisible();
      }
      return `${said} then ${await line.textContent()}`;
    });
    await s.press('MoPilot opened by hand: the page follows', async () => {
      await harness.relaunch();
      await expect(line).toHaveText('Connected to MoPilot', { timeout: 60_000 });
      await expect(page.locator('#name-form')).toBeVisible({ timeout: 10_000 });
    });
    s.done();
  });
});
