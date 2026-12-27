// Bug bash: the browser pane's sign-in, import, download, bookmark and page notices. A step that fails logs FAIL and the next runs.
// e2e-runner: nightly
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { test, expect, sendAppCommand, type Harness } from './fixtures/app';
import { openedExternal } from './fixtures/externalUrls';
import { addSweepProject, chat } from './fixtures/panelSweep';
import { sent, stand } from './fixtures/standIpc';
import type { Page } from '@playwright/test';

test.use({ harnesses: 'claude' });

function stepper(page: Page) {
  const failed: string[] = [];
  const step = async (name: string, run: () => Promise<void>) => {
    console.log(`STEP ${name}`);
    await run().catch(async (e: Error) => {
      console.log(`FAIL ${name}: ${e.message.split('\n').slice(0, 30).join(' / ')}`);
      failed.push(name);
      // Escape only while a menu is up: with none it would close the side pane
      await expect
        .poll(async () => {
          const up = await page.locator('.menu').count();
          if (up) await page.keyboard.press('Escape');
          return up;
        })
        .toBe(0);
    });
  };
  return { step, failed };
}

async function serve() {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    // a page that never finishes, so it is still loading when its notice is read
    if (req.url === '/slow') return void res.write('<h1>half a page</h1>');
    res.end(`<title>Page ${req.url}</title><h1>pineapple ${req.url}</h1>`);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { server, base: `http://localhost:${(server.address() as AddressInfo).port}` };
}

async function openBrowser(page: Page, harness: Harness, url: string) {
  await addSweepProject(harness, false);
  page.setDefaultTimeout(12_000);
  await chat(page);
  await sendAppCommand(harness, 'open-browser-tab', url);
  await expect(page.getByRole('textbox', { name: 'Browser address', exact: true })).toBeVisible();
}

/** The webContents id of the page at `url`, once it has loaded. */
async function guestId(harness: Harness, url: string) {
  const find = () =>
    harness.app.evaluate(
      ({ webContents }, url) => webContents.getAllWebContents().find((w) => w.getURL() === url && !w.isLoading())?.id ?? 0,
      url,
    );
  await expect.poll(find).toBeGreaterThan(0);
  return find();
}

const inGuest = (harness: Harness, id: number, script: string) =>
  harness.app.evaluate(({ webContents }, [id, script]) => webContents.fromId(id as number)!.executeJavaScript(script as string, true), [
    id,
    script,
  ] as const);

const tell = (harness: Harness, channel: string, value: unknown) =>
  harness.app.evaluate(
    ({ BrowserWindow }, [channel, value]) => {
      for (const w of BrowserWindow.getAllWindows()) w.webContents.send(channel as string, value);
    },
    [channel, value] as const,
  );

const LOGIN = { id: 'l1', username: 'sweep@example.com' };
const BOOKMARK = (url: string) => ({
  id: 'b1',
  title: 'Filed page',
  url,
  folderPath: ['Imported from Chrome'],
  addedAt: 1,
  source: 'chrome',
});
const PAUSED = {
  id: 'd1',
  name: 'paused.bin',
  path: '/tmp/paused.bin',
  url: 'http://localhost/paused.bin',
  state: 'paused',
  received: 1,
  total: 10,
  startedAt: 1,
  endedAt: null,
  agent: false,
  pageId: null,
  exists: null,
  stopping: false,
  canResume: true,
};
const SOURCE = {
  id: 'chrome',
  name: 'Chrome',
  kind: 'chromium',
  status: 'ready',
  profiles: [{ id: 'p', name: 'Default', path: '/tmp/none' }],
  kinds: { bookmarks: true, history: true, cookies: true, passwords: false },
  passwordFile: false,
};

