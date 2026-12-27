// A plain click on an @-mentioned file opens it by type, as the ChatGPT app does: a local page in a browser tab (its relative
// image loads, and a page cannot steer the tab to another file: address), a pdf in the file pane, a zip revealed in Finder.
// e2e-covers: src/session/open.ts electron/capabilities/browser/localPages.cjs electron/capabilities/browser/views.cjs
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect, type Harness } from './fixtures/app';
import { SYSTEM_THEME } from './fixtures/shoot';

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const sidebar = (page: Page) => page.getByRole('complementary');
const bubble = (page: Page, text: string) => page.locator('.user-bubble', { hasText: text });
const PAGE = '九州行程方案汇总.html';
const TITLE = 'Kyushu';
// a 1x1 png
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

/** A valid one-page PDF with exact xref offsets (ASCII only, so string length is byte length). */
function onePagePdf(): string {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>',
  ];
  let body = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(body.length);
    body += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = body.length;
  body += 'xref\n0 4\n0000000000 65535 f \n';
  for (const at of offsets) body += `${String(at).padStart(10, '0')} 00000 n \n`;
  return `${body}trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
}

async function project(h: Harness) {
  const folder = path.join(h.dir, 'home', 'work', 'trip');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(
    path.join(folder, PAGE),
    `<!doctype html><meta charset="utf-8"><title>${TITLE}</title><h1>九州行程方案汇总</h1><img id="pic" src="pic.png">`,
  );
  fs.writeFileSync(path.join(folder, 'pic.png'), PNG);
  fs.writeFileSync(path.join(folder, 'notes.pdf'), onePagePdf());
  fs.writeFileSync(path.join(folder, 'pics.zip'), 'PK\x05\x06' + '\0'.repeat(18));
  await h.app.evaluate(({ dialog }, f) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [f] })) as any;
  }, folder);
  await sidebar(h.page).getByRole('button', { name: 'Add new project' }).click();
  await expect(h.page.getByRole('button', { name: 'Change project: trip' })).toBeVisible();
  return folder;
}

test.use({ harnesses: 'claude', seed: { uiState: SYSTEM_THEME } });

test('an @ page opens in a browser tab, a pdf in the file pane, a zip is revealed in Finder; a page cannot go to another file:', async ({
  page,
  harness,
}, testInfo) => {
  test.setTimeout(180_000);
  const folder = await project(harness);
  await harness.app.evaluate(({ shell }) => {
    const g = globalThis as any;
    g.__revealed = [];
    shell.showItemInFolder = (p: string) => g.__revealed.push(p);
  });
  await composer(page).click();
  await page.keyboard.type(`@${PAGE} @notes.pdf @pics.zip 看一下`);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0, { timeout: 30_000 });
  const sent = bubble(page, '看一下');
  const link = (name: string) => sent.locator('a.bubble-file-link', { hasText: name });
  await testInfo.attach('bubble', { body: await sent.screenshot(), contentType: 'image/png' });

  // the pdf: the file pane
  await link('notes.pdf').click();
  await expect(page.locator('.side-pane')).toContainText('notes.pdf', { timeout: 30_000 });
  await expect(page.locator('.side-pane [role="alert"]')).toHaveCount(0);

  // the zip: no preview, so Finder shows it and no tab or error toast appears
  const tabs = page.locator('.tb-tab-list');
  const before = await tabs.locator('[role="tab"]').count();
  await link('pics.zip').click();
  await expect.poll(() => harness.app.evaluate(() => (globalThis as any).__revealed)).toEqual([path.join(folder, 'pics.zip')]);
  await expect(tabs.locator('[role="tab"]')).toHaveCount(before);
  await expect(page.locator('.toast.error, [role="alert"]')).toHaveCount(0);

  // the page: a browser tab named by the page's own title, showing the heading and the relative image; the file name
  // stands there only until the page has loaded (tests/openRouting.test.ts), too short a time to wait for
  await link(PAGE).click();
  await expect(tabs.getByText(TITLE, { exact: true })).toBeVisible({ timeout: 30_000 });
  const pageState = () =>
    harness.app.evaluate(async ({ webContents }) => {
      const wc = webContents.getAllWebContents().find((w) => !w.isDestroyed() && w.getURL().startsWith('file:'));
      if (!wc || wc.isLoading()) return null;
      return wc.executeJavaScript(
        `({ url: location.href, h1: document.querySelector('h1')?.textContent, width: document.getElementById('pic')?.naturalWidth })`,
      );
    });
  await expect.poll(pageState, { timeout: 30_000 }).toMatchObject({ h1: '九州行程方案汇总', width: 1 });
  const shown = (await pageState()) as { url: string };
  expect(shown.url).toMatch(/^file:\/\/.*\.html$/);
  // the address bar reads as the page's path, as ChatGPT shows it
  await expect(page.getByRole('textbox', { name: 'Browser address', exact: true })).toHaveValue(path.join(folder, PAGE));
  await testInfo.attach('html-tab', { body: await page.screenshot(), contentType: 'image/png' });

  // the page tries to leave for another file: address: main refuses, the tab stays where it was
  await harness.app.evaluate(({ webContents }) => {
    const wc = webContents.getAllWebContents().find((w) => !w.isDestroyed() && w.getURL().startsWith('file:'));
    return wc!.executeJavaScript(`location.href = 'file:///etc/hosts'`).catch(() => {});
  });
  await page.waitForTimeout(1500);
  expect(((await pageState()) as { url: string }).url).toBe(shown.url);
  const leaked = await harness.app.evaluate(({ webContents }) =>
    webContents.getAllWebContents().some((w) => !w.isDestroyed() && w.getURL() === 'file:///etc/hosts'),
  );
  expect(leaked).toBe(false);
});
