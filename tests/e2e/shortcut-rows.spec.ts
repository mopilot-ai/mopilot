// Shortcuts and small controls no other spec pressed: the project picker, browser and terminal shortcuts, Copy
// last code block, the chat row menu's F and A, and a long message's Show more / Show less. A native accelerator never sees a
// synthetic key, so the app menu's commands are sent as its rows send them.
// e2e-runner: nightly
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Page } from '@playwright/test';
import { test, expect, sendAppCommand } from './fixtures/app';

test.use({ harnesses: 'codex' });

const box = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const clipboard = (h: Parameters<typeof sendAppCommand>[0]) => h.app.evaluate(({ clipboard }) => clipboard.readText());

/** Runs the app menu's row of that name, as its accelerator would. */
const menuRow = (h: Parameters<typeof sendAppCommand>[0], label: string) =>
  h.app.evaluate(({ Menu, BrowserWindow }, label) => {
    const find = (items: Electron.MenuItem[]): Electron.MenuItem | undefined =>
      items.map((i) => (i.label === label ? i : i.submenu ? find(i.submenu.items) : undefined)).find(Boolean);
    const window = BrowserWindow.getAllWindows()[0];
    find(Menu.getApplicationMenu()!.items)!.click(undefined, window, window.webContents);
  }, label);

async function send(page: Page, text: string) {
  await expect(box(page)).toBeVisible();
  await box(page).fill(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.locator('.assistant-message').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);
}

test('the project picker’s menu row', async ({ page, harness }) => {
  await expect(box(page)).toBeVisible();
  // the composer that has the keys opens its own menus
  await box(page).click();
  await menuRow(harness, 'Open project picker');
  const newProject = page.locator('.menu-item', { hasText: 'New project' });
  await expect(newProject).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(newProject).toHaveCount(0);
  await box(page).click();
});