test('sweep: saved logins, the save offer, filed bookmarks, a paused download and the import offer', async ({ page, harness }) => {
  test.setTimeout(240_000);
  const { step, failed } = stepper(page);
  const { server, base } = await serve();
  try {
    await stand(harness, {
      'browser:logins': [LOGIN],
      'browser:fillLogin': 'filled',
      'browser:answerLoginOffer': 'saved',
      'browser:bookmarks': [BOOKMARK(`${base}/filed`)],
      'browser:downloads': { downloads: [PAUSED], unseen: [] },
      'browser:downloadAct': { ok: true },
      'browser:import:sources': [SOURCE],
      'browser:handoffRoute': 'setup-extension',
    });
    await openBrowser(page, harness, `${base}/one`);
    const id = await guestId(harness, `${base}/one`);
    const pane = page.locator('.side-pane');

    await step('the import offer opens the dialog, and Not now puts it away', async () => {
      const card = page.getByRole('region', { name: 'Import browser data' });
      await card.getByRole('button', { name: 'Import…' }).click();
      const dialog = page.getByRole('dialog').last();
      await expect(dialog).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await card.getByRole('button', { name: 'Not now' }).click();
      await expect(card).toHaveCount(0);
    });
    await step('a saved login is filled from the key button', async () => {
      await pane.getByRole('button', { name: 'Saved logins' }).click();
      await page.getByRole('menuitem', { name: LOGIN.username }).click();
      await expect.poll(() => sent(harness, 'browser:fillLogin')).toEqual([[id, 'l1']]);
      await pane.getByRole('button', { name: 'Saved logins' }).click();
      await page.getByRole('menuitem', { name: 'Continue in Chrome' }).click();
      await expect(pane.getByRole('button', { name: 'Add to Chrome' })).toBeVisible();
    });
    await step('the save offer: Save, Never for this site, Not now, Update', async () => {
      const offer = (offerId: number, update = false) =>
        tell(harness, 'browser:loginAssist', { kind: 'offer', pageId: id, offerId, host: 'localhost', username: LOGIN.username, update });
      const answered = async () => (await sent(harness, 'browser:answerLoginOffer')).map((a) => a[1]);
      const band = page.getByRole('group', { name: /^(Save|Update) password$/ });
      await offer(1);
      await band.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(band).toHaveCount(0);
      await expect(page.getByText('Password saved')).toBeVisible();
      await offer(2);
      await band.getByRole('button', { name: 'Never for this site' }).click();
      await expect(band).toHaveCount(0);
      await offer(3);
      await band.getByRole('button', { name: 'Not now' }).click();
      await expect(band).toHaveCount(0);
      await offer(4, true);
      await band.getByRole('button', { name: 'Update', exact: true }).click();
      await expect(page.getByText('Password updated')).toBeVisible();
      await expect.poll(answered).toEqual(['save', 'never', 'dismiss', 'save']);
    });
    await step('a bookmark in a folder, and search with Enter', async () => {
      const bookmarks = pane.getByRole('button', { name: 'Bookmarks', exact: true });
      await bookmarks.click();
      await page.getByRole('menuitem', { name: 'Imported from Chrome' }).click();
      await page.getByRole('menuitem', { name: 'Filed page', exact: true }).click();
      await guestId(harness, `${base}/filed`);
      await sendAppCommand(harness, 'open-browser-tab', `${base}/two`);
      await guestId(harness, `${base}/two`);
      await bookmarks.click();
      const search = page.locator('.menu input').first();
      await search.fill('filed');
      await search.press('ArrowDown');
      await search.press('Enter');
      await expect(page.getByRole('textbox', { name: 'Browser address', exact: true })).toHaveValue(/\/filed/);
    });
    await step('a failed download’s notice opens the list', async () => {
      // in a page of its own: two tabs are at /filed by now, and the notice shows in the one it names
      await sendAppCommand(harness, 'open-browser-tab', `${base}/broken`);
      await tell(harness, 'browser:downloadDone', {
        ...PAUSED,
        id: 'd2',
        name: 'broken.bin',
        state: 'interrupted',
        pageId: await guestId(harness, `${base}/broken`),
      });
      await pane.getByRole('button', { name: 'View downloads' }).click();
      await expect(page.locator('section.browser-downloads')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.locator('section.browser-downloads')).toHaveCount(0);
    });
    await step('a paused download resumes', async () => {
      await pane.locator('.browser-downloads-btn:visible').click();
      await page.getByRole('button', { name: 'Download actions for paused.bin' }).click();
      await page.getByRole('menuitem', { name: 'Resume download' }).click();
      await expect.poll(() => sent(harness, 'browser:downloadAct')).toEqual([['d1', 'resume']]);
    });
    expect.soft(failed, 'failed steps, each logged with FAIL').toEqual([]);
  } finally {
    server.close();
  }
});

