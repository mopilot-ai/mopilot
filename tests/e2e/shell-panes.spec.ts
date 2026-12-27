// Chat row menu letters and "Open in", the status dialog, pane tab menus and the layout shortcuts: pressed in the real app.
// e2e-runner: nightly
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';

test.use({ harnesses: 'codex' });
test.setTimeout(240_000);

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });

async function chat(page: Page, text: string) {
  await composer(page).fill(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('main').getByText(`fake-codex: ${text}`, { exact: true })).toBeVisible();
}

test('row menu letters, open in, status, tab menus and layout shortcuts', async ({ page, harness }) => {
  const app = harness.app;
  const sidebar = page.getByRole('complementary');
  // A native accelerator does not hear a page's key press: the menu row that carries the chord is clicked, and its chord read
  const chord = (label: string) =>
    app.evaluate(({ Menu }, l) => {
      const find = (items: Electron.MenuItem[]): Electron.MenuItem | undefined => {
        for (const i of items) {
          if (i.label === l) return i;
          const inner = i.submenu && find(i.submenu.items);
          if (inner) return inner;
        }
      };
      const item = find(Menu.getApplicationMenu()!.items);
      item?.click();
      return item?.accelerator;
    }, label);
  const newChat = () =>
    app.evaluate(({ Menu }) => {
      // a page's key press never reaches a native menu accelerator: the row itself is clicked
      for (const top of Menu.getApplicationMenu()!.items) top.submenu?.items.find((i) => i.label === 'New Chat')?.click();
    });
  const rows = sidebar.locator('[data-sidebar-chat]');
  const tabs = page.locator('.tb-tab');
  const windows = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
  // the fake names every chat alike, so a row is told by its place: the oldest is last
  const rowMenu = async () => {
    await rows.last().click({ button: 'right' });
    await expect(page.getByRole('menu').first()).toBeVisible();
  };
  // room for two chats side by side
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1600, 950));
  await chat(page, 'alpha chat');
  await newChat();
  await expect(page.getByRole('main').getByText('first chat').or(page.getByRole('main').getByText('alpha chat'))).toHaveCount(0);
  await chat(page, 'beta chat');

  const chatId = async () => {
    await page.getByRole('button', { name: 'Chat actions' }).click();
    await page.getByRole('menuitem', { name: 'Copy' }).hover();
    await page.getByRole('menuitem', { name: 'Copy chat ID' }).click();
    return app.evaluate(({ clipboard }) => clipboard.readText());
  };

  await test.step('Open in: split view and new window; letters A and F', async () => {
    await rows.first().click(); // the split is of another chat than the one in view
    await rowMenu();
    await page.getByRole('menuitem', { name: /^Open in/ }).hover();
    await page.getByRole('menuitem', { name: /split view/i }).click();
    const state = () =>
      page.evaluate(() => ({
        panes: [...document.querySelectorAll('[data-split-target]')].map((e) => e.getAttribute('data-split-target')),
        rows: [...document.querySelectorAll('[data-sidebar-chat]')].map((e) => `${e.getAttribute('data-sidebar-chat')} ${e.className}`),
        composers: [...document.querySelectorAll('[data-composer-chat]')].map((e) => e.getAttribute('data-composer-chat')),
        said: [...document.querySelectorAll('.toast, [role="status"], [role="alert"]')].map((e) => e.textContent),
      }));
    await expect.poll(async () => JSON.stringify(await state())).toMatch(/"panes":\["primary","/);
    await expect(composer(page)).toHaveCount(2);
    await app.evaluate(({ Menu }) => {
      for (const top of Menu.getApplicationMenu()!.items) top.submenu?.items.find((i) => i.label === 'Close Split View')?.click();
    });
    await expect(composer(page)).toHaveCount(1);
    const before = await windows();
    const opened = app.waitForEvent('window');
    await rowMenu();
    await page.getByRole('menuitem', { name: /^Open in/ }).hover();
    await page.getByRole('menuitem', { name: /new window/i }).click();
    const second = await opened;
    await expect.poll(windows).toBe(before + 1);
    await second.close();
    await rowMenu();
    await page.keyboard.press('a');
    await expect(rows).toHaveCount(1);
    const source = await chatId();
    await rowMenu();
    await page.keyboard.press('f');
    await expect.poll(chatId).not.toBe(source);
    await newChat();
    await expect(page.getByRole('main').getByText('first chat').or(page.getByRole('main').getByText('alpha chat'))).toHaveCount(0);
    await chat(page, 'gamma chat');
  });

  await test.step('numbered and recent chats', async () => {
    await rows.first().click();
    const beta = page.getByRole('main').getByText('fake-codex: gamma chat', { exact: true });
    await expect(beta).toBeVisible();
    expect(await chord('Go to chat 2')).toContain('2');
    await expect(beta).toHaveCount(0);
    expect(await chord('Open recent chat 1')).toContain('1');
    await expect(beta).toBeVisible();
  });

  await test.step('the status dialog copies the chat id', async () => {
    await composer(page).fill('/status');
    await composer(page).press('Enter');
    await composer(page).press('Enter');
    await page.getByRole('button', { name: 'Copy chat ID' }).click();
    await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).not.toBe('');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Copy chat ID' })).toHaveCount(0);
  });

  await test.step('layout shortcuts: tabs, full view, cycle, close other tabs', async () => {
    const said = page.getByRole('main').getByText('fake-codex: gamma chat', { exact: true });
    expect(await chord('Open Browser Tab')).toContain('T');
    await expect(tabs).toHaveCount(1);
    expect(await chord('Switch between chat and tabs')).toContain('B');
    await expect(tabs.first()).toBeHidden();
    expect(await chord('Switch between chat and tabs')).toContain('B');
    await expect(tabs.first()).toBeVisible();
    expect(await chord('Enter or exit full view')).toContain('F');
    await expect(said).toBeHidden(); // full view: the chat gives its room to the tabs
    expect(await chord('Enter or exit full view')).toContain('F');
    await expect(said).toBeVisible();
    expect(await chord('Cycle workspace layout')).toContain('B');
    await expect(said).toBeHidden(); // full view: the chat gives its room to the tabs
    expect(await chord('Enter or exit full view')).toContain('F');
    await expect(said).toBeVisible();
  });

  await test.step('browser tab menu: mute, unmute, close others and to the right, close', async () => {
    const menu = async (index: number, name: RegExp) => {
      await tabs.nth(index).click({ button: 'right' });
      await page.getByRole('menuitem', { name }).click();
    };
    // muting is offered for a web page only, so the tab is given one
    const server = http.createServer((_req, res) => void res.end('<title>quiet page</title><p>quiet</p>'));
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', () => done()));
    const address = page.getByRole('textbox', { name: 'Browser address', exact: true });
    await address.click();
    await address.fill(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
    await address.press('Enter');
    await expect(tabs.nth(0)).toContainText('quiet page');
    await menu(0, /^Mute tab/);
    await tabs.nth(0).click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: /^Unmute tab/ })).toBeVisible();
    await page.getByRole('menuitem', { name: /^Unmute tab/ }).click();
    await menu(0, /^New tab to the right/);
    await menu(0, /^New tab to the right/);
    await expect(tabs).toHaveCount(3);
    await menu(1, /^Close tabs to the right/);
    await expect(tabs).toHaveCount(2);
    await menu(1, /^Close$/);
    await expect(tabs).toHaveCount(1);
    expect(await chord('Open Browser Tab')).toContain('T');
    await expect(tabs).toHaveCount(2);
    expect(await chord('Close other tabs')).toContain('W');
    await expect(tabs).toHaveCount(1);
    server.close();
  });
});