test('Copy last code block, and a long message folds', async ({ page, harness }) => {
  const long = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`).join('\n');
  // the fake's reply to this word has a code block, and waits for the signal to end
  await expect(box(page)).toBeVisible();
  await box(page).fill(`${long}\nSTREAMMARKDOWN`);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('main').getByText('const first = 1;')).toBeVisible();
  fs.writeFileSync(path.join(harness.dir, 'fake-codex.jsonl.markdown-next'), '');
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0, { timeout: 60_000 });

  const bubble = page.getByRole('main').locator('.fold-more').first();
  await expect(bubble).toHaveText('Show more');
  await bubble.click();
  await expect(bubble).toHaveText('Show less');
  await bubble.click();
  await expect(bubble).toHaveText('Show more');

  await menuRow(harness, 'Copy last code block');
  await expect.poll(() => clipboard(harness)).toContain('const first = 1;');
});

test('the chat row menu’s F forks the chat and A archives it', async ({ page }) => {
  await send(page, 'a chat to fork');
  const rows = page.getByRole('complementary').locator('[data-sidebar-chat]');
  await expect(rows).toHaveCount(1);
  await rows.first().click({ button: 'right' });
  await expect(page.getByRole('menu')).toBeFocused();
  await page.keyboard.press('f');
  await expect(rows).toHaveCount(2);
  await rows.first().click({ button: 'right' });
  await expect(page.getByRole('menu')).toBeFocused();
  await page.keyboard.press('a');
  await expect(rows).toHaveCount(1);
});

test('the terminal’s clear, split, focus and close keys', async ({ page, harness }) => {
  for (const f of ['.zshrc', '.bashrc', '.bash_profile']) fs.writeFileSync(path.join(harness.dir, 'home', f), '');
  await expect(box(page)).toBeVisible();
  await sendAppCommand(harness, 'open-terminal');
  const panel = page.locator('.bottom-panel');
  await panel.locator('.term-view').click();
  const rows = panel.locator('.xterm-rows > div');
  await page.keyboard.type('echo cle""ar-me');
  await page.keyboard.press('Enter');
  await expect(rows.filter({ hasText: /^clear-me/ })).toHaveCount(1);
  await page.keyboard.press('Control+L');
  await expect(rows.filter({ hasText: /^clear-me/ })).toHaveCount(0);

  const panes = panel.locator('.term-pane');
  const focused = panel.locator('.term-pane[data-focused="true"]');
  await page.keyboard.press('Control+Shift+D');
  await expect(panes).toHaveCount(2);
  await page.keyboard.press('Alt+Shift+Minus');
  await expect(panes).toHaveCount(3);
  const last = await focused.getAttribute('data-pane');
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(focused).not.toHaveAttribute('data-pane', last!);
  await page.keyboard.press('Alt+ArrowRight');
  await expect(focused).toHaveAttribute('data-pane', last!);
  await page.keyboard.press('Control+Shift+W');
  await expect(panes).toHaveCount(2);
});

test('the built-in browser’s keys', async ({ page, harness }) => {
  let hits = 0;
  const server = http.createServer((req, res) => {
    if (req.url !== '/favicon.ico') hits++;
    res.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'max-age=3600' });
    res.end(`<title>${req.url}</title><p>needle</p><p>needle</p><p>needle</p>`);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const site = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    await expect(box(page)).toBeVisible();
    await sendAppCommand(harness, 'open-browser-tab');
    const address = page.getByRole('textbox', { name: 'Browser address' });
    const go = async (at: string) => {
      await address.fill(`${site}/${at}`);
      await address.press('Enter');
      await expect(address).toHaveValue(new RegExp(`/${at}$`));
    };
    await go('one');
    await go('two');
    const annotate = page.getByRole('button', { name: 'Annotate', exact: true });
    // a toolbar control keeps the keys in the browser without a text field owning them
    const out = () => address.evaluate((el: HTMLElement) => el.blur());

    await annotate.focus();
    await page.keyboard.press('Control+L');
    await expect(address).toBeFocused();
    await out();
    await annotate.focus();
    await page.keyboard.press('Alt+ArrowLeft');
    await expect(address).toHaveValue(/\/one$/);
    await annotate.focus();
    await page.keyboard.press('Alt+ArrowRight');
    await expect(address).toHaveValue(/\/two$/);

    let seen = hits;
    await annotate.focus();
    await page.keyboard.press('Control+R');
    await expect.poll(() => hits).toBeGreaterThan(seen);
    seen = hits;
    await annotate.focus();
    await page.keyboard.press('Control+Shift+R');
    await expect.poll(() => hits).toBeGreaterThan(seen);

    await annotate.focus();
    await page.keyboard.press('Control+Shift+C');
    await expect.poll(() => clipboard(harness)).toBe(`${site}/two`);

    const zoom = () =>
      harness.app.evaluate(
        ({ webContents }, at) =>
          webContents
            .getAllWebContents()
            .find((w) => w.getURL().startsWith(at))!
            .getZoomFactor(),
        site,
      );
    const fit = await zoom();
    await annotate.focus();
    await page.keyboard.press('Control+Equal');
    await expect.poll(zoom).toBeGreaterThan(fit);
    await annotate.focus();
    await page.keyboard.press('Control+Minus');
    await page.keyboard.press('Control+Minus');
    await expect.poll(zoom).toBeLessThan(fit);
    await annotate.focus();
    await page.keyboard.press('Control+0');
    await expect.poll(zoom).toBeCloseTo(fit, 2);

    await annotate.focus();
    await page.keyboard.press('Control+Shift+Period');
    await expect(annotate).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Control+Shift+Period');
    await expect(annotate).toHaveAttribute('aria-pressed', 'false');

    await annotate.focus();
    await page.keyboard.press('Control+F');
    const find = page.getByRole('textbox', { name: /Find in page/ });
    await expect(find).toBeFocused();
    await find.fill('needle');
    const count = page.locator('.chat-find-count').first();
    await expect(count).toHaveText(/1.*3/);
    await page.keyboard.press('Control+G');
    await expect(count).toHaveText(/2.*3/);
    await page.keyboard.press('Control+Shift+G');
    await expect(count).toHaveText(/1.*3/);
  } finally {
    server.close();
  }
});
