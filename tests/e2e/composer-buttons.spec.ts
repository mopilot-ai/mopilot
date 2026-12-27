// Buttons on and around the message field that a person meets every day: each press is checked where its result lands.
// e2e-covers: src/components/composer/ src/components/pages/Home.tsx
// e2e-runner: nightly
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect, type Harness } from './fixtures/app';
import { captureExternal } from './fixtures/externalUrls';

test.use({ harnesses: 'codex', seed: { uiState: { prefs: { defaultHarness: 'codex', theme: 'dark' } } } });

const box = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const bar = (page: Page) => page.locator('.ctxbar');
const plus = async (page: Page, title: string) => {
  await page.getByRole('button', { name: 'Add files and more' }).click();
  await page.locator('.add-panel-item', { hasText: title }).click();
};
const choose = (h: Harness, paths: string[]) =>
  h.app.evaluate(({ dialog }, p) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: p })) as any;
  }, paths);
const project = (h: Harness) => {
  const folder = path.join(h.dir, 'home', 'work', 'picked');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'notes.md'), '# Notes\n');
  return folder;
};

test('dark theme: the bar makes a project, the file picker and a drop attach, and the next turn runs there with them', async ({
  page,
  harness,
}) => {
  await expect(box(page)).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const folder = project(harness);
  await choose(harness, [folder]);
  await bar(page).locator('button').first().click();
  await page.locator('.menu-item', { hasText: 'New project' }).click();
  await expect(bar(page)).toContainText('picked');

  await choose(harness, [path.join(folder, 'notes.md')]);
  await plus(page, 'Files and folders');
  await expect(page.locator('.composer .attachment')).toContainText('notes.md');

  // a file dropped from Finder: a real file, so the preload can read its path
  const dropped = path.join(folder, 'dropped.txt');
  fs.writeFileSync(dropped, 'dropped\n');
  await page.evaluate(() => {
    const input = Object.assign(document.createElement('input'), { type: 'file', id: 'drop-source', hidden: true });
    document.body.append(input);
  });
  await page.locator('#drop-source').setInputFiles(dropped);
  await box(page).evaluate((el) => {
    const data = new DataTransfer();
    data.items.add((document.getElementById('drop-source') as HTMLInputElement).files![0]);
    for (const type of ['dragenter', 'dragover', 'drop'])
      el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }));
  });
  await expect(page.locator('.composer .attachment')).toHaveCount(2);

  await box(page).fill('read them');
  await box(page).press('Enter');
  await expect(page.getByRole('main').getByText('fake-codex: read them')).toBeVisible();
  const turn = harness
    .codexLog()
    // the chat's own turn, not the throwaway one that titles it
    .filter((e) => e.method === 'turn/start' && e.params?.input?.[0]?.text === 'read them')
    .at(-1)!;
  const input = JSON.stringify(turn.params?.input);
  expect(input).toContain('notes.md');
  expect(input).toContain('dropped.txt');
  const folders = harness
    .codexLog()
    .filter((e) => e.method === 'thread/start')
    .map((e) => e.params?.cwd);
  expect(folders).toContain(folder);
  expect(turn).toBeTruthy();
});

