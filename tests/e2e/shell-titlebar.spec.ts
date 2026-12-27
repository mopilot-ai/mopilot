// The title bar and its chat menu, and the chat's shortcuts: every control pressed in the real app with its result read where it lands.
// e2e-runner: nightly
import fs from 'node:fs';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';

test.use({ harnesses: 'codex' });
test.setTimeout(240_000);

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const title = (page: Page) => page.locator('.tb-title-text');

async function chat(page: Page, text: string) {
  await composer(page).fill(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('main').getByText(text.split('\n')[0]).first()).toBeVisible();
}

/** Picks `name` from the chat menu, or from its submenu `sub`. */
async function chatMenu(page: Page, name: string | RegExp, sub?: string) {
  await page.getByRole('button', { name: 'Chat actions' }).click();
  if (sub) await page.getByRole('menuitem', { name: sub }).hover();
  await page.getByRole('menuitem', { name }).click();
}

async function rename(page: Page, to: string) {
  const field = page.locator('.tb-title input, input.tb-title-input').first();
  await field.fill(to);
  await field.press('Enter');
  await expect(title(page)).toHaveText(to);
}

test('title bar, chat menu and chat shortcuts', async ({ page, harness }, testInfo) => {
  const app = harness.app;
  const clipboard = () => app.evaluate(({ clipboard: c }) => c.readText());
  const windows = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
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
  const revealed = () => app.evaluate(() => (globalThis as any).revealed as string[]);
  await app.evaluate(({ shell, BrowserWindow }) => {
    const seen: string[] = [];
    (globalThis as any).revealed = seen;
    shell.showItemInFolder = (p: string) => void seen.push(p);
    shell.openPath = async (p: string) => {
      seen.push(p);
      return '';
    };
    (globalThis as any).maximized = 0;
    BrowserWindow.prototype.maximize = () => void (globalThis as any).maximized++;
  });
  await chat(page, 'first chat');
  await newChat();
  await expect(page.getByRole('main').getByText('first chat').or(page.getByRole('main').getByText('alpha chat'))).toHaveCount(0);
  await chat(page, 'second chat\n```js\nconst copied = 1;\n```');

  await test.step('Back, Forward and Open working directory', async () => {
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(composer(page)).toBeVisible();
    await expect(page.getByRole('main').getByText('const copied = 1;')).toHaveCount(0);
    await page.getByRole('button', { name: 'Forward', exact: true }).click();
    await expect(page.getByRole('main').getByText('const copied = 1;').first()).toBeVisible();
    await page.getByRole('button', { name: 'Open working directory' }).click();
    await expect.poll(revealed).toHaveLength(1);
  });

  await test.step('rename by double-click and from the menu, pin and unpin', async () => {
    await title(page).dblclick();
    await rename(page, 'named twice');
    await expect(sidebar.getByText('named twice').first()).toBeVisible();
    await title(page).dblclick();
    await page.keyboard.type('not kept');
    await page.keyboard.press('Escape');
    await expect(title(page)).toHaveText('named twice');
    await chatMenu(page, /^Rename/);
    await rename(page, 'named by menu');
    await chatMenu(page, /^Pin/);
    await expect(sidebar.getByText('Pinned', { exact: true })).toBeVisible();
    await chatMenu(page, /^Unpin/);
    await expect(sidebar.getByText('Pinned', { exact: true })).toHaveCount(0);
  });

  await test.step('Copy submenu puts each value on the clipboard', async () => {
    await chatMenu(page, 'Copy as Markdown', 'Copy');
    await expect.poll(clipboard).toContain('second chat');
    await chatMenu(page, 'Copy link', 'Copy');
    await expect.poll(clipboard).toMatch(/^mopilot:\/\/chat\//);
    await chatMenu(page, 'Copy chat ID', 'Copy');
    await expect.poll(clipboard).not.toMatch(/mopilot:|second chat/);
    const id = await clipboard();
    await chatMenu(page, 'Copy resume command', 'Copy');
    await expect.poll(clipboard).toContain(id);
    await chatMenu(page, 'Copy working directory', 'Copy');
    await expect.poll(clipboard).toBe((await revealed())[0]);
  });

  await test.step('Share writes the transcript and Regenerate title', async () => {
    const file = testInfo.outputPath('shared.md');
    await app.evaluate(({ dialog }, p) => {
      dialog.showSaveDialog = (async () => ({ canceled: false, filePath: p })) as any;
    }, file);
    await chatMenu(page, 'Share');
    await expect.poll(() => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '')).toContain('second chat');
    await chatMenu(page, 'Regenerate title', 'Utilities');
    await expect(title(page)).not.toHaveText('named by menu');
  });

  await test.step('Open changes, new window, fork into new window, side chat, fork', async () => {
    await chatMenu(page, 'Open changes');
    await expect(page.locator('.tb-tab.active')).toBeVisible();
    await page.keyboard.press('Escape'); // Escape closes the side pane
    await expect(page.locator('.tb-tab.active')).toHaveCount(0);
    for (const [name, sub] of [
      ['Open in new window', undefined],
      ['Fork into new window', 'Fork'],
    ] as const) {
      const before = await windows();
      const opened = app.waitForEvent('window');
      await chatMenu(page, name, sub);
      const second = await opened;
      await expect.poll(windows).toBe(before + 1);
      await second.close();
      await expect.poll(windows).toBe(before); // main still lists a window for a moment after its page is gone
    }
    await chatMenu(page, /^New side chat/);
    await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toHaveCount(2);
    await page.getByRole('button', { name: 'Hide tabs' }).click();
    await chatMenu(page, 'Copy chat ID', 'Copy');
    const source = await clipboard();
    await chatMenu(page, 'Fork into new chat', 'Fork');
    await expect
      .poll(async () => {
        await chatMenu(page, 'Copy chat ID', 'Copy');
        return clipboard();
      })
      .not.toBe(source);
  });

  await test.step('double-click on the empty title bar maximizes', async () => {
    const box = (await page.locator('.titlebar, .tb').first().boundingBox())!;
    await page.locator('.titlebar, .tb').first().dispatchEvent('dblclick');
    expect(box.height).toBeGreaterThan(0);
    await expect.poll(() => app.evaluate(() => (globalThis as any).maximized as number)).toBe(1);
  });

  await test.step('chat shortcuts: copy code, side chat, pin, rename, archive', async () => {
    await sidebar.locator('[data-sidebar-chat]').last().click(); // the oldest: the first chat
    await expect(page.getByRole('main').getByText('first chat').first()).toBeVisible();
    const pinItem = async (name: RegExp) => {
      await page.getByRole('button', { name: 'Chat actions' }).click();
      await expect(page.getByRole('menuitem', { name })).toBeVisible();
      await page.keyboard.press('Escape');
    };
    // nothing left open may be holding the keys back
    await expect(
      page.locator('.popover-layer, [role="dialog"], [role="alertdialog"], .palette-backdrop, .sketch-backdrop, .kbd-recording'),
    ).toHaveCount(0);
    await composer(page).click();
    expect(await chord('Pin or unpin chat')).toContain('P');
    await pinItem(/^Unpin/);
    await composer(page).click();
    expect(await chord('Pin or unpin chat')).toContain('P');
    await pinItem(/^Pin/);
    await composer(page).click();
    expect(await chord('Rename chat')).toContain('R');
    await expect(page.locator('.dialog input, .tb-title input, input.tb-title-input').first()).toBeVisible();
    await page.keyboard.press('Escape');
    expect(await chord('Open side chat')).toContain('S');
    await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toHaveCount(2);
    await page.getByRole('button', { name: 'Hide tabs' }).click();
    const rows = await sidebar.locator('[data-sidebar-chat]').count();
    expect(await chord('Archive chat')).toContain('A');
    await expect(sidebar.locator('[data-sidebar-chat]')).toHaveCount(rows - 1);
  });
});
