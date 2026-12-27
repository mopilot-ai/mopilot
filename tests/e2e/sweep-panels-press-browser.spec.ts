// Bug bash: the browser pane's controls no earlier sweep pressed. A step that fails logs FAIL and the next runs.
// e2e-runner: nightly
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { test, expect, sendAppCommand } from './fixtures/app';
import { addSweepProject, chat } from './fixtures/panelSweep';

test.use({ harnesses: 'claude' });

test('sweep: browser downloads, zoom, loading, dialogs, suggestions, bookmarks and annotate', async ({ page, harness }) => {
  test.setTimeout(240_000);
  const failed: string[] = [];
  const step = async (name: string, run: () => Promise<void>) => {
    console.log(`STEP ${name}`);
    await run().catch(async (e: Error) => {
      console.log(`FAIL ${name}: ${e.message.split('\n').slice(0, 30).join(' / ')}`);
      failed.push(name);
      // Escape only while a menu is up: with none it would close the side pane
      await expect
        .poll(async () => {
          const up = await page.locator('.menu, section.browser-downloads').count();
          if (up) await page.keyboard.press('Escape');
          return up;
        })
        .toBe(0);
    });
  };
  let flaky = 0;
  const server = http.createServer((req, res) => {
    const file = (name: string, size?: number) =>
      res.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-disposition': `attachment; filename="${name}"`,
        ...(size && { 'content-length': size }),
      });
    if (req.url === '/file.bin') return void file('press.bin').end('bytes');
    if (req.url === '/slow.bin') return void file('slow.bin', 1_000_000).write('a'.repeat(1000));
    if (req.url === '/never') return;
    if (req.url === '/flaky' && flaky++ === 0) return void req.socket.destroy();
    res.writeHead(200, { 'content-type': 'text/html' });
    const script = req.url?.startsWith('/ask')
      ? "<script>setTimeout(() => { document.title = 'answered ' + prompt('Which fruit?') }, 300)</script>"
      : '';
    res.end(`<title>Page ${req.url}</title><h1 style="height:300px">pineapple ${req.url}</h1>${script}`);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    await addSweepProject(harness, false);
    await harness.app.evaluate(({ shell }) => {
      const out: string[] = [];
      (globalThis as any).__left = out;
      shell.showItemInFolder = (file: string) => void out.push(`reveal ${file}`);
      shell.openPath = async (file: string) => (out.push(`open ${file}`), '');
    });
    const left = () => harness.app.evaluate(() => (globalThis as any).__left.join('\n') as string);
    const guests = () =>
      harness.app.evaluate(({ webContents }) =>
        webContents
          .getAllWebContents()
          .filter((w) => w.getURL().startsWith('http'))
          .map((w) => `${w.getURL()} | ${w.getTitle()} | ${w.getZoomFactor()}`),
      );
    page.setDefaultTimeout(12_000);
    await chat(page);
    await sendAppCommand(harness, 'open-browser-tab', `${base}/one`);
    const address = page.getByRole('textbox', { name: 'Browser address', exact: true });
    await expect(address).toBeVisible();
    const pane = page.locator('.side-pane');
    const type = async (value: string) => {
      await address.click();
      await expect(address).toBeFocused();
      await address.fill(value);
      await address.press('Enter');
    };
    const at = (url: string) => expect.poll(async () => (await guests()).join('\n')).toContain(url);
    await at(`${base}/one`);

    await step('the download notice’s buttons', async () => {
      await type(`${base}/file.bin`);
      const notice = page.locator('[aria-label="Download complete: press.bin"]');
      await notice.getByRole('button', { name: 'Show in folder' }).click();
      await expect.poll(left).toMatch(/reveal .*press\.bin/);
      await expect(notice).toHaveCount(0);
      await type(`${base}/file.bin`);
      const second = page.locator('[aria-label^="Download complete: press"]');
      await second.getByRole('button', { name: 'Open', exact: true }).click();
      await expect.poll(left).toMatch(/open .*press/);
      await type(`${base}/file.bin`);
      await page.locator('[aria-label^="Download complete: press"]').getByRole('button', { name: 'Dismiss' }).click();
      await expect(page.locator('[aria-label^="Download complete"]')).toHaveCount(0);
    });
    await step('the downloads list: open folder, open a file, cancel a running one', async () => {
      const list = pane.locator('.browser-downloads-btn');
      const panel = page.locator('section.browser-downloads');
      await list.click();
      await panel.getByRole('button', { name: 'Open folder' }).click();
      await expect.poll(left).toMatch(/open .*\/home$/m);
      // the list stays up after Open folder
      await expect(panel).toBeVisible();
      const before = (await left()).split('\n').length;
      await panel.getByRole('button', { name: 'Open press.bin', exact: true }).click();
      await expect.poll(async () => (await left()).split('\n').length).toBeGreaterThan(before);
      await type(`${base}/slow.bin`);
      await list.click();
      await panel.getByRole('button', { name: 'Cancel download slow.bin' }).click();
      await expect(panel.getByRole('button', { name: 'Cancel download slow.bin' })).toHaveCount(0);
      await page.keyboard.press('Escape');
    });
    await step('zoom badge goes back to fit', async () => {
      await sendAppCommand(harness, 'shortcut', 'browser-zoom-in');
      const badge = pane.getByRole('button', { name: /^Zoom \d+%, fit to pane$/ });
      await badge.click();
      await expect(badge).toHaveCount(0);
    });
    await step('Stop ends a page that never loads', async () => {
      await type(`${base}/never`);
      await pane.getByRole('button', { name: 'Stop', exact: true }).click();
      await expect(pane.getByRole('button', { name: 'Reload', exact: true })).toBeVisible();
    });
    await step('a page that failed loads on retry', async () => {
      await type(`${base}/flaky`);
      await pane
        .getByRole('button', { name: /^(Retry|Try again|Reload page)$/ })
        .first()
        .click();
      await at(`Page /flaky`);
    });
    await step('a page’s prompt gets the answer', async () => {
      await type(`${base}/ask`);
      await page.getByRole('textbox', { name: 'Your answer to the page' }).fill('mango');
      await pane.getByRole('button', { name: 'OK', exact: true }).click();
      await at('answered mango');
      await type(`${base}/ask?again`);
      await page.getByRole('textbox', { name: 'Your answer to the page' }).fill('kiwi');
      await pane.locator('.browser-notice-actions').getByRole('button', { name: 'Cancel', exact: true }).click();
      await at('answered null');
    });
    await step('address suggestions open and are forgotten', async () => {
      await type(`${base}/two`);
      await at(`${base}/two`);
      await address.click();
      await address.fill('/one');
      const options = page.getByRole('option').filter({ hasText: '/one' });
      await options.first().click();
      await at(`Page /one`);
      await address.click();
      await address.fill('/two');
      const two = page.getByRole('option').filter({ hasText: 'Page /two' });
      await expect(two).toHaveCount(1);
      await address.press('ArrowDown');
      await address.press('Shift+Delete');
      await expect(two).toHaveCount(0);
      await address.press('Escape');
      // Enter opens the highlighted one
      await type(`${base}/two`);
      await at(`Page /two`);
      await address.click();
      await address.fill('/one');
      await expect(page.getByRole('option').filter({ hasText: '/one' }).first()).toBeVisible();
      await address.press('ArrowDown');
      await address.press('Enter');
      await at(`Page /one`);
    });
    await step('a bookmark opens its page', async () => {
      await type(`${base}/kept`);
      await at(`Page /kept`);
      await pane.getByRole('button', { name: 'Bookmark this page' }).click();
      await type(`${base}/one`);
      await at(`Page /one`);
      await pane.getByRole('button', { name: 'Bookmarks', exact: true }).click();
      await page.locator('.browser-bookmark-title', { hasText: 'Page /kept' }).click();
      await expect.poll(async () => address.inputValue()).toContain('/kept');
    });
    await step('a blank tab’s tools replace it', async () => {
      await sendAppCommand(harness, 'open-browser-tab');
      await page.locator('.newtab-tool', { hasText: 'Files' }).click();
      await expect(page.locator('.files-workspace')).toBeVisible();
      await expect(page.locator('.newtab')).toHaveCount(0);
      for (const [tool, shown] of [
        ['Changes', '.changes-pane'],
        ['Terminal', '.side-pane .xterm'],
        ['Side chat', '.side-pane .side-chat-empty'],
      ]) {
        await sendAppCommand(harness, 'open-browser-tab');
        await page.locator('.newtab-tool', { hasText: tool }).click();
        await expect(page.locator(shown).first()).toBeVisible();
        await expect(page.locator('.newtab')).toHaveCount(0);
      }
      await page.locator('.tb-tabs .tb-tab:not(.chat-tab)').first().click();
    });
    await step('annotate: mark, hide and show the list, keep editing, add to chat', async () => {
      // the tool tabs are in front by now: a page of its own to mark
      await sendAppCommand(harness, 'open-browser-tab', `${base}/marks`);
      await at(`Page /marks`);
      await pane.getByRole('button', { name: 'Annotate', exact: true }).click();
      const bar = page.getByRole('toolbar', { name: 'Annotate' });
      await expect(bar).toBeVisible();
      const mark = () =>
        harness.app.evaluate(({ webContents }) => {
          const guest = webContents.getAllWebContents().find((w) => w.getURL().endsWith('/marks'))!;
          for (const type of ['mouseMove', 'mouseDown', 'mouseUp'] as const)
            guest.sendInputEvent({ type, x: 60, y: 60, button: 'left', clickCount: 1 });
        });
      const note = page.getByRole('textbox', { name: 'Note for mark 1' });
      await expect
        .poll(async () => {
          if (!(await note.isVisible())) await mark();
          return note.isVisible();
        })
        .toBe(true);
      await note.fill('make this bigger');
      await bar.getByRole('button', { name: 'Hide marks' }).click();
      await expect(note).toBeHidden();
      await bar.getByRole('button', { name: 'Show marks' }).click();
      await expect(note).toBeVisible();
      await bar.getByRole('button', { name: 'Cancel', exact: true }).focus();
      await page.keyboard.press('Escape');
      // the question is asked in the pane, which stays
      await expect(pane).toBeVisible();
      await bar.getByRole('button', { name: 'Keep editing' }).click();
      await expect(note).toHaveValue('make this bigger');
      await bar.getByRole('button', { name: 'Clear', exact: true }).click();
      await expect(note).toHaveCount(0);
      await expect
        .poll(async () => {
          if (!(await note.isVisible())) await mark();
          return note.isVisible();
        })
        .toBe(true);
      await note.fill('and this one');
      await bar.getByRole('button', { name: 'Cancel', exact: true }).focus();
      await page.keyboard.press('Escape');
      await bar.getByRole('button', { name: 'Discard', exact: true }).click();
      await expect(bar).toHaveCount(0);
      await pane.getByRole('button', { name: 'Annotate', exact: true }).click();
      await expect
        .poll(async () => {
          if (!(await note.isVisible())) await mark();
          return note.isVisible();
        })
        .toBe(true);
      await note.fill('the last one');
      await bar.getByRole('button', { name: 'Add to chat' }).click();
      await expect(bar).toHaveCount(0);
      await expect(page.getByRole('button', { name: /annotation|screenshot|\.png|\.jpe?g/i }).first()).toBeVisible();
    });
    expect.soft(failed, 'failed steps, each logged with FAIL').toEqual([]);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
