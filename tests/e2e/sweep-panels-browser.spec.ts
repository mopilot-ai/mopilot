// Bug bash: the browser pane's bar, menus, bookmarks, downloads and find, checked against the page's own address.
// e2e-runner: nightly
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { test, expect, sendAppCommand } from './fixtures/app';
import { addSweepProject, auditSizes, chat, watchErrors } from './fixtures/panelSweep';

test.use({ harnesses: 'claude' });

test('sweep: browser address, history buttons, tabs, bookmarks, menus, failures', async ({ page, harness }) => {
  test.setTimeout(240_000);
  const errors = watchErrors(page);
  const hits: string[] = [];
  const server = http.createServer((req, res) => {
    hits.push(req.url!);
    if (req.url === '/file.bin') {
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="sweep.bin"' });
      return res.end('bytes');
    }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(
      `<title>Page ${req.url} with a rather long title that goes on and on</title><h1>pineapple ${req.url}</h1><a href="/file.bin">get</a>`,
    );
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    await addSweepProject(harness, false);
    await chat(page);
    await sendAppCommand(harness, 'open-browser-tab', `${base}/one`);
    const address = page.getByRole('textbox', { name: 'Browser address', exact: true });
    await expect(address).toBeVisible();
    const step = (s: string) => console.log(`STEP ${s}`);
    const pane = page.locator('.side-pane');
    const urls = () =>
      harness.app.evaluate(({ webContents, session }) =>
        webContents
          .getAllWebContents()
          .filter((w) => !w.isDestroyed() && w.session === session.fromPartition('persist:browser'))
          .map((w) => w.getURL()),
      );
    const buttons = async (root = '.side-pane') =>
      (
        await page
          .locator(`${root} button:visible`)
          .evaluateAll((b) =>
            b.map(
              (x) =>
                `${x.getAttribute('aria-label') || x.getAttribute('title') || x.textContent?.trim()}${(x as HTMLButtonElement).disabled ? '(off)' : ''}`,
            ),
          )
      ).join(', ');
    await expect.poll(urls).toContain(`${base}/one`);
    // as a person: the field takes focus, shows the whole address and selects it, and then they type
    const type = async (value: string) => {
      await address.click();
      await page.waitForTimeout(300);
      await address.fill(value);
    };
    console.log('BAR:', await buttons());

    step('address, back, forward, reload');
    await type(`${base}/two`);
    await address.press('Enter');
    await expect.poll(urls).toContain(`${base}/two`);
    await pane.getByRole('button', { name: 'Back', exact: true }).click();
    await expect.poll(urls).toContain(`${base}/one`);
    await expect(address).toHaveValue(/one/);
    await pane.getByRole('button', { name: 'Forward', exact: true }).click();
    await expect.poll(urls).toContain(`${base}/two`);
    const before = hits.filter((h) => h === '/two').length;
    await pane.getByRole('button', { name: 'Reload', exact: true }).click();
    await expect.poll(() => hits.filter((h) => h === '/two').length).toBeGreaterThan(before);
    await type('half typed');
    await address.press('Escape');
    await expect(address).not.toHaveValue('half typed');
    await expect(address).toHaveValue(/two/);
    await auditSizes(page, '.side-pane', 'browser');

    step('bookmark');
    await pane.getByRole('button', { name: 'Bookmark this page' }).click();
    await expect(pane.getByRole('button', { name: 'Remove bookmark' }).first()).toBeVisible();
    await pane.getByRole('button', { name: 'Bookmarks', exact: true }).click();
    await page.waitForTimeout(500);
    console.log('BOOKMARKS:', (await page.locator('.menu, [class*=bookmarks]').last().innerText()).replace(/\n/g, ' / ').slice(0, 200));
    await auditSizes(page, '.side-pane', 'browser bookmarks');
    const search = page.getByRole('textbox', { name: 'Search bookmarks' });
    if (await search.count()) {
      await search.fill('zzzz');
      console.log(
        'BOOKMARKS none:',
        (await page.locator('.menu, [class*=bookmarks]').last().innerText()).replace(/\n/g, ' / ').slice(0, 120),
      );
    }
    // one Escape per thing that is open: one more would close the side pane
    if (await search.isVisible()) await page.keyboard.press('Escape');
    if (await search.isVisible()) await page.keyboard.press('Escape');
    await expect(address).toBeVisible();

    step('download');
    await type(`${base}/file.bin`);
    await address.press('Enter');
    await page.waitForTimeout(2500);
    console.log('BAR after download:', await buttons());
    // the file was saved: the pane says so, and nothing calls it a page that failed to open
    await expect(pane).toContainText('sweep.bin');
    await expect(pane).not.toContainText("Couldn't open this page");
    const downloads = pane.getByRole('button', { name: /^Download/ }).first();
    if (await downloads.count()) {
      await downloads.click();
      await page.waitForTimeout(500);
      console.log('DOWNLOADS:', (await pane.innerText()).replace(/\n/g, ' / ').slice(0, 300));
      await auditSizes(page, '.side-pane', 'browser downloads');
      await page.keyboard.press('Escape');
    }

    step('menus');
    for (const name of [/More|options|Browser menu/i, /Zoom/i]) {
      const b = pane.getByRole('button', { name }).last();
      if (!(await b.count())) continue;
      await b.click();
      await page.waitForTimeout(400);
      console.log(
        `MENU ${name}:`,
        (
          await page
            .locator('.menu')
            .last()
            .innerText()
            .catch(() => '(none)')
        ).replace(/\n/g, ' / '),
      );
      await page.keyboard.press('Escape');
    }

    step('a page that cannot load');
    await type('http://127.0.0.1:9/nothing');
    await address.press('Enter');
    await page.waitForTimeout(2500);
    console.log('FAILED load shows:', (await pane.innerText()).replace(/\n/g, ' / ').slice(0, 300), '| BAR', await buttons());
    await auditSizes(page, '.side-pane', 'browser failed');
    await type('not a url but words');
    await address.press('Enter');
    await page.waitForTimeout(1500);
    console.log('WORDS go to:', (await urls()).join(' '));

    step('tabs and annotate');
    await sendAppCommand(harness, 'open-browser-tab', `${base}/three`);
    await expect.poll(urls).toContain(`${base}/three`);
    await auditSizes(page, '.side-pane', 'browser two tabs');
    console.log('BAR two tabs:', await buttons());
    const annotate = pane.getByRole('button', { name: 'Annotate', exact: true });
    await annotate.click();
    await page.waitForTimeout(1500);
    console.log('ANNOTATE shows:', (await pane.innerText()).replace(/\n/g, ' / ').slice(0, 300), '| BAR', await buttons());
    await auditSizes(page, '.side-pane', 'annotate');
    await page.keyboard.press('Escape');
    console.log('AFTER Escape bar:', await buttons());
    expect.soft(errors).toEqual([]);
  } finally {
    server.close();
  }
});
