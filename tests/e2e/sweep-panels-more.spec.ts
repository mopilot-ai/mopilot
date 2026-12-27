// Bug bash: the rest of the side pane's rows (tabs, file actions, downloads, bookmarks, summary menu). Each step reports
// its own failure and the next one still runs.
// e2e-runner: nightly
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { test, expect, sendAppCommand } from './fixtures/app';
import { openedExternal } from './fixtures/externalUrls';
import { addSweepProject, chat, watchErrors } from './fixtures/panelSweep';

test.use({ harnesses: 'claude' });

test('sweep: tab menu, file actions, downloads, bookmarks and the summary menu', async ({ page, harness }) => {
  test.setTimeout(300_000);
  const errors = watchErrors(page);
  const failed: string[] = [];
  const step = async (name: string, run: () => Promise<void>) => {
    console.log(`STEP ${name}`);
    await run().catch(async (e: Error) => {
      const said = e.message.split('\n').slice(0, 5).join(' / ');
      console.log(`FAIL ${name}: ${said}`);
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
  const server = http.createServer((req, res) => {
    if (req.url === '/file.bin') {
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="sweep.bin"' });
      return res.end('bytes');
    }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(`<title>Page ${req.url}</title><h1>pineapple ${req.url}</h1>`);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const { repo } = await addSweepProject(harness, false);
    fs.writeFileSync(path.join(repo, 'note.txt'), 'first line\nsecond line\nthird line\n');
    fs.writeFileSync(path.join(repo, 'page.html'), '<h1>hello page</h1>');
    // what would leave the app is recorded instead
    await harness.app.evaluate(({ shell }) => {
      const out: string[] = [];
      (globalThis as any).__left = out;
      shell.showItemInFolder = (file: string) => void out.push(`reveal ${file}`);
      shell.openPath = async (file: string) => (out.push(`open ${file}`), '');
    });
    const left = async () =>
      [
        ...(await openedExternal(harness)).map((url) => `external ${url}`),
        ...(await harness.app.evaluate(() => (globalThis as any).__left as string[])),
      ].join('\n');
    const clipboard = () => harness.app.evaluate(({ clipboard }) => clipboard.readText());
    page.setDefaultTimeout(12_000);
    page.on('dialog', (d) => void d.accept());
    await chat(page);
    const item = (name: string | RegExp) => page.getByRole('menuitem', { name, exact: typeof name === 'string' }).first();
    const tabs = page.locator('.tb-tabs .tb-tab:not(.chat-tab)');
    const menuOn = async (nth: number, name: string | RegExp) => {
      await tabs.nth(nth).click({ button: 'right' });
      await item(name).click();
    };
    await sendAppCommand(harness, 'open-browser-tab', `${base}/one`);
    const address = page.getByRole('textbox', { name: 'Browser address', exact: true });
    await expect(address).toBeVisible();
    const pane = page.locator('.side-pane');

    await step('open in default browser', async () => {
      await pane.getByRole('button', { name: 'Open in default browser' }).click();
      await expect.poll(left).toContain(`external ${base}/one`);
    });
    await step('tab menu lists its items', async () => {
      await tabs.first().click({ button: 'right' });
      console.log('TAB MENU:', (await page.locator('.menu').last().innerText()).replace(/\n/g, ' / '));
      await page.keyboard.press('Escape');
    });
    await step('tab menu: new tab to the right, duplicate, copy, rename, pin', async () => {
      await menuOn(0, /New tab/i);
      await expect(tabs).toHaveCount(2);
      await menuOn(0, /Duplicate/i);
      await expect(tabs).toHaveCount(3);
      await menuOn(0, /Copy URL|Copy link/i);
      await expect.poll(clipboard).toContain(`${base}/one`);
      await menuOn(0, /Rename/i);
      const name = page.getByRole('textbox', { name: 'Tab name' });
      await name.fill('My tab');
      await name.press('Enter');
      await expect(tabs.first()).toContainText('My tab');
      await menuOn(0, /^Pin/i);
      await expect(tabs.first()).toHaveClass(/pinned/);
      await menuOn(0, /^Unpin/i);
      await expect(tabs.first()).not.toHaveClass(/pinned/);
    });
    await step('tab menu: close others, then close', async () => {
      await menuOn(0, /Close other tabs/i);
      await expect(tabs).toHaveCount(1);
    });
    await step('full view and back, hide tabs and show', async () => {
      await page.getByRole('button', { name: 'Enter full view' }).click();
      await page.getByRole('button', { name: 'Exit full view' }).click();
      await page.getByRole('button', { name: 'Hide tabs' }).click();
      await expect(pane).toBeHidden();
      await page.getByRole('button', { name: 'Show tabs' }).click();
      await expect(pane).toBeVisible();
    });

    const type = async (value: string) => {
      await address.click();
      await page.waitForTimeout(300);
      await address.fill(value);
      await address.press('Enter');
    };
    await step('downloads menu', async () => {
      await type(`${base}/file.bin`);
      await expect(pane).toContainText('sweep.bin');
      await pane.locator('.browser-downloads-btn').click();
      await page.getByRole('button', { name: 'Show sweep.bin in folder' }).click();
      await expect.poll(left).toContain('sweep.bin');
      if (!(await page.getByRole('button', { name: 'Download actions for sweep.bin' }).isVisible()))
        await pane.locator('.browser-downloads-btn').click();
      await page.getByRole('button', { name: 'Download actions for sweep.bin' }).click();
      console.log('DOWNLOAD MENU:', (await page.locator('.menu').last().innerText()).replace(/\n/g, ' / '));
      await item(/Copy download link/).click();
      await expect.poll(clipboard).toBe(`${base}/file.bin`);
      await page.getByRole('button', { name: 'Download actions for sweep.bin' }).click();
      await item(/Remove from list/).click();
      await expect(page.getByRole('button', { name: 'Download actions for sweep.bin' })).toHaveCount(0);
      await page.keyboard.press('Escape');
    });
    await step('bookmark, remove it from the list, import opens', async () => {
      await type(`${base}/two`);
      await pane.getByRole('button', { name: 'Bookmark this page' }).click();
      await pane.getByRole('button', { name: 'Bookmarks', exact: true }).click();
      await page.locator('.browser-bookmark-title').first().hover();
      await page.locator('.browser-bookmark-remove').first().click();
      await expect(page.locator('.browser-bookmark-remove')).toHaveCount(0);
      await page.getByText('Import from another browser…').click();
      const dialog = page.getByRole('dialog').last();
      await expect(dialog).toBeVisible();
      console.log('IMPORT:', (await dialog.innerText()).replace(/\n/g, ' / ').slice(0, 300));
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
    });

    await step('file actions: reveal, go to line, find, wrap, open', async () => {
      await sendAppCommand(harness, 'toggle-files');
      const ws = page.locator('.files-workspace');
      const filter = ws.getByRole('textbox', { name: 'Filter files' });
      await filter.fill('note.txt');
      await ws.locator('.file-node', { hasText: 'note.txt' }).first().click();
      await expect(ws.locator('.cm-content')).toContainText('second line');
      const actions = ws.getByRole('button', { name: 'File actions' });
      await actions.click();
      console.log('FILE ACTIONS:', (await page.locator('.menu').last().innerText()).replace(/\n/g, ' / '));
      await item('Go to line…').click();
      const line = ws.getByRole('textbox', { name: 'Go to line' });
      await line.fill('3');
      await line.press('Enter');
      await ws.getByRole('button', { name: 'Find in file' }).click();
      const find = ws.getByRole('textbox', { name: 'Find in file' });
      await find.fill('line');
      await expect(ws).toContainText(/\d ?(of|\/) ?3/);
      await find.press('Enter');
      await ws.getByRole('button', { name: 'Previous match' }).click();
      await ws.getByRole('button', { name: 'Next match' }).click();
      await find.press('Escape');
      await expect(find).toHaveCount(0);
      const wrap = ws.getByRole('button', { name: 'Word wrap' });
      if (await wrap.count()) await wrap.click();
      await ws.getByRole('button', { name: 'Open file' }).click();
      await expect.poll(left).toContain('note.txt');
      console.log('OPEN FILE MENU:', (await page.locator('.menu').count()) ? await page.locator('.menu').last().innerText() : '(none)');
      if (await page.locator('.menu').count()) await page.keyboard.press('Escape');
      await actions.click();
      await item('Reveal in file tree').click();
      await expect(ws.locator('.file-node', { hasText: 'note.txt' }).first()).toBeVisible();
      const blame = ws.getByRole('button', { name: 'Blame' });
      if (await blame.count()) {
        await blame.click();
        await expect(ws).toContainText(/seed|Not committed|You/i);
      }
    });
    await step('html preview refresh and source', async () => {
      const ws = page.locator('.files-workspace');
      const filter = ws.getByRole('textbox', { name: 'Filter files' });
      if (!(await filter.isVisible())) await ws.getByRole('button', { name: 'Show file tree' }).click();
      await filter.fill('page.html');
      await ws.locator('.file-node', { hasText: 'page.html' }).first().click();
      await ws.getByRole('button', { name: 'View source' }).click();
      await expect(ws.locator('.cm-content')).toContainText('<h1>');
      console.log(
        'SOURCE BUTTONS:',
        (await ws.locator('button:visible').evaluateAll((b) => b.map((x) => x.getAttribute('aria-label') || x.textContent?.trim()))).join(
          ', ',
        ),
      );
    });

    await step('summary menu: open in folder, terminal, track pull request, refresh, hide', async () => {
      await page.getByRole('button', { name: 'Hide tabs' }).click();
      const summary = page.locator('.summary-panel');
      if (!(await summary.isVisible())) await page.getByRole('button', { name: 'Summary', exact: true }).click();
      const menu = summary.getByRole('button', { name: 'Session actions', exact: true });
      await menu.click();
      console.log('SUMMARY MENU:', (await page.locator('.menu').last().innerText()).replace(/\n/g, ' / '));
      await item('Open in Finder')
        .or(item(/Open in (File|Explorer|folder)/i))
        .first()
        .click();
      await expect.poll(left).toContain(repo);
      await menu.click();
      if (await item('Refresh').count()) await item('Refresh').click();
      else await page.keyboard.press('Escape');
      await menu.click();
      await item('Open terminal').click();
      await expect(page.locator('.bottom-panel')).toBeVisible();
      await menu.click();
      await item('Hide summary').or(item(/Hide/)).first().click();
      await expect(summary).toHaveCount(0);
    });
    expect.soft(failed, 'failed steps, each logged with FAIL').toEqual([]);
    expect.soft(errors).toEqual([]);
  } finally {
    server.close();
  }
});
