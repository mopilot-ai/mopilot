// "Hide private details": values in a reply are covered on screen and still copy whole, a streamed reply and the terminal are covered too, and off puts everything back.
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect, type Harness } from './fixtures/app';
import { openSettingsSection } from './fixtures/settings';
import { SYSTEM_THEME, shootBoth } from './fixtures/shoot';

test.use({ harnesses: 'claude', seed: { uiState: SYSTEM_THEME } });

const KEY = 'sk-ant-api03-Ab3dEf6hIj9kLm2nOp5qRs';
const ASK = `mail ann@example.com, key ${KEY}, folder /Users/annlee/work`;

/** The text under each grey bar. */
const covered = (page: Page) =>
  page.evaluate(() =>
    [...((CSS as any).highlights.get('mp-private') ?? [])].map((r: StaticRange) => {
      const range = document.createRange();
      range.setStart(r.startContainer, r.startOffset);
      range.setEnd(r.endContainer, r.endOffset);
      return range.toString();
    }),
  );

async function send(page: Page, text: string) {
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
}

async function fromPalette(page: Page, name: string) {
  await page.getByRole('button', { name: 'Search' }).first().click();
  await page.keyboard.type(name);
  await page.getByRole('option', { name }).click();
}

const clipboard = (h: Harness) => h.app.evaluate(({ clipboard }) => clipboard.readText());