test('the heading and the + menu’s Work in a project open the project menu', async ({ page }) => {
  await expect(box(page)).toBeVisible();
  await page.locator('.home-project').click();
  await expect(page.locator('.menu-item', { hasText: 'New project' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.menu-item', { hasText: 'New project' })).toHaveCount(0);
  await plus(page, 'Work in a project');
  await expect(page.locator('.menu-item', { hasText: 'New project' })).toBeVisible();
});

test('the sketch pad: a pen, the width, the eraser and Clear change the picture, Cancel drops it, Insert attaches it', async ({ page }) => {
  await expect(box(page)).toBeVisible();
  await plus(page, 'Sketch');
  const pad = page.locator('.sketch');
  const canvas = pad.locator('.sketch-canvas');
  const inked = () =>
    canvas.evaluate((c: HTMLCanvasElement) => {
      const { data } = c.getContext('2d')!.getImageData(0, 0, c.width, c.height);
      const paper = data.slice(0, 3).join();
      let n = 0;
      for (let i = 0; i < data.length; i += 4) if (data.slice(i, i + 3).join() !== paper) n++;
      return n;
    });
  const stroke = async (y: number) => {
    const r = (await canvas.boundingBox())!;
    await page.mouse.move(r.x + 40, r.y + y);
    await page.mouse.down();
    await page.mouse.move(r.x + 240, r.y + y, { steps: 4 });
    await page.mouse.up();
  };
  await pad
    .getByRole('button', { name: /^Color / })
    .nth(1)
    .click();
  await expect(pad.getByRole('button', { name: /^Color / }).nth(1)).toHaveClass(/\bon\b/);
  await stroke(40);
  const thin = await inked();
  expect(thin).toBeGreaterThan(0);
  await pad.getByRole('slider', { name: 'Stroke width' }).fill('12');
  await stroke(100);
  const thick = await inked();
  expect(thick - thin).toBeGreaterThan(thin);
  await pad.getByRole('button', { name: 'Eraser' }).click();
  await stroke(40);
  expect(await inked()).toBeLessThan(thick);
  await pad.getByRole('button', { name: 'Clear' }).click();
  expect(await inked()).toBe(0);
  await pad.getByRole('button', { name: 'Cancel' }).click();
  await expect(pad).toHaveCount(0);
  await expect(page.locator('.composer .attachment')).toHaveCount(0);
  await plus(page, 'Sketch');
  await pad.getByRole('button', { name: 'Insert' }).click();
  await expect(pad).toHaveCount(0);
  await expect(page.locator('.composer .attachment')).toHaveCount(1);
});

test('the Full access banner: Learn more opens the risk page, and Don’t show again keeps it away', async ({ page, harness }) => {
  await expect(box(page)).toBeVisible();
  const opened = await captureExternal(harness);
  await box(page).fill('hello');
  await box(page).press('Enter');
  await expect(page.getByRole('main').getByText('fake-codex: hello')).toBeVisible();
  const permissions = page.getByRole('button', { name: 'Change permissions' });
  const full = async () => {
    await permissions.click();
    await page.locator('.perm-menu .perm-item.full-access').click();
  };
  await full();
  // the chat holds the row from its next message on
  await box(page).fill('apply full access');
  await box(page).press('Enter');
  await expect(page.getByRole('main').getByText('fake-codex: apply full access')).toBeVisible();
  const banner = page.locator('.fa-banner', { hasText: 'Full access is on' });
  await banner.getByText('Learn more', { exact: true }).click();
  await expect.poll(opened).toEqual(['https://developers.openai.com/codex/security']);
  await banner.getByRole('button', { name: 'Don’t show again' }).click();
  await expect(banner).toHaveCount(0);
  await permissions.click();
  await page.locator('.perm-menu .perm-item.default').click();
  await full();
  await box(page).fill('full again');
  await box(page).press('Enter');
  await expect(page.getByRole('main').getByText('fake-codex: full again')).toBeVisible();
  await expect(permissions).toContainText('Full access');
  await expect(banner).toHaveCount(0);
});

test('the side panel’s context section: Full breakdown, Chat details and Compact each do their thing', async ({ page, harness }) => {
  await expect(box(page)).toBeVisible();
  await box(page).fill('CTXUSE');
  await box(page).press('Enter');
  await expect(page.getByRole('main').getByText('fake-codex: CTXUSE')).toBeVisible();
  await page.locator('[data-rail-section="context"] summary').click();
  const section = page.locator('.ctx-foot').locator('..');
  await section.getByRole('button', { name: 'Full breakdown' }).click();
  await expect(page.getByRole('dialog', { name: 'Context' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Context' })).toHaveCount(0);
  await section.getByRole('button', { name: 'Chat details' }).click();
  await expect(page.getByRole('dialog', { name: 'Status' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Status' })).toHaveCount(0);
  await section.locator('.ctx-compact-btn').click();
  await expect.poll(() => harness.codexLog().filter((e) => e.method === 'thread/compact/start').length).toBeGreaterThan(0);
});
