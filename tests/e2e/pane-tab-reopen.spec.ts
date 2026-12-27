// "Reopen closed tab" in the real app: a page closed by its button and tabs closed together come back in their places from the File menu
// and the tab's own menu, and another chat gets none of them. An artifact, whose tab is the same one each time it is opened, shows its page
// again after a close, from the chat and from the menu.
// e2e-covers: src/store/closedPaneTabs.ts src/store/paneTabPins.ts src/session/plainActions.ts src/components/titleBar/PaneTabMenu.tsx electron/capabilities/browser/views.cjs
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Page } from '@playwright/test';
import { expect, sendAppCommand, test, type Harness } from './fixtures/app';
import { shootBoth, SYSTEM_THEME } from './fixtures/shoot';
import { standaloneNewChat } from './fixtures/sidebar';

test.use({ harnesses: 'claude', seed: { uiState: SYSTEM_THEME } });

let server: http.Server;
let site = '';
test.beforeAll(async () => {
  server = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<!doctype html><title>Docs page</title><h1>Docs page</h1>');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  site = `http://127.0.0.1:${(server.address() as AddressInfo).port}/docs`;
});
test.afterAll(() => {
  server.closeAllConnections();
  server.close();
});

/** Presses a row of the app's own menu bar, which a page's key press never reaches; answers its key. */
const menuRow = (h: Harness, label: string) =>
  h.app.evaluate(({ Menu }, l) => {
    const row = Menu.getApplicationMenu()!
      .items.flatMap((top) => top.submenu?.items ?? [])
      .find((i) => i.label === l)!;
    row.click();
    return row.accelerator;
  }, label);
const pages = (h: Harness) =>
  h.app.evaluate(
    ({ webContents }, url) =>
      webContents
        .getAllWebContents()
        .filter((w) => w.getURL() === url && !w.isLoading())
        .map((w) => w.getTitle()),
    site,
  );

async function chat(page: Page, text: string) {
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('main').getByText(`fake-claude: ${text}`, { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);
}

test('tabs a person closed come back where they stood, one by one, in their own chat', async ({ page, harness }) => {
  test.setTimeout(120_000);
  const names = () => page.locator('.tb-tabs .tb-tab').evaluateAll((all) => all.map((n) => n.getAttribute('aria-label')));
  const tab = (name: string) => page.locator(`.tb-tabs .tb-tab[aria-label="${name}"]`);
  const tabMenu = async (name: string, item: string) => {
    await tab(name).click({ button: 'right' });
    await page.getByRole('menuitem', { name: item, exact: true }).click();
  };
  await chat(page, 'first');
  await sendAppCommand(harness, 'open-changes');
  await sendAppCommand(harness, 'open-browser-tab', site);
  await expect(tab('Docs page')).toBeVisible();
  await sendAppCommand(harness, 'toggle-files');
  await expect.poll(names).toEqual(['Changes', 'Docs page', 'Files']);

  // closed by its button, the page is gone with it; the File menu brings a new one back to the same place
  await tab('Docs page').hover();
  await page.getByRole('button', { name: 'Close Docs page tab' }).click();
  await expect.poll(names).toEqual(['Changes', 'Files']);
  await expect.poll(() => pages(harness)).toEqual([]);
  expect(await menuRow(harness, 'Reopen Closed Tab')).toBe('Shift+CmdOrCtrl+T');
  await expect.poll(names).toEqual(['Changes', 'Docs page', 'Files']);
  await expect(tab('Docs page')).toHaveClass(/active/);
  await expect.poll(() => pages(harness)).toEqual(['Docs page']);

  // closed together, they find their places one by one; then there is nothing more
  await tabMenu('Docs page', 'Close other tabs');
  await expect.poll(names).toEqual(['Docs page']);
  await tab('Docs page').click({ button: 'right' });
  await shootBoth(page, harness.app, 'tab-menu');
  await page.getByRole('menuitem', { name: 'Reopen closed tab', exact: true }).click();
  await expect.poll(names).toEqual(['Changes', 'Docs page']);
  await menuRow(harness, 'Reopen Closed Tab');
  await expect.poll(names).toEqual(['Changes', 'Docs page', 'Files']);
  await tab('Files').click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Reopen closed tab', exact: true })).toBeDisabled();
  await page.keyboard.press('Escape');

  // another chat has none of this one's tabs, and gets none back
  await tab('Docs page').hover();
  await page.getByRole('button', { name: 'Close Docs page tab' }).click();
  await standaloneNewChat(page).click();
  await chat(page, 'second');
  await menuRow(harness, 'Reopen Closed Tab');
  await page.waitForTimeout(500);
  expect(await names()).not.toContain('Docs page');
  await page.locator('[data-sidebar-chat]').last().click();
  await expect(page.getByRole('main').getByText('fake-claude: first', { exact: true })).toBeVisible();
  await menuRow(harness, 'Reopen Closed Tab');
  await expect(tab('Docs page')).toBeVisible();
});

const ARTIFACT = 'https://claude.ai/artifact/0a21f3e3-1b2c-4d5e-8f90-123456789abc';

test('an artifact opens again after its tab was closed', async ({ page, harness }) => {
  test.setTimeout(120_000);
  // claude.ai in the shared profile: signed in, answering every address with the page
  await harness.app.evaluate(async ({ session, net }) => {
    const ses = session.fromPartition('persist:browser');
    await ses.cookies.set({ url: 'https://claude.ai', name: 'sessionKey', value: 'fixture', secure: true });
    ses.protocol.handle('https', (req) =>
      new URL(req.url).hostname === 'claude.ai'
        ? new Response('<!doctype html><title>Neutral OS</title><h1>Neutral OS</h1>', { headers: { 'content-type': 'text/html' } })
        : net.fetch(req, { bypassCustomProtocolHandlers: true }),
    );
  });
  const shown = () =>
    harness.app.evaluate(
      ({ webContents }, url) => webContents.getAllWebContents().filter((w) => !w.isDestroyed() && w.getURL().startsWith(url)).length,
      ARTIFACT,
    );
  const pane = page.locator('.artifact-pane');
  const ask = async () => {
    await page
      .getByRole('textbox', { name: 'Message', exact: true })
      .fill(`CUCALL show_pane ${JSON.stringify({ pane: 'artifact', url: ARTIFACT })}`);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
  };
  const isThere = async () => {
    await expect(pane).toBeVisible();
    await expect.poll(shown).toBe(1);
    // a tab that main turns away goes within a frame or two: it is still there after a moment
    await page.waitForTimeout(700);
    await expect(pane).toBeVisible();
    expect(await shown()).toBe(1);
  };
  const close = async () => {
    await page.locator('.tb-tabs .tb-tab').first().click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Close', exact: true }).click();
    await expect(pane).toHaveCount(0);
    await expect.poll(shown).toBe(0);
  };
  await ask();
  await isThere();
  await close();
  await ask();
  await isThere();
  await close();
  await menuRow(harness, 'Reopen Closed Tab');
  await isThere();
});