test('sweep: popup and passkey notices, a blocked link, Chrome’s handoff, and the import offer’s Don’t show again', async ({
  page,
  harness,
}) => {
  test.setTimeout(240_000);
  const { step, failed } = stepper(page);
  const { server, base } = await serve();
  try {
    await stand(harness, {
      'browser:import:sources': [SOURCE],
      'browser:focusPopup': true,
      'browser:closePopup': true,
      'browser:cancelPasskey': 1,
    });
    await openBrowser(page, harness, `${base}/one`);
    const id = await guestId(harness, `${base}/one`);
    const pane = page.locator('.side-pane');
    const pages = async (name: string) => (await sent(harness, name)).length;

    await step('Don’t show again puts the offer away for good', async () => {
      const card = page.getByRole('region', { name: 'Import browser data' });
      await card.getByRole('button', { name: /Don.t show again/ }).click();
      await expect(card).toHaveCount(0);
    });
    await step('a link to another app offers to open it', async () => {
      await inGuest(harness, id, `location.href = 'mailto:sweep@example.com'`);
      await pane.getByRole('button', { name: 'Open in app' }).click();
      await expect.poll(async () => (await openedExternal(harness)).join(' ')).toContain('mailto:sweep@example.com');
    });

    // a runner has no sign-in popup of a provider and no passkey sheet: main's answer says the page has both
    await stand(harness, {
      'browser:pageState': {
        restartUrl: `${base}/one`,
        pages: [
          { pageId: 990, kind: 'popup', origin: 'https://accounts.example.com', message: '' },
          { pageId: 991, kind: 'passkey', origin: base, message: '', passkey: true, passkeySystem: true, legacyPasskeys: true },
        ],
      },
      'browser:handoffRoute': 'your-chrome',
      'browser:continueInChrome': { ok: true, route: 'your-chrome', url: `${base}/one` },
    });
    await sendAppCommand(harness, 'open-browser-tab', `${base}/two`);
    await guestId(harness, `${base}/two`);
    await step('popup window notice: show, cancel, close', async () => {
      await pane.getByRole('button', { name: 'Show window' }).click();
      await expect.poll(() => pages('browser:focusPopup')).toBe(1);
      await pane.getByRole('button', { name: 'Cancel window' }).click();
      await expect.poll(() => pages('browser:closePopup')).toBe(1);
      // the notice's own close hides it
      await pane.locator('.browser-notice-close').first().click();
      await expect(pane.getByRole('button', { name: 'Show window' })).toHaveCount(0);
    });
    await step('passkey notice: another method, a passkey saved here', async () => {
      await pane.getByRole('button', { name: 'Use another method' }).click();
      await pane.getByRole('button', { name: 'Use a passkey saved here' }).click();
      await expect.poll(async () => (await sent(harness, 'browser:cancelPasskey')).map((a) => a[1] === true)).toEqual([false, true]);
    });
    await step('Continue in Chrome: cancel, then open', async () => {
      // the passkey notice's own
      const passkey = pane.locator('.browser-notice-actions').filter({ hasText: 'Use another method' });
      const toChrome = passkey.getByRole('button', { name: 'Continue in Chrome', exact: true });
      const site = pane.getByRole('textbox', { name: 'Site to continue in Chrome' });
      await toChrome.click();
      await expect(site).toHaveValue(/localhost/);
      await pane.getByRole('button', { name: 'Cancel', exact: true }).last().click();
      await expect(site).toHaveCount(0);
      await toChrome.click();
      await pane.getByRole('button', { name: 'Open in Chrome', exact: true }).last().click();
      await expect(pane).toContainText(/Opened in your Chrome\./i);
    });
    await step('without the extension: Add to Chrome, then Browser settings', async () => {
      await stand(harness, { 'browser:handoffRoute': 'setup-extension', 'availability:chromeInstall': 'opened' });
      await pane.getByRole('button', { name: 'Continue in Chrome', exact: true }).first().click();
      await pane.getByRole('button', { name: 'Add to Chrome' }).click();
      await expect.poll(() => pages('availability:chromeInstall')).toBe(1);
      await pane.getByRole('button', { name: 'Browser settings' }).click();
      await expect(page.getByRole('heading', { name: 'Browser', exact: true })).toBeVisible();
    });
    expect.soft(failed, 'failed steps, each logged with FAIL').toEqual([]);
  } finally {
    server.close();
  }
});