test('covers private details, copies the real text and puts everything back', async ({ page, harness }) => {
  for (const f of ['.zshrc', '.bashrc', '.bash_profile']) fs.writeFileSync(path.join(harness.dir, 'home', f), '');
  // a login of this computer's that names a person: a runner's own is a common word, which stays readable
  await harness.app.evaluate(() => {
    const os = (process as any).mainModule.require('node:os');
    const real = os.userInfo;
    os.userInfo = (options?: unknown) => ({ ...real(options), username: 'zhangwei' });
  });
  await page.reload();
  const main = page.getByRole('main');
  await send(page, ASK);
  const reply = main.getByText(`fake-claude: ${ASK}`);
  await expect(reply).toBeVisible();
  expect(await covered(page)).toEqual([]);

  await fromPalette(page, 'Hide private details');
  const mark = page.getByRole('button', { name: 'Show private details' });
  await expect(mark).toBeVisible();
  for (const value of ['ann@example.com', KEY, 'annlee'])
    await expect.poll(async () => (await covered(page)).filter((t) => t === value).length).toBeGreaterThanOrEqual(2);
  // the signed-in name at the foot of the sidebar, which other words follow
  const coveredIn = (name: string) =>
    page
      .getByRole('button', { name })
      .evaluate((el) => [...(CSS as any).highlights.get('mp-private')].some((r) => el.contains(r.startContainer)));
  await expect.poll(() => coveredIn('Open profile menu')).toBe(true);
  // the page's text is untouched
  await expect(reply).toBeVisible();
  await shootBoth(page, harness.app, 'privacy-transcript');

  // Command-C on a selection asks nothing and copies the real text
  await reply.selectText();
  await page.keyboard.press('ControlOrMeta+c');
  await expect.poll(() => clipboard(harness)).toContain(KEY);
  await harness.app.evaluate(({ clipboard }) => clipboard.writeText(''));
  // the copy button asks once
  await reply.hover();
  const copy = main.getByRole('button', { name: 'Copy', exact: true }).last();
  await copy.click();
  // the button is named for what its next press does
  const armed = main.getByRole('button', { name: 'Copy with hidden details' });
  await expect(armed).toHaveText('Copy with hidden details');
  // and grows with its words, which would otherwise lie over the buttons beside it
  const [button, words] = [await armed.boundingBox(), await armed.locator('.copy-hidden').boundingBox()];
  expect(words!.width).toBeLessThanOrEqual(button!.width);
  expect(await clipboard(harness)).toBe('');
  await shootBoth(page, harness.app, 'privacy-copy');
  // a press that comes too soon after the first is the same gesture, so press until it answers
  await expect(async () => {
    await armed.click({ timeout: 1000 });
    await expect.poll(() => clipboard(harness), { timeout: 1000 }).toContain(KEY);
  }).toPass();

  // a reply that is still streaming
  await send(page, 'SLOW mail stream@example.org');
  await expect(main.getByText('fake-claude: SLOW mail stream@example.org')).toBeVisible();
  await expect.poll(async () => (await covered(page)).filter((t) => t === 'stream@example.org').length).toBeGreaterThanOrEqual(2);
  await page.getByRole('button', { name: /^Stop/ }).first().click();

  // the terminal
  await harness.app.evaluate(({ Menu }) => {
    const find = (items: Electron.MenuItem[]): Electron.MenuItem | undefined => {
      for (const i of items) {
        if (i.label === 'Toggle Terminal') return i;
        const sub = i.submenu && find(i.submenu.items);
        if (sub) return sub;
      }
    };
    find(Menu.getApplicationMenu()!.items)!.click();
  });
  const panel = page.locator('.bottom-panel');
  await panel.locator('.term-view').click();
  await page.keyboard.type('echo term@example.net');
  await page.keyboard.press('Enter');
  await expect(panel.locator('.xterm-rows > div').filter({ hasText: /^\s*term@example\.net\s*$/ })).toHaveCount(1);
  await expect.poll(async () => (await covered(page)).filter((t) => t === 'term@example.net').length).toBeGreaterThanOrEqual(2);
  await shootBoth(page, harness.app, 'privacy-terminal');

  // one pass over a page of 3,000 more rows
  const pass = await page.evaluate(async () => {
    const marks = (CSS as any).highlights.get('mp-private');
    const before = marks.size;
    let longest = 0;
    const watch = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) longest = Math.max(longest, e.duration);
    });
    watch.observe({ type: 'longtask' });
    const box = document.createElement('div');
    box.innerHTML = '<div>row <span>user@example.com</span> in <code>/Users/ann/app</code></div>'.repeat(3000);
    const start = performance.now();
    document.body.append(box);
    while (marks.size < before + 6000) await new Promise((r) => requestAnimationFrame(r));
    const ms = performance.now() - start;
    // the last long tasks are handed over in a task of their own
    await new Promise((r) => setTimeout(r, 100));
    for (const e of watch.takeRecords()) longest = Math.max(longest, e.duration);
    watch.disconnect();
    box.remove();
    return { ms: Math.round(ms), longest: Math.round(longest) };
  });
  console.log(`privacy mask, 3,000 rows: ${pass.ms} ms until all covered, longest task ${pass.longest} ms`);

  // the setting's row, then off from the title bar
  await page.getByRole('button', { name: 'Open profile menu' }).click();
  await page.getByRole('menuitem', { name: /^Settings/ }).click();
  await openSettingsSection(page, 'appearance');
  const row = page.locator('.settings-row', { hasText: 'Hide private details' });
  await row.scrollIntoViewIfNeeded();
  await shootBoth(page, harness.app, 'privacy-setting');
  await mark.click();
  await expect(mark).toHaveCount(0);
  expect(await covered(page)).toEqual([]);

  // the View menu's check turns it on and off too
  const viewItem = (click: boolean) =>
    harness.app.evaluate(({ Menu }, press) => {
      const item = Menu.getApplicationMenu()!
        .items.flatMap((m) => m.submenu?.items ?? [])
        .find((i) => i.label === 'Hide Private Details')!;
      if (press) item.click();
      return item.checked;
    }, click);
  await viewItem(true);
  await expect(mark).toBeVisible();
  await expect.poll(() => viewItem(false)).toBe(true);
  await viewItem(true);
  await expect(mark).toHaveCount(0);
  await expect.poll(() => viewItem(false)).toBe(false);
});
