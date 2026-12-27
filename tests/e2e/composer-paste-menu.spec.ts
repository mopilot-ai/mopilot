// Edit > Paste and Match Style acts on the page that has the focus: the composer takes the clipboard as text whatever its size, and a field of a web page in the browser pane takes it itself while the composer keeps its draft.
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { test, expect, sendAppCommand, type Harness } from './fixtures/app';

test.skip(process.platform !== 'darwin', 'the item is in the Mac menu only');
// real focus: the default background mode makes focus() a no-op (electron/app/backgroundMode.cjs)
test.use({ harnesses: 'claude', env: { SAGE_E2E_BACKGROUND: '0' } });

let server: http.Server;
let site = '';
test.beforeAll(async () => {
  server = http.createServer((_req, res) =>
    res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>Form</title><h1>Form</h1><input id="a">'),
  );
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  site = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
test.afterAll(() => {
  server.closeAllConnections();
  server.close();
});

/** Puts the text on the clipboard and picks the menu item, as a click on it does. */
const menuPaste = (h: Harness, text: string) =>
  h.app.evaluate(({ Menu, clipboard }, t) => {
    clipboard.writeText(t);
    const edit = Menu.getApplicationMenu()?.items.find((i) => i.label === 'Edit');
    const item = edit?.submenu?.items.find((i) => i.label === 'Paste and Match Style');
    if (!item) throw new Error('no Paste and Match Style in the Edit menu');
    item.click();
  }, text);

/** The page that has the keyboard, by its address. */
const focused = (h: Harness) => h.app.evaluate(({ webContents }) => webContents.getFocusedWebContents()?.getURL() ?? '');

test('the item pastes in the composer as text, and in a page of the browser pane in that page', async ({ page, harness }) => {
  const box = page.getByRole('textbox', { name: 'Message', exact: true });
  await box.fill('Open a page for me');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.locator('.assistant-message').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);

  await harness.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].focus());
  await box.click();
  await expect.poll(() => focused(harness)).toMatch(/^file:/);
  const long = `needle-start ${'x'.repeat(40 * 1024)}`;
  await menuPaste(harness, long);
  await expect(box).toHaveText(long);
  await expect(page.locator('.attachment')).toHaveCount(0);
  await box.fill('my draft');

  await sendAppCommand(harness, 'open-browser-tab', site);
  await expect(page.getByRole('textbox', { name: 'Browser address', exact: true })).toBeVisible();
  const inPage = (run: string) =>
    harness.app.evaluate(
      async ({ webContents }, [url, code]) => {
        const wc = webContents.getAllWebContents().find((w) => !w.isDestroyed() && w.getURL() === url);
        return wc ? wc.executeJavaScript(code) : null;
      },
      [site, run] as const,
    );
  await expect.poll(() => inPage('document.readyState'), { timeout: 30_000 }).toBe('complete');
  await harness.app.evaluate(
    ({ webContents }, url) =>
      webContents
        .getAllWebContents()
        .find((w) => w.getURL() === url)
        ?.focus(),
    site,
  );
  await inPage("document.getElementById('a').focus()");
  await expect.poll(() => focused(harness)).toBe(site);
  await menuPaste(harness, 'for the page');
  await expect.poll(() => inPage("document.getElementById('a').value")).toBe('for the page');
  await expect(box).toHaveText('my draft');
});