test('sweep: a hung page’s Wait, Restart and Close tab, and a form result’s Resubmit and Go back', async ({ page, harness }) => {
  test.setTimeout(240_000);
  const { step, failed } = stepper(page);
  const { server, base } = await serve();
  try {
    await stand(harness, { 'browser:stopPage': true, 'browser:resubmitPage': true });
    // main says the page is hung, or a form result: the state goes with whichever page asks
    await harness.app.evaluate(({ ipcMain }) => {
      const g = globalThis as any;
      ipcMain.removeHandler('browser:pageState');
      ipcMain.handle('browser:pageState', (_e, pageId: number) => ({ pages: g.__notice ? [{ pageId, origin: '', ...g.__notice }] : [] }));
    });
    const say = (notice: object | null) => harness.app.evaluate((_e, notice) => void ((globalThis as any).__notice = notice), notice);
    await openBrowser(page, harness, `${base}/one`);
    await guestId(harness, `${base}/one`);
    const pane = page.locator('.side-pane');
    const tabs = page.locator('.tb-tabs .tb-tab:not(.chat-tab)');
    const button = (name: string) => pane.locator('.browser-notice-actions:visible').getByRole('button', { name, exact: true });
    const openWith = async (path: string, notice: object) => {
      await say(notice);
      await sendAppCommand(harness, 'open-browser-tab', `${base}${path}`);
      const id = await guestId(harness, `${base}${path}`);
      // main tells a notice by event, which also outlasts what the loading page told
      await tell(harness, 'browser:event', { rootId: id, pageId: id, origin: '', message: '', ...notice });
    };
    const hung = { kind: 'unresponsive', message: 'This page isn’t responding.' };

    await step('Wait hides the notice', async () => {
      await openWith('/hung-wait', hung);
      await button('Wait').click();
      await expect(button('Wait')).toHaveCount(0);
    });
    await step('Restart stops the page and loads it again', async () => {
      await openWith('/hung-restart', hung);
      // the hung page's restart reads "Reload"
      await button('Reload').click();
      await expect.poll(async () => (await sent(harness, 'browser:stopPage')).length).toBe(1);
    });
    await step('Close tab', async () => {
      await openWith('/hung-close', hung);
      const before = await tabs.count();
      await button('Close tab').click();
      await expect(tabs).toHaveCount(before - 1);
    });
    await step('a form result: Resubmit, and Go back', async () => {
      await openWith('/form-first', { kind: 'none' });
      const address = page.getByRole('textbox', { name: 'Browser address', exact: true }).filter({ visible: true });
      await say({ kind: 'failed', reason: 'resubmit', message: 'Confirm form resubmission.' });
      await address.click();
      await address.fill(`${base}/form-result`);
      await address.press('Enter');
      await guestId(harness, `${base}/form-result`);
      await button('Resubmit').click();
      await expect.poll(async () => (await sent(harness, 'browser:resubmitPage')).length).toBe(1);
      await button('Go back').click();
      await guestId(harness, `${base}/form-first`);
    });
    const failure = { kind: 'failed', message: 'Couldn’t load this page.' };
    const marked = async (path: string, notice: object) => {
      await openWith(path, notice);
      const id = await guestId(harness, `${base}${path}`);
      await inGuest(harness, id, `window.__mark = 1`);
      return () => inGuest(harness, id, `window.__mark === undefined`);
    };
    await step('a failed page: Retry loads it again', async () => {
      const fresh = await marked('/failed', failure);
      await button('Retry').click();
      await expect.poll(fresh).toBe(true);
    });
    await step('a crashed page: Reload', async () => {
      const fresh = await marked('/crashed', { kind: 'crashed', message: 'This page crashed.' });
      await button('Reload').click();
      await expect.poll(fresh).toBe(true);
    });
    await step('a certificate error: Open in your browser', async () => {
      await openWith('/certificate', { ...failure, reason: 'certificate' });
      await button('Open in your browser').click();
      await expect.poll(async () => (await openedExternal(harness)).join(' ')).toContain('/certificate');
    });
    await step('a slow page: Stop loading', async () => {
      const notice = { kind: 'slow', message: 'This page is taking a while.' };
      await say(notice);
      await sendAppCommand(harness, 'open-browser-tab', `${base}/slow`);
      // it never finishes, so it is found by its address alone
      const find = () =>
        harness.app.evaluate(
          ({ webContents }, url) => webContents.getAllWebContents().find((w) => w.getURL() === url)?.id ?? 0,
          `${base}/slow`,
        );
      await expect.poll(find).toBeGreaterThan(0);
      const id = await find();
      const loading = () => harness.app.evaluate(({ webContents }, id) => webContents.fromId(id)!.isLoading(), id);
      await expect.poll(loading).toBe(true);
      await tell(harness, 'browser:event', { rootId: id, pageId: id, origin: '', ...notice });
      await button('Stop loading').click();
      await expect.poll(loading).toBe(false);
    });
    expect.soft(failed, 'failed steps, each logged with FAIL').toEqual([]);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
