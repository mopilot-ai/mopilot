// Long-message folding, copying code, a browser tab's Reload, the composer's and browser's own chords, and "Open in": pressed in the real app.
// e2e-runner: nightly
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';

test.use({ harnesses: 'codex' });
test.setTimeout(240_000);

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });

test('folding, copy code, tab reload, composer and browser chords, open in', async ({ page, harness }) => {
  const app = harness.app;
  const clipboard = () => app.evaluate(({ clipboard: c }) => c.readText());
  const row = (label: string) =>
    app.evaluate(({ Menu }, l) => {
      const find = (items: Electron.MenuItem[]): Electron.MenuItem | undefined => {
        for (const i of items) {
          if (i.label === l) return i;
          const inner = i.submenu && find(i.submenu.items);
          if (inner) return inner;
        }
      };
      find(Menu.getApplicationMenu()!.items)?.click();
    }, label);
  const long = Array.from({ length: 60 }, (_, i) => `line ${i}`).join('\n');
  await composer(page).fill(`${long}\n\`\`\`js\nconst copied = 1;\n\`\`\``);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  // the reply's own block: the message as sent is shown first, as plain text
  await expect(page.getByRole('main').locator('pre code')).toContainText('const copied = 1;');

  await test.step('Show more and Show less on a long message', async () => {
    const more = page.getByRole('main').getByRole('button', { name: 'Show more' }).first();
    await more.click();
    const less = page.getByRole('main').getByRole('button', { name: 'Show less' }).first();
    await expect(less).toHaveAttribute('aria-expanded', 'true');
    await less.click();
    await expect(more).toHaveAttribute('aria-expanded', 'false');
  });

  await test.step('the copy-last-code-block row', async () => {
    await composer(page).click();
    await row('Copy last code block');
    await expect.poll(clipboard).toContain('const copied = 1;');
  });

  await test.step('stash chord parks the draft, and the stash lists it', async () => {
    await composer(page).fill('parked words');
    await page.keyboard.press('Alt+Shift+S');
    await expect(composer(page)).not.toContainText('parked words');
    await page.getByRole('button', { name: 'Stashed prompts' }).click();
    await page.getByRole('menuitem', { name: /parked words/ }).click();
    await expect(composer(page)).toContainText('parked words');
    await composer(page).fill('');
  });

  await test.step('the model picker chord opens the picker', async () => {
    await composer(page).click();
    await row('Open model picker');
    const picker = page.getByRole('button', { name: 'Select model' });
    await expect(picker).toHaveClass(/active/);
    await page.keyboard.press('Escape');
    await expect(picker).not.toHaveClass(/active/);
  });

  await test.step("Open in: the first app gets the chat's folder", async () => {
    await app.evaluate(({ shell }) => {
      (globalThis as any).openedPaths = [];
      shell.openPath = async (p: string) => {
        (globalThis as any).openedPaths.push(p);
        return '';
      };
    });
    await page.getByRole('button', { name: 'Chat actions' }).click();
    await page.getByRole('menuitem', { name: 'Open in', exact: true }).hover();
    await page.getByRole('menuitem', { name: /^(Files|Folder|File manager|Finder|Explorer)$/i }).click();
    await expect.poll(() => app.evaluate(() => (globalThis as any).openedPaths.length as number)).toBe(1);
  });

  await test.step('a web tab: Reload from its menu, then the address, reload, copy and find chords', async () => {
    let hits = 0;
    const server = http.createServer((req, res) => {
      if (req.url === '/') hits++;
      res.setHeader('cache-control', 'no-store');
      res.end('<title>counted page</title><p>needle</p>');
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', () => done()));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    await row('Open Browser Tab');
    const address = page.getByRole('textbox', { name: 'Browser address', exact: true });
    await address.click();
    await address.fill(url);
    await address.press('Enter');
    const tab = page.locator('.tb-tab').first();
    await expect(tab).toContainText('counted page');
    await expect.poll(() => hits).toBe(1);
    await tab.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Reload', exact: true }).click();
    await expect.poll(() => hits).toBe(2);
    await address.click();
    await page.keyboard.press('Control+r');
    await expect.poll(() => hits).toBe(3);
    await address.click();
    await page.keyboard.press('Control+Shift+C');
    await expect.poll(clipboard).toBe(url);
    // the keyboard goes to the pane's own bar, outside the address field
    await page.getByRole('button', { name: 'Reload', exact: true }).click();
    await expect.poll(() => hits).toBe(4);
    await page.keyboard.press('Control+l');
    await expect(address).toBeFocused();
    await page.keyboard.press('Control+f');
    await expect(page.getByRole('textbox', { name: /find/i }).first()).toBeVisible();
    server.close();
  });
});
